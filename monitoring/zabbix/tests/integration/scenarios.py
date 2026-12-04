#!/usr/bin/env python3
"""
Tests d'intégration DESTRUCTIFS de la supervision Zabbix de FaceIN.

À n'exécuter QUE sur un environnement de test ou de préproduction : chaque
scénario arrête réellement des conteneurs (API, nœuds, PostgreSQL, etcd,
HAProxy...), vérifie que Zabbix lève l'alerte attendue, puis remet le
composant en service et attend la résolution de l'alerte.

    ZABBIX_URL=https://zabbix.example.org FACEIN_TESTS_DESTRUCTIFS=1 \\
        ZABBIX_PASSWORD=... python scenarios.py [scénario ...]

Prérequis : serveur Zabbix joignable via ZABBIX_URL, template importé
(scripts/zabbix_setup.py), agent natif opérationnel et client Docker disponible.
Bibliothèque standard.
"""

import json
import os
import subprocess
import sys
import time
import urllib.request

URL = os.getenv("ZABBIX_URL", "").rstrip("/") + "/api_jsonrpc.php"
HOTE = os.getenv("FACEIN_ZABBIX_HOST", "facein")
PROJET = os.getenv("FACEIN_DOCKER_PROJECT", os.getenv("COMPOSE_PROJECT_NAME", "facein"))
DELAI_ALERTE_S = int(os.getenv("FACEIN_DELAI_ALERTE_S", "300"))
DELAI_RETOUR_S = int(os.getenv("FACEIN_DELAI_RETOUR_S", "420"))


# --- API Zabbix ---------------------------------------------------------------
class Zabbix:
    def __init__(self):
        self.jeton = None
        self.jeton = self.appel("user.login", {"username": os.getenv("ZABBIX_USER", "Admin"),
                                               "password": os.environ["ZABBIX_PASSWORD"]})
        self.hostid = self.appel("host.get", {"filter": {"host": [HOTE]}, "output": ["hostid"]})[0]["hostid"]

    def appel(self, methode, params):
        entetes = {"Content-Type": "application/json-rpc"}
        if self.jeton:
            entetes["Authorization"] = f"Bearer {self.jeton}"
        corps = json.dumps({"jsonrpc": "2.0", "method": methode, "params": params, "id": 1}).encode()
        with urllib.request.urlopen(urllib.request.Request(URL, corps, entetes), timeout=60) as r:
            reponse = json.loads(r.read())
        if "error" in reponse:
            raise RuntimeError(f"{methode} : {reponse['error']}")
        return reponse["result"]

    def verifier_maintenant(self):
        """Demande une collecte immédiate des items maîtres et natifs."""
        items = self.appel("item.get", {"hostids": self.hostid, "filter": {"type": "0"}, "output": ["itemid"]})
        self.appel("task.create", [{"type": 6, "request": {"itemid": i["itemid"]}} for i in items])

    def alertes_visibles(self):
        """Alertes telles que l'interface les affiche : déclencheurs actifs (non désactivés)
        en état PROBLÈME. problem.get renverrait aussi les problèmes de déclencheurs
        désactivés (ex. ressource disparue de la découverte), que l'interface masque."""
        return [t["description"] for t in self.appel("trigger.get", {
            "hostids": self.hostid, "monitored": True, "filter": {"value": 1},
            "expandDescription": True, "output": ["description"]})]

    def fermer(self, texte):
        """Ferme à la main les problèmes dont le nom contient texte (déclencheurs à fermeture manuelle)."""
        evenements = [p["eventid"] for p in self.appel("problem.get", {"hostids": self.hostid, "output": ["eventid", "name"]})
                      if texte in p["name"]]
        if evenements:
            self.appel("event.acknowledge", {"eventids": evenements, "action": 1, "message": "Test d'intégration"})

    def lire_macro(self, macro):
        return self.appel("usermacro.get", {
            "hostids": self.hostid,
            "filter": {"macro": macro},
            "output": ["hostmacroid", "macro", "value"],
        })

    def macro_hote(self, macro, valeur):
        existantes = self.lire_macro(macro)
        if existantes:
            for existante in existantes:
                self.appel("usermacro.update", {
                    "hostmacroid": existante["hostmacroid"],
                    "value": valeur,
                })
        else:
            self.appel("usermacro.create", {"hostid": self.hostid, "macro": macro, "value": valeur})
        return existantes

    def restaurer_macro(self, macro, originales):
        actuelles = self.lire_macro(macro)
        originales_par_id = {m["hostmacroid"]: m for m in originales}
        a_supprimer = [m["hostmacroid"] for m in actuelles
                       if m["hostmacroid"] not in originales_par_id]
        if a_supprimer:
            self.appel("usermacro.delete", a_supprimer)
        for originale in originales:
            self.appel("usermacro.update", {
                "hostmacroid": originale["hostmacroid"],
                "value": originale["value"],
            })


# --- Docker ---------------------------------------------------------------------
def conteneur(service):
    sortie = subprocess.run([
        "docker", "ps", "-aq",
        "--filter", f"label=com.docker.compose.project={PROJET}",
        "--filter", f"label=com.docker.compose.service={service}",
    ],
                            capture_output=True, text=True, check=True).stdout.split()
    if not sortie:
        raise RuntimeError(f"aucun conteneur pour le service {service}")
    return sortie[0]


def docker(*args):
    subprocess.run(["docker", *args], check=True, capture_output=True, text=True)


