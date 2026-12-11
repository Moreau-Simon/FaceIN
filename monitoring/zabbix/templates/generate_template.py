#!/usr/bin/env python3
"""
Génère le template Zabbix 7.0 « Template FaceIN Advanced Monitoring ».

    python generate_template.py            # écrit facein_template.yaml à côté

Le template est généré (et non écrit à la main) pour garder des UUID stables,
des JSONPath cohérents avec facein_check.py et une seule définition par item.
Sortie : YAML d'export Zabbix 7.0, importable via l'interface
(Collecte de données > Modèles > Importer) ou l'API (configuration.import).
"""

import os
import uuid

import yaml

T = "Template FaceIN Advanced Monitoring"
ESPACE = uuid.UUID("8f2c4c1e-1f0a-4a4e-9d1b-5a6f2e0c9b11")


def uid(*parties) -> str:
    """UUID stable dérivé du nom, au format UUIDv4 exigé par Zabbix."""
    return uuid.UUID(bytes=uuid.uuid5(ESPACE, "|".join(parties)).bytes, version=4).hex


def tags(composant):
    return [{"tag": "component", "value": composant}, {"tag": "service", "value": "facein"}]


def maitre(composant, delai="1m", timeout="25s", historique="1d"):
    return {
        "uuid": uid("item", composant),
        "name": f"FaceIN : collecte {composant}",
        "type": "ZABBIX_AGENT",
        "key": f"facein.check[{composant}]",
        "delay": delai,
        "history": historique,
        "value_type": "TEXT",
        "trends": "0",
        "timeout": timeout,
        "description": f"Document JSON produit par facein_check.py {composant} (item maître).",
        "tags": tags(composant),
    }


def pretraitement(chemin, nullable=True, etapes_suivantes=()):
    etapes = [{"type": "JSONPATH", "parameters": [chemin],
               "error_handler": "DISCARD_VALUE"}]
    if nullable:
        # Valeur absente ou null dans le JSON : ignorée (pas d'item « non supporté »)
        etapes.append({"type": "NOT_MATCHES_REGEX", "parameters": ["^(null)?$"],
                       "error_handler": "DISCARD_VALUE"})
    etapes.extend(etapes_suivantes)
    return etapes


def dep(composant, cle, nom, chemin, units="", value_type=None, triggers=None,
        historique="30d", description="", etapes=(), nullable=True):
    item = {
        "uuid": uid("item", cle),
        "name": nom,
        "type": "DEPENDENT",
        "key": cle,
        "delay": "0",
        "history": historique,
        "preprocessing": pretraitement(chemin, nullable, etapes),
        "master_item": {"key": f"facein.check[{composant}]"},
        "tags": tags(composant),
    }
    if value_type:
        item["value_type"] = value_type
        if value_type in ("TEXT", "CHAR"):
            item["trends"] = "0"
    if units:
        item["units"] = units
    if description:
        item["description"] = description
    if triggers:
        item["triggers"] = triggers
    return item


def declencheur(cle_unique, expression, nom, priorite, description="", dependances=(),
                fermeture_manuelle=False, recuperation=None):
    t = {"uuid": uid("trigger", cle_unique), "expression": expression, "name": nom,
         "priority": priorite}
    if recuperation:
        t["recovery_mode"] = "RECOVERY_EXPRESSION"
        t["recovery_expression"] = recuperation
    if description:
        t["description"] = description
    if dependances:
        # (nom, expression) ou (nom, expression, expression de rétablissement) : Zabbix
        # identifie le déclencheur visé par ces trois champs.
        t["dependencies"] = []
        for d in dependances:
            reference = {"name": d[0], "expression": d[1]}
            if len(d) > 2:
                reference["recovery_expression"] = d[2]
            t["dependencies"].append(reference)
    if fermeture_manuelle:
        t["manual_close"] = "YES"
    return t


def last(cle):
    return f"last(/{T}/{cle})"


# ---------------------------------------------------------------------------
# Items de synthèse et déclencheurs globaux
# ---------------------------------------------------------------------------
items, regles, triggers_globaux = [], [], []

for composant, delai in (("api", "1m"), ("nodes", "1m"), ("patroni", "1m"), ("postgres", "1m"),
                         ("etcd", "1m"), ("haproxy", "1m"), ("nginx", "1m"), ("docker", "1m"),
                         ("tls", "1h")):
    m = maitre(composant, delai)
    # Le délai sans donnée doit dépasser l'intervalle de collecte (certificats : 1 h)
    macro_nodata = "{$FACEIN.NODATA.TLS}" if composant == "tls" else "{$FACEIN.NODATA}"
    m["triggers"] = [declencheur(
        f"nodata-{composant}", f"nodata(/{T}/facein.check[{composant}],{macro_nodata})=1",
        f"FaceIN : aucune donnée de collecte « {composant} » depuis {macro_nodata}", "WARNING",
        "L'agent n'a pas renvoyé de document : agent, script ou réseau de supervision en défaut.")]
    items.append(m)
    items.append(dep(composant, f"facein.{composant}.collecte_ms", f"FaceIN : durée de collecte {composant}",
                     "$.collecte_ms", units="ms", value_type="FLOAT"))
    # Le document arrive même quand la collecte échoue (passerelle injoignable,
    # exception) : ses métriques disparaissent alors sans aucune alerte.
    items.append(dep(composant, f"facein.{composant}.collecte_ok", f"FaceIN : collecte {composant} réussie",
                     "$.collecte_ok", triggers=[declencheur(
                         f"collecte-ko-{composant}", f"{last(f'facein.{composant}.collecte_ok')}=0",
                         f"FaceIN : collecte « {composant} » en échec (supervision aveugle)", "HIGH",
                         "Lire l'erreur : python3 <FACEIN_CHECK_ABSOLUTE_PATH> " + composant + ". Pour api, "
                         "nodes, patroni, postgres, etcd et haproxy, vérifier la passerelle "
                         "monitoring-readonly-proxy (127.0.0.1:18111).")]))

# --- API --------------------------------------------------------------------
DISASTER_API = ("API FaceIN complètement indisponible", f"{last('facein.api.instances_up')}=0")
items += [
    dep("api", "facein.api.instances_total", "API : instances configurées", "$.instances_total"),
    dep("api", "facein.api.instances_up", "API : instances qui répondent", "$.instances_up", triggers=[
        declencheur("api-down", DISASTER_API[1], DISASTER_API[0], "DISASTER",
                    "Aucune instance de l'API (/api/health) ne répond.")]),
    dep("api", "facein.api.instances_en_ligne", "API : instances en ligne (statut en_ligne)",
        "$.instances_en_ligne"),
    dep("api", "facein.api.stockage_ko", "API : instances sans stockage", "$.stockage_ko"),
    dep("api", "facein.api.zkp_ko", "API : instances sans vérificateur ZKP", "$.zkp_ko", triggers=[
        declencheur("api-zkp", f"{last('facein.api.zkp_ko')}>0", "API : vérificateur ZKP indisponible",
                    "HIGH", "Clé de vérification ou moteur snarkjs absent sur au moins une instance.")]),
    dep("api", "facein.api.zkp_simulation", "API : vérification ZKP simulée", "$.zkp_simulation", triggers=[
        declencheur("api-zkp-sim", f"{last('facein.api.zkp_simulation')}=1",
                    "API : vérification ZKP SIMULÉE (MOCK_ZKP_VERIFICATION)", "WARNING",
                    "Les preuves ne sont pas vérifiées cryptographiquement : configuration de test, "
                    "interdite en production.")]),
]
triggers_globaux += [
    declencheur("api-degrade",
                f"{last('facein.api.instances_en_ligne')}<{last('facein.api.instances_total')}",
                "API FaceIN dégradée (au moins une instance n'est pas en ligne)", "HIGH",
                "Une instance répond « degrade » ou ne répond pas : stockage, ZKP ou quorum en défaut.",
                dependances=[DISASTER_API]),
    declencheur("stockage-global",
                f"{last('facein.api.stockage_ko')}>0 and "
                f"{last('facein.api.stockage_ko')}={last('facein.api.instances_up')}",
                "Panne globale du stockage : aucune instance de l'API n'accède à PostgreSQL", "DISASTER",
                dependances=[DISASTER_API]),
]

