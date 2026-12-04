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
from models import VerifyTokenRequest
from services import jwt_manager, rate_limiter, store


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
