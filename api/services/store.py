"""
Service de stockage FaceIn.

Supporte deux backends configurables via la variable STORE_BACKEND :
- 'memory'   : stockage volatile en mémoire (CI et tests sans dépendance).
- 'postgres' : stockage persistant relationnel (PostgreSQL 16).
"""

from contextlib import contextmanager
from datetime import datetime, timezone
import logging
import os
import threading
import time
from typing import Any, Dict, Generator, List, Optional

try:
    import psycopg2
    from psycopg2 import pool
except ImportError:
    psycopg2 = None
    pool = None

try:
    from services import merkle
except ImportError:
    from api.services import merkle

logger = logging.getLogger("facein.store")

# Raison tracée quand un nouvel engagement remplace l'engagement actif (save_engagement)
RAISON_REMPLACEMENT = "remplacement par un nouvel engagement"

# Création d'un engagement actif et de sa ligne 'creation' dans historique_engagements,
# en une seule requête (paramètres : uuid de l'utilisateur, valeur).
_SQL_CREATION_ENGAGEMENT = """
    WITH nouvel AS (
        INSERT INTO engagements_cryptographiques (utilisateur_id, valeur, algorithme, statut)
        VALUES (%s, %s, 'poseidon', 'actif')
        RETURNING id, utilisateur_id
    )
    INSERT INTO historique_engagements (utilisateur_id, engagement_id, action)
    SELECT utilisateur_id, id, 'creation' FROM nouvel;
"""

# --- Racines de Merkle des engagements actifs ---
MERKLE_NOEUD_ID_PAR_DEFAUT = "api-gateway"
# Clé du verrou consultatif PostgreSQL ("FACEIN" en ASCII) : sérialise les recalculs.
MERKLE_ADVISORY_LOCK_KEY = 0x46414345494E
STATUTS_NOEUD = ("actif", "hors_ligne")
LONGUEUR_MAX_NOEUD_ID = 50  # noeuds_verification.id VARCHAR(50)


def noeud_merkle_local() -> str:
    """Identifiant sous lequel l'API publie sa racine (MERKLE_NOEUD_ID, sinon 'api-gateway')."""
    return os.getenv("MERKLE_NOEUD_ID", "").strip() or MERKLE_NOEUD_ID_PAR_DEFAUT


def _verifier_noeud_id(noeud_id: str) -> None:
    if not isinstance(noeud_id, str) or not noeud_id.strip():
        raise ValueError("L'identifiant du nœud ne peut pas être vide.")
    if len(noeud_id) > LONGUEUR_MAX_NOEUD_ID:
        raise ValueError(
            f"L'identifiant du nœud dépasse {LONGUEUR_MAX_NOEUD_ID} caractères."
        )


def _verifier_racine(noeud_id: str, racine_hash: str, nb_feuilles: int) -> None:
    """Valide une racine avant toute écriture (ValueError si une entrée est invalide)."""
    _verifier_noeud_id(noeud_id)
    if not merkle.est_racine_valide(racine_hash):
        raise ValueError("La racine doit contenir 64 caractères hexadécimaux minuscules.")
    if isinstance(nb_feuilles, bool) or not isinstance(nb_feuilles, int) or nb_feuilles < 0:
        raise ValueError("Le nombre de feuilles doit être un entier positif ou nul.")


def _ligne_racine(row) -> Dict[str, Any]:
    """Convertit une ligne (id, noeud_id, racine_hash, nb_feuilles, calculee_le) en dict."""
    return {
        "id": row[0],
        "noeud_id": row[1],
        # racine_hash est un CHAR(64) : on retire un éventuel remplissage
        "racine_hash": str(row[2]).strip(),
        "nb_feuilles": int(row[3]),
        "calculee_le": row[4],
    }
# Site partenaire de démonstration (partner-demo/, servi par l'API sur le port 8000).
# Même valeur que l'insertion initiale de database/01_schema.sql.
PARTENAIRES_PAR_DEFAUT: Dict[str, Dict[str, Any]] = {
    "novapay-demo": {
        "identifiant": "novapay-demo",
        "nom": "NovaPay (démonstration)",
        "origines": ["http://localhost:8000", "http://127.0.0.1:8000"],
        "actif": True,
    },
}