API_P = "$.instances[?(@.name=='{#API}')]"
regles.append({
    "uuid": uid("lld", "api"), "name": "Découverte des instances de l'API", "type": "DEPENDENT",
    "key": "facein.api.discovery", "delay": "0",
    "master_item": {"key": "facein.check[api]"},
    "preprocessing": [{"type": "JSONPATH", "parameters": ["$.instances"]}],
    "lld_macro_paths": [{"lld_macro": "{#API}", "path": "$.name"}],
    "item_prototypes": [
        dep("api", "facein.api.up[{#API}]", "API {#API} : répond", API_P + ".up.first()", triggers=[
            declencheur("api-inst-down", f"{last('facein.api.up[{#API}]')}=0",
                        "API {#API} : instance injoignable", "HIGH",
                        dependances=[DISASTER_API])]),
        dep("api", "facein.api.etat[{#API}]", "API {#API} : état (0 en ligne, 1 dégradé, 2 critique, 3 injoignable)",
            API_P + ".etat.first()", triggers=[
                declencheur("api-inst-degrade", f"{last('facein.api.etat[{#API}]')}=1 or "
                            f"{last('facein.api.etat[{#API}]')}=2",
                            "API {#API} : instance dégradée", "HIGH")]),
        dep("api", "facein.api.latency[{#API}]", "API {#API} : latence /api/health", API_P + ".latency_ms.first()",
            units="ms", value_type="FLOAT", triggers=[
                declencheur("api-latence", f"avg(/{T}/facein.api.latency[{{#API}}],5m)>{{$FACEIN.API.LATENCY.WARN}}",
                            "API {#API} : latence élevée (> {$FACEIN.API.LATENCY.WARN} ms sur 5 min)", "WARNING")]),
        dep("api", "facein.api.http_code[{#API}]", "API {#API} : code HTTP", API_P + ".http_code.first()"),
        dep("api", "facein.api.stockage_ok[{#API}]", "API {#API} : stockage disponible", API_P + ".stockage_ok.first()"),
        dep("api", "facein.api.quorum[{#API}]", "API {#API} : quorum des nœuds vu par l'API",
            API_P + ".quorum_atteint.first()"),
        dep("api", "facein.api.noeuds_disponibles[{#API}]", "API {#API} : nœuds disponibles",
            API_P + ".noeuds_disponibles.first()"),
    ],
})

# --- Nœuds gRPC et consensus -------------------------------------------------
QUORUM = ("Perte du quorum gRPC : moins de la majorité des nœuds sert grpc.health.v1",
          f"{last('facein.nodes.quorum_grpc')}=0")
CONSENSUS = ("Consensus impossible : aucun nœud ne peut réunir le seuil de votes",
             f"{last('facein.nodes.consensus_possible')}=0")
items += [
    dep("nodes", "facein.nodes.total", "Nœuds : configurés", "$.nodes_total"),
    dep("nodes", "facein.nodes.majorite", "Nœuds : majorité requise", "$.majorite"),
    dep("nodes", "facein.nodes.transport_up", "Nœuds : transport TCP joignable", "$.transport_up"),
    dep("nodes", "facein.nodes.grpc_serving", "Nœuds : service gRPC SERVING", "$.grpc_serving"),
    dep("nodes", "facein.nodes.quorum_grpc", "Nœuds : quorum gRPC atteint", "$.quorum_grpc", triggers=[
        declencheur("quorum-grpc", QUORUM[1], QUORUM[0], "HIGH", dependances=[CONSENSUS])]),
    dep("nodes", "facein.nodes.consensus_possible", "Consensus : seuil atteignable", "$.consensus_possible",
        triggers=[declencheur("consensus", CONSENSUS[1], CONSENSUS[0], "DISASTER",
                              "Plus aucune authentification ne peut être acceptée.")]),
    dep("nodes", "facein.nodes.decisions_total", "Consensus : décisions (cumul)", "$.decisions_total"),
    dep("nodes", "facein.nodes.decisions_rate", "Consensus : décisions par minute", "$.decisions_total",
        value_type="FLOAT", units="/min",
        etapes=[{"type": "CHANGE_PER_SECOND", "parameters": [""]},
                {"type": "MULTIPLIER", "parameters": ["60"]}]),
    dep("nodes", "facein.nodes.refusees_total", "Consensus : refus (cumul)", "$.refusees_total"),
    dep("nodes", "facein.nodes.erreurs_total", "Consensus : erreurs (cumul)", "$.erreurs_total", triggers=[
        declencheur("consensus-erreurs", f"change(/{T}/facein.nodes.erreurs_total)>0",
                    "Consensus : erreurs pendant une décision", "WARNING", fermeture_manuelle=True)]),
    dep("nodes", "facein.nodes.transitions_total", "Nœuds : changements d'état des pairs (cumul)",
        "$.transitions_total", triggers=[
            declencheur("transitions", f"change(/{T}/facein.nodes.transitions_total)>0",
                        "Nœuds : un pair a changé d'état (reconnexion ou perte)", "INFO",
                        fermeture_manuelle=True)]),
    dep("nodes", "facein.nodes.max_heartbeat_age", "Nœuds : plus vieux heartbeat reçu", "$.max_heartbeat_age_s",
        units="s", value_type="FLOAT"),
]

N = "$.nodes[?(@.name=='{#NODE}')]"
NODE_DOWN = ("Nœud {#NODE} : injoignable (transport TCP)", f"{last('facein.node.transport[{#NODE}]')}=0")
regles.append({
    "uuid": uid("lld", "nodes"), "name": "Découverte des nœuds gRPC", "type": "DEPENDENT",
    "key": "facein.nodes.discovery", "delay": "0",
    "master_item": {"key": "facein.check[nodes]"},
    "preprocessing": [{"type": "JSONPATH", "parameters": ["$.nodes"]}],
    "lld_macro_paths": [{"lld_macro": "{#NODE}", "path": "$.name"}],
    "item_prototypes": [
        dep("nodes", "facein.node.transport[{#NODE}]", "Nœud {#NODE} : transport TCP", N + ".transport_up.first()",
            triggers=[declencheur("node-down", NODE_DOWN[1], NODE_DOWN[0], "HIGH", dependances=[QUORUM])]),
        dep("nodes", "facein.node.connect_ms[{#NODE}]", "Nœud {#NODE} : temps de connexion TCP",
            N + ".connect_ms.first()", units="ms", value_type="FLOAT"),
        dep("nodes", "facein.node.grpc[{#NODE}]", "Nœud {#NODE} : service gRPC (grpc.health.v1)",
            N + ".grpc_serving.first()", triggers=[
                declencheur("node-grpc", f"{last('facein.node.grpc[{#NODE}]')}=0 and "
                            f"{last('facein.node.transport[{#NODE}]')}=1",
                            "Nœud {#NODE} : port ouvert mais service gRPC non SERVING", "HIGH",
                            dependances=[NODE_DOWN])]),
        dep("nodes", "facein.node.grpc_latency[{#NODE}]", "Nœud {#NODE} : latence grpc.health.v1",
            N + ".grpc_latency_ms.first()", units="ms", value_type="FLOAT"),
        dep("nodes", "facein.node.status[{#NODE}]", "Nœud {#NODE} : état de supervision publié",
            N + ".status_up.first()", triggers=[
                declencheur("node-status", f"{last('facein.node.status[{#NODE}]')}=0",
                            "Nœud {#NODE} : état de supervision (/status) indisponible", "WARNING",
                            dependances=[NODE_DOWN])]),
        dep("nodes", "facein.node.peers_online[{#NODE}]", "Nœud {#NODE} : pairs en ligne", N + ".peers_online.first()"),
        dep("nodes", "facein.node.vu_en_ligne[{#NODE}]", "Nœud {#NODE} : vu en ligne par N pairs",
            N + ".vu_en_ligne_par.first()"),
        dep("nodes", "facein.node.heartbeat_age[{#NODE}]", "Nœud {#NODE} : âge du plus vieux heartbeat reçu",
            N + ".max_heartbeat_age_s.first()", units="s", value_type="FLOAT", triggers=[
                declencheur("node-hb", f"min(/{T}/facein.node.heartbeat_age[{{#NODE}}],3m)>{{$FACEIN.HEARTBEAT.AGE.MAX}}",
                            "Nœud {#NODE} : heartbeats en retard (> {$FACEIN.HEARTBEAT.AGE.MAX} s)", "WARNING",
                            dependances=[NODE_DOWN])]),
        dep("nodes", "facein.node.participation_age[{#NODE}]",
            "Nœud {#NODE} : dernière participation à un vote (âge)", N + ".derniere_participation_age_s.first()",
            units="s", value_type="FLOAT"),
        dep("nodes", "facein.node.quorum_possible[{#NODE}]", "Nœud {#NODE} : seuil de votes atteignable",
            N + ".quorum_possible.first()"),
        dep("nodes", "facein.node.decisions[{#NODE}]", "Nœud {#NODE} : décisions coordonnées (cumul)",
            N + ".decisions_total.first()"),
        dep("nodes", "facein.node.consensus_latency[{#NODE}]", "Nœud {#NODE} : latence de la dernière décision",
            N + ".derniere_latence_ms.first()", units="ms", value_type="FLOAT", triggers=[
                declencheur("node-cons-lat", f"last(/{T}/facein.node.consensus_latency[{{#NODE}}])>"
                            f"{{$FACEIN.CONSENSUS.LATENCY.WARN}}",
                            "Nœud {#NODE} : consensus lent (> {$FACEIN.CONSENSUS.LATENCY.WARN} ms)", "WARNING")]),
        dep("nodes", "facein.node.engagements[{#NODE}]", "Nœud {#NODE} : engagements actifs",
            N + ".engagements_actifs.first()"),
        dep("nodes", "facein.node.uptime[{#NODE}]", "Nœud {#NODE} : durée de fonctionnement", N + ".uptime_s.first()",
            units="s", value_type="FLOAT"),
    ],
})

