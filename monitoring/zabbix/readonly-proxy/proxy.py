#!/usr/bin/env python3
"""Expose only read-only Patroni and etcd monitoring routes to the host agent."""

import http.client
import logging
import re
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MAX_RESPONSE_BYTES = 2 * 1024 * 1024
TIMEOUT_SECONDS = 3
LOGGER = logging.getLogger(__name__)

ROUTES = (
    (re.compile(r"^/patroni/(pg-[123])/(cluster|history)$"),
     "http://{member}:8008/{path}"),
    (re.compile(r"^/etcd/(etcd-[123])/(health|metrics)$"),
     "http://{member}:2379/{path}"),
)


def upstream_url(path: str):
    for pattern, template in ROUTES:
        match = pattern.fullmatch(path)
        if match:
            member, endpoint = match.groups()
            return template.format(member=member, path=endpoint)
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


class Gestionnaire(BaseHTTPRequestHandler):
    server_version = "facein-monitoring-ro"
    sys_version = ""

    def _respond(self, code: int, body: bytes, content_type: str = "text/plain"):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):  # noqa: N802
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
    ThreadingHTTPServer(("0.0.0.0", 8000), Gestionnaire).serve_forever()
