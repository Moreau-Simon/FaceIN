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

# Remise à zéro des tests (clear() et reset_store(), si ALLOW_DESTRUCTIVE_STORE_RESET).
# Mêmes données que MemoryStore.clear() : noeuds_verification compris, sinon un
# nœud de test resterait actif sans racine et fausserait le consensus suivant.
# CASCADE vide aussi les tables qui en dépendent (historique, révocations, propagation).
_SQL_REMISE_A_ZERO = (
    "TRUNCATE TABLE nonces, engagements_cryptographiques, utilisateurs, "
    "racines_merkle, noeuds_verification, messages_contact CASCADE;"
)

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


def _horodatage_unix(valeur: Optional[float]) -> Optional[datetime]:
    """Horodatage Unix (secondes) en datetime UTC ; None reste None."""
    if valeur is None:
        return None
    return datetime.fromtimestamp(float(valeur), tz=timezone.utc)


# Site partenaire de démonstration (partner-demo/) : servi par NGINX sur
# https://localhost:8443/demo/ (origine distincte de la pop-up) ou par son propre
# backend (server.py, port 3001). Les origines :8000 datent du temps où l'API le
# servait aussi ; elles restent pour ne pas rompre la migration des anciens volumes.
# Déclaré par l'API au démarrage hors production ; jamais par le schéma SQL.
PARTENAIRES_PAR_DEFAUT: Dict[str, Dict[str, Any]] = {
    "novapay-demo": {
        "identifiant": "novapay-demo",
        "nom": "NovaPay (démonstration)",
        "origines": [
            "https://localhost:8443",
            "https://127.0.0.1:8443",
            "http://localhost:3001",
            "http://127.0.0.1:3001",
            "http://localhost:8000",
            "http://127.0.0.1:8000",
        ],
        "actif": True,
    },
}

# Origines de la démo avant son passage sur l'origine :8443. Un volume créé avec
# ces valeurs exactes est mis à jour au démarrage (hors production) ; une liste
# modifiée depuis le backoffice n'est jamais touchée.
ORIGINES_DEMO_AVANT_8443 = [
    "https://localhost",
    "https://127.0.0.1",
    "http://localhost:3001",
    "http://127.0.0.1:3001",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
]


# Finalité du consentement recueilli à l'inscription (table consentements).
FINALITE_CONSENTEMENT_INSCRIPTION = "biometrie_locale_inscription"

class _InscriptionAnnulee(Exception):
    """Annule la transaction d'inscription (passkey déjà enregistrée)."""