# --- Patroni / PostgreSQL ----------------------------------------------------
SANS_LEADER = ("PostgreSQL sans leader (aucun primaire Patroni)", f"{last('facein.patroni.leaders')}=0")
PATRONI_KO = ("Patroni : perte de communication avec l'API REST de tous les membres",
              f"{last('facein.patroni.api_joignables')}=0")
items += [
    dep("patroni", "facein.patroni.api_joignables", "Patroni : API REST joignables", "$.api_joignables", triggers=[
        declencheur("patroni-api", PATRONI_KO[1], PATRONI_KO[0], "HIGH")]),
    dep("patroni", "facein.patroni.leaders", "Patroni : leaders", "$.leaders", triggers=[
        declencheur("patroni-0", SANS_LEADER[1], SANS_LEADER[0], "DISASTER", dependances=[PATRONI_KO]),
        declencheur("patroni-2", f"{last('facein.patroni.leaders')}>1",
                    "PostgreSQL : plusieurs leaders Patroni (split-brain)", "DISASTER")]),
    dep("patroni", "facein.patroni.replicas", "Patroni : réplicas en streaming", "$.replicas_streaming",
        triggers=[declencheur("patroni-replica", f"{last('facein.patroni.replicas')}<{{$FACEIN.PG.REPLICAS.MIN}}",
                              "PostgreSQL : réplica indisponible (< {$FACEIN.PG.REPLICAS.MIN} en streaming)",
                              "HIGH", dependances=[SANS_LEADER])]),
    dep("patroni", "facein.patroni.members_running", "Patroni : membres en fonctionnement", "$.members_running"),
    dep("patroni", "facein.patroni.max_lag", "Patroni : retard de réplication maximal", "$.max_lag_bytes",
        units="B", triggers=[
            declencheur("patroni-lag", f"min(/{T}/facein.patroni.max_lag,5m)>{{$FACEIN.PG.LAG.WARN}}",
                        "PostgreSQL : retard de réplication élevé (> {$FACEIN.PG.LAG.WARN} octets)", "WARNING")]),
    dep("patroni", "facein.patroni.timeline", "Patroni : timeline", "$.timeline", triggers=[
        declencheur("patroni-bascule", f"change(/{T}/facein.patroni.timeline)>0",
                    "PostgreSQL : bascule Patroni (changement de timeline / de leader)", "INFO",
                    fermeture_manuelle=True)]),
    dep("patroni", "facein.patroni.failovers", "Patroni : bascules depuis la création", "$.failovers_total"),
]
P = "$.members[?(@.name=='{#MEMBER}')]"
regles.append({
    "uuid": uid("lld", "patroni"), "name": "Découverte des membres Patroni", "type": "DEPENDENT",
    "key": "facein.patroni.discovery", "delay": "0",
    "master_item": {"key": "facein.check[patroni]"},
    "preprocessing": [{"type": "JSONPATH", "parameters": ["$.members"]}],
    "lld_macro_paths": [{"lld_macro": "{#MEMBER}", "path": "$.name"}],
    "item_prototypes": [
        dep("patroni", "facein.patroni.role[{#MEMBER}]", "PostgreSQL {#MEMBER} : rôle", P + ".role.first()",
            value_type="CHAR", triggers=[
                declencheur("patroni-role", f"change(/{T}/facein.patroni.role[{{#MEMBER}}])=1",
                            "PostgreSQL {#MEMBER} : changement de rôle", "INFO", fermeture_manuelle=True)]),
        dep("patroni", "facein.patroni.running[{#MEMBER}]", "PostgreSQL {#MEMBER} : en fonctionnement",
            P + ".running.first()", triggers=[
                declencheur("patroni-membre", f"{last('facein.patroni.running[{#MEMBER}]')}=0",
                            "PostgreSQL {#MEMBER} : instance arrêtée ou injoignable", "HIGH",
                            dependances=[SANS_LEADER])]),
        dep("patroni", "facein.patroni.lag[{#MEMBER}]", "PostgreSQL {#MEMBER} : retard de réplication",
            P + ".lag_bytes.first()", units="B"),
    ],
})
items += [
    dep("postgres", "facein.pg.up", "PostgreSQL (primaire via HAProxy) : répond", "$.up", triggers=[
        declencheur("pg-down", f"{last('facein.pg.up')}=0 and {last('facein.pg.configure')}=1",
                    "PostgreSQL : le primaire ne répond pas via HAProxy", "HIGH",
                    dependances=[SANS_LEADER])]),
    dep("postgres", "facein.pg.configure", "PostgreSQL : collecte SQL configurée", "$.configure"),
    dep("postgres", "facein.pg.latency", "PostgreSQL : temps de connexion + SELECT 1", "$.latency_ms",
        units="ms", value_type="FLOAT"),
    dep("postgres", "facein.pg.connexions", "PostgreSQL : connexions clientes", "$.connexions_total"),
    dep("postgres", "facein.pg.connexions_actives", "PostgreSQL : connexions actives", "$.connexions_actives"),
    dep("postgres", "facein.pg.connexions_attente", "PostgreSQL : connexions en attente de verrou",
        "$.connexions_attente_verrou", triggers=[
            declencheur("pg-verrous", f"min(/{T}/facein.pg.connexions_attente,5m)>{{$FACEIN.PG.LOCKWAIT.WARN}}",
                        "PostgreSQL : connexions bloquées sur des verrous", "WARNING")]),
    dep("postgres", "facein.pg.connexions_pct", "PostgreSQL : utilisation de max_connections", "$.connexions_pct",
        units="%", value_type="FLOAT", triggers=[
            declencheur("pg-conn", f"min(/{T}/facein.pg.connexions_pct,5m)>{{$FACEIN.PG.CONN.PCT.WARN}}",
                        "PostgreSQL : connexions proches de max_connections", "WARNING")]),
    dep("postgres", "facein.pg.replicas", "PostgreSQL : réplicas connectées au primaire", "$.replicas_connectees"),
    dep("postgres", "facein.pg.replay_lag", "PostgreSQL : retard de rejeu maximal", "$.max_replay_lag_bytes",
        units="B"),
    dep("postgres", "facein.pg.deadlocks", "PostgreSQL : interblocages (cumul)", "$.deadlocks_total", triggers=[
        declencheur("pg-deadlock", f"change(/{T}/facein.pg.deadlocks)>0", "PostgreSQL : interblocage détecté",
                    "WARNING", fermeture_manuelle=True)]),
    dep("postgres", "facein.pg.rollbacks_rate", "PostgreSQL : annulations de transactions par minute",
        "$.rollbacks_total", value_type="FLOAT", units="/min",
        etapes=[{"type": "CHANGE_PER_SECOND", "parameters": [""]}, {"type": "MULTIPLIER", "parameters": ["60"]}]),
]

