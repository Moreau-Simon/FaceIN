"""
Tests de la vérification lors de la connexion (site FaceIN et site client).

Couvre :
- la liaison du nonce, des défis de vie et du jeton au service demandeur ;
- le refus d'un service non autorisé avant toute consommation du nonce ;
- le basculement vers le nœud émetteur quand un nœud ne connaît pas le nonce.
"""

import os
import sys
import time
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

os.environ.setdefault("STORE_BACKEND", "memory")

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
API_DIR = os.path.dirname(CURRENT_DIR)
if API_DIR not in sys.path:
    sys.path.insert(0, API_DIR)

from models import AuthenticateRequest  # noqa: E402
from services import grpc_bridge, jwt_manager, liveness, rate_limiter, store  # noqa: E402

NONCE = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
PREUVE = {"pi_a": ["1", "2"], "pi_b": [["1", "2"], ["3", "4"]], "pi_c": ["1", "2"]}
ENGAGEMENT = "123456789"
PARTENAIRE = "boutique-partenaire"
NOEUDS = [
    {"id": "node-a", "host": "127.0.0.1", "port": 50051},
    {"id": "node-b", "host": "127.0.0.1", "port": 50052},
    {"id": "node-c", "host": "127.0.0.1", "port": 50053},
]


def _signaux(nonce=NONCE):
    val = int(nonce, 16)
    return [ENGAGEMENT, "16000000", str(val >> 128), str(val & ((1 << 128) - 1))]


def _rapport(user_id, service, nonce=NONCE):
    expires_at = int(time.time()) + 60
    defis, jeton = liveness.preparer_defis(user_id, nonce, expires_at, service)
    debut = 1_700_000_000_000
    executes = [
        {"type": cle, "debut_ms": debut + i * 2000, "fin_ms": debut + i * 2000 + 900}
        for i, cle in enumerate(defis)
    ]
    anti_spoof = {"score": 0.82, "texture": 0.74, "profondeur": 0.68, "mouvement": 0.85, "ecran": 0.08, "frames": 48, "alertes": []}
    return {"expires_at": expires_at, "jeton": jeton, "defis": executes, "anti_spoof": anti_spoof}


def _reponse_noeud(node_id, accepte, raison=""):
    return {
        "node_id": node_id,
        "accepte": accepte,
        "token": "",
        "raison_refus": raison,
        "coordinateur_id": node_id,
        "votes": {node_id: accepte},
        "votes_recus": [],
        "nb_votes_pour": 2 if accepte else 0,
        "nb_votes_contre": 0 if accepte else 2,
        "noeuds_indisponibles": [],
        "seuil_requis": 2,
    }


