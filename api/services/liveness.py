"""
Défis de vie (liveness) liés cryptographiquement à la session FaceIN.

Architecture B (chantier 11) :
- Les défis sont DÉRIVÉS du nonce de session : HMAC(secret, utilisateur, service, nonce).
  Aucun stockage n'est nécessaire, toutes les instances de l'API obtiennent la même
  liste, et le failover entre nœuds n'a aucun effet sur les défis.
- Le nonce étant déjà un signal public de la preuve Groth16, les défis sont liés
  indirectement à la preuve : une preuve d'une autre session impose d'autres défis.
- /api/nonce renvoie la liste ordonnée des défis, leur expiration et un jeton HMAC
  qui authentifie (utilisateur, service, nonce, expiration, défis).
- /api/authenticate exige un rapport d'exécution : le serveur vérifie le jeton,
  l'expiration, la liste exacte et ORDONNÉE des défis, et la plausibilité temporelle.

LIMITE DE SÉCURITÉ (à ne pas sur-interpréter) :
le rapport est produit par le navigateur, c'est-à-dire par du JavaScript que
l'utilisateur contrôle. Ce contrôle garantit qu'un rapport ne peut être ni rejoué,
ni transposé à une autre session, un autre utilisateur ou un autre service, et qu'un
client sans module de liveness est refusé. Le rapport anti-falsification
(anti_spoof) ajoute des mesures passives (texture, profondeur, mouvement, écran)
dont le serveur vérifie la plausibilité, mais un client modifié peut les forger.
Il NE PROUVE PAS que les défis ont réellement été exécutés devant la caméra.
Seule une attestation matérielle (passkey WebAuthn avec vérification de
l'utilisateur, voir services/webauthn_service.py) apporte une garantie côté
serveur, sans que les images ne quittent l'appareil.

DÉFENSES CÔTÉ CLIENT (voir client_api/js/liveness.js et anti-spoof.js) :
- défis actifs tirés par le serveur, avec au moins un mouvement de tête ;
- landmarks et pose estimée par MediaPipe (pas de capteur de profondeur) ;
- analyse passive : texture/moiré/écran, relief estimé pendant les rotations et inclinaisons,
  micro-mouvement, continuité temporelle et ordre aléatoire.
"""

import hashlib
import hmac
import time
from typing import Any, List, Optional, Tuple

try:
    from services.challenge_secret import charger_secret, comparer, signer
except ImportError:
    from api.services.challenge_secret import charger_secret, comparer, signer

# Défis reconnus par client_api/js/liveness.js (landmarks MediaPipe).
# Trois défis distincts par session, tirés sans remise et dans un ordre
# imprévisible. Comme seuls blink et smile sont des expressions, chaque tirage
# inclut nécessairement au moins un mouvement de tête.
DEFIS_DISPONIBLES = [
    "blink",
    "turn_left",
    "turn_right",
    "smile",
    "look_up",
    "look_down",
]
NOMBRE_DEFIS = 3

# Bornes de plausibilité du rapport anti-falsification produit par le client.
# Un client modifié peut les forger : ce sont des garde-fous, pas une preuve.
ANTI_SPOOF_SCORE_MIN = 0.30
ANTI_SPOOF_FRAMES_MIN = 10
ANTI_SPOOF_ECRAN_MAX = 0.85
ANTI_SPOOF_TEXTURE_MIN = 0.15
ANTI_SPOOF_PROFONDEUR_MIN = 0.15
# Un défi yaw exige un signal de relief plus net que les gestes verticaux.
ANTI_SPOOF_PROFONDEUR_MIN_YAW = 0.20

# Service destinataire des nonces émis pour l'API Gateway (identique au
# service_cible transmis aux nœuds par services/grpc_bridge.py)
SERVICE_CIBLE = "FaceIn-Gateway"

# Bornes de plausibilité temporelle (alignées sur client_api/js/liveness.js).
# Trois défis de 12 s maximum laissent une marge dans les 120 s de vie du nonce.
DUREE_MIN_DEFI_MS = 150        # un défi réel prend au moins quelques images
DUREE_MAX_DEFI_MS = 12_000     # DUREE_MAX_DEFI_MS du frontend
DUREE_MAX_SEQUENCE_MS = 120_000  # durée de vie d'un nonce (DUREE_NONCE_SECONDES du nœud)
TAILLE_MAX_RAPPORT = 16         # nombre maximal d'entrées acceptées

DOMAINE_DERIVATION = "FaceIN-liveness-derivation-v1"
DOMAINE_JETON = "FaceIN-liveness-jeton-v1"


def _flux_aleatoire(user_id: str, service: str, nonce: str):
    """Flux d'octets déterministe : HMAC-SHA256 en mode compteur."""
    cle = charger_secret()
    compteur = 0
    while True:
        message = "|".join(
            (DOMAINE_DERIVATION, str(compteur), user_id, service, nonce.lower())
        ).encode("utf-8")
        for octet in hmac.new(cle, message, hashlib.sha256).digest():
            yield octet
        compteur += 1


