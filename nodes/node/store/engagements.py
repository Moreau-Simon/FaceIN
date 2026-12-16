"""
Gestionnaire de stockage persistant pour les engagements cryptographiques (commitments).

Conserve les engagements calculés (hachage Poseidon du vecteur biométrique de référence)
associés à chaque identifiant utilisateur sur les nœuds de vérification.

Caractéristiques :
- Thread-safe pour les accès concurrents gRPC.
- Persistance atomique sur disque (écriture temporaire + os.replace pour éviter la corruption).
- Prise en charge des statuts (actif / révoqué) et de l'horodatage.
- Idempotence face aux messages reçus en double ou désordonnés.
- Résistant aux redémarrages et arrêts intempestifs.

Effacement (RGPD) : un engagement est dérivé du vecteur biométrique, c'est une
donnée pseudonymisée. À la révocation, sa valeur est effacée ; il ne reste
qu'une trace (identifiant, statut, version, empreinte SHA-256 de l'ancienne
valeur) qui empêche une copie périmée d'un pair de le réactiver. Cette trace
est elle-même supprimée après ENGAGEMENTS_RETENTION_REVOCATION_JOURS jours
(90 par défaut) : un nœud resté hors ligne plus longtemps doit être
réinitialisé, pas resynchronisé.
"""

import hashlib
import json
import logging
import os
import tempfile
import threading
import time
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)

DEFAULT_PERSISTENCE_PATH = "/app/data/engagements.json"
RETENTION_REVOCATION_JOURS_DEFAUT = 90


def empreinte_engagement(commitment: str) -> str:
    """Empreinte SHA-256 d'un engagement : permet de le reconnaître sans le garder."""
    return hashlib.sha256(str(commitment).encode("utf-8")).hexdigest()


def _retention_revocation_secondes() -> float:
    brut = os.getenv(
        "ENGAGEMENTS_RETENTION_REVOCATION_JOURS", str(RETENTION_REVOCATION_JOURS_DEFAUT)
    )
    try:
        jours = float(brut)
    except ValueError:
        jours = RETENTION_REVOCATION_JOURS_DEFAUT
    return max(jours, 0.0) * 86400.0


