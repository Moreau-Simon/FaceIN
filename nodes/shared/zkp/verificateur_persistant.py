"""
Client Python du vérificateur Groth16 persistant (verificateur_groth16.cjs),
partagé par l'API et les nœuds (audit C11).

Un processus Node par processus Python. Accès en série (verrou). Échec, délai
dépassé ou processus mort : la preuve est refusée et le processus est relancé à
l'appel suivant. Jamais d'acceptation par défaut.

Préchauffage : lancer Node, charger snarkjs et construire la courbe BN254 prend
plusieurs secondes, bien plus que le délai de vote du consensus (1,5 s). Fait à
la première vraie preuve, ce travail faisait échouer la première connexion après
chaque redémarrage. Les services appellent donc prechauffer_en_arriere_plan() au
démarrage : une preuve factice, toujours refusée, force ce chargement.
"""

import itertools
import json
import logging
import os
import queue
import shutil
import subprocess
import threading
import time
from typing import Any, List, Optional

logger = logging.getLogger("facein.zkp.persistant")

SCRIPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "verificateur_groth16.cjs")
DELAI_DEMARRAGE_S = 20.0
DELAI_PRECHAUFFAGE_S = 60.0

# Preuve factice bien formée (générateurs de G1 et G2 de BN254) : snarkjs
# construit la courbe et va jusqu'au couplage, puis la refuse. Elle ne peut pas
# être acceptée : les signaux publics nuls ne correspondent à aucune session.
_G1 = ["1", "2", "1"]
_G2 = [
    [
        "10857046999023057135944570762232829481370756359578518086990519993285655852781",
        "11559732032986387107991004021392285783925812861821192530917403151452391805634",
    ],
    [
        "8495653923123431417604973247489272438418190587263600148770280649306958101930",
        "4082367875863433681332203403145435568316851327593401208105741076214120093531",
    ],
    ["1", "0"],
]
PREUVE_FACTICE = {"pi_a": _G1, "pi_b": _G2, "pi_c": _G1, "protocol": "groth16", "curve": "bn128"}
SIGNAUX_FACTICES = ["0", "0", "0", "0"]


class VerificateurIndisponible(RuntimeError):
    """Node.js ou snarkjs absent : l'appelant peut revenir à la CLI snarkjs."""


class VerificateurPersistant:
    def __init__(self, script: str = SCRIPT):
        self.script = script
        self._verrou = threading.Lock()
        self._processus: Optional[subprocess.Popen] = None
        self._sorties: "queue.Queue[Optional[str]]" = queue.Queue()
        self._ids = itertools.count(1)

    def _lire(self, flux) -> None:
        for ligne in flux:
            self._sorties.put(ligne)
        self._sorties.put(None)  # fin du processus

    def _demarrer(self) -> None:
        node = shutil.which("node")
        if node is None or not os.path.isfile(self.script):
            raise VerificateurIndisponible("node ou verificateur_groth16.cjs introuvable")
        self._sorties = queue.Queue()
        self._processus = subprocess.Popen(
            [node, self.script],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
            bufsize=1,
        )
        threading.Thread(target=self._lire, args=(self._processus.stdout,), daemon=True).start()
        try:
            ligne = self._sorties.get(timeout=DELAI_DEMARRAGE_S)
        except queue.Empty:
            ligne = None
        if not ligne or not json.loads(ligne).get("pret"):
            self.arreter()
            raise VerificateurIndisponible("le vérificateur persistant n'a pas démarré (snarkjs absent ?)")
        logger.info("Vérificateur Groth16 persistant démarré (pid %s).", self._processus.pid)

    def arreter(self) -> None:
        if self._processus is not None:
            try:
                self._processus.kill()
                self._processus.wait(timeout=5)
            except Exception:  # noqa: BLE001 - arrêt au mieux
                pass
            self._processus = None

    def _echanger(self, vk_path: str, proof: Any, public_signals: List[str], delai_s: float) -> Optional[dict]:
        """Envoie une requête au processus (verrou tenu). None si pas de réponse exploitable."""
        if self._processus is None or self._processus.poll() is not None:
            self._demarrer()
        identifiant = next(self._ids)
        requete = {"id": identifiant, "vk": vk_path, "proof": proof, "public": [str(s) for s in public_signals]}
        try:
            self._processus.stdin.write(json.dumps(requete) + "\n")
            self._processus.stdin.flush()
            ligne = self._sorties.get(timeout=delai_s)
        except (OSError, queue.Empty) as exc:
            logger.error("Vérificateur persistant sans réponse (%s) : redémarrage.", exc)
            self.arreter()
            return None
        if ligne is None:
            logger.error("Vérificateur persistant arrêté : redémarrage.")
            self.arreter()
            return None
        reponse = json.loads(ligne)
        if reponse.get("id") != identifiant:
            logger.error("Réponse désynchronisée du vérificateur persistant : redémarrage.")
            self.arreter()
            return None
        return reponse

    def verifier(self, vk_path: str, proof: Any, public_signals: List[str], delai_s: float) -> bool:
        with self._verrou:
            reponse = self._echanger(vk_path, proof, public_signals, delai_s)
            if reponse is None:
                logger.error("Preuve refusée : le vérificateur persistant n'a pas tranché.")
                return False
            if reponse.get("erreur"):
                logger.warning("Preuve refusée par le vérificateur : %s", reponse["erreur"])
            return reponse.get("ok") is True

    def prechauffer(self, vk_path: str, delai_s: float = DELAI_PRECHAUFFAGE_S) -> bool:
        """
        Démarre le processus et construit la courbe avec une preuve factice.

        True si le vérificateur est prêt. Le verdict de la preuve factice est
        ignoré (il est toujours négatif). Une vraie preuve reçue pendant le
        préchauffage attend sur le verrou au lieu de lancer un second processus.
        """
        with self._verrou:
            debut = time.monotonic()
            try:
                reponse = self._echanger(vk_path, PREUVE_FACTICE, SIGNAUX_FACTICES, delai_s)
            except VerificateurIndisponible as exc:
                logger.warning("Préchauffage impossible (%s).", exc)
                return False
            if reponse is None:
                return False
            if reponse.get("ok") is True:
                # Ne doit jamais arriver : on jette le processus par prudence.
                logger.error("La preuve factice a été acceptée : vérificateur arrêté.")
                self.arreter()
                return False
            logger.info("Vérificateur Groth16 préchauffé en %.1f s.", time.monotonic() - debut)
            return True


_instance: Optional[VerificateurPersistant] = None
_verrou_instance = threading.Lock()


def instance() -> VerificateurPersistant:
    global _instance
    with _verrou_instance:
        if _instance is None:
            _instance = VerificateurPersistant()
        return _instance


def mode_persistant() -> bool:
    """FACEIN_ZKP_VERIFICATEUR=cli revient à un processus snarkjs par preuve."""
    return os.getenv("FACEIN_ZKP_VERIFICATEUR", "persistant").strip().lower() != "cli"


def prechauffer_en_arriere_plan(vk_path: str) -> Optional[threading.Thread]:
    """
    Préchauffe le vérificateur partagé dans un thread démon, sans retarder le
    démarrage du service. None si le mode persistant est désactivé.
    """
    if not mode_persistant():
        return None
    fil = threading.Thread(
        target=instance().prechauffer,
        args=(vk_path,),
        name="prechauffage-groth16",
        daemon=True,
    )
    fil.start()
    return fil