# --- etcd --------------------------------------------------------------------
ETCD_QUORUM = ("etcd : perte du quorum (moins de 2 membres sains sur 3)", f"{last('facein.etcd.quorum')}=0")
items += [
    dep("etcd", "facein.etcd.members_healthy", "etcd : membres sains", "$.members_healthy", triggers=[
        declencheur("etcd-membre", f"{last('facein.etcd.members_healthy')}<{last('facein.etcd.members_total')}",
                    "etcd : un membre n'est pas sain", "HIGH", dependances=[ETCD_QUORUM])]),
    dep("etcd", "facein.etcd.members_total", "etcd : membres configurés", "$.members_total"),
    dep("etcd", "facein.etcd.quorum", "etcd : quorum", "$.quorum", triggers=[
        declencheur("etcd-quorum", ETCD_QUORUM[1], ETCD_QUORUM[0], "DISASTER",
                    "Patroni ne peut plus élire ni maintenir de leader PostgreSQL.")]),
    dep("etcd", "facein.etcd.leaders", "etcd : leaders", "$.leaders", triggers=[
        declencheur("etcd-leader", f"{last('facein.etcd.leaders')}<>1", "etcd : aucun leader ou plusieurs leaders",
                    "HIGH", dependances=[ETCD_QUORUM])]),
    dep("etcd", "facein.etcd.leader_changes", "etcd : changements de leader (cumul)", "$.leader_changes_max",
        triggers=[declencheur("etcd-change", f"change(/{T}/facein.etcd.leader_changes)>0",
                              "etcd : changement de leader", "INFO", fermeture_manuelle=True)]),
]
E = "$.members[?(@.name=='{#ETCD}')]"
regles.append({
    "uuid": uid("lld", "etcd"), "name": "Découverte des membres etcd", "type": "DEPENDENT",
    "key": "facein.etcd.discovery", "delay": "0",
    "master_item": {"key": "facein.check[etcd]"},
    "preprocessing": [{"type": "JSONPATH", "parameters": ["$.members"]}],
    "lld_macro_paths": [{"lld_macro": "{#ETCD}", "path": "$.name"}],
    "item_prototypes": [
        dep("etcd", "facein.etcd.healthy[{#ETCD}]", "etcd {#ETCD} : sain", E + ".healthy.first()"),
        dep("etcd", "facein.etcd.latency[{#ETCD}]", "etcd {#ETCD} : latence /health", E + ".latency_ms.first()",
            units="ms", value_type="FLOAT"),
        dep("etcd", "facein.etcd.has_leader[{#ETCD}]", "etcd {#ETCD} : voit un leader", E + ".has_leader.first()"),
        dep("etcd", "facein.etcd.proposals_failed[{#ETCD}]", "etcd {#ETCD} : propositions échouées (cumul)",
            E + ".proposals_failed_total.first()", triggers=[
                declencheur("etcd-prop", f"change(/{T}/facein.etcd.proposals_failed[{{#ETCD}}])>0",
                            "etcd {#ETCD} : propositions Raft en échec", "WARNING", fermeture_manuelle=True)]),
        dep("etcd", "facein.etcd.db_size[{#ETCD}]", "etcd {#ETCD} : taille de la base", E + ".db_size_bytes.first()",
            units="B", value_type="FLOAT"),
    ],
})

# --- HAProxy -----------------------------------------------------------------
items += [
    dep("haproxy", "facein.haproxy.instances_up", "HAProxy : pages de statistiques joignables", "$.instances_up",
        triggers=[declencheur("haproxy-stats", f"{last('facein.haproxy.instances_up')}<2",
                              "HAProxy : statistiques indisponibles (instance arrêtée ?)", "HIGH")]),
    dep("haproxy", "facein.haproxy.servers_down", "HAProxy : serveurs indisponibles", "$.servers_down"),
]
B = "$.backends[?(@.instance=='{#INSTANCE}' && @.proxy=='{#PROXY}')]"
regles.append({
    "uuid": uid("lld", "haproxy-backends"), "name": "Découverte des backends HAProxy", "type": "DEPENDENT",
    "key": "facein.haproxy.backends.discovery", "delay": "0",
    "master_item": {"key": "facein.check[haproxy]"},
    "preprocessing": [{"type": "JSONPATH", "parameters": ["$.backends"]}],
    "lld_macro_paths": [{"lld_macro": "{#INSTANCE}", "path": "$.instance"},
                        {"lld_macro": "{#PROXY}", "path": "$.proxy"}],
    "item_prototypes": [
        dep("haproxy", "facein.haproxy.backend.up[{#INSTANCE},{#PROXY}]",
            "HAProxy {#INSTANCE}/{#PROXY} : serveurs disponibles", B + ".servers_up.first()", triggers=[
                declencheur("haproxy-backend-0", f"{last('facein.haproxy.backend.up[{#INSTANCE},{#PROXY}]')}=0",
                            "HAProxy {#INSTANCE} : backend {#PROXY} sans aucun serveur", "DISASTER")]),
        dep("haproxy", "facein.haproxy.backend.down[{#INSTANCE},{#PROXY}]",
            "HAProxy {#INSTANCE}/{#PROXY} : serveurs indisponibles", B + ".servers_down.first()", triggers=[
                # Macro à contexte : devant Patroni, seul le leader est UP dans
                # patroni_primary (2 DOWN normaux) et il est DOWN dans patroni_replicas.
                declencheur("haproxy-backend-down",
                            f"{last('facein.haproxy.backend.down[{#INSTANCE},{#PROXY}]')}>"
                            '{$FACEIN.HAPROXY.DOWN.MAX:"{#PROXY}"}',
                            "HAProxy {#INSTANCE} : serveur indisponible dans {#PROXY}", "HIGH",
                            dependances=[("HAProxy {#INSTANCE} : backend {#PROXY} sans aucun serveur",
                                          f"{last('facein.haproxy.backend.up[{#INSTANCE},{#PROXY}]')}=0")])]),
        dep("haproxy", "facein.haproxy.backend.sessions[{#INSTANCE},{#PROXY}]",
            "HAProxy {#INSTANCE}/{#PROXY} : sessions actives", B + ".sessions.first()"),
        dep("haproxy", "facein.haproxy.backend.5xx_rate[{#INSTANCE},{#PROXY}]",
            "HAProxy {#INSTANCE}/{#PROXY} : réponses 5xx par minute", B + ".hrsp_5xx.first()",
            value_type="FLOAT", units="/min",
            etapes=[{"type": "CHANGE_PER_SECOND", "parameters": [""]}, {"type": "MULTIPLIER", "parameters": ["60"]}],
            triggers=[declencheur("haproxy-5xx",
                                  f"min(/{T}/facein.haproxy.backend.5xx_rate[{{#INSTANCE}},{{#PROXY}}],5m)>"
                                  f"{{$FACEIN.HTTP.5XX.WARN}}",
                                  "HAProxy {#INSTANCE}/{#PROXY} : erreurs HTTP 5xx répétées", "WARNING")]),
        dep("haproxy", "facein.haproxy.backend.rtime[{#INSTANCE},{#PROXY}]",
            "HAProxy {#INSTANCE}/{#PROXY} : temps de réponse moyen", B + ".rtime_ms.first()", units="ms"),
        dep("haproxy", "facein.haproxy.backend.econ[{#INSTANCE},{#PROXY}]",
            "HAProxy {#INSTANCE}/{#PROXY} : erreurs de connexion (cumul)", B + ".erreurs_connexion.first()"),
    ],
})
S = "$.servers[?(@.instance=='{#INSTANCE}' && @.proxy=='{#PROXY}' && @.server=='{#SERVER}')]"
regles.append({
    "uuid": uid("lld", "haproxy-servers"), "name": "Découverte des serveurs HAProxy", "type": "DEPENDENT",
    "key": "facein.haproxy.servers.discovery", "delay": "0",
    "master_item": {"key": "facein.check[haproxy]"},
    "preprocessing": [{"type": "JSONPATH", "parameters": ["$.servers"]}],
    "lld_macro_paths": [{"lld_macro": "{#INSTANCE}", "path": "$.instance"},
                        {"lld_macro": "{#PROXY}", "path": "$.proxy"},
                        {"lld_macro": "{#SERVER}", "path": "$.server"}],
    "item_prototypes": [
        dep("haproxy", "facein.haproxy.server.up[{#INSTANCE},{#PROXY},{#SERVER}]",
            "HAProxy {#INSTANCE}/{#PROXY}/{#SERVER} : disponible", S + ".up.first()"),
        dep("haproxy", "facein.haproxy.server.check[{#INSTANCE},{#PROXY},{#SERVER}]",
            "HAProxy {#INSTANCE}/{#PROXY}/{#SERVER} : résultat du contrôle", S + ".check_status.first()",
            value_type="CHAR"),
    ],
})