# =====================================================================
# Backend 1 : Mémoire (In-Memory)
# =====================================================================
class MemoryStore:
    """Store volatile en mémoire pour la CI et les tests rapides."""

    def __init__(self):
        self.engagements: Dict[str, Dict[str, Any]] = {}
        self.nonces: Dict[str, Dict[str, Any]] = {}
        self.users: set = set()
        self.revoked_jtis: Dict[str, float] = {}
        self.service_authorizations: Dict[tuple, str] = {}
        self.webauthn_credentials: Dict[str, Dict[str, Any]] = {}
        # Équivalents de noeuds_verification et racines_merkle
        self.noeuds: Dict[str, Dict[str, Any]] = {}
        self.racines: List[Dict[str, Any]] = []
        # Équivalents de historique_engagements et listes_revocation
        self.historique_engagements: List[Dict[str, Any]] = []
        self.listes_revocation: List[Dict[str, Any]] = []
        self.partenaires: Dict[str, Dict[str, Any]] = {}
        self._charger_partenaires_par_defaut()
        # Verrou garantissant l'atomicité de la création d'un nouvel utilisateur
        self._lock = threading.Lock()

    def _charger_partenaires_par_defaut(self) -> None:
        self.partenaires = {
            k: {**v, "origines": list(v["origines"])} for k, v in PARTENAIRES_PAR_DEFAUT.items()
        }

    def ping(self) -> bool:
        return True

    def close(self) -> None:
        pass

    def clear(self) -> None:
        self.engagements.clear()
        self.nonces.clear()
        self.users.clear()
        self.revoked_jtis.clear()
        self.service_authorizations.clear()
        self.webauthn_credentials.clear()
        self.noeuds.clear()
        self.racines.clear()
        self.historique_engagements.clear()
        self.listes_revocation.clear()
        self._charger_partenaires_par_defaut()

    def user_exists(self, user_id: str) -> bool:
        return user_id in self.users or user_id in self.engagements

    # --- Engagements ---
    def _tracer(self, user_id: str, commitment: str, action: str, raison: Optional[str] = None) -> None:
        """Trace une création ou une révocation (historique_engagements, listes_revocation)."""
        maintenant = datetime.now(timezone.utc)
        self.historique_engagements.append(
            {
                "user_id": user_id,
                "commitment": commitment,
                "action": action,
                "raison": raison,
                "date_action": maintenant,
            }
        )
        if action == "revocation":
            self.listes_revocation.append(
                {"user_id": user_id, "commitment": commitment, "date_revocation": maintenant}
            )

    def save_engagement(self, user_id: str, commitment: str) -> None:
        precedent = self.engagements.get(user_id)
        if precedent and precedent.get("statut") == "actif":
            self._tracer(user_id, precedent["commitment"], "revocation", RAISON_REMPLACEMENT)
        self._tracer(user_id, commitment, "creation")
        self.users.add(user_id)
        self.engagements[user_id] = {
            "user_id": user_id,
            "commitment": commitment,
            "statut": "actif",
        }

    def create_user_with_engagement(self, user_id: str, commitment: str) -> bool:
        """
        Crée atomiquement un nouvel utilisateur et son engagement actif.

        Retourne False (sans rien modifier) si l'identifiant existe déjà.
        """
        with self._lock:
            if self.user_exists(user_id):
                return False
            self.save_engagement(user_id, commitment)
            return True

    def get_engagement(self, user_id: str) -> Optional[Dict[str, str]]:
        e = self.engagements.get(user_id)
        if e and e.get("statut") == "actif":
            return {"user_id": user_id, "commitment": e["commitment"]}
        return None

    def revoke_engagement(self, user_id: str, reason: Optional[str] = None) -> bool:
        e = self.engagements.get(user_id)
        if e and e.get("statut") == "actif":
            e["statut"] = "revoque"
            self._tracer(user_id, e["commitment"], "revocation", reason)
            return True
        return False

    # --- Nonces ---
    def save_nonce(self, nonce: str, user_id: str, expires_at: float) -> None:
        self.nonces[nonce] = {
            "user_id": user_id,
            "expires_at": float(expires_at),
        }

    def consume_nonce(
        self, nonce: str, user_id: Optional[str] = None, now: Optional[float] = None
    ) -> bool:
        current_time = time.time() if now is None else float(now)
        item = self.nonces.get(nonce)
        if not item:
            return False
        if user_id is not None and item["user_id"] != user_id:
            return False
        if item["expires_at"] < current_time:
            return False

        del self.nonces[nonce]
        return True

    def purge_expired_nonces(self, now: Optional[float] = None) -> int:
        current_time = time.time() if now is None else float(now)
        expired = [n for n, item in self.nonces.items() if item["expires_at"] < current_time]
        for n in expired:
            del self.nonces[n]
        return len(expired)

    # --- Révocation JWT & Autorisations par service ---
    def save_revoked_jti(self, jti: str, expires_at: float) -> None:
        self.revoked_jtis[jti] = float(expires_at)

    def is_jti_revoked(self, jti: str, now: Optional[float] = None) -> bool:
        exp = self.revoked_jtis.get(jti)
        if exp is None:
            return False
        current_time = time.time() if now is None else float(now)
        if exp < current_time:
            del self.revoked_jtis[jti]
            return False
        return True

    def set_service_authorization(
        self, user_id: str, service_name: str, statut: str = "actif"
    ) -> None:
        self.service_authorizations[(user_id, service_name)] = statut

    def is_service_authorized(self, user_id: str, service_name: str) -> bool:
        statut = self.service_authorizations.get((user_id, service_name))
        if statut == "revoque":
            return False
        strict = os.getenv("STRICT_SERVICE_AUTH", "false").strip().lower() in {
            "1", "true", "yes"
        }
        if strict:
            return statut == "actif"
        return True

    # --- Passkeys WebAuthn ---
    def add_webauthn_credential(
        self,
        user_id: str,
        credential_id: str,
        public_key: bytes,
        sign_count: int,
        transports: Optional[List[str]] = None,
    ) -> bool:
        """Enregistre une passkey ; False si l'identifiant existe déjà ou l'utilisateur est inconnu."""
        with self._lock:
            if not self.user_exists(user_id) or credential_id in self.webauthn_credentials:
                return False
            self.webauthn_credentials[credential_id] = {
                "user_id": user_id,
                "credential_id": credential_id,
                "public_key": bytes(public_key),
                "sign_count": int(sign_count),
                "transports": list(transports or []),
                "statut": "actif",
            }
            return True

    def get_webauthn_credentials(self, user_id: str) -> List[Dict[str, Any]]:
        return [
            dict(c)
            for c in self.webauthn_credentials.values()
            if c["user_id"] == user_id and c["statut"] == "actif"
        ]

    def update_webauthn_sign_count(self, credential_id: str, ancien: int, nouveau: int) -> bool:
        """Mise à jour conditionnelle : échoue si le compteur a changé entre-temps."""
        with self._lock:
            c = self.webauthn_credentials.get(credential_id)
            if not c or c["statut"] != "actif" or c["sign_count"] != int(ancien):
                return False
            c["sign_count"] = int(nouveau)
            return True

    # --- Sites partenaires ---
    def get_partenaire(self, identifiant: str) -> Optional[Dict[str, Any]]:
        p = self.partenaires.get(identifiant)
        if not p or not p.get("actif"):
            return None
        return {"identifiant": p["identifiant"], "nom": p["nom"], "origines": list(p["origines"])}

    def save_partenaire(
        self, identifiant: str, nom: str, origines: List[str], actif: bool = True
    ) -> None:
        self.partenaires[identifiant] = {
            "identifiant": identifiant,
            "nom": nom,
            "origines": list(origines),
            "actif": bool(actif),
        }

    # --- Droit à l'effacement (RGPD, article 17) ---
    def delete_user(self, user_id: str) -> bool:
        """Supprime l'utilisateur et toutes ses données ; False s'il est inconnu."""
        with self._lock:
            if not self.user_exists(user_id):
                return False
            self.users.discard(user_id)
            self.engagements.pop(user_id, None)
            for nonce in [n for n, v in self.nonces.items() if v.get("user_id") == user_id]:
                del self.nonces[nonce]
            for cle in [k for k in self.service_authorizations if k[0] == user_id]:
                del self.service_authorizations[cle]
            for cred in [k for k, v in self.webauthn_credentials.items() if v["user_id"] == user_id]:
                del self.webauthn_credentials[cred]
            self.historique_engagements[:] = [
                h for h in self.historique_engagements if h["user_id"] != user_id
            ]
            self.listes_revocation[:] = [
                r for r in self.listes_revocation if r["user_id"] != user_id
            ]
            return True

    # --- Racines de Merkle ---
    def lister_engagements_actifs(self) -> List[Dict[str, str]]:
        """Engagements actifs au format de services/merkle.py (utilisateur_id = nom)."""
        return [
            {
                "utilisateur_id": e["user_id"],
                "valeur": e["commitment"],
                "algorithme": merkle.ALGORITHME_PAR_DEFAUT,
                "statut": "actif",
            }
            for e in list(self.engagements.values())
            if e.get("statut") == "actif"
        ]

    def _ecrire_racine(
        self, noeud_id: str, racine_hash: str, nb_feuilles: int, adresse: Optional[str]
    ) -> Dict[str, Any]:
        """Upsert du nœud puis ajout de la racine (appelant : verrou déjà acquis)."""
        maintenant = datetime.now(timezone.utc)
        noeud = self.noeuds.get(noeud_id)
        if noeud is None:
            self.noeuds[noeud_id] = {
                "id": noeud_id,
                "adresse": adresse or "",
                "statut": "actif",
                "derniere_activite": maintenant,
            }
        else:
            noeud["derniere_activite"] = maintenant
            noeud["statut"] = "actif"
            if adresse:
                noeud["adresse"] = adresse
        ligne = {
            "id": len(self.racines) + 1,
            "noeud_id": noeud_id,
            "racine_hash": racine_hash,
            "nb_feuilles": nb_feuilles,
            "calculee_le": maintenant,
        }
        self.racines.append(ligne)
        return dict(ligne)

    def enregistrer_racine_merkle(
        self, noeud_id: str, racine_hash: str, nb_feuilles: int, adresse: Optional[str] = None
    ) -> Dict[str, Any]:
        """Enregistre la racine publiée par un nœud et met à jour son activité."""
        _verifier_racine(noeud_id, racine_hash, nb_feuilles)
        with self._lock:
            return self._ecrire_racine(noeud_id, racine_hash, nb_feuilles, adresse)

    def recalculer_racine_merkle(
        self, noeud_id: Optional[str] = None, adresse: Optional[str] = None
    ) -> Dict[str, Any]:
        """Calcule la racine des engagements actifs et l'enregistre, sous le verrou du store."""
        noeud_id = noeud_id or noeud_merkle_local()
        _verifier_noeud_id(noeud_id)
        with self._lock:
            resultat = merkle.calculer_racine(self.lister_engagements_actifs())
            _verifier_racine(noeud_id, resultat.racine, resultat.nb_feuilles)
            return self._ecrire_racine(noeud_id, resultat.racine, resultat.nb_feuilles, adresse)

    def marquer_noeud(self, noeud_id: str, statut: str) -> bool:
        """Change le statut d'un nœud ('actif' ou 'hors_ligne') ; False s'il est inconnu."""
        if statut not in STATUTS_NOEUD:
            raise ValueError(f"Statut de nœud invalide : '{statut}'")
        with self._lock:
            noeud = self.noeuds.get(noeud_id)
            if noeud is None:
                return False
            noeud["statut"] = statut
            return True

    def _derniere_racine(self, noeud_id: str) -> Optional[Dict[str, Any]]:
        lignes = [r for r in self.racines if r["noeud_id"] == noeud_id]
        if not lignes:
            return None
        return dict(max(lignes, key=lambda r: (r["calculee_le"], r["id"])))

    def get_derniere_racine(self, noeud_id: str) -> Optional[Dict[str, Any]]:
        """Racine la plus récente du nœud, ou None."""
        with self._lock:
            return self._derniere_racine(noeud_id)

    def get_dernieres_racines(
        self, inclure_hors_ligne: bool = False
    ) -> Dict[str, Optional[Dict[str, Any]]]:
        """Dernière racine de chaque nœud (actifs seulement par défaut), triés par identifiant."""
        with self._lock:
            noeuds = sorted(
                n for n, v in self.noeuds.items()
                if inclure_hors_ligne or v["statut"] == "actif"
            )
            return {n: self._derniere_racine(n) for n in noeuds}


