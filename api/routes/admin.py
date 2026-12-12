"""Routes de données et de maintenance réservées au backoffice."""

import hmac
import logging
import os
from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status

try:
    from models import (
        ContactMessage,
        ContactMessageListResponse,
        PartnerInfo,
        PartnerListResponse,
        PartnerUpsertRequest,
    )
    from routes.merkle import declencher_recalcul_merkle
    from services.grpc_bridge import etat_noeuds_backoffice, propagate_revocation_to_nodes
    from services.rate_limiter import enforce_rate_limit
    from services.partenaires import normaliser_origines
    from services.retention import purger_donnees_expirees
    from services.store import (
        delete_partenaire,
        get_store,
        list_partenaires,
        save_partenaire,
    )
except ImportError:
    from api.models import (
        ContactMessage,
        ContactMessageListResponse,
        PartnerInfo,
        PartnerListResponse,
        PartnerUpsertRequest,
    )
    from api.routes.merkle import declencher_recalcul_merkle
    from api.services.grpc_bridge import etat_noeuds_backoffice, propagate_revocation_to_nodes
    from api.services.rate_limiter import enforce_rate_limit
    from api.services.partenaires import normaliser_origines
    from api.services.retention import purger_donnees_expirees
    from api.services.store import (
        delete_partenaire,
        get_store,
        list_partenaires,
        save_partenaire,
    )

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
        restaure = store.restore_engagement(user_id)
    except Exception:
        logger.exception(
            "Impossible de restaurer l'engagement local de '%s' après échec de propagation.",
            user_id,
        )
        return
    if restaure:
        # L'engagement est de nouveau actif : la racine de Merkle doit le contenir.
        declencher_recalcul_merkle("révocation administrative annulée")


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


def _nom_site(service: Optional[str], noms_sites: dict) -> str:
    """Nom affiché du site d'une tentative : partenaire, « FaceIN », ou « - » si inconnu."""
    if not service:
        return "-"
    if service == "facein":
        return "FaceIN"
    return noms_sites.get(service, service)


