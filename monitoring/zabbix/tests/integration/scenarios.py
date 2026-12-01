#!/usr/bin/env python3
"""
Tests d'intégration DESTRUCTIFS de la supervision Zabbix de FaceIN.

À n'exécuter QUE sur un environnement de test ou de préproduction : chaque
scénario arrête réellement des conteneurs (API, nœuds, PostgreSQL, etcd,
HAProxy...), vérifie que Zabbix lève l'alerte attendue, puis remet le
composant en service et attend la résolution de l'alerte.

    FACEIN_TESTS_DESTRUCTIFS=1 ZABBIX_PASSWORD=... python scenarios.py [scénario ...]

Prérequis : stack démarrée avec docker-compose.monitoring.yml, template importé
(scripts/zabbix_setup.py), client Docker disponible. Bibliothèque standard.
"""

import json
import os
import subprocess
import sys
import time
import urllib.request

URL = os.getenv("ZABBIX_URL", "http://127.0.0.1:8081").rstrip("/") + "/api_jsonrpc.php"
HOTE = os.getenv("FACEIN_ZABBIX_HOST", "facein")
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

    def macro_hote(self, macro, valeur=None):
        existantes = self.appel("usermacro.get", {"hostids": self.hostid, "filter": {"macro": macro},
                                                  "output": ["hostmacroid"]})
        if existantes:
            self.appel("usermacro.delete", [m["hostmacroid"] for m in existantes])
        if valeur is not None:
            self.appel("usermacro.create", {"hostid": self.hostid, "macro": macro, "value": valeur})


# --- Docker ---------------------------------------------------------------------
def conteneur(service):
    sortie = subprocess.run(["docker", "ps", "-aq", "--filter", f"label=com.docker.compose.service={service}"],
                            capture_output=True, text=True, check=True).stdout.split()
    if not sortie:
        raise RuntimeError(f"aucun conteneur pour le service {service}")
    return sortie[0]


def docker(*args):
    subprocess.run(["docker", *args], check=True, capture_output=True, text=True)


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
    action()
    ok = attendre(z, lambda noms: any(attendu in n for n in noms), DELAI_ALERTE_S, f"alerte « {attendu} »")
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
    agent = conteneur("zabbix-agent")

    def ecrire_certificat_expire():
        script = (
            "import datetime as d\n"
            "from cryptography import x509\nfrom cryptography.x509.oid import NameOID\n"
            "from cryptography.hazmat.primitives import hashes, serialization\n"
            "from cryptography.hazmat.primitives.asymmetric import ec\n"
            "k = ec.generate_private_key(ec.SECP256R1()); n = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, 'expire')])\n"
            "t = d.datetime.now(d.timezone.utc)\n"
            "c = (x509.CertificateBuilder().subject_name(n).issuer_name(n).public_key(k.public_key())"
            ".serial_number(1).not_valid_before(t - d.timedelta(days=30)).not_valid_after(t - d.timedelta(days=1))"
            ".sign(k, hashes.SHA256()))\n"
            "open('/etc/facein/certs/test-expire.crt', 'wb').write(c.public_bytes(serialization.Encoding.PEM))\n"
        )
        docker("exec", "-u", "0", agent, "python3", "-c", script)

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
        "certificat": lambda: scenario(z, "8. Certificat expiré", ecrire_certificat_expire,
                                       "Certificat test-expire.crt : EXPIRÉ",
                                       lambda: docker("exec", "-u", "0", agent, "rm", "-f",
                                                      "/etc/facein/certs/test-expire.crt")),
        "disque": lambda: scenario(z, "9. Saturation disque (seuil abaissé à 1 % : simulation)",
                                   lambda: z.macro_hote("{$FACEIN.DISK.CRIT}", "1"),
                                   "Hôte : disque saturé", lambda: z.macro_hote("{$FACEIN.DISK.CRIT}")),
        # L'alerte de redémarrage reste ouverte {$FACEIN.CONTAINER.RECENT} s (10 min) :
        # le scénario vérifie aussi sa fermeture manuelle depuis l'API.
        "redemarrage": lambda: scenario(z, "10. Redémarrage d'un conteneur", lambda: docker("restart", nb),
                                        "Conteneur node-b : redémarré ou recréé",
                                        lambda: z.fermer("Conteneur node-b : redémarré ou recréé")),
    }


def main(noms):
    if os.getenv("FACEIN_TESTS_DESTRUCTIFS") != "1":
        print("Refusé : ces tests arrêtent des conteneurs. Définir FACEIN_TESTS_DESTRUCTIFS=1 "
              "sur un environnement de test ou de préproduction uniquement.")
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
