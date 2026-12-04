"""
Vérification serveur des jetons FaceIN pour les sites partenaires.

Un site partenaire reçoit un jeton JWT via la popup FaceIN (postMessage),
puis appelle cet endpoint depuis son backend pour vérifier la signature,
l'audience (service_id), l'expiration, la révocation et l'autorisation.
"""

import logging
import os

from fastapi import APIRouter, Request

try:
    from models import VerifyTokenRequest, VerifyTokenResponse
    from services.jwt_manager import verify_service_access
    from services.rate_limiter import enforce_rate_limit
except ImportError:
    from api.models import VerifyTokenRequest, VerifyTokenResponse
    from api.services.jwt_manager import verify_service_access
    from api.services.rate_limiter import enforce_rate_limit

logger = logging.getLogger("facein.routes.verify")

router = APIRouter()


def _service_autorise(service_id: str) -> bool:
    autorises = {
        item.strip()
        for item in os.getenv("SERVICE_CIBLES_AUTORISEES", "facein-web,novapay-demo").split(",")
        if item.strip()
    }
    return service_id in autorises


@router.post(
    "/verify-token",
    response_model=VerifyTokenResponse,
    summary="Vérifier un jeton FaceIN côté serveur partenaire",
    description=(
        "Vérifie la signature JWT, l'audience (service_id), l'expiration, "
        "la révocation et l'autorisation de service. À appeler depuis le backend "
        "du site partenaire, jamais depuis le navigateur."
    ),
)
def verify_token_route(payload: VerifyTokenRequest, request: Request) -> VerifyTokenResponse:
    enforce_rate_limit(request, endpoint_name="verify_token", default_max_requests=60)

    service_id = payload.service_id.strip()
    if not _service_autorise(service_id):
        logger.warning("Vérification refusée : service_id '%s' non autorisé.", service_id)
        return VerifyTokenResponse(
            valid=False,
            reason="Service non autorisé.",
        )

    claims = verify_service_access(payload.token, required_service=service_id)
    if claims is None:
        return VerifyTokenResponse(
            valid=False,
            service_id=service_id,
            reason="Jeton invalide, expiré, révoqué ou non autorisé pour ce service.",
        )

    user_id = str(claims.get("sub") or "").strip() or None
    exp = claims.get("exp")
    expires_at = int(exp) if isinstance(exp, (int, float)) else None
    return VerifyTokenResponse(
        valid=True,
        user_id=user_id,
        service_id=service_id,
        expires_at=expires_at,
    )
