"""
Formulaire de contact du site (POST /api/contact).

Le message est enregistré en base (table messages_contact) et lu par l'équipe
dans le backoffice (GET /api/admin/contact). Aucun e-mail n'est envoyé.

Protections contre l'envoi massif :
- limite de débit par client (RATE_LIMIT_CONTACT, 3 par minute par défaut).
  Derrière Tailscale Funnel, toutes les requêtes arrivent de la même adresse :
  cette limite devient alors globale ;
- plafond global de messages reçus par heure (FACEIN_CONTACT_MAX_PAR_HEURE,
  30 par défaut) ;
- champ piège « site_web » : invisible pour un visiteur, rempli par les robots.
  Le message est alors ignoré, avec la même réponse qu'un envoi réussi.

Les messages sont supprimés après FACEIN_RETENTION_CONTACT_JOURS jours
(services/retention.py).
"""

import logging
import os
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, HTTPException, Request, status

try:
    from models import ContactRequest, ContactResponse
    from services.rate_limiter import enforce_rate_limit
    from services.store import get_store
except ImportError:
    from api.models import ContactRequest, ContactResponse
    from api.services.rate_limiter import enforce_rate_limit
    from api.services.store import get_store

logger = logging.getLogger("facein.routes.contact")

router = APIRouter()

MAX_PAR_HEURE_DEFAUT = 30
REPONSE_OK = "Message reçu. L'équipe FaceIN vous répondra par e-mail."


def max_messages_par_heure() -> int:
    brut = os.getenv("FACEIN_CONTACT_MAX_PAR_HEURE", "").strip()
    try:
        return max(int(brut), 0) if brut else MAX_PAR_HEURE_DEFAUT
    except ValueError:
        return MAX_PAR_HEURE_DEFAUT


@router.post(
    "/contact",
    response_model=ContactResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Envoyer un message à l'équipe FaceIN",
)
def envoyer_message(payload: ContactRequest, request: Request) -> ContactResponse:
    enforce_rate_limit(request, endpoint_name="contact", default_max_requests=3)
    if payload.site_web.strip():
        logger.info("Message de contact ignoré (champ piège rempli).")
        return ContactResponse(message=REPONSE_OK)

    store = get_store()
    depuis = datetime.now(timezone.utc) - timedelta(hours=1)
    if store.count_contact_messages(since=depuis) >= max_messages_par_heure():
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Trop de messages reçus en ce moment. Réessayez dans une heure.",
        )
    message_id = store.save_contact_message(payload.nom, payload.email, payload.message)
    # Ni le contenu ni l'adresse ne sont journalisés.
    logger.info("Message de contact %s enregistré.", message_id)
    return ContactResponse(message=REPONSE_OK)