# --- NGINX -------------------------------------------------------------------
NGINX_DOWN = ("NGINX : HTTPS indisponible", f"{last('facein.nginx.https_up')}=0")
items += [
    dep("nginx", "facein.nginx.https_up", "NGINX : HTTPS répond (/healthz)", "$.https_up", triggers=[
        declencheur("nginx-https", NGINX_DOWN[1], NGINX_DOWN[0], "HIGH")]),
    dep("nginx", "facein.nginx.https_latency", "NGINX : latence HTTPS", "$.https_latency_ms", units="ms",
        value_type="FLOAT"),
    dep("nginx", "facein.nginx.tls_verifie", "NGINX : certificat vérifié (chaîne + nom)", "$.tls_verifie", triggers=[
        declencheur("nginx-tls", f"{last('facein.nginx.tls_verifie')}=0 and {last('facein.nginx.status_up')}=1",
                    "NGINX : échec de vérification TLS du certificat servi", "HIGH")]),
    dep("nginx", "facein.nginx.http_redirect", "NGINX : HTTP redirigé vers HTTPS", "$.http_redirect", triggers=[
        declencheur("nginx-redirect", f"{last('facein.nginx.http_redirect')}=0",
                    "NGINX : HTTP n'est plus redirigé vers HTTPS", "WARNING", dependances=[NGINX_DOWN])]),
    dep("nginx", "facein.nginx.api_via_nginx", "NGINX : API joignable via /api/", "$.api_via_nginx", triggers=[
        declencheur("nginx-api", f"{last('facein.nginx.api_via_nginx')}=0",
                    "NGINX : l'API n'est pas joignable via /api/", "HIGH",
                    dependances=[NGINX_DOWN, DISASTER_API])]),
    dep("nginx", "facein.nginx.api_code", "NGINX : code HTTP de /api/health", "$.api_code"),
    dep("nginx", "facein.nginx.popup_code", "NGINX : code HTTP de /popup/", "$.popup_code", triggers=[
        declencheur("nginx-popup", f"{last('facein.nginx.popup_code')}<>200",
                    "NGINX : pop-up FaceIN (/popup/) indisponible", "HIGH", dependances=[NGINX_DOWN])]),
    dep("nginx", "facein.nginx.cert_jours", "NGINX : jours avant expiration du certificat servi",
        "$.cert_jours_restants", units="d", value_type="FLOAT"),
    dep("nginx", "facein.nginx.status_up", "NGINX : stub_status joignable", "$.status_up"),
    dep("nginx", "facein.nginx.connexions", "NGINX : connexions actives", "$.connexions_actives"),
    dep("nginx", "facein.nginx.requetes_rate", "NGINX : requêtes par seconde", "$.requetes_total",
        value_type="FLOAT", units="/s", etapes=[{"type": "CHANGE_PER_SECOND", "parameters": [""]}]),
    dep("nginx", "facein.nginx.attente", "NGINX : connexions en attente (keep-alive)", "$.connexions_attente"),
]

# --- Docker ------------------------------------------------------------------
items += [
    dep("docker", "facein.docker.up", "Docker : proxy de supervision joignable", "$.up", triggers=[
        declencheur("docker-proxy", f"{last('facein.docker.up')}=0",
                    "Docker : proxy de supervision injoignable (états des conteneurs inconnus)", "WARNING")]),
    dep("docker", "facein.docker.total", "Docker : conteneurs du projet", "$.total"),
    dep("docker", "facein.docker.running", "Docker : conteneurs en cours d'exécution", "$.running"),
    dep("docker", "facein.docker.unhealthy", "Docker : conteneurs « unhealthy »", "$.unhealthy"),
]
C = "$.containers[?(@.service=='{#SERVICE}')]"
# Un redémarrage reste signalé {$FACEIN.CONTAINER.RECENT} secondes (sinon l'alerte
# se fermerait à la collecte suivante, une minute plus tard, sans être vue).
RECUPERATION_REDEMARRAGE = f"last(/{T}/facein.docker.uptime[{{#SERVICE}}])>{{$FACEIN.CONTAINER.RECENT}}"
CONT_DOWN = ("Conteneur {#SERVICE} : arrêté", f"{last('facein.docker.running[{#SERVICE}]')}=0")
regles.append({
    "uuid": uid("lld", "docker"), "name": "Découverte des conteneurs FaceIN", "type": "DEPENDENT",
    "key": "facein.docker.discovery", "delay": "0",
    "master_item": {"key": "facein.check[docker]"},
    "preprocessing": [{"type": "JSONPATH", "parameters": ["$.containers"]}],
    "lld_macro_paths": [{"lld_macro": "{#SERVICE}", "path": "$.service"},
                        {"lld_macro": "{#CONTAINER}", "path": "$.name"}],
    "item_prototypes": [
        dep("docker", "facein.docker.running[{#SERVICE}]", "Conteneur {#SERVICE} : en cours d'exécution",
            C + ".running.first()", triggers=[declencheur("docker-down", CONT_DOWN[1], CONT_DOWN[0], "HIGH")]),
        dep("docker", "facein.docker.health[{#SERVICE}]", "Conteneur {#SERVICE} : santé (healthcheck)",
            C + ".health_ok.first()", triggers=[
                declencheur("docker-health", f"{last('facein.docker.health[{#SERVICE}]')}=0",
                            "Conteneur {#SERVICE} : unhealthy", "HIGH", dependances=[CONT_DOWN])]),
        dep("docker", "facein.docker.restarts[{#SERVICE}]", "Conteneur {#SERVICE} : redémarrages (cumul)",
            C + ".restart_count.first()", triggers=[
                declencheur("docker-restart", f"change(/{T}/facein.docker.restarts[{{#SERVICE}}])>0",
                            "Conteneur {#SERVICE} : redémarré automatiquement (politique restart)", "INFO",
                            fermeture_manuelle=True, recuperation=RECUPERATION_REDEMARRAGE)]),
        # La durée de fonctionnement qui diminue signale un redémarrage ou une
        # recréation (manuelle ou non) ; rien n'est signalé à la première découverte.
        dep("docker", "facein.docker.uptime[{#SERVICE}]", "Conteneur {#SERVICE} : durée de fonctionnement",
            C + ".uptime_s.first()", units="s", triggers=[
                declencheur("docker-recent", f"change(/{T}/facein.docker.uptime[{{#SERVICE}}])<0",
                            "Conteneur {#SERVICE} : redémarré ou recréé", "INFO", fermeture_manuelle=True,
                            recuperation=RECUPERATION_REDEMARRAGE,
                            dependances=[("Conteneur {#SERVICE} : redémarré automatiquement (politique restart)",
                                          f"change(/{T}/facein.docker.restarts[{{#SERVICE}}])>0",
                                          RECUPERATION_REDEMARRAGE)])]),
        dep("docker", "facein.docker.cpu[{#SERVICE}]", "Conteneur {#SERVICE} : CPU (% d'un cœur)",
            C + ".cpu_ns_total.first()", value_type="FLOAT", units="%",
            etapes=[{"type": "CHANGE_PER_SECOND", "parameters": [""]},
                    {"type": "MULTIPLIER", "parameters": ["0.0000001"]}]),
        dep("docker", "facein.docker.mem[{#SERVICE}]", "Conteneur {#SERVICE} : mémoire utilisée",
            C + ".memoire_octets.first()", units="B"),
        dep("docker", "facein.docker.mem_pct[{#SERVICE}]", "Conteneur {#SERVICE} : mémoire / limite",
            C + ".memoire_pct.first()", units="%", value_type="FLOAT", triggers=[
                declencheur("docker-mem", f"min(/{T}/facein.docker.mem_pct[{{#SERVICE}}],5m)>"
                            f"{{$FACEIN.CONTAINER.MEM.WARN}}",
                            "Conteneur {#SERVICE} : mémoire élevée (> {$FACEIN.CONTAINER.MEM.WARN} % de la limite)",
                            "WARNING")]),
        dep("docker", "facein.docker.oom[{#SERVICE}]", "Conteneur {#SERVICE} : tué par manque de mémoire",
            C + ".oom_killed.first()", triggers=[
                declencheur("docker-oom", f"{last('facein.docker.oom[{#SERVICE}]')}=1",
                            "Conteneur {#SERVICE} : arrêté par manque de mémoire (OOM)", "HIGH")]),
    ],
})

