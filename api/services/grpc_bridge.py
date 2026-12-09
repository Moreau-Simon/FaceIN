"""
Client pont gRPC pour communiquer avec le réseau de noeuds P2P FaceIn.

Interroge un noeud coordinateur avec un timeout de 3 secondes, bascule sur le
noeud suivant en cas d'indisponibilité, et récupère le consensus calculé par le
réseau selon la règle de la majorité qualifiée (seuil de 2/3).
"""

import logging
import os
import json
import time
from pathlib import Path
from threading import Lock
from typing import Any, Optional

# ==============================================================================
# REMARQUE IMPORTANTE :
# Les modules `verification_pb2` et `verification_pb2_grpc` sont générés
# automatiquement à partir du fichier `nodes/shared/proto/verification.proto`.
# Commande de génération :
# python -m grpc_tools.protoc -I nodes/shared/proto --python_out=. --grpc_python_out=. nodes/shared/proto/verification.proto
# ==============================================================================
try:
    import grpc
    _RpcError = grpc.RpcError
except ImportError:
    grpc = None  # type: ignore

    class _RpcError(Exception):
        pass

try:
    import verification_pb2  # type: ignore
    import verification_pb2_grpc  # type: ignore
except ImportError:
    try:
        from api import verification_pb2, verification_pb2_grpc  # type: ignore
    except ImportError:
        verification_pb2 = None  # type: ignore
        verification_pb2_grpc = None  # type: ignore

logger = logging.getLogger("facein.grpc_bridge")

# Configuration des noeuds du réseau de consensus
DEFAULT_NODES = [
    {
        "id": "node-a",
        "host": os.getenv("NODE_A_HOST", "node-a" if os.path.exists("/.dockerenv") else "localhost"),
        "port": int(os.getenv("NODE_A_PORT", "50051")),
    },
    {
        "id": "node-b",
        "host": os.getenv("NODE_B_HOST", "node-b" if os.path.exists("/.dockerenv") else "localhost"),
        "port": int(os.getenv("NODE_B_PORT", "50052")),
    },
    {
        "id": "node-c",
        "host": os.getenv("NODE_C_HOST", "node-c" if os.path.exists("/.dockerenv") else "localhost"),
        "port": int(os.getenv("NODE_C_PORT", "50053")),
    },
]

SEUIL_MAJORITE = 2  # Au moins 2 noeuds sur 3 doivent valider la preuve
TIMEOUT_NOEUD_SECONDES = 3.0
# VerifierPreuve enchaîne, côté nœud coordinateur, une vérification snarkjs locale
# puis le vote des pairs (consensus.timeout_ms) : 3 s ne suffisent pas toujours.
# Un dépassement est coûteux car le nonce est déjà consommé par le coordinateur :
# ce délai doit dépasser snarkjs côté nœud (10 s) plus le vote des pairs.
TIMEOUT_VERIFICATION_SECONDES = float(os.getenv("GRPC_VERIFY_TIMEOUT_SECONDS", "15"))

# Service cible par défaut : connexion au site FaceIN lui-même
SERVICE_CIBLE_DEFAUT = "FaceIn-Gateway"

# Raison renvoyée par un nœud qui ne connaît pas le nonce (nodes/node/network/server.py).
# Un nonce n'existe que sur le nœud qui l'a émis : ce refus n'est pas une décision
# de consensus et autorise le basculement vers le nœud suivant.
RAISON_NONCE_INVALIDE = "nonce invalide ou expiré"

# Raison renvoyée quand le coordinateur a reçu la demande mais n'a pas répondu à
# temps. Il a pu consommer le nonce : basculer vers un autre nœud produirait un
# faux refus « nonce invalide ». La décision est donc définitive (sans failover).
RAISON_DELAI_DEPASSE = (
    "Délai de vérification dépassé par le réseau : veuillez recommencer la connexion."
)
GRPC_CHANNEL_OPTIONS = (
    ("grpc.keepalive_time_ms", 300_000),
    ("grpc.keepalive_timeout_ms", 20_000),
    ("grpc.keepalive_permit_without_calls", 1),
    # Un nœud redémarré redevient joignable en quelques secondes : sans ces
    # bornes, l'attente exponentielle de gRPC peut atteindre 120 s.
    ("grpc.initial_reconnect_backoff_ms", 500),
    ("grpc.max_reconnect_backoff_ms", 5_000),
)