class EngagementsStore:
    """Magasin thread-safe et persistant pour les engagements cryptographiques."""

    def __init__(self, persistence_file: Optional[str] = None) -> None:
        """Initialise le magasin d'engagements et charge les données persistantes."""
        self._engagements: Dict[str, Dict[str, Any]] = {}
        self._lock = threading.Lock()
        self._file = persistence_file or os.getenv(
            "ENGAGEMENTS_STORE_FILE", DEFAULT_PERSISTENCE_PATH
        )
        self._load()

    def _load(self) -> None:
        """Charge les engagements depuis le fichier JSON persistant si présent."""
        if self._file and os.path.exists(self._file):
            try:
                with open(self._file, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    if isinstance(data, dict):
                        for k, v in data.items():
                            user_id = str(k)
                            # Rétrocompatibilité : prise en charge format chaîne ou dictionnaire
                            if isinstance(v, str):
                                self._engagements[user_id] = {
                                    "commitment": v,
                                    "statut": "actif",
                                    "updated_at": 0.0,
                                    "version": 1,
                                }
                            elif isinstance(v, dict) and "commitment" in v:
                                self._engagements[user_id] = {
                                    "commitment": str(v["commitment"]),
                                    "statut": str(v.get("statut", "actif")),
                                    "updated_at": float(v.get("updated_at", 0.0)),
                                    "version": int(v.get("version", 1)),
                                    "raison": v.get("raison", ""),
                                }
                                if v.get("empreinte"):
                                    self._engagements[user_id]["empreinte"] = str(v["empreinte"])
                        logger.info(
                            "Engagements chargés depuis %s (%d entrées)",
                            self._file,
                            len(self._engagements),
                        )
                # Fichier écrit par une version qui gardait la valeur des
                # engagements révoqués : on l'efface du disque dès le démarrage.
                modifie = False
                for entree in self._engagements.values():
                    modifie |= self._effacer_valeur_si_revoque(entree)
                modifie |= self._purger_revocations_expirees() > 0
                if modifie:
                    self._persist()
            except Exception as e:
                logger.warning(
                    "Impossible de charger les engagements depuis %s : %s",
                    self._file,
                    e,
                )

    def _persist(self) -> None:
        """Sauvegarde les engagements sur disque de manière atomique."""
        if not self._file:
            return

        try:
            parent_dir = os.path.dirname(os.path.abspath(self._file))
            if parent_dir:
                os.makedirs(parent_dir, exist_ok=True)

            # Écriture dans un fichier temporaire dans le même répertoire puis remplacement atomique
            tmp_fd, tmp_path = tempfile.mkstemp(
                dir=parent_dir, prefix="engagements_", suffix=".tmp"
            )
            with os.fdopen(tmp_fd, "w", encoding="utf-8") as f:
                json.dump(self._engagements, f, indent=2)

            os.replace(tmp_path, self._file)
        except Exception as e:
            logger.warning(
                "Impossible de persister les engagements dans %s : %s",
                self._file,
                e,
            )
            if "tmp_path" in locals() and os.path.exists(tmp_path):
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass

    @staticmethod
    def _effacer_valeur_si_revoque(entree: Dict[str, Any]) -> bool:
        """Remplace la valeur d'un engagement révoqué par son empreinte."""
        if entree.get("statut") != "revoque" or not entree.get("commitment"):
            return False
        entree["empreinte"] = empreinte_engagement(entree["commitment"])
        entree["commitment"] = ""
        return True

    def _purger_revocations_expirees(self, now: Optional[float] = None) -> int:
        """Supprime les traces de révocation plus anciennes que la rétention (verrou tenu)."""
        limite = (time.time() if now is None else float(now)) - _retention_revocation_secondes()
        expirees = [
            uid
            for uid, entree in self._engagements.items()
            if entree.get("statut") == "revoque" and float(entree.get("updated_at", 0.0)) < limite
        ]
        for uid in expirees:
            del self._engagements[uid]
        return len(expirees)

    def purger_revocations(self, now: Optional[float] = None) -> int:
        """Supprime les traces de révocation expirées et persiste le résultat."""
        with self._lock:
            nb = self._purger_revocations_expirees(now)
            if nb:
                self._persist()
                logger.info("%d trace(s) de révocation expirée(s) supprimée(s).", nb)
            return nb

    def save(
        self,
        user_id: str,
        commitment: str,
        timestamp: Optional[float] = None,
        version: Optional[int] = None,
    ) -> None:
        """Enregistre ou met à jour l'engagement pour un utilisateur (idempotent)."""
        now = time.time() if timestamp is None else float(timestamp)
        with self._lock:
            current = self._engagements.get(user_id)
            if current and current.get("updated_at", 0.0) > now:
                logger.info(
                    "Mise à jour ignorée pour '%s' : version plus récente déjà présente.",
                    user_id,
                )
                return

            new_version = (
                (current.get("version", 0) + 1)
                if current and version is None
                else (int(version) if version is not None else 1)
            )

            self._engagements[user_id] = {
                "commitment": str(commitment),
                "statut": "actif",
                "updated_at": now,
                "version": new_version,
            }
            self._persist()

    def revoke(
        self,
        user_id: str,
        raison: str = "",
        timestamp: Optional[float] = None,
    ) -> bool:
        """Révoque un engagement existant de façon idempotente.

        Si l'utilisateur n'est pas encore présent localement (ex. nœud ayant manqué
        l'inscription), crée tout de même une entrée marquée ``revoque`` afin
        d'empêcher toute résurrection lors d'une synchronisation ultérieure.
        """
        now = time.time() if timestamp is None else float(timestamp)
        with self._lock:
            current = self._engagements.get(user_id)
            if not current:
                self._engagements[user_id] = {
                    "commitment": "",
                    "statut": "revoque",
                    "raison": str(raison),
                    "updated_at": now,
                    "version": 1,
                }
                self._persist()
                return False

            if current.get("statut") == "revoque":
                return True

            current["statut"] = "revoque"
            current["raison"] = str(raison)
            current["updated_at"] = max(now, float(current.get("updated_at", 0.0)))
            current["version"] = current.get("version", 1) + 1
            # Effacement réel : la valeur dérivée du biométrique ne reste pas
            # sur le nœud, seule son empreinte sert à bloquer une résurrection.
            self._effacer_valeur_si_revoque(current)
            self._purger_revocations_expirees()
            self._persist()
            return True

    def last_revocation_timestamp(self) -> int:
        """Retourne le timestamp Unix (ms) de la dernière révocation connue (0 si aucune)."""
        with self._lock:
            ts_max = 0.0
            for v in self._engagements.values():
                if v.get("statut") == "revoque":
                    ts_max = max(ts_max, float(v.get("updated_at", 0.0)))
            return int(ts_max * 1000) if ts_max > 0 else 0

    def last_update_timestamp(self) -> int:
        """Retourne le timestamp Unix (ms) de la dernière mise à jour du store."""
        with self._lock:
            ts_max = 0.0
            for v in self._engagements.values():
                ts_max = max(ts_max, float(v.get("updated_at", 0.0)))
            return int(ts_max * 1000) if ts_max > 0 else 0

    def get(self, user_id: str) -> Optional[str]:
        """Retourne l'engagement actif de l'utilisateur s'il existe et n'est pas révoqué."""
        with self._lock:
            item = self._engagements.get(user_id)
            if item and item.get("statut") == "actif":
                return item["commitment"]
            return None

    def exists(self, user_id: str) -> bool:
        """Vérifie si un engagement actif existe pour cet utilisateur."""
        with self._lock:
            item = self._engagements.get(user_id)
            return bool(item and item.get("statut") == "actif")

    def all(self) -> Dict[str, str]:
        """Retourne une copie de tous les engagements ACTIFS sous forme {user_id: commitment}."""
        with self._lock:
            return {
                k: v["commitment"]
                for k, v in self._engagements.items()
                if v.get("statut") == "actif"
            }

    def all_entries(self) -> Dict[str, Dict[str, Any]]:
        """Retourne une copie intégrale de toutes les entrées (actives et révoquées)."""
        with self._lock:
            return {k: dict(v) for k, v in self._engagements.items()}

    def count(self) -> int:
        """Retourne le nombre d'engagements actifs stockés."""
        with self._lock:
            return sum(
                1 for v in self._engagements.values() if v.get("statut") == "actif"
            )

    def sync_batch(self, entries: List[Dict[str, Any]]) -> int:
        """Synchronise un lot d'engagements (rattrapage de nœud) de façon idempotente.

        Garantit qu'un engagement révoqué ne peut jamais réapparaître comme ``actif``
        à cause d'une ancienne copie (anti-résurrection).
        """
        nb_updates = 0
        limite_revocation = time.time() - _retention_revocation_secondes()
        with self._lock:
            for entry in entries:
                uid = str(entry.get("utilisateur_id") or entry.get("user_id"))
                comm = str(entry.get("commitment") or entry.get("valeur", ""))
                statut = str(entry.get("statut", "actif"))
                ts = float(entry.get("updated_at") or entry.get("timestamp") or time.time())
                ver = int(entry.get("version", 1))

                # Trace de révocation déjà purgée ici : un pair en retard ne la
                # réintroduit pas.
                if statut == "revoque" and ts < limite_revocation:
                    continue

                current = self._engagements.get(uid)
                if current:
                    # Anti-résurrection : une copie active d'un engagement révoqué
                    # (même valeur, reconnue par son empreinte) est ignorée.
                    if current.get("statut") == "revoque" and statut == "actif":
                        empreinte = current.get("empreinte")
                        if empreinte and empreinte == empreinte_engagement(comm):
                            continue
                        if not empreinte and (
                            not current.get("commitment") or current.get("commitment") == comm
                        ):
                            continue
                        if ver <= int(current.get("version", 1)):
                            continue

                    # Une révocation gagne sur un actif de même ou plus petite version
                    if statut == "revoque" and current.get("statut") == "actif":
                        pass
                    elif int(current.get("version", 1)) > ver:
                        continue
                    elif int(current.get("version", 1)) == ver and float(current.get("updated_at", 0.0)) >= ts:
                        continue

                nouvelle = {
                    "commitment": comm,
                    "statut": statut,
                    "updated_at": ts,
                    "version": ver,
                    "raison": entry.get("raison", ""),
                }
                # Une révocation reçue d'un pair (ancienne version qui envoie
                # encore la valeur) n'est jamais stockée en clair ici.
                if statut == "revoque" and not comm and current:
                    if current.get("empreinte"):
                        nouvelle["empreinte"] = current["empreinte"]
                    elif current.get("commitment"):
                        nouvelle["empreinte"] = empreinte_engagement(current["commitment"])
                self._effacer_valeur_si_revoque(nouvelle)
                self._engagements[uid] = nouvelle
                nb_updates += 1

            if nb_updates > 0:
                self._persist()

        return nb_updates
