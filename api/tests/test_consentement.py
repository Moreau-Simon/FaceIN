"""Consentement explicite et horodaté à l'inscription ; e-mail non confirmé (I2)."""

import os
import sys
import unittest
from unittest.mock import patch

from pydantic import ValidationError

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
API_DIR = os.path.dirname(CURRENT_DIR)
if API_DIR not in sys.path:
    sys.path.insert(0, API_DIR)

from models import VERSION_CONSENTEMENT_COURANTE, RegisterRequest, VerifyTokenResponse  # noqa: E402
from routes.register import register  # noqa: E402
from services import store  # noqa: E402

COMMITMENT = "12345678901234567890"


class TestConsentement(unittest.TestCase):
    def setUp(self):
        store.close_store()
        self.environment = patch.dict(os.environ, {"STORE_BACKEND": "memory"})
        self.environment.start()
        self.store = store.get_store()

    def tearDown(self):
        store.reset_store()
        self.environment.stop()

    def _demande(self, **champs):
        valeurs = {"user_id": "alice", "email": "alice@example.fr", "commitment": COMMITMENT}
        valeurs.update(champs)
        return RegisterRequest(**valeurs)

    def test_inscription_sans_consentement_refusee(self):
        with self.assertRaises(ValidationError):
            self._demande()
        with self.assertRaises(ValidationError):
            self._demande(consentement=False)

    def test_version_invalide_refusee(self):
        with self.assertRaises(ValidationError):
            self._demande(consentement=True, version_consentement="v1; DROP TABLE")

    def test_consentement_enregistre_et_horodate(self):
        with patch("routes.register.propagate_commitment_to_nodes", return_value={"quorum": True}), \
                patch("routes.register.declencher_recalcul_merkle"):
            register(self._demande(consentement=True, version_consentement="2026-12-05"))
        consentements = self.store.list_consentements("alice")
        self.assertEqual(len(consentements), 1)
        self.assertEqual(consentements[0]["version"], "2026-12-05")
        self.assertEqual(consentements[0]["finalite"], store.FINALITE_CONSENTEMENT_INSCRIPTION)
        self.assertIsNotNone(consentements[0]["accorde_le"].tzinfo)

    def test_version_par_defaut(self):
        self.assertEqual(
            self._demande(consentement=True).version_consentement, VERSION_CONSENTEMENT_COURANTE
        )

    def test_effacement_du_compte_supprime_le_consentement(self):
        self.store.create_user_with_engagement("alice", COMMITMENT, "alice@example.fr", "2026-12-05")
        self.assertTrue(self.store.delete_user("alice"))
        self.assertEqual(self.store.list_consentements("alice"), [])

    def test_email_jamais_presente_comme_verifie(self):
        reponse = VerifyTokenResponse(valid=True, user_id="alice", email="alice@example.fr")
        self.assertFalse(reponse.email_verifie)
        self.assertNotIn("vérifiée", VerifyTokenResponse.model_fields["email"].description)


if __name__ == "__main__":
    unittest.main()
