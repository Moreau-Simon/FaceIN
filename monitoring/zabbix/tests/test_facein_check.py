"""Tests unitaires du collecteur Zabbix (facein_check.py).

Les services sont simulés par de vrais serveurs HTTP locaux : chaque test vérifie
la valeur produite pour Zabbix dans un cas nominal, dégradé, indisponible,
invalide ou trop lent.
"""

import datetime
import json
import os
import socket
import ssl
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import facein_check as fc  # noqa: E402


class FauxService:
    """Serveur HTTP local : chemin -> (code, corps, délai en secondes)."""

    def __init__(self, routes):
        self.routes = routes
        routes_ref = routes

        class Gestionnaire(BaseHTTPRequestHandler):
            def do_GET(self):  # noqa: N802
                code, corps, delai = routes_ref.get(self.path, (404, b"", 0))
                if delai:
                    time.sleep(delai)
                if isinstance(corps, (dict, list)):
                    corps = json.dumps(corps).encode()
                elif isinstance(corps, str):
                    corps = corps.encode()
                self.send_response(code)
                self.send_header("Content-Length", str(len(corps)))
                self.end_headers()
                self.wfile.write(corps)

            def log_message(self, *args):
                return

        self.serveur = ThreadingHTTPServer(("127.0.0.1", 0), Gestionnaire)
        self.serveur.daemon_threads = True
        threading.Thread(target=self.serveur.serve_forever, daemon=True).start()
        self.port = self.serveur.server_address[1]
        self.url = f"http://127.0.0.1:{self.port}"

    def arreter(self):
        self.serveur.shutdown()
        self.serveur.server_close()


@pytest.fixture
def services():
    crees = []

    def creer(routes):
        s = FauxService(routes)
        crees.append(s)
        return s

    yield creer
    for s in crees:
        s.arreter()


def port_ferme():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


SANTE_OK = {"statut": "en_ligne", "stockage_ok": True, "zkp_ok": True, "zkp_simulation": False,
            "noeuds_configures": 3, "noeuds_disponibles": 3, "quorum_atteint": True}


# --- Outils -----------------------------------------------------------------
def test_liste_blanche_des_composants(capsys):
    for argument in ("inconnu", "api;id", "../api", ""):
        assert fc.main(["facein_check.py", argument]) == 2
        assert json.loads(capsys.readouterr().out)["collecte_ok"] == 0
    assert fc.main(["facein_check.py", "api", "nodes"]) == 2


def test_couples_refuse_un_nom_invalide():
    assert fc.couples("a=http://x,b=http://y") == [("a", "http://x"), ("b", "http://y")]
    assert fc.couples("node-a:50051") == [("node-a", "node-a:50051")]
    with pytest.raises(ValueError):
        fc.couples("nom invalide=http://x")


def test_erreur_courte_masque_les_secrets():
    texte = fc.erreur_courte(RuntimeError("echec postgresql://user:motdepasse@haproxy:5000 password=abc token=xyz"))
    assert "motdepasse" not in texte and "abc" not in texte and "xyz" not in texte
    assert len(fc.erreur_courte(RuntimeError("x" * 1000))) <= fc.LONGUEUR_MAX_ERREUR


def test_http_get_refuse_les_schemas_non_http():
    with pytest.raises(ValueError):
        fc.http_get("file:///etc/passwd")


def test_collecte_en_echec_produit_un_document_exploitable(monkeypatch):
    monkeypatch.setitem(fc.COLLECTEURS, "api", lambda: 1 / 0)
    doc = fc.executer("api", via_passerelle=False)
    assert doc["collecte_ok"] == 0 and "ZeroDivisionError" in doc["error"]


# --- API --------------------------------------------------------------------
def test_api_en_ligne_degradee_et_indisponible(services, monkeypatch):
    ok = services({"/api/health": (200, SANTE_OK, 0)})
    degrade = services({"/api/health": (200, {**SANTE_OK, "statut": "degrade", "stockage_ok": False,
                                               "quorum_atteint": False, "noeuds_disponibles": 1}, 0)})
    monkeypatch.setenv("FACEIN_API_URLS",
                       f"api={ok.url},api-2={degrade.url},api-3=http://127.0.0.1:{port_ferme()}")
    doc = fc.collecter_api()
    i = {x["name"]: x for x in doc["instances"]}
    assert (i["api"]["up"], i["api"]["etat"], i["api"]["stockage_ok"]) == (1, 0, 1)
    assert (i["api-2"]["etat"], i["api-2"]["stockage_ok"], i["api-2"]["quorum_atteint"]) == (1, 0, 0)
    assert i["api-3"]["up"] == 0 and i["api-3"]["etat"] == 3 and i["api-3"]["error"]
    assert (doc["instances_up"], doc["instances_en_ligne"], doc["stockage_ko"]) == (2, 1, 1)


