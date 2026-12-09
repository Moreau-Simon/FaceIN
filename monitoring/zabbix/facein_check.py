#!/usr/bin/env python3
"""
Collecte de supervision FaceIN pour Zabbix Agent 2 (lecture seule).

Usage (appelé par l'agent, voir agent2/facein.conf) :
    facein_check.py <composant>

Composants (liste blanche, aucun autre argument accepté) :
    api, nodes, patroni, postgres, etcd, haproxy, nginx, docker, tls

Chaque appel affiche un unique document JSON sur la sortie standard. Les
items Zabbix en extraient les valeurs (items dépendants + JSONPath) et les
règles de découverte (LLD) leurs listes.

Règles de sécurité :
- aucune commande shell n'est exécutée, l'argument n'est qu'un nom de composant ;
- requêtes en lecture seule (GET HTTP, SELECT SQL), délais bornés ;
- aucune clé privée lue, aucun secret, jeton, preuve ou donnée biométrique
  dans la sortie ; les messages d'erreur sont tronqués et nettoyés.

Deux modes, choisis par FACEIN_PASSERELLE_URL :
- agent natif de VM1 (par défaut, http://127.0.0.1:18111) : les composants
  internes (COMPOSANTS_PASSERELLE) sont demandés à la passerelle de collecte,
  seule à joindre les réseaux Docker internes ; nginx, docker et tls sont
  collectés sur l'hôte (ports 80/443 publiés, docker-proxy, fichiers) ;
- passerelle (FACEIN_PASSERELLE_URL vide) : collecte directe, avec les noms
  des services de docker-compose.yml.

Configuration par variables d'environnement : voir DEFAUTS ci-dessous et
monitoring/docs/INSTALLATION.md.
"""

import calendar
import csv
import datetime
import glob
import hashlib
import io
import json
import os
import re
import socket
import ssl
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable, Dict, List, Optional, Tuple

COMPOSANTS = ("api", "nodes", "patroni", "postgres", "etcd", "haproxy", "nginx", "docker", "tls")
# Collectés par la passerelle, à l'intérieur des réseaux Docker internes
COMPOSANTS_PASSERELLE = ("api", "nodes", "patroni", "postgres", "etcd", "haproxy")

DEFAUTS = {
    # Agent natif : passerelle de collecte publiée sur le loopback de VM1
    "FACEIN_PASSERELLE_URL": "http://127.0.0.1:18111",
    # Dans la passerelle (réseaux Docker internes : noms des services Compose)
    "FACEIN_API_URLS": "api=http://api:8000,api-2=http://api-2:8000",
    "FACEIN_NODES": "node-a=node-a:50051,node-b=node-b:50052,node-c=node-c:50053",
    "FACEIN_NODE_STATUS_PORT": "9101",
    # API Patroni en HTTPS (autorité de la base : FACEIN_PATRONI_CA)
    "FACEIN_PATRONI_URLS": "pg-1=https://pg-1:8008,pg-2=https://pg-2:8008,pg-3=https://pg-3:8008",
    "FACEIN_PATRONI_CA": "",
    "FACEIN_ETCD_URLS": "etcd-1=http://etcd-1:2381,etcd-2=http://etcd-2:2381,etcd-3=http://etcd-3:2381",
    "FACEIN_HAPROXY_STATS": "db=http://haproxy:7000/;csv,api=http://haproxy-api:8404/;csv",
    "FACEIN_PG_HOST": "haproxy",
    "FACEIN_PG_PORT": "5000",
    # Sur l'hôte : NGINX (seuls 80/443 publiés), docker-proxy, certificats
    "FACEIN_NGINX_HOST": "127.0.0.1",
    "FACEIN_NGINX_STATUS_URL": "http://127.0.0.1:18111/nginx_status",
    "FACEIN_NGINX_HTTPS_PORT": "443",
    # Pas de chemin par défaut : l'agent ne s'exécute pas depuis le dépôt, un chemin
    # relatif désignerait un fichier au hasard. À définir dans l'EnvironmentFile.
    "FACEIN_NGINX_CA": "",
    "FACEIN_NGINX_SERVER_NAME": "localhost",
    "FACEIN_DOCKER_URL": "http://127.0.0.1:2375",
    "FACEIN_DOCKER_PROJECT": os.getenv("COMPOSE_PROJECT_NAME", "facein"),
    "FACEIN_CERT_GLOB": "",
    "FACEIN_CA_CERT": "",
    "FACEIN_TLS_ENDPOINTS": "nginx=127.0.0.1:443",
    "FACEIN_PG_DB": "facein",
    "FACEIN_PG_USER": "zabbix_monitor",
    "FACEIN_PG_SSLMODE": "require",
    "FACEIN_PG_SSLROOTCERT": "",
}

DELAI_S = 3.0
DELAI_DOCKER_S = 8.0
# La passerelle exécute toute une collecte (nœuds, SQL...) : délai plus long,
# toujours inférieur au délai de l'item Zabbix (25 s).
DELAI_PASSERELLE_S = 20.0
TAILLE_MAX_REPONSE = 2 * 1024 * 1024
LONGUEUR_MAX_ERREUR = 160
ETATS_API = {"en_ligne": 0, "degrade": 1, "critique": 2}


# ---------------------------------------------------------------------------
# Outils
# ---------------------------------------------------------------------------
def conf(nom: str) -> str:
    return os.getenv(nom, DEFAUTS.get(nom, "")).strip()


