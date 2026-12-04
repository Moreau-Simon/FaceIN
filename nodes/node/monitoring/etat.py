"""
État du nœud publié pour la supervision (Zabbix), en lecture seule.

Le nœud expose ``GET /status`` (JSON) sur un port HTTP interne
(``NODE_MONITORING_PORT``, 9101 par défaut, ``0`` pour désactiver), joignable
uniquement depuis le réseau Docker des nœuds. Aucune autre route n'existe et
aucune donnée sensible n'est publiée : ni nonce, ni preuve, ni engagement, ni
identifiant d'utilisateur, ni clé.

Quatre informations distinctes, que la supervision ne doit pas confondre :
- ``grpc`` : le service gRPC répond-il au protocole standard ``grpc.health.v1``
  (contrôle fait par le nœud lui-même, avec sa propre identité mTLS) ;
- ``peers`` : état des pairs d'après les battements de cœur (heartbeats) ;
- ``peers[].derniere_participation_age_s`` : participation effective d'un pair
  à un vote de consensus coordonné par ce nœud ;
- ``consensus`` : décisions coordonnées par ce nœud (compteurs, latence).
"""

import json
import logging
import os
import ssl
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable, Dict, Optional

from network.peers import formater_adresse_pair

logger = logging.getLogger(__name__)

PORT_PAR_DEFAUT = 9101
DUREE_CACHE_GRPC_S = 5.0


class StatistiquesNoeud:
    """Compteurs du nœud, mis à jour par main.py (thread-safe)."""

    def __init__(self, horloge: Callable[[], float] = time.time):
        self._horloge = horloge
        self._verrou = threading.Lock()
        self.demarrage = horloge()
        self.decisions_total = 0
        self.acceptees_total = 0
        self.refusees_total = 0
        self.erreurs_total = 0
        self.derniere_latence_ms: Optional[float] = None
        self._derniere_decision: Optional[float] = None
        self._transitions: Dict[str, int] = {}
        self._participations: Dict[str, float] = {}

    def enregistrer_decision(self, resultat: Any, latence_s: float) -> None:
        """Décision de consensus coordonnée par ce nœud (acceptée ou refusée)."""
        maintenant = self._horloge()
        accepte = bool(getattr(resultat, "accepte", resultat))
        with self._verrou:
            self.decisions_total += 1
            if accepte:
                self.acceptees_total += 1
            else:
                self.refusees_total += 1
            self.derniere_latence_ms = round(latence_s * 1000, 1)
            self._derniere_decision = maintenant
            for vote in getattr(resultat, "votes_recus", None) or []:
                noeud = getattr(vote, "noeud_id", None)
                if noeud:
                    self._participations[str(noeud).casefold()] = maintenant

    def enregistrer_erreur_decision(self, latence_s: float) -> None:
        """Exception pendant une décision de consensus."""
        with self._verrou:
            self.decisions_total += 1
            self.erreurs_total += 1
            self.derniere_latence_ms = round(latence_s * 1000, 1)
            self._derniere_decision = self._horloge()

    def enregistrer_transition(self, adresse: str, ancien: str, nouveau: str) -> None:
        """Changement d'état d'un pair (ex. online -> suspect)."""
        if ancien == nouveau:
            return
        with self._verrou:
            self._transitions[adresse] = self._transitions.get(adresse, 0) + 1

    def transitions(self, adresse: str) -> int:
        with self._verrou:
            return self._transitions.get(adresse, 0)

    def age_participation(self, node_id: Optional[str]) -> Optional[float]:
        if not node_id:
            return None
        with self._verrou:
            instant = self._participations.get(node_id.casefold())
        return None if instant is None else round(self._horloge() - instant, 1)

    def consensus(self) -> Dict[str, Any]:
        maintenant = self._horloge()
        with self._verrou:
            return {
                "decisions_total": self.decisions_total,
                "acceptees_total": self.acceptees_total,
                "refusees_total": self.refusees_total,
                "erreurs_total": self.erreurs_total,
                "derniere_latence_ms": self.derniere_latence_ms,
                "derniere_decision_age_s": (
                    None
                    if self._derniere_decision is None
                    else round(maintenant - self._derniere_decision, 1)
                ),
            }


def expiration_certificat(chemin: Optional[str], horloge: Callable[[], float] = time.time):
    """Date d'expiration du certificat public du nœud (jamais la clé privée)."""
    if not chemin or not os.path.isfile(chemin):
        return None
    try:
        infos = ssl._ssl._test_decode_cert(chemin)  # lecture du certificat X.509 public
        fin = ssl.cert_time_to_seconds(infos["notAfter"])
    except Exception:  # certificat illisible : signalé comme absent
        logger.warning("Certificat du nœud illisible : %s", chemin)
        return None
    return {"not_after": int(fin), "jours_restants": round((fin - horloge()) / 86400, 2)}