def test_api_reponse_invalide_et_simulation_zkp(services, monkeypatch):
    invalide = services({"/api/health": (200, "pas du json", 0)})
    simulee = services({"/api/health": (200, {**SANTE_OK, "zkp_simulation": True}, 0)})
    monkeypatch.setenv("FACEIN_API_URLS", f"a={invalide.url},b={simulee.url}")
    doc = fc.collecter_api()
    a, b = doc["instances"]
    assert a["etat"] == 3 and "JSONDecodeError" in a["error"]
    assert b["zkp_simulation"] == 1 and doc["zkp_simulation"] == 1


def test_api_delai_depasse(services, monkeypatch):
    lent = services({"/api/health": (200, SANTE_OK, 1.5)})
    monkeypatch.setattr(fc, "DELAI_S", 0.3)
    monkeypatch.setenv("FACEIN_API_URLS", f"lent={lent.url}")
    debut = time.monotonic()
    doc = fc.collecter_api()
    assert time.monotonic() - debut < 1.2  # le délai borne réellement la collecte
    assert doc["instances"][0]["up"] == 0
    assert "timed out" in doc["instances"][0]["error"] or "Timeout" in doc["instances"][0]["error"]


# --- Nœuds et consensus -----------------------------------------------------
def etat_noeud(nom, pairs_status, serving=True, participation=None):
    pairs = []
    for pair, statut in pairs_status.items():
        pairs.append({"address": f"{pair}:5005x", "node_id": pair, "status": statut,
                      "consecutive_failures": 0 if statut == "online" else 3,
                      "last_heartbeat_age_s": 2.0 if statut == "online" else None,
                      "transitions_total": 1, "derniere_participation_age_s": (participation or {}).get(pair)})
    return {"node_id": nom, "uptime_s": 100, "grpc": {"serving": serving, "latency_ms": 3.0},
            "consensus": {"decisions_total": 4, "acceptees_total": 3, "refusees_total": 1,
                          "erreurs_total": 0, "derniere_latence_ms": 120.0, "quorum_possible": True,
                          "seuil": 2, "noeuds_configures": 3, "noeuds_joignables": 3},
            "peers": pairs, "engagements_actifs": 5, "certificat": {"jours_restants": 300.0}}


def _noeuds_locaux(monkeypatch, ports):
    """Chaque faux nœud : même port pour le transport TCP et pour /status."""
    monkeypatch.setattr(fc, "hote_port", lambda cible: ("127.0.0.1", int(cible.rsplit(":", 1)[1])))
    monkeypatch.setenv("FACEIN_NODES", ",".join(f"{nom}=x:{port}" for nom, port in ports.items()))
    monkeypatch.setenv("FACEIN_NODE_STATUS_URLS",
                       ",".join(f"{nom}=http://127.0.0.1:{port}/status" for nom, port in ports.items()))


def test_noeuds_status_sur_le_port_interne_de_chaque_noeud(monkeypatch):
    """Dans la passerelle, chaque nœud publie /status sur son propre hôte, port 9101."""
    monkeypatch.delenv("FACEIN_NODE_STATUS_PORT", raising=False)
    assert fc.url_etat_noeud("node-a") == "http://node-a:9101/status"
    assert fc.url_etat_noeud("node-c") == "http://node-c:9101/status"
    monkeypatch.setenv("FACEIN_NODE_STATUS_PORT", "9200")
    assert fc.url_etat_noeud("node-b") == "http://node-b:9200/status"


# --- Passerelle de collecte -------------------------------------------------
def test_composants_internes_demandes_a_la_passerelle(services, monkeypatch):
    passerelle = services({"/collecte/api": (200, {"instances_up": 2, "collecte_ok": 1}, 0)})
    monkeypatch.setenv("FACEIN_PASSERELLE_URL", passerelle.url)
    monkeypatch.setitem(fc.COLLECTEURS, "api", lambda: pytest.fail("collecte directe interdite"))
    doc = fc.executer("api")
    assert doc["instances_up"] == 2 and doc["collecte_ok"] == 1 and "collecte_ms" in doc


def test_passerelle_injoignable_signalee(monkeypatch):
    monkeypatch.setenv("FACEIN_PASSERELLE_URL", f"http://127.0.0.1:{port_ferme()}")
    doc = fc.executer("nodes")
    assert doc["collecte_ok"] == 0 and doc["error"]