def couples(valeur: str) -> List[Tuple[str, str]]:
    """'nom=cible,nom2=cible2' -> [(nom, cible), ...] (noms validés)."""
    resultat = []
    for element in filter(None, (e.strip() for e in valeur.split(","))):
        nom, _, cible = element.partition("=")
        if not cible:  # « hote:port » sans nom : le nom est l'hôte
            cible = element
            nom = element.rsplit(":", 1)[0]
        if not re.fullmatch(r"[A-Za-z0-9_.-]{1,64}", nom):
            raise ValueError(f"nom invalide dans la configuration : {nom!r}")
        resultat.append((nom, cible.strip()))
    return resultat


def erreur_courte(exc: BaseException) -> str:
    """Message d'erreur sans secret : type + début du message, mots de passe masqués."""
    message = re.sub(r"(password|passwd|pwd|secret|token)(\s*[=:]\s*)\S+", r"\1\2***", str(exc), flags=re.I)
    message = re.sub(r"://[^@/\s]+@", "://***@", message)
    texte = f"{type(exc).__name__}: {message}".strip()
    return texte[:LONGUEUR_MAX_ERREUR]


def http_get(url: str, delai: Optional[float] = None, contexte: Optional[ssl.SSLContext] = None,
             suivre: bool = True) -> Tuple[int, bytes, float]:
    """GET HTTP(S) borné en temps et en taille ; retourne (code, corps, latence_ms)."""
    delai = DELAI_S if delai is None else delai
    if not url.startswith(("http://", "https://")):
        raise ValueError("schéma d'URL non autorisé")
    requete = urllib.request.Request(url, method="GET", headers={"User-Agent": "facein-zabbix"})
    gestionnaires = [urllib.request.HTTPSHandler(context=contexte)] if contexte else []
    if not suivre:
        gestionnaires.append(_PasDeRedirection())
    ouvreur = urllib.request.build_opener(*gestionnaires)
    debut = time.monotonic()
    try:
        with ouvreur.open(requete, timeout=delai) as reponse:
            corps = reponse.read(TAILLE_MAX_REPONSE)
            code = reponse.status
    except urllib.error.HTTPError as erreur:
        corps, code = erreur.read(TAILLE_MAX_REPONSE), erreur.code
    return code, corps, round((time.monotonic() - debut) * 1000, 1)