# =====================================================================
# Backend 2 : PostgreSQL
# =====================================================================
class PostgresStore:
    """Store persistant branché sur le schéma PostgreSQL 16 de FaceIn."""

    def __init__(self, database_url: Optional[str] = None):
        if psycopg2 is None or pool is None:
            raise ImportError(
                "Le module 'psycopg2' est requis pour utiliser le backend 'postgres'."
            )
        self.database_url = database_url or os.getenv(
            "DATABASE_URL",
            "postgresql://facein_user:facein_password@localhost:5432/facein",
        )
        # ThreadedConnectionPool pour accès multithread concurrent sécurisé
        self._pool = pool.ThreadedConnectionPool(minconn=2, maxconn=20, dsn=self.database_url)

    def ping(self) -> bool:
        """Contrôle de disponibilité de la base de données au démarrage."""
        try:
            with self.get_cursor() as cur:
                cur.execute("SELECT 1;")
                row = cur.fetchone()
                return bool(row and row[0] == 1)
        except Exception as exc:
            logger.warning("Échec du contrôle de disponibilité PostgreSQL : %s", exc)
            return False

    def close(self) -> None:
        """Ferme proprement toutes les connexions du pool au shutdown."""
        if self._pool is not None:
            try:
                self._pool.closeall()
                logger.info("Pool de connexions PostgreSQL fermé avec succès.")
            except Exception as exc:
                logger.warning("Erreur lors de la fermeture du pool PostgreSQL : %s", exc)
            finally:
                self._pool = None

    @contextmanager
    def get_cursor(self) -> Generator:
        if self._pool is None:
            raise RuntimeError("Le pool de connexions PostgreSQL est fermé.")
        conn = self._pool.getconn()
        try:
            with conn:
                with conn.cursor() as cursor:
                    yield cursor
        finally:
            if self._pool is not None:
                self._pool.putconn(conn)

    def user_exists(self, user_id: str) -> bool:
        """Vérifie l'existence de l'utilisateur indépendamment de l'état de son engagement."""
        with self.get_cursor() as cur:
            cur.execute("SELECT 1 FROM utilisateurs WHERE nom = %s LIMIT 1;", (user_id,))
            return cur.fetchone() is not None

    def clear(self) -> None:
        """TRUNCATE destructeur sécurisé (autorisé uniquement si explicitement configuré pour les tests)."""
        allow_reset = os.getenv("ALLOW_DESTRUCTIVE_STORE_RESET", "false").strip().lower() in {
            "1", "true", "yes"
        }
        if not allow_reset:
            logger.warning(
                "Tentative de clear() sur PostgreSQL ignorée : ALLOW_DESTRUCTIVE_STORE_RESET n'est pas activé."
            )
            return
        with self.get_cursor() as cur:
            cur.execute(
                "TRUNCATE TABLE nonces, engagements_cryptographiques, utilisateurs, racines_merkle CASCADE;"
            )

    # --- Engagements atomiques ---
    def save_engagement(self, user_id: str, commitment: str) -> None:
        """
        Enregistre un engagement de façon atomique et sans race condition.

        L'ancien engagement actif est révoqué (raison RAISON_REMPLACEMENT) et
        chaque changement est tracé dans historique_engagements et
        listes_revocation, dans la même requête que le changement lui-même.
        """
        with self.get_cursor() as cur:
            # Upsert atomique de l'utilisateur (gère les accès concurrents sans doublons)
            cur.execute(
                """
                INSERT INTO utilisateurs (nom)
                VALUES (%s)
                ON CONFLICT (nom) DO UPDATE SET nom = EXCLUDED.nom
                RETURNING id;
                """,
                (user_id,),
            )
            user_uuid = cur.fetchone()[0]

            # Révocation (tracée) des anciens engagements actifs dans la même transaction
            cur.execute(
                """
                WITH revoques AS (
                    UPDATE engagements_cryptographiques
                    SET statut = 'revoque', date_revocation = now()
                    WHERE utilisateur_id = %s AND statut = 'actif'
                    RETURNING id, utilisateur_id
                ), historique AS (
                    INSERT INTO historique_engagements (utilisateur_id, engagement_id, action, raison)
                    SELECT utilisateur_id, id, 'revocation', %s FROM revoques
                )
                INSERT INTO listes_revocation (engagement_id)
                SELECT id FROM revoques;
                """,
                (user_uuid, RAISON_REMPLACEMENT),
            )

            # Insertion (tracée) du nouvel engagement actif
            cur.execute(_SQL_CREATION_ENGAGEMENT, (user_uuid, commitment))

    def create_user_with_engagement(self, user_id: str, commitment: str) -> bool:
        """
        Crée atomiquement un nouvel utilisateur et son engagement actif.

        L'INSERT ... ON CONFLICT DO NOTHING s'appuie sur la contrainte UNIQUE de
        utilisateurs.nom : en cas d'inscriptions concurrentes du même identifiant,
        une seule transaction crée la ligne, les autres ne modifient rien.
        Retourne False si l'identifiant existe déjà.
        """
        with self.get_cursor() as cur:
            cur.execute(
                """
                INSERT INTO utilisateurs (nom)
                VALUES (%s)
                ON CONFLICT (nom) DO NOTHING
                RETURNING id;
                """,
                (user_id,),
            )
            row = cur.fetchone()
            if row is None:
                return False
            cur.execute(_SQL_CREATION_ENGAGEMENT, (row[0], commitment))
            return True

    def get_engagement(self, user_id: str) -> Optional[Dict[str, str]]:
        with self.get_cursor() as cur:
            cur.execute(
                """
                SELECT ec.valeur
                FROM engagements_cryptographiques ec
                JOIN utilisateurs u ON u.id = ec.utilisateur_id
                WHERE u.nom = %s AND ec.statut = 'actif'
                ORDER BY ec.date_creation DESC
                LIMIT 1;
                """,
                (user_id,),
            )
            row = cur.fetchone()
            if not row:
                return None
            return {"user_id": user_id, "commitment": row[0]}

    def revoke_engagement(self, user_id: str, reason: Optional[str] = None) -> bool:
        """
        Révoque l'engagement actif et trace la révocation, avec sa raison, dans
        historique_engagements et listes_revocation (une seule requête atomique).

        cur.rowcount est le nombre de lignes ajoutées à listes_revocation, donc
        le nombre d'engagements révoqués.
        """
        with self.get_cursor() as cur:
            cur.execute(
                """
                WITH revoques AS (
                    UPDATE engagements_cryptographiques ec
                    SET statut = 'revoque', date_revocation = now()
                    FROM utilisateurs u
                    WHERE ec.utilisateur_id = u.id
                      AND u.nom = %s
                      AND ec.statut = 'actif'
                    RETURNING ec.id, ec.utilisateur_id
                ), historique AS (
                    INSERT INTO historique_engagements (utilisateur_id, engagement_id, action, raison)
                    SELECT utilisateur_id, id, 'revocation', %s FROM revoques
                )
                INSERT INTO listes_revocation (engagement_id)
                SELECT id FROM revoques;
                """,
                (user_id, reason),
            )
            return cur.rowcount > 0

    # --- Sites partenaires ---
    def get_partenaire(self, identifiant: str) -> Optional[Dict[str, Any]]:
        with self.get_cursor() as cur:
            cur.execute(
                """
                SELECT identifiant, nom, origines FROM partenaires
                WHERE identifiant = %s AND actif;
                """,
                (identifiant,),
            )
            row = cur.fetchone()
            if not row:
                return None
            return {"identifiant": row[0], "nom": row[1], "origines": list(row[2] or [])}

    def save_partenaire(
        self, identifiant: str, nom: str, origines: List[str], actif: bool = True
    ) -> None:
        with self.get_cursor() as cur:
            cur.execute(
                """
                INSERT INTO partenaires (identifiant, nom, origines, actif)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (identifiant) DO UPDATE
                SET nom = EXCLUDED.nom, origines = EXCLUDED.origines, actif = EXCLUDED.actif;
                """,
                (identifiant, nom, list(origines), bool(actif)),
            )

    # --- Droit à l'effacement (RGPD, article 17) ---
    def delete_user(self, user_id: str) -> bool:
        """
        Supprime l'utilisateur et toutes ses données en une seule transaction.

        Les tables liées par ON DELETE CASCADE (engagements, passkeys, sessions,
        appareils, autorisations) sont vidées par la suppression de l'utilisateur.
        Les autres sont traitées explicitement :
        - historique_engagements, listes_revocation, propagation_revocation : supprimés ;
        - journal_audit : conservé (chaîne de hachage) mais anonymisé.
        Retourne False si l'utilisateur est inconnu.
        """
        with self.get_cursor() as cur:
            cur.execute("SELECT id FROM utilisateurs WHERE nom = %s FOR UPDATE;", (user_id,))
            row = cur.fetchone()
            if not row:
                return False
            uid = row[0]
            cur.execute(
                """
                DELETE FROM propagation_revocation WHERE revocation_id IN (
                    SELECT lr.id FROM listes_revocation lr
                    JOIN engagements_cryptographiques ec ON ec.id = lr.engagement_id
                    WHERE ec.utilisateur_id = %s
                );
                """,
                (uid,),
            )
            cur.execute(
                """
                DELETE FROM listes_revocation WHERE engagement_id IN (
                    SELECT id FROM engagements_cryptographiques WHERE utilisateur_id = %s
                );
                """,
                (uid,),
            )
            cur.execute("DELETE FROM historique_engagements WHERE utilisateur_id = %s;", (uid,))
            cur.execute(
                "UPDATE journal_audit SET utilisateur_id = NULL WHERE utilisateur_id = %s;", (uid,)
            )
            cur.execute("DELETE FROM nonces WHERE user_id = %s;", (user_id,))
            cur.execute("DELETE FROM utilisateurs WHERE id = %s;", (uid,))
            return cur.rowcount == 1

    # --- Nonces atomiques ---
    def save_nonce(self, nonce: str, user_id: str, expires_at: float) -> None:
        with self.get_cursor() as cur:
            cur.execute(
                """
                INSERT INTO nonces (nonce, user_id, expires_at)
                VALUES (%s, %s, %s)
                ON CONFLICT (nonce) DO UPDATE
                SET user_id = EXCLUDED.user_id, expires_at = EXCLUDED.expires_at;
                """,
                (nonce, user_id, float(expires_at)),
            )

    def consume_nonce(
        self, nonce: str, user_id: Optional[str] = None, now: Optional[float] = None
    ) -> bool:
        """Consommation atomique via DELETE ... RETURNING en une seule opération SQL."""
        current_time = time.time() if now is None else float(now)
        with self.get_cursor() as cur:
            if user_id is not None:
                cur.execute(
                    """
                    DELETE FROM nonces
                    WHERE nonce = %s AND user_id = %s AND expires_at >= %s
                    RETURNING nonce;
                    """,
                    (nonce, user_id, float(current_time)),
                )
            else:
                cur.execute(
                    """
                    DELETE FROM nonces
                    WHERE nonce = %s AND expires_at >= %s
                    RETURNING nonce;
                    """,
                    (nonce, float(current_time)),
                )
            return cur.fetchone() is not None

    def purge_expired_nonces(self, now: Optional[float] = None) -> int:
        current_time = time.time() if now is None else float(now)
        with self.get_cursor() as cur:
            cur.execute(
                "DELETE FROM nonces WHERE expires_at < %s;",
                (float(current_time),),
            )
            return cur.rowcount

    # --- Révocation JWT & Autorisations par service ---
    def save_revoked_jti(self, jti: str, expires_at: float) -> None:
        with self.get_cursor() as cur:
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS tokens_revoques (
                    jti VARCHAR(255) PRIMARY KEY,
                    expires_at DOUBLE PRECISION NOT NULL
                );
                """
            )
            cur.execute(
                """
                INSERT INTO tokens_revoques (jti, expires_at)
                VALUES (%s, %s)
                ON CONFLICT (jti) DO UPDATE SET expires_at = EXCLUDED.expires_at;
                """,
                (jti, float(expires_at)),
            )

    def is_jti_revoked(self, jti: str, now: Optional[float] = None) -> bool:
        current_time = time.time() if now is None else float(now)
        with self.get_cursor() as cur:
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS tokens_revoques (
                    jti VARCHAR(255) PRIMARY KEY,
                    expires_at DOUBLE PRECISION NOT NULL
                );
                """
            )
            cur.execute(
                "SELECT expires_at FROM tokens_revoques WHERE jti = %s;",
                (jti,),
            )
            row = cur.fetchone()
            if not row:
                return False
            if float(row[0]) < current_time:
                cur.execute("DELETE FROM tokens_revoques WHERE jti = %s;", (jti,))
                return False
            return True

    def set_service_authorization(
        self, user_id: str, service_name: str, statut: str = "actif"
    ) -> None:
        if statut not in ("actif", "revoque"):
            raise ValueError(f"Statut d'autorisation invalide : '{statut}'")
        with self.get_cursor() as cur:
            cur.execute(
                """
                INSERT INTO utilisateurs (nom)
                VALUES (%s)
                ON CONFLICT (nom) DO UPDATE SET nom = EXCLUDED.nom
                RETURNING id;
                """,
                (user_id,),
            )
            user_uuid = cur.fetchone()[0]
            cur.execute(
                """
                INSERT INTO services (nom, cle_publique)
                VALUES (%s, '')
                ON CONFLICT (nom) DO UPDATE SET nom = EXCLUDED.nom
                RETURNING id;
                """,
                (service_name,),
            )
            service_uuid = cur.fetchone()[0]
            cur.execute(
                """
                INSERT INTO autorisations_service (utilisateur_id, service_id, statut)
                VALUES (%s, %s, %s)
                ON CONFLICT (utilisateur_id, service_id) DO UPDATE
                SET statut = EXCLUDED.statut;
                """,
                (user_uuid, service_uuid, statut),
            )

    def is_service_authorized(self, user_id: str, service_name: str) -> bool:
        with self.get_cursor() as cur:
            cur.execute(
                """
                SELECT a.statut
                FROM autorisations_service a
                JOIN utilisateurs u ON u.id = a.utilisateur_id
                JOIN services s ON s.id = a.service_id
                WHERE u.nom = %s AND s.nom = %s
                LIMIT 1;
                """,
                (user_id, service_name),
            )
            row = cur.fetchone()
            if row and row[0] == "revoque":
                return False
            strict = os.getenv("STRICT_SERVICE_AUTH", "false").strip().lower() in {
                "1", "true", "yes"
            }
            if strict:
                return bool(row and row[0] == "actif")
            return True

    # --- Passkeys WebAuthn ---
    def add_webauthn_credential(
        self,
        user_id: str,
        credential_id: str,
        public_key: bytes,
        sign_count: int,
        transports: Optional[List[str]] = None,
    ) -> bool:
        """Enregistre une passkey ; False si l'identifiant existe déjà ou l'utilisateur est inconnu."""
        with self.get_cursor() as cur:
            cur.execute(
                """
                INSERT INTO cles_webauthn
                    (utilisateur_id, credential_id, cle_publique, compteur, transports)
                SELECT u.id, %s, %s, %s, %s
                FROM utilisateurs u WHERE u.nom = %s
                ON CONFLICT (credential_id) DO NOTHING
                RETURNING id;
                """,
                (
                    credential_id,
                    psycopg2.Binary(bytes(public_key)),
                    int(sign_count),
                    ",".join(transports or []),
                    user_id,
                ),
            )
            return cur.fetchone() is not None

    def get_webauthn_credentials(self, user_id: str) -> List[Dict[str, Any]]:
        with self.get_cursor() as cur:
            cur.execute(
                """
                SELECT k.credential_id, k.cle_publique, k.compteur, k.transports
                FROM cles_webauthn k
                JOIN utilisateurs u ON u.id = k.utilisateur_id
                WHERE u.nom = %s AND k.statut = 'actif';
                """,
                (user_id,),
            )
            return [
                {
                    "user_id": user_id,
                    "credential_id": row[0],
                    "public_key": bytes(row[1]),
                    "sign_count": int(row[2]),
                    "transports": [t for t in (row[3] or "").split(",") if t],
                }
                for row in cur.fetchall()
            ]

    def update_webauthn_sign_count(self, credential_id: str, ancien: int, nouveau: int) -> bool:
        """Mise à jour atomique conditionnelle du compteur (détection d'usage concurrent)."""
        with self.get_cursor() as cur:
            cur.execute(
                """
                UPDATE cles_webauthn
                SET compteur = %s, derniere_utilisation = now()
                WHERE credential_id = %s AND compteur = %s AND statut = 'actif'
                RETURNING id;
                """,
                (int(nouveau), credential_id, int(ancien)),
            )
            return cur.fetchone() is not None

    # --- Racines de Merkle ---
    @staticmethod
    def _lire_engagements_actifs(cur) -> List[Dict[str, str]]:
        cur.execute(
            """
            SELECT u.nom, ec.valeur, ec.algorithme
            FROM engagements_cryptographiques ec
            JOIN utilisateurs u ON u.id = ec.utilisateur_id
            WHERE ec.statut = 'actif';
            """
        )
        return [
            {"utilisateur_id": row[0], "valeur": row[1], "algorithme": row[2], "statut": "actif"}
            for row in cur.fetchall()
        ]

    @staticmethod
    def _ecrire_racine(
        cur, noeud_id: str, racine_hash: str, nb_feuilles: int, adresse: Optional[str]
    ) -> Dict[str, Any]:
        """
        Upsert du nœud puis insertion de la racine, dans la transaction de l'appelant.

        Les horodatages utilisent clock_timestamp() et non now() : now() est l'heure
        du début de la transaction, donc antérieure à l'obtention du verrou de
        recalcul. Une racine calculée après une autre pourrait sinon recevoir un
        calculee_le plus ancien et ne jamais être vue comme la dernière.
        """
        cur.execute(
            """
            INSERT INTO noeuds_verification (id, adresse, statut, derniere_activite)
            VALUES (%s, %s, 'actif', clock_timestamp())
            ON CONFLICT (id) DO UPDATE
            SET derniere_activite = clock_timestamp(),
                statut = 'actif',
                adresse = COALESCE(NULLIF(EXCLUDED.adresse, ''), noeuds_verification.adresse);
            """,
            (noeud_id, adresse or ""),
        )
        cur.execute(
            """
            INSERT INTO racines_merkle (noeud_id, racine_hash, nb_feuilles, calculee_le)
            VALUES (%s, %s, %s, clock_timestamp())
            RETURNING id, calculee_le;
            """,
            (noeud_id, racine_hash, nb_feuilles),
        )
        row = cur.fetchone()
        return _ligne_racine((row[0], noeud_id, racine_hash, nb_feuilles, row[1]))

    def lister_engagements_actifs(self) -> List[Dict[str, str]]:
        """Engagements actifs au format de services/merkle.py (utilisateur_id = utilisateurs.nom)."""
        with self.get_cursor() as cur:
            return self._lire_engagements_actifs(cur)

    def enregistrer_racine_merkle(
        self, noeud_id: str, racine_hash: str, nb_feuilles: int, adresse: Optional[str] = None
    ) -> Dict[str, Any]:
        """Enregistre la racine publiée par un nœud et met à jour son activité (une transaction)."""
        _verifier_racine(noeud_id, racine_hash, nb_feuilles)
        with self.get_cursor() as cur:
            return self._ecrire_racine(cur, noeud_id, racine_hash, nb_feuilles, adresse)

    def recalculer_racine_merkle(
        self, noeud_id: Optional[str] = None, adresse: Optional[str] = None
    ) -> Dict[str, Any]:
        """
        Calcule et enregistre la racine des engagements actifs en une seule transaction.

        pg_advisory_xact_lock fait passer les recalculs concurrents l'un après
        l'autre : chacun lit l'état validé au moment où il obtient le verrou.
        """
        noeud_id = noeud_id or noeud_merkle_local()
        _verifier_noeud_id(noeud_id)
        with self.get_cursor() as cur:
            cur.execute("SELECT pg_advisory_xact_lock(%s);", (MERKLE_ADVISORY_LOCK_KEY,))
            resultat = merkle.calculer_racine(self._lire_engagements_actifs(cur))
            _verifier_racine(noeud_id, resultat.racine, resultat.nb_feuilles)
            return self._ecrire_racine(cur, noeud_id, resultat.racine, resultat.nb_feuilles, adresse)

    def marquer_noeud(self, noeud_id: str, statut: str) -> bool:
        """Change le statut d'un nœud ('actif' ou 'hors_ligne') ; False s'il est inconnu."""
        if statut not in STATUTS_NOEUD:
            raise ValueError(f"Statut de nœud invalide : '{statut}'")
        with self.get_cursor() as cur:
            cur.execute(
                "UPDATE noeuds_verification SET statut = %s WHERE id = %s;",
                (statut, noeud_id),
            )
            return cur.rowcount > 0

    def get_derniere_racine(self, noeud_id: str) -> Optional[Dict[str, Any]]:
        """Racine la plus récente du nœud, ou None."""
        with self.get_cursor() as cur:
            cur.execute(
                """
                SELECT id, noeud_id, racine_hash, nb_feuilles, calculee_le
                FROM racines_merkle
                WHERE noeud_id = %s
                ORDER BY calculee_le DESC, id DESC
                LIMIT 1;
                """,
                (noeud_id,),
            )
            row = cur.fetchone()
            return _ligne_racine(row) if row else None

    def get_dernieres_racines(
        self, inclure_hors_ligne: bool = False
    ) -> Dict[str, Optional[Dict[str, Any]]]:
        """Dernière racine de chaque nœud (actifs seulement par défaut), triés par identifiant."""
        with self.get_cursor() as cur:
            cur.execute(
                """
                SELECT n.id, r.id, r.racine_hash, r.nb_feuilles, r.calculee_le
                FROM noeuds_verification n
                LEFT JOIN LATERAL (
                    SELECT id, racine_hash, nb_feuilles, calculee_le
                    FROM racines_merkle
                    WHERE noeud_id = n.id
                    ORDER BY calculee_le DESC, id DESC
                    LIMIT 1
                ) r ON true
                WHERE %s OR n.statut = 'actif'
                ORDER BY n.id;
                """,
                (bool(inclure_hors_ligne),),
            )
            return {
                row[0]: (
                    _ligne_racine((row[1], row[0], row[2], row[3], row[4]))
                    if row[1] is not None
                    else None
                )
                for row in cur.fetchall()
            }


