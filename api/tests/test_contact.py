"""Formulaire de contact : POST /api/contact et lecture dans le backoffice."""

import os
import sys
import unittest
from unittest.mock import patch

os.environ.setdefault("STORE_BACKEND", "memory")

from fastapi import HTTPException
from pydantic import ValidationError
from starlette.requests import Request

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
API_DIR = os.path.dirname(CURRENT_DIR)
if API_DIR not in sys.path:
    sys.path.insert(0, API_DIR)

from models import ContactRequest  # noqa: E402
from routes import admin  # noqa: E402
from routes.contact import envoyer_message  # noqa: E402
from services import rate_limiter, store  # noqa: E402


def requete():
    return Request({
        "type": "http",
        "method": "POST",
        "path": "/api/contact",
        "headers": [],
        "client": ("127.0.0.1", 12345),
        "query_string": b"",
    })


def demande(**valeurs):
    donnees = {"nom": "Testeur", "email": "Testeur@Example.test", "message": "Bonjour, ceci est un test."}
    donnees.update(valeurs)
    return ContactRequest(**donnees)


class TestContact(unittest.TestCase):
    def setUp(self):
        store.close_store()
        self.environment = patch.dict(os.environ, {"STORE_BACKEND": "memory", "RATE_LIMIT_CONTACT": "100"})
        self.environment.start()
        rate_limiter.reset_rate_limiter()
        self.store = store.get_store()

    def tearDown(self):
        store.reset_store()
        rate_limiter.reset_rate_limiter()
        self.environment.stop()

    def test_message_enregistre_et_normalise(self):
        donnees = demande(nom="  Jean \t Test ", message="  Bonjour\x00, ceci est un test.  ")
        reponse = envoyer_message(donnees, requete())
        self.assertTrue(reponse.success)
        [message] = self.store.list_contact_messages()
        self.assertEqual(message["nom"], "Jean Test")
        self.assertEqual(message["email"], "testeur@example.test")
        self.assertEqual(message["message"], "Bonjour, ceci est un test.")
        self.assertFalse(message["lu"])

    def test_champs_invalides_refuses(self):
        for valeurs in (
            {"email": "pas-une-adresse"},
            {"nom": "   "},
            {"message": "court"},
            {"message": "x" * 5001},
            {"nom": "n" * 101},
        ):
            with self.subTest(valeurs=valeurs), self.assertRaises(ValidationError):
                demande(**valeurs)

    def test_champ_piege_ignore_sans_le_signaler(self):
        reponse = envoyer_message(demande(site_web="http://spam.example"), requete())
        self.assertTrue(reponse.success)
        self.assertEqual(self.store.list_contact_messages(), [])

    def test_plafond_horaire(self):
        with patch.dict(os.environ, {"FACEIN_CONTACT_MAX_PAR_HEURE": "2"}):
            envoyer_message(demande(), requete())
            envoyer_message(demande(), requete())
            with self.assertRaises(HTTPException) as ctx:
                envoyer_message(demande(), requete())
        self.assertEqual(ctx.exception.status_code, 429)
        self.assertEqual(len(self.store.list_contact_messages()), 2)

    def test_limite_de_debit(self):
        with patch.dict(os.environ, {"RATE_LIMIT_CONTACT": "1"}):
            envoyer_message(demande(), requete())
            with self.assertRaises(HTTPException) as ctx:
                envoyer_message(demande(), requete())
        self.assertEqual(ctx.exception.status_code, 429)

    def test_backoffice_lit_marque_et_supprime(self):
        envoyer_message(demande(nom="Premier"), requete())
        envoyer_message(demande(nom="Second"), requete())
        liste = admin.lister_messages_contact(limit=200)
        self.assertEqual([m.nom for m in liste.messages], ["Second", "Premier"])
        self.assertEqual(liste.non_lus, 2)

        identifiant = liste.messages[1].id
        admin.marquer_message_contact(identifiant, lu=True)
        self.assertEqual(admin.lister_messages_contact(limit=200).non_lus, 1)
        admin.marquer_message_contact(identifiant, lu=False)
        self.assertEqual(admin.lister_messages_contact(limit=200).non_lus, 2)

        admin.supprimer_message_contact(identifiant)
        self.assertEqual([m.nom for m in admin.lister_messages_contact(limit=200).messages], ["Second"])
        for action in (lambda: admin.supprimer_message_contact(identifiant),
                       lambda: admin.marquer_message_contact(identifiant, lu=True)):
            with self.assertRaises(HTTPException) as ctx:
                action()
            self.assertEqual(ctx.exception.status_code, 404)


if __name__ == "__main__":
    unittest.main()