class TestBasculementNonce(unittest.TestCase):
    """Le nonce n'existe que sur le nœud émetteur : verify_on_nodes doit le retrouver."""

    def setUp(self):
        grpc_bridge._echecs_recents.clear()
        self.addCleanup(grpc_bridge._echecs_recents.clear)

    def test_bascule_vers_le_noeud_emetteur(self):
        appels = []

        def faux(node, user_id, proof_json_str, nonce, public_signals=None, service_cible=None):
            appels.append(node["id"])
            if node["id"] == "node-a":
                return _reponse_noeud("node-a", False, grpc_bridge.RAISON_NONCE_INVALIDE)
            return _reponse_noeud(node["id"], True)

        with patch.object(grpc_bridge, "_verifier_noeud_unitaire", side_effect=faux):
            res = grpc_bridge.verify_on_nodes("alice", "{}", NONCE, nodes=NOEUDS)

        self.assertTrue(res["consensus"])
        self.assertEqual(res["initiator"], "node-b")
        self.assertEqual(appels, ["node-a", "node-b"])

    def test_nonce_inconnu_partout_est_refuse(self):
        with patch.object(
            grpc_bridge,
            "_verifier_noeud_unitaire",
            side_effect=lambda node, *a, **k: _reponse_noeud(
                node["id"], False, grpc_bridge.RAISON_NONCE_INVALIDE
            ),
        ):
            res = grpc_bridge.verify_on_nodes("alice", "{}", NONCE, nodes=NOEUDS)

        self.assertFalse(res["consensus"])
        self.assertEqual(res["reason"], grpc_bridge.RAISON_NONCE_INVALIDE)

    def test_refus_de_consensus_reste_definitif(self):
        appels = []

        def faux(node, *a, **k):
            appels.append(node["id"])
            return _reponse_noeud(node["id"], False, "Consensus non atteint (1/3)")

        with patch.object(grpc_bridge, "_verifier_noeud_unitaire", side_effect=faux):
            res = grpc_bridge.verify_on_nodes("alice", "{}", NONCE, nodes=NOEUDS)

        self.assertFalse(res["consensus"])
        self.assertEqual(appels, ["node-a"])

    def test_service_cible_transmis_aux_noeuds(self):
        recus = []

        def faux(node, user_id, proof_json_str, nonce, public_signals=None, service_cible=None):
            recus.append(service_cible)
            return _reponse_noeud(node["id"], True)

        with patch.object(grpc_bridge, "_verifier_noeud_unitaire", side_effect=faux):
            grpc_bridge.verify_on_nodes("alice", "{}", NONCE, nodes=NOEUDS, service_cible=PARTENAIRE)

        self.assertEqual(recus, [PARTENAIRE])

    def test_demande_de_nonce_porte_le_service(self):
        demande_nonce = Mock(return_value="demande")
        stub = Mock()
        stub.DemanderNonce.return_value = SimpleNamespace(nonce=NONCE, expiration_timestamp=123)
        with patch.object(grpc_bridge, "grpc", Mock()), patch.object(
            grpc_bridge, "_creer_canal", return_value=object()
        ), patch.object(
            grpc_bridge, "verification_pb2", SimpleNamespace(DemandeNonce=demande_nonce)
        ), patch.object(
            grpc_bridge,
            "verification_pb2_grpc",
            SimpleNamespace(VerificationServiceStub=Mock(return_value=stub)),
        ):
            grpc_bridge.request_nonce_from_node("alice", nodes=NOEUDS[:1], service_cible=PARTENAIRE)

        demande_nonce.assert_called_once_with(utilisateur_id="alice", service_cible=PARTENAIRE)

    def _verifier_avec_erreur_grpc(self, code):
        """verify_on_nodes quand chaque VerifierPreuve lève une RpcError de ce code."""
        import grpc

        class ErreurRpc(grpc.RpcError):
            def code(self):
                return code

        appels = []
        stub = Mock()

        def verifier(*_a, **_k):
            appels.append("appel")
            raise ErreurRpc()

        stub.VerifierPreuve.side_effect = verifier
        with patch.object(grpc_bridge, "_creer_canal", return_value=object()), patch.object(
            grpc_bridge, "_canal_pret", return_value=True
        ), patch.object(
            grpc_bridge,
            "verification_pb2_grpc",
            SimpleNamespace(VerificationServiceStub=Mock(return_value=stub)),
        ):
            res = grpc_bridge.verify_on_nodes(
                "alice", "{}", NONCE, nodes=NOEUDS, public_signals=_signaux()
            )
        return res, appels

    def test_delai_depasse_sur_le_coordinateur_sans_basculement(self):
        # Le coordinateur a pu consommer le nonce : basculer donnerait un faux
        # « nonce invalide ». Le refus est définitif et explicite.
        import grpc

        res, appels = self._verifier_avec_erreur_grpc(grpc.StatusCode.DEADLINE_EXCEEDED)
        self.assertFalse(res["consensus"])
        self.assertEqual(res["reason"], grpc_bridge.RAISON_DELAI_DEPASSE)
        self.assertEqual(len(appels), 1)

    def test_noeud_injoignable_declenche_le_basculement(self):
        import grpc

        res, appels = self._verifier_avec_erreur_grpc(grpc.StatusCode.UNAVAILABLE)
        self.assertFalse(res["consensus"])
        self.assertEqual(len(appels), len(NOEUDS))

    def test_noeud_non_pret_ignore_sans_envoi(self):
        # Canal non prêt : rien n'est envoyé (nonce intact), le nœud suivant est essayé
        # et le nœud en panne est mémorisé.
        stub = Mock()
        stub.VerifierPreuve.return_value = SimpleNamespace(
            accepte=True, token="t", raison_refus="", votes_recus=[],
            coordinateur_id="node-b", nb_votes_pour=2, nb_votes_contre=0,
            noeuds_indisponibles=[], seuil_requis=2,
        )

        def pret(_canal, node_id):
            if node_id == "node-a":
                grpc_bridge._signaler_echec(node_id)
                return False
            return True

        with patch.object(grpc_bridge, "_creer_canal", return_value=object()), patch.object(
            grpc_bridge, "_canal_pret", side_effect=pret
        ), patch.object(
            grpc_bridge, "verification_pb2", SimpleNamespace(DemandeVerification=Mock())
        ), patch.object(
            grpc_bridge,
            "verification_pb2_grpc",
            SimpleNamespace(VerificationServiceStub=Mock(return_value=stub)),
        ):
            res = grpc_bridge.verify_on_nodes(
                "alice", "{}", NONCE, nodes=NOEUDS, public_signals=_signaux()
            )
        self.assertTrue(res["consensus"])
        self.assertEqual(stub.VerifierPreuve.call_count, 1)
        self.assertIn("node-a", grpc_bridge._echecs_recents)

    def test_noeud_en_echec_recent_essaye_en_dernier(self):
        grpc_bridge._signaler_echec("node-a")
        ordre = [n["id"] for n in grpc_bridge._ordonner_noeuds(NOEUDS)]
        self.assertEqual(ordre, ["node-b", "node-c", "node-a"])
        grpc_bridge._signaler_succes("node-a")
        self.assertEqual([n["id"] for n in grpc_bridge._ordonner_noeuds(NOEUDS)][0], "node-a")

    def test_mise_a_l_ecart_expire(self):
        grpc_bridge._echecs_recents["node-a"] = (
            grpc_bridge.time.monotonic() - grpc_bridge.DUREE_MISE_A_L_ECART_SECONDES - 1
        )
        self.assertEqual(grpc_bridge._ordonner_noeuds(NOEUDS)[0]["id"], "node-a")

    def test_canal_pret_echoue_vite(self):
        import grpc

        canal = grpc.insecure_channel("127.0.0.1:1")
        try:
            debut = grpc_bridge.time.monotonic()
            with patch.object(grpc_bridge, "DELAI_CONNEXION_SECONDES", 0.3):
                self.assertFalse(grpc_bridge._canal_pret(canal, "node-a"))
            self.assertLess(grpc_bridge.time.monotonic() - debut, 2.0)
            self.assertIn("node-a", grpc_bridge._echecs_recents)
        finally:
            canal.close()

    def test_delai_de_verification_superieur_a_snarkjs(self):
        # snarkjs dispose de 10 s côté nœud, plus le vote des pairs.
        self.assertGreater(grpc_bridge.TIMEOUT_VERIFICATION_SECONDES, 10)