# =====================================================================
# Factory et gestion du cycle de vie
# =====================================================================
_current_store = None


def get_store():
    """Initialise et retourne le singleton du store selon STORE_BACKEND."""
    global _current_store
    if _current_store is not None:
        return _current_store

    backend = os.getenv("STORE_BACKEND", "memory").lower()
    if backend == "memory":
        _current_store = MemoryStore()
    elif backend in ("postgres", "postgresql"):
        _current_store = PostgresStore()
    else:
        raise ValueError(f"Backend de stockage non supporté : '{backend}'")

    return _current_store


def close_store() -> None:
    """Ferme proprement le store actif et ses connexions."""
    global _current_store
    if _current_store is not None:
        if hasattr(_current_store, "close"):
            _current_store.close()
        _current_store = None


def reset_store() -> None:
    """Réinitialise les données du store et libère l'instance."""
    backend = os.getenv("STORE_BACKEND", "memory").lower()
    if backend == "memory":
        if isinstance(_current_store, MemoryStore):
            _current_store.clear()
    elif backend in ("postgres", "postgresql"):
        allow_reset = os.getenv("ALLOW_DESTRUCTIVE_STORE_RESET", "false").strip().lower() in {
            "1", "true", "yes"
        }
        if allow_reset:
            db_url = os.getenv(
                "DATABASE_URL",
                "postgresql://facein_user:facein_password@localhost:5432/facein",
            )
            try:
                if psycopg2 is not None:
                    conn = psycopg2.connect(db_url)
                    with conn:
                        with conn.cursor() as cur:
                            cur.execute(
                                "TRUNCATE TABLE nonces, engagements_cryptographiques, utilisateurs, "
                                "racines_merkle CASCADE;"
                            )
                    conn.close()
            except Exception as e:
                logger.debug("Erreur lors de la purge PostgreSQL : %s", e)
        else:
            logger.info("reset_store() ignoré sur PostgreSQL (protection contre le TRUNCATE intempestif).")

    close_store()