class SanteGrpcEnCache:
    """Contrôle grpc.health.v1 du nœud lui-même, mis en cache quelques secondes."""

    def __init__(self, controle: Callable[[], None], duree_s: float = DUREE_CACHE_GRPC_S,
                 horloge: Callable[[], float] = time.monotonic):
        self._controle = controle
        self._duree = duree_s
        self._horloge = horloge
        self._verrou = threading.Lock()
        self._resultat: Optional[Dict[str, Any]] = None
        self._instant = 0.0

    def lire(self) -> Dict[str, Any]:
        with self._verrou:
            if self._resultat is not None and self._horloge() - self._instant < self._duree:
                return self._resultat
            debut = time.monotonic()
            try:
                self._controle()
                resultat = {"serving": True, "latency_ms": None, "error": None}
            except Exception as erreur:  # indisponible, refus, délai dépassé...
                resultat = {"serving": False, "latency_ms": None, "error": type(erreur).__name__}
            resultat["latency_ms"] = round((time.monotonic() - debut) * 1000, 1)
            self._resultat, self._instant = resultat, self._horloge()
            return resultat


def construire_etat(config: Dict[str, Any], registre, stats: StatistiquesNoeud,
                    sante_grpc: Callable[[], Dict[str, Any]], store=None,
                    chemin_certificat: Optional[str] = None,
                    horloge: Callable[[], float] = time.time) -> Dict[str, Any]:
    """Document JSON publié sur /status."""
    maintenant = horloge()
    pairs = []
    for pair in registre.get_all_peers():
        adresse = formater_adresse_pair(pair.host, pair.port)
        pairs.append({
            "address": adresse,
            "node_id": pair.node_id,
            "status": pair.status,
            "consecutive_failures": pair.consecutive_failures,
            "last_heartbeat_age_s": (
                None if pair.last_heartbeat is None else round(maintenant - pair.last_heartbeat, 1)
            ),
            "transitions_total": stats.transitions(adresse),
            "derniere_participation_age_s": stats.age_participation(pair.node_id),
        })

    joignables = sum(1 for p in pairs if p["status"] != "offline")
    consensus = stats.consensus()
    consensus.update({
        "seuil": config["seuil_majorite"],
        "noeuds_configures": len(config["peers"]) + 1,
        # Nœuds pouvant voter maintenant : lui-même + pairs non hors ligne
        "noeuds_joignables": joignables + 1,
    })
    consensus["quorum_possible"] = consensus["noeuds_joignables"] >= consensus["seuil"]

    return {
        "node_id": config["node_id"],
        "uptime_s": round(maintenant - stats.demarrage, 1),
        "grpc": sante_grpc(),
        "consensus": consensus,
        "peers": pairs,
        "heartbeat_intervalle_s": config.get("intervalle_sec_heartbeat"),
        "engagements_actifs": store.count() if store is not None else None,
        "certificat": expiration_certificat(chemin_certificat, horloge),
    }


def _gestionnaire(fournisseur: Callable[[], Dict[str, Any]]):
    class Gestionnaire(BaseHTTPRequestHandler):
        server_version = "FaceIN-node-status"
        sys_version = ""

        def do_GET(self):  # noqa: N802 (nom imposé par http.server)
            if self.path != "/status":
                self.send_error(404)
                return
            try:
                corps = json.dumps(fournisseur(), ensure_ascii=False).encode("utf-8")
                code = 200
            except Exception:
                logger.exception("Construction de l'état de supervision impossible")
                corps, code = b'{"error": "etat indisponible"}', 500
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(corps)))
            self.end_headers()
            self.wfile.write(corps)

        def log_message(self, *args):  # pas de journal par requête
            return

    return Gestionnaire


def port_configure() -> int:
    """NODE_MONITORING_PORT (9101 par défaut, 0 pour désactiver)."""
    brut = os.getenv("NODE_MONITORING_PORT", str(PORT_PAR_DEFAUT)).strip()
    try:
        port = int(brut or "0")
    except ValueError:
        logger.warning("NODE_MONITORING_PORT invalide (%r) : supervision désactivée", brut)
        return 0
    return port if 0 < port < 65536 else 0


def demarrer_serveur_etat(port: int, fournisseur: Callable[[], Dict[str, Any]],
                          hote: str = "0.0.0.0") -> ThreadingHTTPServer:
    """Démarre le serveur /status dans un thread démon et le retourne."""
    serveur = ThreadingHTTPServer((hote, port), _gestionnaire(fournisseur))
    serveur.daemon_threads = True
    threading.Thread(target=serveur.serve_forever, name="etat-supervision", daemon=True).start()
    return serveur
