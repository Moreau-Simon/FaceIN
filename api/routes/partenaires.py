"""
Routes des sites partenaires qui intègrent la pop-up FaceIN.

- GET  /api/partenaires/{identifiant} : informations publiques d'un site déclaré
  (nom affiché et origines autorisées). La pop-up s'en sert pour n'envoyer le
  jeton qu'à ces origines.
- POST /api/jetons/verifier : vérification, par le site partenaire, du jeton
  reçu de la pop-up. Le jeton est signé par FaceIN (HS256) : le site ne peut
  pas le vérifier seul. Il n'est déclaré valide que s'il est authentique, non
  expiré, non révoqué ET émis pour ce site (audience = identifiant).
"""

import logging

from fastapi import APIRouter, HTTPException, Request, status

try:
    from models import (
        PartenaireResponse,
        TokenVerifyRequest,
        TokenVerifyResponse,
        validate_partenaire_id,
    )
    from services.jwt_manager import verify_token
    from services.rate_limiter import enforce_rate_limit
    from services.store import get_partenaire
except ImportError:
    from api.models import (
        PartenaireResponse,
        TokenVerifyRequest,
        TokenVerifyResponse,
        validate_partenaire_id,
    )
    from api.services.jwt_manager import verify_token
    from api.services.rate_limiter import enforce_rate_limit
    from api.services.store import get_partenaire

logger = logging.getLogger("facein.routes.partenaires")

router = APIRouter()

PARTENAIRE_INCONNU = HTTPException(
    status_code=status.HTTP_404_NOT_FOUND,
    detail="Site partenaire inconnu ou désactivé.",
)


@router.get(
    "/partenaires/{identifiant}",
    response_model=PartenaireResponse,
    summary="Informations publiques d'un site partenaire",
    description="Nom affiché et origines autorisées à recevoir le jeton de la pop-up.",
)
def lire_partenaire(identifiant: str, request: Request = None) -> PartenaireResponse:
    if request is not None:
        enforce_rate_limit(request, endpoint_name="partenaire", default_max_requests=60)
    try:
        identifiant = validate_partenaire_id(identifiant)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc))

    partenaire = get_partenaire(identifiant)
    if partenaire is None:
        raise PARTENAIRE_INCONNU
    return PartenaireResponse(**partenaire)


@router.post(
    "/jetons/verifier",
    response_model=TokenVerifyResponse,
    summary="Vérification d'un jeton par un site partenaire",
    description=(
        "Indique si le jeton reçu de la pop-up FaceIN est authentique, non expiré, "
        "non révoqué et émis pour ce site partenaire."
    ),
)
def verifier_jeton(payload: TokenVerifyRequest, request: Request = None) -> TokenVerifyResponse:
    if request is not None:
        enforce_rate_limit(request, endpoint_name="jeton_verifier", default_max_requests=60)

    if get_partenaire(payload.service) is None:
        raise PARTENAIRE_INCONNU

    # L'audience exigée est l'identifiant du site : un jeton émis pour un autre
    # site, ou pour l'espace FaceIN, est refusé.
    contenu = verify_token(payload.token, audience=payload.service)
    if not contenu or not contenu.get("sub"):
        logger.info("Jeton refusé pour le site partenaire '%s'.", payload.service)
        return TokenVerifyResponse(valide=False)

    return TokenVerifyResponse(
        valide=True,
        user_id=str(contenu["sub"]),
        expire_le=int(contenu["exp"]),
    )
