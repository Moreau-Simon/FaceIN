"""SDK minimal côté serveur partenaire pour vérifier un jeton FaceIN.

Ce module ne dépend que de la bibliothèque standard Python. Il appelle
``POST {FACEIN_API_URL}/verify-token`` ; l'API vérifie la signature JWT,
l'audience (``service_id``), l'expiration, la révocation et les droits de
l'utilisateur sur le service.

Usage ::

    from facein_verify import verify_token

    result = verify_token(token, service_id="mon-service")
    if result.valid:
        open_session(result.user_id)

En cas d'erreur réseau ou de réponse inattendue, le résultat est invalide
(fail-closed) : une panne de l'API ne doit jamais ouvrir une session.
"""

from dataclasses import dataclass
import json
import os
from typing import Optional
from urllib.error import URLError
from urllib.request import Request, urlopen

API_DEFAUT = "http://localhost:8000/api"


@dataclass(frozen=True)
class VerifyResult:
    valid: bool
    user_id: Optional[str] = None
    service_id: Optional[str] = None
    expires_at: Optional[int] = None
    reason: Optional[str] = None


def verify_token(
    token: str,
    service_id: str,
    api_base_url: Optional[str] = None,
    timeout: float = 5.0,
) -> VerifyResult:
    """Vérifie un jeton JWT reçu de la popup FaceIN auprès de l'API.

    Args:
        token: jeton transmis par ``postMessage`` (``FACEIN_AUTH_SUCCESS``).
        service_id: identifiant du site partenaire qui a ouvert la popup. Doit
            être déclaré et actif dans la table ``partenaires`` de l'API.
        api_base_url: racine de l'API (défaut : ``FACEIN_API_URL`` ou
            ``http://localhost:8000/api``).
        timeout: délai maximal en secondes.

    Returns:
        VerifyResult. ``valid`` vaut False sur toute erreur, sans exception.
        Ne jamais accepter une session sur une erreur réseau.
    """
    if not token or not service_id:
        return VerifyResult(valid=False, reason="Jeton ou service_id manquant.")

    base = (api_base_url or os.getenv("FACEIN_API_URL", API_DEFAUT)).rstrip("/")
    url = f"{base}/verify-token"
    request = Request(
        url,
        data=json.dumps({"token": token, "service_id": service_id}).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    try:
        with urlopen(request, timeout=timeout) as response:
            body = json.loads(response.read().decode("utf-8"))
    except (URLError, OSError, ValueError) as exc:
        return VerifyResult(
            valid=False,
            reason=f"Vérification FaceIN indisponible : {type(exc).__name__}",
        )

    if not isinstance(body, dict):
        return VerifyResult(valid=False, reason="Réponse FaceIN inattendue.")

    return VerifyResult(
        valid=bool(body.get("valid")),
        user_id=body.get("user_id"),
        service_id=body.get("service_id"),
        expires_at=body.get("expires_at"),
        reason=body.get("reason"),
    )


__all__ = ["VerifyResult", "verify_token"]
