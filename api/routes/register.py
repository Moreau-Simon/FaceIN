"""
Route d'enregistrement de l'engagement biométrique initial.

Ordre des contrôles :
1. défis de vie de l'inscription, tirés par POST /inscription/preparer et liés
   à l'identifiant par HMAC (FACEIN_VIVACITE_INSCRIPTION, actif par défaut) ;
2. attestation de la passkey créée pendant l'inscription
   (FACEIN_PASSKEY_OBLIGATOIRE, actif par défaut) ;
3. création atomique du compte, de l'engagement, du consentement et de la passkey ;
4. propagation de l'engagement aux nœuds avec quorum OBLIGATOIRE : sans
   quorum, le compte est supprimé et le client reçoit 503. Un compte ne peut
   donc pas exister en base sans être connu d'une majorité de nœuds (la
   synchronisation Merkle entre nœuds complète ensuite le nœud manquant).

Le conflit (identifiant ou e-mail déjà pris) renvoie un message unique, qui
ne précise pas lequel des deux existe (voir docs/SECURITE_PREUVE.md, I3).
"""

import logging
from fastapi import APIRouter, HTTPException, Request, status

try:
    from models import RegisterRequest, RegisterResponse
    from routes.merkle import declencher_recalcul_merkle
    from services.grpc_bridge import propagate_commitment_to_nodes, propagate_revocation_to_nodes
    from services.inscription import SERVICE_INSCRIPTION, passkey_obligatoire, vivacite_inscription
    from services.liveness import verifier_rapport
    from services.rate_limiter import enforce_rate_limit
    from services.store import delete_user, register_new_commitment, user_exists, user_exists_by_email
    from services.webauthn_service import ErreurWebAuthn, verifier_enregistrement
except ImportError:
    from api.models import RegisterRequest, RegisterResponse
    from api.routes.merkle import declencher_recalcul_merkle
    from api.services.grpc_bridge import propagate_commitment_to_nodes, propagate_revocation_to_nodes
    from api.services.inscription import SERVICE_INSCRIPTION, passkey_obligatoire, vivacite_inscription
    from api.services.liveness import verifier_rapport
    from api.services.rate_limiter import enforce_rate_limit
    from api.services.store import delete_user, register_new_commitment, user_exists, user_exists_by_email
    from api.services.webauthn_service import ErreurWebAuthn, verifier_enregistrement

logger = logging.getLogger("facein.routes.register")

router = APIRouter()


@router.post(
    "/register",
    response_model=RegisterResponse,
    status_code=status.HTTP_200_OK,
    summary="Enregistrement d'un utilisateur",
    description="Enregistre l'adresse e-mail et l'engagement biométrique de référence.",
)
def register(payload: RegisterRequest, request: Request = None) -> RegisterResponse:
    if request is not None:
        enforce_rate_limit(request, endpoint_name="register", default_max_requests=10)

    user_id = payload.user_id.strip()
    email = payload.email
    commitment = payload.commitment.strip()
    # Le modèle refuse une inscription sans consentement explicite (true).
    version_consentement = payload.version_consentement

    conflit = HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail="Un compte existe déjà avec cet identifiant ou cette adresse e-mail.",
    )

    refus_presence = HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Vérification de présence refusée : recommencez l'inscription.",
    )

    # 1. Défis de vie imposés par le serveur (I5)
    if vivacite_inscription():
        if payload.nonce_inscription is None:
            logger.warning("[%s] Inscription refusée : défis de vie absents.", user_id)
            raise refus_presence
        ok, raison = verifier_rapport(
            user_id, payload.nonce_inscription, payload.liveness, service=SERVICE_INSCRIPTION
        )
        if not ok:
            logger.warning("[%s] Inscription refusée - défis de vie : %s", user_id, raison)
            raise refus_presence

    # 2. Passkey créée pendant l'inscription (C1)
    passkey = None
    if payload.passkey is not None:
        try:
            passkey = verifier_enregistrement(
                user_id,
                payload.passkey.credential,
                payload.passkey.challenge,
                payload.passkey.expires_at,
                payload.passkey.jeton,
            )
        except ErreurWebAuthn as exc:
            logger.warning("[%s] Inscription refusée - passkey : %s", user_id, exc)
            raise refus_presence
    elif passkey_obligatoire():
        logger.warning("[%s] Inscription refusée : passkey absente.", user_id)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Une passkey (Windows Hello, Face ID, clé de sécurité…) est requise pour créer un compte.",
        )

    # Pré-contrôle rapide (non suffisant seul face aux requêtes concurrentes)
    if user_exists(user_id) or user_exists_by_email(email):
        logger.warning("Tentative d'enregistrement d'un utilisateur déjà existant : '%s'", user_id)
        raise conflit

    try:
        # L'identifiant, l'e-mail et la passkey sont protégés par leurs
        # contraintes uniques en base.
        cree = register_new_commitment(
            user_id, commitment, email, consentement_version=version_consentement, passkey=passkey
        )
    except Exception as exc:
        logger.error("Erreur lors de la sauvegarde de l'engagement pour '%s' : %s", user_id, type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Erreur interne lors de l'enregistrement.",
        )

    if not cree:
        logger.warning("Inscription concurrente refusée, identifiant déjà créé : '%s'", user_id)
        raise conflit

    # La racine de Merkle couvre le nouvel engagement avant sa propagation (non bloquant)
    declencher_recalcul_merkle("inscription")

    # 4. Propagation aux nœuds : quorum obligatoire (I4)
    try:
        prop_res = propagate_commitment_to_nodes(user_id, commitment)
    except Exception as exc:
        logger.warning("[%s] Erreur lors de la propagation gRPC aux nœuds : %s", user_id, type(exc).__name__)
        prop_res = {"quorum": False, "majority": "0/3"}

    if not prop_res.get("quorum"):
        logger.error(
            "[%s] Quorum de propagation non atteint (%s) : inscription annulée.",
            user_id,
            prop_res.get("majority"),
        )
        _annuler_inscription(user_id)
        declencher_recalcul_merkle("inscription annulée")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Le réseau de vérification est indisponible : le compte n'a pas été créé. "
                "Réessayez dans quelques instants."
            ),
        )
    logger.info("[%s] Engagement propagé aux nœuds (%s)", user_id, prop_res.get("majority"))

    logger.info("Nouvel utilisateur enregistré avec succès : '%s'", user_id)
    return RegisterResponse(
        success=True,
        message="Engagement enregistré",
    )


def _annuler_inscription(user_id: str) -> None:
    """Supprime un compte que la majorité des nœuds n'a pas reçu.

    Les nœuds qui ont reçu l'engagement le révoquent (au mieux) : sans cela, une
    réinscription du même identifiant hériterait d'un engagement orphelin.
    """
    try:
        propagate_revocation_to_nodes(user_id, raison="inscription annulée (quorum non atteint)")
    except Exception as exc:
        logger.warning("[%s] Révocation de l'inscription annulée impossible : %s", user_id, type(exc).__name__)
    try:
        delete_user(user_id)
    except Exception as exc:
        logger.error("[%s] Suppression du compte non propagé impossible : %s", user_id, type(exc).__name__)
