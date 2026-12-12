"""
Point d'entrée d'un noeud de vérification.

Important :
- Ce fichier est UNIQUE pour tous les noeuds.
- node-a, node-b et node-c utilisent exactement le même code.
- Leur identité et leur configuration viennent des variables
  d'environnement définies dans docker-compose.yml.
"""

from concurrent.futures import ThreadPoolExecutor, as_completed
import logging
import os
import signal
import time
from threading import Event, Thread

import grpc
from grpc_health.v1 import health_pb2, health_pb2_grpc

from store.engagements import EngagementsStore

from config import ErreurConfiguration, charger_configuration
from consensus.validation import (
    VoteExecutor,
    decider,
    VerificateurZKP,
    prechauffer_verificateur,
    verifier_absence_mock_en_production,
)
from merkle.sync import synchroniser_tous_les_pairs
from monitoring.etat import (
    SanteGrpcEnCache,
    StatistiquesNoeud,
    construire_etat,
    demarrer_serveur_etat,
    port_configure,
)
from network.peer_client import (
    creer_canal_securise,
    demander_vote,
    envoyer_heartbeat,
    fermer_canaux,
)
from network.peers import PeerRegistry, formater_adresse_pair
from network.server import ErreurDemarrageServeur, start_grpc_server
from verification.nonces import NonceStore

# ---------------------------------------------------------------------------
# Configuration des logs
# ---------------------------------------------------------------------------

logging.basicConfig(
    level=logging.INFO,
    format="[%(asctime)s] [%(levelname)s] %(message)s",
)

logger = logging.getLogger(__name__)

GRACEFUL_SHUTDOWN_SECONDS = 8

# Compteurs publiés pour la supervision (monitoring/etat.py), créés par main()
_STATISTIQUES: StatistiquesNoeud | None = None


def _journaliser_changement_etat(
    node_id: str,
    address: str,
    ancien: str,
    nouveau: str,
    raison: str | None = None,
    niveau: int = logging.INFO,
) -> None:
    """Journalise uniquement les transitions d'état d'un pair."""
    if ancien == nouveau:
        return

    if _STATISTIQUES is not None:
        _STATISTIQUES.enregistrer_transition(address, ancien, nouveau)

    suffixe = f" ({raison})" if raison else ""
    logger.log(
        niveau,
        "[%s] État de %s : %s -> %s%s",
        node_id,
        address,
        ancien,
        nouveau,
        suffixe,
    )


def _traiter_echec(
    registre: PeerRegistry,
    node_id: str,
    host: str,
    port: int,
    raison: str,
    niveau: int,
) -> None:
    """Enregistre un échec de battement de cœur et journalise la transition."""
    ancien, nouveau = registre.record_failure(host, port, raison)
    _journaliser_changement_etat(
        node_id,
        formater_adresse_pair(host, port),
        ancien,
        nouveau,
        raison,
        niveau,
    )


def _extraire_erreur_grpc(error: grpc.RpcError) -> tuple[str, str, str]:
    """Retourne une raison concise et les détails utiles au diagnostic."""
    code_method = getattr(error, "code", None)
    details_method = getattr(error, "details", None)
    if not callable(code_method) or not callable(details_method):
        return str(error), "", ""

    code = code_method()
    details = details_method()
    code_texte = getattr(code, "name", str(code)) if code is not None else ""
    details_texte = details.strip() if isinstance(details, str) else ""
    raison = ": ".join(part for part in (code_texte, details_texte) if part)
    return raison or str(error), code_texte, details_texte

# ---------------------------------------------------------------------------
# Programme principal
# ---------------------------------------------------------------------------

