"""
Configuration publique du pont FaceIN pour les sites partenaires.

Expose uniquement les informations non sensibles nécessaires au client :
origines autorisées pour postMessage et services (audiences JWT) acceptés.
La source de vérité est le registre `partenaires` en base ; les variables
d'environnement servent uniquement de bootstrap de développement.
"""

from typing import Optional

from fastapi import APIRouter, Query, Request

try:
    from models import PartnerConfigResponse
    from services.liveness import SERVICE_CIBLE as DEFAULT_SERVICE_CIBLE
    from services.rate_limiter import enforce_rate_limit
    from services import partner_registry
except ImportError:
    from api.models import PartnerConfigResponse
    from api.services.liveness import SERVICE_CIBLE as DEFAULT_SERVICE_CIBLE
    from api.services.rate_limiter import enforce_rate_limit
    from api.services import partner_registry

router = APIRouter()


@router.get(
    "/partners/config",
    response_model=PartnerConfigResponse,
    summary="Configuration publique du pont partenaire",
    description=(
        "Sans `service_id`, renvoie tous les services actifs et l'union de leurs "
        "origines. Avec `service_id`, renvoie uniquement la configuration de ce "
        "partenaire : le client popup peut alors valider l'origine de la fenêtre "
        "ouvrante pour le service demandé."
    ),
)
def partners_config(
    service_id: Optional[str] = Query(
        None, max_length=128, description="Service demandé (audience JWT)"
    ),
    request: Request = None,
) -> PartnerConfigResponse:
    if request is not None:
        enforce_rate_limit(request, endpoint_name="partners_config", default_max_requests=120)
    if isinstance(service_id, str) and service_id.strip():
        service_id = service_id.strip()
        partenaire = partner_registry.get_partner(service_id)
        autorise = bool(partenaire and partenaire.get("actif", True))
        return PartnerConfigResponse(
            service_cible_defaut=DEFAULT_SERVICE_CIBLE,
            service_id=service_id,
            service_autorise=autorise,
            service_cibles_autorisees=[service_id] if autorise else [],
            origines_partenaires=(
                partner_registry.origins_for_service(service_id) if autorise else []
            ),
        )

    return PartnerConfigResponse(
        service_cible_defaut=DEFAULT_SERVICE_CIBLE,
        service_cibles_autorisees=partner_registry.allowed_services(),
        origines_partenaires=partner_registry.all_origins(),
    )