def test_passerelle_erreur_http_et_reponse_invalide(services, monkeypatch):
    p = services({"/collecte/etcd": (500, "erreur", 0), "/collecte/patroni": (200, [1, 2], 0)})
    monkeypatch.setenv("FACEIN_PASSERELLE_URL", p.url)
    assert "HTTP 500" in fc.executer("etcd")["error"]
    assert fc.executer("patroni")["collecte_ok"] == 0


def test_collecte_directe_sans_passerelle(monkeypatch):
    """Passerelle (URL vide) ou appel explicite : jamais de boucle vers une passerelle."""
    monkeypatch.setitem(fc.COLLECTEURS, "haproxy", lambda: {"servers_down": 0})
    monkeypatch.setenv("FACEIN_PASSERELLE_URL", "http://127.0.0.1:1")
    assert fc.executer("haproxy", via_passerelle=False)["servers_down"] == 0
    monkeypatch.setenv("FACEIN_PASSERELLE_URL", "")
    assert fc.executer("haproxy")["collecte_ok"] == 1


def test_composants_hote_jamais_via_la_passerelle(monkeypatch):
    monkeypatch.setenv("FACEIN_PASSERELLE_URL", "http://127.0.0.1:1")
    for composant in ("nginx", "docker", "tls"):
        monkeypatch.setitem(fc.COLLECTEURS, composant, lambda: {"local": 1})
        assert fc.executer(composant)["local"] == 1


def test_noeuds_quorum_et_vue_croisee(services, monkeypatch):
    a = services({"/status": (200, etat_noeud("node-a", {"node-b": "online", "node-c": "offline"},
                                              participation={"node-b": 4.0}), 0)})
    b = services({"/status": (200, etat_noeud("node-b", {"node-a": "online", "node-c": "offline"}), 0)})
    _noeuds_locaux(monkeypatch, {"node-a": a.port, "node-b": b.port, "node-c": port_ferme()})
    doc = fc.collecter_nodes()
    n = {x["name"]: x for x in doc["nodes"]}
    assert (doc["nodes_total"], doc["majorite"], doc["grpc_serving"], doc["quorum_grpc"]) == (3, 2, 2, 1)
    assert n["node-c"]["transport_up"] == 0 and n["node-c"]["grpc_serving"] == 0
    assert n["node-a"]["vu_en_ligne_par"] == 1 and n["node-c"]["vu_en_ligne_par"] == 0
    assert n["node-b"]["derniere_participation_age_s"] == 4.0
    assert n["node-a"]["peers_online"] == 1 and n["node-a"]["max_heartbeat_age_s"] == 2.0
    assert doc["decisions_total"] == 8 and doc["refusees_total"] == 2
    assert doc["consensus_possible"] == 1


def test_noeuds_perte_de_quorum(services, monkeypatch):
    a = services({"/status": (200, etat_noeud("node-a", {}, serving=True), 0)})
    b = services({"/status": (200, etat_noeud("node-b", {}, serving=False), 0)})
    _noeuds_locaux(monkeypatch, {"node-a": a.port, "node-b": b.port, "node-c": port_ferme()})
    doc = fc.collecter_nodes()
    assert doc["grpc_serving"] == 1 and doc["quorum_grpc"] == 0
    assert doc["consensus_possible"] == 1  # node-a se croit encore en mesure de voter


def test_noeud_statut_invalide(services, monkeypatch):
    a = services({"/status": (500, b'{"error": "etat indisponible"}', 0)})
    _noeuds_locaux(monkeypatch, {"node-a": a.port})
    n = fc.collecter_nodes()["nodes"][0]
    assert n["transport_up"] == 1 and n["status_up"] == 0 and "HTTP 500" in n["error"]


# --- Patroni ----------------------------------------------------------------
def cluster(*membres):
    return {"members": [{"name": n, "role": r, "state": s, "lag": l, "timeline": 3} for n, r, s, l in membres]}


def test_patroni_leader_et_replicas(services, monkeypatch):
    pg = services({"/cluster": (200, cluster(("pg-1", "leader", "running", None),
                                             ("pg-2", "replica", "streaming", 0),
                                             ("pg-3", "replica", "streaming", 2048)), 0),
                   "/history": (200, [[1, 0, "no recovery target"], [2, 1, "failover"]], 0)})
    monkeypatch.setenv("FACEIN_PATRONI_URLS", f"pg-1={pg.url},pg-2=http://127.0.0.1:{port_ferme()}")
    doc = fc.collecter_patroni()
    assert (doc["leaders"], doc["replicas_streaming"], doc["members_running"]) == (1, 2, 3)
    assert (doc["max_lag_bytes"], doc["timeline"], doc["failovers_total"]) == (2048, 3, 2)
    assert doc["api_joignables"] == 1 and doc["api_total"] == 2


