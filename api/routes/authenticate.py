"""
Route d'authentification biométrique ZKP avec consensus décentralisé.

Valide la preuve mathématique Groth16 sans révéler le vecteur facial,
et consulte le réseau de pairs gRPC pour le consensus distribué.

Architecture nonce :
- Le nonce est géré UNIQUEMENT par les nœuds gRPC (autorité unique).
- L'API ne stocke jamais le nonce brut ; seul son condensat SHA-256 est conservé
  pour les métriques du backoffice.
- L'API ne valide pas le nonce localement : sa consommation reste côté nœud.
- La consommation du nonce est ATOMIQUE dans VerifierPreuve() côté nœud :
  vérification propriétaire + service_cible + expiry AVANT suppression.
- L'API valide uniquement le FORMAT du nonce (64 hex chars) avant l'envoi gRPC.

Contrôles de présence (chantier 11) :
- Rapport de défis de vie OBLIGATOIRE, lié au nonce/utilisateur/service par HMAC
  (services/liveness.py). Il garantit l'association à la session, pas l'exécution
  réelle des défis : il est produit par le navigateur.
- Assertion WebAuthn OBLIGATOIRE (services/webauthn_service.py) : attestation
  matérielle avec vérification de l'utilisateur, challenge dérivé du nonce.
  Avec FACEIN_PASSKEY_OBLIGATOIRE (défaut, toujours en production), un compte
  sans passkey est refusé : la preuve ZKP seule ne prouve pas la présence d'un
  visage (voir services/inscription.py et docs/SECURITE_PREUVE.md).

Service cible (connexion à un site client) :
- ``payload.service_cible`` absent → site FaceIN (SERVICE_CIBLE, audience JWT par défaut) ;
- présent → le site doit être déclaré et actif (table partenaires), puis
  l'autorisation de l'utilisateur pour ce site est contrôlée AVANT toute
  vérification coûteuse (le nonce n'est donc pas consommé), puis le même service est
  exigé pour les défis de vie, la passkey et la consommation du nonce par le nœud.
  Le jeton émis porte ce service en audience.
"""

import hashlib
import json
import logging
from functools import wraps
from typing import Callable, Optional, Tuple
from fastapi import APIRouter, HTTPException, Request, status

try:
    from models import AuthenticateRequest, AuthenticateResponse
    from services.grpc_bridge import verify_on_nodes
    from services.inscription import passkey_obligatoire
    from services.jwt_manager import JWT_DEFAULT_AUDIENCE, generate_token, verify_token
    from services.rate_limiter import enforce_rate_limit
    from services.liveness import verifier_rapport
    from services.partenaires import PartenaireInconnu, est_partenaire, resoudre_service
    from services.store import (
        get_commitment,
        get_webauthn_credentials,
        is_service_authorized,
        consume_admin_nonce_metric,
        get_store,
        update_webauthn_sign_count,
        user_exists,
    )
    from services.webauthn_service import ErreurWebAuthn, verifier_assertion
    from services.zkp_verifier import (
        DEFAULT_SEUIL_MAX,
        masquer_engagement,
        validate_public_signals_integrity,
        verify_proof,
    )
except ImportError:
    from api.models import AuthenticateRequest, AuthenticateResponse
    from api.services.grpc_bridge import verify_on_nodes
    from api.services.inscription import passkey_obligatoire
    from api.services.jwt_manager import JWT_DEFAULT_AUDIENCE, generate_token, verify_token
    from api.services.rate_limiter import enforce_rate_limit
    from api.services.liveness import verifier_rapport
    from api.services.partenaires import PartenaireInconnu, est_partenaire, resoudre_service
    from api.services.store import (
        get_commitment,
        get_webauthn_credentials,
        is_service_authorized,
        consume_admin_nonce_metric,
        get_store,
        update_webauthn_sign_count,
        user_exists,
    )
    from api.services.webauthn_service import ErreurWebAuthn, verifier_assertion
    from api.services.zkp_verifier import (
        DEFAULT_SEUIL_MAX,
        masquer_engagement,
        validate_public_signals_integrity,
        verify_proof,
    )

logger = logging.getLogger("facein.routes.authenticate")

# Motifs de refus lus par le client (client_api/js/facein-core.js, frontend/src/lib/facein/flows.ts)
RAISON_COMPTE_INEXISTANT = "Compte inexistant"
RAISON_COMPTE_REVOQUE = "Compte révoqué"

router = APIRouter()

# Longueur attendue d'un nonce 256 bits encodé en hexadécimal
NONCE_HEX_LENGTH = 64

# Raison unique exposée au client pour tous les échecs de présence : distinguer
# « défis de vie » et « passkey » donnerait un oracle à un client modifié.
REFUS_PRESENCE = "Échec de la vérification de présence"


