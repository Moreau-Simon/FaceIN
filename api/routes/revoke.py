"""
Révocation de l'engagement biométrique par son titulaire.

POST /api/revoke, authentifié par le JWT obtenu à la connexion
(en-tête ``Authorization: Bearer <jeton>``) dont le sujet est ``user_id`` :
personne ne peut révoquer l'engagement d'un autre.

Ordre des opérations :
1. Révocation de l'engagement actif dans le store. /api/authenticate le
   refuse dès cet instant, même si les nœuds ne sont pas encore à jour.
2. Recalcul de la racine de Merkle de l'API (non bloquant).
3. Révocation du jeton utilisé pour la demande (non bloquant).
4. Propagation de la révocation aux nœuds gRPC (non bloquant). Sans quorum,
   un avertissement est journalisé.
"""

import logging
from typing import Optional

from fastapi import APIRouter, Header, HTTPException, Request, status

try:
    from models import RevokeRequest, RevokeResponse
    from routes.merkle import declencher_recalcul_merkle
    from services.grpc_bridge import propagate_revocation_to_nodes
    from services.jwt_manager import revoquer_token, verify_token
    from services.rate_limiter import enforce_rate_limit
    from services.store import get_store
except ImportError:
    from api.models import RevokeRequest, RevokeResponse
    from api.routes.merkle import declencher_recalcul_merkle
    from api.services.grpc_bridge import propagate_revocation_to_nodes
    from api.services.jwt_manager import revoquer_token, verify_token
    from api.services.rate_limiter import enforce_rate_limit
    from api.services.store import get_store

logger = logging.getLogger("facein.routes.revoke")

router = APIRouter()


def _exiger_session(authorization: Optional[str], user_id: str) -> str:
    """Exige un JWT FaceIN valide dont le sujet est user_id (401 sinon) ; retourne le jeton."""
    refus = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Authentification FaceIN requise pour révoquer un engagement.",
        headers={"WWW-Authenticate": "Bearer"},
    )
    if not authorization or not authorization.lower().startswith("bearer "):
        raise refus
    jeton = authorization[7:].strip()
    payload = verify_token(jeton) if jeton else None
    if not payload or payload.get("sub") != user_id:
        raise refus
    return jeton


@router.post(
    "/revoke",
    response_model=RevokeResponse,
    status_code=status.HTTP_200_OK,
    summary="Révocation de l'engagement biométrique (session FaceIN requise)",
    description=(
        "Révoque l'engagement actif de l'utilisateur authentifié, recalcule la "
        "racine de Merkle puis propage la révocation aux nœuds."
    ),
)
def revoke(
    payload: RevokeRequest,
    request: Request = None,
    authorization: Optional[str] = Header(None),
) -> RevokeResponse:
    user_id = payload.user_id
    if request is not None:
        enforce_rate_limit(request, endpoint_name="revoke", default_max_requests=5, identifier=user_id)
    jeton = _exiger_session(authorization, user_id)

    # 1. Révocation locale : l'authentification est refusée dès maintenant.
    try:
        revoque = get_store().revoke_engagement(user_id, payload.raison or None)
    except Exception as exc:
        logger.error("[%s] Révocation impossible en base : %s", user_id, type(exc).__name__)
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Stockage indisponible.")
    if not revoque:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Aucun engagement actif à révoquer.",
        )

    # 2. La racine de Merkle ne doit plus contenir l'engagement révoqué.
    declencher_recalcul_merkle("révocation")

    # 3. Le jeton de la demande ne doit plus ouvrir de session.
    try:
        revoquer_token(jeton)
    except Exception as exc:
        logger.warning("[%s] Erreur non bloquante lors de la révocation du jeton : %s", user_id, type(exc).__name__)

    # 4. Propagation aux nœuds de vérification.
    try:
        propagation = propagate_revocation_to_nodes(user_id, raison=payload.raison)
        if propagation.get("quorum"):
            logger.info("[%s] Révocation propagée aux nœuds (%s)", user_id, propagation.get("majority"))
        else:
            logger.warning(
                "[%s] Quorum de révocation non atteint sur les nœuds (%s) - "
                "l'API refuse déjà l'authentification",
                user_id,
                propagation.get("majority"),
            )
    except Exception as exc:
        logger.warning(
            "[%s] Erreur non bloquante lors de la propagation de la révocation : %s",
            user_id,
            type(exc).__name__,
        )

    logger.info("[%s] Engagement révoqué par son titulaire.", user_id)
    return RevokeResponse(success=True, message="Engagement révoqué.")