def test_patroni_sans_leader_ou_deux_leaders(services, monkeypatch):
    sans = services({"/cluster": (200, cluster(("pg-2", "replica", "running", None),
                                               ("pg-3", "replica", "stopped", None)), 0)})
    monkeypatch.setenv("FACEIN_PATRONI_URLS", f"pg-2={sans.url}")
    doc = fc.collecter_patroni()
    assert doc["leaders"] == 0 and doc["replicas_streaming"] == 0 and doc["members_running"] == 1
    deux = services({"/cluster": (200, cluster(("pg-1", "leader", "running", None),
                                               ("pg-2", "leader", "running", None)), 0)})
    monkeypatch.setenv("FACEIN_PATRONI_URLS", f"pg-1={deux.url}")
    assert fc.collecter_patroni()["leaders"] == 2


def test_patroni_injoignable(monkeypatch):
    monkeypatch.setenv("FACEIN_PATRONI_URLS", f"pg-1=http://127.0.0.1:{port_ferme()}")
    doc = fc.collecter_patroni()
    assert doc["api_joignables"] == 0 and doc["leaders"] == 0 and doc["error"]


# --- PostgreSQL -------------------------------------------------------------
def test_postgres_non_configure(monkeypatch):
    monkeypatch.delenv("FACEIN_PG_PASSWORD", raising=False)
    monkeypatch.delenv("MONITORING_DB_PASSWORD", raising=False)
    doc = fc.collecter_postgres()
    assert doc["configure"] == 0 and doc["up"] == 0 and "désactivée" in doc["error"]


def test_postgres_mot_de_passe_depuis_monitoring_db_password(monkeypatch):
    pytest.importorskip("psycopg2")
    monkeypatch.delenv("FACEIN_PG_PASSWORD", raising=False)
    monkeypatch.setenv("MONITORING_DB_PASSWORD", "MotDePasseSecret")
    monkeypatch.setenv("FACEIN_PG_HOST", "127.0.0.1")
    monkeypatch.setenv("FACEIN_PG_PORT", str(port_ferme()))
    doc = fc.collecter_postgres()
    assert doc["configure"] == 1 and doc["up"] == 0
    assert "MotDePasseSecret" not in json.dumps(doc)


def test_postgres_injoignable_sans_fuite_du_mot_de_passe(monkeypatch):
    pytest.importorskip("psycopg2")
    monkeypatch.setenv("FACEIN_PG_PASSWORD", "MotDePasseSecret")
    monkeypatch.setenv("FACEIN_PG_HOST", "127.0.0.1")
    monkeypatch.setenv("FACEIN_PG_PORT", str(port_ferme()))
    doc = fc.collecter_postgres()
    assert doc["configure"] == 1 and doc["up"] == 0
    assert "MotDePasseSecret" not in json.dumps(doc)


# --- etcd -------------------------------------------------------------------
METRIQUES = """# HELP etcd_server_has_leader x
etcd_server_has_leader 1
etcd_server_is_leader {leader}
etcd_server_leader_changes_seen_total 2
etcd_server_proposals_failed_total 0
etcd_server_proposals_pending 0
etcd_mvcc_db_total_size_in_bytes 4.9152e+06
"""


def test_etcd_quorum_et_leader(services, monkeypatch):
    e1 = services({"/health": (200, {"health": "true"}, 0), "/metrics": (200, METRIQUES.format(leader=1), 0)})
    e2 = services({"/health": (200, {"health": "true"}, 0), "/metrics": (200, METRIQUES.format(leader=0), 0)})
    e3 = services({"/health": (503, {"health": "false"}, 0)})
    monkeypatch.setenv("FACEIN_ETCD_URLS", f"etcd-1={e1.url},etcd-2={e2.url},etcd-3={e3.url}")
    doc = fc.collecter_etcd()
    assert (doc["members_healthy"], doc["quorum"], doc["leaders"], doc["leader_changes_max"]) == (2, 1, 1, 2)
    m = {x["name"]: x for x in doc["members"]}
    assert m["etcd-1"]["db_size_bytes"] == 4915200.0 and m["etcd-3"]["healthy"] == 0


def test_etcd_perte_de_quorum(services, monkeypatch):
    e1 = services({"/health": (200, {"health": "true"}, 0), "/metrics": (200, "", 0)})
    monkeypatch.setenv("FACEIN_ETCD_URLS",
                       f"etcd-1={e1.url},etcd-2=http://127.0.0.1:{port_ferme()},etcd-3=http://127.0.0.1:{port_ferme()}")
    doc = fc.collecter_etcd()
    assert doc["members_healthy"] == 1 and doc["quorum"] == 0