# --- Certificats TLS / mTLS -------------------------------------------------
items += [
    dep("tls", "facein.tls.min_jours", "TLS : jours avant la prochaine expiration", "$.min_jours_restants",
        units="d", value_type="FLOAT"),
    dep("tls", "facein.tls.expires", "TLS : certificats expirés", "$.expires"),
    dep("tls", "facein.tls.chaine_ko", "TLS : certificats non signés par la CA", "$.chaine_ko"),
    dep("tls", "facein.tls.ca_config_ok", "TLS : CA de confiance configurées et lisibles", "$.ca_config_ok",
        triggers=[declencheur("tls-ca-config", f"{last('facein.tls.ca_config_ok')}=0",
                              "TLS : CA de confiance absente ou invalide", "HIGH")]),
    dep("tls", "facein.tls.ca_errors", "TLS : erreurs de configuration des CA", "$.ca_errors",
        value_type="TEXT", nullable=False),
    dep("tls", "facein.tls.fichiers_ok", "TLS : certificats à surveiller trouvés", "$.fichiers_ok",
        triggers=[declencheur("tls-fichiers", f"{last('facein.tls.fichiers_ok')}=0",
                              "TLS : aucun certificat surveillé (FACEIN_CERT_GLOB)", "HIGH")]),
]
K = "$.certificats[?(@.name=='{#CERT}')]"
J = f"last(/{T}/facein.tls.jours[{{#CERT}}])"
EXPIRE = ("Certificat {#CERT} : EXPIRÉ", f"{J}<=0")
CRIT = ("Certificat {#CERT} : expire dans moins de {$FACEIN.CERT.CRIT} jours", f"{J}<{{$FACEIN.CERT.CRIT}}")
HAUT = ("Certificat {#CERT} : expire dans moins de {$FACEIN.CERT.HIGH} jours", f"{J}<{{$FACEIN.CERT.HIGH}}")
regles.append({
    "uuid": uid("lld", "tls"), "name": "Découverte des certificats", "type": "DEPENDENT",
    "key": "facein.tls.discovery", "delay": "0",
    "master_item": {"key": "facein.check[tls]"},
    "preprocessing": [{"type": "JSONPATH", "parameters": ["$.certificats"]}],
    "lld_macro_paths": [{"lld_macro": "{#CERT}", "path": "$.name"}],
    "item_prototypes": [
        dep("tls", "facein.tls.jours[{#CERT}]", "Certificat {#CERT} : jours avant expiration",
            K + ".jours_restants.first()", units="d", value_type="FLOAT", triggers=[
                declencheur("cert-expire", EXPIRE[1], EXPIRE[0], "DISASTER"),
                declencheur("cert-7", CRIT[1], CRIT[0], "HIGH", dependances=[EXPIRE]),
                declencheur("cert-15", HAUT[1], HAUT[0], "AVERAGE", dependances=[CRIT]),
                declencheur("cert-30", f"{J}<{{$FACEIN.CERT.WARN}}",
                            "Certificat {#CERT} : expire dans moins de {$FACEIN.CERT.WARN} jours", "WARNING",
                            dependances=[HAUT])]),
        dep("tls", "facein.tls.present[{#CERT}]", "Certificat {#CERT} : présent et lisible", K + ".present.first()",
            triggers=[declencheur("cert-absent", f"{last('facein.tls.present[{#CERT}]')}=0",
                                  "Certificat {#CERT} : absent ou illisible", "HIGH")]),
        dep("tls", "facein.tls.valide[{#CERT}]", "Certificat {#CERT} : dans sa période de validité",
            K + ".valide_maintenant.first()", triggers=[
                declencheur("cert-invalide", f"{last('facein.tls.valide[{#CERT}]')}=0 and "
                            f"{last('facein.tls.present[{#CERT}]')}=1",
                            "Certificat {#CERT} : hors de sa période de validité", "DISASTER")]),
        dep("tls", "facein.tls.chaine[{#CERT}]", "Certificat {#CERT} : signé par la CA", K + ".chaine_ok.first()",
            triggers=[declencheur("cert-chaine", f"{last('facein.tls.chaine[{#CERT}]')}=0",
                                  "Certificat {#CERT} : non signé par la CA de FaceIN", "HIGH")]),
        dep("tls", "facein.tls.cn[{#CERT}]", "Certificat {#CERT} : nom commun (CN)", K + ".cn.first()",
            value_type="CHAR"),
    ],
})
EP = "$.endpoints[?(@.name=='{#ENDPOINT}')]"
regles.append({
    "uuid": uid("lld", "tls-endpoints"), "name": "Découverte des services TLS", "type": "DEPENDENT",
    "key": "facein.tls.endpoints.discovery", "delay": "0",
    "master_item": {"key": "facein.check[tls]"},
    "preprocessing": [{"type": "JSONPATH", "parameters": ["$.endpoints"]}],
    "lld_macro_paths": [{"lld_macro": "{#ENDPOINT}", "path": "$.name"}],
    "item_prototypes": [
        dep("tls", "facein.tls.handshake[{#ENDPOINT}]", "TLS {#ENDPOINT} : poignée de main réussie",
            EP + ".handshake.first()", triggers=[
                declencheur("tls-handshake", f"{last('facein.tls.handshake[{#ENDPOINT}]')}=0",
                            "TLS {#ENDPOINT} : poignée de main TLS impossible", "HIGH")]),
        dep("tls", "facein.tls.servi_jours[{#ENDPOINT}]", "TLS {#ENDPOINT} : jours avant expiration du certificat servi",
            EP + ".jours_restants.first()", units="d", value_type="FLOAT"),
        dep("tls", "facein.tls.fichier[{#ENDPOINT}]", "TLS {#ENDPOINT} : fichier du certificat servi",
            EP + ".fichier.first()", value_type="CHAR", nullable=False,
            etapes=[{"type": "JAVASCRIPT", "parameters": ["return value === 'null' ? 'inconnu' : value;"]}],
            # Seulement si la poignée de main a réussi : un service arrêté ne sert aucun certificat
            triggers=[declencheur("tls-inconnu", f"last(/{T}/facein.tls.fichier[{{#ENDPOINT}}])=\"inconnu\" and "
                                  f"{last('facein.tls.handshake[{#ENDPOINT}]')}=1",
                                  "TLS {#ENDPOINT} : certificat servi différent des fichiers supervisés", "WARNING")]),
    ],
})

