#!/usr/bin/env python3
"""Serveur statique de la pop-up FaceIN.

`python -m http.server` ne définit pas de `Cache-Control`. Safari peut alors
réutiliser longtemps une ancienne version de `face-capture.js` ou de
`facein-core.js` après une mise à jour, même si la page est rechargée.

Ce serveur ajoute `Cache-Control: no-cache, must-revalidate` : le navigateur
revalide chaque fichier auprès du serveur, qui répond 304 si le fichier n'a pas
changé (grâce à `Last-Modified`). Aucune dépendance supplémentaire.

Usage :
    python serve.py [port]       # port 3000 par défaut
"""

import os
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class FaceInRequestHandler(SimpleHTTPRequestHandler):
    """Ajoute les en-têtes anti-cache et les en-têtes de sécurité de base."""

    # Types absents de la table de Python : servis sinon en
    # application/octet-stream.
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".mjs": "text/javascript",
        ".wasm": "application/wasm",
        ".woff2": "font/woff2",
    }

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-cache, must-revalidate")
        self.send_header("Pragma", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()


def main() -> None:
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 3000
    directory = os.path.dirname(os.path.abspath(__file__))
    handler = partial(FaceInRequestHandler, directory=directory)
    server = ThreadingHTTPServer(("0.0.0.0", port), handler)
    print(f"FaceIN client_api : http://localhost:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