def assurer_conteneur_en_marche(conteneur_id):
    resultat = subprocess.run(
        ["docker", "inspect", "--format", "{{.State.Running}}", conteneur_id],
        capture_output=True, text=True, check=True,
    )
    statut = resultat.stdout.strip().lower()
    if statut == "false":
        docker("start", conteneur_id)
    elif statut != "true":
        raise RuntimeError(f"état Docker inattendu pour {conteneur_id} : {statut!r}")


def leader_patroni():
    sortie = subprocess.run(["docker", "exec", conteneur("pg-1"), "patronictl", "-c", "/tmp/patroni.yml",
                             "list", "-f", "json"], capture_output=True, text=True, check=True).stdout
    return next(m["Member"] for m in json.loads(sortie) if m["Role"] == "Leader")


# --- Moteur ----------------------------------------------------------------------
def attendre(z, condition, delai, libelle):
    debut = time.time()
    while time.time() - debut < delai:
        z.verifier_maintenant()
        time.sleep(20)
        if condition(z.alertes_visibles()):
            print(f"    ✓ {libelle} ({int(time.time() - debut)} s)")
            return True
    print(f"    ✗ {libelle} : non observé en {delai} s")
    return False


def scenario(z, nom, action, attendu, remise, apres=None):
    print(f"\n[{nom}]")
    try:
        action()
        ok = attendre(z, lambda noms: any(attendu in n for n in noms),
                      DELAI_ALERTE_S, f"alerte « {attendu} »")
    finally:
        remise()
        if apres:
            apres()
    ok &= attendre(z, lambda noms: not any(attendu in n for n in noms), DELAI_RETOUR_S, "alerte résolue")
    return ok


def scenarios(z):
    api, api2 = conteneur("api"), conteneur("api-2")
    nb, nc = conteneur("node-b"), conteneur("node-c")
    leader = leader_patroni()
    pg_leader = conteneur(leader)
    e2, e3 = conteneur("etcd-2"), conteneur("etcd-3")
    hap = conteneur("haproxy-api")
    macro_disque = "{$FACEIN.DISK.CRIT}"
    valeur_macro_disque = {}

    def abaisser_seuil_disque():
        valeur_macro_disque["originale"] = z.lire_macro(macro_disque)
        z.macro_hote(macro_disque, "1")

    def restaurer_seuil_disque():
        if "originale" in valeur_macro_disque:
            z.restaurer_macro(macro_disque, valeur_macro_disque["originale"])

    def remettre_node_b_en_service():
        assurer_conteneur_en_marche(nb)
        z.fermer("Conteneur node-b : redémarré ou recréé")

    return {
        "api": lambda: scenario(z, "1. Arrêt de l'API (deux instances)", lambda: docker("stop", api, api2),
                                "API FaceIN complètement indisponible", lambda: docker("start", api, api2)),
        "noeud": lambda: scenario(z, "2. Arrêt d'un nœud gRPC", lambda: docker("stop", nc),
                                  "Nœud node-c : injoignable", lambda: docker("start", nc)),
        "quorum": lambda: scenario(z, "3. Perte du quorum gRPC (2 nœuds sur 3)", lambda: docker("stop", nb, nc),
                                   "Consensus impossible", lambda: docker("start", nb, nc)),
        "postgres": lambda: scenario(z, f"4-5. Arrêt du leader PostgreSQL ({leader}) et bascule Patroni",
                                     lambda: docker("stop", pg_leader), "PostgreSQL : bascule Patroni",
                                     lambda: docker("start", pg_leader)),
        "etcd": lambda: scenario(z, "6. Perte du quorum etcd (2 membres sur 3)", lambda: docker("stop", e2, e3),
                                 "etcd : perte du quorum", lambda: docker("start", e2, e3)),
        "haproxy": lambda: scenario(z, "7. Indisponibilité de HAProxy (API)", lambda: docker("stop", hap),
                                    "l'API n'est pas joignable via /api/", lambda: docker("start", hap)),
        "disque": lambda: scenario(z, "8. Saturation disque (seuil abaissé à 1 % : simulation)",
                                   abaisser_seuil_disque,
                                   "Hôte : disque saturé", restaurer_seuil_disque),
        # L'alerte de redémarrage reste ouverte {$FACEIN.CONTAINER.RECENT} s (10 min) :
        # le scénario vérifie aussi sa fermeture manuelle depuis l'API.
        "redemarrage": lambda: scenario(z, "9. Redémarrage d'un conteneur", lambda: docker("restart", nb),
                                        "Conteneur node-b : redémarré ou recréé",
                                        remettre_node_b_en_service),
    }


def main(noms):
    if os.getenv("FACEIN_TESTS_DESTRUCTIFS") != "1":
        print("Refusé : ces tests arrêtent des conteneurs. Définir FACEIN_TESTS_DESTRUCTIFS=1 "
              "sur un environnement de test ou de préproduction uniquement.")
        return 2
    if not os.getenv("ZABBIX_URL"):
        print("ZABBIX_URL est requis (URL de base du serveur Zabbix).")
        return 2
    z = Zabbix()
    tous = scenarios(z)
    choisis = noms or list(tous)
    inconnus = [n for n in choisis if n not in tous]
    if inconnus:
        print(f"Scénarios inconnus : {inconnus} (disponibles : {', '.join(tous)})")
        return 2
    resultats = {n: tous[n]() for n in choisis}
    print("\n" + "=" * 60)
    for n, ok in resultats.items():
        print(f"{'RÉUSSI' if ok else 'ÉCHEC '}  {n}")
    return 0 if all(resultats.values()) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