# --- HAProxy ----------------------------------------------------------------
CSV = """# pxname,svname,qcur,qmax,scur,smax,slim,stot,bin,bout,dreq,dresp,ereq,econ,eresp,wretr,wredis,status,weight,act,bck,chkfail,chkdown,lastchg,downtime,qlimit,pid,iid,sid,throttle,lbtot,tracked,type,rate,rate_lim,rate_max,check_status,check_code,check_duration,hrsp_1xx,hrsp_2xx,hrsp_3xx,hrsp_4xx,hrsp_5xx,hrsp_other,hanafail,req_rate,req_rate_max,req_tot,cli_abrt,srv_abrt,comp_in,comp_out,comp_byp,comp_rsp,lastsess,last_chk,last_agt,qtime,ctime,rtime,ttime,
stats,FRONTEND,,,0,1,2000,1,0,0,0,0,0,,,,,OPEN,,,,,,,,,1,1,0,,,,0,0,0,1,,,,0,0,0,0,0,0,,0,1,1,,,0,0,0,0,,,,,,,,
facein_api,FRONTEND,,,2,5,2000,40,0,0,0,0,1,,,,,OPEN,,,,,,,,,1,2,0,,,,0,0,0,5,,,,0,38,0,1,1,0,,0,5,40,,,0,0,0,0,,,,,,,,
facein_api_instances,api-1,0,0,1,3,,20,0,0,,0,,0,0,0,0,UP,1,1,0,0,0,100,0,,1,3,1,,20,,2,0,,3,L7OK,200,3,0,19,0,0,1,0,,,,20,0,0,,,,,0,,,0,1,25,30,
facein_api_instances,api-2,0,0,1,3,,20,0,0,,0,,2,0,0,0,DOWN,1,1,0,1,1,50,10,,1,3,2,,20,,2,0,,3,L4CON,,1,0,19,0,0,0,0,,,,20,0,0,,,,,0,,,0,1,25,30,
facein_api_instances,BACKEND,0,0,2,5,200,40,0,0,0,0,,2,0,0,0,UP,1,1,0,,0,100,0,,1,3,0,,40,,1,0,,5,,,,0,38,0,1,1,0,,,,40,0,0,0,0,0,0,0,,,0,1,25,30,
"""


def test_haproxy_serveur_indisponible(services, monkeypatch):
    h = services({"/;csv": (200, CSV, 0)})
    monkeypatch.setenv("FACEIN_HAPROXY_STATS", f"api={h.url}/;csv,db=http://127.0.0.1:{port_ferme()}/;csv")
    doc = fc.collecter_haproxy()
    assert doc["instances_up"] == 1 and doc["servers_down"] == 1
    b = doc["backends"][0]
    assert (b["proxy"], b["servers_total"], b["servers_down"], b["servers_up"]) == ("facein_api_instances", 2, 1, 1)
    s = {x["server"]: x for x in doc["servers"]}
    assert s["api-1"]["up"] == 1 and s["api-2"]["up"] == 0 and s["api-2"]["check_status"] == "L4CON"
    assert doc["frontends"][0]["hrsp_5xx"] == 1  # le proxy « stats » est ignoré
    assert {i["instance"]: i["up"] for i in doc["instances"]} == {"api": 1, "db": 0}


# --- NGINX ------------------------------------------------------------------
def test_stub_status():
    texte = "Active connections: 3 \nserver accepts handled requests\n 10 10 42 \nReading: 0 Writing: 1 Waiting: 2 \n"
    assert fc.lire_stub_status(texte) == {"connexions_actives": 3, "requetes_total": 42,
                                          "connexions_lecture": 0, "connexions_ecriture": 1,
                                          "connexions_attente": 2}
    with pytest.raises(ValueError):
        fc.lire_stub_status("réponse inattendue")


def test_nginx_injoignable(monkeypatch):
    monkeypatch.setenv("FACEIN_NGINX_HOST", "127.0.0.1")
    monkeypatch.setenv("FACEIN_NGINX_STATUS_URL", f"http://127.0.0.1:{port_ferme()}/nginx_status")
    monkeypatch.setattr(fc, "DELAI_S", 0.5)
    doc = fc.collecter_nginx()
    assert doc["https_up"] == 0 and doc["status_up"] == 0 and doc["error"]


