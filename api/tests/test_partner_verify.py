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

from starlette.requests import Request

from routes.partners import partners_config
from routes.verify import verify_token_route
from routes.admin import (
    enregistrer_partenaire,
    lister_partenaires,
    supprimer_partenaire,
)
from models import PartnerUpsertRequest, VerifyTokenRequest
from services import jwt_manager, partner_registry, rate_limiter, store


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
            "SERVICE_CIBLES_AUTORISEES": "facein-web,novapay-demo",
            "PARTNER_ORIGINS": "http://localhost:3001",
        })
        self.env.start()

    def tearDown(self):
        self.env.stop()
        store.reset_store()
        rate_limiter.reset_rate_limiter()
        jwt_manager._jti_blacklist.clear()

    def test_config_publique(self):
        data = partners_config()
        self.assertIn("novapay-demo", data.service_cibles_autorisees)
        self.assertIn("http://localhost:3001", data.origines_partenaires)

    def test_verify_token_valide(self):
        token = jwt_manager.generate_token("alice", audience="novapay-demo")
        data = verify_token_route(VerifyTokenRequest(token=token, service_id="novapay-demo"), _req())
        self.assertTrue(data.valid)
        self.assertEqual(data.user_id, "alice")
        self.assertEqual(data.service_id, "novapay-demo")

    def test_verify_token_mauvaise_audience(self):
        token = jwt_manager.generate_token("alice", audience="facein-web")
        data = verify_token_route(VerifyTokenRequest(token=token, service_id="novapay-demo"), _req())
        self.assertFalse(data.valid)

    def test_verify_token_service_non_autorise(self):
        token = jwt_manager.generate_token("alice", audience="evil")
        data = verify_token_route(VerifyTokenRequest(token=token, service_id="evil"), _req())
        self.assertFalse(data.valid)
        self.assertIn("non autorisé", data.reason or "")

    def test_verify_token_revoque(self):
        token = jwt_manager.generate_token("alice", audience="novapay-demo")
        self.assertTrue(jwt_manager.revoquer_token(token, audience="novapay-demo"))
        data = verify_token_route(VerifyTokenRequest(token=token, service_id="novapay-demo"), _req())
        self.assertFalse(data.valid)

    # --- Registre en base (source de vérité) ---

    def test_config_par_service_en_base(self):
        partner_registry.upsert_partner(
            "maison-macaron",
            "Maison Macaron",
            ["http://localhost:8888"],
        )
        data = partners_config(service_id="maison-macaron")
        self.assertTrue(data.service_autorise)
        self.assertEqual(data.service_cibles_autorisees, ["maison-macaron"])
        self.assertEqual(data.origines_partenaires, ["http://localhost:8888"])

    def test_service_non_declare_refuse_par_config(self):
        data = partners_config(service_id="inconnu")
        self.assertFalse(data.service_autorise)
        self.assertEqual(data.service_cibles_autorisees, [])
        self.assertEqual(data.origines_partenaires, [])

    def test_desactivation_db_prime_sur_bootstrap_env(self):
        # novapay-demo est présent dans SERVICE_CIBLES_AUTORISEES (bootstrap).
        partner_registry.upsert_partner(
            "novapay-demo", "NovaPay", ["http://localhost:3001"], actif=False
        )
        self.assertFalse(partner_registry.is_service_allowed("novapay-demo"))
        self.assertNotIn("novapay-demo", partner_registry.allowed_services())

    def test_partenaire_inactif_refuse(self):
        partner_registry.upsert_partner(
            "maison-macaron", "Maison Macaron", ["http://localhost:8888"], actif=False
        )
        self.assertFalse(partner_registry.is_service_allowed("maison-macaron"))
        data = partners_config(service_id="maison-macaron")
        self.assertFalse(data.service_autorise)

    def test_verify_token_partenaire_en_base(self):
        partner_registry.upsert_partner(
            "maison-macaron", "Maison Macaron", ["http://localhost:8888"]
        )
        token = jwt_manager.generate_token("alice", audience="maison-macaron")
        data = verify_token_route(
            VerifyTokenRequest(token=token, service_id="maison-macaron"), _req()
        )
        self.assertTrue(data.valid)
        self.assertEqual(data.service_id, "maison-macaron")

    def test_origine_non_autorisee(self):
        partner_registry.upsert_partner(
            "maison-macaron", "Maison Macaron", ["http://localhost:8888"]
        )
        self.assertTrue(
            partner_registry.is_origin_allowed("http://localhost:8888", "maison-macaron")
        )
        self.assertFalse(
            partner_registry.is_origin_allowed("http://evil.example", "maison-macaron")
        )

    def test_origine_invalide_rejetee(self):
        with self.assertRaises(ValueError):
            partner_registry.upsert_partner(
                "maison-macaron", "Maison Macaron", ["javascript:alert(1)"]
            )

    def test_verify_token_renvoie_email(self):
        store.register_new_commitment("alice", "commitment-test", email="Alice@Example.com")
        token = jwt_manager.generate_token("alice", audience="novapay-demo")
        data = verify_token_route(
            VerifyTokenRequest(token=token, service_id="novapay-demo"), _req()
        )
        self.assertTrue(data.valid)
        self.assertEqual(data.email, "alice@example.com")

    def test_authentification_utilise_le_registre(self):
        from routes.authenticate import _service_cible_autorise

        self.assertFalse(_service_cible_autorise("maison-macaron"))
        partner_registry.upsert_partner(
            "maison-macaron", "Maison Macaron", ["https://example.com"]
        )
        self.assertTrue(_service_cible_autorise("maison-macaron"))

    def test_admin_crud_partenaire(self):
        cree = enregistrer_partenaire(
            PartnerUpsertRequest(
                service_id="maison-macaron",
                nom="Maison Macaron",
                origines=["http://localhost:8888"],
            )
        )
        self.assertEqual(cree.source, "db")
        self.assertTrue(cree.actif)

        liste = lister_partenaires()
        self.assertIn(
            "maison-macaron",
            [item.service_id for item in liste.partenaires],
        )

        desactive = supprimer_partenaire("maison-macaron", hard=False)
        self.assertFalse(desactive["actif"])
        self.assertFalse(partner_registry.is_service_allowed("maison-macaron"))

        supprime = supprimer_partenaire("maison-macaron", hard=True)
        self.assertTrue(supprime["supprime"])
        self.assertIsNone(partner_registry.get_partner("maison-macaron"))