# Tables ajoutées après la première version du schéma : vérifiées au démarrage,
# car un volume ancien peut ne pas les avoir (database/migrations/).
TABLES_AJOUTEES_PAR_MIGRATION = (
    "cles_webauthn",
    "partenaires",
    "evenements_authentification",
    "tokens_revoques",
    "consentements",
    "messages_contact",
)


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
        # Date de la première autorisation de chaque lien (utilisateur, site)
        self.service_authorization_dates: Dict[tuple, datetime] = {}
        self.partenaires: Dict[str, Dict[str, Any]] = {}
        self.webauthn_credentials: Dict[str, Dict[str, Any]] = {}
        # Équivalents de noeuds_verification et racines_merkle
        self.noeuds: Dict[str, Dict[str, Any]] = {}
        self.racines: List[Dict[str, Any]] = []
        # Équivalents de historique_engagements et listes_revocation
        self.historique_engagements: List[Dict[str, Any]] = []
        self.listes_revocation: List[Dict[str, Any]] = []
        self.partenaires: Dict[str, Dict[str, Any]] = {}
        self._charger_partenaires_par_defaut()
        self.authentication_events: List[Dict[str, Any]] = []
        self._event_seq = 0
        # user_id -> consentements horodatés (finalité, version, date)
        self.consentements: Dict[str, List[Dict[str, Any]]] = {}
        # Messages du formulaire de contact du site
        self.messages_contact: List[Dict[str, Any]] = []
        self._contact_seq = 0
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
        self.user_emails.clear()
        self.users_by_email.clear()
        self.revoked_jtis.clear()
        self.service_authorizations.clear()
        self.service_authorization_dates.clear()
        self.partenaires.clear()
        self.webauthn_credentials.clear()
        self.noeuds.clear()
        self.racines.clear()
        self.historique_engagements.clear()
        self.listes_revocation.clear()
        self._charger_partenaires_par_defaut()
        self.authentication_events.clear()
        self.messages_contact.clear()

    def user_exists(self, user_id: str) -> bool:
        return user_id in self.users or user_id in self.engagements

    def user_exists_by_email(self, email: str) -> bool:
        return email.strip().lower() in self.users_by_email

    def get_user_email(self, user_id: str) -> Optional[str]:
        return self.user_emails.get(user_id)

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
        precedent = self.engagements.get(user_id)
        if precedent and precedent.get("statut") == "actif":
            self._tracer(user_id, precedent["commitment"], "revocation", RAISON_REMPLACEMENT)
        self._tracer(user_id, commitment, "creation")
        self.users.add(user_id)
        self.engagements[user_id] = {
            "user_id": user_id,
            "commitment": commitment,
            "statut": "actif",
            "created_at": datetime.now(timezone.utc),
        }

    def create_user_with_engagement(
        self,
        user_id: str,
        commitment: str,
        email: Optional[str] = None,
        consentement_version: Optional[str] = None,
        passkey: Optional[Dict[str, Any]] = None,
    ) -> bool:
        """
        Crée atomiquement un nouvel utilisateur, son engagement actif et, le cas
        échéant, sa passkey.

        Retourne False (sans rien modifier) si l'identifiant, l'e-mail ou la
        passkey existe déjà.
        """
        with self._lock:
            if self.user_exists(user_id) or (
                email is not None and self.user_exists_by_email(email)
            ):
                return False
            if passkey is not None and passkey["credential_id"] in self.webauthn_credentials:
                return False
            self.save_engagement(user_id, commitment, email)
            if passkey is not None:
                self.webauthn_credentials[passkey["credential_id"]] = {
                    "user_id": user_id,
                    "credential_id": passkey["credential_id"],
                    "public_key": bytes(passkey["public_key"]),
                    "sign_count": int(passkey["sign_count"]),
                    "transports": list(passkey.get("transports") or []),
                    "statut": "actif",
                }
            if consentement_version is not None:
                self.consentements.setdefault(user_id, []).append(
                    {
                        "finalite": FINALITE_CONSENTEMENT_INSCRIPTION,
                        "version": consentement_version,
                        "accorde_le": datetime.now(timezone.utc),
                    }
                )
            return True

    def list_consentements(self, user_id: str) -> List[Dict[str, Any]]:
        return [dict(c) for c in self.consentements.get(user_id, [])]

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
        service: Optional[str] = None,
        jti: Optional[str] = None,
        expires_at: Optional[float] = None,
    ) -> None:
        with self._lock:
            self._event_seq += 1
            self.authentication_events.append(
                {
                    "id": self._event_seq,
                    "timestamp": datetime.now(timezone.utc),
                    "user_id": user_id,
                    "node": node,
                    "result": result,
                    "reason": reason,
                    "node_votes": dict(node_votes),
                    "service": service,
                    "jti": jti,
                    "expires_at": _horodatage_unix(expires_at),
                    "ended_at": None,
                }
            )

    def list_authentication_events(self, limit: int = 500) -> List[Dict[str, Any]]:
        events = sorted(
            self.authentication_events,
            key=lambda item: (item["timestamp"], item["id"]),
            reverse=True,
        )
        return [
            {cle: event[cle] for cle in ("timestamp", "user_id", "node", "result", "reason", "node_votes", "service")}
            for event in events[:limit]
        ]

    @staticmethod
    def _connexion(event: Dict[str, Any]) -> Dict[str, Any]:
        return {
            cle: event[cle]
            for cle in ("id", "timestamp", "service", "result", "expires_at", "ended_at", "jti")
        }

    def list_user_connections(self, user_id: str, limit: int = 200) -> List[Dict[str, Any]]:
        events = [e for e in self.authentication_events if user_id and e["user_id"] == user_id]
        events.sort(key=lambda item: (item["timestamp"], item["id"]), reverse=True)
        return [self._connexion(e) for e in events[:limit]]

    def get_user_connection(self, user_id: str, event_id: int) -> Optional[Dict[str, Any]]:
        for event in self.authentication_events:
            if event["id"] == event_id and user_id and event["user_id"] == user_id:
                return self._connexion(event)
        return None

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
            self._tracer(user_id, e["commitment"], "revocation", reason)
            return True
        return False

    def restore_engagement(self, user_id: str) -> bool:
        """
        Annule la dernière révocation locale (compensation si la propagation échoue).

        La révocation n'ayant jamais pris effet sur le réseau, ses traces
        (listes_revocation et ligne « revocation » de l'historique) sont retirées.
        """
        e = self.engagements.get(user_id)
        if not e or e.get("statut") != "revoque":
            return False
        e["statut"] = "actif"
        for liste in (self.listes_revocation, self.historique_engagements):
            for i in range(len(liste) - 1, -1, -1):
                entree = liste[i]
                if (
                    entree["user_id"] == user_id
                    and entree["commitment"] == e["commitment"]
                    and entree.get("action", "revocation") == "revocation"
                ):
                    del liste[i]
                    break
        return True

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

    def purge_authentication_events(self, older_than: datetime) -> int:
        """Supprime les événements d'authentification antérieurs à older_than."""
        avant = len(self.authentication_events)
        self.authentication_events[:] = [
            e for e in self.authentication_events if e["timestamp"] >= older_than
        ]
        return avant - len(self.authentication_events)

    # --- Formulaire de contact ---
    def save_contact_message(self, nom: str, email: str, message: str) -> int:
        with self._lock:
            self._contact_seq += 1
            self.messages_contact.append({
                "id": self._contact_seq,
                "nom": nom,
                "email": email,
                "message": message,
                "recu_le": datetime.now(timezone.utc),
                "lu": False,
            })
            return self._contact_seq

    def count_contact_messages(self, since: Optional[datetime] = None) -> int:
        return sum(1 for m in self.messages_contact if since is None or m["recu_le"] >= since)

    def list_contact_messages(self, limit: int = 200) -> List[Dict[str, Any]]:
        tries = sorted(self.messages_contact, key=lambda m: (m["recu_le"], m["id"]), reverse=True)
        return [dict(m) for m in tries[:limit]]

    def mark_contact_message_read(self, message_id: int, lu: bool = True) -> bool:
        for m in self.messages_contact:
            if m["id"] == message_id:
                m["lu"] = bool(lu)
                return True
        return False

    def delete_contact_message(self, message_id: int) -> bool:
        avant = len(self.messages_contact)
        self.messages_contact[:] = [m for m in self.messages_contact if m["id"] != message_id]
        return len(self.messages_contact) < avant

    def purge_contact_messages(self, older_than: datetime) -> int:
        avant = len(self.messages_contact)
        self.messages_contact[:] = [m for m in self.messages_contact if m["recu_le"] >= older_than]
        return avant - len(self.messages_contact)

    def purge_expired_revoked_tokens(self, now: Optional[float] = None) -> int:
        current_time = time.time() if now is None else float(now)
        expired = [j for j, exp in self.revoked_jtis.items() if exp < current_time]
        for j in expired:
            del self.revoked_jtis[j]
        return len(expired)

    # --- Révocation JWT & Autorisations par service ---
    def save_revoked_jti(self, jti: str, expires_at: float) -> None:
        self.revoked_jtis[jti] = float(expires_at)
        # La connexion qui a reçu ce jeton est terminée (première révocation seulement).
        maintenant = datetime.now(timezone.utc)
        for event in self.authentication_events:
            if event.get("jti") == jti and event.get("ended_at") is None:
                event["ended_at"] = maintenant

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
        self.service_authorization_dates.setdefault(
            (user_id, service_name), datetime.now(timezone.utc)
        )

    def record_service_authorization(self, user_id: str, service_name: str) -> None:
        """Crée le lien actif à la première connexion ; un lien existant est inchangé."""
        with self._lock:
            cle = (user_id, service_name)
            if cle not in self.service_authorizations:
                self.service_authorizations[cle] = "actif"
                self.service_authorization_dates[cle] = datetime.now(timezone.utc)

    def list_service_authorizations(self, user_id: str) -> List[Dict[str, Any]]:
        """Sites liés au compte, du plus récent au plus ancien."""
        sites = [
            {
                "service": service,
                "statut": statut,
                "autorise_le": self.service_authorization_dates.get((uid, service)),
            }
            for (uid, service), statut in list(self.service_authorizations.items())
            if uid == user_id
        ]
        sites.sort(
            key=lambda site: site["autorise_le"] or datetime.min.replace(tzinfo=timezone.utc),
            reverse=True,
        )
        return sites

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
        precedent = self.partenaires.get(identifiant)
        self.partenaires[identifiant] = {
            "identifiant": identifiant,
            "nom": nom,
            "origines": list(origines),
            "actif": bool(actif),
            "date_creation": (precedent or {}).get("date_creation") or datetime.now(timezone.utc),
        }

    def list_partenaires(self) -> List[Dict[str, Any]]:
        """Tous les sites partenaires, actifs ou non (administration)."""
        return [
            {
                "identifiant": p["identifiant"],
                "nom": p["nom"],
                "origines": list(p["origines"]),
                "actif": bool(p.get("actif")),
                "date_creation": p.get("date_creation"),
            }
            for _, p in sorted(self.partenaires.items())
        ]

    def delete_partenaire(self, identifiant: str) -> bool:
        return self.partenaires.pop(identifiant, None) is not None

    # --- Droit à l'effacement (RGPD, article 17) ---
    def delete_user(self, user_id: str) -> bool:
        """Supprime l'utilisateur et toutes ses données ; False s'il est inconnu."""
        with self._lock:
            if not self.user_exists(user_id):
                return False
            self.users.discard(user_id)
            self.consentements.pop(user_id, None)
            email = self.user_emails.pop(user_id, None)
            if email:
                self.users_by_email.pop(email, None)
            self.engagements.pop(user_id, None)
            for nonce in [n for n, v in self.nonces.items() if v.get("user_id") == user_id]:
                del self.nonces[nonce]
            for cle in [k for k in self.service_authorizations if k[0] == user_id]:
                del self.service_authorizations[cle]
                self.service_authorization_dates.pop(cle, None)
            for cred in [k for k, v in self.webauthn_credentials.items() if v["user_id"] == user_id]:
                del self.webauthn_credentials[cred]
            self.historique_engagements[:] = [
                h for h in self.historique_engagements if h["user_id"] != user_id
            ]
            self.listes_revocation[:] = [
                r for r in self.listes_revocation if r["user_id"] != user_id
            ]
            for event in self.authentication_events:
                if event["user_id"] == user_id:
                    event["user_id"] = None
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
POOL_MAX_CONNEXIONS = 20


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
        # ThreadedConnectionPool pour accès multithread concurrent sécurisé.
        # Keepalives TCP : une connexion vers un ancien primaire (bascule
        # Patroni) est détectée en ~1 min au lieu de rester bloquée (R11).
        self._pool = pool.ThreadedConnectionPool(
            minconn=2,
            maxconn=POOL_MAX_CONNEXIONS,
            dsn=self.database_url,
            connect_timeout=5,
            keepalives=1,
            keepalives_idle=30,
            keepalives_interval=10,
            keepalives_count=3,
        )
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

    def tables_manquantes(self, tables=TABLES_AJOUTEES_PAR_MIGRATION) -> list:
        """Tables du schéma absentes de la base (volume antérieur à une migration).

        L'API ne crée aucune table (son rôle n'a pas le droit de DDL) :
        facein-migrer applique database/migrations/ sur le primaire.
        """
        manquantes = []
        with self.get_cursor() as cur:
            for table in tables:
                cur.execute("SELECT to_regclass(%s) IS NOT NULL;", (f"public.{table}",))
                row = cur.fetchone()
                if not (row and row[0]):
                    manquantes.append(table)
        return manquantes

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
        conn = self._connexion_valide()
        try:
            with conn:
                with conn.cursor() as cursor:
                    yield cursor
        finally:
            if self._pool is not None:
                # Une connexion fermée pendant l'usage n'est pas remise dans le pool.
                self._pool.putconn(conn, close=bool(conn.closed))

    def _connexion_valide(self):
        """
        Connexion du pool vérifiée par un SELECT 1 (R11). Après une bascule
        Patroni, les connexions vers l'ancien primaire sont mortes : elles sont
        fermées et remplacées ici, au lieu de faire échouer une requête chacune.
        """
        derniere_erreur = None
        for _ in range(POOL_MAX_CONNEXIONS + 1):
            conn = self._pool.getconn()
            try:
                with conn.cursor() as cur:
                    cur.execute("SELECT 1;")
                conn.rollback()
                return conn
            except psycopg2.Error as exc:
                derniere_erreur = exc
                self._pool.putconn(conn, close=True)
        raise psycopg2.OperationalError(f"Aucune connexion PostgreSQL valide : {derniere_erreur}")

    def _ensure_partner_schema(self) -> None:
        """
        Ajoute les partenaires de démonstration au registre (table créée par
        database/01_schema.sql ou la migration 003 : aucun DDL ici).

        Les partenaires de démonstration (PARTENAIRES_PAR_DEFAUT) sont ajoutés
        s'ils manquent : sur un volume antérieur, la démo NovaPay serait sinon
        refusée (« site partenaire non reconnu »). ON CONFLICT DO NOTHING : une
        modification faite depuis le backoffice n'est jamais écrasée.
        Jamais en production (FACEIN_ENV=production) : le partenaire de
        démonstration doit y être retiré, et il ne doit pas réapparaître au
        redémarrage suivant. Un volume créé par une ancienne version du schéma
        (qui l'insérait) le contient encore : en production, il est désactivé
        tant que ses origines sont celles de la démo (http://localhost…).
        """
        if self._partner_schema_ready:
            return
        en_production = os.getenv("FACEIN_ENV", "development").strip().lower() == "production"
        with self._partner_schema_lock:
            if self._partner_schema_ready:
                return
            with self.get_cursor() as cur:
                for partenaire in ([] if en_production else PARTENAIRES_PAR_DEFAUT.values()):
                    cur.execute(
                        """
                        INSERT INTO partenaires (identifiant, nom, origines, actif)
                        VALUES (%s, %s, %s, %s)
                        ON CONFLICT (identifiant) DO NOTHING;
                        """,
                        (
                            partenaire["identifiant"],
                            partenaire["nom"],
                            list(partenaire["origines"]),
                            bool(partenaire["actif"]),
                        ),
                    )
                demo = PARTENAIRES_PAR_DEFAUT["novapay-demo"]
                if en_production:
                    cur.execute(
                        """
                        UPDATE partenaires SET actif = false
                        WHERE identifiant = %s AND actif
                          AND origines && %s::text[];
                        """,
                        (
                            demo["identifiant"],
                            list(demo["origines"]) + list(ORIGINES_DEMO_AVANT_8443),
                        ),
                    )
                    if cur.rowcount:
                        logger.warning(
                            "Partenaire de démonstration '%s' désactivé : interdit en production.",
                            demo["identifiant"],
                        )
                else:
                    cur.execute(
                        """
                        UPDATE partenaires SET origines = %s
                        WHERE identifiant = %s AND origines = %s::text[];
                        """,
                        (list(demo["origines"]), demo["identifiant"], ORIGINES_DEMO_AVANT_8443),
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
        """Retourne l'e-mail déclaré (non confirmé) d'un utilisateur, ou None."""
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
            cur.execute(_SQL_REMISE_A_ZERO)

    # --- Engagements atomiques ---
    def save_engagement(
        self, user_id: str, commitment: str, email: Optional[str] = None
    ) -> None:
        """
        Enregistre un engagement de façon atomique et sans race condition.

        L'ancien engagement actif est révoqué (raison RAISON_REMPLACEMENT) et
        chaque changement est tracé dans historique_engagements et
        listes_revocation, dans la même requête que le changement lui-même.
        L'adresse e-mail, si fournie, est enregistrée en minuscules.
        """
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

    def create_user_with_engagement(
        self,
        user_id: str,
        commitment: str,
        email: Optional[str] = None,
        consentement_version: Optional[str] = None,
        passkey: Optional[Dict[str, Any]] = None,
    ) -> bool:
        """
        Crée atomiquement un nouvel utilisateur et son engagement actif.

        Le consentement (version du texte accepté) et la passkey créée pendant
        l'inscription sont enregistrés dans la même transaction : un compte
        n'existe jamais sans sa preuve de consentement ni sans sa passkey.
        L'INSERT ... ON CONFLICT DO NOTHING s'appuie sur la contrainte UNIQUE de
        utilisateurs.nom et utilisateurs.email : en cas d'inscriptions concurrentes,
        une seule transaction crée la ligne, les autres ne modifient rien.
        Retourne False si l'identifiant ou l'adresse e-mail existe déjà.
        """
        normalized_email = email.strip().lower() if email is not None else None
        try:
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
                cur.execute(_SQL_CREATION_ENGAGEMENT, (row[0], commitment))
                if consentement_version is not None:
                    cur.execute(
                        """
                        INSERT INTO consentements (utilisateur_id, finalite, version)
                        VALUES (%s, %s, %s);
                        """,
                        (row[0], FINALITE_CONSENTEMENT_INSCRIPTION, consentement_version),
                    )
                if passkey is not None:
                    cur.execute(
                        """
                        INSERT INTO cles_webauthn
                            (utilisateur_id, credential_id, cle_publique, compteur, transports)
                        VALUES (%s, %s, %s, %s, %s)
                        ON CONFLICT (credential_id) DO NOTHING
                        RETURNING id;
                        """,
                        (
                            row[0],
                            passkey["credential_id"],
                            psycopg2.Binary(bytes(passkey["public_key"])),
                            int(passkey["sign_count"]),
                            ",".join(passkey.get("transports") or []),
                        ),
                    )
                    if cur.fetchone() is None:
                        # Passkey déjà associée à un autre compte : rien n'est créé.
                        raise _InscriptionAnnulee()
                return True
        except _InscriptionAnnulee:
            return False

    def list_consentements(self, user_id: str) -> List[Dict[str, Any]]:
        with self.get_cursor() as cur:
            cur.execute(
                """
                SELECT c.finalite, c.version, c.accorde_le
                FROM consentements c
                JOIN utilisateurs u ON u.id = c.utilisateur_id
                WHERE u.nom = %s
                ORDER BY c.accorde_le, c.id;
                """,
                (user_id,),
            )
            return [
                {"finalite": r[0], "version": r[1], "accorde_le": r[2]}
                for r in cur.fetchall()
            ]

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
        service: Optional[str] = None,
        jti: Optional[str] = None,
        expires_at: Optional[float] = None,
    ) -> None:
        with self.get_cursor() as cur:
            cur.execute(
                """
                INSERT INTO evenements_authentification
                    (utilisateur_id, resultat, motif, noeud, votes,
                     service, jeton_jti, jeton_expire_le)
                VALUES (%s, %s, %s, %s, %s::jsonb, %s, %s, %s);
                """,
                (
                    user_id,
                    result,
                    reason,
                    node,
                    json.dumps(node_votes),
                    service,
                    jti,
                    _horodatage_unix(expires_at),
                ),
            )

    def list_authentication_events(self, limit: int = 500) -> List[Dict[str, Any]]:
        with self.get_cursor() as cur:
            cur.execute(
                """
                SELECT horodatage, utilisateur_id, noeud, resultat, motif, votes, service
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
                    "service": row[6],
                }
                for row in cur.fetchall()
            ]

    _SQL_CONNEXIONS = """
        SELECT id, horodatage, service, resultat, jeton_expire_le, jeton_fin_le, jeton_jti
        FROM evenements_authentification
    """

    @staticmethod
    def _connexion(row) -> Dict[str, Any]:
        return {
            "id": int(row[0]),
            "timestamp": row[1],
            "service": row[2],
            "result": row[3],
            "expires_at": row[4],
            "ended_at": row[5],
            "jti": row[6],
        }

    def list_user_connections(self, user_id: str, limit: int = 200) -> List[Dict[str, Any]]:
        with self.get_cursor() as cur:
            cur.execute(
                self._SQL_CONNEXIONS
                + " WHERE utilisateur_id = %s ORDER BY horodatage DESC, id DESC LIMIT %s;",
                (user_id, int(limit)),
            )
            return [self._connexion(row) for row in cur.fetchall()]

    def get_user_connection(self, user_id: str, event_id: int) -> Optional[Dict[str, Any]]:
        with self.get_cursor() as cur:
            cur.execute(
                self._SQL_CONNEXIONS + " WHERE id = %s AND utilisateur_id = %s;",
                (int(event_id), user_id),
            )
            row = cur.fetchone()
            return self._connexion(row) if row else None

    def get_admin_weekly_stats(self) -> List[Dict[str, Any]]:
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

    def restore_engagement(self, user_id: str) -> bool:
        """
        Annule la dernière révocation locale (compensation si la propagation échoue).

        Seul l'engagement révoqué le plus récemment est réactivé, et seulement si
        l'utilisateur n'a plus d'engagement actif : les engagements remplacés plus
        tôt restent révoqués. La révocation n'ayant jamais pris effet sur le
        réseau, ses traces (listes_revocation, propagation_revocation, ligne
        « revocation » de historique_engagements) sont retirées dans la même requête.
        """
        with self.get_cursor() as cur:
            cur.execute(
                """
                WITH cible AS (
                    SELECT ec.id
                    FROM engagements_cryptographiques ec
                    JOIN utilisateurs u ON u.id = ec.utilisateur_id
                    WHERE u.nom = %s
                      AND ec.statut = 'revoque'
                      AND NOT EXISTS (
                          SELECT 1 FROM engagements_cryptographiques a
                          WHERE a.utilisateur_id = ec.utilisateur_id AND a.statut = 'actif'
                      )
                    ORDER BY ec.date_revocation DESC NULLS LAST
                    LIMIT 1
                ), revocations AS (
                    SELECT id FROM listes_revocation
                    WHERE engagement_id IN (SELECT id FROM cible)
                ), sans_propagation AS (
                    DELETE FROM propagation_revocation
                    WHERE revocation_id IN (SELECT id FROM revocations)
                ), sans_revocation AS (
                    DELETE FROM listes_revocation
                    WHERE id IN (SELECT id FROM revocations)
                ), sans_trace AS (
                    DELETE FROM historique_engagements
                    WHERE id = (
                        SELECT max(h.id) FROM historique_engagements h
                        WHERE h.engagement_id IN (SELECT id FROM cible)
                          AND h.action = 'revocation'
                    )
                )
                UPDATE engagements_cryptographiques
                SET statut = 'actif', date_revocation = NULL
                WHERE id IN (SELECT id FROM cible);
                """,
                (user_id,),
            )
            return cur.rowcount > 0

    # --- Sites partenaires ---
    def get_partenaire(self, identifiant: str) -> Optional[Dict[str, Any]]:
        self._ensure_partner_schema()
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
        self._ensure_partner_schema()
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

    def list_partenaires(self) -> List[Dict[str, Any]]:
        """Tous les sites partenaires, actifs ou non (administration)."""
        self._ensure_partner_schema()
        with self.get_cursor() as cur:
            cur.execute(
                """
                SELECT identifiant, nom, origines, actif, date_creation
                FROM partenaires ORDER BY identifiant;
                """
            )
            return [
                {
                    "identifiant": r[0],
                    "nom": r[1],
                    "origines": list(r[2] or []),
                    "actif": bool(r[3]),
                    "date_creation": r[4],
                }
                for r in cur.fetchall()
            ]

    def delete_partenaire(self, identifiant: str) -> bool:
        self._ensure_partner_schema()
        with self.get_cursor() as cur:
            cur.execute("DELETE FROM partenaires WHERE identifiant = %s;", (identifiant,))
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

    def purge_authentication_events(self, older_than: datetime) -> int:
        """Supprime les événements d'authentification antérieurs à older_than."""
        with self.get_cursor() as cur:
            cur.execute(
                "DELETE FROM evenements_authentification WHERE horodatage < %s;",
                (older_than,),
            )
            return cur.rowcount

    # --- Formulaire de contact ---
    def save_contact_message(self, nom: str, email: str, message: str) -> int:
        with self.get_cursor() as cur:
            cur.execute(
                "INSERT INTO messages_contact (nom, email, message) VALUES (%s, %s, %s) RETURNING id;",
                (nom, email, message),
            )
            return int(cur.fetchone()[0])

    def count_contact_messages(self, since: Optional[datetime] = None) -> int:
        with self.get_cursor() as cur:
            if since is None:
                cur.execute("SELECT count(*) FROM messages_contact;")
            else:
                cur.execute("SELECT count(*) FROM messages_contact WHERE recu_le >= %s;", (since,))
            return int(cur.fetchone()[0])

    def list_contact_messages(self, limit: int = 200) -> List[Dict[str, Any]]:
        with self.get_cursor() as cur:
            cur.execute(
                """
                SELECT id, nom, email, message, recu_le, lu
                FROM messages_contact
                ORDER BY recu_le DESC, id DESC
                LIMIT %s;
                """,
                (int(limit),),
            )
            return [
                {"id": r[0], "nom": r[1], "email": r[2], "message": r[3], "recu_le": r[4], "lu": r[5]}
                for r in cur.fetchall()
            ]

    def mark_contact_message_read(self, message_id: int, lu: bool = True) -> bool:
        with self.get_cursor() as cur:
            cur.execute("UPDATE messages_contact SET lu = %s WHERE id = %s;", (bool(lu), int(message_id)))
            return cur.rowcount > 0

    def delete_contact_message(self, message_id: int) -> bool:
        with self.get_cursor() as cur:
            cur.execute("DELETE FROM messages_contact WHERE id = %s;", (int(message_id),))
            return cur.rowcount > 0

    def purge_contact_messages(self, older_than: datetime) -> int:
        with self.get_cursor() as cur:
            cur.execute("DELETE FROM messages_contact WHERE recu_le < %s;", (older_than,))
            return cur.rowcount

    def purge_expired_revoked_tokens(self, now: Optional[float] = None) -> int:
        current_time = time.time() if now is None else float(now)
        with self.get_cursor() as cur:
            cur.execute(
                "DELETE FROM tokens_revoques WHERE expires_at < %s;",
                (float(current_time),),
            )
            return cur.rowcount

    # --- Révocation JWT & Autorisations par service ---
    # La table tokens_revoques est créée par database/01_schema.sql (ou par
    # la migration 008_tokens_revoques) : aucun DDL ici.
    def save_revoked_jti(self, jti: str, expires_at: float) -> None:
        with self.get_cursor() as cur:
            # Les entrées expirées ne servent plus : purge au fil des révocations
            # (index idx_tokens_revoques_expiration).
            cur.execute(
                "DELETE FROM tokens_revoques WHERE expires_at < %s;",
                (time.time(),),
            )
            cur.execute(
                """
                INSERT INTO tokens_revoques (jti, expires_at)
                VALUES (%s, %s)
                ON CONFLICT (jti) DO UPDATE SET expires_at = EXCLUDED.expires_at;
                """,
                (jti, float(expires_at)),
            )
            # La connexion qui a reçu ce jeton est terminée (première révocation seulement).
            cur.execute(
                """
                UPDATE evenements_authentification SET jeton_fin_le = now()
                WHERE jeton_jti = %s AND jeton_fin_le IS NULL;
                """,
                (jti,),
            )

    def is_jti_revoked(self, jti: str, now: Optional[float] = None) -> bool:
        current_time = time.time() if now is None else float(now)
        with self.get_cursor() as cur:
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

    def record_service_authorization(self, user_id: str, service_name: str) -> None:
        """Crée le lien actif à la première connexion ; un lien existant est inchangé.

        Le compte doit exister : contrairement à set_service_authorization, aucune
        ligne utilisateurs n'est créée ici.
        """
        with self.get_cursor() as cur:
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
                SELECT u.id, %s, 'actif' FROM utilisateurs u WHERE u.nom = %s
                ON CONFLICT (utilisateur_id, service_id) DO NOTHING;
                """,
                (service_uuid, user_id),
            )

    def list_service_authorizations(self, user_id: str) -> List[Dict[str, Any]]:
        """Sites liés au compte, du plus récent au plus ancien."""
        with self.get_cursor() as cur:
            cur.execute(
                """
                SELECT s.nom, a.statut, a.date_autorisation
                FROM autorisations_service a
                JOIN utilisateurs u ON u.id = a.utilisateur_id
                JOIN services s ON s.id = a.service_id
                WHERE u.nom = %s
                ORDER BY a.date_autorisation DESC, s.nom;
                """,
                (user_id,),
            )
            return [
                {"service": nom, "statut": statut, "autorise_le": date}
                for nom, statut, date in cur.fetchall()
            ]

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
                            cur.execute(_SQL_REMISE_A_ZERO)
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
    user_id: str,
    commitment: str,
    email: Optional[str] = None,
    consentement_version: Optional[str] = None,
    passkey: Optional[Dict[str, Any]] = None,
) -> bool:
    """Inscription atomique : False si l'identifiant, l'e-mail ou la passkey est déjà enregistré."""
    return get_store().create_user_with_engagement(
        user_id, commitment, email, consentement_version=consentement_version, passkey=passkey
    )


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


def get_partenaire(identifiant: str) -> Optional[Dict[str, Any]]:
    """Site partenaire actif (identifiant, nom, origines), ou None."""
    return get_store().get_partenaire(identifiant)


def save_partenaire(
    identifiant: str, nom: str, origines: List[str], actif: bool = True
) -> None:
    get_store().save_partenaire(identifiant, nom, origines, actif)


def list_partenaires() -> List[Dict[str, Any]]:
    """Tous les sites partenaires, actifs ou non (administration)."""
    return get_store().list_partenaires()


def delete_partenaire(identifiant: str) -> bool:
    return get_store().delete_partenaire(identifiant)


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


def record_service_authorization(user_id: str, service_name: str) -> None:
    get_store().record_service_authorization(user_id, service_name)


def list_service_authorizations(user_id: str) -> List[Dict[str, Any]]:
    return get_store().list_service_authorizations(user_id)


def get_user_email(user_id: str) -> Optional[str]:
    return get_store().get_user_email(user_id)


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
