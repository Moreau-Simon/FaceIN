"""
Pont partenaire : vérification d'un jeton par le backend d'un site
(POST /api/verify-token, format {token, service_id}) et administration du
registre des partenaires (/api/admin/partners).

Le registre est la table `partenaires` (identifiant, nom, origines, actif) ;
les contrôles de la pop-up (?service=, GET /api/partenaires/{id},
POST /api/jetons/verifier) sont couverts par test_partenaires.py.
"""

import os
import sys
import unittest
from unittest.mock import patch

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
API_DIR = os.path.dirname(CURRENT_DIR)
ROOT_DIR = os.path.dirname(API_DIR)
for directory in (API_DIR, ROOT_DIR):
    if directory not in sys.path:
        sys.path.insert(0, directory)

os.environ.setdefault("STORE_BACKEND", "memory")

from fastapi import HTTPException
from starlette.requests import Request

from models import PartnerUpsertRequest, VerifyTokenRequest
from routes.admin import (
    enregistrer_partenaire,
    lister_partenaires,
    supprimer_partenaire,
)
from routes.partenaires import verify_token_route
from services import jwt_manager, rate_limiter, store
from services.partenaires import normaliser_origine


def _req(path="/api/verify-token", ip="127.0.0.1"):
    return Request({
        "type": "http", "method": "POST", "path": path,
        "client": (ip, 1234), "headers": [],
    })


class TestPartnerVerify(unittest.TestCase):
    def setUp(self):
        store.reset_store()
        rate_limiter.reset_rate_limiter()
        jwt_manager._jti_blacklist.clear()
        self.env = patch.dict(os.environ, {
            "JWT_SECRET_KEY": "cle-jwt-de-test-facein-0123456789abcdef",
            "JWT_ENV": "development",
        })
        self.env.start()

    def tearDown(self):
        self.env.stop()
        store.reset_store()
        rate_limiter.reset_rate_limiter()
        jwt_manager._jti_blacklist.clear()

    def _verifier(self, token, service_id="novapay-demo"):
        return verify_token_route(VerifyTokenRequest(token=token, service_id=service_id), _req())

    # --- POST /api/verify-token ---

    def test_verify_token_valide(self):
        store.register_new_commitment("alice", "commitment-test")
        token = jwt_manager.generate_token("alice", audience="novapay-demo")
        data = self._verifier(token)
        self.assertTrue(data.valid)
        self.assertEqual(data.user_id, "alice")
        self.assertEqual(data.service_id, "novapay-demo")
        self.assertIsNotNone(data.expires_at)

    def test_verify_token_mauvaise_audience(self):
        token = jwt_manager.generate_token("alice", audience="facein-web")
        self.assertFalse(self._verifier(token).valid)

    def test_verify_token_service_non_declare(self):
        token = jwt_manager.generate_token("alice", audience="evil")
        data = self._verifier(token, service_id="evil")
        self.assertFalse(data.valid)
        self.assertIn("inconnu", data.reason or "")

    def test_verify_token_revoque(self):
        token = jwt_manager.generate_token("alice", audience="novapay-demo")
        self.assertTrue(jwt_manager.revoquer_token(token, audience="novapay-demo"))
        self.assertFalse(self._verifier(token).valid)

    def test_verify_token_renvoie_email(self):
        store.register_new_commitment("alice", "commitment-test", email="Alice@Example.com")
        token = jwt_manager.generate_token("alice", audience="novapay-demo")
        data = self._verifier(token)
        self.assertTrue(data.valid)
        self.assertEqual(data.email, "alice@example.com")

    def test_verify_token_partenaire_ajoute_en_base(self):
        store.register_new_commitment("alice", "commitment-test")
        store.save_partenaire("maison-macaron", "Maison Macaron", ["http://localhost:8888"])
        token = jwt_manager.generate_token("alice", audience="maison-macaron")
        data = self._verifier(token, service_id="maison-macaron")
        self.assertTrue(data.valid)
        self.assertEqual(data.service_id, "maison-macaron")

    def test_verify_token_partenaire_inactif_refuse(self):
        store.save_partenaire(
            "maison-macaron", "Maison Macaron", ["http://localhost:8888"], actif=False
        )
        token = jwt_manager.generate_token("alice", audience="maison-macaron")
        self.assertFalse(self._verifier(token, service_id="maison-macaron").valid)

    def test_identifiant_mal_forme_refuse_par_le_modele(self):
        with self.assertRaises(ValueError):
            VerifyTokenRequest(token="x" * 20, service_id="Evil Site!")

    # --- Normalisation des origines ---

    def test_origine_normalisee(self):
        self.assertEqual(normaliser_origine("HTTPS://Example.com/"), "https://example.com")

    def test_origine_ipv6_garde_ses_crochets(self):
        self.assertEqual(normaliser_origine("http://[::1]:8080"), "http://[::1]:8080")
        self.assertEqual(normaliser_origine("https://[2001:DB8::1]/"), "https://[2001:db8::1]")

    def test_origine_invalide_rejetee(self):
        for origine in ("javascript:alert(1)", "https://example.com/chemin", "ftp://example.com"):
            with self.assertRaises(ValueError):
                normaliser_origine(origine)

    # --- Administration /api/admin/partners ---

    def test_admin_crud_partenaire(self):
        cree = enregistrer_partenaire(
            PartnerUpsertRequest(
                identifiant="maison-macaron",
                nom="Maison Macaron",
                origines=["http://localhost:8888/"],
            )
        )
        self.assertEqual(cree.identifiant, "maison-macaron")
        self.assertEqual(cree.origines, ["http://localhost:8888"])
        self.assertTrue(cree.actif)
        self.assertIsNotNone(store.get_partenaire("maison-macaron"))

        liste = lister_partenaires()
        self.assertIn("maison-macaron", [p.identifiant for p in liste.partenaires])

        desactive = supprimer_partenaire("maison-macaron", hard=False)
        self.assertFalse(desactive["actif"])
        self.assertIsNone(store.get_partenaire("maison-macaron"))
        # Un partenaire désactivé reste listé pour l'administration
        self.assertIn(
            "maison-macaron", [p.identifiant for p in lister_partenaires().partenaires]
        )

        supprime = supprimer_partenaire("maison-macaron", hard=True)
        self.assertTrue(supprime["supprime"])
        self.assertNotIn(
            "maison-macaron", [p.identifiant for p in lister_partenaires().partenaires]
        )

    def test_admin_origine_invalide_422(self):
        with self.assertRaises(HTTPException) as ctx:
            enregistrer_partenaire(
                PartnerUpsertRequest(
                    identifiant="maison-macaron",
                    nom="Maison Macaron",
                    origines=["javascript:alert(1)"],
                )
            )
        self.assertEqual(ctx.exception.status_code, 422)

    def test_admin_suppression_partenaire_inconnu_404(self):
        with self.assertRaises(HTTPException) as ctx:
            supprimer_partenaire("inconnu", hard=False)
        self.assertEqual(ctx.exception.status_code, 404)


if __name__ == "__main__":
    unittest.main()
