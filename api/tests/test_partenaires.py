"""
Tests des sites partenaires : registre, liaison de la session au site et
vérification du jeton par le partenaire.

Couvre : informations publiques d'un site déclaré, site inconnu ou mal formé,
nonce/défis/passkey liés au site, rapport de défis d'un autre site refusé,
jeton émis pour le site (audience), vérification du jeton (authentique, autre
site, espace FaceIN, révoqué, altéré, site inconnu).
"""

import os
import sys
import time
import unittest
from unittest.mock import patch

os.environ.setdefault("STORE_BACKEND", "memory")

from fastapi import HTTPException
from pydantic import ValidationError

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
API_DIR = os.path.dirname(CURRENT_DIR)
if API_DIR not in sys.path:
    sys.path.insert(0, API_DIR)

from models import AuthenticateRequest, LivenessReport, TokenVerifyRequest  # noqa: E402
from services import jwt_manager, liveness, rate_limiter, store, webauthn_service  # noqa: E402

SECRET_TEST = "secret-de-test-des-challenges-facein-0123456789"
NONCE = "1111111111111111111111111111111122222222222222222222222222222222"
PARTENAIRE = "novapay-demo"
PREUVE = {"pi_a": ["1", "2"], "pi_b": [["1", "2"], ["3", "4"]], "pi_c": ["1", "2"]}
CONSENSUS_OK = {"consensus": True, "majority": "3/3", "reason": ""}
# Mesures anti-falsification d'un visage réel (exigées par la vérification de présence)
ANTI_SPOOF = {"score": 0.82, "texture": 0.74, "profondeur": 0.68, "mouvement": 0.85, "ecran": 0.08, "frames": 48, "alertes": []}


def signaux(nonce=NONCE, engagement="123456789"):
    n = int(nonce, 16)
    return [engagement, "16000000", str(n >> 128), str(n & ((1 << 128) - 1))]


def rapport(user_id, service, nonce=NONCE):
    expires_at = int(time.time()) + 60
    defis, jeton = liveness.preparer_defis(user_id, nonce, expires_at, service)
    executes = [
        {"type": cle, "debut_ms": 1_700_000_000_000 + i * 2500, "fin_ms": 1_700_000_000_000 + i * 2500 + 1200}
        for i, cle in enumerate(defis)
    ]
    return LivenessReport(
        expires_at=expires_at, jeton=jeton, defis=executes, anti_spoof=ANTI_SPOOF
    ).model_dump()


class Base(unittest.TestCase):
    def setUp(self):
        self._env = patch.dict(os.environ, {"FACEIN_CHALLENGE_SECRET": SECRET_TEST})
        self._env.start()
        store.reset_store()
        rate_limiter.reset_rate_limiter()
        jwt_manager.reset_blacklist()

    def tearDown(self):
        store.reset_store()
        rate_limiter.reset_rate_limiter()
        jwt_manager.reset_blacklist()
        self._env.stop()


class TestRegistrePartenaires(Base):
    def test_partenaire_de_demonstration_declare(self):
        from routes.partenaires import lire_partenaire

        res = lire_partenaire(PARTENAIRE)
        self.assertEqual(res.identifiant, PARTENAIRE)
        self.assertIn("http://localhost:8000", res.origines)

    def test_partenaire_inconnu_ou_mal_forme(self):
        from routes.partenaires import lire_partenaire

        for identifiant, code in (("inconnu", 404), ("Majuscules", 422), ("-tiret", 422), ("a", 422)):
            with self.assertRaises(HTTPException) as ctx:
                lire_partenaire(identifiant)
            self.assertEqual(ctx.exception.status_code, code, identifiant)

    def test_partenaire_desactive_invisible(self):
        from routes.partenaires import lire_partenaire

        store.get_store().save_partenaire("ancien-site", "Ancien", ["https://ancien.example"], actif=False)
        with self.assertRaises(HTTPException) as ctx:
            lire_partenaire("ancien-site")
        self.assertEqual(ctx.exception.status_code, 404)


class TestNonceLieAuSite(Base):
    def test_nonce_defis_et_passkey_lies_au_site(self):
        from routes.nonce import get_nonce

        exp = int(time.time()) + 60
        with patch("routes.nonce.request_nonce_from_node", return_value=(NONCE, exp)) as noeud:
            res = get_nonce("alice", service=PARTENAIRE)

        noeud.assert_called_once_with(user_id="alice", service_cible=PARTENAIRE)
        defis, jeton = liveness.preparer_defis("alice", NONCE, exp, PARTENAIRE)
        self.assertEqual(res.defis, defis)
        self.assertEqual(res.defis_jeton, jeton)
        self.assertEqual(
            res.webauthn["challenge"],
            webauthn_service.challenge_authentification_b64("alice", NONCE, PARTENAIRE),
        )

    def test_sans_site_la_session_concerne_l_espace_facein(self):
        from routes.nonce import get_nonce

        exp = int(time.time()) + 60
        with patch("routes.nonce.request_nonce_from_node", return_value=(NONCE, exp)) as noeud:
            res = get_nonce("alice")
        noeud.assert_called_once_with(user_id="alice", service_cible=liveness.SERVICE_CIBLE)
        self.assertEqual(res.defis_jeton, liveness.preparer_defis("alice", NONCE, exp)[1])

    def test_site_inconnu_refuse_sans_nonce(self):
        from routes.nonce import get_nonce

        with patch("routes.nonce.request_nonce_from_node") as noeud:
            with self.assertRaises(HTTPException) as ctx:
                get_nonce("alice", service="site-inconnu")
        self.assertEqual(ctx.exception.status_code, 404)
        noeud.assert_not_called()


