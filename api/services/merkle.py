"""
Racine de Merkle SHA-256 des engagements cryptographiques actifs (API Gateway).

La racine résume en 64 caractères hexadécimaux l'ensemble des engagements
actifs : deux nœuds qui publient la même racine ont exactement le même état.
Ce module ne dépend pas du store : il calcule et compare, il n'écrit rien.

Règles de calcul (elles fixent les racines déjà publiées, ne pas les modifier) :
- Feuilles : uniquement les engagements de statut 'actif', triés par
  (utilisateur_id, valeur, algorithme). L'ordre d'entrée n'a aucune influence.
- Feuille : SHA256(PREFIXE_FEUILLE + json_canonique), où json_canonique contient
  utilisateur_id, valeur et algorithme (clés triées, sans espaces, UTF-8).
- Nœud interne : SHA256(PREFIXE_NOEUD + gauche + droite), en concaténant les
  32 octets bruts de chaque enfant (jamais leur forme hexadécimale).
- Niveau impair : le dernier hash du niveau est dupliqué avant l'appariement.
- Arbre vide : RACINE_VIDE = SHA256(b"FACEIN:API:MERKLE:EMPTY").
- Une feuille unique a pour racine son propre hash.
- Deux feuilles identiques sont refusées (ErreurMerkle) : avec la duplication du
  dernier hash, [a, b, c] et [a, b, c, c] auraient sinon la même racine.

Cet arbre est DIFFÉRENT de celui des nœuds gRPC (nodes/node/merkle/tree.py) :
ce dernier inclut aussi les engagements révoqués, coupe la liste en deux
moitiés et utilise d'autres préfixes. Leurs racines ne sont pas comparables.
"""

from collections import Counter
from dataclasses import dataclass
import hashlib
import json
import re
from typing import Any, Dict, Iterable, List, Mapping, Optional

PREFIXE_FEUILLE = b"FACEIN:API:MERKLE:LEAF:"
PREFIXE_NOEUD = b"FACEIN:API:MERKLE:NODE:"
RACINE_VIDE = hashlib.sha256(b"FACEIN:API:MERKLE:EMPTY").hexdigest()

ALGORITHME_PAR_DEFAUT = "poseidon"
STATUT_ACTIF = "actif"

_RACINE_REGEX = re.compile(r"^[0-9a-f]{64}$")


class ErreurMerkle(ValueError):
    """Engagement invalide ou feuille en double : la racine ne peut pas être calculée."""


@dataclass(frozen=True)
class ResultatMerkle:
    """Racine hexadécimale (64 caractères) et nombre de feuilles de l'arbre."""

    racine: str
    nb_feuilles: int


@dataclass(frozen=True)
class ResultatConsensus:
    """Bilan de la comparaison des racines publiées par les nœuds."""

    consensus: bool
    racine_majoritaire: Optional[str]
    noeuds_concordants: List[str]
    noeuds_divergents: List[str]
    nb_noeuds: int
    quorum_atteint: bool


# =====================================================================
# Feuilles
# =====================================================================
def normaliser_engagement(engagement: Mapping[str, Any]) -> Dict[str, str]:
    """
    Ramène un engagement au format canonique {utilisateur_id, valeur, algorithme, statut}.

    Accepte aussi les noms du store mémoire (user_id, commitment). Lève
    ErreurMerkle si l'identifiant ou la valeur est vide.
    """
    if not isinstance(engagement, Mapping):
        raise ErreurMerkle("Un engagement doit être un dictionnaire.")

    utilisateur_id = str(engagement.get("utilisateur_id") or engagement.get("user_id") or "")
    valeur = str(engagement.get("valeur") or engagement.get("commitment") or "")
    algorithme = str(engagement.get("algorithme") or ALGORITHME_PAR_DEFAUT)
    statut = str(engagement.get("statut") or STATUT_ACTIF)

    if not utilisateur_id:
        raise ErreurMerkle("Engagement sans identifiant utilisateur.")
    if not valeur:
        raise ErreurMerkle(f"Engagement sans valeur pour l'utilisateur '{utilisateur_id}'.")

    return {
        "utilisateur_id": utilisateur_id,
        "valeur": valeur,
        "algorithme": algorithme,
        "statut": statut,
    }


