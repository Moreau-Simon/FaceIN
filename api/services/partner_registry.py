"""
Registre des sites partenaires autorisés à utiliser FaceIN.

Source de vérité : table PostgreSQL `partenaires` (service_id, nom, origines,
actif). Les variables d'environnement `SERVICE_CIBLES_AUTORISEES` et
`PARTNER_ORIGINS` restent un bootstrap de développement : elles complètent le
registre uniquement pour les services/origines absents de la base. Ajouter un
partenaire en production se fait donc via l'API admin, sans redéploiement ni
modification de fichier.

Toutes les lectures échouent en mode fermé : si la base est indisponible et
qu'aucun bootstrap n'est configuré, le service est refusé.
"""

import logging
import os
from typing import Any, Dict, List, Optional
from urllib.parse import urlsplit

try:
    from services import store as _store
except ImportError:  # pragma: no cover - exécution en package `api.*`
    from api.services import store as _store

logger = logging.getLogger("facein.partner_registry")

_DEFAULT_SERVICES = "facein-web,novapay-demo"
_DEFAULT_ORIGINS = "http://localhost:3001,http://127.0.0.1:3001"


def _env_list(name: str, default: str) -> List[str]:
    return [item.strip() for item in os.getenv(name, default).split(",") if item.strip()]


def normalize_origin(origine: str) -> str:
    """Normalise une origine (schéma + hôte + port, sans chemin ni slash final)."""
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
    return f"{parts.scheme}://{parts.hostname.lower()}{port}"


def env_services() -> List[str]:
    return _env_list("SERVICE_CIBLES_AUTORISEES", _DEFAULT_SERVICES)


def env_origins() -> List[str]:
    origines = []
    for origine in _env_list("PARTNER_ORIGINS", _DEFAULT_ORIGINS):
        try:
            normalisee = normalize_origin(origine)
        except ValueError:
            logger.warning("Origine partenaire ignorée car invalide : %r", origine)
            continue
        if normalisee not in origines:
            origines.append(normalisee)
    return origines


def _partner_db(service_id: str) -> Optional[Dict[str, Any]]:
    try:
        return _store.get_partner(service_id)
    except Exception as exc:  # table absente, base indisponible…
        logger.warning("Lecture du registre partenaires impossible : %s", exc)
        return None


def _list_db(active_only: bool = False) -> List[Dict[str, Any]]:
    try:
        return _store.list_partners(active_only=active_only)
    except Exception as exc:
        logger.warning("Liste du registre partenaires indisponible : %s", exc)
        return []


def get_partner(service_id: str) -> Optional[Dict[str, Any]]:
    """Retourne le partenaire effectif (base prioritaire, puis bootstrap env)."""
    service_id = (service_id or "").strip()
    if not service_id:
        return None

    record = _partner_db(service_id)
    if record is not None:
        record["source"] = "db"
        return record

    if service_id in env_services():
        return {
            "service_id": service_id,
            "nom": service_id,
            "origines": env_origins(),
            "actif": True,
            "source": "env",
        }
    return None


def is_service_allowed(service_id: str) -> bool:
    partenaire = get_partner(service_id)
    return bool(partenaire and partenaire.get("actif", True))


def list_partners(active_only: bool = False) -> List[Dict[str, Any]]:
    """Fusionne le registre base et le bootstrap env, sans doublon."""
    fusion: Dict[str, Dict[str, Any]] = {}
    # On charge toujours toutes les entrées de la base, y compris inactives :
    # une désactivation en base ne doit jamais être annulée par le bootstrap env.
    for record in _list_db(active_only=False):
        fusion[record["service_id"]] = {**record, "source": "db"}

    for service_id in env_services():
        if service_id in fusion:
            continue
        fusion[service_id] = {
            "service_id": service_id,
            "nom": service_id,
            "origines": env_origins(),
            "actif": True,
            "source": "env",
        }

    partenaires = list(fusion.values())
    if active_only:
        partenaires = [p for p in partenaires if p.get("actif", True)]
    return sorted(partenaires, key=lambda item: item["service_id"])


def allowed_services() -> List[str]:
    return [p["service_id"] for p in list_partners(active_only=True)]


def origins_for_service(service_id: str) -> List[str]:
    partenaire = get_partner(service_id)
    if not partenaire or not partenaire.get("actif", True):
        return []
    origines = []
    for origine in partenaire.get("origines") or []:
        try:
            normalisee = normalize_origin(origine)
        except ValueError:
            logger.warning("Origine enregistrée invalide ignorée : %r", origine)
            continue
        if normalisee not in origines:
            origines.append(normalisee)
    return origines


def all_origins() -> List[str]:
    origines: List[str] = []
    for partenaire in list_partners(active_only=True):
        for origine in partenaire.get("origines") or []:
            try:
                normalisee = normalize_origin(origine)
            except ValueError:
                continue
            if normalisee not in origines:
                origines.append(normalisee)
    return origines


def is_origin_allowed(origine: str, service_id: Optional[str] = None) -> bool:
    try:
        normalisee = normalize_origin(origine)
    except ValueError:
        return False
    if service_id:
        return normalisee in origins_for_service(service_id)
    return normalisee in all_origins()


def upsert_partner(
    service_id: str,
    nom: str,
    origines: List[str],
    actif: bool = True,
) -> Dict[str, Any]:
    """Crée ou met à jour un partenaire. Lève ValueError si données invalides."""
    service_id = (service_id or "").strip()
    nom = (nom or "").strip()
    if not service_id:
        raise ValueError("service_id requis.")
    if not nom:
        raise ValueError("nom requis.")

    if isinstance(origines, str):
        origines = [origines]

    origines_normalisees: List[str] = []
    for origine in origines or []:
        normalisee = normalize_origin(origine)
        if normalisee not in origines_normalisees:
            origines_normalisees.append(normalisee)

    record = _store.save_partner(service_id, nom, origines_normalisees, actif)
    record["source"] = "db"
    return record


def delete_partner(service_id: str) -> bool:
    return _store.delete_partner(service_id)
