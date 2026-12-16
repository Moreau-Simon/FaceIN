"""
Tests du droit à l'effacement : DELETE /api/compte et MemoryStore.delete_user.

La révocation sur les nœuds est remplacée par un résultat de quorum fixé :
c'est le comportement de la route selon ce résultat qui est testé ici.
"""

import os
import sys
import unittest
from unittest.mock import patch

os.environ.setdefault("STORE_BACKEND", "memory")

from fastapi import HTTPException
from starlette.requests import Request

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
API_DIR = os.path.dirname(CURRENT_DIR)
if API_DIR not in sys.path:
    sys.path.insert(0, API_DIR)

from routes.account import supprimer_compte, terminer_session  # noqa: E402
from services import grpc_bridge, jwt_manager, rate_limiter, store  # noqa: E402

QUORUM_OK = {"quorum": True, "majority": "3/3"}
QUORUM_KO = {"quorum": False, "majority": "1/3"}


def requete(jeton=None, en_tete=None):
    headers = []
    if en_tete is not None:
        headers.append((b"authorization", en_tete.encode()))
    elif jeton is not None:
        headers.append((b"authorization", f"Bearer {jeton}".encode()))
    return Request(
        {
            "type": "http",
            "method": "DELETE",
            "path": "/api/compte",
            "headers": headers,
            "client": ("127.0.0.1", 12345),
            "query_string": b"",
        }
    )


class TestSuppressionCompte(unittest.TestCase):
    def setUp(self):
        store.reset_store()
        rate_limiter.reset_rate_limiter()
        jwt_manager.reset_blacklist()
        self.store = store.get_store()
        self.store.create_user_with_engagement("alice", "111")
        self.store.create_user_with_engagement("bob", "222")
        self.jeton_alice = jwt_manager.generate_token("alice")

    def tearDown(self):
        store.reset_store()
        rate_limiter.reset_rate_limiter()
        jwt_manager.reset_blacklist()

    def supprimer(self, req, revocation=QUORUM_OK):
        with patch("routes.account.propagate_revocation_to_nodes", return_value=revocation) as prop:
            return supprimer_compte(req), prop

    def test_sans_jeton_refuse(self):
        for req in (requete(), requete(en_tete="Basic abc"), requete(en_tete="Bearer ")):
            with self.assertRaises(HTTPException) as ctx:
                self.supprimer(req)
            self.assertEqual(ctx.exception.status_code, 401)
        self.assertTrue(store.user_exists("alice"))

    def test_jeton_invalide_refuse(self):
        with self.assertRaises(HTTPException) as ctx:
            self.supprimer(requete(self.jeton_alice + "x"))
        self.assertEqual(ctx.exception.status_code, 401)
        self.assertTrue(store.user_exists("alice"))

    def test_suppression_complete_et_jeton_revoque(self):
        res, prop = self.supprimer(requete(self.jeton_alice))

        self.assertTrue(res.success)
        prop.assert_called_once_with("alice", raison="suppression du compte")
        self.assertFalse(store.user_exists("alice"))
        self.assertIsNone(store.get_commitment("alice"))
        # Le jeton ayant servi à la suppression n'ouvre plus de session
        self.assertIsNone(jwt_manager.verify_token(self.jeton_alice))

    def test_seul_le_titulaire_du_jeton_est_supprime(self):
        self.supprimer(requete(self.jeton_alice))
        self.assertTrue(store.user_exists("bob"))
        self.assertEqual(store.get_commitment("bob"), "222")

    def test_sans_quorum_rien_n_est_supprime(self):
        with self.assertRaises(HTTPException) as ctx:
            self.supprimer(requete(self.jeton_alice), revocation=QUORUM_KO)
        self.assertEqual(ctx.exception.status_code, 503)
        self.assertTrue(store.user_exists("alice"))
        self.assertIsNotNone(jwt_manager.verify_token(self.jeton_alice))

    def test_reseau_injoignable_rien_n_est_supprime(self):
        with patch(
            "routes.account.propagate_revocation_to_nodes", side_effect=RuntimeError("gRPC down")
        ):
            with self.assertRaises(HTTPException) as ctx:
                supprimer_compte(requete(self.jeton_alice))
        self.assertEqual(ctx.exception.status_code, 503)
        self.assertTrue(store.user_exists("alice"))

    def test_compte_deja_supprime(self):
        jeton_inconnu = jwt_manager.generate_token("carol")
        with self.assertRaises(HTTPException) as ctx:
            self.supprimer(requete(jeton_inconnu))
        self.assertEqual(ctx.exception.status_code, 404)