class TestRouteNonceService(unittest.TestCase):
    def setUp(self):
        store.reset_store()
        store.get_store().save_partenaire(PARTENAIRE, "Boutique partenaire", ["https://boutique.test"])

    def tearDown(self):
        store.reset_store()

    def test_nonce_lie_au_service_partenaire(self):
        from routes.nonce import get_nonce

        exp = int(time.time()) + 60
        with patch("routes.nonce.request_nonce_from_node", return_value=(NONCE, exp)) as demande:
            res = get_nonce("alice", service=PARTENAIRE)

        self.assertEqual(demande.call_args.kwargs["service_cible"], PARTENAIRE)
        defis, jeton = liveness.preparer_defis("alice", NONCE, exp, PARTENAIRE)
        self.assertEqual(res.defis, defis)
        self.assertEqual(res.defis_jeton, jeton)

    def test_nonce_sans_service_reste_lie_au_site_facein(self):
        from routes.nonce import get_nonce

        exp = int(time.time()) + 60
        with patch("routes.nonce.request_nonce_from_node", return_value=(NONCE, exp)) as demande:
            get_nonce("alice")

        self.assertEqual(demande.call_args.kwargs["service_cible"], liveness.SERVICE_CIBLE)

    def test_service_malforme_refuse(self):
        from fastapi import HTTPException
        from routes.nonce import get_nonce

        with self.assertRaises(HTTPException) as ctx:
            get_nonce("alice", service="<script>")
        self.assertEqual(ctx.exception.status_code, 422)


