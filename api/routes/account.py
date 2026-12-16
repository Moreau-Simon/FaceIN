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

GET /api/compte (même en-tête) : identifiant et adresse e-mail du titulaire.

GET /api/compte/connexions (même en-tête) : connexions du titulaire du jeton,
à l'espace FaceIN et aux sites partenaires, acceptées ou refusées.
POST /api/compte/connexions/{id}/fin : révoque le jeton d'une connexion en
cours. Le site partenaire n'est pas déconnecté pour autant : il ne peut
simplement plus faire vérifier ce jeton.

GET /api/compte/sites (même en-tête) : sites partenaires liés au compte, avec
la date de la première connexion réussie et la dernière connexion. Le lien est
créé par /api/authenticate ; le retirer n'est pas encore proposé.
"""

import logging
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from fastapi import APIRouter, HTTPException, Request, status

try:
    from models import (
        AccountResponse,
        ConnexionInfo,
        ConnexionListResponse,
        DeleteAccountResponse,
        SiteAutoriseInfo,
        SiteAutoriseListResponse,
    )
    from routes.merkle import declencher_recalcul_merkle
    from services.grpc_bridge import propagate_revocation_to_nodes
    from services.jwt_manager import revoquer_token, revoquer_token_jti, verify_token
    from services.rate_limiter import enforce_rate_limit
    from services.store import delete_user, get_store, get_user_email, user_exists
except ImportError:
    from api.models import (
        AccountResponse,
        ConnexionInfo,
        ConnexionListResponse,
        DeleteAccountResponse,
        SiteAutoriseInfo,
        SiteAutoriseListResponse,
    )
    from api.routes.merkle import declencher_recalcul_merkle
    from api.services.grpc_bridge import propagate_revocation_to_nodes
    from api.services.jwt_manager import revoquer_token, revoquer_token_jti, verify_token
    from api.services.rate_limiter import enforce_rate_limit
    from api.services.store import delete_user, get_store, get_user_email, user_exists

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


# ---------------------------------------------------------------------------
# Connexions du compte
# ---------------------------------------------------------------------------

SITE_FACEIN = "facein"


def _session(request: Request) -> Dict[str, Any]:
    """Contenu du jeton de session FaceIN présenté (401 sinon)."""
    payload = verify_token(_extraire_jeton(request.headers.get("Authorization")))
    if not payload or not str(payload.get("sub") or "").strip():
        raise NON_AUTHENTIFIE
    return payload


def _statut(connexion: Dict[str, Any], maintenant: datetime) -> str:
    if connexion["result"] != "accepte":
        return "refused"
    if connexion["ended_at"] is not None:
        return "ended"
    expire_le = connexion["expires_at"]
    # Connexion antérieure à l'enregistrement des jetons : sans expiration connue.
    if expire_le is None or expire_le <= maintenant:
        return "expired"
    return "active"


def _sites() -> Dict[str, Dict[str, Any]]:
    """Partenaires déclarés, actifs ou non : nom et origines par identifiant."""
    return {p["identifiant"]: p for p in get_store().list_partenaires()}


def _connexion_info(
    connexion: Dict[str, Any], sites: Dict[str, Dict[str, Any]], jti_courant: str, maintenant: datetime
) -> ConnexionInfo:
    site = connexion["service"]
    partenaire = sites.get(site) if site else None
    if site == SITE_FACEIN:
        nom = "FaceIN"
    elif partenaire:
        nom = partenaire["nom"]
    else:
        nom = site or "Site inconnu"
    origines = (partenaire or {}).get("origines") or []
    return ConnexionInfo(
        id=connexion["id"],
        site=site,
        nom=nom,
        origine=origines[0] if origines else None,
        date=connexion["timestamp"],
        expire_le=connexion["expires_at"],
        fin_le=connexion["ended_at"],
        statut=_statut(connexion, maintenant),
        courante=bool(connexion["jti"]) and connexion["jti"] == jti_courant,
    )


@router.get(
    "/compte",
    response_model=AccountResponse,
    summary="Compte du titulaire du jeton (identifiant et adresse e-mail)",
)
def lire_compte(request: Request) -> AccountResponse:
    enforce_rate_limit(request, endpoint_name="compte_lecture", default_max_requests=60)
    user_id = str(_session(request)["sub"]).strip()
    if not user_exists(user_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Compte introuvable.")
    return AccountResponse(user_id=user_id, email=get_user_email(user_id))


@router.get(
    "/compte/sites",
    response_model=SiteAutoriseListResponse,
    summary="Sites partenaires liés au compte du jeton",
)
def lister_sites(request: Request) -> SiteAutoriseListResponse:
    enforce_rate_limit(request, endpoint_name="compte_sites", default_max_requests=60)
    user_id = str(_session(request)["sub"]).strip()
    store = get_store()
    sites = _sites()

    derniere: Dict[str, datetime] = {}
    for connexion in store.list_user_connections(user_id):
        site = connexion["service"]
        if connexion["result"] == "accepte" and site and site not in derniere:
            derniere[site] = connexion["timestamp"]  # liste du plus récent au plus ancien

    resultat = []
    for lien in store.list_service_authorizations(user_id):
        partenaire = sites.get(lien["service"]) or {}
        origines = partenaire.get("origines") or []
        resultat.append(
            SiteAutoriseInfo(
                site=lien["service"],
                nom=partenaire.get("nom") or lien["service"],
                origine=origines[0] if origines else None,
                autorise_le=lien["autorise_le"],
                statut=lien["statut"],
                derniere_connexion=derniere.get(lien["service"]),
            )
        )
    return SiteAutoriseListResponse(sites=resultat)


@router.get(
    "/compte/connexions",
    response_model=ConnexionListResponse,
    summary="Connexions du compte (espace FaceIN et sites partenaires)",
)
def lister_connexions(request: Request) -> ConnexionListResponse:
    enforce_rate_limit(request, endpoint_name="compte_connexions", default_max_requests=60)
    payload = _session(request)
    user_id = str(payload["sub"]).strip()

    maintenant = datetime.now(timezone.utc)
    sites = _sites()
    connexions = get_store().list_user_connections(user_id)
    return ConnexionListResponse(
        connexions=[
            _connexion_info(c, sites, str(payload.get("jti") or ""), maintenant) for c in connexions
        ]
    )


@router.post(
    "/compte/connexions/{connexion_id}/fin",
    summary="Mettre fin à une connexion (révocation de son jeton)",
)
def terminer_connexion(connexion_id: int, request: Request) -> dict:
    enforce_rate_limit(request, endpoint_name="compte_connexions_fin", default_max_requests=20)
    payload = _session(request)
    user_id = str(payload["sub"]).strip()

    connexion = get_store().get_user_connection(user_id, connexion_id)
    if connexion is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Connexion introuvable.")
    if _statut(connexion, datetime.now(timezone.utc)) != "active" or not connexion["jti"]:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Cette connexion n'est plus en cours.")

    revoquer_token_jti(connexion["jti"], connexion["expires_at"].timestamp())
    logger.info("[%s] Connexion %s terminée (jeton révoqué).", user_id, connexion_id)
    return {"success": True, "message": "Connexion terminée."}