_canaux: dict[str, Any] = {}
_verrou_canaux = Lock()

# Failover rapide (audit M7) : un nœud arrêté faisait attendre chaque appel
# plusieurs secondes avant le basculement (≈ 14 s par connexion).
#  - Avant tout envoi, le canal doit être prêt en moins de
#    GRPC_CONNECT_TIMEOUT_SECONDS : sinon le nœud est ignoré. Rien n'a été
#    envoyé, le nonce n'est donc pas consommé et le basculement est sûr.
#    Un canal déjà connecté répond immédiatement.
#  - Un nœud en échec est essayé en dernier pendant
#    FACEIN_NODE_COOLDOWN_SECONDS, puis retrouve sa place dès qu'il répond.
DELAI_CONNEXION_SECONDES = float(os.getenv("GRPC_CONNECT_TIMEOUT_SECONDS", "1.0"))
DUREE_MISE_A_L_ECART_SECONDES = float(os.getenv("FACEIN_NODE_COOLDOWN_SECONDS", "30"))
_echecs_recents: dict[str, float] = {}
_verrou_echecs = Lock()


def _signaler_echec(node_id: str) -> None:
    with _verrou_echecs:
        _echecs_recents[node_id] = time.monotonic()


def _signaler_succes(node_id: str) -> None:
    with _verrou_echecs:
        _echecs_recents.pop(node_id, None)


