"""
Routes des sites partenaires qui intègrent la pop-up FaceIN.

- GET  /api/partenaires/{identifiant} : informations publiques d'un site déclaré
  (nom affiché et origines autorisées). La pop-up s'en sert pour n'envoyer le
  jeton qu'à ces origines.
- POST /api/jetons/verifier : vérification, par le site partenaire, du jeton
  reçu de la pop-up. Le jeton est signé par FaceIN (HS256) : le site ne peut
  pas le vérifier seul. Il n'est déclaré valide que s'il est authentique, non
  expiré, non révoqué, émis pour ce site (audience = identifiant) ET si
  l'utilisateur n'a pas retiré son autorisation pour ce site.
- POST /api/verify-token : même vérification, au format attendu par les
  intégrations existantes ({token, service_id} → {valid, user_id, email, ...}).
  À appeler depuis le backend du partenaire (voir facein_verify.py).
"""

import logging
from typing import Any, Dict, Optional

from fastapi import APIRouter, HTTPException, Request, status

try:
    from models import (
        PartenaireResponse,
        TokenVerifyRequest,
        TokenVerifyResponse,
        VerifyTokenRequest,
        VerifyTokenResponse,
        validate_partenaire_id,
    )
    from services.jwt_manager import verify_service_access
    from services.rate_limiter import enforce_rate_limit
    from services.store import get_partenaire, get_user_email
except ImportError:
    from api.models import (
        PartenaireResponse,
        TokenVerifyRequest,
        TokenVerifyResponse,
        VerifyTokenRequest,
        VerifyTokenResponse,
        validate_partenaire_id,
    )
    from api.services.jwt_manager import verify_service_access
    from api.services.rate_limiter import enforce_rate_limit
    from api.services.store import get_partenaire, get_user_email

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


def _verifier_pour_partenaire(token: str, service: str) -> Optional[Dict[str, Any]]:
    """
    Contenu du jeton s'il est valide pour ce site partenaire, sinon None.

    Le site doit être déclaré et actif. Le jeton doit être authentique, non
    expiré, non révoqué, émis pour ce site (audience) et l'utilisateur ne doit
    pas avoir retiré son autorisation pour ce site.
    """
    if get_partenaire(service) is None:
        raise PARTENAIRE_INCONNU
    contenu = verify_service_access(token, required_service=service)
    if not contenu or not contenu.get("sub"):
        logger.info("Jeton refusé pour le site partenaire '%s'.", service)
        return None
    return contenu


def _email(user_id: str) -> Optional[str]:
    # Une erreur de lecture de l'e-mail ne doit jamais invalider un jeton valide.
    try:
        return get_user_email(user_id)
    except Exception as exc:
        logger.warning("E-mail indisponible pour '%s' : %s", user_id, type(exc).__name__)
        return None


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

    contenu = _verifier_pour_partenaire(payload.token, payload.service)
    if contenu is None:
        return TokenVerifyResponse(valide=False)

    user_id = str(contenu["sub"])
    return TokenVerifyResponse(
        valide=True,
        user_id=user_id,
        expire_le=int(contenu["exp"]),
        email=_email(user_id),
    )


@router.post(
    "/verify-token",
    response_model=VerifyTokenResponse,
    summary="Vérification d'un jeton par le backend d'un site partenaire",
    description=(
        "Même contrôle que POST /api/jetons/verifier, au format "
        "{token, service_id} → {valid, user_id, email, service_id, expires_at}. "
        "À appeler depuis le serveur du partenaire, jamais depuis le navigateur."
    ),
)
def verify_token_route(payload: VerifyTokenRequest, request: Request = None) -> VerifyTokenResponse:
    if request is not None:
        enforce_rate_limit(request, endpoint_name="jeton_verifier", default_max_requests=60)

    service_id = payload.service_id
    try:
        contenu = _verifier_pour_partenaire(payload.token, service_id)
    except HTTPException:
        return VerifyTokenResponse(
            valid=False, service_id=service_id, reason="Site partenaire inconnu ou désactivé."
        )
    if contenu is None:
        return VerifyTokenResponse(
            valid=False,
            service_id=service_id,
            reason="Jeton invalide, expiré, révoqué ou non autorisé pour ce service.",
        )

    user_id = str(contenu["sub"])
    return VerifyTokenResponse(
        valid=True,
        user_id=user_id,
        email=_email(user_id),
        service_id=service_id,
        expires_at=int(contenu["exp"]),
    )
