"""
Inscription sécurisée : défis de vie imposés par le serveur (I5), passkey
obligatoire (C1) et quorum de propagation (I4).

L'authentificateur logiciel de test_webauthn.py produit de vraies attestations
et assertions ES256 : la bibliothèque `webauthn` les vérifie réellement.
"""

import os
import sys
import time
import unittest
from unittest.mock import patch

from fastapi import HTTPException

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
API_DIR = os.path.dirname(CURRENT_DIR)
for chemin in (API_DIR, CURRENT_DIR):
    if chemin not in sys.path:
        sys.path.insert(0, chemin)

from models import InscriptionPreparerRequest, RegisterRequest  # noqa: E402
from routes import authenticate as route_auth  # noqa: E402
from routes import inscription as route_inscription  # noqa: E402
from routes import register as route_register  # noqa: E402
from services import inscription, liveness, rate_limiter, store, webauthn_service  # noqa: E402
from test_webauthn import ENV_TEST, NONCE_1, AuthentificateurLogiciel, BaseWebAuthn  # noqa: E402

COMMITMENT = "12345678901234567890"
ENV_SECURISE = dict(ENV_TEST, FACEIN_PASSKEY_OBLIGATOIRE="true", FACEIN_VIVACITE_INSCRIPTION="true")
QUORUM = {"quorum": True, "majority": "3/3"}


def rapport(defis, expires_at, jeton):
    return {
        "expires_at": expires_at,
        "jeton": jeton,
        "defis": [
            {"type": d, "debut_ms": 1000 + 3000 * i, "fin_ms": 2000 + 3000 * i}
            for i, d in enumerate(defis)
        ],
        "anti_spoof": {
            "score": 0.82, "texture": 0.74, "profondeur": 0.68, "mouvement": 0.85,
            "ecran": 0.08, "frames": 48, "alertes": [],
        },
    }


