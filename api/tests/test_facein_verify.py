"""SDK partenaire facein_verify : le jeton ne part jamais en clair hors de la machine (R9)."""

import json
import os
import sys
import unittest
from unittest.mock import MagicMock, patch

RACINE = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if RACINE not in sys.path:
    sys.path.insert(0, RACINE)

import facein_verify  # noqa: E402


def reponse(corps):
    rep = MagicMock()
    rep.read.return_value = json.dumps(corps).encode()
    rep.__enter__.return_value = rep
    return rep


class TestFaceinVerify(unittest.TestCase):
    def test_defaut_https(self):
        self.assertTrue(facein_verify.API_DEFAUT.startswith("https://"))

    def test_http_distant_refuse_sans_appel_reseau(self):
        with patch.object(facein_verify, "urlopen") as urlopen:
            res = facein_verify.verify_token("jeton", "site", api_base_url="http://api.example.fr/api")
        self.assertFalse(res.valid)
        self.assertIn("HTTPS", res.reason)
        urlopen.assert_not_called()

    def test_schema_inconnu_refuse(self):
        res = facein_verify.verify_token("jeton", "site", api_base_url="ftp://localhost/api")
        self.assertFalse(res.valid)

    def test_http_local_accepte(self):
        with patch.object(facein_verify, "urlopen", return_value=reponse({"valid": True, "user_id": "a"})) as u:
            res = facein_verify.verify_token("jeton", "site", api_base_url="http://127.0.0.1:8000/api")
        self.assertTrue(res.valid)
        self.assertIsNone(u.call_args.kwargs["context"])

    def test_https_verifie_le_certificat(self):
        with patch.object(facein_verify, "urlopen", return_value=reponse({"valid": False})) as u:
            facein_verify.verify_token("jeton", "site", api_base_url="https://facein.example.fr/api")
        contexte = u.call_args.kwargs["context"]
        self.assertTrue(contexte.check_hostname)
        self.assertEqual(u.call_args.args[0].full_url, "https://facein.example.fr/api/verify-token")

    def test_erreur_reseau_refuse(self):
        with patch.object(facein_verify, "urlopen", side_effect=OSError("panne")):
            self.assertFalse(facein_verify.verify_token("jeton", "site").valid)


if __name__ == "__main__":
    unittest.main()
