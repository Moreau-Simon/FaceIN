"""
POST /api/inscription/preparer : défis de vie et passkey d'une inscription.

La réponse ne dit pas si l'identifiant est libre : la vérification d'unicité
reste faite par /register, une seule fois, au moment de créer le compte.
"""

import logging

from fastapi import APIRouter, Request

try:
    from models import InscriptionPreparerRequest, InscriptionPreparerResponse
    from services.inscription import preparer_inscription
    from services.rate_limiter import enforce_rate_limit
except ImportError:
    from api.models import InscriptionPreparerRequest, InscriptionPreparerResponse
    from api.services.inscription import preparer_inscription
    from api.services.rate_limiter import enforce_rate_limit

logger = logging.getLogger("facein.routes.inscription")

router = APIRouter()


@router.post(
    "/inscription/preparer",
    response_model=InscriptionPreparerResponse,
    summary="Défis de vie et options de passkey pour une inscription",
)
def preparer(payload: InscriptionPreparerRequest, request: Request = None) -> InscriptionPreparerResponse:
    if request is not None:
        enforce_rate_limit(request, endpoint_name="inscription", default_max_requests=10)
    contexte = preparer_inscription(payload.user_id)
    logger.info("Inscription préparée pour '%s' : défis %s", payload.user_id, ", ".join(contexte["defis"]))
    return InscriptionPreparerResponse(success=True, **contexte)
