"""
Rétention des données (RGPD, minimisation et limitation de la conservation).

Purge périodique, lancée par l'API au démarrage (voir main.py) :

- événements d'authentification (identifiant, résultat, motif) : supprimés
  après FACEIN_RETENTION_EVENEMENTS_JOURS jours (90 par défaut) ;
- métadonnées de nonces expirées (empreinte SHA-256 du nonce) ;
- jetons révoqués dont l'expiration est passée (le jeton serait refusé de
  toute façon) ;
- messages du formulaire de contact : supprimés après
  FACEIN_RETENTION_CONTACT_JOURS jours (365 par défaut).

La purge tourne toutes les FACEIN_PURGE_INTERVALLE_SECONDES secondes (3600
par défaut ; 0 la désactive). Chaque instance de l'API la lance : les
suppressions sont idempotentes, deux exécutions simultanées sont sans effet
gênant.
"""

import asyncio
import logging
import os
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

try:
    from services.store import get_store
except ImportError:
    from api.services.store import get_store

logger = logging.getLogger("facein.retention")

RETENTION_EVENEMENTS_JOURS_DEFAUT = 90
RETENTION_CONTACT_JOURS_DEFAUT = 365
INTERVALLE_PURGE_SECONDES_DEFAUT = 3600


def _nombre_env(variable: str, defaut: float) -> float:
    brut = os.getenv(variable, "").strip()
    if not brut:
        return float(defaut)
    try:
        return max(float(brut), 0.0)
    except ValueError:
        logger.warning("%s invalide (%r) : valeur par défaut %s.", variable, brut, defaut)
        return float(defaut)


def retention_evenements_jours() -> float:
    return _nombre_env("FACEIN_RETENTION_EVENEMENTS_JOURS", RETENTION_EVENEMENTS_JOURS_DEFAUT)


def retention_contact_jours() -> float:
    return _nombre_env("FACEIN_RETENTION_CONTACT_JOURS", RETENTION_CONTACT_JOURS_DEFAUT)


def intervalle_purge_secondes() -> float:
    return _nombre_env("FACEIN_PURGE_INTERVALLE_SECONDES", INTERVALLE_PURGE_SECONDES_DEFAUT)


def purger_donnees_expirees(store: Any = None, maintenant: Optional[datetime] = None) -> Dict[str, int]:
    """Applique les durées de conservation ; retourne le nombre de lignes supprimées."""
    st = store if store is not None else get_store()
    instant = maintenant or datetime.now(timezone.utc)
    limite_evenements = instant - timedelta(days=retention_evenements_jours())
    bilan = {
        "evenements_authentification": st.purge_authentication_events(limite_evenements),
        "nonces": st.purge_expired_nonces(instant.timestamp()),
        "tokens_revoques": st.purge_expired_revoked_tokens(instant.timestamp()),
        "messages_contact": st.purge_contact_messages(
            instant - timedelta(days=retention_contact_jours())
        ),
    }
    if any(bilan.values()):
        logger.info("Purge de rétention : %s", bilan)
    return bilan


async def boucle_purge(arret: asyncio.Event) -> None:
    """Purge au démarrage puis à intervalle régulier, jusqu'à l'arrêt de l'API."""
    intervalle = intervalle_purge_secondes()
    if intervalle <= 0:
        logger.info("Purge de rétention désactivée (FACEIN_PURGE_INTERVALLE_SECONDES=0).")
        return
    while not arret.is_set():
        try:
            # Requêtes PostgreSQL bloquantes : hors de la boucle d'événements.
            await asyncio.to_thread(purger_donnees_expirees)
        except Exception as exc:
            logger.warning("Purge de rétention en échec (nouvel essai plus tard) : %s", exc)
        try:
            await asyncio.wait_for(arret.wait(), timeout=intervalle)
        except asyncio.TimeoutError:
            pass