def _refus(raison: str, message: str) -> AuthenticateResponse:
    return AuthenticateResponse(
        success=False,
        authenticated=False,
        reason=raison,
        raison_refus=raison,
        message=message,
    )


# Site enregistré pour une connexion à l'espace FaceIN lui-même.
SITE_FACEIN = "facein"


def _site_demande(service_cible: Optional[str]) -> Optional[str]:
    """Site de la tentative : identifiant du partenaire, SITE_FACEIN, ou None si inconnu."""
    try:
        service = resoudre_service(service_cible)
    except Exception:
        # Site invalide, inconnu, ou base indisponible : le journal ne doit
        # jamais bloquer l'authentification, qui fait son propre contrôle.
        return None
    return service if est_partenaire(service) else SITE_FACEIN


def _jeton_emis(token: Optional[str], site: Optional[str]) -> Tuple[Optional[str], Optional[float]]:
    """Identifiant (jti) et expiration du jeton qui vient d'être signé, sinon (None, None)."""
    if not token:
        return None, None
    audience = site if site and site != SITE_FACEIN else JWT_DEFAULT_AUDIENCE
    try:
        contenu = verify_token(token, audience=audience, verify_revocation=False)
        if not isinstance(contenu, dict) or not contenu.get("jti"):
            return None, None
        return str(contenu["jti"]), float(contenu["exp"])
    except Exception:
        # Le journal ne doit jamais faire échouer une connexion déjà acceptée.
        logger.warning("Jeton émis illisible : connexion journalisée sans jeton.")
        return None, None


def _auditer_authentification(
    handler: Callable[..., AuthenticateResponse],
) -> Callable[..., AuthenticateResponse]:
    @wraps(handler)
    def wrapped(
        payload: AuthenticateRequest,
        request: Optional[Request] = None,
    ) -> AuthenticateResponse:
        nonce_digest = hashlib.sha256(payload.nonce.strip().encode("utf-8")).hexdigest()
        consume_admin_nonce_metric(nonce_digest, payload.user_id.strip())
        if request is not None:
            request.state.backoffice_node = "gateway"
            request.state.backoffice_node_votes = {}
        site = _site_demande(payload.service_cible)

        try:
            response = handler(payload, request)
        except HTTPException as exc:
            _record_authentication_event(
                user_id=payload.user_id.strip(),
                result="refuse",
                reason=str(exc.detail),
                request=request,
                service=site,
            )
            raise

        jti, expire_le = _jeton_emis(response.token if response.authenticated else None, site)
        _record_authentication_event(
            user_id=payload.user_id.strip(),
            result="accepte" if response.authenticated else "refuse",
            reason=response.raison_refus or response.reason or "",
            request=request,
            service=site,
            jti=jti,
            expires_at=expire_le,
        )
        if response.authenticated and site and site != SITE_FACEIN:
            _lier_site(payload.user_id.strip(), site)
        return response

    return wrapped


def _lier_site(user_id: str, site: str) -> None:
    """Lien utilisateur / site partenaire, créé à la première connexion réussie."""
    try:
        get_store().record_service_authorization(user_id, site)
    except Exception:
        # Comme le journal : un échec ne doit pas annuler une connexion acceptée.
        logger.exception("Impossible d'enregistrer le lien avec le site partenaire.")


def _record_authentication_event(
    user_id: str,
    result: str,
    reason: str,
    request: Optional[Request],
    service: Optional[str] = None,
    jti: Optional[str] = None,
    expires_at: Optional[float] = None,
) -> None:
    node = getattr(request.state, "backoffice_node", "gateway") if request else "gateway"
    node_votes = (
        getattr(request.state, "backoffice_node_votes", {})
        if request
        else {}
    )
    try:
        get_store().record_authentication_event(
            user_id=user_id,
            result=result,
            reason=reason,
            node=node,
            node_votes=node_votes,
            service=service,
            jti=jti,
            expires_at=expires_at,
        )
    except Exception:
        # Journal opérationnel du backoffice : son indisponibilité ne doit pas
        # bloquer les connexions ni masquer la vraie décision. La décision reste
        # tracée dans les logs de l'API à chaque étape.
        logger.exception("Impossible de persister l'événement d'authentification.")


