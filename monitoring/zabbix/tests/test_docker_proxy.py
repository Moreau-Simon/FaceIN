"""Tests du proxy Docker en lecture seule (docker-proxy/proxy.py)."""

import importlib.util
import json
import os
import socket
import threading
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from socketserver import ThreadingMixIn

import pytest

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
spec = importlib.util.spec_from_file_location("proxy", os.path.join(RACINE, "docker-proxy", "proxy.py"))
proxy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(proxy)

INSPECTION = {
    "Id": "abc", "Name": "/facein-api", "RestartCount": 1,
    "State": {"Status": "running", "Running": True, "OOMKilled": False, "ExitCode": 0,
              "StartedAt": "2026-12-01T10:00:00Z",
              "Health": {"Status": "healthy", "Log": [{"Output": "sortie de la commande"}]}},
    "Config": {"Env": ["POSTGRES_PASSWORD=secret-pg", "JWT_SECRET_KEY=secret-jwt"],
               "Labels": {"com.docker.compose.service": "api"}, "Cmd": ["uvicorn"]},
    "Mounts": [{"Source": "/certs/api-gateway.key"}],
    "NetworkSettings": {"Networks": {"reseau-api": {}}},
}


@pytest.mark.parametrize("chemin, attendu", [
    ("/containers/json", "liste"),
    ("/containers/json?all=1&filters=%7B%22label%22%3A%5B%22a%3Db%22%5D%7D", "liste"),
    ("/containers/abc123/json", "inspection"),
    ("/containers/facein-api/stats?stream=false&one-shot=true", "stats"),
    ("/containers/abc/stats?stream=false", "stats"),
    ("/containers/abc/stats", None),                   # flux continu interdit
    ("/containers/abc/logs?stdout=1", None),            # journaux interdits
    ("/containers/abc/exec", None),
    ("/containers/create", None),
    ("/images/json", None),
    ("/info", None),
    ("/containers/../info/json", None),
    ("/v1.43/containers/json", None),
])
def test_routes_autorisees(chemin, attendu):
    assert proxy.route_autorisee(chemin) == attendu


def test_inspection_filtree_sans_secret():
    filtre = proxy.filtrer_inspection(INSPECTION)
    texte = json.dumps(filtre)
    for interdit in ("secret-pg", "secret-jwt", "Env", "Mounts", "api-gateway.key", "Cmd",
                     "NetworkSettings", "sortie de la commande"):
        assert interdit not in texte
    assert filtre["State"]["Health"] == {"Status": "healthy"}
    assert filtre["Config"]["Labels"] == {"com.docker.compose.service": "api"}
    assert filtre["RestartCount"] == 1


@pytest.fixture
def proxy_en_route(monkeypatch, tmp_path):
    if not hasattr(socket, "AF_UNIX"):
        pytest.skip("sockets Unix indisponibles")
    from socketserver import UnixStreamServer

    class DockerFactice(ThreadingMixIn, UnixStreamServer):
        daemon_threads = True

    chemin_socket = str(tmp_path / "docker.sock")

    class Docker(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            corps = json.dumps(INSPECTION if self.path.endswith("/json") and "containers/json" not in self.path
                               else [{"Id": "abc"}]).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(corps)))
            self.end_headers()
            self.wfile.write(corps)

        def address_string(self):
            return "unix"

        def log_message(self, *a):
            return

    docker = DockerFactice(chemin_socket, Docker)
    threading.Thread(target=docker.serve_forever, daemon=True).start()
    monkeypatch.setattr(proxy, "SOCKET", chemin_socket)
    serveur = ThreadingHTTPServer(("127.0.0.1", 0), proxy.Gestionnaire)
    threading.Thread(target=serveur.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{serveur.server_address[1]}"
    serveur.shutdown()
    docker.shutdown()
    serveur.server_close()
    docker.server_close()


def test_proxy_bout_en_bout(proxy_en_route):
    with urllib.request.urlopen(proxy_en_route + "/containers/abc/json", timeout=5) as r:
        texte = r.read().decode()
    assert "secret-pg" not in texte and json.loads(texte)["Id"] == "abc"
    with urllib.request.urlopen(proxy_en_route + "/containers/json?all=1", timeout=5) as r:
        assert json.loads(r.read()) == [{"Id": "abc"}]
    with pytest.raises(urllib.error.HTTPError) as e:
        urllib.request.urlopen(proxy_en_route + "/containers/abc/logs", timeout=5)
    assert e.value.code == 403
    for methode in ("POST", "DELETE", "PUT"):
        requete = urllib.request.Request(proxy_en_route + "/containers/abc/json", method=methode, data=b"{}")
        with pytest.raises(urllib.error.HTTPError) as e:
            urllib.request.urlopen(requete, timeout=5)
        assert e.value.code == 405
