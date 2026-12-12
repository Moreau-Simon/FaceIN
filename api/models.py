"""
Modèles Pydantic et règles de validation strictes pour l'API Gateway FaceIn.
Garantit l'intégrité des entrées, la conformité cryptographique des formats
et l'uniformité des réponses exposées au frontend.
"""

from datetime import datetime
import re
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field, field_validator

# Ordre du corps fini BN254 (snarkjs / alt_bn128)
BN254_FIELD_ORDER = (
    21888242871839275222246405745257275088548364400416034343698204186575808495617
)

USER_ID_REGEX = re.compile(r"^[a-zA-Z0-9_-]{3,64}$")
EMAIL_REGEX = re.compile(r"^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$")

# Identifiant public d'un site partenaire (ex. « novapay-demo ») : minuscules,
# chiffres et tirets, 2 à 63 caractères. Même règle que la table partenaires.
PARTENAIRE_ID_REGEX = re.compile(r"^[a-z0-9][a-z0-9-]{1,62}$")


def validate_partenaire_id(value: str) -> str:
    """Valide l'identifiant public d'un site partenaire."""
    cleaned = value.strip()
    if not PARTENAIRE_ID_REGEX.match(cleaned):
        raise ValueError(
            "L'identifiant du site partenaire doit contenir de 2 à 63 caractères : "
            "minuscules, chiffres ou tirets (sans tiret initial)."
        )
    return cleaned


def validate_user_id_format(value: str) -> str:
    """Valide la taille et les caractères d'un identifiant utilisateur."""
    cleaned = value.strip()
    if not USER_ID_REGEX.match(cleaned):
        raise ValueError(
            "L'identifiant utilisateur doit contenir entre 3 et 64 caractères "
            "alphanumériques, tirets ou underscores uniquement."
        )
    return cleaned


def validate_bn254_element(value: str, field_name: str = "commitment") -> str:
    """Valide qu'une valeur représente un élément strict du corps fini BN254."""
    cleaned = value.strip()
    if not cleaned:
        raise ValueError(f"Le champ '{field_name}' ne peut pas être vide.")

    try:
        if cleaned.startswith(("0x", "0X")):
            numeric_val = int(cleaned, 16)
        else:
            numeric_val = int(cleaned, 10)
    except ValueError:
        raise ValueError(
            f"Le champ '{field_name}' doit être une représentation décimale ou hexadécimale valide."
        )

    if not (0 <= numeric_val < BN254_FIELD_ORDER):
        raise ValueError(
            f"Le champ '{field_name}' est hors des limites du corps fini BN254 [0, {BN254_FIELD_ORDER - 1}]."
        )

    return cleaned


# =====================================================================
# Modèles d'enregistrement (Register)
# =====================================================================
# Version du texte de consentement affiché par la pop-up (case « J'accepte le
# test anti-photo… »). À changer avec le texte : chaque consentement enregistré
# garde la version acceptée.
VERSION_CONSENTEMENT_COURANTE = "2026-12-05"
VERSION_CONSENTEMENT_REGEX = re.compile(r"^[A-Za-z0-9._-]{1,32}$")


class RegisterRequest(BaseModel):
    user_id: str = Field(..., description="Identifiant unique de l'utilisateur (3 à 64 caractères)")
    email: str = Field(..., max_length=254, description="Adresse e-mail du compte")
    commitment: str = Field(
        ...,
        description="Empreinte Poseidon de référence dans le corps fini BN254",
    )
    consentement: bool = Field(
        ...,
        description=(
            "Consentement explicite au traitement biométrique local (RGPD, article 9) : "
            "doit valoir true. Il est enregistré et horodaté avec le compte."
        ),
    )
    version_consentement: str = Field(
        VERSION_CONSENTEMENT_COURANTE,
        description="Version du texte de consentement accepté",
    )
    nonce_inscription: Optional[str] = Field(
        None,
        pattern=r"^[0-9a-f]{64}$",
        description="Nonce reçu de POST /inscription/preparer (défis de vie de l'inscription)",
    )
    liveness: Optional["LivenessReport"] = Field(
        None,
        description=(
            "Rapport des défis de vie imposés par /inscription/preparer "
            "(obligatoire si FACEIN_VIVACITE_INSCRIPTION est actif, défaut)"
        ),
    )
    passkey: Optional["PasskeyInscription"] = Field(
        None,
        description=(
            "Passkey créée pendant l'inscription (obligatoire si "
            "FACEIN_PASSKEY_OBLIGATOIRE est actif, défaut) : elle est exigée à "
            "chaque connexion"
        ),
    )

    @field_validator("consentement")
    @classmethod
    def check_consentement(cls, v: bool) -> bool:
        if v is not True:
            raise ValueError("Le consentement explicite est requis pour créer un compte.")
        return v

    @field_validator("version_consentement")
    @classmethod
    def check_version_consentement(cls, v: str) -> str:
        if not VERSION_CONSENTEMENT_REGEX.fullmatch(v):
            raise ValueError("Version de consentement invalide.")
        return v

    @field_validator("user_id")
    @classmethod
    def check_user_id(cls, v: str) -> str:
        return validate_user_id_format(v)

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if len(cleaned) > 254 or not EMAIL_REGEX.fullmatch(cleaned):
            raise ValueError("L'adresse e-mail n'est pas valide.")
        return cleaned

    @field_validator("commitment")
    @classmethod
    def check_commitment(cls, v: str) -> str:
        return validate_bn254_element(v, "commitment")