class TestAuthentificationService(unittest.TestCase):
    def setUp(self):
        store.reset_store()
        rate_limiter.reset_rate_limiter()
        store.save_commitment("alice", ENGAGEMENT)
        store.get_store().save_partenaire(PARTENAIRE, "Boutique partenaire", ["https://boutique.test"])
        self._env = patch.dict(
            os.environ,
            {"MOCK_ZKP_VERIFICATION": "true", "JWT_SECRET_KEY": "cle-de-test-suffisamment-longue-0123456789"},
        )
        self._env.start()

    def tearDown(self):
        self._env.stop()
        store.reset_store()
        rate_limiter.reset_rate_limiter()

    def _requete(self, service=None, rapport_service=None):
        return AuthenticateRequest(
            user_id="alice",
            proof=PREUVE,
            public_signals=_signaux(),
            nonce=NONCE,
            liveness=_rapport("alice", rapport_service or service or liveness.SERVICE_CIBLE),
            service_cible=service,
        )

    def test_service_revoque_refuse_avant_toute_verification(self):
        from routes import authenticate as route

        store.set_service_authorization("alice", PARTENAIRE, "revoque")
        with patch.object(route, "verify_proof") as zkp, patch.object(route, "verify_on_nodes") as noeuds:
            res = route.authenticate(self._requete(PARTENAIRE))

        self.assertFalse(res.authenticated)
        self.assertEqual(res.raison_refus, "Accès service refusé")
        zkp.assert_not_called()
        noeuds.assert_not_called()  # le nonce n'est pas consommé

    def test_connexion_site_client_emet_un_jeton_pour_ce_service(self):
        from routes import authenticate as route

        with patch.object(route, "verify_on_nodes", return_value={"consensus": True}) as noeuds:
            res = route.authenticate(self._requete(PARTENAIRE))

        self.assertTrue(res.authenticated, res.raison_refus)
        self.assertEqual(noeuds.call_args.kwargs["service_cible"], PARTENAIRE)
        self.assertIsNotNone(jwt_manager.verify_token(res.token, audience=PARTENAIRE))
        # Le jeton d'un site client n'ouvre pas l'espace FaceIN (audience par défaut)
        self.assertIsNone(jwt_manager.verify_token(res.token))

    def test_connexion_site_facein_inchangee(self):
        from routes import authenticate as route

        with patch.object(route, "verify_on_nodes", return_value={"consensus": True}) as noeuds:
            res = route.authenticate(self._requete())

        self.assertTrue(res.authenticated, res.raison_refus)
        self.assertEqual(noeuds.call_args.kwargs["service_cible"], liveness.SERVICE_CIBLE)
        self.assertIsNotNone(jwt_manager.verify_token(res.token))

    def test_rapport_de_vie_d_un_autre_service_refuse(self):
        from routes import authenticate as route

        with patch.object(route, "verify_on_nodes") as noeuds:
            res = route.authenticate(
                self._requete(PARTENAIRE, rapport_service=liveness.SERVICE_CIBLE)
            )

        self.assertFalse(res.authenticated)
        noeuds.assert_not_called()


if __name__ == "__main__":
    unittest.main()