def _verifier_presence(
    user_id: str, nonce: str, payload: AuthenticateRequest, service: str
) -> Optional[AuthenticateResponse]:
    """Défis de vie puis passkey. Retourne une réponse de refus, ou None si conforme."""
    ok_liveness, err_liveness = verifier_rapport(user_id, nonce, payload.liveness, service=service)
    if not ok_liveness:
        logger.warning("[%s] Échec auth - Défis de vie : %s", user_id, err_liveness)
        return _refus(
            REFUS_PRESENCE,
            "Échec de l'authentification : vérification de présence refusée.",
        )

    try:
        credentials = get_webauthn_credentials(user_id)
    except Exception as exc:
        logger.error("[%s] Erreur d'accès aux passkeys : %s", user_id, type(exc).__name__)
        return _refus(
            REFUS_PRESENCE,
            "Échec de l'authentification : vérification de présence impossible.",
        )

    if not credentials:
        if passkey_obligatoire():
            # Compte créé sans passkey (avant qu'elle soit obligatoire) : la
            # preuve seule ne suffit pas. L'utilisateur doit se réinscrire.
            logger.warning("[%s] Échec auth - Compte sans passkey alors qu'elle est obligatoire.", user_id)
            return _refus(
                REFUS_PRESENCE,
                "Échec de l'authentification : ce compte n'a pas de passkey. "
                "Supprimez-le et réinscrivez-vous.",
            )
        return None  # option désactivée hors production : ZKP + quorum + défis uniquement

    try:
        credential_id, ancien, nouveau = verifier_assertion(
            user_id, nonce, service, payload.webauthn, credentials
        )
    except ErreurWebAuthn as exc:
        logger.warning("[%s] Échec auth - Passkey : %s", user_id, exc)
        return _refus(
            REFUS_PRESENCE,
            "Échec de l'authentification : vérification de présence refusée.",
        )

    try:
        compteur_ok = update_webauthn_sign_count(credential_id, ancien, nouveau)
    except Exception as exc:
        logger.error("[%s] Erreur de mise à jour du compteur de passkey : %s", user_id, type(exc).__name__)
        compteur_ok = False
    if not compteur_ok:
        logger.warning("[%s] Échec auth - Passkey utilisée simultanément ou compteur incohérent.", user_id)
        return _refus(
            REFUS_PRESENCE,
            "Échec de l'authentification : vérification de présence refusée.",
        )
    return None


def _mask_commitment(comm: Optional[str]) -> str:
    """Masque un commitment pour protéger la vie privée dans les logs."""
    return masquer_engagement(comm)