class TestInscriptionSecurisee(unittest.TestCase):
    def setUp(self):
        self._env = patch.dict(os.environ, ENV_SECURISE)
        self._env.start()
        store.reset_store()
        rate_limiter.reset_rate_limiter()
        self._propagation = patch.object(route_register, "propagate_commitment_to_nodes", return_value=QUORUM)
        self.propagation = self._propagation.start()

    def tearDown(self):
        self._propagation.stop()
        store.reset_store()
        self._env.stop()

    def preparer(self, user_id="alice"):
        return route_inscription.preparer(InscriptionPreparerRequest(user_id=user_id))

    def demande(self, prep, auth, user_id="alice", **champs):
        valeurs = {
            "user_id": user_id,
            "email": f"{user_id}@example.fr",
            "commitment": COMMITMENT,
            "consentement": True,
            "nonce_inscription": prep.nonce,
            "liveness": rapport(prep.defis, prep.expires_at, prep.defis_jeton),
            "passkey": {
                "credential": auth.creer(prep.passkey["options"]),
                "challenge": prep.passkey["challenge"],
                "expires_at": prep.passkey["expires_at"],
                "jeton": prep.passkey["jeton"],
            },
        }
        valeurs.update(champs)
        return RegisterRequest(**valeurs)

    def refus(self, demande, code=400):
        with self.assertRaises(HTTPException) as ctx:
            route_register.register(demande)
        self.assertEqual(ctx.exception.status_code, code)
        self.assertFalse(store.user_exists(demande.user_id))

    def test_preparer_tire_des_defis_lies_a_l_inscription(self):
        prep = self.preparer()
        self.assertEqual(len(prep.nonce), 64)
        self.assertEqual(prep.defis, liveness.deriver_defis("alice", prep.nonce, inscription.SERVICE_INSCRIPTION))
        self.assertEqual(prep.passkey["options"]["authenticatorSelection"]["userVerification"], "required")
        self.assertGreater(prep.expires_at, time.time())

    def test_inscription_complete_cree_compte_et_passkey(self):
        auth = AuthentificateurLogiciel()
        reponse = route_register.register(self.demande(self.preparer(), auth))
        self.assertTrue(reponse.success)
        passkeys = store.get_webauthn_credentials("alice")
        self.assertEqual(len(passkeys), 1)
        self.propagation.assert_called_once_with("alice", COMMITMENT)

    def test_passkey_absente_refusee(self):
        self.refus(self.demande(self.preparer(), AuthentificateurLogiciel(), passkey=None))

    def test_passkey_sans_verification_utilisateur_refusee(self):
        prep = self.preparer()
        auth = AuthentificateurLogiciel()
        demande = self.demande(prep, auth)
        demande.passkey.credential = auth.creer(prep.passkey["options"], uv=False)
        self.refus(demande)

    def test_passkey_preparee_pour_un_autre_identifiant_refusee(self):
        prep_bob = self.preparer("bob")
        auth = AuthentificateurLogiciel()
        demande = self.demande(self.preparer("alice"), auth)
        demande.passkey.credential = auth.creer(prep_bob.passkey["options"])
        demande.passkey.challenge = prep_bob.passkey["challenge"]
        demande.passkey.expires_at = prep_bob.passkey["expires_at"]
        demande.passkey.jeton = prep_bob.passkey["jeton"]
        self.refus(demande)

    def test_defis_absents_refuses(self):
        self.refus(self.demande(self.preparer(), AuthentificateurLogiciel(), nonce_inscription=None, liveness=None))

    def test_defis_d_un_autre_identifiant_refuses(self):
        prep_bob = self.preparer("bob")
        demande = self.demande(
            self.preparer("alice"), AuthentificateurLogiciel(),
            nonce_inscription=prep_bob.nonce,
            liveness=rapport(prep_bob.defis, prep_bob.expires_at, prep_bob.defis_jeton),
        )
        self.refus(demande)

    def test_defis_de_connexion_refuses_a_l_inscription(self):
        """Un rapport émis pour la connexion (autre service) ne vaut pas pour l'inscription."""
        exp = int(time.time()) + 60
        defis, jeton = liveness.preparer_defis("alice", NONCE_1, exp)
        demande = self.demande(
            self.preparer(), AuthentificateurLogiciel(),
            nonce_inscription=NONCE_1, liveness=rapport(defis, exp, jeton),
        )
        self.refus(demande)

    def test_defis_dans_le_mauvais_ordre_refuses(self):
        prep = self.preparer()
        demande = self.demande(
            prep, AuthentificateurLogiciel(),
            liveness=rapport(list(reversed(prep.defis)), prep.expires_at, prep.defis_jeton),
        )
        self.refus(demande)

    def test_meme_passkey_pour_deux_comptes_refusee(self):
        auth = AuthentificateurLogiciel()
        route_register.register(self.demande(self.preparer("alice"), auth))
        self.refus(self.demande(self.preparer("bob"), auth, user_id="bob"), code=409)
        self.assertEqual(len(store.get_webauthn_credentials("alice")), 1)

    def test_quorum_absent_annule_compte_et_passkey(self):
        self.propagation.return_value = {"quorum": False, "majority": "1/3"}
        with patch.object(route_register, "propagate_revocation_to_nodes") as revocation:
            self.refus(self.demande(self.preparer(), AuthentificateurLogiciel()), code=503)
        revocation.assert_called_once()
        self.assertEqual(store.get_webauthn_credentials("alice"), [])

    def test_production_impose_les_controles(self):
        with patch.dict(os.environ, {
            "FACEIN_ENV": "production",
            "FACEIN_PASSKEY_OBLIGATOIRE": "false",
            "FACEIN_VIVACITE_INSCRIPTION": "false",
        }):
            self.assertTrue(inscription.passkey_obligatoire())
            self.assertTrue(inscription.vivacite_inscription())
        with patch.dict(os.environ, {"FACEIN_PASSKEY_OBLIGATOIRE": "false"}):
            self.assertFalse(inscription.passkey_obligatoire())


class TestConnexionPasskeyObligatoire(BaseWebAuthn):
    """Avec l'option active, un compte sans passkey ne peut plus se connecter."""

    def setUp(self):
        super().setUp()
        self._obligatoire = patch.dict(os.environ, {"FACEIN_PASSKEY_OBLIGATOIRE": "true"})
        self._obligatoire.start()

    def tearDown(self):
        self._obligatoire.stop()
        super().tearDown()

    def test_compte_sans_passkey_refuse_meme_avec_preuve_valide(self):
        reponse, noeuds = self.authentifier(self.requete("alice", NONCE_1))
        self.assertFalse(reponse.authenticated)
        self.assertEqual(reponse.raison_refus, route_auth.REFUS_PRESENCE)
        noeuds.assert_not_called()  # le nonce n'est pas consommé

    def test_compte_avec_passkey_accepte(self):
        auth = AuthentificateurLogiciel()
        self.enregistrer(auth)
        challenge = webauthn_service.challenge_authentification_b64("alice", NONCE_1, liveness.SERVICE_CIBLE)
        reponse, _ = self.authentifier(self.requete("alice", NONCE_1, auth.signer(challenge)))
        self.assertTrue(reponse.authenticated)


if __name__ == "__main__":
    unittest.main()