# Fonctions de compatibilité pour les routes
def save_commitment(user_id: str, commitment: str) -> None:
    get_store().save_engagement(user_id, commitment)


def register_new_commitment(user_id: str, commitment: str) -> bool:
    """Inscription atomique : False si l'identifiant est déjà enregistré."""
    return get_store().create_user_with_engagement(user_id, commitment)


def get_commitment(user_id: str) -> Optional[str]:
    e = get_store().get_engagement(user_id)
    return e["commitment"] if e else None


def user_exists(user_id: str) -> bool:
    return get_store().user_exists(user_id)


def delete_user(user_id: str) -> bool:
    """Droit à l'effacement : supprime l'utilisateur et toutes ses données."""
    return get_store().delete_user(user_id)


def get_partenaire(identifiant: str) -> Optional[Dict[str, Any]]:
    """Site partenaire actif (identifiant, nom, origines), ou None."""
    return get_store().get_partenaire(identifiant)


def save_nonce(nonce: str, user_id: str, expires_at: float) -> None:
    get_store().save_nonce(nonce, user_id, expires_at)


def verify_nonce(nonce: str, user_id: str) -> bool:
    return get_store().consume_nonce(nonce, user_id)


def save_revoked_jti(jti: str, expires_at: float) -> None:
    get_store().save_revoked_jti(jti, expires_at)