class _PasDeRedirection(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def tcp_ok(hote: str, port: int, delai: Optional[float] = None) -> Tuple[bool, Optional[float]]:
    delai = DELAI_S if delai is None else delai
    debut = time.monotonic()
    try:
        with socket.create_connection((hote, port), timeout=delai):
            return True, round((time.monotonic() - debut) * 1000, 1)
    except OSError:
        return False, None


def hote_port(cible: str) -> Tuple[str, int]:
    hote, _, port = cible.rpartition(":")
    if not hote or not port.isdigit():
        raise ValueError(f"cible invalide : {cible!r}")
    return hote, int(port)


def en_parallele(fonction: Callable, elements: List) -> List:
    if not elements:
        return []
    with ThreadPoolExecutor(max_workers=min(16, len(elements))) as executeur:
        return list(executeur.map(fonction, elements))


# ---------------------------------------------------------------------------
# API FaceIN (GET /api/health de chaque instance)
# ---------------------------------------------------------------------------
def collecter_api() -> Dict[str, Any]:
    def une(nom_url):
        nom, url = nom_url
        r = {"name": nom, "up": 0, "http_code": None, "latency_ms": None, "etat": 3,
             "statut": None, "stockage_ok": None, "zkp_ok": None, "zkp_simulation": None,
             "noeuds_configures": None, "noeuds_disponibles": None, "quorum_atteint": None,
             "error": None}
        try:
            code, corps, latence = http_get(url.rstrip("/") + "/api/health")
            r.update(http_code=code, latency_ms=latence)
            sante = json.loads(corps)
            r["up"] = 1 if code == 200 else 0
            r["statut"] = sante.get("statut")
            r["etat"] = ETATS_API.get(sante.get("statut"), 2)
            for cle in ("stockage_ok", "zkp_ok", "zkp_simulation", "quorum_atteint"):
                if cle in sante:
                    r[cle] = int(bool(sante[cle]))
            for cle in ("noeuds_configures", "noeuds_disponibles"):
                if isinstance(sante.get(cle), int):
                    r[cle] = sante[cle]
        except Exception as exc:
            r["error"] = erreur_courte(exc)
        return r

    instances = en_parallele(une, couples(conf("FACEIN_API_URLS")))
    return {
        "instances": instances,
        "instances_total": len(instances),
        "instances_up": sum(i["up"] for i in instances),
        "instances_en_ligne": sum(1 for i in instances if i["etat"] == 0),
        "stockage_ko": sum(1 for i in instances if i["stockage_ok"] == 0),
        "zkp_ko": sum(1 for i in instances if i["zkp_ok"] == 0),
        "zkp_simulation": max((i["zkp_simulation"] or 0 for i in instances), default=0),
    }


# ---------------------------------------------------------------------------
# Nœuds gRPC et consensus (transport TCP + GET /status publié par chaque nœud)
# ---------------------------------------------------------------------------
def url_etat_noeud(hote: str) -> str:
    """Route /status publiée par le nœud (monitoring/etat.py) sur son port interne."""
    return f"http://{hote}:{int(conf('FACEIN_NODE_STATUS_PORT') or '9101')}/status"


def collecter_nodes() -> Dict[str, Any]:
    statut_config = conf("FACEIN_NODE_STATUS_URLS")
    statuts = dict(couples(statut_config)) if statut_config else {}

    def un(nom_cible):
        nom, cible = nom_cible
        hote, port = hote_port(cible)
        transport, connexion_ms = tcp_ok(hote, port)
        r = {"name": nom, "transport_up": int(transport), "connect_ms": connexion_ms,
             "status_up": 0, "grpc_serving": 0, "grpc_latency_ms": None,
             "uptime_s": None, "peers_online": None, "peers_total": None,
             "max_heartbeat_age_s": None, "transitions_total": None,
             "decisions_total": None, "acceptees_total": None, "refusees_total": None,
             "erreurs_total": None, "derniere_latence_ms": None, "quorum_possible": None,
             "engagements_actifs": None, "cert_jours_restants": None,
             "vu_en_ligne_par": 0, "derniere_participation_age_s": None, "error": None,
             "_peers": []}
        try:
            url_status = statuts.get(nom) or url_etat_noeud(hote)
            code, corps, _ = http_get(url_status)
            if code != 200:
                raise RuntimeError(f"HTTP {code}")
            etat = json.loads(corps)
            r["status_up"] = 1
            grpc = etat.get("grpc") or {}
            r["grpc_serving"] = int(bool(grpc.get("serving")))
            r["grpc_latency_ms"] = grpc.get("latency_ms")
            r["uptime_s"] = etat.get("uptime_s")
            pairs = etat.get("peers") or []
            r["_peers"] = pairs
            r["peers_total"] = len(pairs)
            r["peers_online"] = sum(1 for p in pairs if p.get("status") == "online")
            ages = [p["last_heartbeat_age_s"] for p in pairs if p.get("last_heartbeat_age_s") is not None]
            r["max_heartbeat_age_s"] = max(ages) if ages else None
            r["transitions_total"] = sum(int(p.get("transitions_total") or 0) for p in pairs)
            c = etat.get("consensus") or {}
            for cle in ("decisions_total", "acceptees_total", "refusees_total", "erreurs_total",
                        "derniere_latence_ms"):
                r[cle] = c.get(cle)
            r["quorum_possible"] = int(bool(c.get("quorum_possible")))
            r["engagements_actifs"] = etat.get("engagements_actifs")
            certificat = etat.get("certificat") or {}
            r["cert_jours_restants"] = certificat.get("jours_restants")
        except Exception as exc:
            r["error"] = erreur_courte(exc)
        return r

    noeuds = en_parallele(un, couples(conf("FACEIN_NODES")))

    # Vue croisée : combien de pairs voient chaque nœud en ligne, et dernière
    # participation de ce nœud à un vote coordonné par un autre nœud.
    for n in noeuds:
        for autre in noeuds:
            if autre is n:
                continue
            for p in autre["_peers"]:
                if (p.get("node_id") or "").casefold() != n["name"].casefold():
                    continue
                if p.get("status") == "online":
                    n["vu_en_ligne_par"] += 1
                age = p.get("derniere_participation_age_s")
                if age is not None and (n["derniere_participation_age_s"] is None
                                        or age < n["derniere_participation_age_s"]):
                    n["derniere_participation_age_s"] = age
    for n in noeuds:
        del n["_peers"]

    total = len(noeuds)
    majorite = total // 2 + 1
    serving = sum(n["grpc_serving"] for n in noeuds)
    return {
        "nodes": noeuds,
        "nodes_total": total,
        "majorite": majorite,
        "transport_up": sum(n["transport_up"] for n in noeuds),
        "status_up": sum(n["status_up"] for n in noeuds),
        "grpc_serving": serving,
        "quorum_grpc": int(serving >= majorite),
        # Au moins un nœud voit assez de pairs joignables pour atteindre le seuil
        "consensus_possible": int(any(n["quorum_possible"] == 1 for n in noeuds)),
        "decisions_total": sum(n["decisions_total"] or 0 for n in noeuds),
        "refusees_total": sum(n["refusees_total"] or 0 for n in noeuds),
        "erreurs_total": sum(n["erreurs_total"] or 0 for n in noeuds),
        "transitions_total": sum(n["transitions_total"] or 0 for n in noeuds),
        "max_heartbeat_age_s": max((n["max_heartbeat_age_s"] or 0 for n in noeuds), default=0),
    }


# ---------------------------------------------------------------------------
# Patroni (API REST : /cluster et /history)
# ---------------------------------------------------------------------------
def collecter_patroni() -> Dict[str, Any]:
    cibles = couples(conf("FACEIN_PATRONI_URLS"))
    ca_patroni = conf("FACEIN_PATRONI_CA")
    contexte = ssl.create_default_context(cafile=ca_patroni) if ca_patroni else None

    def joignable(nom_url):
        nom, url = nom_url
        try:
            code, corps, latence = http_get(url.rstrip("/") + "/cluster", contexte=contexte)
            return nom, url, code, json.loads(corps) if code == 200 else None, latence
        except Exception as exc:
            return nom, url, None, None, erreur_courte(exc)

    reponses = en_parallele(joignable, cibles)
    api_joignables = sum(1 for r in reponses if r[3] is not None)
    cluster = next((r[3] for r in reponses if r[3] is not None), None)
    url_ok = next((r[1] for r in reponses if r[3] is not None), None)
    resultat = {"api_total": len(cibles), "api_joignables": api_joignables,
                "members": [], "leaders": 0, "replicas_streaming": 0, "members_running": 0,
                "max_lag_bytes": 0, "timeline": None, "failovers_total": None, "error": None}
    if cluster is None:
        resultat["error"] = "aucune API Patroni joignable"
        return resultat

    membres = []
    for m in cluster.get("members") or []:
        role = m.get("role")
        lag = m.get("lag")
        membres.append({
            "name": m.get("name"),
            "role": role,
            "est_leader": int(role in ("leader", "standby_leader")),
            "state": m.get("state"),
            "running": int(m.get("state") in ("running", "streaming")),
            "lag_bytes": lag if isinstance(lag, int) else (0 if role == "leader" else None),
            "timeline": m.get("timeline"),
        })
    resultat["members"] = membres
    resultat["leaders"] = sum(m["est_leader"] for m in membres)
    resultat["members_running"] = sum(m["running"] for m in membres)
    resultat["replicas_streaming"] = sum(
        1 for m in membres if not m["est_leader"] and m["state"] == "streaming"
    )
    lags = [m["lag_bytes"] for m in membres if isinstance(m["lag_bytes"], int)]
    resultat["max_lag_bytes"] = max(lags) if lags else 0
    resultat["timeline"] = max((m["timeline"] for m in membres if isinstance(m["timeline"], int)),
                               default=None)
    try:
        code, corps, _ = http_get(url_ok.rstrip("/") + "/history", contexte=contexte)
        if code == 200:
            resultat["failovers_total"] = len(json.loads(corps))
    except Exception as exc:
        resultat["error"] = erreur_courte(exc)
    return resultat


# ---------------------------------------------------------------------------
# PostgreSQL (SQL en lecture seule, rôle de supervision pg_monitor)
# ---------------------------------------------------------------------------
def collecter_postgres() -> Dict[str, Any]:
    mot_de_passe = os.getenv("FACEIN_PG_PASSWORD") or os.getenv("MONITORING_DB_PASSWORD", "")
    resultat = {"configure": int(bool(mot_de_passe)), "up": 0, "latency_ms": None,
                "connexions_total": None, "connexions_actives": None,
                "connexions_attente_verrou": None, "connexions_max": None,
                "connexions_pct": None, "replicas_connectees": None,
                "max_replay_lag_bytes": None, "deadlocks_total": None,
                "rollbacks_total": None, "est_primaire": None, "error": None}
    if not mot_de_passe:
        resultat["error"] = "FACEIN_PG_PASSWORD et MONITORING_DB_PASSWORD absents : collecte SQL désactivée"
        return resultat
    try:
        import psycopg2  # présent dans l'image de la passerelle de collecte
    except ImportError as exc:
        resultat["error"] = erreur_courte(exc)
        return resultat

    debut = time.monotonic()
    try:
        connexion = psycopg2.connect(
            host=conf("FACEIN_PG_HOST"), port=int(conf("FACEIN_PG_PORT")),
            dbname=conf("FACEIN_PG_DB"), user=conf("FACEIN_PG_USER"), password=mot_de_passe,
            connect_timeout=int(DELAI_S), application_name="zabbix-facein",
            options="-c statement_timeout=3000 -c default_transaction_read_only=on",
            # PostgreSQL n'accepte que TLS (hostssl) ; verify-ca si l'autorité est fournie
            **({"sslmode": conf("FACEIN_PG_SSLMODE"), "sslrootcert": conf("FACEIN_PG_SSLROOTCERT")}
               if conf("FACEIN_PG_SSLROOTCERT") else {"sslmode": conf("FACEIN_PG_SSLMODE")}),
        )
    except Exception as exc:
        resultat["error"] = erreur_courte(exc)
        return resultat
    try:
        with connexion, connexion.cursor() as c:
            c.execute("SELECT 1")
            c.fetchone()
            resultat["latency_ms"] = round((time.monotonic() - debut) * 1000, 1)
            resultat["up"] = 1
            c.execute("""
                SELECT count(*),
                       count(*) FILTER (WHERE state = 'active'),
                       count(*) FILTER (WHERE wait_event_type = 'Lock'),
                       current_setting('max_connections')::int,
                       NOT pg_is_in_recovery()
                FROM pg_stat_activity WHERE backend_type = 'client backend'
            """)
            total, actives, verrou, maximum, primaire = c.fetchone()
            resultat.update(connexions_total=total, connexions_actives=actives,
                            connexions_attente_verrou=verrou, connexions_max=maximum,
                            connexions_pct=round(100.0 * total / maximum, 1) if maximum else None,
                            est_primaire=int(bool(primaire)))
            c.execute("""
                SELECT count(*),
                       COALESCE(max(pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn)), 0)::bigint
                FROM pg_stat_replication
            """ if primaire else "SELECT 0, 0")
            replicas, lag = c.fetchone()
            resultat.update(replicas_connectees=replicas, max_replay_lag_bytes=lag)
            c.execute("""
                SELECT COALESCE(sum(deadlocks), 0)::bigint, COALESCE(sum(xact_rollback), 0)::bigint
                FROM pg_stat_database
            """)
            resultat["deadlocks_total"], resultat["rollbacks_total"] = c.fetchone()
    except Exception as exc:
        resultat["error"] = erreur_courte(exc)
    finally:
        connexion.close()
    return resultat


# ---------------------------------------------------------------------------
# etcd (/health et métriques /metrics de chaque membre)
# ---------------------------------------------------------------------------
METRIQUES_ETCD = {
    "etcd_server_has_leader": "has_leader",
    "etcd_server_is_leader": "is_leader",
    "etcd_server_leader_changes_seen_total": "leader_changes_total",
    "etcd_server_proposals_failed_total": "proposals_failed_total",
    "etcd_server_proposals_pending": "proposals_pending",
    "etcd_mvcc_db_total_size_in_bytes": "db_size_bytes",
}


def lire_metriques_prometheus(texte: str, noms: Dict[str, str]) -> Dict[str, float]:
    valeurs = {}
    for ligne in texte.splitlines():
        if not ligne or ligne.startswith("#"):
            continue
        nom = ligne.split("{", 1)[0].split(" ", 1)[0]
        if nom in noms:
            try:
                valeurs[noms[nom]] = float(ligne.rsplit(" ", 1)[1])
            except (IndexError, ValueError):
                continue
    return valeurs


def collecter_etcd() -> Dict[str, Any]:
    def un(nom_url):
        nom, url = nom_url
        r = {"name": nom, "healthy": 0, "latency_ms": None, "has_leader": None, "is_leader": None,
             "leader_changes_total": None, "proposals_failed_total": None,
             "proposals_pending": None, "db_size_bytes": None, "error": None}
        try:
            code, corps, latence = http_get(url.rstrip("/") + "/health")
            r["latency_ms"] = latence
            r["healthy"] = int(code == 200 and json.loads(corps).get("health") in (True, "true"))
            code, corps, _ = http_get(url.rstrip("/") + "/metrics")
            if code == 200:
                for cle, valeur in lire_metriques_prometheus(corps.decode("utf-8", "replace"),
                                                             METRIQUES_ETCD).items():
                    r[cle] = int(valeur) if cle != "db_size_bytes" else valeur
        except Exception as exc:
            r["error"] = erreur_courte(exc)
        return r

    membres = en_parallele(un, couples(conf("FACEIN_ETCD_URLS")))
    total = len(membres)
    sains = sum(m["healthy"] for m in membres)
    return {
        "members": membres,
        "members_total": total,
        "members_healthy": sains,
        "quorum": int(sains >= total // 2 + 1) if total else 0,
        "leaders": sum(1 for m in membres if m["is_leader"] == 1),
        "leader_changes_max": max((m["leader_changes_total"] or 0 for m in membres), default=0),
    }


# ---------------------------------------------------------------------------
# HAProxy (page de statistiques CSV de chaque instance)
# ---------------------------------------------------------------------------
def entier(valeur: str) -> Optional[int]:
    return int(valeur) if valeur and valeur.lstrip("-").isdigit() else None


def collecter_haproxy() -> Dict[str, Any]:
    def une(nom_url):
        nom, url = nom_url
        r = {"instance": nom, "up": 0, "latency_ms": None, "backends": [], "servers": [],
             "frontends": [], "error": None}
        try:
            code, corps, latence = http_get(url)
            if code != 200:
                raise RuntimeError(f"HTTP {code}")
            r["up"], r["latency_ms"] = 1, latence
            texte = corps.decode("utf-8", "replace").lstrip("# ")
            for ligne in csv.DictReader(io.StringIO(texte)):
                px, sv = ligne.get("pxname"), ligne.get("svname")
                if not px or px == "stats":
                    continue
                commun = {"instance": nom, "proxy": px, "status": ligne.get("status"),
                          "sessions": entier(ligne.get("scur")),
                          "hrsp_5xx": entier(ligne.get("hrsp_5xx")),
                          "erreurs_requete": entier(ligne.get("ereq")),
                          "erreurs_connexion": entier(ligne.get("econ")),
                          "erreurs_reponse": entier(ligne.get("eresp")),
                          "rtime_ms": entier(ligne.get("rtime"))}
                if sv == "FRONTEND":
                    r["frontends"].append(commun)
                elif sv == "BACKEND":
                    commun["servers_up"] = entier(ligne.get("act")) or 0
                    r["backends"].append(commun)
                else:
                    commun.update(server=sv, up=int((ligne.get("status") or "").startswith("UP")),
                                  check_status=ligne.get("check_status"))
                    r["servers"].append(commun)
            for b in r["backends"]:
                serveurs = [s for s in r["servers"] if s["proxy"] == b["proxy"]]
                b["servers_total"] = len(serveurs)
                b["servers_down"] = sum(1 for s in serveurs if not s["up"])
        except Exception as exc:
            r["error"] = erreur_courte(exc)
        return r

    instances = en_parallele(une, couples(conf("FACEIN_HAPROXY_STATS")))
    return {
        "instances": [{"instance": i["instance"], "up": i["up"], "latency_ms": i["latency_ms"],
                       "error": i["error"]} for i in instances],
        "backends": [b for i in instances for b in i["backends"]],
        "frontends": [f for i in instances for f in i["frontends"]],
        "servers": [s for i in instances for s in i["servers"]],
        "instances_up": sum(i["up"] for i in instances),
        "servers_down": sum(1 for i in instances for s in i["servers"] if not s["up"]),
    }


# ---------------------------------------------------------------------------
# NGINX (HTTP, HTTPS, routage, stub_status, certificat servi)
# ---------------------------------------------------------------------------
def contexte_tls(ca: Optional[str]) -> Tuple[ssl.SSLContext, Optional[str]]:
    contexte = ssl.create_default_context()
    if not ca:
        return contexte, None
    if not os.path.isfile(ca):
        return contexte, f"CA NGINX introuvable : {ca}"
    try:
        contexte.load_verify_locations(cafile=ca)
    except (OSError, ssl.SSLError) as exc:
        return contexte, f"CA NGINX invalide : {erreur_courte(exc)}"
    return contexte, None


def collecter_nginx() -> Dict[str, Any]:
    hote = conf("FACEIN_NGINX_HOST")
    nom_serveur = conf("FACEIN_NGINX_SERVER_NAME")
    port_https = int(conf("FACEIN_NGINX_HTTPS_PORT") or "443")
    contexte, erreur_ca = contexte_tls(conf("FACEIN_NGINX_CA"))
    r = {"http_redirect": 0, "http_code": None, "https_up": 0, "https_code": None,
         "https_latency_ms": None, "api_via_nginx": 0, "api_code": None, "popup_code": None,
         "tls_verifie": 0, "cert_jours_restants": None, "status_up": 0,
         "connexions_actives": None, "requetes_total": None, "connexions_lecture": None,
         "connexions_ecriture": None, "connexions_attente": None, "error": None}

    def https(chemin):
        # Le nom de serveur attendu par le certificat (SNI + vérification) est
        # conservé en se connectant à l'adresse du service Docker.
        connexion = ssl_connexion(hote, port_https, contexte, nom_serveur)
        try:
            requete = f"GET {chemin} HTTP/1.1\r\nHost: {nom_serveur}\r\nConnection: close\r\n\r\n"
            connexion.sendall(requete.encode("ascii"))
            premiere = connexion.recv(256).split(b"\r\n", 1)[0]
            return int(premiere.split()[1])
        finally:
            connexion.close()

    erreurs = [erreur_ca] if erreur_ca else []
    try:
        code, _, _ = http_get(f"http://{hote}/", suivre=False)
        r["http_code"], r["http_redirect"] = code, int(code in (301, 308))
    except Exception as exc:
        erreurs.append(erreur_courte(exc))
    try:
        debut = time.monotonic()
        r["https_code"] = https("/healthz")
        r["https_latency_ms"] = round((time.monotonic() - debut) * 1000, 1)
        r["https_up"] = int(r["https_code"] in (200, 204))
        r["tls_verifie"] = 1
        r["api_code"] = https("/api/health")
        r["api_via_nginx"] = int(r["api_code"] == 200)
        r["popup_code"] = https("/popup/")
        r["cert_jours_restants"] = jours_restants_certificat_servi(hote, port_https, contexte, nom_serveur)
    except Exception as exc:
        erreurs.append(erreur_courte(exc))
    try:
        code, corps, _ = http_get(conf("FACEIN_NGINX_STATUS_URL"))
        if code == 200:
            r.update(lire_stub_status(corps.decode("ascii", "replace")))
            r["status_up"] = 1
    except Exception as exc:
        erreurs.append(erreur_courte(exc))
    r["error"] = " | ".join(erreurs)[:LONGUEUR_MAX_ERREUR] or None
    return r


def lire_stub_status(texte: str) -> Dict[str, int]:
    """Format de ngx_http_stub_status_module."""
    nombres = [int(n) for n in re.findall(r"\d+", texte)]
    if len(nombres) < 7:
        raise ValueError("réponse stub_status inattendue")
    return {"connexions_actives": nombres[0], "requetes_total": nombres[3],
            "connexions_lecture": nombres[4], "connexions_ecriture": nombres[5],
            "connexions_attente": nombres[6]}


def ssl_connexion(hote: str, port: int, contexte: ssl.SSLContext, nom: str) -> ssl.SSLSocket:
    brut = socket.create_connection((hote, port), timeout=DELAI_S)
    try:
        return contexte.wrap_socket(brut, server_hostname=nom)
    except Exception:
        brut.close()
        raise


def jours_restants_certificat_servi(hote, port, contexte, nom) -> Optional[float]:
    connexion = ssl_connexion(hote, port, contexte, nom)
    try:
        apres = connexion.getpeercert().get("notAfter")
    finally:
        connexion.close()
    return round((ssl.cert_time_to_seconds(apres) - time.time()) / 86400, 2) if apres else None


# ---------------------------------------------------------------------------
# Docker (proxy en lecture seule vers le socket Docker)
# ---------------------------------------------------------------------------
def collecter_docker() -> Dict[str, Any]:
    base = conf("FACEIN_DOCKER_URL").rstrip("/")

    def get_json(chemin):
        # Les statistiques Docker peuvent prendre plusieurs secondes par conteneur
        code, corps, _ = http_get(base + chemin, delai=DELAI_DOCKER_S)
        if code != 200:
            raise RuntimeError(f"HTTP {code} sur {chemin.split('?')[0]}")
        return json.loads(corps)

    resultat = {"up": 0, "projet": None, "containers": [], "total": 0, "running": 0,
                "unhealthy": 0, "error": None}
    try:
        projet = conf("FACEIN_DOCKER_PROJECT")
        if not projet:
            raise ValueError("FACEIN_DOCKER_PROJECT non configuré")
        resultat["projet"] = projet
        filtre = urllib.request.quote(json.dumps({"label": [f"com.docker.compose.project={projet}"]}))
        liste = get_json(f"/containers/json?all=1&filters={filtre}")
        resultat["up"] = 1
    except Exception as exc:
        resultat["error"] = erreur_courte(exc)
        return resultat

    def detail(c):
        ident = c["Id"]
        labels = c.get("Labels") or {}
        d = {"name": (c.get("Names") or ["?"])[0].lstrip("/"),
             "service": labels.get("com.docker.compose.service", "?"),
             "state": c.get("State"), "running": int(c.get("State") == "running"),
             "health": None, "health_ok": None, "restart_count": None, "oom_killed": None,
             "exit_code": None, "uptime_s": None, "cpu_ns_total": None,
             "memoire_octets": None, "memoire_limite_octets": None, "memoire_pct": None,
             "error": None}
        try:
            inspect = get_json(f"/containers/{ident}/json")
            etat = inspect.get("State") or {}
            sante = (etat.get("Health") or {}).get("Status")
            d.update(health=sante or "none",
                     health_ok=None if not sante else int(sante == "healthy"),
                     restart_count=inspect.get("RestartCount"),
                     oom_killed=int(bool(etat.get("OOMKilled"))),
                     exit_code=etat.get("ExitCode"))
            debut = etat.get("StartedAt", "")[:19]
            if d["running"] and debut:
                # StartedAt est en UTC (ex. 2026-12-01T19:33:54.123Z)
                d["uptime_s"] = int(time.time() - calendar.timegm(time.strptime(debut, "%Y-%m-%dT%H:%M:%S")))
            if d["running"]:
                stats = get_json(f"/containers/{ident}/stats?stream=false&one-shot=true")
                d["cpu_ns_total"] = (stats.get("cpu_stats", {}).get("cpu_usage") or {}).get("total_usage")
                memoire = stats.get("memory_stats") or {}
                cache = (memoire.get("stats") or {}).get("inactive_file", 0)
                utilise = memoire.get("usage")
                if isinstance(utilise, int):
                    d["memoire_octets"] = max(0, utilise - (cache or 0))
                    limite = memoire.get("limit")
                    d["memoire_limite_octets"] = limite
                    if limite:
                        d["memoire_pct"] = round(100.0 * d["memoire_octets"] / limite, 2)
        except Exception as exc:
            d["error"] = erreur_courte(exc)
        return d

    conteneurs = en_parallele(detail, liste)
    resultat.update(
        containers=sorted(conteneurs, key=lambda c: c["service"]),
        total=len(conteneurs),
        running=sum(c["running"] for c in conteneurs),
        unhealthy=sum(1 for c in conteneurs if c["health_ok"] == 0),
    )
    return resultat


# ---------------------------------------------------------------------------
# Certificats TLS / mTLS (fichiers publics + certificats réellement servis)
# ---------------------------------------------------------------------------
def charger_certificat(chemin: str):
    from cryptography import x509
    with open(chemin, "rb") as f:
        donnees = f.read(256 * 1024)
    if b"PRIVATE KEY" in donnees:
        raise ValueError("fichier refusé : il contient une clé privée")
    return x509.load_pem_x509_certificate(donnees)


def verifier_ca(certificat) -> None:
    from cryptography import x509

    try:
        contraintes = certificat.extensions.get_extension_for_class(x509.BasicConstraints).value
    except x509.ExtensionNotFound as exc:
        raise ValueError("extension BasicConstraints absente") from exc
    if not contraintes.ca:
        raise ValueError("BasicConstraints n'autorise pas le rôle CA")

    try:
        usage = certificat.extensions.get_extension_for_class(x509.KeyUsage).value
    except x509.ExtensionNotFound:
        usage = None
    if usage is not None and not usage.key_cert_sign:
        raise ValueError("KeyUsage n'autorise pas la signature de certificats")

    maintenant = datetime.datetime.now(datetime.timezone.utc)
    if not certificat.not_valid_before_utc <= maintenant <= certificat.not_valid_after_utc:
        raise ValueError("CA expirée ou pas encore valide")


def nom_commun(certificat) -> str:
    from cryptography.x509.oid import NameOID
    attributs = certificat.subject.get_attributes_for_oid(NameOID.COMMON_NAME)
    return str(attributs[0].value) if attributs else ""


def collecter_tls() -> Dict[str, Any]:
    from cryptography.hazmat.primitives import serialization

    maintenant = time.time()
    chemins = []
    for motif in filter(None, (m.strip() for m in conf("FACEIN_CERT_GLOB").split(","))):
        chemins.extend(sorted(glob.glob(motif)))
    cas = []
    erreurs_ca = []
    for variable, chemin_ca in (
        ("FACEIN_CA_CERT", conf("FACEIN_CA_CERT")),
        ("FACEIN_NGINX_CA", conf("FACEIN_NGINX_CA")),
    ):
        if not chemin_ca:
            continue
        try:
            ca = charger_certificat(chemin_ca)
            verifier_ca(ca)
            cas.append(ca)
        except (OSError, ValueError) as exc:
            erreurs_ca.append(f"{variable} ({chemin_ca}) : {erreur_courte(exc)}")
    if not cas and not erreurs_ca:
        erreurs_ca.append("Aucune CA de confiance configurée")

    def empreinte(certificat) -> str:
        return hashlib.sha256(certificat.public_bytes(serialization.Encoding.DER)).hexdigest()

    fichiers, empreintes = [], {}
    for chemin in dict.fromkeys(chemins):
        nom = os.path.basename(chemin)
        if nom.endswith(".key") or "privkey" in nom:
            continue  # jamais de clé privée
        f = {"name": nom, "present": 0, "cn": None, "not_before": None, "not_after": None,
             "jours_restants": None, "valide_maintenant": 0, "chaine_ok": None, "auto_signe": None,
             "error": None}
        try:
            certificat = charger_certificat(chemin)
            debut = certificat.not_valid_before_utc.timestamp()
            fin = certificat.not_valid_after_utc.timestamp()
            auto_signe = certificat.issuer == certificat.subject
            f.update(present=1, cn=nom_commun(certificat), not_before=int(debut), not_after=int(fin),
                     jours_restants=round((fin - maintenant) / 86400, 2),
                     valide_maintenant=int(debut <= maintenant <= fin), auto_signe=int(auto_signe))
            if cas and not auto_signe:
                f["chaine_ok"] = 0
                for ca in cas:
                    try:
                        certificat.verify_directly_issued_by(ca)
                        f["chaine_ok"] = 1
                        break
                    except Exception:
                        continue
            empreintes[empreinte(certificat)] = nom
        except Exception as exc:
            f["error"] = erreur_courte(exc)
        fichiers.append(f)

    def point(nom_cible):
        """Certificat réellement servi : prouve que le service utilise la clé du fichier."""
        nom, cible = nom_cible
        hote, port = hote_port(cible)
        e = {"name": nom, "handshake": 0, "fichier": None, "jours_restants": None, "error": None}
        contexte = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        contexte.check_hostname = False
        contexte.verify_mode = ssl.CERT_NONE  # lecture du certificat servi seulement
        try:
            connexion = ssl_connexion(hote, port, contexte, hote)
            try:
                der = connexion.getpeercert(binary_form=True)
            finally:
                connexion.close()
            from cryptography import x509
            servi = x509.load_der_x509_certificate(der)
            e["handshake"] = 1
            e["fichier"] = empreintes.get(hashlib.sha256(der).hexdigest())
            e["jours_restants"] = round((servi.not_valid_after_utc.timestamp() - maintenant) / 86400, 2)
        except Exception as exc:
            e["error"] = erreur_courte(exc)
        return e

    points = en_parallele(point, couples(conf("FACEIN_TLS_ENDPOINTS")))
    presents = [f for f in fichiers if f["present"]]
    if not conf("FACEIN_CERT_GLOB"):
        erreur_fichiers = "FACEIN_CERT_GLOB non configuré : aucun certificat surveillé"
    elif not fichiers:
        erreur_fichiers = "FACEIN_CERT_GLOB ne correspond à aucun fichier"
    else:
        erreur_fichiers = None
    return {
        "certificats": fichiers,
        "endpoints": points,
        "fichiers_ok": int(erreur_fichiers is None),
        "error": erreur_fichiers,
        "ca_config_ok": int(not erreurs_ca),
        "ca_errors": "; ".join(erreurs_ca),
        "min_jours_restants": min((f["jours_restants"] for f in presents), default=None),
        "expires": sum(1 for f in presents if f["jours_restants"] is not None and f["jours_restants"] <= 0),
        "chaine_ko": sum(1 for f in presents if f["chaine_ok"] == 0),
    }


# ---------------------------------------------------------------------------
# Point d'entrée
# ---------------------------------------------------------------------------
COLLECTEURS = {
    "api": collecter_api, "nodes": collecter_nodes, "patroni": collecter_patroni,
    "postgres": collecter_postgres, "etcd": collecter_etcd, "haproxy": collecter_haproxy,
    "nginx": collecter_nginx, "docker": collecter_docker, "tls": collecter_tls,
}


def collecter_via_passerelle(composant: str) -> Dict[str, Any]:
    """Document produit par la passerelle de collecte pour un composant interne."""
    base = conf("FACEIN_PASSERELLE_URL").rstrip("/")
    code, corps, _ = http_get(f"{base}/collecte/{composant}", delai=DELAI_PASSERELLE_S)
    if code != 200:
        raise RuntimeError(f"passerelle de collecte : HTTP {code}")
    donnees = json.loads(corps)
    if not isinstance(donnees, dict):
        raise ValueError("passerelle de collecte : réponse invalide")
    return donnees


def executer(composant: str, via_passerelle: bool = True) -> Dict[str, Any]:
    """Collecte un composant ; via_passerelle=False force la collecte directe."""
    if composant not in COMPOSANTS:
        raise ValueError(f"composant inconnu : {composant!r}")
    debut = time.monotonic()
    distant = via_passerelle and composant in COMPOSANTS_PASSERELLE and conf("FACEIN_PASSERELLE_URL")
    try:
        if distant:
            # collecte_ok vient de la passerelle (échec d'un collecteur distant inclus)
            donnees = collecter_via_passerelle(composant)
            donnees.setdefault("collecte_ok", 1)
        else:
            donnees = COLLECTEURS[composant]()
            donnees["collecte_ok"] = 1
    except Exception as exc:  # la collecte elle-même a échoué
        donnees = {"collecte_ok": 0, "error": erreur_courte(exc)}
    donnees["collecte_ms"] = round((time.monotonic() - debut) * 1000, 1)
    return donnees


def main(argv: List[str]) -> int:
    if len(argv) != 2 or argv[1] not in COMPOSANTS:
        print(json.dumps({"collecte_ok": 0, "error": f"usage : facein_check.py <{'|'.join(COMPOSANTS)}>"}))
        return 2
    print(json.dumps(executer(argv[1]), ensure_ascii=False, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
