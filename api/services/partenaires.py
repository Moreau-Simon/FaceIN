"""
Sites partenaires : résolution du service d'une session FaceIN.

Une session sans partenaire concerne l'espace FaceIN lui-même
(``SERVICE_CIBLE``). Une session ouverte par un site partenaire porte son
identifiant : le nonce (côté nœud), les défis de vie, le challenge de passkey
et l'audience du jeton sont alors liés à ce site seul.
"""

from typing import Optional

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