# --- Docker -----------------------------------------------------------------
def test_docker_etat_sante_redemarrages(services, monkeypatch):
    moi = socket.gethostname()
    liste = [
        {"Id": "aaa", "Names": ["/facein-api"], "State": "running",
         "Labels": {"com.docker.compose.service": "api"}},
        {"Id": "bbb", "Names": ["/node-c"], "State": "exited",
         "Labels": {"com.docker.compose.service": "node-c"}},
    ]
    filtre = fc.urllib.request.quote(json.dumps({"label": ["com.docker.compose.project=facein"]}))
    debut = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(time.time() - 120)) + ".5Z"
    d = services({
        f"/containers/{moi}/json": (200, {"Config": {"Labels": {"com.docker.compose.project": "facein"}}}, 0),
        f"/containers/json?all=1&filters={filtre}": (200, liste, 0),
        "/containers/aaa/json": (200, {"RestartCount": 2, "State": {"Health": {"Status": "unhealthy"},
                                                                     "OOMKilled": False, "ExitCode": 0,
                                                                     "StartedAt": debut}}, 0),
        "/containers/aaa/stats?stream=false&one-shot=true": (200, {
            "cpu_stats": {"cpu_usage": {"total_usage": 5_000_000_000}},
            "memory_stats": {"usage": 300, "limit": 1000, "stats": {"inactive_file": 100}}}, 0),
        "/containers/bbb/json": (200, {"RestartCount": 0, "State": {"OOMKilled": True, "ExitCode": 137}}, 0),
    })
    monkeypatch.setenv("FACEIN_DOCKER_URL", d.url)
    doc = fc.collecter_docker()
    assert (doc["up"], doc["projet"], doc["total"], doc["running"], doc["unhealthy"]) == (1, "facein", 2, 1, 1)
    c = {x["service"]: x for x in doc["containers"]}
    assert (c["api"]["restart_count"], c["api"]["health_ok"], c["api"]["memoire_octets"]) == (2, 0, 200)
    assert c["api"]["memoire_pct"] == 20.0 and c["api"]["cpu_ns_total"] == 5_000_000_000
    assert 100 <= c["api"]["uptime_s"] <= 140
    assert (c["node-c"]["running"], c["node-c"]["oom_killed"], c["node-c"]["exit_code"]) == (0, 1, 137)
    assert c["node-c"]["health"] == "none" and c["node-c"]["health_ok"] is None


def test_docker_proxy_injoignable(monkeypatch):
    monkeypatch.setenv("FACEIN_DOCKER_URL", f"http://127.0.0.1:{port_ferme()}")
    doc = fc.collecter_docker()
    assert doc["up"] == 0 and doc["error"]


# --- Certificats -------------------------------------------------------------
@pytest.fixture
def pki(tmp_path):
    x509 = pytest.importorskip("cryptography.x509")
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.x509.oid import NameOID

    maintenant = datetime.datetime.now(datetime.timezone.utc)

    def certificat(cn, emetteur=None, cle_emetteur=None, jours=365, debut_jours=-1,
                   ca=None, key_cert_sign=False, include_key_usage=False):
        cle = ec.generate_private_key(ec.SECP256R1())
        sujet = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, cn)])
        builder = (x509.CertificateBuilder().subject_name(sujet)
                   .issuer_name(emetteur.subject if emetteur else sujet)
                   .public_key(cle.public_key()).serial_number(x509.random_serial_number())
                   .not_valid_before(maintenant + datetime.timedelta(days=debut_jours))
                   .not_valid_after(maintenant + datetime.timedelta(days=jours)))
        if ca is not None:
            builder = builder.add_extension(x509.BasicConstraints(ca=ca, path_length=None), critical=True)
        if include_key_usage:
            builder = builder.add_extension(
                x509.KeyUsage(False, False, False, False, False, key_cert_sign, key_cert_sign, None, None),
                critical=True,
            )
        cert = builder.sign(cle_emetteur or cle, hashes.SHA256())
        return cert, cle

    pem = lambda c: c.public_bytes(serialization.Encoding.PEM)  # noqa: E731
    ca, cle_ca = certificat("FaceIN test CA", jours=3650, ca=True, key_cert_sign=True,
                             include_key_usage=True)
    autre_ca, cle_autre = certificat("Autre CA", ca=True, key_cert_sign=True, include_key_usage=True)
    (tmp_path / "ca.crt").write_bytes(pem(ca))
    cas_test = tmp_path / "cas-test"
    cas_test.mkdir()
    (cas_test / "no-key-usage-ca.crt").write_bytes(
        pem(certificat("CA without KeyUsage", jours=3650, ca=True)[0])
    )
    (cas_test / "expired-ca.crt").write_bytes(
        pem(certificat("Expired CA", jours=-2, debut_jours=-30, ca=True,
                       key_cert_sign=True, include_key_usage=True)[0])
    )
    (cas_test / "not-ca.crt").write_bytes(
        pem(certificat("Not a CA", ca=False)[0])
    )
    (cas_test / "no-signing-ca.crt").write_bytes(
        pem(certificat("CA without signing usage", jours=3650, ca=True,
                       key_cert_sign=False, include_key_usage=True)[0])
    )
    (tmp_path / "node-a.crt").write_bytes(pem(certificat("node-a", ca, cle_ca, jours=10)[0]))
    (tmp_path / "node-b.crt").write_bytes(pem(certificat("node-b", ca, cle_ca, jours=-2, debut_jours=-30)[0]))
    (tmp_path / "intrus.crt").write_bytes(pem(certificat("intrus", autre_ca, cle_autre)[0]))
    cle_privee = certificat("x")[1].private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                                  serialization.NoEncryption())
    (tmp_path / "piege.crt").write_bytes(cle_privee)  # clé privée déguisée en .crt
    (tmp_path / "node-a.key").write_bytes(cle_privee)
    return tmp_path


