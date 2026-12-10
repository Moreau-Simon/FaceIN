"""
Droit à l'effacement (RGPD, article 17) : suppression du compte FaceIN.

DELETE /api/compte, authentifié par le JWT obtenu à la connexion
(en-tête ``Authorization: Bearer <jeton>``). L'utilisateur supprimé est
toujours celui du jeton (claim ``sub``) : personne ne peut effacer le compte
d'un autre.

Ordre des opérations :
1. Révocation de l'engagement sur les nœuds, avec quorum obligatoire. Sans
   quorum, rien n'est supprimé (503) : le client réessaie plus tard. Le nœud
   resté hors ligne reçoit la révocation par la synchronisation Merkle.
2. Suppression de l'utilisateur et de toutes ses données dans le store.
3. Recalcul de la racine de Merkle des engagements actifs (non bloquant).
4. Révocation du jeton utilisé pour la demande.

Le vecteur facial de référence n'a jamais quitté l'appareil : c'est le client
qui l'efface de son IndexedDB après la réponse.

POST /api/session/fin (même en-tête) : déconnexion. Le jeton présenté est
révoqué côté serveur, il ne peut plus ouvrir de session ni être vérifié par un
partenaire, même avant son expiration.
"""

import logging
from typing import Optional

from fastapi import APIRouter, HTTPException, Request, status

try:
    from models import DeleteAccountResponse
    from routes.merkle import declencher_recalcul_merkle
    from services.grpc_bridge import propagate_revocation_to_nodes
    from services.jwt_manager import revoquer_token, verify_token
    from services.rate_limiter import enforce_rate_limit
    from services.store import delete_user, user_exists
except ImportError:
    from api.models import DeleteAccountResponse
    from api.routes.merkle import declencher_recalcul_merkle
    from api.services.grpc_bridge import propagate_revocation_to_nodes
    from api.services.jwt_manager import revoquer_token, verify_token
    from api.services.rate_limiter import enforce_rate_limit
    from api.services.store import delete_user, user_exists

logger = logging.getLogger("facein.routes.account")

router = APIRouter()

NON_AUTHENTIFIE = HTTPException(
    status_code=status.HTTP_401_UNAUTHORIZED,
    detail="Jeton de session absent, invalide ou expiré.",
    headers={"WWW-Authenticate": "Bearer"},
)


def _extraire_jeton(authorization: Optional[str]) -> str:
    if not authorization:
        raise NON_AUTHENTIFIE
    schema, _, jeton = authorization.partition(" ")
    if schema.lower() != "bearer" or not jeton.strip():
        raise NON_AUTHENTIFIE
    return jeton.strip()


@router.delete(
    "/compte",
    response_model=DeleteAccountResponse,
    status_code=status.HTTP_200_OK,
    summary="Suppression du compte (droit à l'effacement)",
    description=(
        "Révoque l'engagement sur les nœuds puis supprime toutes les données de "
        "l'utilisateur authentifié par le jeton."
    ),
)
def supprimer_compte(request: Request) -> DeleteAccountResponse:
    enforce_rate_limit(request, endpoint_name="compte", default_max_requests=5)

    jeton = _extraire_jeton(request.headers.get("Authorization"))
    payload = verify_token(jeton)
    user_id = str((payload or {}).get("sub") or "").strip()
    if not user_id:
        raise NON_AUTHENTIFIE

    if not user_exists(user_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Compte introuvable.")

    # 1. Révocation distribuée : sans quorum, on ne supprime rien.
    try:
        revocation = propagate_revocation_to_nodes(user_id, raison="suppression du compte")
    except Exception as exc:
        logger.error("[%s] Révocation impossible sur les nœuds : %s", user_id, type(exc).__name__)
        revocation = {"quorum": False, "majority": "0/3"}

    if not revocation.get("quorum"):
        logger.warning(
            "[%s] Suppression du compte reportée : quorum de révocation non atteint (%s).",
            user_id,
            revocation.get("majority"),
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Le réseau de vérification est indisponible : aucune donnée n'a été "
                "supprimée. Veuillez réessayer dans quelques instants."
            ),
        )

    # 2. Suppression de toutes les données de l'utilisateur.
    try:
        delete_user(user_id)
    except Exception as exc:
        logger.error("[%s] Échec de la suppression en base : %s", user_id, type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Erreur interne lors de la suppression du compte.",
        )

    # 3. La racine de Merkle ne doit plus contenir l'engagement supprimé.
    declencher_recalcul_merkle("suppression de compte")

    # 4. Le jeton de la demande ne doit plus ouvrir de session.
    revoquer_token(jeton)

    logger.info("[%s] Compte supprimé (révocation %s).", user_id, revocation.get("majority"))
    return DeleteAccountResponse(
        success=True,
        message="Compte et données associées supprimés.",
    )


@router.post(
    "/session/fin",
    status_code=status.HTTP_200_OK,
    summary="Fin de session (révocation du jeton)",
    description="Révoque le jeton présenté : il est refusé par l'API et les partenaires jusqu'à son expiration.",
)
def terminer_session(request: Request) -> dict:
    enforce_rate_limit(request, endpoint_name="session_fin", default_max_requests=20)

    jeton = _extraire_jeton(request.headers.get("Authorization"))
    payload = verify_token(jeton)
    if not payload or not str(payload.get("sub") or "").strip():
        raise NON_AUTHENTIFIE

    revoquer_token(jeton)
    logger.info("[%s] Session terminée (jeton révoqué).", payload.get("sub"))
    return {"success": True, "message": "Session terminée."}