def is_jti_revoked(jti: str) -> bool:
    return get_store().is_jti_revoked(jti)


def set_service_authorization(
    user_id: str, service_name: str, statut: str = "actif"
) -> None:
    get_store().set_service_authorization(user_id, service_name, statut)


def is_service_authorized(user_id: str, service_name: str) -> bool:
    return get_store().is_service_authorized(user_id, service_name)


def add_webauthn_credential(
    user_id: str,
    credential_id: str,
    public_key: bytes,
    sign_count: int,
    transports: Optional[List[str]] = None,
) -> bool:
    return get_store().add_webauthn_credential(
        user_id, credential_id, public_key, sign_count, transports
    )


def get_webauthn_credentials(user_id: str) -> List[Dict[str, Any]]:
    return get_store().get_webauthn_credentials(user_id)


def update_webauthn_sign_count(credential_id: str, ancien: int, nouveau: int) -> bool:
    return get_store().update_webauthn_sign_count(credential_id, ancien, nouveau)


# --- Racines de Merkle ---
def recalculer_racine_merkle(noeud_id: Optional[str] = None) -> Dict[str, Any]:
    """Recalcule et enregistre la racine des engagements actifs (nœud local par défaut)."""
    return get_store().recalculer_racine_merkle(noeud_id)


def enregistrer_racine_merkle(
    noeud_id: str, racine_hash: str, nb_feuilles: int, adresse: Optional[str] = None
) -> Dict[str, Any]:
    return get_store().enregistrer_racine_merkle(noeud_id, racine_hash, nb_feuilles, adresse)