class PasskeyInscription(BaseModel):
    """Réponse de navigator.credentials.create et contexte signé reçu de /inscription/preparer."""

    credential: Dict[str, Any] = Field(..., description="Réponse de navigator.credentials.create (JSON)")
    challenge: str = Field(..., pattern=r"^[A-Za-z0-9_-]{16,128}$")
    expires_at: int = Field(..., ge=0)
    jeton: str = Field(..., pattern=r"^[0-9a-fA-F]{64}$")


class InscriptionPreparerRequest(BaseModel):
    user_id: str = Field(..., description="Identifiant choisi pour le nouveau compte")

    @field_validator("user_id")
    @classmethod
    def check_user_id(cls, v: str) -> str:
        return validate_user_id_format(v)


class InscriptionPreparerResponse(BaseModel):
    success: bool = Field(True)
    nonce: str = Field(..., description="Nonce d'inscription (aléa serveur de 256 bits)")
    expires_at: int = Field(..., description="Expiration des défis et de la demande de passkey")
    defis: List[str] = Field(..., description="Défis de vie imposés par le serveur, dans l'ordre")
    defis_jeton: str = Field(..., description="Jeton HMAC liant les défis à l'identifiant et au nonce")
    passkey: Dict[str, Any] = Field(
        ...,
        description="Options de création de passkey (options, challenge, expires_at, jeton)",
    )


class RegisterResponse(BaseModel):
    success: bool = Field(True, description="Statut de l'opération")
    message: str = Field(..., description="Message informatif pour le client")


class DeleteAccountResponse(BaseModel):
    success: bool = Field(True, description="Statut de l'opération")
    message: str = Field(..., description="Message informatif pour le client")


class AccountResponse(BaseModel):
    """Compte du titulaire du jeton, affiché dans son espace."""

    user_id: str = Field(..., description="Identifiant (pseudo) du compte")
    email: Optional[str] = Field(None, description="Adresse e-mail déclarée à l'inscription (non confirmée)")


class ConnexionInfo(BaseModel):
    """Une connexion du titulaire du jeton (l'identifiant du jeton n'est jamais exposé)."""

    id: int = Field(..., description="Identifiant de la connexion")
    site: Optional[str] = Field(None, description="Identifiant du site, « facein » pour l'espace FaceIN")
    nom: str = Field(..., description="Nom affiché du site")
    origine: Optional[str] = Field(None, description="Origine principale du site partenaire")
    date: datetime = Field(..., description="Date de la tentative")
    expire_le: Optional[datetime] = Field(None, description="Expiration du jeton émis")
    fin_le: Optional[datetime] = Field(None, description="Fin anticipée (jeton révoqué)")
    statut: Literal["active", "ended", "expired", "refused"]
    courante: bool = Field(False, description="Connexion du jeton présenté")


class ConnexionListResponse(BaseModel):
    connexions: List[ConnexionInfo]


