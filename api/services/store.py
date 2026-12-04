"""
Service de stockage FaceIn.

Supporte deux backends configurables via la variable STORE_BACKEND :
- 'memory'   : stockage volatile en mémoire (CI et tests sans dépendance).
- 'postgres' : stockage persistant relationnel (PostgreSQL 16).
"""

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import json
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

logger = logging.getLogger("facein.store")


# =====================================================================
# Backend 1 : Mémoire (In-Memory)
# =====================================================================
class MemoryStore:
    """Store volatile en mémoire pour la CI et les tests rapides."""

    def __init__(self):
        self.engagements: Dict[str, Dict[str, Any]] = {}
        self.nonces: Dict[str, Dict[str, Any]] = {}
        self.users: set = set()
        self.user_emails: Dict[str, str] = {}
        self.users_by_email: Dict[str, str] = {}
        self.revoked_jtis: Dict[str, float] = {}
        self.service_authorizations: Dict[tuple, str] = {}
        self.partenaires: Dict[str, Dict[str, Any]] = {}
        self.webauthn_credentials: Dict[str, Dict[str, Any]] = {}
        self.authentication_events: List[Dict[str, Any]] = []
        # Verrou garantissant l'atomicité de la création d'un nouvel utilisateur
        self._lock = threading.Lock()

    def ping(self) -> bool:
        return True

    def close(self) -> None:
        pass

    def clear(self) -> None:
        self.engagements.clear()
        self.nonces.clear()
        self.users.clear()
        self.user_emails.clear()
        self.users_by_email.clear()
        self.revoked_jtis.clear()
        self.service_authorizations.clear()
        self.partenaires.clear()
        self.webauthn_credentials.clear()
        self.authentication_events.clear()

    def user_exists(self, user_id: str) -> bool:
        return user_id in self.users or user_id in self.engagements

    def user_exists_by_email(self, email: str) -> bool:
        return email.strip().lower() in self.users_by_email

    def get_user_email(self, user_id: str) -> Optional[str]:
        return self.user_emails.get(user_id)

    # --- Engagements ---
    def save_engagement(
        self, user_id: str, commitment: str, email: Optional[str] = None
    ) -> None:
        if email is not None:
            normalized_email = email.strip().lower()
            existing_user = self.users_by_email.get(normalized_email)
            if existing_user is not None and existing_user != user_id:
                raise ValueError("Cette adresse e-mail est déjà enregistrée.")
            previous_email = self.user_emails.get(user_id)
            if previous_email and previous_email != normalized_email:
                self.users_by_email.pop(previous_email, None)
            self.user_emails[user_id] = normalized_email
            self.users_by_email[normalized_email] = user_id
        self.users.add(user_id)
        self.engagements[user_id] = {
            "user_id": user_id,
            "commitment": commitment,
            "statut": "actif",
            "created_at": datetime.now(timezone.utc),
        }

    def create_user_with_engagement(
        self, user_id: str, commitment: str, email: Optional[str] = None
    ) -> bool:
        """
        Crée atomiquement un nouvel utilisateur et son engagement actif.

        Retourne False (sans rien modifier) si l'identifiant ou l'e-mail existe déjà.
        """
        with self._lock:
            if self.user_exists(user_id) or (
                email is not None and self.user_exists_by_email(email)
            ):
                return False
            self.save_engagement(user_id, commitment, email)
            return True

    def get_engagement(self, user_id: str) -> Optional[Dict[str, str]]:
        e = self.engagements.get(user_id)
        if e and e.get("statut") == "actif":
            return {"user_id": user_id, "commitment": e["commitment"]}
        return None

    def list_admin_users(self, limit: int = 1000) -> List[Dict[str, Any]]:
        users = []
        for user_id in self.users:
            engagement = self.engagements.get(user_id, {})
            users.append(
                {
                    "user_id": user_id,
                    "commitment": engagement.get("commitment", ""),
                    "created_at": engagement.get("created_at"),
                    "statut": engagement.get("statut", "inconnu"),
                }
            )
        users.sort(
            key=lambda item: item.get("created_at") or datetime.min.replace(tzinfo=timezone.utc),
            reverse=True,
        )
        return users[:limit]

    def record_authentication_event(
        self,
        user_id: Optional[str],
        result: str,
        reason: str,
        node: str,
        node_votes: Dict[str, bool],
    ) -> None:
        self.authentication_events.append(
            {
                "timestamp": datetime.now(timezone.utc),
                "user_id": user_id,
                "node": node,
                "result": result,
                "reason": reason,
                "node_votes": dict(node_votes),
            }
        )

    def list_authentication_events(self, limit: int = 500) -> List[Dict[str, Any]]:
        events = sorted(
            self.authentication_events,
            key=lambda item: item["timestamp"],
            reverse=True,
        )
        return [dict(event) for event in events[:limit]]

    def get_admin_weekly_stats(self) -> List[Dict[str, Any]]:
        today = datetime.now(timezone.utc).date()
        days = [today - timedelta(days=offset) for offset in range(6, -1, -1)]
        counts = {day.isoformat(): {"accepted": 0, "refused": 0} for day in days}
        for event in self.authentication_events:
            timestamp = event["timestamp"]
            if isinstance(timestamp, str):
                timestamp = datetime.fromisoformat(timestamp)
            day = timestamp.date().isoformat()
            if day in counts:
                key = "accepted" if event["result"] == "accepte" else "refused"
                counts[day][key] += 1
        return [{"day": day, **counts[day]} for day in counts]

    def get_admin_node_vote_counts(self) -> Dict[str, int]:
        counts: Dict[str, int] = {}
        for event in self.authentication_events:
            for node_id in event["node_votes"]:
                counts[node_id] = counts.get(node_id, 0) + 1
        return counts

    def get_admin_nonce_counts(self, now: Optional[float] = None) -> Dict[str, int]:
        current_time = time.time() if now is None else float(now)
        active = sum(item["expires_at"] >= current_time for item in self.nonces.values())
        expired = sum(item["expires_at"] < current_time for item in self.nonces.values())
        return {"active": active, "expired": expired}

    def revoke_engagement(self, user_id: str, reason: Optional[str] = None) -> bool:
        e = self.engagements.get(user_id)
        if e and e.get("statut") == "actif":
            e["statut"] = "revoque"
            return True
        return False

    def restore_engagement(self, user_id: str) -> bool:
        """Annule une révocation locale (compensation si la propagation échoue)."""
        e = self.engagements.get(user_id)
        if e and e.get("statut") == "revoque":
            e["statut"] = "actif"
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

    # --- Registre des sites partenaires ---
    def save_partner(
        self,
        service_id: str,
        nom: str,
        origines: List[str],
        actif: bool = True,
    ) -> Dict[str, Any]:
        now = datetime.now(timezone.utc)
        previous = self.partenaires.get(service_id)
        record = {
            "service_id": service_id,
            "nom": nom,
            "origines": list(dict.fromkeys(origines)),
            "actif": bool(actif),
            "date_creation": previous["date_creation"] if previous else now,
            "date_mise_a_jour": now,
        }
        self.partenaires[service_id] = record
        return dict(record)

    def get_partner(self, service_id: str) -> Optional[Dict[str, Any]]:
        record = self.partenaires.get(service_id)
        return dict(record) if record else None

    def list_partners(self, active_only: bool = False) -> List[Dict[str, Any]]:
        records = [
            dict(record)
            for record in self.partenaires.values()
            if not active_only or record.get("actif", True)
        ]
        return sorted(records, key=lambda item: item["service_id"])

    def delete_partner(self, service_id: str) -> bool:
        return self.partenaires.pop(service_id, None) is not None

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

    # --- Droit à l'effacement (RGPD, article 17) ---
    def delete_user(self, user_id: str) -> bool:
        """Supprime l'utilisateur et toutes ses données ; False s'il est inconnu."""
        with self._lock:
            if not self.user_exists(user_id):
                return False
            self.users.discard(user_id)
            email = self.user_emails.pop(user_id, None)
            if email:
                self.users_by_email.pop(email, None)
            self.engagements.pop(user_id, None)
            for nonce in [n for n, v in self.nonces.items() if v.get("user_id") == user_id]:
                del self.nonces[nonce]
            for cle in [k for k in self.service_authorizations if k[0] == user_id]:
                del self.service_authorizations[cle]
            for cred in [k for k, v in self.webauthn_credentials.items() if v["user_id"] == user_id]:
                del self.webauthn_credentials[cred]
            for event in self.authentication_events:
                if event["user_id"] == user_id:
                    event["user_id"] = None
            return True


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
        self._dashboard_schema_ready = False
        self._dashboard_schema_lock = threading.Lock()
        self._partner_schema_ready = False
        self._partner_schema_lock = threading.Lock()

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

    def _ensure_dashboard_schema(self) -> None:
        with self._dashboard_schema_lock:
            if self._dashboard_schema_ready:
                return
            with self.get_cursor() as cur:
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS evenements_authentification (
                        id BIGSERIAL PRIMARY KEY,
                        utilisateur_id VARCHAR(64),
                        horodatage TIMESTAMPTZ NOT NULL DEFAULT now(),
                        resultat VARCHAR(10) NOT NULL
                            CHECK (resultat IN ('accepte', 'refuse')),
                        motif TEXT NOT NULL DEFAULT '',
                        noeud VARCHAR(50) NOT NULL DEFAULT 'gateway',
                        votes JSONB NOT NULL DEFAULT '{}'::jsonb
                    );
                    CREATE INDEX IF NOT EXISTS idx_evenements_auth_horodatage
                        ON evenements_authentification(horodatage DESC);
                    CREATE INDEX IF NOT EXISTS idx_evenements_auth_utilisateur
                        ON evenements_authentification(utilisateur_id);
                    """
                )
            self._dashboard_schema_ready = True

    def _ensure_partner_schema(self) -> None:
        """Crée le registre partenaires sur un volume antérieur à la migration."""
        if self._partner_schema_ready:
            return
        with self._partner_schema_lock:
            if self._partner_schema_ready:
                return
            with self.get_cursor() as cur:
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS partenaires (
                        id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                        service_id        VARCHAR(100) NOT NULL UNIQUE,
                        nom               VARCHAR(200) NOT NULL,
                        origines          TEXT[] NOT NULL DEFAULT '{}',
                        actif             BOOLEAN NOT NULL DEFAULT true,
                        date_creation     TIMESTAMPTZ NOT NULL DEFAULT now(),
                        date_mise_a_jour TIMESTAMPTZ NOT NULL DEFAULT now()
                    );
                    CREATE INDEX IF NOT EXISTS idx_partenaires_actif
                        ON partenaires (actif);
                    """
                )
            self._partner_schema_ready = True

    def user_exists(self, user_id: str) -> bool:
        """Vérifie l'existence de l'utilisateur indépendamment de l'état de son engagement."""
        with self.get_cursor() as cur:
            cur.execute("SELECT 1 FROM utilisateurs WHERE nom = %s LIMIT 1;", (user_id,))
            return cur.fetchone() is not None

    def user_exists_by_email(self, email: str) -> bool:
        """Vérifie l'existence d'une adresse e-mail sans tenir compte de la casse."""
        with self.get_cursor() as cur:
            cur.execute(
                "SELECT 1 FROM utilisateurs WHERE lower(email) = %s LIMIT 1;",
                (email.strip().lower(),),
            )
            return cur.fetchone() is not None

    def get_user_email(self, user_id: str) -> Optional[str]:
        """Retourne l'e-mail vérifié d'un utilisateur (ou None s'il n'en a pas)."""
        with self.get_cursor() as cur:
            cur.execute(
                "SELECT email FROM utilisateurs WHERE nom = %s LIMIT 1;",
                (user_id,),
            )
            row = cur.fetchone()
            return row[0] if row else None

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
                "TRUNCATE TABLE nonces, engagements_cryptographiques, utilisateurs CASCADE;"
            )

    # --- Engagements atomiques ---
    def save_engagement(
        self, user_id: str, commitment: str, email: Optional[str] = None
    ) -> None:
        """Enregistre un engagement de façon atomique et sans race condition."""
        normalized_email = email.strip().lower() if email is not None else None
        with self.get_cursor() as cur:
            # Upsert atomique de l'utilisateur (gère les accès concurrents sans doublons)
            cur.execute(
                """
                INSERT INTO utilisateurs (nom, email)
                VALUES (%s, %s)
                ON CONFLICT (nom) DO UPDATE
                    SET email = COALESCE(EXCLUDED.email, utilisateurs.email)
                RETURNING id;
                """,
                (user_id, normalized_email),
            )
            user_uuid = cur.fetchone()[0]

            # Révocation des anciens engagements actifs dans la même transaction
            cur.execute(
                """
                UPDATE engagements_cryptographiques
                SET statut = 'revoque', date_revocation = now()
                WHERE utilisateur_id = %s AND statut = 'actif';
                """,
                (user_uuid,),
            )

            # Insertion du nouvel engagement actif
            cur.execute(
                """
                INSERT INTO engagements_cryptographiques (utilisateur_id, valeur, algorithme, statut)
                VALUES (%s, %s, 'poseidon', 'actif');
                """,
                (user_uuid, commitment),
            )

    def create_user_with_engagement(
        self, user_id: str, commitment: str, email: Optional[str] = None
    ) -> bool:
        """
        Crée atomiquement un nouvel utilisateur et son engagement actif.

        L'INSERT ... ON CONFLICT DO NOTHING s'appuie sur la contrainte UNIQUE de
        utilisateurs.nom et utilisateurs.email : en cas d'inscriptions concurrentes,
        une seule transaction crée la ligne, les autres ne modifient rien.
        Retourne False si l'identifiant ou l'adresse e-mail existe déjà.
        """
        normalized_email = email.strip().lower() if email is not None else None
        with self.get_cursor() as cur:
            cur.execute(
                """
                INSERT INTO utilisateurs (nom, email)
                VALUES (%s, %s)
                ON CONFLICT DO NOTHING
                RETURNING id;
                """,
                (user_id, normalized_email),
            )
            row = cur.fetchone()
            if row is None:
                return False
            cur.execute(
                """
                INSERT INTO engagements_cryptographiques (utilisateur_id, valeur, algorithme, statut)
                VALUES (%s, %s, 'poseidon', 'actif');
                """,
                (row[0], commitment),
            )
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

    def list_admin_users(self, limit: int = 1000) -> List[Dict[str, Any]]:
        with self.get_cursor() as cur:
            cur.execute(
                """
                SELECT u.nom, COALESCE(e.valeur, ''),
                       COALESCE(e.date_creation, u.date_inscription),
                       COALESCE(e.statut, 'inconnu')
                FROM utilisateurs u
                LEFT JOIN LATERAL (
                    SELECT valeur, statut, date_creation
                    FROM engagements_cryptographiques
                    WHERE utilisateur_id = u.id
                    ORDER BY date_creation DESC, id DESC
                    LIMIT 1
                ) e ON TRUE
                ORDER BY u.date_inscription DESC, u.nom
                LIMIT %s;
                """,
                (int(limit),),
            )
            return [
                {
                    "user_id": row[0],
                    "commitment": row[1],
                    "created_at": row[2],
                    "statut": row[3],
                }
                for row in cur.fetchall()
            ]

    def record_authentication_event(
        self,
        user_id: Optional[str],
        result: str,
        reason: str,
        node: str,
        node_votes: Dict[str, bool],
    ) -> None:
        self._ensure_dashboard_schema()
        with self.get_cursor() as cur:
            cur.execute(
                """
                INSERT INTO evenements_authentification
                    (utilisateur_id, resultat, motif, noeud, votes)
                VALUES (%s, %s, %s, %s, %s::jsonb);
                """,
                (user_id, result, reason, node, json.dumps(node_votes)),
            )

    def list_authentication_events(self, limit: int = 500) -> List[Dict[str, Any]]:
        self._ensure_dashboard_schema()
        with self.get_cursor() as cur:
            cur.execute(
                """
                SELECT horodatage, utilisateur_id, noeud, resultat, motif, votes
                FROM evenements_authentification
                ORDER BY horodatage DESC, id DESC
                LIMIT %s;
                """,
                (int(limit),),
            )
            return [
                {
                    "timestamp": row[0],
                    "user_id": row[1],
                    "node": row[2],
                    "result": row[3],
                    "reason": row[4],
                    "node_votes": row[5] or {},
                }
                for row in cur.fetchall()
            ]

    def get_admin_weekly_stats(self) -> List[Dict[str, Any]]:
        self._ensure_dashboard_schema()
        start = datetime.now(timezone.utc).replace(
            hour=0, minute=0, second=0, microsecond=0
        ) - timedelta(days=6)
        with self.get_cursor() as cur:
            cur.execute(
                """
                SELECT to_char(horodatage AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS jour,
                       COUNT(*) FILTER (WHERE resultat = 'accepte'),
                       COUNT(*) FILTER (WHERE resultat = 'refuse')
                FROM evenements_authentification
                WHERE horodatage >= %s
                GROUP BY jour
                ORDER BY jour;
                """,
                (start,),
            )
            counts = {
                row[0]: {"accepted": int(row[1]), "refused": int(row[2])}
                for row in cur.fetchall()
            }
        return [
            {
                "day": (start.date() + timedelta(days=offset)).isoformat(),
                **counts.get(
                    (start.date() + timedelta(days=offset)).isoformat(),
                    {"accepted": 0, "refused": 0},
                ),
            }
            for offset in range(7)
        ]

    def get_admin_node_vote_counts(self) -> Dict[str, int]:
        self._ensure_dashboard_schema()
        with self.get_cursor() as cur:
            cur.execute(
                """
                SELECT vote.key, COUNT(*)
                FROM evenements_authentification e,
                     LATERAL jsonb_each(e.votes) AS vote
                GROUP BY vote.key;
                """
            )
            return {str(row[0]): int(row[1]) for row in cur.fetchall()}

    def get_admin_nonce_counts(self, now: Optional[float] = None) -> Dict[str, int]:
        current_time = time.time() if now is None else float(now)
        with self.get_cursor() as cur:
            cur.execute(
                """
                SELECT COUNT(*) FILTER (WHERE expires_at >= %s),
                       COUNT(*) FILTER (WHERE expires_at < %s)
                FROM nonces;
                """,
                (current_time, current_time),
            )
            row = cur.fetchone()
            return {"active": int(row[0]), "expired": int(row[1])}

    def revoke_engagement(self, user_id: str, reason: Optional[str] = None) -> bool:
        with self.get_cursor() as cur:
            cur.execute(
                """
                UPDATE engagements_cryptographiques ec
                SET statut = 'revoque', date_revocation = now()
                FROM utilisateurs u
                WHERE ec.utilisateur_id = u.id
                  AND u.nom = %s
                  AND ec.statut = 'actif';
                """,
                (user_id,),
            )
            return cur.rowcount > 0

    def restore_engagement(self, user_id: str) -> bool:
        """Annule une révocation locale (compensation si la propagation échoue)."""
        with self.get_cursor() as cur:
            cur.execute(
                """
                UPDATE engagements_cryptographiques ec
                SET statut = 'actif', date_revocation = NULL
                FROM utilisateurs u
                WHERE ec.utilisateur_id = u.id
                  AND u.nom = %s
                  AND ec.statut = 'revoque';
                """,
                (user_id,),
            )
            return cur.rowcount > 0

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
        self._ensure_dashboard_schema()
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
            cur.execute(
                "UPDATE evenements_authentification SET utilisateur_id = NULL WHERE utilisateur_id = %s;",
                (user_id,),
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

    # --- Registre des sites partenaires ---
    def save_partner(
        self,
        service_id: str,
        nom: str,
        origines: List[str],
        actif: bool = True,
    ) -> Dict[str, Any]:
        self._ensure_partner_schema()
        with self.get_cursor() as cur:
            cur.execute(
                """
                INSERT INTO partenaires (service_id, nom, origines, actif)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (service_id) DO UPDATE
                SET nom = EXCLUDED.nom,
                    origines = EXCLUDED.origines,
                    actif = EXCLUDED.actif,
                    date_mise_a_jour = now()
                RETURNING service_id, nom, origines, actif,
                          date_creation, date_mise_a_jour;
                """,
                (service_id, nom, list(dict.fromkeys(origines)), bool(actif)),
            )
            row = cur.fetchone()
            return self._partner_row(row)

    def get_partner(self, service_id: str) -> Optional[Dict[str, Any]]:
        self._ensure_partner_schema()
        with self.get_cursor() as cur:
            cur.execute(
                """
                SELECT service_id, nom, origines, actif,
                       date_creation, date_mise_a_jour
                FROM partenaires
                WHERE service_id = %s
                LIMIT 1;
                """,
                (service_id,),
            )
            row = cur.fetchone()
            return self._partner_row(row) if row else None

    def list_partners(self, active_only: bool = False) -> List[Dict[str, Any]]:
        self._ensure_partner_schema()
        with self.get_cursor() as cur:
            requete = """
                SELECT service_id, nom, origines, actif,
                       date_creation, date_mise_a_jour
                FROM partenaires
            """
            if active_only:
                requete += " WHERE actif = true"
            requete += " ORDER BY service_id;"
            cur.execute(requete)
            return [self._partner_row(row) for row in cur.fetchall()]

    def delete_partner(self, service_id: str) -> bool:
        self._ensure_partner_schema()
        with self.get_cursor() as cur:
            cur.execute("DELETE FROM partenaires WHERE service_id = %s;", (service_id,))
            return cur.rowcount > 0

    @staticmethod
    def _partner_row(row) -> Dict[str, Any]:
        return {
            "service_id": row[0],
            "nom": row[1],
            "origines": list(row[2] or []),
            "actif": bool(row[3]),
            "date_creation": row[4],
            "date_mise_a_jour": row[5],
        }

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
                                "TRUNCATE TABLE nonces, engagements_cryptographiques, utilisateurs CASCADE;"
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


def register_new_commitment(
    user_id: str, commitment: str, email: Optional[str] = None
) -> bool:
    """Inscription atomique : False si l'identifiant ou l'e-mail est déjà enregistré."""
    return get_store().create_user_with_engagement(user_id, commitment, email)


def get_commitment(user_id: str) -> Optional[str]:
    e = get_store().get_engagement(user_id)
    return e["commitment"] if e else None


def user_exists(user_id: str) -> bool:
    return get_store().user_exists(user_id)

def user_exists_by_email(email: str) -> bool:
    return get_store().user_exists_by_email(email)


def delete_user(user_id: str) -> bool:
    """Droit à l'effacement : supprime l'utilisateur et toutes ses données."""
    return get_store().delete_user(user_id)


def save_nonce(nonce: str, user_id: str, expires_at: float) -> None:
    get_store().save_nonce(nonce, user_id, expires_at)


def verify_nonce(nonce: str, user_id: str) -> bool:
    return get_store().consume_nonce(nonce, user_id)


def save_admin_nonce_metric(nonce_digest: str, user_id: str, expires_at: float) -> None:
    get_store().save_nonce(nonce_digest, user_id, expires_at)


def consume_admin_nonce_metric(nonce_digest: str, user_id: str) -> bool:
    return get_store().consume_nonce(nonce_digest, user_id)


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


def get_user_email(user_id: str) -> Optional[str]:
    return get_store().get_user_email(user_id)


def save_partner(
    service_id: str, nom: str, origines: List[str], actif: bool = True
) -> Dict[str, Any]:
    return get_store().save_partner(service_id, nom, origines, actif)


def get_partner(service_id: str) -> Optional[Dict[str, Any]]:
    return get_store().get_partner(service_id)


def list_partners(active_only: bool = False) -> List[Dict[str, Any]]:
    return get_store().list_partners(active_only)


def delete_partner(service_id: str) -> bool:
    return get_store().delete_partner(service_id)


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