class TestAuthentificationPourUnSite(Base):
    def setUp(self):
        super().setUp()
        store.save_commitment("alice", "123456789")

    def authentifier(self, service_cible, liveness_service):
        from routes import authenticate as route

        req = AuthenticateRequest(
            user_id="alice",
            proof=PREUVE,
            public_signals=signaux(),
            nonce=NONCE,
            liveness=rapport("alice", liveness_service),
            service_cible=service_cible,
        )
        with patch.object(route, "verify_proof", return_value=True), patch.object(
            route, "verify_on_nodes", return_value=CONSENSUS_OK
        ) as noeuds:
            return route.authenticate(req), noeuds

    def test_jeton_emis_pour_le_site_seul(self):
        res, noeuds = self.authentifier(PARTENAIRE, PARTENAIRE)

        self.assertTrue(res.authenticated)
        self.assertEqual(noeuds.call_args.kwargs["service_cible"], PARTENAIRE)
        self.assertIsNotNone(jwt_manager.verify_token(res.token, audience=PARTENAIRE))
        # Ni valable pour l'espace FaceIN, ni pour un autre site
        self.assertIsNone(jwt_manager.verify_token(res.token))
        self.assertIsNone(jwt_manager.verify_token(res.token, audience="autre-site"))

    def test_espace_facein_inchange(self):
        res, noeuds = self.authentifier(None, liveness.SERVICE_CIBLE)

        self.assertTrue(res.authenticated)
        self.assertEqual(noeuds.call_args.kwargs["service_cible"], liveness.SERVICE_CIBLE)
        self.assertIsNotNone(jwt_manager.verify_token(res.token))

    def test_defis_d_une_session_facein_refuses_pour_un_site(self):
        res, noeuds = self.authentifier(PARTENAIRE, liveness.SERVICE_CIBLE)
        self.assertFalse(res.authenticated)
        noeuds.assert_not_called()

    def test_defis_d_un_site_refuses_pour_l_espace_facein(self):
        res, noeuds = self.authentifier(None, PARTENAIRE)
        self.assertFalse(res.authenticated)
        noeuds.assert_not_called()

    def test_site_inconnu_refuse(self):
        res, noeuds = self.authentifier("site-inconnu", "site-inconnu")
        self.assertFalse(res.authenticated)
        self.assertIn("partenaire", res.raison_refus)
        noeuds.assert_not_called()

    def test_identifiant_de_site_mal_forme_refuse_par_le_modele(self):
        with self.assertRaises(ValidationError):
            AuthenticateRequest(
                user_id="alice", proof=PREUVE, public_signals=signaux(), nonce=NONCE,
                service_cible="Site Invalide",
            )


class TestVerificationDuJeton(Base):
    def setUp(self):
        super().setUp()
        # Un jeton n'est valide que pour un compte existant, à engagement actif.
        store.register_new_commitment("alice", "commitment-alice")

    def verifier(self, token, service=PARTENAIRE):
        from routes.partenaires import verifier_jeton

        return verifier_jeton(TokenVerifyRequest(token=token, service=service))

    def test_jeton_authentique_du_site(self):
        jeton = jwt_manager.generate_token("alice", audience=PARTENAIRE)
        res = self.verifier(jeton)
        self.assertTrue(res.valide)
        self.assertEqual(res.user_id, "alice")
        self.assertGreater(res.expire_le, int(time.time()))

    def test_jeton_d_un_autre_site_ou_de_l_espace_facein(self):
        store.get_store().save_partenaire("autre-site", "Autre", ["https://autre.example"])
        for jeton in (
            jwt_manager.generate_token("alice", audience="autre-site"),
            jwt_manager.generate_token("alice"),
        ):
            res = self.verifier(jeton)
            self.assertFalse(res.valide)
            self.assertIsNone(res.user_id)

    def test_jeton_revoque_ou_altere(self):
        jeton = jwt_manager.generate_token("alice", audience=PARTENAIRE)
        entete, contenu, signature = jeton.split(".")
        contenu_altere = ("x" if contenu[5] != "x" else "y").join((contenu[:5], contenu[6:]))
        self.assertFalse(self.verifier(f"{entete}.{contenu_altere}.{signature}").valide)
        self.assertTrue(self.verifier(jeton).valide)
        jwt_manager.revoquer_token(jeton, audience=PARTENAIRE)
        self.assertFalse(self.verifier(jeton).valide)

    def test_compte_supprime_ou_engagement_revoque(self):
        # Jeton émis avant la suppression, pas encore expiré : il ne doit plus
        # ouvrir de session chez le partenaire.
        jeton = jwt_manager.generate_token("alice", audience=PARTENAIRE)
        self.assertTrue(self.verifier(jeton).valide)
        store.get_store().revoke_engagement("alice", "test")
        self.assertFalse(self.verifier(jeton).valide)

        store.register_new_commitment("bob", "commitment-bob")
        jeton_bob = jwt_manager.generate_token("bob", audience=PARTENAIRE)
        self.assertTrue(self.verifier(jeton_bob).valide)
        store.delete_user("bob")
        self.assertFalse(self.verifier(jeton_bob).valide)

    def test_utilisateur_inconnu(self):
        jeton = jwt_manager.generate_token("fantome", audience=PARTENAIRE)
        self.assertFalse(self.verifier(jeton).valide)

    def test_site_inconnu(self):
        jeton = jwt_manager.generate_token("alice", audience="site-inconnu")
        with self.assertRaises(HTTPException) as ctx:
            self.verifier(jeton, service="site-inconnu")
        self.assertEqual(ctx.exception.status_code, 404)


if __name__ == "__main__":
    unittest.main()
