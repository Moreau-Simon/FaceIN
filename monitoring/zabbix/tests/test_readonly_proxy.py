"""Tests de la passerelle de collecte en lecture seule (readonly-proxy/proxy.py)."""

import http.client
import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                                "readonly-proxy"))
import proxy  # noqa: E402


def test_routes_autorisees_uniquement():
    assert proxy.composant_demande("/collecte/api") == "api"
    assert proxy.composant_demande("/collecte/postgres") == "postgres"
    # Composants collectés sur l'hôte, inconnus ou chemins détournés : refusés
    for chemin in ("/collecte/docker", "/collecte/tls", "/collecte/nginx", "/collecte/inconnu",
                   "/collecte/api?x=1", "/collecte/api/../docker", "/collecte/", "/collecte/API"):
        assert proxy.composant_demande(chemin) is None, chemin
    assert proxy.upstream_url("/nginx_status") == "http://nginx:8080/nginx_status"
    # Plus aucun relais générique vers les API Patroni/etcd (écriture non authentifiée)
    for chemin in ("/patroni/pg-1/cluster", "/etcd/etcd-1/health", "/nginx_status?x", "/"):
        assert proxy.upstream_url(chemin) is None, chemin


def _serveur():
    server = ThreadingHTTPServer(("127.0.0.1", 0), proxy.Gestionnaire)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, thread


def test_collecte_executee_dans_la_passerelle_sans_boucle(monkeypatch):
    appels = []

    def executer(composant, via_passerelle=True):
        appels.append((composant, via_passerelle))
        return {"collecte_ok": 1, "instances_up": 2}

    monkeypatch.setattr(proxy.facein_check, "executer", executer)
    server, thread = _serveur()
    try:
        connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=3)
        connection.request("GET", "/collecte/api")
        response = connection.getresponse()
        assert response.status == 200
        assert json.loads(response.read()) == {"collecte_ok": 1, "instances_up": 2}
        assert appels == [("api", False)]

        connection.request("GET", "/collecte/docker")
        response = connection.getresponse()
        assert response.status == 404
        response.read()

        connection.request("POST", "/collecte/api")
        response = connection.getresponse()
        assert response.status == 405
        assert response.getheader("Allow") == "GET"
        response.read()
        assert appels == [("api", False)]
        connection.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=3)


def test_relais_nginx_status(monkeypatch):
    appels = []
    monkeypatch.setattr(
        proxy, "fetch_upstream",
        lambda url: (appels.append(url) or (200, b"Active connections: 1", "text/plain")),
    )
    server, thread = _serveur()
    try:
        connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=3)
        connection.request("GET", "/nginx_status")
        response = connection.getresponse()
        assert response.status == 200 and response.read() == b"Active connections: 1"
        assert appels == ["http://nginx:8080/nginx_status"]
        connection.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=3)


def test_fetch_upstream_does_not_follow_redirects():
    destination_called = threading.Event()

    class DestinationHandler(BaseHTTPRequestHandler):
        def do_GET(self):
            destination_called.set()
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"redirect followed")

        def log_message(self, *args):
            return

    destination = ThreadingHTTPServer(("127.0.0.1", 0), DestinationHandler)
    destination_thread = threading.Thread(target=destination.serve_forever, daemon=True)
    destination_thread.start()

    class RedirectHandler(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(302)
            self.send_header(
                "Location",
                f"http://127.0.0.1:{destination.server_port}/unexpected",
            )
            self.end_headers()

        def log_message(self, *args):
            return

    redirect = ThreadingHTTPServer(("127.0.0.1", 0), RedirectHandler)
    redirect_thread = threading.Thread(target=redirect.serve_forever, daemon=True)
    redirect_thread.start()
    try:
        code, _, _ = proxy.fetch_upstream(f"http://127.0.0.1:{redirect.server_port}/allowed")

        assert code == 302
        assert not destination_called.is_set()
    finally:
        redirect.shutdown()
        redirect.server_close()
        redirect_thread.join(timeout=3)
        destination.shutdown()
        destination.server_close()
        destination_thread.join(timeout=3)


def test_gateway_logs_upstream_network_error(monkeypatch, caplog):
    def fail(_url):
        raise OSError("connection refused")

    monkeypatch.setattr(proxy, "fetch_upstream", fail)
    server = ThreadingHTTPServer(("127.0.0.1", 0), proxy.Gestionnaire)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=3)
        connection.request("GET", "/nginx_status")
        response = connection.getresponse()

        assert response.status == 502
        assert response.read() == b"upstream unavailable"
        assert "connection refused" in caplog.text
        connection.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=3)