def get_derniere_racine(noeud_id: str) -> Optional[Dict[str, Any]]:
    return get_store().get_derniere_racine(noeud_id)


def _iso(valeur: Any) -> Optional[str]:
    return valeur.isoformat() if hasattr(valeur, "isoformat") else None


def comparer_racines_noeuds() -> Dict[str, Any]:
    """
    Compare la dernière racine de chaque nœud actif à la racine de référence.

    La référence est calculée sur les engagements actifs du store, sans être
    enregistrée : un nœud en retard ou dont la racine est falsifiée diverge.
    """
    st = get_store()
    reference = merkle.calculer_racine(st.lister_engagements_actifs())
    dernieres = st.get_dernieres_racines()
    bilan = merkle.comparer_racines(
        {n: (ligne["racine_hash"] if ligne else None) for n, ligne in dernieres.items()},
        racine_reference=reference.racine,
    )
    return {
        "consensus": bilan.consensus,
        "quorum_atteint": bilan.quorum_atteint,
        "racine_reference": reference.racine,
        "nb_feuilles_reference": reference.nb_feuilles,
        "nb_noeuds": bilan.nb_noeuds,
        "noeuds_concordants": list(bilan.noeuds_concordants),
        "noeuds_divergents": list(bilan.noeuds_divergents),
        "racines": {
            n: (
                {
                    "racine_hash": ligne["racine_hash"],
                    "nb_feuilles": ligne["nb_feuilles"],
                    "calculee_le": _iso(ligne["calculee_le"]),
                }
                if ligne
                else None
            )
            for n, ligne in dernieres.items()
        },
    }