def _ordonner_noeuds(nodes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Nœuds sains d'abord (ordre configuré conservé), nœuds en échec récent ensuite."""
    maintenant = time.monotonic()
    with _verrou_echecs:
        en_echec = {
            nid
            for nid, instant in _echecs_recents.items()
            if maintenant - instant < DUREE_MISE_A_L_ECART_SECONDES
        }
    sains = [n for n in nodes if n["id"] not in en_echec]
    return sains + [n for n in nodes if n["id"] in en_echec]


def _canal_pret(channel, node_id: str) -> bool:
    """Vrai si le canal est connecté (ou se connecte) dans le délai court."""
    try:
        grpc.channel_ready_future(channel).result(timeout=DELAI_CONNEXION_SECONDES)
        return True
    except Exception:
        logger.warning(
            "[%s] Canal non prêt en %.1f s : nœud ignoré pour cette demande.",
            node_id,
            DELAI_CONNEXION_SECONDES,
        )
        _signaler_echec(node_id)
        return False


def _creer_canal(target: str):
    """Retourne le canal gRPC partagé pour cette cible."""
    with _verrou_canaux:
        channel = _canaux.get(target)
        if channel is not None:
            return channel

        tls_enabled = os.getenv("TLS_ENABLED", "true").strip().lower()
        if tls_enabled not in {"1", "true", "yes", "on"}:
            channel = grpc.insecure_channel(
                target,
                options=GRPC_CHANNEL_OPTIONS,
            )
        else:
            ca_path = os.getenv("TLS_CA_CERT", "/app/certs/ca.crt")
            cert_path = os.getenv("TLS_CERT")
            key_path = os.getenv("TLS_KEY")
            if not cert_path or not key_path:
                raise RuntimeError(
                    "TLS_CERT et TLS_KEY doivent être configurés "
                    "quand TLS_ENABLED=true"
                )

            credentials = grpc.ssl_channel_credentials(
                root_certificates=Path(ca_path).read_bytes(),
                private_key=Path(key_path).read_bytes(),
                certificate_chain=Path(cert_path).read_bytes(),
            )
            channel = grpc.secure_channel(
                target,
                credentials,
                options=GRPC_CHANNEL_OPTIONS,
            )

        _canaux[target] = channel
        return channel


def fermer_canaux() -> None:
    """Ferme et oublie les canaux gRPC partagés."""
    with _verrou_canaux:
        channels = tuple(_canaux.values())
        _canaux.clear()
    for channel in channels:
        channel.close()


def verifier_sante_noeuds(timeout_sec: float = 1.0) -> dict[str, Any]:
    """Sonde la disponibilité des nœuds gRPC configurés sans bloquer le démarrage.

    Retourne le nombre de nœuds joignables et si le quorum minimal (2/3) est atteint.
    """
    nodes = DEFAULT_NODES
    quorum_requis = min(2, len(nodes)) if nodes else 0

    if grpc is None:
        return {
            "noeuds_configures": len(nodes),
            "noeuds_disponibles": 0,
            "quorum_atteint": False,
        }

    disponibles = 0
    for node in nodes:
        try:
            channel = _creer_canal(f"{node['host']}:{node['port']}")
            grpc.channel_ready_future(channel).result(timeout=timeout_sec)
            disponibles += 1
        except Exception:
            continue

    return {
        "noeuds_configures": len(nodes),
        "noeuds_disponibles": disponibles,
        "quorum_atteint": disponibles >= quorum_requis and quorum_requis > 0,
    }


def etat_noeuds_backoffice(
    preuves_traitees: Optional[dict[str, int]] = None,
    timeout_sec: float = 0.5,
) -> list[dict[str, Any]]:
    """Retourne l'état et la latence mesurée de chaque nœud configuré."""
    counts = preuves_traitees or {}
    result = []
    for node in DEFAULT_NODES:
        start = time.perf_counter()
        online = False
        latency_ms = None
        if grpc is not None:
            try:
                channel = _creer_canal(f"{node['host']}:{node['port']}")
                grpc.channel_ready_future(channel).result(timeout=timeout_sec)
                latency_ms = round((time.perf_counter() - start) * 1000)
                online = True
            except Exception as exc:
                logger.debug(
                    "[%s] Sonde backoffice indisponible : %s",
                    node["id"],
                    type(exc).__name__,
                )
        result.append(
            {
                "name": node["id"],
                "address": f"{node['host']}:{node['port']}",
                "latencyMs": latency_ms,
                "handledCount": int(counts.get(node["id"], 0)),
                "online": online,
            }
        )
    return result


def _verifier_noeud_unitaire(
    node: dict[str, Any],
    user_id: str,
    proof_json_str: str,
    nonce: str,
    public_signals: Optional[list[str]] = None,
    service_cible: str = SERVICE_CIBLE_DEFAUT,
) -> Optional[dict[str, Any]]:
    """
    Appelle la méthode `VerifierPreuve` sur un noeud gRPC spécifique (noeud initiateur).
    
    Retourne un dictionnaire contenant les détails complets du consensus si le noeud a répondu,
    ou None si le noeud est injoignable (déclenche le basculement/failover).
    """
    node_id = node["id"]
    host = node["host"]
    port = node["port"]
    target = f"{host}:{port}"

    if grpc is None or verification_pb2 is None or verification_pb2_grpc is None:
        logger.error("[%s] Protobuf/gRPC non compilé ou indisponible.", node_id)
        return None

    try:
        channel = _creer_canal(target)
        if not _canal_pret(channel, node_id):
            return None
        stub = verification_pb2_grpc.VerificationServiceStub(channel)

        # Encodage sécurisé de la preuve Groth16 en bytes pour conformité Protobuf
        if isinstance(proof_json_str, (bytes, bytearray)):
            preuve_bytes = bytes(proof_json_str)
        elif isinstance(proof_json_str, dict):
            preuve_bytes = json.dumps(proof_json_str).encode("utf-8")
        else:
            preuve_bytes = str(proof_json_str).encode("utf-8")

        demande = verification_pb2.DemandeVerification(
            utilisateur_id=user_id,
            preuve_zkp=preuve_bytes,
            nonce=nonce,
            timestamp=int(time.time()),
            service_cible=service_cible,
            appareil_signature="",
            public_signals=[str(s) for s in (public_signals or [])],
        )

        reponse = stub.VerifierPreuve(demande, timeout=TIMEOUT_VERIFICATION_SECONDES)
        _signaler_succes(node_id)

        votes_map = {}
        votes_recus_list = []
        for v in getattr(reponse, "votes_recus", []):
            votes_map[v.noeud_id] = bool(v.vote_pour)
            votes_recus_list.append(
                {
                    "noeud_id": v.noeud_id,
                    "vote_pour": bool(v.vote_pour),
                    "raison": str(v.raison or ""),
                }
            )

        coordinateur = str(getattr(reponse, "coordinateur_id", "") or node_id)
        nb_pour = int(
            getattr(reponse, "nb_votes_pour", 1 if reponse.accepte else 0)
        )
        nb_contre = int(
            getattr(reponse, "nb_votes_contre", 0 if reponse.accepte else 1)
        )
        noeuds_indispos = [
            str(n) for n in getattr(reponse, "noeuds_indisponibles", [])
        ]
        seuil = int(getattr(reponse, "seuil_requis", 2))

        logger.info(
            "[%s] Réponse reçue du coordinateur : accepte=%s, pour=%d, contre=%d, seuil=%d, raison='%s'",
            coordinateur,
            reponse.accepte,
            nb_pour,
            nb_contre,
            seuil,
            reponse.raison_refus,
        )

        return {
            "node_id": node_id,
            "accepte": bool(reponse.accepte),
            "token": str(reponse.token or ""),
            "raison_refus": str(reponse.raison_refus or ""),
            "coordinateur_id": coordinateur,
            "votes": votes_map,
            "votes_recus": votes_recus_list,
            "nb_votes_pour": nb_pour,
            "nb_votes_contre": nb_contre,
            "noeuds_indisponibles": noeuds_indispos,
            "seuil_requis": seuil,
        }

    except _RpcError as rpc_error:
        code = rpc_error.code() if hasattr(rpc_error, "code") else None
        if grpc is not None and code == grpc.StatusCode.DEADLINE_EXCEEDED:
            # La demande a pu être traitée (nonce consommé) : pas de failover.
            logger.warning(
                "[%s] Délai de %.1f s dépassé sur le coordinateur %s : refus sans basculement.",
                node_id,
                TIMEOUT_VERIFICATION_SECONDES,
                target,
            )
            return {
                "node_id": node_id,
                "accepte": False,
                "token": "",
                "raison_refus": RAISON_DELAI_DEPASSE,
                "coordinateur_id": node_id,
                "votes": {},
                "votes_recus": [],
                "nb_votes_pour": 0,
                "nb_votes_contre": 0,
                "noeuds_indisponibles": [],
                "seuil_requis": SEUIL_MAJORITE,
            }
        logger.warning(
            "[%s] Erreur de communication gRPC vers %s (%s).",
            node_id,
            target,
            rpc_error,
        )
        _signaler_echec(node_id)
        return None

    except Exception as exc:
        logger.warning(
            "[%s] Exception lors de l'appel gRPC vers %s : %s.",
            node_id,
            target,
            exc,
        )
        _signaler_echec(node_id)
        return None


def verify_on_nodes(
    user_id: str,
    proof_json_str: str,
    nonce: str,
    nodes: Optional[list[dict[str, Any]]] = None,
    public_signals: Optional[list[str]] = None,
    service_cible: str = SERVICE_CIBLE_DEFAUT,
) -> dict[str, Any]:
    """
    Délègue la vérification biométrique ZKP au réseau de pairs via un noeud initiateur.

    Architecture (Sujet FaceIN P2P) :
    1. L'API Gateway contacte un seul noeud coordinateur (noeud initiateur).
    2. Ce noeud valide la preuve localement et orchestre le consensus décentralisé
       en interrogeant ses pairs via le RPC interne `ConsensusService.DemanderVote`.
    3. Si le premier noeud est injoignable (panne, arrêt), le failover tente le noeud suivant.
    4. Si le coordinateur a répondu par un refus (consensus négatif), aucun failover n'est tenté.
    5. Exception : un refus « nonce inconnu » (RAISON_NONCE_INVALIDE) précède tout consensus.
       Le nonce n'existe que sur le nœud qui l'a émis, qui n'est pas forcément le premier
       de la liste : le nœud suivant est alors essayé. Aucun rejeu n'est possible, car
       chaque nœud retire le nonce dès sa présentation.
    6. Les votes et résultats retournés sont les informations authentiques du consensus.
    """
    target_nodes = nodes or DEFAULT_NODES
    total_nodes = len(target_nodes)
    seuil_defaut = (total_nodes // 2) + 1

    noeuds_indisponibles_cumules: list[str] = []
    noeuds_sans_nonce: list[str] = []

    # Tentative d'interrogation séquentielle avec failover sur panne réseau/timeout ;
    # les nœuds en échec récent sont essayés en dernier.
    for node in _ordonner_noeuds(target_nodes):
        node_id = node["id"]
        logger.info("Délégation du consensus au noeud initiateur [%s]...", node_id)
        resultat = _verifier_noeud_unitaire(
            node=node,
            user_id=user_id,
            proof_json_str=proof_json_str,
            nonce=nonce,
            public_signals=public_signals,
            service_cible=service_cible,
        )

        if resultat is None:
            logger.warning(
                "[%s] Noeud injoignable, basculement vers le noeud suivant...",
                node_id,
            )
            noeuds_indisponibles_cumules.append(node_id)
            continue

        if not resultat["accepte"] and resultat.get("raison_refus") == RAISON_NONCE_INVALIDE:
            logger.info(
                "[%s] Nonce inconnu de ce noeud, essai du noeud suivant...",
                node_id,
            )
            noeuds_sans_nonce.append(node_id)
            continue

        # Le nœud coordinateur a répondu (communication réussie).
        # Règle : Une décision négative calculée NE DOIT PAS être relancée par failover.
        accepte = bool(resultat["accepte"])
        coordinateur = resultat.get("coordinateur_id") or node_id
        votes = resultat.get("votes", {})
        nb_pour = resultat.get("nb_votes_pour", 1 if accepte else 0)
        nb_contre = resultat.get("nb_votes_contre", 0 if accepte else 1)
        seuil = resultat.get("seuil_requis", seuil_defaut)
        indispos = list(
            dict.fromkeys(
                resultat.get("noeuds_indisponibles", [])
                + noeuds_indisponibles_cumules
            )
        )

        majority_str = f"{nb_pour}/{total_nodes}"

        logger.info(
            "Consensus résolu par le réseau via l'initiateur [%s] : accepte=%s (pour=%d, contre=%d, seuil=%d, raison='%s')",
            coordinateur,
            accepte,
            nb_pour,
            nb_contre,
            seuil,
            resultat.get("raison_refus", ""),
        )

        return {
            "consensus": accepte,
            "votes": votes,
            "majority": majority_str,
            "initiator": coordinateur,
            "token": resultat.get("token", ""),
            "reason": resultat.get("raison_refus", ""),
            "nb_votes_pour": nb_pour,
            "nb_votes_contre": nb_contre,
            "noeuds_indisponibles": indispos,
            "seuil_requis": seuil,
        }

    if noeuds_sans_nonce:
        # Au moins un nœud a répondu, mais aucun ne détenait ce nonce valide.
        logger.warning("Nonce refusé par tous les noeuds joignables (%s).", ", ".join(noeuds_sans_nonce))
        return {
            "consensus": False,
            "votes": {},
            "majority": f"0/{total_nodes}",
            "initiator": None,
            "token": None,
            "reason": RAISON_NONCE_INVALIDE,
            "nb_votes_pour": 0,
            "nb_votes_contre": 0,
            "noeuds_indisponibles": noeuds_indisponibles_cumules,
            "seuil_requis": seuil_defaut,
        }

    # Cas où tous les noeuds gRPC sont injoignables
    logger.warning("Tous les noeuds du réseau de consensus sont injoignables.")

    return {
        "consensus": False,
        "votes": {},
        "majority": f"0/{total_nodes}",
        "initiator": None,
        "token": None,
        "reason": "Tous les nœuds de vérification sont injoignables",
        "nb_votes_pour": 0,
        "nb_votes_contre": 0,
        "noeuds_indisponibles": [n["id"] for n in target_nodes],
        "seuil_requis": seuil_defaut,
    }


def request_nonce_from_node(
    user_id: str,
    nodes: Optional[list[dict[str, Any]]] = None,
    service_cible: str = SERVICE_CIBLE_DEFAUT,
) -> tuple[Optional[str], Optional[int]]:
    """
    Interroge le réseau de noeuds gRPC pour obtenir un nonce anti-rejeu éphémère.

    Appelle la méthode RPC `VerificationService.DemanderNonce` sur le noeud coordinateur.
    En cas d'échec ou d'indisponibilité du premier noeud, bascule automatiquement (failover)
    sur les noeuds suivants de la liste.

    Retourne :
        tuple : (nonce_str, expiration_timestamp_secondes) ou (None, None) en cas d'échec total.
    """
    if grpc is None or verification_pb2 is None or verification_pb2_grpc is None:
        logger.warning(
            "Protobuf/gRPC indisponible. Impossible de demander un nonce gRPC."
        )
        return None, None

    target_nodes = nodes or DEFAULT_NODES

    for node in _ordonner_noeuds(target_nodes):
        node_id = node["id"]
        host = node["host"]
        port = node["port"]
        target = f"{host}:{port}"

        try:
            channel = _creer_canal(target)
            if not _canal_pret(channel, node_id):
                continue
            stub = verification_pb2_grpc.VerificationServiceStub(channel)

            # Le nonce est lié au service : le nœud refusera de le consommer pour un autre.
            demande = verification_pb2.DemandeNonce(
                utilisateur_id=user_id,
                service_cible=service_cible,
            )
            reponse = stub.DemanderNonce(demande, timeout=TIMEOUT_NOEUD_SECONDES)

            if reponse and reponse.nonce:
                _signaler_succes(node_id)
                # Normalisation du timestamp d'expiration en secondes
                raw_exp = reponse.expiration_timestamp
                exp_seconds = int(raw_exp / 1000) if raw_exp > 100_000_000_000 else int(raw_exp)
                logger.info(
                    "[%s] Nonce anti-rejeu délivré avec succès pour '%s'",
                    node_id,
                    user_id,
                )
                return str(reponse.nonce), exp_seconds

        except _RpcError as rpc_err:
            logger.warning(
                "[%s] Erreur RPC lors de la demande de nonce sur %s : %s",
                node_id,
                target,
                rpc_err,
            )
            _signaler_echec(node_id)
            continue
        except Exception as exc:
            logger.warning(
                "[%s] Exception lors de la demande de nonce sur %s : %s",
                node_id,
                target,
                exc,
            )
            continue

    logger.warning("Aucun noeud gRPC n'a pu délivrer de nonce.")
    return None, None


def propagate_commitment_to_nodes(
    user_id: str,
    commitment: str,
    nodes: Optional[list[dict[str, Any]]] = None,
) -> dict[str, Any]:
    """
    Propage l'engagement enregistré aux 3 nœuds de vérification gRPC.
    Exige la confirmation d'au moins 2/3 des nœuds (quorum) pour considérer la propagation réussie.
    """
    target_nodes = nodes or DEFAULT_NODES

    # Sans gRPC, aucun nœud n'a confirmé : jamais de succès simulé.
    if grpc is None or verification_pb2 is None or verification_pb2_grpc is None:
        logger.error("Protobuf/gRPC non disponible : propagation de l'engagement impossible.")
        return {
            "success": False,
            "quorum": False,
            "confirmations": {n["id"]: False for n in target_nodes},
            "majority": f"0/{len(target_nodes)}",
        }

    confirmations: dict[str, bool] = {}
    now_ms = int(time.time() * 1000)

    for node in target_nodes:
        node_id = node["id"]
        target = f"{node['host']}:{node['port']}"
        try:
            channel = _creer_canal(target)
            if not _canal_pret(channel, node_id):
                # Nœud injoignable : non confirmé, rattrapé par la synchronisation Merkle.
                confirmations[node_id] = False
                continue
            stub = verification_pb2_grpc.VerificationServiceStub(channel)
            demande = verification_pb2.DemandeEnregistrementEngagement(
                utilisateur_id=user_id,
                commitment=commitment,
                timestamp=now_ms,
            )
            reponse = stub.EnregistrerEngagement(demande, timeout=TIMEOUT_NOEUD_SECONDES)
            confirmations[node_id] = bool(reponse and reponse.succes)
            if confirmations[node_id]:
                logger.info("[%s] Engagement propagé avec succès pour '%s'", node_id, user_id)
            else:
                logger.warning("[%s] Nœud a rejeté l'engagement pour '%s'", node_id, user_id)
        except Exception as exc:
            logger.warning("[%s] Échec de propagation vers %s : %s", node_id, target, exc)
            confirmations[node_id] = False

    nb_succes = sum(1 for v in confirmations.values() if v)
    quorum_atteint = nb_succes >= SEUIL_MAJORITE

    return {
        "success": quorum_atteint,
        "quorum": quorum_atteint,
        "confirmations": confirmations,
        "majority": f"{nb_succes}/{len(target_nodes)}",
    }


def propagate_revocation_to_nodes(
    user_id: str,
    raison: str = "",
    nodes: Optional[list[dict[str, Any]]] = None,
) -> dict[str, Any]:
    """Propage la révocation d'un engagement aux 3 nœuds gRPC."""
    target_nodes = nodes or DEFAULT_NODES

    # Sans gRPC, aucun nœud n'a révoqué : jamais de succès simulé (la suppression
    # d'un compte serait sinon acceptée alors que les nœuds l'authentifient encore).
    if grpc is None or verification_pb2 is None or verification_pb2_grpc is None:
        logger.error("Protobuf/gRPC non disponible : révocation impossible.")
        return {
            "success": False,
            "quorum": False,
            "confirmations": {n["id"]: False for n in target_nodes},
            "majority": f"0/{len(target_nodes)}",
        }

    confirmations: dict[str, bool] = {}
    now_ms = int(time.time() * 1000)

    for node in target_nodes:
        node_id = node["id"]
        target = f"{node['host']}:{node['port']}"
        try:
            channel = _creer_canal(target)
            if not _canal_pret(channel, node_id):
                # Nœud injoignable : non confirmé, rattrapé par la synchronisation Merkle.
                confirmations[node_id] = False
                continue
            stub = verification_pb2_grpc.VerificationServiceStub(channel)
            demande = verification_pb2.DemandeRevocationEngagement(
                utilisateur_id=user_id,
                raison=raison,
                timestamp=now_ms,
            )
            reponse = stub.RevoquerEngagement(demande, timeout=TIMEOUT_NOEUD_SECONDES)
            confirmations[node_id] = bool(reponse and reponse.succes)
        except Exception as exc:
            logger.warning("[%s] Échec de révocation vers %s : %s", node_id, target, exc)
            confirmations[node_id] = False

    nb_succes = sum(1 for v in confirmations.values() if v)
    return {
        "success": nb_succes >= SEUIL_MAJORITE,
        "quorum": nb_succes >= SEUIL_MAJORITE,
        "confirmations": confirmations,
        "majority": f"{nb_succes}/{len(target_nodes)}",
    }