class TestSansGrpcJamaisDeSuccesSimule(unittest.TestCase):
    """Sans gRPC, aucun nœud n'a confirmé : propagation et révocation échouent."""

    def setUp(self):
        store.reset_store()
        rate_limiter.reset_rate_limiter()
        jwt_manager.reset_blacklist()
        store.get_store().create_user_with_engagement("alice", "111")

    def tearDown(self):
        store.reset_store()
        rate_limiter.reset_rate_limiter()
        jwt_manager.reset_blacklist()

    def test_propagation_et_revocation_echouent(self):
        with patch.object(grpc_bridge, "grpc", None):
            for resultat in (
                grpc_bridge.propagate_commitment_to_nodes("alice", "111"),
                grpc_bridge.propagate_revocation_to_nodes("alice"),
            ):
                self.assertFalse(resultat["quorum"])
                self.assertFalse(resultat["success"])
                self.assertEqual(resultat["majority"], "0/3")

    def test_suppression_refusee_sans_reseau(self):
        jeton = jwt_manager.generate_token("alice")
        with patch.object(grpc_bridge, "grpc", None):
            with self.assertRaises(HTTPException) as ctx:
                supprimer_compte(requete(jeton))
        self.assertEqual(ctx.exception.status_code, 503)
        self.assertTrue(store.user_exists("alice"))


class TestMemoryStoreDeleteUser(unittest.TestCase):
    def test_efface_toutes_les_donnees_de_l_utilisateur(self):
        s = store.MemoryStore()
        s.create_user_with_engagement("alice", "111")
        s.create_user_with_engagement("bob", "222")
        s.save_nonce("n-alice", "alice", 9e12)
        s.save_nonce("n-bob", "bob", 9e12)
        s.set_service_authorization("alice", "partenaire")
        s.add_webauthn_credential("alice", "cred-alice", b"cle", 0)
        s.add_webauthn_credential("bob", "cred-bob", b"cle", 0)

        self.assertTrue(s.delete_user("alice"))

        self.assertFalse(s.user_exists("alice"))
        self.assertIsNone(s.get_engagement("alice"))
        self.assertEqual(s.get_webauthn_credentials("alice"), [])
        self.assertNotIn(("alice", "partenaire"), s.service_authorizations)
        self.assertFalse(s.consume_nonce("n-alice", "alice"))
        # Les données de bob sont intactes
        self.assertTrue(s.user_exists("bob"))
        self.assertEqual(len(s.get_webauthn_credentials("bob")), 1)
        self.assertTrue(s.consume_nonce("n-bob", "bob"))

    def test_utilisateur_inconnu(self):
        self.assertFalse(store.MemoryStore().delete_user("personne"))


class TestFinDeSession(unittest.TestCase):
    def setUp(self):
        rate_limiter.reset_rate_limiter()
        jwt_manager.reset_blacklist()

    def tearDown(self):
        rate_limiter.reset_rate_limiter()
        jwt_manager.reset_blacklist()

    def test_jeton_revoque_apres_deconnexion(self):
        jeton = jwt_manager.generate_token("alice")
        self.assertIsNotNone(jwt_manager.verify_token(jeton))
        reponse = terminer_session(requete(jeton))
        self.assertTrue(reponse["success"])
        self.assertIsNone(jwt_manager.verify_token(jeton))

    def test_autre_jeton_du_meme_compte_reste_valide(self):
        premier = jwt_manager.generate_token("alice")
        second = jwt_manager.generate_token("alice")
        terminer_session(requete(premier))
        self.assertIsNotNone(jwt_manager.verify_token(second))

    def test_sans_jeton_ou_jeton_invalide_refuse(self):
        jeton = jwt_manager.generate_token("alice")
        for req in (requete(), requete(en_tete="Basic abc"), requete(jeton + "x")):
            with self.assertRaises(HTTPException) as ctx:
                terminer_session(req)
            self.assertEqual(ctx.exception.status_code, 401)

    def test_jeton_deja_revoque_refuse(self):
        jeton = jwt_manager.generate_token("alice")
        terminer_session(requete(jeton))
        with self.assertRaises(HTTPException) as ctx:
            terminer_session(requete(jeton))
        self.assertEqual(ctx.exception.status_code, 401)


if __name__ == "__main__":
    unittest.main()
