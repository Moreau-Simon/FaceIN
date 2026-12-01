#!/usr/bin/env python3
"""
Proxy en lecture seule vers le socket Docker, pour la supervision Zabbix.

Pourquoi : l'accès direct au socket Docker équivaut à un accès root sur l'hôte
(créer un conteneur privilégié, lire tous les secrets...). L'agent Zabbix ne
reçoit donc PAS le socket : il interroge ce proxy, qui :
- n'accepte que GET, sur trois routes précises (liste des conteneurs,
  inspection d'un conteneur, statistiques ponctuelles) ;
- filtre l'inspection : seuls l'identifiant, le nom, l'état, le nombre de
  redémarrages et les labels sont renvoyés. Les variables d'environnement
  (qui contiennent les mots de passe et clés de FaceIN), les montages et la
  configuration réseau ne sortent jamais ;
- ne journalise pas les réponses.

Seul ce proxy (conteneur dédié, réseau interne de supervision) monte le socket.
"""

import http.client
import json
import os
import re
import socket
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SOCKET = os.getenv("DOCKER_SOCKET", "/var/run/docker.sock")
PORT = int(os.getenv("PROXY_PORT", "2375"))
TAILLE_MAX = 4 * 1024 * 1024

IDENT = r"[A-Za-z0-9][A-Za-z0-9_.-]{0,127}"
ROUTES = (
    ("liste", re.compile(r"^/containers/json(\?[A-Za-z0-9=&%_.:\-\[\]{}\"+]*)?$")),
    ("inspection", re.compile(rf"^/containers/{IDENT}/json$")),
    ("stats", re.compile(rf"^/containers/{IDENT}/stats\?stream=false(&one-shot=true)?$")),
)


class ConnexionUnix(http.client.HTTPConnection):
    def __init__(self, chemin: str, delai: float = 10.0):
        super().__init__("localhost", timeout=delai)
        self._chemin = chemin

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(self._chemin)


def filtrer_inspection(document: dict) -> dict:
    """Ne garde que ce que la supervision utilise (jamais Config.Env)."""
    etat = document.get("State") or {}
    etat_filtre = {
        cle: etat.get(cle)
        for cle in ("Status", "Running", "Restarting", "OOMKilled", "Dead",
                    "ExitCode", "StartedAt", "FinishedAt")
    }
    if etat.get("Health"):
        # Seul le statut de santé : la sortie des commandes de healthcheck n'est pas transmise
        etat_filtre["Health"] = {"Status": etat["Health"].get("Status")}
    return {
        "Id": document.get("Id"),
        "Name": document.get("Name"),
        "RestartCount": document.get("RestartCount"),
        "State": etat_filtre,
        "Config": {"Labels": (document.get("Config") or {}).get("Labels") or {}},
    }


def route_autorisee(chemin: str):
    for nom, motif in ROUTES:
        if motif.match(chemin):
            return nom
    return None


class Gestionnaire(BaseHTTPRequestHandler):
    server_version = "facein-docker-ro"
    sys_version = ""

    def _refuser(self, code: int):
        self.send_response(code)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):  # noqa: N802
        route = route_autorisee(self.path)
        if route is None:
            self._refuser(403)
            return
        try:
            connexion = ConnexionUnix(SOCKET)
            connexion.request("GET", self.path)
            reponse = connexion.getresponse()
            corps = reponse.read(TAILLE_MAX)
            code = reponse.status
            connexion.close()
            if route == "inspection" and code == 200:
                corps = json.dumps(filtrer_inspection(json.loads(corps))).encode()
        except Exception:
            self._refuser(502)
            return
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(corps)))
        self.end_headers()
        self.wfile.write(corps)

    def _methode_interdite(self):
        self._refuser(405)

    do_POST = do_PUT = do_DELETE = do_PATCH = do_HEAD = _methode_interdite

    def log_message(self, *args):
        return


if __name__ == "__main__":
    serveur = ThreadingHTTPServer(("0.0.0.0", PORT), Gestionnaire)
    serveur.daemon_threads = True
    serveur.serve_forever()