# --- Infrastructure (clés natives de Zabbix Agent 2) -------------------------
items += [
    {"uuid": uid("item", "agent.ping"), "name": "Agent Zabbix : disponible", "key": "agent.ping",
     "history": "7d", "tags": tags("infrastructure"),
     "triggers": [declencheur("agent", f"nodata(/{T}/agent.ping,{{$FACEIN.NODATA}})=1",
                              "Agent Zabbix FaceIN injoignable", "HIGH")]},
    {"uuid": uid("item", "cpu"), "name": "Hôte : utilisation CPU", "key": "system.cpu.util",
     "value_type": "FLOAT", "units": "%", "history": "30d", "tags": tags("infrastructure"),
     "triggers": [declencheur("cpu", f"min(/{T}/system.cpu.util,5m)>{{$FACEIN.CPU.WARN}}",
                              "Hôte : CPU élevé (> {$FACEIN.CPU.WARN} % sur 5 min)", "WARNING")]},
    {"uuid": uid("item", "load"), "name": "Hôte : charge moyenne (5 min) par cœur",
     "key": "system.cpu.load[percpu,avg5]", "value_type": "FLOAT", "history": "30d",
     "tags": tags("infrastructure")},
    {"uuid": uid("item", "mem"), "name": "Hôte : mémoire disponible", "key": "vm.memory.size[pavailable]",
     "value_type": "FLOAT", "units": "%", "history": "30d", "tags": tags("infrastructure"),
     "triggers": [declencheur("mem", f"max(/{T}/vm.memory.size[pavailable],5m)<{{$FACEIN.MEM.AVAILABLE.MIN}}",
                              "Hôte : mémoire faible (< {$FACEIN.MEM.AVAILABLE.MIN} % disponible)", "WARNING")]},
    {"uuid": uid("item", "disk"), "name": "Hôte : espace disque utilisé (/)", "key": "vfs.fs.size[/,pused]",
     "value_type": "FLOAT", "units": "%", "history": "30d", "tags": tags("infrastructure"),
     "triggers": [
         declencheur("disk-crit", f"last(/{T}/vfs.fs.size[/,pused])>{{$FACEIN.DISK.CRIT}}",
                     "Hôte : disque saturé (> {$FACEIN.DISK.CRIT} %)", "HIGH"),
         declencheur("disk-warn", f"last(/{T}/vfs.fs.size[/,pused])>{{$FACEIN.DISK.WARN}}",
                     "Hôte : disque presque plein (> {$FACEIN.DISK.WARN} %)", "WARNING",
                     dependances=[("Hôte : disque saturé (> {$FACEIN.DISK.CRIT} %)",
                                   f"last(/{T}/vfs.fs.size[/,pused])>{{$FACEIN.DISK.CRIT}}")])]},
]
regles.append({
    "uuid": uid("lld", "net"), "name": "Découverte des interfaces réseau", "key": "net.if.discovery",
    "delay": "1h",
    "filter": {"conditions": [{"macro": "{#IFNAME}", "value": "^(lo|tunl.*|ip6tnl.*)$",
                               "operator": "NOT_MATCHES_REGEX", "formulaid": "A"}]},
    "item_prototypes": [
        {"uuid": uid("item", "net-in"), "name": "Interface {#IFNAME} : trafic entrant",
         "key": "net.if.in[{#IFNAME}]", "units": "bps", "history": "7d", "tags": tags("infrastructure"),
         "preprocessing": [{"type": "CHANGE_PER_SECOND", "parameters": [""]},
                           {"type": "MULTIPLIER", "parameters": ["8"]}]},
        {"uuid": uid("item", "net-out"), "name": "Interface {#IFNAME} : trafic sortant",
         "key": "net.if.out[{#IFNAME}]", "units": "bps", "history": "7d", "tags": tags("infrastructure"),
         "preprocessing": [{"type": "CHANGE_PER_SECOND", "parameters": [""]},
                           {"type": "MULTIPLIER", "parameters": ["8"]}]},
    ],
})

MACROS = [
    ("{$FACEIN.NODATA}", "5m", "Délai sans donnée avant alerte de collecte"),
    ("{$FACEIN.NODATA.TLS}", "3h", "Délai sans donnée pour les certificats (collectés toutes les heures)"),
    ("{$FACEIN.API.LATENCY.WARN}", "1000", "Latence /api/health (ms) déclenchant un avertissement"),
    ("{$FACEIN.HEARTBEAT.AGE.MAX}", "30", "Âge maximal d'un heartbeat (s)"),
    ("{$FACEIN.CONSENSUS.LATENCY.WARN}", "5000", "Latence d'une décision de consensus (ms)"),
    ("{$FACEIN.PG.REPLICAS.MIN}", "2", "Réplicas PostgreSQL attendues en streaming"),
    ("{$FACEIN.PG.LAG.WARN}", "16777216", "Retard de réplication (octets) déclenchant un avertissement"),
    ("{$FACEIN.PG.CONN.PCT.WARN}", "80", "Utilisation de max_connections (%)"),
    ("{$FACEIN.PG.LOCKWAIT.WARN}", "5", "Connexions en attente de verrou"),
    ("{$FACEIN.HTTP.5XX.WARN}", "5", "Réponses 5xx par minute sur un backend HAProxy"),
    ("{$FACEIN.HAPROXY.DOWN.MAX}", "0", "Serveurs DOWN tolérés dans un backend HAProxy"),
    ('{$FACEIN.HAPROXY.DOWN.MAX:"patroni_primary"}', "2",
     "Devant Patroni, seul le leader est UP dans patroni_primary : 2 serveurs DOWN normaux"),
    ('{$FACEIN.HAPROXY.DOWN.MAX:"patroni_replicas"}', "1",
     "Le leader est DOWN dans patroni_replicas (il n'est pas réplica) : 1 serveur DOWN normal"),
    ("{$FACEIN.CONTAINER.MEM.WARN}", "90", "Mémoire d'un conteneur (% de sa limite)"),
    ("{$FACEIN.CONTAINER.RECENT}", "600", "Durée (s) pendant laquelle un redémarrage reste signalé"),
    ("{$FACEIN.CPU.WARN}", "85", "CPU de l'hôte (%)"),
    ("{$FACEIN.MEM.AVAILABLE.MIN}", "10", "Mémoire disponible minimale de l'hôte (%)"),
    ("{$FACEIN.DISK.WARN}", "85", "Disque utilisé : avertissement (%)"),
    ("{$FACEIN.DISK.CRIT}", "95", "Disque utilisé : saturation (%)"),
    ("{$FACEIN.CERT.WARN}", "30", "Expiration d'un certificat : avertissement (jours)"),
    ("{$FACEIN.CERT.HIGH}", "15", "Expiration d'un certificat : avertissement important (jours)"),
    ("{$FACEIN.CERT.CRIT}", "7", "Expiration d'un certificat : critique (jours)"),
]


def widget_valeur(nom, cle, x, y, largeur=12, hauteur=3):
    return {"type": "item", "name": nom, "x": str(x), "y": str(y), "width": str(largeur),
            "height": str(hauteur),
            "fields": [{"type": "ITEM", "name": "itemid.0", "value": {"host": T, "key": cle}},
                       {"type": "INTEGER", "name": "show.0", "value": "2"}]}


def widget_graphe(nom, cles, x, y, largeur=36, hauteur=5):
    champs = []
    for i, cle in enumerate(cles):
        champs.append({"type": "STRING", "name": f"ds.{i}.hosts.0", "value": T})
        champs.append({"type": "STRING", "name": f"ds.{i}.items.0", "value": cle})
    return {"type": "svggraph", "name": nom, "x": str(x), "y": str(y), "width": str(largeur),
            "height": str(hauteur), "fields": champs}


