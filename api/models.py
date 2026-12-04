"""
Modèles Pydantic et règles de validation strictes pour l'API Gateway FaceIn.
Garantit l'intégrité des entrées, la conformité cryptographique des formats
et l'uniformité des réponses exposées au frontend.
"""

from datetime import datetime
import re
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field, field_validator

# Ordre du corps fini BN254 (snarkjs / alt_bn128)
BN254_FIELD_ORDER = (
    21888242871839275222246405745257275088548364400416034343698204186575808495617
)

USER_ID_REGEX = re.compile(r"^[a-zA-Z0-9_-]{3,64}$")
EMAIL_REGEX = re.compile(r"^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$")
SERVICE_CIBLE_REGEX = re.compile(r"^[A-Za-z0-9_.:-]{1,128}$")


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
class RegisterRequest(BaseModel):
    user_id: str = Field(..., description="Identifiant unique de l'utilisateur (3 à 64 caractères)")
    email: str = Field(..., max_length=254, description="Adresse e-mail du compte")
    commitment: str = Field(
        ...,
        description="Empreinte Poseidon de référence dans le corps fini BN254",
    )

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


class RegisterResponse(BaseModel):
    success: bool = Field(True, description="Statut de l'opération")
    message: str = Field(..., description="Message informatif pour le client")


class DeleteAccountResponse(BaseModel):
    success: bool = Field(True, description="Statut de l'opération")
    message: str = Field(..., description="Message informatif pour le client")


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
    service_cible: Optional[str] = Field(
        None,
        max_length=128,
        description="Service partenaire destinataire du jeton (claim JWT 'aud')",
    )
    liveness: Optional[LivenessReport] = Field(
        None,
        description="Rapport d'exécution des défis de vie (obligatoire, refus explicite s'il manque)",
    )
    webauthn: Optional[Dict[str, Any]] = Field(
        None,
        description="Assertion WebAuthn (PublicKeyCredential JSON), obligatoire si le compte a une passkey",
    )

    @field_validator("user_id")
    @classmethod
    def check_user_id(cls, v: str) -> str:
        return validate_user_id_format(v)

    @field_validator("nonce")
    @classmethod
    def check_nonce(cls, v: str) -> str:
        cleaned = v.strip()
        if not re.match(r"^[0-9a-fA-F]{32,64}$", cleaned):
            raise ValueError("Le nonce doit être une chaîne hexadécimale valide de 32 à 64 caractères.")
        return cleaned

    @field_validator("service_cible")
    @classmethod
    def check_service_cible(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            return None
        if not SERVICE_CIBLE_REGEX.fullmatch(cleaned):
            raise ValueError(
                "Le service cible ne peut contenir que des lettres, chiffres, "
                "tirets, underscores, points ou deux-points (1 à 128 caractères)."
            )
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
# Configuration publique du pont partenaire
# =====================================================================
class PartnerConfigResponse(BaseModel):
    service_cible_defaut: str = Field(..., description="Service cible par défaut")
    service_id: Optional[str] = Field(
        None, description="Service demandé (si ?service_id= fourni)"
    )
    service_autorise: Optional[bool] = Field(
        None, description="True si le service demandé est déclaré et actif"
    )
    service_cibles_autorisees: List[str] = Field(default_factory=list)
    origines_partenaires: List[str] = Field(default_factory=list)


class PartnerUpsertRequest(BaseModel):
    service_id: str = Field(..., min_length=1, max_length=100)
    nom: str = Field(..., min_length=1, max_length=200)
    origines: List[str] = Field(default_factory=list)
    actif: bool = Field(True, description="Un partenaire inactif ne peut plus s'authentifier")

    @field_validator("service_id")
    @classmethod
    def check_partner_service_id(cls, v: str) -> str:
        cleaned = v.strip()
        if not SERVICE_CIBLE_REGEX.fullmatch(cleaned):
            raise ValueError("service_id contient des caractères non autorisés.")
        return cleaned

    @field_validator("nom")
    @classmethod
    def check_partner_nom(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Le nom du partenaire est obligatoire.")
        return cleaned


class PartnerInfo(BaseModel):
    service_id: str
    nom: str
    origines: List[str] = Field(default_factory=list)
    actif: bool = True
    source: str = Field("db", description="Origine de l'entrée : 'db' ou 'env' (bootstrap)")
    date_creation: Optional[datetime] = None
    date_mise_a_jour: Optional[datetime] = None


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
        cleaned = v.strip()
        if not SERVICE_CIBLE_REGEX.fullmatch(cleaned):
            raise ValueError("service_id contient des caractères non autorisés.")
        return cleaned


class VerifyTokenResponse(BaseModel):
    valid: bool = Field(..., description="True si le jeton est valide pour ce service")
    user_id: Optional[str] = Field(None, description="Identifiant FaceIN de l'utilisateur authentifié")
    email: Optional[str] = Field(
        None,
        description="Adresse e-mail vérifiée du compte FaceIN (si renseignée par l'utilisateur)",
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
    noeuds_configures: int = Field(..., description="Nombre de noeuds de vérification configurés")
    noeuds_disponibles: int = Field(0, description="Nombre de noeuds joignables")
    quorum_atteint: bool = Field(False, description="Indique si le quorum minimal (2/3) est disponible")
