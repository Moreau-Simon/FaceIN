"""
Client Python du vérificateur Groth16 persistant (verificateur_groth16.cjs),
partagé par l'API et les nœuds (audit C11).

Un processus Node par processus Python, démarré à la première vérification.
Accès en série (verrou). Échec, délai dépassé ou processus mort : la preuve est
refusée et le processus est relancé à l'appel suivant. Jamais d'acceptation par
défaut.
"""

import itertools
import json
import logging
import os
import queue
import shutil
import subprocess
import threading
from typing import Any, List, Optional

logger = logging.getLogger("facein.zkp.persistant")

SCRIPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "verificateur_groth16.cjs")
DELAI_DEMARRAGE_S = 20.0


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

    def verifier(self, vk_path: str, proof: Any, public_signals: List[str], delai_s: float) -> bool:
        with self._verrou:
            if self._processus is None or self._processus.poll() is not None:
                self._demarrer()
            identifiant = next(self._ids)
            requete = {"id": identifiant, "vk": vk_path, "proof": proof, "public": [str(s) for s in public_signals]}
            try:
                self._processus.stdin.write(json.dumps(requete) + "\n")
                self._processus.stdin.flush()
                ligne = self._sorties.get(timeout=delai_s)
            except (OSError, queue.Empty) as exc:
                logger.error("Vérificateur persistant sans réponse (%s) : preuve refusée, redémarrage.", exc)
                self.arreter()
                return False
            if ligne is None:
                logger.error("Vérificateur persistant arrêté : preuve refusée, redémarrage.")
                self.arreter()
                return False
            reponse = json.loads(ligne)
            if reponse.get("id") != identifiant:
                logger.error("Réponse désynchronisée du vérificateur persistant : redémarrage.")
                self.arreter()
                return False
            if reponse.get("erreur"):
                logger.warning("Preuve refusée par le vérificateur : %s", reponse["erreur"])
            return reponse.get("ok") is True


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