def deriver_defis(user_id: str, nonce: str, service: str = SERVICE_CIBLE) -> List[str]:
    """
    Tire NOMBRE_DEFIS défis distincts et ordonnés, de façon déterministe à partir du
    nonce (tirage sans biais : rejet des octets hors plage).
    """
    restants = list(DEFIS_DISPONIBLES)
    choisis: List[str] = []
    flux = _flux_aleatoire(user_id, service, nonce)
    while len(choisis) < min(NOMBRE_DEFIS, len(DEFIS_DISPONIBLES)):
        n = len(restants)
        limite = 256 - (256 % n)
        octet = next(flux)
        if octet >= limite:
            continue
        choisis.append(restants.pop(octet % n))
    return choisis


def calculer_jeton(
    user_id: str, nonce: str, expires_at: int, defis: List[str], service: str = SERVICE_CIBLE
) -> str:
    """Jeton HMAC authentifiant le contexte complet des défis de la session."""
    return signer(
        DOMAINE_JETON, user_id, service, nonce.lower(), str(int(expires_at)), ",".join(defis)
    )


def preparer_defis(
    user_id: str, nonce: str, expires_at: int, service: str = SERVICE_CIBLE
) -> Tuple[List[str], str]:
    """Retourne (défis ordonnés, jeton) à transmettre au client avec le nonce."""
    defis = deriver_defis(user_id, nonce, service)
    return defis, calculer_jeton(user_id, nonce, expires_at, defis, service)


def verifier_rapport(
    user_id: str,
    nonce: str,
    rapport: Optional[Any],
    maintenant: Optional[float] = None,
    service: str = SERVICE_CIBLE,
) -> Tuple[bool, str]:
    """
    Vérifie le rapport de défis transmis à /authenticate.

    rapport : objet avec expires_at (int), jeton (hex), defis
              (liste de {type, debut_ms, fin_ms}) et anti_spoof
              - voir models.LivenessReport.
    Retourne (True, "") si conforme, sinon (False, raison).
    """
    if rapport is None:
        return False, "Rapport de défis de vie absent : module de liveness requis"

    instant = time.time() if maintenant is None else float(maintenant)
    expires_at = int(rapport.expires_at)

    # 1. Contexte authentifié (utilisateur, service, nonce, expiration, liste des défis)
    defis_attendus = deriver_defis(user_id, nonce, service)
    jeton_attendu = calculer_jeton(user_id, nonce, expires_at, defis_attendus, service)
    if not comparer(jeton_attendu, rapport.jeton):
        return False, "Défis de vie non associés à cette session"

    # 2. Expiration (l'horloge du serveur fait foi)
    if instant > expires_at:
        return False, "Défis de vie expirés"

    # 3. Liste exacte et ordre d'exécution
    executes = list(rapport.defis)
    if len(executes) > TAILLE_MAX_RAPPORT:
        return False, "Rapport de défis de vie trop volumineux"
    types = [d.type for d in executes]
    if sorted(types) != sorted(defis_attendus):
        return False, "Défis de vie incomplets ou non conformes"
    if types != defis_attendus:
        return False, "Défis de vie exécutés dans le mauvais ordre"

    # 4. Plausibilité temporelle (horodatages du client, contrôle de cohérence seulement)
    fin_precedente = None
    for defi in executes:
        duree = defi.fin_ms - defi.debut_ms
        if duree < DUREE_MIN_DEFI_MS or duree > DUREE_MAX_DEFI_MS:
            return False, "Durée d'exécution d'un défi de vie non plausible"
        if fin_precedente is not None and defi.debut_ms < fin_precedente:
            return False, "Chronologie des défis de vie incohérente"
        fin_precedente = defi.fin_ms
    if executes[-1].fin_ms - executes[0].debut_ms > DUREE_MAX_SEQUENCE_MS:
        return False, "Séquence de défis de vie trop longue"

    # 5. Mesures passives anti-falsification (défense en profondeur).
    #    Un client modifié peut forger ces valeurs ; le serveur vérifie au moins
    #    qu'elles sont présentes et cohérentes avec un visage réel filmé.
    anti_spoof = getattr(rapport, "anti_spoof", None)
    if anti_spoof is None:
        return (
            False,
            "Mesures anti-falsification absentes : client de test de vie obsolète",
        )
    if anti_spoof.frames < ANTI_SPOOF_FRAMES_MIN:
        return False, "Trop peu de frames analysées pour un test de vie fiable"
    if anti_spoof.score < ANTI_SPOOF_SCORE_MIN:
        return False, "Visage non naturel : falsification probable (photo ou écran)"
    if anti_spoof.ecran > ANTI_SPOOF_ECRAN_MAX:
        return False, "Écran ou support de recapture détecté devant la caméra"
    if anti_spoof.texture < ANTI_SPOOF_TEXTURE_MIN:
        return False, "Texture de peau absente : support imprimé ou écran probable"
    seuil_profondeur = (
        ANTI_SPOOF_PROFONDEUR_MIN_YAW
        if {"turn_left", "turn_right"}.intersection(types)
        else ANTI_SPOOF_PROFONDEUR_MIN
    )
    if anti_spoof.profondeur < seuil_profondeur:
        return False, "Relief facial insuffisant : photo ou écran probable"

    return True, ""
