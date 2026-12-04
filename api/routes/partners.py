"""
Configuration publique du pont FaceIN pour les sites partenaires.

Expose uniquement les informations non sensibles nécessaires au client :
origines autorisées pour postMessage et services (audiences JWT) acceptés.
"""

import os

from fastapi import APIRouter

try:
    from models import PartnerConfigResponse
    from services.liveness import SERVICE_CIBLE as DEFAULT_SERVICE_CIBLE
except ImportError:
    from api.models import PartnerConfigResponse
    from api.services.liveness import SERVICE_CIBLE as DEFAULT_SERVICE_CIBLE

router = APIRouter()


def _liste_env(name: str, default: str) -> list[str]:
    return [item.strip() for item in os.getenv(name, default).split(",") if item.strip()]


@router.get(
    "/partners/config",
    response_model=PartnerConfigResponse,
    summary="Configuration publique du pont partenaire",
)
def partners_config() -> PartnerConfigResponse:
    return PartnerConfigResponse(
        service_cible_defaut=DEFAULT_SERVICE_CIBLE,
        service_cibles_autorisees=_liste_env("SERVICE_CIBLES_AUTORISEES", "facein-web,novapay-demo"),
        origines_partenaires=_liste_env(
            "PARTNER_ORIGINS",
            "http://localhost:3001,http://127.0.0.1:3001,http://localhost:8000,http://127.0.0.1:8000",
        ),
    )