@router.post(
    "/authenticate",
    response_model=AuthenticateResponse,
    summary="Authentification par preuve ZKP",
    description=(
        "Authentifie un utilisateur en 4 étapes : validation du format du nonce, "
        "vérification locale ZKP Groth16, consensus distribué gRPC (2/3 des nœuds - "
        "inclut la consommation atomique du nonce et la vérification de l'engagement), "
        "et émission d'un jeton JWT."
    ),
)
@_auditer_authentification
def authenticate(payload: AuthenticateRequest, request: Request = None) -> AuthenticateResponse:
    user_id = payload.user_id.strip()
    nonce = payload.nonce.strip()

    if request is not None:
        enforce_rate_limit(
            request,
            endpoint_name="auth",
            default_max_requests=15,
            identifier=user_id,
        )

    # Étape 1 : Validation du format du nonce (64 caractères hexadécimaux - nonce 256 bits)
    # La consommation réelle et la vérification de propriété/expiry se font côté nœud gRPC.
    # Rejeter ici les nonces malformés évite un appel réseau inutile.
    if len(nonce) != NONCE_HEX_LENGTH or not all(c in "0123456789abcdefABCDEF" for c in nonce):
        logger.warning("[%s] Échec auth - Étape 1 : Nonce malformé (%d chars).", user_id, len(nonce))
        return AuthenticateResponse(
            success=False,
            authenticated=False,
            reason="Nonce malformé (attendu : 64 caractères hexadécimaux)",
            raison_refus="Nonce malformé",
            message="Échec de l'authentification : le défi cryptographique est malformé.",
        )

    # Étape 1 bis : Site demandeur (déclaré et actif, sinon espace FaceIN) puis
    # autorisation de l'utilisateur pour ce site. Refus avant toute vérification
    # coûteuse : le nonce n'est pas consommé et le compteur de passkey n'est pas modifié.
    try:
        service = resoudre_service(payload.service_cible)
    except PartenaireInconnu:
        logger.warning("[%s] Échec auth : site partenaire inconnu ou désactivé.", user_id)
        return _refus(
            "Site partenaire inconnu ou désactivé",
            "Échec de l'authentification : site partenaire non reconnu.",
        )
    service_partenaire = service if est_partenaire(service) else None
    if service_partenaire and not is_service_authorized(user_id, service_partenaire):
        logger.warning("[%s] Échec auth : accès au service '%s' non autorisé.", user_id, service_partenaire)
        return AuthenticateResponse(
            success=False,
            authenticated=False,
            reason=f"Accès au service '{service_partenaire}' non autorisé",
            raison_refus="Accès service refusé",
            message="Échec de l'authentification : accès au service cible non autorisé.",
        )

    # Étape 2 : Vérification de l'utilisateur et validation stricte des signaux publics
    # Deux refus distincts : le client efface ses données locales d'un compte
    # inexistant (supprimé), mais garde celles d'un compte révoqué, qui existe encore.
    # Le pseudo est public (docs/SECURITE_PREUVE.md, I3) : les distinguer ne révèle
    # rien que /register ne dise déjà.
    expected_commitment = get_commitment(user_id)
    if not expected_commitment:
        if user_exists(user_id):
            logger.warning("[%s] Échec auth : compte révoqué (aucun engagement actif).", user_id)
            return AuthenticateResponse(
                success=False,
                authenticated=False,
                reason="Compte révoqué : aucun engagement actif",
                raison_refus=RAISON_COMPTE_REVOQUE,
                message="Échec de l'authentification : ce compte a été révoqué.",
            )
        logger.warning("[%s] Échec auth : compte inexistant.", user_id)
        return AuthenticateResponse(
            success=False,
            authenticated=False,
            reason="Utilisateur non enregistré",
            raison_refus=RAISON_COMPTE_INEXISTANT,
            message="Échec de l'authentification : ce compte n'existe pas.",
        )

    ok_signals, err_signals = validate_public_signals_integrity(
        public_signals=payload.public_signals,
        expected_commitment=expected_commitment,
        nonce_hex=nonce,
        max_threshold=DEFAULT_SEUIL_MAX,
    )
    if not ok_signals:
        logger.warning("[%s] Échec auth - Signaux publics ZKP non conformes : %s", user_id, err_signals)
        return AuthenticateResponse(
            success=False,
            authenticated=False,
            reason=err_signals,
            raison_refus=err_signals,
            message="Échec de l'authentification : signaux publics ZKP non conformes.",
        )

    # Étape 2 bis : Présence réelle (défis de vie liés à la session + passkey si enregistrée)
    refus_presence = _verifier_presence(user_id, nonce, payload, service)
    if refus_presence is not None:
        return refus_presence

    # Étape 3 : Vérification locale de la preuve ZKP (pré-filtre rapide)
    try:
        is_zkp_valid = verify_proof(
            proof=payload.proof,
            public_signals=payload.public_signals,
        )
    except Exception as exc:
        logger.error("[%s] Erreur interne lors de la vérification ZKP : %s", user_id, type(exc).__name__)
        is_zkp_valid = False

    if not is_zkp_valid:
        logger.warning("[%s] Échec auth - Étape 3 : Preuve ZKP invalide.", user_id)
        return AuthenticateResponse(
            success=False,
            authenticated=False,
            reason="Échec de la vérification locale de la preuve ZKP",
            raison_refus="Échec de la vérification locale de la preuve ZKP",
            message="Échec de l'authentification : preuve mathématique ZKP invalide.",
        )

    # Étape 4 : Consensus distribué gRPC (2/3 des nœuds requis).
    # C'est ici que le nœud :
    #   - consomme le nonce de façon atomique (check propriétaire + service + expiry AVANT pop)
    #   - vérifie l'engagement enregistré vs public_signals[0]
    #   - revérifie la preuve ZKP via snarkjs
    # Les signaux publics transmis : [engagementAttendu, seuilMax, nonceHi, nonceLo]
    proof_json_str = json.dumps(payload.proof)
    try:
        consensus_result = verify_on_nodes(
            user_id=user_id,
            proof_json_str=proof_json_str,
            nonce=nonce,
            public_signals=payload.public_signals,
            service_cible=service,
        )
    except Exception as exc:
        logger.error("[%s] Erreur de communication avec le réseau gRPC : %s", user_id, type(exc).__name__)
        consensus_result = {"consensus": False, "majority": "0/3", "reason": "Erreur réseau gRPC"}
    if request is not None:
        request.state.backoffice_node = consensus_result.get("initiator") or "gateway"
        request.state.backoffice_node_votes = consensus_result.get("votes", {})

    if not consensus_result.get("consensus", False):
        logger.warning(
            "[%s] Échec auth - Étape 4 : Consensus non atteint (%s).",
            user_id,
            consensus_result.get("majority"),
        )
        return AuthenticateResponse(
            success=False,
            authenticated=False,
            reason="Consensus non atteint par le réseau de pairs",
            raison_refus=consensus_result.get("reason") or "Consensus non atteint par le réseau de pairs",
            message="Échec de l'authentification : le quorum de vérification n'a pas été atteint.",
        )

    # Étape 5 : Génération du jeton JWT (audience = service partenaire, sinon défaut FaceIN)
    try:
        token = generate_token(user_id=user_id, audience=service_partenaire)
    except Exception as exc:
        logger.error("[%s] Erreur lors de la génération du JWT : %s", user_id, type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Erreur interne lors de la finalisation de la session.",
        )

    logger.info("[%s] Authentification réussie avec succès. Jeton émis.", user_id)

    return AuthenticateResponse(
        success=True,
        authenticated=True,
        token=token,
        message="Authentification réussie",
    )
