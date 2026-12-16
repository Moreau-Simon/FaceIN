"""Durées de conservation : purge des événements, nonces et jetons révoqués expirés."""

import asyncio
import os
import sys
import time
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
API_DIR = os.path.dirname(CURRENT_DIR)
if API_DIR not in sys.path:
    sys.path.insert(0, API_DIR)

from routes import admin  # noqa: E402
from services import retention, store  # noqa: E402


class TestRetention(unittest.TestCase):
    def setUp(self):
        store.close_store()
        self.environment = patch.dict(os.environ, {"STORE_BACKEND": "memory"})
        self.environment.start()
        self.store = store.get_store()

    def tearDown(self):
        store.reset_store()
        self.environment.stop()

    def _evenement(self, age_jours: float, user_id: str) -> None:
        self.store.record_authentication_event(user_id, "accepte", "", "node-a", {})
        self.store.authentication_events[-1]["timestamp"] = (
            datetime.now(timezone.utc) - timedelta(days=age_jours)
        )

    def test_purge_applique_les_durees(self):
        self._evenement(120, "ancien")
        self._evenement(10, "recent")
        self.store.save_nonce("expire", "alice", time.time() - 5)
        self.store.save_nonce("valide", "alice", time.time() + 60)
        self.store.save_revoked_jti("jti-expire", time.time() - 5)
        self.store.save_revoked_jti("jti-valide", time.time() + 60)

        bilan = retention.purger_donnees_expirees(self.store)

        self.assertEqual(
            bilan,
            {
                "evenements_authentification": 1,
                "nonces": 1,
                "tokens_revoques": 1,
                "messages_contact": 0,
            },
        )
        self.assertEqual(
            [e["user_id"] for e in self.store.list_authentication_events()], ["recent"]
        )
        self.assertTrue(self.store.is_jti_revoked("jti-valide"))

    def test_messages_contact_purges_apres_la_duree(self):
        ancien = self.store.save_contact_message("Ancien", "a@example.test", "Message de test ancien.")
        self.store.save_contact_message("Recent", "r@example.test", "Message de test récent.")
        self.store.messages_contact[0]["recu_le"] = datetime.now(timezone.utc) - timedelta(days=400)
        bilan = retention.purger_donnees_expirees(self.store)
        self.assertEqual(bilan["messages_contact"], 1)
        self.assertNotIn(ancien, [m["id"] for m in self.store.list_contact_messages()])
        with patch.dict(os.environ, {"FACEIN_RETENTION_CONTACT_JOURS": "0"}):
            self.assertEqual(retention.purger_donnees_expirees(self.store)["messages_contact"], 1)

    def test_duree_configurable(self):
        self._evenement(10, "recent")
        with patch.dict(os.environ, {"FACEIN_RETENTION_EVENEMENTS_JOURS": "7"}):
            bilan = retention.purger_donnees_expirees(self.store)
        self.assertEqual(bilan["evenements_authentification"], 1)

    def test_valeur_invalide_garde_le_defaut(self):
        with patch.dict(os.environ, {"FACEIN_RETENTION_EVENEMENTS_JOURS": "abc"}):
            self.assertEqual(retention.retention_evenements_jours(), 90)

    def test_boucle_desactivee_avec_intervalle_nul(self):
        with patch.dict(os.environ, {"FACEIN_PURGE_INTERVALLE_SECONDES": "0"}):
            with patch.object(retention, "purger_donnees_expirees") as purge:
                asyncio.run(retention.boucle_purge(asyncio.Event()))
        purge.assert_not_called()

    def test_boucle_purge_au_demarrage_puis_s_arrete(self):
        appels = []

        async def scenario():
            arret = asyncio.Event()
            tache = asyncio.create_task(retention.boucle_purge(arret))
            await asyncio.sleep(0.05)
            arret.set()
            await asyncio.wait_for(tache, timeout=2)

        with patch.object(retention, "purger_donnees_expirees", side_effect=lambda: appels.append(1)):
            asyncio.run(scenario())
        self.assertEqual(appels, [1])

    def test_boucle_survit_a_une_erreur(self):
        async def scenario():
            arret = asyncio.Event()
            tache = asyncio.create_task(retention.boucle_purge(arret))
            await asyncio.sleep(0.05)
            arret.set()
            await asyncio.wait_for(tache, timeout=2)

        with patch.object(retention, "purger_donnees_expirees", side_effect=RuntimeError("base")):
            asyncio.run(scenario())  # aucune exception propagée

    def test_route_admin(self):
        self._evenement(200, "ancien")
        reponse = admin.purge_retention()
        self.assertTrue(reponse["success"])
        self.assertEqual(reponse["purged"]["evenements_authentification"], 1)


if __name__ == "__main__":
    unittest.main()