def main():
    """
    Démarre le noeud et vérifie périodiquement la disponibilité de ses pairs.

    Les battements de cœur sont envoyés en parallèle aux pairs. Une erreur de
    communication avec un pair n'empêche pas le traitement des autres.
    """

    try:
        verifier_absence_mock_en_production()
    except RuntimeError as exc:
        logger.error("Démarrage refusé : %s", exc)
        raise SystemExit(1) from exc

    try:
        config = charger_configuration()
    except ErreurConfiguration as exc:
        logger.error("Configuration invalide : %s", exc)
        raise SystemExit(1) from exc

    registre = PeerRegistry()
    for peer in config["peers"]:
        registre.register_peer(peer["host"], peer["port"])

    nonces = NonceStore()
    store = EngagementsStore()
    verifier = VerificateurZKP(store)
    # Charge Node, snarkjs et la courbe BN254 avant le premier vote : faits à la
    # première preuve, ils dépassent le délai de consensus et la connexion échoue.
    prechauffer_verificateur()
    vote_executor = VoteExecutor(
        max_workers=min(10, max(1, len(config["peers"]))),
        max_pending=10,
    )

    def interroger_pair(pair, demande, timeout_s):
        return demander_vote(
            pair.host,
            pair.port,
            demande,
            timeout_s,
        )

    global _STATISTIQUES
    statistiques = StatistiquesNoeud()
    _STATISTIQUES = statistiques

    def decider_fn(demande):
        debut = time.monotonic()
        try:
            resultat = decider(
                demande,
                registre.get_non_offline_peers(),
                verifier,
                interroger_pair,
                config["seuil_majorite"],
                config["timeout_ms_consensus"] / 1000,
                vote_executor,
                node_id=config["node_id"],
                return_details=True,
            )
        except Exception:
            statistiques.enregistrer_erreur_decision(time.monotonic() - debut)
            raise
        statistiques.enregistrer_decision(resultat, time.monotonic() - debut)
        return resultat

    def controle_grpc_local():
        """grpc.health.v1 sur ce nœud, avec sa propre identité mTLS."""
        canal = creer_canal_securise(
            formater_adresse_pair(config["node_id"], config["port"])
        )
        reponse = health_pb2_grpc.HealthStub(canal).Check(
            health_pb2.HealthCheckRequest(), timeout=2
        )
        if reponse.status != health_pb2.HealthCheckResponse.SERVING:
            raise RuntimeError("NOT_SERVING")

    logger.info(
        "[%s] Initialisation du noeud sur le port %s",
        config["node_id"],
        config["port"],
    )

    logger.info(
        "[%s] Pairs configurés : %s",
        config["node_id"],
        config["peers"],
    )

    logger.info(
        "[%s] Nombre d'engagements chargés au démarrage : %d",
        config["node_id"],
        store.count(),
    )

    try:
        server = start_grpc_server(
            config["node_id"],
            config["port"],
            verifier,
            nonces,
            decider_fn,
            peers=config["peers"],
        )
    except ErreurDemarrageServeur as exc:
        vote_executor.close()
        logger.error("Échec du démarrage du serveur gRPC : %s", exc)
        raise SystemExit(1) from exc
        
    logger.info(
        "[%s] Nœud prêt ; %d pair(s) configuré(s)",
        config["node_id"],
        len(config["peers"]),
    )

    # État en lecture seule pour la supervision (GET /status, réseau interne)
    serveur_etat = None
    port_etat = port_configure()
    if port_etat:
        sante_grpc = SanteGrpcEnCache(controle_grpc_local)
        try:
            serveur_etat = demarrer_serveur_etat(
                port_etat,
                lambda: construire_etat(
                    config,
                    registre,
                    statistiques,
                    sante_grpc.lire,
                    store,
                    os.getenv("TLS_CERT"),
                ),
            )
            logger.info(
                "[%s] État de supervision publié sur le port %s (/status)",
                config["node_id"],
                port_etat,
            )
        except OSError as exc:
            logger.warning(
                "[%s] État de supervision non publié : %s", config["node_id"], exc
            )

    arret_demande = Event()
    signaux = (signal.SIGINT, signal.SIGTERM)
    gestionnaires_precedents = {}

    def demander_arret(_signum, _frame):
        arret_demande.set()

    def _boucle_sync_merkle():
        intervalle = config.get("intervalle_sec_merkle", 30)
        while not arret_demande.wait(intervalle):
            try:
                # Rétention RGPD : traces de révocation expirées supprimées
                # même sur un nœud sans nouvelle révocation.
                store.purger_revocations()
                pairs_actifs = registre.get_non_offline_peers()
                if pairs_actifs:
                    synchroniser_tous_les_pairs(
                        node_id=config["node_id"],
                        peers=pairs_actifs,
                        store=store,
                        timeout_sec=config.get("timeout_sec_heartbeat", 2),
                    )
            except Exception:
                logger.exception(
                    "[%s] Erreur inattendue dans la boucle de synchronisation Merkle",
                    config["node_id"],
                )

    thread_merkle = Thread(
        target=_boucle_sync_merkle,
        name=f"merkle-sync-{config['node_id']}",
        daemon=True,
    )
    thread_merkle.start()

    try:
        for signe in signaux:
            gestionnaires_precedents[signe] = signal.getsignal(signe)
            signal.signal(signe, demander_arret)

        with ThreadPoolExecutor(
            max_workers=max(1, len(config["peers"]))
        ) as executor:
            while not arret_demande.is_set():
                futures = {
                    executor.submit(
                        envoyer_heartbeat,
                        config["node_id"],
                        peer["host"],
                        peer["port"],
                        config["timeout_sec_heartbeat"],
                    ): peer
                    for peer in config["peers"]
                }

                for future in as_completed(futures):
                    peer = futures[future]
                    address = formater_adresse_pair(
                        peer["host"], peer["port"]
                    )
                    try:
                        try:
                            resultat = future.result()
                        except grpc.RpcError as error:
                            raison, code, details = _extraire_erreur_grpc(
                                error
                            )
                            logger.debug(
                                "[%s] Détails de l'erreur gRPC vers %s : "
                                "code=%s, détails=%s, erreur=%s",
                                config["node_id"],
                                address,
                                code,
                                details,
                                error,
                                exc_info=True,
                            )
                            _traiter_echec(
                                registre,
                                config["node_id"],
                                peer["host"],
                                peer["port"],
                                raison,
                                logging.WARNING,
                            )
                            continue
                        except Exception:
                            logger.exception(
                                "[%s] Erreur inattendue pendant l'appel "
                                "battement de cœur vers %s ; le traitement des "
                                "autres pairs continue",
                                config["node_id"],
                                address,
                            )
                            continue

                        try:
                            node_id_pair, en_sante = resultat
                            if en_sante:
                                if (
                                    node_id_pair.strip().casefold()
                                    == config["node_id"].casefold()
                                ):
                                    raise ValueError(
                                        "Le pair annonce l'identité locale "
                                        f"{config['node_id']!r}"
                                    )
                                ancien, nouveau = registre.record_heartbeat(
                                    peer["host"],
                                    peer["port"],
                                    node_id_pair,
                                )
                                _journaliser_changement_etat(
                                    config["node_id"],
                                    address,
                                    ancien,
                                    nouveau,
                                )
                            else:
                                raison = "Le pair se déclare indisponible"
                                _traiter_echec(
                                    registre,
                                    config["node_id"],
                                    peer["host"],
                                    peer["port"],
                                    raison,
                                    logging.WARNING,
                                )
                        except ValueError as error:
                            _traiter_echec(
                                registre,
                                config["node_id"],
                                peer["host"],
                                peer["port"],
                                str(error),
                                logging.ERROR,
                            )
                    except Exception:
                        logger.exception(
                            "[%s] Erreur inattendue pendant le traitement "
                            "du battement de cœur vers %s ; le traitement des "
                            "autres pairs continue",
                            config["node_id"],
                            address,
                        )

                arret_demande.wait(config["intervalle_sec_heartbeat"])

    except KeyboardInterrupt:
        arret_demande.set()
    finally:
        if serveur_etat is not None:
            serveur_etat.shutdown()
            serveur_etat.server_close()
        server.stop(GRACEFUL_SHUTDOWN_SECONDS).wait()
        vote_executor.close()
        fermer_canaux()
        for signe, gestionnaire in gestionnaires_precedents.items():
            signal.signal(signe, gestionnaire)
        logger.info(
            "[%s] Noeud arrêté",
            config["node_id"],
        )


# ---------------------------------------------------------------------------
# Lancement
# ---------------------------------------------------------------------------

if __name__ == "__main__":
    main()