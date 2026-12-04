"""
Sites partenaires : résolution du service d'une session FaceIN.

Une session sans partenaire concerne l'espace FaceIN lui-même
(``SERVICE_CIBLE``). Une session ouverte par un site partenaire porte son
identifiant : le nonce (côté nœud), les défis de vie, le challenge de passkey
et l'audience du jeton sont alors liés à ce site seul.
"""

from typing import List, Optional
from urllib.parse import urlsplit

try:
    from models import validate_partenaire_id
    from services.liveness import SERVICE_CIBLE
    from services.store import get_partenaire
except ImportError:
    from api.models import validate_partenaire_id
    from api.services.liveness import SERVICE_CIBLE
    from api.services.store import get_partenaire


class PartenaireInconnu(LookupError):
    """Identifiant de site partenaire absent ou désactivé."""


def resoudre_service(identifiant: Optional[str]) -> str:
    """
    Retourne le service de la session.

    - ``None`` ou vide : espace FaceIN (``SERVICE_CIBLE``) ;
    - sinon l'identifiant du partenaire, s'il est valide et actif.

    Lève ValueError (format invalide) ou PartenaireInconnu (non déclaré ou inactif).
    """
    if identifiant is None or not identifiant.strip():
        return SERVICE_CIBLE
    identifiant = validate_partenaire_id(identifiant)
    if get_partenaire(identifiant) is None:
        raise PartenaireInconnu(identifiant)
    return identifiant


def est_partenaire(service: str) -> bool:
    """True si le service désigne un site partenaire (et non l'espace FaceIN)."""
    return service != SERVICE_CIBLE


def normaliser_origine(origine: str) -> str:
    """
    Normalise une origine déclarée par un site partenaire : schéma + hôte + port,
    sans chemin, requête ni fragment (« https://shop.example:8443 »).

    Lève ValueError si l'origine n'est pas une origine http(s) valide.
    """
    valeur = (origine or "").strip()
    if not valeur:
        raise ValueError("Origine vide.")
    parts = urlsplit(valeur)
    if parts.scheme not in ("http", "https"):
        raise ValueError("L'origine doit utiliser http ou https.")
    if not parts.hostname:
        raise ValueError("Origine sans hôte.")
    if parts.path not in ("", "/") or parts.query or parts.fragment:
        raise ValueError("Une origine ne doit contenir ni chemin, ni query, ni fragment.")
    port = f":{parts.port}" if parts.port else ""
    hote = parts.hostname.lower()
    if ":" in hote:
        # Adresse IPv6 : urlsplit retire les crochets, obligatoires dans une
        # origine (sinon « http://::1:8080 » ne correspond jamais au navigateur).
        hote = f"[{hote}]"
    return f"{parts.scheme}://{hote}{port}"


def normaliser_origines(origines: List[str]) -> List[str]:
    """Normalise une liste d'origines en supprimant les doublons (ordre conservé)."""
    resultat: List[str] = []
    for origine in origines:
        normalisee = normaliser_origine(origine)
        if normalisee not in resultat:
            resultat.append(normalisee)
    return resultat