class SiteAutoriseInfo(BaseModel):
    """Site partenaire lié au compte depuis sa première connexion réussie."""

    site: str = Field(..., description="Identifiant du site partenaire")
    nom: str = Field(..., description="Nom affiché du site (son identifiant s'il n'est plus déclaré)")
    origine: Optional[str] = Field(None, description="Origine principale du site partenaire")
    autorise_le: Optional[datetime] = Field(None, description="Date de la première connexion réussie")
    statut: Literal["actif", "revoque"] = Field(..., description="« revoque » : accès retiré")
    derniere_connexion: Optional[datetime] = Field(None, description="Dernière connexion réussie à ce site")


class SiteAutoriseListResponse(BaseModel):
    sites: List[SiteAutoriseInfo]


# =====================================================================
# Modèles des sites partenaires
# =====================================================================
class PartenaireResponse(BaseModel):
    identifiant: str = Field(..., description="Identifiant public du site partenaire")
    nom: str = Field(..., description="Nom affiché à l'utilisateur dans la pop-up")
    origines: List[str] = Field(..., description="Origines autorisées à recevoir le jeton")


class TokenVerifyRequest(BaseModel):
    token: str = Field(..., min_length=10, max_length=4096, description="Jeton reçu de la pop-up FaceIN")
    service: str = Field(..., description="Identifiant du site partenaire qui vérifie le jeton")

    @field_validator("service")
    @classmethod
    def check_service(cls, v: str) -> str:
        return validate_partenaire_id(v)


class TokenVerifyResponse(BaseModel):
    valide: bool = Field(..., description="True si le jeton est authentique, valide et émis pour ce site")
    user_id: Optional[str] = Field(None, description="Identifiant FaceIN de l'utilisateur (si valide)")
    expire_le: Optional[int] = Field(None, description="Expiration du jeton, timestamp Unix (si valide)")
    email: Optional[str] = Field(
        None, description="Adresse e-mail du compte FaceIN, si renseignée (si valide)"
    )


# =====================================================================
# Modèles de révocation (Revoke)
# =====================================================================
class RevokeRequest(BaseModel):
    user_id: str = Field(..., description="Identifiant de l'utilisateur dont l'engagement est révoqué")
    raison: str = Field("", max_length=255, description="Motif de la révocation (facultatif)")

    @field_validator("user_id")
    @classmethod
    def check_user_id(cls, v: str) -> str:
        return validate_user_id_format(v)


class RevokeResponse(BaseModel):
    success: bool = Field(True, description="Statut de l'opération")
    message: str = Field(..., description="Message informatif pour le client")


# =====================================================================
# Modèles Merkle (consensus des racines entre nœuds)
# =====================================================================
class RacineNoeud(BaseModel):
    racine_hash: str = Field(..., description="Racine de Merkle SHA-256 (64 caractères hexadécimaux)")
    nb_feuilles: int = Field(..., description="Nombre d'engagements actifs couverts par la racine")
    calculee_le: Optional[str] = Field(None, description="Date du calcul (ISO 8601)")


class MerkleConsensusResponse(BaseModel):
    consensus: bool = Field(..., description="Tous les nœuds actifs publient la racine de référence")
    quorum_atteint: bool = Field(..., description="Une majorité de nœuds publie la racine de référence")
    racine_reference: str = Field(..., description="Racine calculée sur les engagements actifs du store")
    nb_feuilles_reference: int = Field(..., description="Nombre d'engagements actifs de référence")
    nb_noeuds: int = Field(..., description="Nombre de nœuds actifs comparés")
    noeuds_concordants: List[str] = Field(default_factory=list, description="Nœuds à jour")
    noeuds_divergents: List[str] = Field(default_factory=list, description="Nœuds en retard, sans racine ou divergents")
    racines: Dict[str, Optional[RacineNoeud]] = Field(
        default_factory=dict, description="Dernière racine publiée par chaque nœud actif"
    )


# =====================================================================
# Modèles de Nonce
# =====================================================================
class NonceResponse(BaseModel):
    success: bool = Field(True, description="Statut de l'opération")
    nonce: str = Field(..., description="Défi hexadécimal aléatoire anti-rejeu de 256 bits (64 hex chars)")
    expires_at: int = Field(..., description="Timestamp Unix d'expiration")
    defis: List[str] = Field(
        default_factory=list,
        description="Liste ordonnée des défis de vie à exécuter (dérivée du nonce)",
    )
    defis_jeton: str = Field(
        ...,
        description="Jeton HMAC liant les défis à l'utilisateur, au service, au nonce et à l'expiration",
    )
    webauthn: Dict[str, Any] = Field(
        ...,
        description=(
            "Paramètres d'assertion WebAuthn pour cette session (challenge dérivé du nonce). "
            "Toujours présents, que le compte possède ou non une passkey."
        ),
    )