def test_tls_expiration_chaine_et_cles_privees_refusees(pki, monkeypatch):
    monkeypatch.setenv("FACEIN_CERT_GLOB", f"{pki}/*.crt,{pki}/*.key")
    monkeypatch.setenv("FACEIN_CA_CERT", str(pki / "ca.crt"))
    monkeypatch.setenv("FACEIN_NGINX_CA", "")
    monkeypatch.setenv("FACEIN_TLS_ENDPOINTS", f"ferme=127.0.0.1:{port_ferme()}")
    doc = fc.collecter_tls()
    c = {x["name"]: x for x in doc["certificats"]}
    assert "node-a.key" not in c  # jamais lu
    assert c["piege.crt"]["present"] == 0 and "clé privée" in c["piege.crt"]["error"]
    assert c["node-a.crt"]["chaine_ok"] == 1 and 9 < c["node-a.crt"]["jours_restants"] <= 10
    assert c["node-b.crt"]["jours_restants"] < 0 and c["node-b.crt"]["valide_maintenant"] == 0
    assert c["intrus.crt"]["chaine_ok"] == 0
    assert c["ca.crt"]["auto_signe"] == 1 and c["ca.crt"]["chaine_ok"] is None
    assert doc["expires"] == 1 and doc["chaine_ko"] == 1 and doc["min_jours_restants"] < 0
    assert doc["ca_config_ok"] == 1 and doc["ca_errors"] == ""
    assert doc["endpoints"][0]["handshake"] == 0
    texte = json.dumps(doc)
    assert "PRIVATE" not in texte


def test_contexte_tls_ajoute_la_ca_et_signale_un_fichier_invalide(pki):
    contexte, erreur = fc.contexte_tls(str(pki / "ca.crt"))
    assert erreur is None and contexte.verify_mode == ssl.CERT_REQUIRED
    contexte, erreur = fc.contexte_tls(str(pki / "absent.crt"))
    assert contexte is not None and "introuvable" in erreur
    contexte, erreur = fc.contexte_tls(str(pki / "piege.crt"))
    assert contexte is not None and "invalide" in erreur
    contexte, erreur = fc.contexte_tls("")
    assert erreur is None and contexte.verify_mode == ssl.CERT_REQUIRED


def test_tls_accepte_la_ca_nginx_dediee(pki, monkeypatch):
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.x509.oid import NameOID

    maintenant = datetime.datetime.now(datetime.timezone.utc)

    def certificat(cn, emetteur_nom, cle, jours):
        nom = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, cn)])
        return (x509.CertificateBuilder().subject_name(nom).issuer_name(emetteur_nom)
                .public_key(ec.generate_private_key(ec.SECP256R1()).public_key())
                .serial_number(x509.random_serial_number())
                .not_valid_before(maintenant - datetime.timedelta(days=1))
                .not_valid_after(maintenant + datetime.timedelta(days=jours))
                .sign(cle, hashes.SHA256()))

    cle_ca_nginx = ec.generate_private_key(ec.SECP256R1())
    nom_ca_nginx = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "FaceIN nginx CA")])
    ca_nginx = (x509.CertificateBuilder().subject_name(nom_ca_nginx).issuer_name(nom_ca_nginx)
                .public_key(cle_ca_nginx.public_key()).serial_number(x509.random_serial_number())
                .not_valid_before(maintenant - datetime.timedelta(days=1))
                .not_valid_after(maintenant + datetime.timedelta(days=3650))
                .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
                .add_extension(x509.KeyUsage(False, False, False, False, False, True, True, None, None),
                               critical=True)
                .sign(cle_ca_nginx, hashes.SHA256()))
    nginx = certificat("nginx", nom_ca_nginx, cle_ca_nginx, 365)
    (pki / "ca-nginx.crt").write_bytes(ca_nginx.public_bytes(serialization.Encoding.PEM))
    (pki / "nginx.crt").write_bytes(nginx.public_bytes(serialization.Encoding.PEM))

    monkeypatch.setenv("FACEIN_CERT_GLOB", f"{pki}/ca.crt,{pki}/nginx.crt")
    monkeypatch.setenv("FACEIN_CA_CERT", str(pki / "ca.crt"))
    monkeypatch.setenv("FACEIN_NGINX_CA", str(pki / "ca-nginx.crt"))
    monkeypatch.setenv("FACEIN_TLS_ENDPOINTS", f"ferme=127.0.0.1:{port_ferme()}")
    doc = fc.collecter_tls()
    c = {x["name"]: x for x in doc["certificats"]}
    assert c["nginx.crt"]["chaine_ok"] == 1
    assert c["ca.crt"]["chaine_ok"] is None
    assert doc["chaine_ko"] == 0
    assert doc["ca_config_ok"] == 1 and doc["ca_errors"] == ""