@router.get("/overview", summary="Données agrégées du backoffice")
def overview(
    user_limit: int = Query(5000, ge=1, le=5000),
    audit_limit: int = Query(1000, ge=1, le=5000),
) -> dict:
    store = get_store()
    events = store.list_authentication_events(limit=audit_limit)
    noms_sites = {p["identifiant"]: p["nom"] for p in store.list_partenaires()}
    audits = [
        {
            "timestamp": event["timestamp"],
            "user_id": event["user_id"] or "Compte supprimé",
            "site": _nom_site(event.get("service"), noms_sites),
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

    # La racine de Merkle ne doit plus contenir l'engagement révoqué (non bloquant).
    declencher_recalcul_merkle("révocation administrative")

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


@router.delete(
    "/users/{user_id}",
    summary="Supprimer un compte utilisateur",
    description=(
        "Supprime le compte et toutes ses données, comme « Supprimer mon compte » "
        "dans l'espace client. Un engagement encore actif est d'abord révoqué sur "
        "les nœuds (quorum obligatoire, sinon rien n'est supprimé). Le pseudo et "
        "l'adresse e-mail sont libérés ; le journal garde la trace, anonymisée."
    ),
)
def delete_user_account(user_id: str) -> dict:
    store = get_store()
    if not store.user_exists(user_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Compte introuvable.")

    # 1. Un engagement actif est révoqué sur les nœuds avant tout effacement.
    #    Un compte déjà révoqué l'a déjà été : pas d'appel réseau.
    majorite = None
    if store.get_engagement(user_id) is not None:
        try:
            propagation = propagate_revocation_to_nodes(
                user_id, raison="Suppression du compte depuis le backoffice"
            )
        except Exception as exc:
            logger.error("[%s] Révocation impossible sur les nœuds : %s", user_id, type(exc).__name__)
            propagation = {"quorum": False, "majority": "0/3"}
        majorite = propagation.get("majority")
        if not propagation.get("quorum"):
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    "Le quorum de révocation n'est pas atteint "
                    f"({majorite or '0/3'}) : aucune donnée n'a été supprimée."
                ),
            )

    # 2. Suppression de l'utilisateur et de ses données (liens avec les sites
    #    partenaires compris). Ses jetons sont refusés : le compte n'existe plus.
    try:
        supprime = store.delete_user(user_id)
    except Exception as exc:
        logger.error("[%s] Échec de la suppression en base : %s", user_id, type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Erreur interne lors de la suppression du compte.",
        ) from exc
    if not supprime:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Compte introuvable.")

    # 3. La racine de Merkle ne doit plus contenir l'engagement supprimé.
    declencher_recalcul_merkle("suppression de compte (backoffice)")

    logger.info("[%s] Compte supprimé depuis le backoffice.", user_id)
    return {"success": True, "user_id": user_id, "majority": majorite}


@router.post("/nonces/purge", summary="Nettoyer les métadonnées de nonces expirées")
def purge_expired_nonce_metadata() -> dict:
    purged = get_store().purge_expired_nonces()
    return {"success": True, "purged": purged}


@router.post("/retention/purge", summary="Appliquer immédiatement les durées de conservation")
def purge_retention() -> dict:
    """Même purge que la tâche périodique de l'API (services/retention.py)."""
    return {"success": True, "purged": purger_donnees_expirees(get_store())}


# ---------------------------------------------------------------------------
# Registre des sites partenaires (table partenaires, clé « identifiant »)
# ---------------------------------------------------------------------------
def _trouver_partenaire(identifiant: str) -> Optional[dict]:
    return next((p for p in list_partenaires() if p["identifiant"] == identifiant), None)


@router.get(
    "/partners",
    response_model=PartnerListResponse,
    summary="Lister les sites partenaires (actifs ou non)",
)
def lister_partenaires() -> PartnerListResponse:
    return PartnerListResponse(partenaires=[PartnerInfo(**p) for p in list_partenaires()])


@router.post(
    "/partners",
    response_model=PartnerInfo,
    summary="Créer ou mettre à jour un partenaire",
    description=(
        "Déclare un site partenaire : son identifiant devient l'audience des jetons "
        "et le paramètre ?service= de la pop-up ; ses origines sont les seules à "
        "recevoir le jeton par postMessage. Pris en compte sans redéploiement."
    ),
)
def enregistrer_partenaire(payload: PartnerUpsertRequest) -> PartnerInfo:
    try:
        origines = normaliser_origines(payload.origines)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    save_partenaire(payload.identifiant, payload.nom, origines, payload.actif)
    return PartnerInfo(**_trouver_partenaire(payload.identifiant))


@router.delete(
    "/partners/{identifiant}",
    summary="Désactiver ou supprimer un partenaire",
    description=(
        "Par défaut, le partenaire est désactivé (actif=false) : il ne peut plus "
        "ouvrir la pop-up ni recevoir de jeton. `hard=true` supprime l'entrée."
    ),
)
def supprimer_partenaire(identifiant: str, hard: bool = Query(False)) -> dict:
    partenaire = _trouver_partenaire(identifiant.strip())
    if not partenaire:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Partenaire introuvable.",
        )
    if hard:
        delete_partenaire(partenaire["identifiant"])
        return {"identifiant": partenaire["identifiant"], "supprime": True, "actif": False}

    save_partenaire(
        partenaire["identifiant"], partenaire["nom"], partenaire["origines"], actif=False
    )
    return {"identifiant": partenaire["identifiant"], "supprime": False, "actif": False}


# ---------------------------------------------------------------------------
# Messages du formulaire de contact (table messages_contact)
# ---------------------------------------------------------------------------
@router.get(
    "/contact",
    response_model=ContactMessageListResponse,
    summary="Lister les messages du formulaire de contact",
)
def lister_messages_contact(limit: int = Query(200, ge=1, le=1000)) -> ContactMessageListResponse:
    messages = get_store().list_contact_messages(limit)
    return ContactMessageListResponse(
        messages=[ContactMessage(**m) for m in messages],
        non_lus=sum(1 for m in messages if not m["lu"]),
    )


@router.post("/contact/{message_id}/lu", summary="Marquer un message comme lu ou non lu")
def marquer_message_contact(message_id: int, lu: bool = Query(True)) -> dict:
    if not get_store().mark_contact_message_read(message_id, lu):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message introuvable.")
    return {"id": message_id, "lu": lu}


@router.delete("/contact/{message_id}", summary="Supprimer un message de contact")
def supprimer_message_contact(message_id: int) -> dict:
    if not get_store().delete_contact_message(message_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message introuvable.")
    return {"id": message_id, "supprime": True}
