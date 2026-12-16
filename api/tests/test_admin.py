import os
import sys
import time
import unittest
from unittest.mock import patch

from fastapi import HTTPException

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
API_DIR = os.path.dirname(CURRENT_DIR)
if API_DIR not in sys.path:
    sys.path.insert(0, API_DIR)

from routes import admin
from routes.authenticate import authenticate
from models import AuthenticateRequest
from services import store


class TestBackofficeAdmin(unittest.TestCase):
    def setUp(self):
        store.close_store()
        self.environment = patch.dict(
            os.environ,
            {"STORE_BACKEND": "memory", "BACKOFFICE_ADMIN_TOKEN": "test-admin-token"},
        )
        self.environment.start()
        self.store = store.get_store()

    def tearDown(self):
        store.reset_store()
        self.environment.stop()

    def test_admin_routes_fail_closed_without_configured_token(self):
        with patch.dict(os.environ, {"BACKOFFICE_ADMIN_TOKEN": ""}):
            with self.assertRaises(HTTPException) as ctx:
                admin.exiger_jeton_admin("Bearer test-admin-token")
        self.assertEqual(ctx.exception.status_code, 503)

    def test_admin_token_is_required_and_compared(self):
        for token in (None, "Basic test-admin-token", "Bearer wrong-token"):
            with self.assertRaises(HTTPException) as ctx:
                admin.exiger_jeton_admin(token)
            self.assertEqual(ctx.exception.status_code, 401)

        self.assertIsNone(admin.exiger_jeton_admin("Bearer test-admin-token"))

    def test_overview_contains_persisted_data_and_live_node_shape(self):
        self.store.create_user_with_engagement("alice", "poseidon-commitment")
        self.store.record_authentication_event(
            "alice",
            "refuse",
            "Nonce invalide ou expiré",
            "node-a",
            {"node-a": False, "node-b": False},
        )
        self.store.save_nonce("sha256-digest", "alice", time.time() + 60)

        with patch(
            "routes.admin.etat_noeuds_backoffice",
            return_value=[
                {
                    "name": "node-a",
                    "address": "localhost:50051",
                    "latencyMs": 12,
                    "handledCount": 1,
                    "online": True,
                }
            ],
        ):
            data = admin.overview(user_limit=100, audit_limit=100)

        self.assertEqual(data["users"][0]["user_id"], "alice")
        self.assertEqual(data["users"][0]["statut"], "actif")
        self.assertEqual(data["audits"][0]["reason"], "nonce_expired")
        self.assertEqual(data["nodes"][0]["handledCount"], 1)
        self.assertEqual(data["nonces"], {"active": 1, "expired": 0})
        self.assertEqual(len(data["weeklyStats"]), 7)

    def test_authentication_outcome_is_recorded_for_backoffice(self):
        payload = AuthenticateRequest(
            user_id="admin_missing",
            proof={"pi_a": ["1"], "pi_b": [["1"], ["1"]], "pi_c": ["1"]},
            public_signals=["1"],
            nonce="a" * 64,
        )

        response = authenticate(payload)

        self.assertFalse(response.authenticated)
        event = self.store.list_authentication_events(limit=1)[0]
        self.assertEqual(event["user_id"], "admin_missing")
        self.assertEqual(event["result"], "refuse")
        self.assertEqual(event["reason"], "Compte inexistant")

    def test_revoked_account_refusal_is_distinct_from_missing_account(self):
        # Le client efface ses données locales pour un compte inexistant, pas pour
        # un compte révoqué : les deux motifs doivent différer.
        self.store.create_user_with_engagement("bob", "poseidon-commitment")
        self.store.revoke_engagement("bob", reason="test")
        payload = AuthenticateRequest(
            user_id="bob",
            proof={"pi_a": ["1"], "pi_b": [["1"], ["1"]], "pi_c": ["1"]},
            public_signals=["1"],
            nonce="a" * 64,
        )

        response = authenticate(payload)

        self.assertFalse(response.authenticated)
        self.assertEqual(response.raison_refus, "Compte révoqué")
        event = self.store.list_authentication_events(limit=1)[0]
        self.assertEqual(event["reason"], "Compte révoqué")

    def test_revoke_requires_node_quorum_before_changing_store(self):
        self.store.create_user_with_engagement("alice", "poseidon-commitment")
        with patch(
            "routes.admin.propagate_revocation_to_nodes",
            return_value={"quorum": False, "majority": "1/3"},
        ):
            with self.assertRaises(HTTPException) as ctx:
                admin.revoke_engagement("alice")

        self.assertEqual(ctx.exception.status_code, 503)
        self.assertIsNotNone(self.store.get_engagement("alice"))

        with patch(
            "routes.admin.propagate_revocation_to_nodes",
            return_value={"quorum": True, "majority": "2/3"},
        ):
            result = admin.revoke_engagement("alice")

        self.assertTrue(result["success"])
        self.assertIsNone(self.store.get_engagement("alice"))

    def test_revoke_restores_store_when_propagation_raises(self):
        self.store.create_user_with_engagement("bob", "poseidon-commitment")
        with patch(
            "routes.admin.propagate_revocation_to_nodes",
            side_effect=RuntimeError("réseau indisponible"),
        ):
            with self.assertRaises(HTTPException) as ctx:
                admin.revoke_engagement("bob")

        self.assertEqual(ctx.exception.status_code, 503)
        self.assertIsNotNone(self.store.get_engagement("bob"))

    def test_delete_active_user_revokes_on_nodes_then_erases(self):
        self.store.create_user_with_engagement("alice", "poseidon-commitment", email="alice@example.com")
        self.store.record_service_authorization("alice", "maison-macaron")
        with patch(
            "routes.admin.propagate_revocation_to_nodes",
            return_value={"quorum": True, "majority": "3/3"},
        ) as propagation, patch("routes.admin.declencher_recalcul_merkle") as merkle:
            result = admin.delete_user_account("alice")

        propagation.assert_called_once()
        merkle.assert_called_once()
        self.assertEqual(result["user_id"], "alice")
        self.assertFalse(self.store.user_exists("alice"))
        self.assertEqual(self.store.list_service_authorizations("alice"), [])
        # Pseudo et adresse e-mail libérés : une nouvelle inscription est possible.
        self.assertFalse(self.store.user_exists_by_email("alice@example.com"))

    def test_delete_requires_node_quorum_for_an_active_user(self):
        self.store.create_user_with_engagement("alice", "poseidon-commitment")
        with patch(
            "routes.admin.propagate_revocation_to_nodes",
            return_value={"quorum": False, "majority": "1/3"},
        ):
            with self.assertRaises(HTTPException) as ctx:
                admin.delete_user_account("alice")

        self.assertEqual(ctx.exception.status_code, 503)
        self.assertTrue(self.store.user_exists("alice"))
        self.assertIsNotNone(self.store.get_engagement("alice"))

    def test_delete_revoked_user_does_not_contact_nodes(self):
        self.store.create_user_with_engagement("bob", "poseidon-commitment")
        self.store.revoke_engagement("bob", reason="test")
        with patch("routes.admin.propagate_revocation_to_nodes") as propagation:
            admin.delete_user_account("bob")

        propagation.assert_not_called()
        self.assertFalse(self.store.user_exists("bob"))

    def test_delete_unknown_user_404(self):
        with self.assertRaises(HTTPException) as ctx:
            admin.delete_user_account("fantome")

        self.assertEqual(ctx.exception.status_code, 404)

    def test_nonce_cleanup_removes_only_expired_metadata(self):
        self.store.save_nonce("expired-digest", "alice", time.time() - 5)
        self.store.save_nonce("active-digest", "alice", time.time() + 60)

        result = admin.purge_expired_nonce_metadata()

        self.assertEqual(result, {"success": True, "purged": 1})
        self.assertEqual(self.store.get_admin_nonce_counts()["active"], 1)


if __name__ == "__main__":
    unittest.main()
