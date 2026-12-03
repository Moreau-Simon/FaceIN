#!/usr/bin/env python3
"""
Passerelle de collecte FaceIN, en lecture seule, pour l'agent Zabbix natif de VM1.

Les services de FaceIN sont sur des réseaux Docker internes : Docker ne publie
aucun de leurs ports. Cette passerelle, reliée à ces réseaux et publiée sur
127.0.0.1:18111 uniquement, est le seul point d'entrée de la collecte :

- GET /collecte/<composant> : exécute facein_check.py ICI, dans les réseaux
  Docker (api, nodes, patroni, postgres, etcd, haproxy), et renvoie son JSON ;
- GET /nginx_status : relaie le stub_status interne de NGINX.

Toute autre route répond 404, toute autre méthode 405. Le collecteur n'utilise
que des requêtes GET et du SQL en lecture seule ; rien ici ne peut modifier un
service (pas de proxy générique vers Patroni ou etcd, dont les API d'écriture
ne sont pas authentifiées).
"""

import http.client
import json
import logging
import os
import re
import sys
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ICI = os.path.dirname(os.path.abspath(__file__))
# facein_check.py est copié à côté (image) ou se trouve dans le dossier parent (dépôt)
for chemin in (ICI, os.path.dirname(ICI)):
    if os.path.isfile(os.path.join(chemin, "facein_check.py")) and chemin not in sys.path:
        sys.path.insert(0, chemin)
import facein_check  # noqa: E402

MAX_RESPONSE_BYTES = 2 * 1024 * 1024
TIMEOUT_SECONDS = 3
LOGGER = logging.getLogger(__name__)

# Composants collectés dans les réseaux Docker (les autres le sont par l'agent lui-même)
COMPOSANTS_PASSERELLE = facein_check.COMPOSANTS_PASSERELLE
ROUTE_COLLECTE = re.compile(r"^/collecte/([a-z]+)$")
RELAIS = {"/nginx_status": "http://nginx:8080/nginx_status"}


def upstream_url(path: str):
    """URL relayée pour une route autorisée, sinon None (correspondance exacte)."""
    return RELAIS.get(path)


def composant_demande(path: str):
    match = ROUTE_COLLECTE.fullmatch(path)
    if match and match.group(1) in COMPOSANTS_PASSERELLE:
        return match.group(1)
    return None


class _PasDeRedirection(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def fetch_upstream(url: str):
    opener = urllib.request.build_opener(
        urllib.request.ProxyHandler({}),
        _PasDeRedirection(),
    )
    request = urllib.request.Request(url, method="GET", headers={"User-Agent": "facein-monitoring-ro"})
    try:
        with opener.open(request, timeout=TIMEOUT_SECONDS) as response:
            return response.status, response.read(MAX_RESPONSE_BYTES + 1), response.headers.get(
                "Content-Type", "application/octet-stream"
            )
    except urllib.error.HTTPError as error:
        return error.code, error.read(MAX_RESPONSE_BYTES + 1), error.headers.get(
            "Content-Type", "application/octet-stream"
        )


def collecter(composant: str) -> bytes:
    """Collecte directe (jamais via une autre passerelle : pas de boucle)."""
    return json.dumps(facein_check.executer(composant, via_passerelle=False),
                      ensure_ascii=False, separators=(",", ":")).encode("utf-8")


class Gestionnaire(BaseHTTPRequestHandler):
    server_version = "facein-monitoring-ro"
    sys_version = ""

    def _respond(self, code: int, body: bytes, content_type: str = "text/plain"):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):  # noqa: N802
        composant = composant_demande(self.path)
        if composant:
            self._respond(200, collecter(composant), "application/json; charset=utf-8")
            return
        url = upstream_url(self.path)
        if url is None:
            self._respond(404, b"not found")
            return
        try:
            code, body, content_type = fetch_upstream(url)
        except (OSError, http.client.HTTPException) as exc:
            LOGGER.warning("upstream request failed for %s: %s", url, exc)
            self._respond(502, b"upstream unavailable")
            return
        if len(body) > MAX_RESPONSE_BYTES:
            LOGGER.warning("upstream response exceeded %d bytes for %s", MAX_RESPONSE_BYTES, url)
            self._respond(502, b"upstream response too large")
            return
        self._respond(code, body, content_type)

    def _method_not_allowed(self):
        self.send_response(405)
        self.send_header("Allow", "GET")
        self.send_header("Content-Length", "0")
        self.end_headers()

    do_POST = do_PUT = do_DELETE = do_PATCH = do_HEAD = _method_not_allowed

    def log_message(self, *args):
        return


if __name__ == "__main__":
    serveur = ThreadingHTTPServer(("0.0.0.0", 8000), Gestionnaire)
    serveur.daemon_threads = True
    serveur.serve_forever()