# =====================================================================
# Modèles de défis de vie (liveness)
# =====================================================================
class DefiExecute(BaseModel):
    type: str = Field(..., pattern=r"^[a-z_]{1,32}$", description="Clé du défi (ex. blink)")
    debut_ms: int = Field(..., ge=0, description="Horodatage client du début du défi (ms)")
    fin_ms: int = Field(..., ge=0, description="Horodatage client de la réussite du défi (ms)")


class AntiSpoofReport(BaseModel):
    """
    Mesures passives anti-falsification produites par le client.

    Ces scores ne constituent pas une preuve cryptographique (le client peut les
    forger) : ils servent de défense en profondeur et de journal d'audit. Le
    serveur rejette les valeurs aberrantes ou incompatibles avec un vrai visage.
    """

    score: float = Field(..., ge=0, le=1, description="Score global de naturel (1 = visage réel)")
    texture: float = Field(0.0, ge=0, le=1, description="Texture de peau / absence d'écran ou d'impression")
    profondeur: float = Field(0.0, ge=0, le=1, description="Cohérence 3D du visage pendant les mouvements")
    mouvement: float = Field(0.0, ge=0, le=1, description="Mouvement vivant entre les frames")
    ecran: float = Field(0.0, ge=0, le=1, description="Probabilité de recapture d'écran (moiré, grille, saturation)")
    frames: int = Field(..., ge=0, description="Nombre de frames analysées")
    alertes: List[str] = Field(default_factory=list, description="Signaux faibles détectés (audit)")


class LivenessReport(BaseModel):
    """Rapport d'exécution des défis : lié à la session, mais produit par le navigateur."""

    expires_at: int = Field(..., ge=0, description="Expiration reçue avec le nonce")
    jeton: str = Field(..., pattern=r"^[0-9a-fA-F]{64}$", description="defis_jeton reçu avec le nonce")
    defis: List[DefiExecute] = Field(..., min_length=1, max_length=16)
    anti_spoof: Optional[AntiSpoofReport] = Field(
        None,
        description="Mesures passives anti-falsification (obligatoires pour les clients à jour)",
    )


