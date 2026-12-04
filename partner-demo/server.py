"""Serveur de démonstration partenaire NovaPay.

Sert les fichiers statiques du dossier et expose un endpoint backend
`POST /api/partner/verify-token` qui relaie la vérification à l'API FaceIN.
Le jeton n'est jamais accepté côté navigateur seul : la décision de session
appartient au backend.
"""

from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from urllib.error import URLError
from urllib.request import Request, urlopen

FACEIN_API = os.getenv("FACEIN_API_URL", "http://localhost:8000/api").rstrip("/")
SERVICE_ID = os.getenv("FACEIN_SERVICE_ID", "novapay-demo")
HOST = os.getenv("HOST", "0.0.0.0")
PORT = int(os.getenv("PORT", "3001"))


class Handler(SimpleHTTPRequestHandler):
    def _send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self) -> None:  # noqa: N802
        if self.path.rstrip("/") != "/api/partner/verify-token":
            self._send_json(HTTPStatus.NOT_FOUND, {"valid": False, "reason": "Route inconnue."})
            return

        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0 or length > 16_384:
            self._send_json(HTTPStatus.BAD_REQUEST, {"valid": False, "reason": "Corps de requête invalide."})
            return

        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            self._send_json(HTTPStatus.BAD_REQUEST, {"valid": False, "reason": "JSON invalide."})
            return

        token = str(payload.get("token") or "")
        service_id = str(payload.get("service_id") or SERVICE_ID)
        if service_id != SERVICE_ID:
            self._send_json(HTTPStatus.FORBIDDEN, {"valid": False, "reason": "service_id inattendu pour ce partenaire."})
            return

        upstream = Request(
            f"{FACEIN_API}/verify-token",
            data=json.dumps({"token": token, "service_id": service_id}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urlopen(upstream, timeout=5) as response:
                body = json.loads(response.read().decode("utf-8"))
        except (URLError, OSError, ValueError) as exc:
            self._send_json(
                HTTPStatus.BAD_GATEWAY,
                {"valid": False, "reason": f"API FaceIN indisponible: {type(exc).__name__}"},
            )
            return

        status = HTTPStatus.OK if body.get("valid") else HTTPStatus.UNAUTHORIZED
        self._send_json(status, body)

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        print(f"[partner-demo] {self.address_string()} - {format % args}")


if __name__ == "__main__":
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"[partner-demo] NovaPay sur http://{HOST}:{PORT} (FaceIN: {FACEIN_API}, service: {SERVICE_ID})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
