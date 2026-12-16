"""
Racine de Merkle des engagements actifs et consensus entre nœuds.

- declencher_recalcul_merkle(contexte) : recalcule et enregistre la racine de
  l'API après chaque changement d'engagement (inscription, révocation,
  suppression de compte). Non bloquant : un échec est journalisé, jamais
  renvoyé au client, car la racine est un contrôle a posteriori.
- GET /api/merkle/consensus : compare la dernière racine de chaque nœud actif
  à la racine de référence calculée sur le store (services/merkle.py).
"""

import logging
from typing import Any, Dict, Optional

from fastapi import APIRouter, HTTPException, Request, status

try:
    from models import MerkleConsensusResponse
    from services.rate_limiter import enforce_rate_limit
    from services.store import comparer_racines_noeuds, recalculer_racine_merkle
except ImportError:
    from api.models import MerkleConsensusResponse
    from api.services.rate_limiter import enforce_rate_limit
    from api.services.store import comparer_racines_noeuds, recalculer_racine_merkle

logger = logging.getLogger("facein.routes.merkle")

router = APIRouter()


def declencher_recalcul_merkle(contexte: str) -> Optional[Dict[str, Any]]:
    """Recalcule la racine de l'API ; retourne la ligne enregistrée, ou None en cas d'échec."""
    try:
        ligne = recalculer_racine_merkle()
    except Exception as exc:
        logger.warning(
            "Erreur non bloquante lors du recalcul de la racine Merkle (%s) : %s",
            contexte,
            type(exc).__name__,
        )
        return None
    logger.info(
        "Racine Merkle recalculée (%s) : %s... sur %d engagement(s) actif(s)",
        contexte,
        ligne["racine_hash"][:12],
        ligne["nb_feuilles"],
    )
    return ligne


@router.get(
    "/merkle/consensus",
    response_model=MerkleConsensusResponse,
    summary="Consensus des racines de Merkle entre nœuds",
    description=(
        "Compare la dernière racine publiée par chaque nœud actif à la racine "
        "calculée sur les engagements actifs. Répond 200 même en cas de divergence."
    ),
)
def merkle_consensus(request: Request = None) -> MerkleConsensusResponse:
    if request is not None:
        enforce_rate_limit(request, endpoint_name="merkle", default_max_requests=30)

    try:
        resultat = comparer_racines_noeuds()
    except Exception as exc:
        logger.error("Comparaison des racines Merkle impossible : %s", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Stockage indisponible.",
        )

    if not resultat["consensus"]:
        logger.warning(
            "Divergence des racines Merkle : %d nœud(s) divergent(s) sur %d (%s).",
            len(resultat["noeuds_divergents"]),
            resultat["nb_noeuds"],
            ", ".join(resultat["noeuds_divergents"]) or "aucun nœud actif",
        )

    return MerkleConsensusResponse(**resultat)