SYNTHESE = [
    ("API en ligne", "facein.api.instances_en_ligne"), ("Quorum gRPC", "facein.nodes.quorum_grpc"),
    ("Consensus possible", "facein.nodes.consensus_possible"), ("Nœuds SERVING", "facein.nodes.grpc_serving"),
    ("Leaders PostgreSQL", "facein.patroni.leaders"), ("Réplicas", "facein.patroni.replicas"),
    ("Quorum etcd", "facein.etcd.quorum"), ("Serveurs HAProxy KO", "facein.haproxy.servers_down"),
    ("NGINX HTTPS", "facein.nginx.https_up"), ("Conteneurs actifs", "facein.docker.running"),
    ("Conteneurs unhealthy", "facein.docker.unhealthy"), ("Certificat : jours min.", "facein.tls.min_jours"),
]
widgets = [widget_valeur(nom, cle, (i % 6) * 12, (i // 6) * 3) for i, (nom, cle) in enumerate(SYNTHESE)]
widgets += [
    widget_graphe("Ressources de l'hôte (CPU %, mémoire disponible %)",
                  ["system.cpu.util", "vm.memory.size[pavailable]"], 0, 6),
    widget_graphe("Latence (HTTPS NGINX, PostgreSQL)", ["facein.nginx.https_latency", "facein.pg.latency"], 36, 6),
    widget_graphe("Consensus : décisions par minute", ["facein.nodes.decisions_rate"], 0, 11),
    widget_graphe("Retard de réplication PostgreSQL", ["facein.patroni.max_lag"], 36, 11),
]

template = {
    "uuid": uid("template", T),
    "template": T,
    "name": T,
    "description": ("Supervision avancée de FaceIN : API, nœuds gRPC et consensus, PostgreSQL/Patroni, etcd, "
                    "HAProxy, NGINX, Docker, certificats TLS/mTLS et hôte. Collecte : Zabbix Agent 2 + "
                    "facein_check.py (monitoring/zabbix). Généré par generate_template.py."),
    "vendor": {"name": "FaceIN", "version": "7.0-1"},
    "groups": [{"name": "Templates/Applications"}],
    "items": items,
    "discovery_rules": regles,
    "tags": [{"tag": "service", "value": "facein"}],
    "macros": [{"macro": m, "value": v, "description": d} for m, v, d in MACROS],
    "dashboards": [{"uuid": uid("dashboard", "global"), "name": "FaceIN - vue globale",
                    "pages": [{"name": "Synthèse", "widgets": widgets}]}],
}

export = {"zabbix_export": {
    "version": "7.0",
    "template_groups": [{"uuid": uid("group", "Templates/Applications"), "name": "Templates/Applications"}],
    "templates": [template],
    "triggers": triggers_globaux,
}}


def cles_expression(expression: str) -> set:
    """Clés d'items citées dans une expression (/Template/clé[param,...])."""
    cles, marqueur, i = set(), f"/{T}/", 0
    while (i := expression.find(marqueur, i)) != -1:
        i += len(marqueur)
        debut, profondeur = i, 0
        while i < len(expression):
            c = expression[i]
            if c == "[":
                profondeur += 1
            elif c == "]":
                profondeur -= 1
            elif c in ",)" and profondeur == 0:
                break
            i += 1
        cles.add(expression[debut:i])
    return cles


def ranger_declencheurs():
    """Un déclencheur sur plusieurs items va au niveau du modèle ou de la règle LLD."""
    for item in items:
        for t in list(item.get("triggers", [])):
            if len(cles_expression(t["expression"]) | cles_expression(t.get("recovery_expression", ""))) > 1:
                item["triggers"].remove(t)
                triggers_globaux.append(t)
        if "triggers" in item and not item["triggers"]:
            del item["triggers"]
    for regle in regles:
        for proto in regle.get("item_prototypes", []):
            for t in list(proto.get("triggers", [])):
                if len(cles_expression(t["expression"]) | cles_expression(t.get("recovery_expression", ""))) > 1:
                    proto["triggers"].remove(t)
                    regle.setdefault("trigger_prototypes", []).append(t)
            # Sous un prototype d'item, la balise d'export est « trigger_prototypes »
            if proto.get("triggers"):
                proto["trigger_prototypes"] = proto.pop("triggers")
            proto.pop("triggers", None)


ranger_declencheurs()

# Ressource disparue (ex. certificat retiré) : items et déclencheurs désactivés
# tout de suite (l'alerte se ferme), supprimés après 7 jours. Les nœuds,
# conteneurs et serveurs HAProxy arrêtés restent listés : ils ne sont pas « perdus ».
for regle in regles:
    if regle.get("type") == "DEPENDENT":
        regle["lifetime_type"] = "DELETE_AFTER"
        regle["lifetime"] = "7d"
        regle["enabled_lifetime_type"] = "DISABLE_IMMEDIATELY"


class _Dumper(yaml.SafeDumper):
    pass


def _str(dumper, valeur):
    return dumper.represent_scalar("tag:yaml.org,2002:str", valeur, style="'" if valeur == "" else None)


_Dumper.add_representer(str, _str)

GRAVITES = {"DISASTER": "Critique (désastre)", "HIGH": "Haute", "AVERAGE": "Moyenne",
            "WARNING": "Avertissement", "INFO": "Information"}
ORDRE = ["DISASTER", "HIGH", "AVERAGE", "WARNING", "INFO"]


def _chemin(item):
    etape = next((e for e in item.get("preprocessing", []) if e["type"] == "JSONPATH"), None)
    return etape["parameters"][0] if etape else "-"


def ecrire_documentation(dossier_docs):
    """METRICS.md et ALERTS.md générés à partir des mêmes définitions que le template."""
    lignes = ["# Métriques", "",
              "> Fichier généré par `monitoring/zabbix/templates/generate_template.py --doc` : "
              "ne pas modifier à la main.", "",
              "Chaque item dépendant est extrait (JSONPath) du document de l'item maître "
              "`facein.check[<composant>]` produit par `facein_check.py`. Les valeurs absentes "
              "(`null`) sont ignorées plutôt que de rendre l'item non supporté.", ""]
    par_composant = {}
    for item in items:
        par_composant.setdefault(item["tags"][0]["value"], []).append(item)
    for composant, liste in par_composant.items():
        lignes += [f"## {composant}", "", "| Clé | Nom | Unité | Source |", "|---|---|---|---|"]
        for i in liste:
            lignes.append(f"| `{i['key']}` | {i['name']} | {i.get('units', '')} | `{_chemin(i)}` |")
        lignes.append("")
    lignes += ["## Découverte (LLD)", ""]
    for r in regles:
        macros_lld = ", ".join(m["lld_macro"] for m in r.get("lld_macro_paths", [])) or "{#IFNAME}"
        lignes += [f"### {r['name']} - `{r['key']}` ({macros_lld})", "",
                   "| Clé | Nom | Unité |", "|---|---|---|"]
        for p in r.get("item_prototypes", []):
            lignes.append(f"| `{p['key']}` | {p['name']} | {p.get('units', '')} |")
        lignes.append("")
    with open(os.path.join(dossier_docs, "METRICS.md"), "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lignes))

    tous = [(t, "global") for t in triggers_globaux]
    tous += [(t, "item") for i in items for t in i.get("triggers", [])]
    tous += [(t, r["name"]) for r in regles for p in r.get("item_prototypes", [])
             for t in p.get("trigger_prototypes", [])]
    tous += [(t, r["name"]) for r in regles for t in r.get("trigger_prototypes", [])]
    lignes = ["# Alertes", "",
              "> Fichier généré par `monitoring/zabbix/templates/generate_template.py --doc` : "
              "ne pas modifier à la main.", "",
              "Les seuils sont des macros, modifiables sur l'hôte sans toucher au template. "
              "Les dépendances évitent les alertes en cascade : par exemple, la perte du quorum "
              "gRPC n'est pas signalée en plus de « consensus impossible », un nœud injoignable "
              "masque ses alertes de service gRPC et de heartbeat, et un certificat expiré masque "
              "ses alertes d'expiration proche. Les alertes d'information (redémarrage, bascule, "
              "changement de leader) peuvent être fermées à la main.", "",
              "## Seuils (macros)", "", "| Macro | Valeur par défaut | Rôle |", "|---|---|---|"]
    lignes += [f"| `{m}` | `{v}` | {d} |" for m, v, d in MACROS]
    for gravite in ORDRE:
        choisis = [(t, o) for t, o in tous if t["priority"] == gravite]
        if not choisis:
            continue
        lignes += ["", f"## {GRAVITES[gravite]} ({len(choisis)})", "",
                   "| Alerte | Expression | Dépend de |", "|---|---|---|"]
        for t, _ in choisis:
            dependances = "<br>".join(d["name"] for d in t.get("dependencies", [])) or "-"
            expression = t["expression"].replace(f"/{T}/", "/").replace("|", "\\|")
            lignes.append(f"| {t['name']} | `{expression}` | {dependances} |")
    with open(os.path.join(dossier_docs, "ALERTS.md"), "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lignes) + "\n")


if __name__ == "__main__":
    import sys
    if "--doc" in sys.argv:
        docs = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "docs")
        ecrire_documentation(os.path.normpath(docs))
    sortie = os.path.join(os.path.dirname(os.path.abspath(__file__)), "facein_template.yaml")
    with open(sortie, "w", encoding="utf-8", newline="\n") as f:
        yaml.dump(export, f, Dumper=_Dumper, allow_unicode=True, sort_keys=False, width=200)
    nb_triggers = (len(triggers_globaux) + sum(len(i.get("triggers", [])) for i in items)
                   + sum(len(p.get("trigger_prototypes", [])) for r in regles for p in r.get("item_prototypes", []))
                   + sum(len(r.get("trigger_prototypes", [])) for r in regles))
    nb_proto = sum(len(r.get("item_prototypes", [])) for r in regles)
    print(f"{sortie} : {len(items)} items, {len(regles)} règles de découverte, {nb_proto} prototypes, "
          f"{nb_triggers} déclencheurs, {len(MACROS)} macros, {len(widgets)} widgets")
