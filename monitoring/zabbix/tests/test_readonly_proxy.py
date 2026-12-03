"""Tests for the local Patroni/etcd read-only gateway."""

import http.client
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                                "readonly-proxy"))
import proxy  # noqa: E402


def test_routes_allow_only_required_monitoring_paths():
    assert proxy.upstream_url("/patroni/pg-1/cluster") == "http://pg-1:8008/cluster"
    assert proxy.upstream_url("/patroni/pg-3/history") == "http://pg-3:8008/history"
    assert proxy.upstream_url("/etcd/etcd-2/health") == "http://etcd-2:2379/health"
    assert proxy.upstream_url("/etcd/etcd-3/metrics") == "http://etcd-3:2379/metrics"
    assert proxy.upstream_url("/patroni/pg-1/config") is None
    assert proxy.upstream_url("/patroni/pg-1/cluster?x=1") is None
    assert proxy.upstream_url("/etcd/etcd-1/v3/kv/put") is None
    assert proxy.upstream_url("http://example.invalid/patroni/pg-1/cluster") is None


def test_http_gateway_forwards_get_and_rejects_other_methods(monkeypatch):
    appels = []
    monkeypatch.setattr(
        proxy, "fetch_upstream",
        lambda url: (appels.append(url) or (200, b'{"members":[]}', "application/json")),
    )
    server = ThreadingHTTPServer(("127.0.0.1", 0), proxy.Gestionnaire)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=3)
        connection.request("GET", "/patroni/pg-1/cluster")
        response = connection.getresponse()
        assert response.status == 200
        assert response.read() == b'{"members":[]}'
        assert appels == ["http://pg-1:8008/cluster"]

        connection.request("POST", "/patroni/pg-1/switchover")
        response = connection.getresponse()
        assert response.status == 405
        assert response.getheader("Allow") == "GET"
        assert response.read() == b""

        connection.request("GET", "/patroni/pg-1/config")
        response = connection.getresponse()
        assert response.status == 404
        assert appels == ["http://pg-1:8008/cluster"]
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
        connection.request("GET", "/patroni/pg-1/cluster")
        response = connection.getresponse()

        assert response.status == 502
        assert response.read() == b"upstream unavailable"
        assert "connection refused" in caplog.text
        connection.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=3)
