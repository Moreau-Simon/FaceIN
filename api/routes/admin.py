"""Routes de données et de maintenance réservées au backoffice."""

import hmac
import logging
import os
from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status

try:
    from services.grpc_bridge import etat_noeuds_backoffice, propagate_revocation_to_nodes
    from services.rate_limiter import enforce_rate_limit
    from services.store import get_store
except ImportError:
    from api.services.grpc_bridge import etat_noeuds_backoffice, propagate_revocation_to_nodes
    from api.services.rate_limiter import enforce_rate_limit
    from api.services.store import get_store

logger = logging.getLogger("facein.routes.admin")


def exiger_jeton_admin(authorization: Optional[str] = Header(None)) -> None:
    configured_token = os.getenv("BACKOFFICE_ADMIN_TOKEN", "").strip()
    if not configured_token:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="L'accès administrateur n'est pas configuré sur l'API.",
        )

    scheme, _, supplied_token = (authorization or "").partition(" ")
    if (
        scheme.lower() != "bearer"
        or not supplied_token
        or not hmac.compare_digest(
            supplied_token.encode("utf-8"),
            configured_token.encode("utf-8"),
        )
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Jeton administrateur absent ou invalide.",
            headers={"WWW-Authenticate": "Bearer"},
        )


def _limiter_admin(request: Request) -> None:
    """Limite les tentatives sur le backoffice, avant même la vérification du jeton."""
    enforce_rate_limit(
        request,
        endpoint_name="admin",
        default_max_requests=120,
    )


router = APIRouter(dependencies=[Depends(_limiter_admin), Depends(exiger_jeton_admin)])


def _restaurer_engagement(store, user_id: str) -> None:
    """Compense une révocation locale lorsque le réseau ne la confirme pas."""
    try:
        store.restore_engagement(user_id)
    except Exception:
        logger.exception(
            "Impossible de restaurer l'engagement local de '%s' après échec de propagation.",
            user_id,
        )


def _motif_categorie(reason: str) -> str:
    normalized = reason.casefold()
    if "révoqu" in normalized or "revok" in normalized:
        return "revoked"
    if "nonce" in normalized:
        if "expir" in normalized or "expired" in normalized:
            return "nonce_expired"
        return "nonce_invalid"
    if "preuve" in normalized or "zkp" in normalized or "signal" in normalized:
        return "invalid_proof"
    return "other"


@router.get("/overview", summary="Données agrégées du backoffice")
def overview(
    user_limit: int = Query(5000, ge=1, le=5000),
    audit_limit: int = Query(1000, ge=1, le=5000),
) -> dict:
    store = get_store()
    events = store.list_authentication_events(limit=audit_limit)
    audits = [
        {
            "timestamp": event["timestamp"],
            "user_id": event["user_id"] or "Compte supprimé",
            "node": event["node"],
            "result": event["result"],
            "reason": _motif_categorie(event["reason"]),
            "detail": event["reason"] or (
                "Authentification acceptée" if event["result"] == "accepte"
                else "Authentification refusée"
            ),
        }
        for event in events
    ]

    return {
        "users": store.list_admin_users(limit=user_limit),
        "audits": audits,
        "weeklyStats": store.get_admin_weekly_stats(),
        "nodes": etat_noeuds_backoffice(store.get_admin_node_vote_counts()),
        "nonces": store.get_admin_nonce_counts(),
    }


@router.post(
    "/engagements/{user_id}/revoke",
    summary="Révoquer un engagement utilisateur",
)
def revoke_engagement(user_id: str) -> dict:
    store = get_store()
    if not store.user_exists(user_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Compte introuvable.")
    if store.get_engagement(user_id) is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Aucun engagement actif à révoquer.",
        )

    # La base locale est révoquée en premier : l'API refuse immédiatement toute
    # authentification, même si la propagation réseau échoue. Si le réseau ne
    # confirme pas le quorum, la révocation locale est compensée pour éviter une
    # divergence durable entre le store et les nœuds.
    if not store.revoke_engagement(
        user_id,
        reason="Révocation administrative depuis le backoffice",
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="L'engagement a changé pendant la révocation; actualisez les données.",
        )

    try:
        propagation = propagate_revocation_to_nodes(
            user_id,
            raison="Révocation administrative depuis le backoffice",
        )
    except Exception as exc:
        _restaurer_engagement(store, user_id)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="La révocation n'a pas pu être propagée au réseau de vérification.",
        ) from exc

    if not propagation.get("quorum"):
        _restaurer_engagement(store, user_id)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Le quorum de révocation n'est pas atteint "
                f"({propagation.get('majority', '0/3')})."
            ),
        )

    return {
        "success": True,
        "user_id": user_id,
        "majority": propagation.get("majority"),
    }


@router.post("/nonces/purge", summary="Nettoyer les métadonnées de nonces expirées")
def purge_expired_nonce_metadata() -> dict:
    purged = get_store().purge_expired_nonces()
    return {"success": True, "purged": purged}