def feuilles_actives(engagements: Iterable[Mapping[str, Any]]) -> List[Dict[str, str]]:
    """Engagements actifs normalisés, triés par (utilisateur_id, valeur, algorithme)."""
    normalises = [normaliser_engagement(e) for e in engagements]
    actifs = [e for e in normalises if e["statut"] == STATUT_ACTIF]
    return sorted(actifs, key=lambda e: (e["utilisateur_id"], e["valeur"], e["algorithme"]))


def _hash_feuille_octets(engagement: Mapping[str, str]) -> bytes:
    """Hash brut (32 octets) d'un engagement déjà normalisé."""
    canonique = json.dumps(
        {
            "utilisateur_id": engagement["utilisateur_id"],
            "valeur": engagement["valeur"],
            "algorithme": engagement["algorithme"],
        },
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    ).encode("utf-8")
    return hashlib.sha256(PREFIXE_FEUILLE + canonique).digest()


def hash_feuille(engagement: Mapping[str, Any]) -> str:
    """Hash hexadécimal de la feuille correspondant à un engagement."""
    return _hash_feuille_octets(normaliser_engagement(engagement)).hex()


def _hash_noeud(gauche: bytes, droite: bytes) -> bytes:
    """Hash brut d'un nœud interne : concaténation des octets bruts des deux enfants."""
    return hashlib.sha256(PREFIXE_NOEUD + gauche + droite).digest()


# =====================================================================
# Racine
# =====================================================================
def _racine_depuis_feuilles(hashes: List[bytes]) -> str:
    """Remonte l'arbre niveau par niveau en dupliquant le dernier hash d'un niveau impair."""
    if not hashes:
        return RACINE_VIDE
    niveau = list(hashes)
    while len(niveau) > 1:
        if len(niveau) % 2 == 1:
            niveau.append(niveau[-1])
        niveau = [_hash_noeud(niveau[i], niveau[i + 1]) for i in range(0, len(niveau), 2)]
    return niveau[0].hex()


def calculer_racine(engagements: Iterable[Mapping[str, Any]]) -> ResultatMerkle:
    """Calcule la racine de Merkle des engagements actifs (ErreurMerkle si feuille en double)."""
    hashes = [_hash_feuille_octets(e) for e in feuilles_actives(engagements)]
    if len(set(hashes)) != len(hashes):
        raise ErreurMerkle("Feuille en double : deux engagements actifs identiques.")
    return ResultatMerkle(racine=_racine_depuis_feuilles(hashes), nb_feuilles=len(hashes))


def est_racine_valide(valeur: Any) -> bool:
    """Vrai si la valeur est une racine hexadécimale minuscule de 64 caractères."""
    return isinstance(valeur, str) and _RACINE_REGEX.fullmatch(valeur) is not None


# =====================================================================
# Consensus entre nœuds
# =====================================================================
def comparer_racines(
    racines_par_noeud: Mapping[str, Optional[str]],
    racine_reference: Optional[str] = None,
    seuil_quorum: Optional[int] = None,
) -> ResultatConsensus:
    """
    Compare les racines publiées par les nœuds.

    - Racine retenue : racine_reference si elle est fournie ; sinon la racine la
      plus fréquente (égalité départagée par ordre lexicographique) ; sinon None.
    - Concordants : nœuds dont la racine est la racine retenue. Tous les autres
      sont divergents, y compris un nœud sans racine (None).
    - consensus : au moins un nœud et aucun divergent.
    - quorum_atteint : au moins un nœud et assez de concordants
      (seuil par défaut : nb_noeuds // 2 + 1).
    """
    noeuds = sorted(racines_par_noeud)
    nb_noeuds = len(noeuds)

    if racine_reference is not None:
        retenue: Optional[str] = racine_reference
    else:
        frequences = Counter(r for r in racines_par_noeud.values() if r is not None)
        if frequences:
            maximum = max(frequences.values())
            retenue = min(r for r, n in frequences.items() if n == maximum)
        else:
            retenue = None

    concordants = [
        n for n in noeuds if retenue is not None and racines_par_noeud[n] == retenue
    ]
    divergents = [n for n in noeuds if n not in concordants]
    seuil = nb_noeuds // 2 + 1 if seuil_quorum is None else seuil_quorum

    return ResultatConsensus(
        consensus=nb_noeuds >= 1 and not divergents,
        racine_majoritaire=retenue,
        noeuds_concordants=concordants,
        noeuds_divergents=divergents,
        nb_noeuds=nb_noeuds,
        quorum_atteint=nb_noeuds >= 1 and len(concordants) >= seuil,
    )