@pytest.mark.parametrize("nom_ca,contenu", [
    ("absente.crt", None),
    ("invalide.crt", b"ceci n'est pas un certificat"),
])
def test_tls_signale_une_ca_absente_ou_invalide(pki, monkeypatch, nom_ca, contenu):
    ca = pki / nom_ca
    if contenu is not None:
        ca.write_bytes(contenu)
    monkeypatch.setenv("FACEIN_CERT_GLOB", str(pki / "node-a.crt"))
    monkeypatch.setenv("FACEIN_CA_CERT", str(ca))
    monkeypatch.setenv("FACEIN_NGINX_CA", "")
    monkeypatch.setenv("FACEIN_TLS_ENDPOINTS", "")

    doc = fc.collecter_tls()

    assert doc["ca_config_ok"] == 0
    assert "FACEIN_CA_CERT" in doc["ca_errors"]
    assert doc["ca_errors"]
    assert doc["certificats"][0]["chaine_ok"] is None
    assert doc["chaine_ko"] == 0


def test_tls_signale_quand_aucune_ca_nest_configuree(monkeypatch):
    monkeypatch.setenv("FACEIN_CERT_GLOB", "")
    monkeypatch.setenv("FACEIN_CA_CERT", "")
    monkeypatch.setenv("FACEIN_NGINX_CA", "")
    monkeypatch.setenv("FACEIN_TLS_ENDPOINTS", "")

    doc = fc.collecter_tls()

    assert doc["ca_config_ok"] == 0
    assert "Aucune CA de confiance configurée" in doc["ca_errors"]


@pytest.mark.parametrize("nom_ca,attendue", [
    ("expired-ca.crt", 0),
    ("not-ca.crt", 0),
    ("no-signing-ca.crt", 0),
    ("no-key-usage-ca.crt", 1),
])
def test_tls_valide_les_contraintes_ca(pki, monkeypatch, nom_ca, attendue):
    monkeypatch.setenv("FACEIN_CERT_GLOB", "")
    monkeypatch.setenv("FACEIN_CA_CERT", str(pki / "cas-test" / nom_ca))
    monkeypatch.setenv("FACEIN_NGINX_CA", "")
    monkeypatch.setenv("FACEIN_TLS_ENDPOINTS", "")

    doc = fc.collecter_tls()

    assert doc["ca_config_ok"] == attendue
    assert bool(doc["ca_errors"]) is (attendue == 0)


def test_tls_par_defaut_sonde_uniquement_nginx(monkeypatch):
    monkeypatch.delenv("FACEIN_TLS_ENDPOINTS", raising=False)

    assert fc.conf("FACEIN_TLS_ENDPOINTS") == "nginx=127.0.0.1:443"


def test_tls_sans_chemin_configure_le_signale(monkeypatch):
    """Aucun chemin relatif par défaut : l'absence de configuration est explicite."""
    monkeypatch.delenv("FACEIN_CERT_GLOB", raising=False)
    monkeypatch.delenv("FACEIN_CA_CERT", raising=False)
    monkeypatch.delenv("FACEIN_NGINX_CA", raising=False)
    monkeypatch.setenv("FACEIN_TLS_ENDPOINTS", "")
    doc = fc.collecter_tls()
    assert doc["fichiers_ok"] == 0 and "FACEIN_CERT_GLOB" in doc["error"]


def test_tls_motif_sans_fichier_le_signale(tmp_path, monkeypatch):
    monkeypatch.setenv("FACEIN_CERT_GLOB", str(tmp_path / "*.crt"))
    monkeypatch.setenv("FACEIN_TLS_ENDPOINTS", "")
    doc = fc.collecter_tls()
    assert doc["fichiers_ok"] == 0 and "aucun fichier" in doc["error"]