# =====================================================================
# Modèles d'authentification (Authenticate)
# =====================================================================
class AuthenticateRequest(BaseModel):
    user_id: str = Field(..., description="Identifiant unique de l'utilisateur")
    proof: dict[str, Any] = Field(
        ...,
        description="Preuve Groth16 générée côté client contenant pi_a, pi_b, pi_c",
    )
    public_signals: List[str] = Field(
        ...,
        min_length=1,
        description="Signaux publics du circuit : [0]=engagement, [1]=seuil (optionnel)",
    )
    nonce: str = Field(..., description="Nonce cryptographique reçu lors de l'étape de défi")
    liveness: Optional[LivenessReport] = Field(
        None,
        description="Rapport d'exécution des défis de vie (obligatoire, refus explicite s'il manque)",
    )
    webauthn: Optional[Dict[str, Any]] = Field(
        None,
        description="Assertion WebAuthn (PublicKeyCredential JSON), obligatoire si le compte a une passkey",
    )
    service_cible: Optional[str] = Field(
        None,
        description=(
            "Identifiant du site partenaire qui a ouvert la pop-up FaceIN (celui passé à "
            "/nonce?service=). Absent : connexion à l'espace FaceIN. Il devient l'audience du jeton."
        ),
    )

    @field_validator("user_id")
    @classmethod
    def check_user_id(cls, v: str) -> str:
        return validate_user_id_format(v)

    @field_validator("service_cible")
    @classmethod
    def check_service_cible(cls, v: Optional[str]) -> Optional[str]:
        if v is None or not v.strip():
            return None
        return validate_partenaire_id(v)

    @field_validator("nonce")
    @classmethod
    def check_nonce(cls, v: str) -> str:
        cleaned = v.strip()
        # Même contrainte que la route /authenticate : nonce de 256 bits.
        if not re.fullmatch(r"[0-9a-fA-F]{64}", cleaned):
            raise ValueError("Le nonce doit être une chaîne hexadécimale de 64 caractères.")
        return cleaned

    @field_validator("proof")
    @classmethod
    def check_proof_structure(cls, v: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(v, dict):
            raise ValueError("La preuve Groth16 doit être un objet JSON valide.")
        for key in ("pi_a", "pi_b", "pi_c"):
            if key not in v:
                raise ValueError(f"La preuve Groth16 est incomplète : champ '{key}' manquant.")
        return v

    @field_validator("public_signals")
    @classmethod
    def check_public_signals(cls, v: List[str]) -> List[str]:
        if not v:
            raise ValueError("La liste des signaux publics ne peut pas être vide.")
        for idx, signal in enumerate(v):
            validate_bn254_element(str(signal), f"public_signals[{idx}]")
        return [str(s).strip() for s in v]


class AuthenticateResponse(BaseModel):
    success: bool = Field(..., description="Succès ou échec global de la demande")
    authenticated: bool = Field(..., description="Indique si la preuve et les vérifications sont validées")
    token: Optional[str] = Field(None, description="Jeton JWT d'accès en cas de succès")
    reason: Optional[str] = Field(None, description="Raison en cas de refus (compatibilité backend)")
    raison_refus: Optional[str] = Field(None, description="Raison en cas de refus (compatibilité frontend)")
    message: str = Field(..., description="Message informatif")


# =====================================================================
# Administration des sites partenaires (backoffice)
# =====================================================================
class PartnerUpsertRequest(BaseModel):
    identifiant: str = Field(..., description="Identifiant du site (audience JWT, paramètre ?service=)")
    nom: str = Field(..., min_length=1, max_length=100)
    origines: List[str] = Field(default_factory=list)
    actif: bool = Field(True, description="Un partenaire inactif ne peut plus s'authentifier")

    @field_validator("identifiant")
    @classmethod
    def check_identifiant(cls, v: str) -> str:
        return validate_partenaire_id(v)

    @field_validator("nom")
    @classmethod
    def check_partner_nom(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Le nom du partenaire est obligatoire.")
        return cleaned


class PartnerInfo(BaseModel):
    identifiant: str
    nom: str
    origines: List[str] = Field(default_factory=list)
    actif: bool = True
    date_creation: Optional[datetime] = None


class PartnerListResponse(BaseModel):
    partenaires: List[PartnerInfo] = Field(default_factory=list)


# =====================================================================
# Vérification de jeton côté service partenaire
# =====================================================================
class VerifyTokenRequest(BaseModel):
    token: str = Field(..., min_length=20, max_length=4096, description="Jeton JWT FaceIN reçu du client")
    service_id: str = Field(
        ...,
        min_length=1,
        max_length=128,
        description="Identifiant du service qui a demandé l'authentification (audience JWT)",
    )

    @field_validator("service_id")
    @classmethod
    def check_service_id(cls, v: str) -> str:
        return validate_partenaire_id(v)


class VerifyTokenResponse(BaseModel):
    valid: bool = Field(..., description="True si le jeton est valide pour ce service")
    user_id: Optional[str] = Field(None, description="Identifiant FaceIN de l'utilisateur authentifié")
    email: Optional[str] = Field(
        None,
        description=(
            "Adresse e-mail déclarée à l'inscription. FaceIN ne la confirme pas "
            "(aucun lien de validation) : voir email_verifie."
        ),
    )
    email_verifie: bool = Field(
        False,
        description=(
            "Toujours false : l'adresse n'a pas été confirmée par FaceIN. Le site "
            "partenaire doit la vérifier lui-même avant de s'y fier."
        ),
    )
    service_id: Optional[str] = Field(None, description="Service/audience validé")
    expires_at: Optional[int] = Field(None, description="Expiration Unix du jeton")
    reason: Optional[str] = Field(None, description="Raison du refus, si invalide")


# =====================================================================
# Modèles d'enregistrement de passkey (WebAuthn)
# =====================================================================
class PasskeyOptionsRequest(BaseModel):
    user_id: str = Field(..., description="Identifiant de l'utilisateur authentifié")

    @field_validator("user_id")
    @classmethod
    def check_user_id(cls, v: str) -> str:
        return validate_user_id_format(v)


class PasskeyOptionsResponse(BaseModel):
    success: bool = Field(True)
    options: Dict[str, Any] = Field(..., description="PublicKeyCredentialCreationOptions (JSON)")
    challenge: str = Field(..., description="Challenge base64url à renvoyer à la vérification")
    expires_at: int = Field(..., description="Expiration de la demande d'enregistrement")
    jeton: str = Field(..., description="Jeton HMAC de la demande d'enregistrement")


class PasskeyVerifyRequest(BaseModel):
    user_id: str = Field(..., description="Identifiant de l'utilisateur authentifié")
    credential: Dict[str, Any] = Field(..., description="Réponse de navigator.credentials.create (JSON)")
    challenge: str = Field(..., pattern=r"^[A-Za-z0-9_-]{16,128}$")
    expires_at: int = Field(..., ge=0)
    jeton: str = Field(..., pattern=r"^[0-9a-fA-F]{64}$")

    @field_validator("user_id")
    @classmethod
    def check_user_id(cls, v: str) -> str:
        return validate_user_id_format(v)


class PasskeyVerifyResponse(BaseModel):
    success: bool = Field(True)
    message: str = Field(...)


# =====================================================================
# Modèles d'erreur et de santé
# =====================================================================
# ---------------------------------------------------------------------
# Formulaire de contact du site
# ---------------------------------------------------------------------
CONTACT_NOM_MAX = 100
CONTACT_MESSAGE_MIN = 10
CONTACT_MESSAGE_MAX = 5000
_CONTROLE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


class ContactRequest(BaseModel):
    nom: str = Field(..., min_length=1, max_length=CONTACT_NOM_MAX)
    email: str = Field(..., max_length=254)
    message: str = Field(..., min_length=CONTACT_MESSAGE_MIN, max_length=CONTACT_MESSAGE_MAX)
    # Champ piège invisible pour un humain : rempli, le message est ignoré.
    site_web: str = Field("", max_length=200)

    @field_validator("nom")
    @classmethod
    def check_nom(cls, v: str) -> str:
        cleaned = " ".join(_CONTROLE.sub("", v).split())
        if not cleaned:
            raise ValueError("Le nom est obligatoire.")
        return cleaned

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if not EMAIL_REGEX.fullmatch(cleaned):
            raise ValueError("L'adresse e-mail n'est pas valide.")
        return cleaned

    @field_validator("message")
    @classmethod
    def check_message(cls, v: str) -> str:
        cleaned = _CONTROLE.sub("", v).strip()
        if len(cleaned) < CONTACT_MESSAGE_MIN:
            raise ValueError(f"Le message doit contenir au moins {CONTACT_MESSAGE_MIN} caractères.")
        return cleaned


class ContactResponse(BaseModel):
    success: bool = True
    message: str


class ContactMessage(BaseModel):
    id: int
    nom: str
    email: str
    message: str
    recu_le: datetime
    lu: bool


class ContactMessageListResponse(BaseModel):
    messages: List[ContactMessage]
    non_lus: int


class ErrorResponse(BaseModel):
    success: bool = Field(False, description="Toujours False pour une erreur")
    code: str = Field(..., description="Code d'erreur applicatif standardisé")
    message: str = Field(..., description="Message d'erreur sécurisé pour l'utilisateur")
    detail: Optional[str] = Field(None, description="Détails complémentaires d'erreur de validation")


class HealthResponse(BaseModel):
    statut: str = Field("en_ligne", description="Statut global du service (en_ligne, degrade, critique)")
    service: str = Field("FaceIn API Gateway", description="Nom du service")
    version: str = Field("1.0.0", description="Version du service")
    processus: str = Field("ok", description="État du processus API")
    stockage: str = Field(..., description="Type de backend de persistance actif (memory ou postgres)")
    stockage_ok: bool = Field(True, description="Disponibilité du backend de stockage")
    zkp_ok: bool = Field(True, description="Disponibilité du vérificateur ZKP (clé et moteur)")
    zkp_simulation: bool = Field(
        False,
        description=(
            "True si la vérification ZKP est simulée (MOCK_ZKP_VERIFICATION, hors production) : "
            "zkp_ok ne garantit alors aucune vérification cryptographique."
        ),
    )
    noeuds_configures: int = Field(..., description="Nombre de noeuds de vérification configurés")
    noeuds_disponibles: int = Field(0, description="Nombre de noeuds joignables")
    quorum_atteint: bool = Field(False, description="Indique si le quorum minimal (2/3) est disponible")


# RegisterRequest référence LivenessReport et PasskeyInscription, définis plus bas.
RegisterRequest.model_rebuild()
