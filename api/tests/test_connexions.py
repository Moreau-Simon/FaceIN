"""
Connexions enregistrées côté serveur : site demandeur, jeton émis et fin.

Couvre le store (journal enrichi), l'audit de /authenticate et les routes
GET /api/compte/connexions et POST /api/compte/connexions/{id}/fin.
Couvre aussi le lien utilisateur / site partenaire (autorisations_service)
et la route GET /api/compte/sites.
"""

import os
import sys
import time
import unittest

os.environ.setdefault("STORE_BACKEND", "memory")

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
API_DIR = os.path.dirname(CURRENT_DIR)
if API_DIR not in sys.path:
    sys.path.insert(0, API_DIR)

from services import jwt_manager, rate_limiter, store  # noqa: E402


class BaseConnexions(unittest.TestCase):
    def setUp(self):
        store.reset_store()
        rate_limiter.reset_rate_limiter()
        jwt_manager.reset_blacklist()
        self.store = store.get_store()
        if isinstance(self.store, store.PostgresStore):
            # reset_store() ne vide pas le journal (base de test uniquement).
            with self.store.get_cursor() as cur:
                cur.execute("DELETE FROM evenements_authentification;")

    def tearDown(self):
        store.reset_store()
        rate_limiter.reset_rate_limiter()
        jwt_manager.reset_blacklist()

    def evenement(self, user_id, result="accepte", service="facein", jti=None, expires_at=None):
        self.store.record_authentication_event(
            user_id=user_id,
            result=result,
            reason="",
            node="gateway",
            node_votes={},
            service=service,
            jti=jti,
            expires_at=expires_at,
        )


class TestStoreConnexions(BaseConnexions):
    def test_evenement_enregistre_site_et_jeton(self):
        exp = time.time() + 3600
        self.evenement("alice", service="maison-macaron", jti="jti-1", expires_at=exp)

        connexions = self.store.list_user_connections("alice")

        self.assertEqual(len(connexions), 1)
        c = connexions[0]
        self.assertEqual(c["service"], "maison-macaron")
        self.assertEqual(c["jti"], "jti-1")
        self.assertEqual(c["result"], "accepte")
        self.assertAlmostEqual(c["expires_at"].timestamp(), exp, delta=1)
        self.assertIsNone(c["ended_at"])
        self.assertIsInstance(c["id"], int)

    def test_liste_seulement_l_utilisateur_du_plus_recent_au_plus_ancien(self):
        self.evenement("alice", service="facein", jti="a1")
        self.evenement("bob", service="facein", jti="b1")
        self.evenement("alice", service="maison-macaron", jti="a2")

        connexions = self.store.list_user_connections("alice")

        self.assertEqual([c["jti"] for c in connexions], ["a2", "a1"])

    def test_revocation_du_jeton_date_la_fin_une_seule_fois(self):
        self.evenement("alice", jti="jti-1", expires_at=time.time() + 3600)

        self.store.save_revoked_jti("jti-1", time.time() + 3600)
        premiere = self.store.list_user_connections("alice")[0]["ended_at"]
        self.store.save_revoked_jti("jti-1", time.time() + 3600)
        seconde = self.store.list_user_connections("alice")[0]["ended_at"]

        self.assertIsNotNone(premiere)
        self.assertEqual(premiere, seconde)

    def test_revocation_d_un_jeton_sans_evenement_sans_erreur(self):
        self.store.save_revoked_jti("inconnu", time.time() + 3600)
        self.assertTrue(self.store.is_jti_revoked("inconnu"))

    def test_compte_supprime_n_a_plus_de_connexions(self):
        self.store.create_user_with_engagement("alice", "111")
        self.evenement("alice", jti="jti-1")

        self.store.delete_user("alice")

        self.assertEqual(self.store.list_user_connections("alice"), [])

    def test_get_user_connection_refuse_un_autre_utilisateur(self):
        self.evenement("alice", jti="jti-1")
        ident = self.store.list_user_connections("alice")[0]["id"]

        self.assertIsNotNone(self.store.get_user_connection("alice", ident))
        self.assertIsNone(self.store.get_user_connection("bob", ident))
        self.assertIsNone(self.store.get_user_connection("alice", ident + 999))

    def test_journal_admin_contient_le_site(self):
        self.evenement("alice", service="maison-macaron")
        self.assertEqual(self.store.list_authentication_events(limit=1)[0]["service"], "maison-macaron")


def demande(user_id="alice", service=None):
    from models import AuthenticateRequest

    return AuthenticateRequest(
        user_id=user_id,
        proof={"pi_a": ["1"], "pi_b": [["1"], ["1"]], "pi_c": ["1"]},
        public_signals=["1"],
        nonce="a" * 64,
        service_cible=service,
    )


class TestAuditAuthentification(BaseConnexions):
    def setUp(self):
        super().setUp()
        self.store.save_partenaire("maison-macaron", "Maison Macaron", ["https://macaron.example"])

    def dernier(self):
        return self.store.list_user_connections("alice")[0]

    def test_refus_sans_partenaire_enregistre_l_espace_facein(self):
        from routes.authenticate import authenticate

        authenticate(demande())

        evenement = self.dernier()
        self.assertEqual(evenement["service"], "facein")
        self.assertEqual(evenement["result"], "refuse")
        self.assertIsNone(evenement["jti"])

    def test_refus_pour_un_partenaire_enregistre_son_identifiant(self):
        from routes.authenticate import authenticate

        authenticate(demande(service="maison-macaron"))

        self.assertEqual(self.dernier()["service"], "maison-macaron")

    def test_site_inconnu_enregistre_sans_site(self):
        from routes.authenticate import authenticate

        authenticate(demande(service="site-inconnu"))

        self.assertIsNone(self.dernier()["service"])

    def test_succes_enregistre_le_jeton_emis(self):
        from models import AuthenticateResponse
        from routes.authenticate import _auditer_authentification

        jeton = jwt_manager.generate_token("alice", audience="maison-macaron")
        contenu = jwt_manager.verify_token(jeton, audience="maison-macaron")
        handler = _auditer_authentification(
            lambda payload, request=None: AuthenticateResponse(
                success=True, authenticated=True, token=jeton, message="ok"
            )
        )

        handler(demande(service="maison-macaron"))

        evenement = self.dernier()
        self.assertEqual(evenement["result"], "accepte")
        self.assertEqual(evenement["service"], "maison-macaron")
        self.assertEqual(evenement["jti"], contenu["jti"])
        self.assertEqual(int(evenement["expires_at"].timestamp()), int(contenu["exp"]))


def requete(jeton=None, methode="GET"):
    from starlette.requests import Request

    headers = [(b"authorization", f"Bearer {jeton}".encode())] if jeton else []
    return Request(
        {
            "type": "http",
            "method": methode,
            "path": "/api/compte/connexions",
            "headers": headers,
            "client": ("127.0.0.1", 12345),
            "query_string": b"",
        }
    )


class TestRoutesConnexions(BaseConnexions):
    def setUp(self):
        super().setUp()
        self.store.save_partenaire("maison-macaron", "Maison Macaron", ["https://macaron.example"])
        self.store.create_user_with_engagement("alice", "111")
        self.store.create_user_with_engagement("bob", "222")

    def connexion(self, user_id, site, audience=None):
        """Simule une connexion réussie : jeton émis et événement enregistré."""
        jeton = jwt_manager.generate_token(user_id, audience=audience)
        contenu = jwt_manager.verify_token(jeton, audience=audience)
        self.evenement(user_id, service=site, jti=contenu["jti"], expires_at=contenu["exp"])
        return jeton

    def lister(self, jeton):
        from routes.account import lister_connexions

        return lister_connexions(requete(jeton)).connexions

    def test_sans_jeton_refuse(self):
        from fastapi import HTTPException

        with self.assertRaises(HTTPException) as ctx:
            self.lister(None)
        self.assertEqual(ctx.exception.status_code, 401)

    def test_jeton_partenaire_ne_donne_pas_acces_a_l_espace(self):
        from fastapi import HTTPException

        jeton = self.connexion("alice", "maison-macaron", audience="maison-macaron")
        with self.assertRaises(HTTPException) as ctx:
            self.lister(jeton)
        self.assertEqual(ctx.exception.status_code, 401)

    def test_liste_du_titulaire_avec_site_et_statuts(self):
        self.connexion("alice", "maison-macaron", audience="maison-macaron")
        self.evenement("alice", result="refuse", service="maison-macaron")
        self.connexion("bob", "facein")
        jeton = self.connexion("alice", "facein")

        connexions = self.lister(jeton)

        self.assertEqual(len(connexions), 3)
        courante, refusee, partenaire = connexions
        self.assertEqual((courante.site, courante.nom, courante.statut, courante.courante),
                         ("facein", "FaceIN", "active", True))
        self.assertEqual(refusee.statut, "refused")
        self.assertEqual((partenaire.nom, partenaire.origine, partenaire.statut, partenaire.courante),
                         ("Maison Macaron", "https://macaron.example", "active", False))
        self.assertFalse(hasattr(partenaire, "jti"))

    def test_connexion_expiree_ou_ancienne(self):
        self.evenement("alice", service="facein", jti="vieux", expires_at=time.time() - 10)
        self.evenement("alice", service=None)
        jeton = self.connexion("alice", "facein")

        _, ancienne, expiree = self.lister(jeton)

        self.assertEqual(expiree.statut, "expired")
        self.assertEqual((ancienne.statut, ancienne.nom), ("expired", "Site inconnu"))

    def test_mettre_fin_a_une_connexion_partenaire(self):
        from routes.account import terminer_connexion

        jeton_partenaire = self.connexion("alice", "maison-macaron", audience="maison-macaron")
        jeton = self.connexion("alice", "facein")
        ident = self.lister(jeton)[1].id

        terminer_connexion(ident, requete(jeton, "POST"))

        self.assertIsNone(jwt_manager.verify_service_access(jeton_partenaire, "maison-macaron"))
        terminee = self.lister(jeton)[1]
        self.assertEqual(terminee.statut, "ended")
        self.assertIsNotNone(terminee.fin_le)

    def test_mettre_fin_a_la_connexion_d_un_autre_404(self):
        from fastapi import HTTPException
        from routes.account import terminer_connexion

        jeton_bob = self.connexion("bob", "facein")
        ident_bob = self.store.list_user_connections("bob")[0]["id"]
        jeton = self.connexion("alice", "facein")

        with self.assertRaises(HTTPException) as ctx:
            terminer_connexion(ident_bob, requete(jeton, "POST"))
        self.assertEqual(ctx.exception.status_code, 404)
        self.assertIsNotNone(jwt_manager.verify_token(jeton_bob))

    def test_mettre_fin_a_une_connexion_refusee_409(self):
        from fastapi import HTTPException
        from routes.account import terminer_connexion

        self.evenement("alice", result="refuse", service="facein")
        jeton = self.connexion("alice", "facein")
        ident = self.lister(jeton)[1].id

        with self.assertRaises(HTTPException) as ctx:
            terminer_connexion(ident, requete(jeton, "POST"))
        self.assertEqual(ctx.exception.status_code, 409)


class TestCompte(BaseConnexions):
    def test_compte_renvoie_identifiant_et_email(self):
        from routes.account import lire_compte

        self.store.create_user_with_engagement("alice", "111", email="Alice@Example.com")
        jeton = jwt_manager.generate_token("alice")

        compte = lire_compte(requete(jeton))

        self.assertEqual((compte.user_id, compte.email), ("alice", "alice@example.com"))

    def test_compte_sans_jeton_refuse(self):
        from fastapi import HTTPException
        from routes.account import lire_compte

        with self.assertRaises(HTTPException) as ctx:
            lire_compte(requete(None))
        self.assertEqual(ctx.exception.status_code, 401)

    def test_compte_supprime_404(self):
        from fastapi import HTTPException
        from routes.account import lire_compte

        jeton = jwt_manager.generate_token("fantome")
        with self.assertRaises(HTTPException) as ctx:
            lire_compte(requete(jeton))
        self.assertEqual(ctx.exception.status_code, 404)


class TestStoreSitesAutorises(BaseConnexions):
    def setUp(self):
        super().setUp()
        self.store.create_user_with_engagement("alice", "111")

    def test_premiere_connexion_cree_le_lien_actif(self):
        self.store.record_service_authorization("alice", "maison-macaron")

        sites = self.store.list_service_authorizations("alice")

        self.assertEqual(len(sites), 1)
        self.assertEqual(sites[0]["service"], "maison-macaron")
        self.assertEqual(sites[0]["statut"], "actif")
        self.assertIsNotNone(sites[0]["autorise_le"])

    def test_connexion_suivante_garde_la_date_d_origine(self):
        self.store.record_service_authorization("alice", "maison-macaron")
        premiere = self.store.list_service_authorizations("alice")[0]["autorise_le"]

        self.store.record_service_authorization("alice", "maison-macaron")

        sites = self.store.list_service_authorizations("alice")
        self.assertEqual(len(sites), 1)
        self.assertEqual(sites[0]["autorise_le"], premiere)

    def test_un_acces_retire_n_est_pas_retabli(self):
        self.store.set_service_authorization("alice", "maison-macaron", "revoque")

        self.store.record_service_authorization("alice", "maison-macaron")

        self.assertEqual(self.store.list_service_authorizations("alice")[0]["statut"], "revoque")
        self.assertFalse(self.store.is_service_authorized("alice", "maison-macaron"))

    def test_seulement_les_sites_de_l_utilisateur(self):
        self.store.create_user_with_engagement("bob", "222")
        self.store.record_service_authorization("bob", "maison-macaron")

        self.assertEqual(self.store.list_service_authorizations("alice"), [])

    def test_suppression_du_compte_efface_les_liens(self):
        self.store.record_service_authorization("alice", "maison-macaron")

        self.store.delete_user("alice")

        self.assertEqual(self.store.list_service_authorizations("alice"), [])


class TestAuditSitesAutorises(BaseConnexions):
    def setUp(self):
        super().setUp()
        self.store.save_partenaire("maison-macaron", "Maison Macaron", ["https://macaron.example"])
        self.store.create_user_with_engagement("alice", "111")

    def authentifier(self, service, audience, succes=True):
        from models import AuthenticateResponse
        from routes.authenticate import _auditer_authentification

        jeton = jwt_manager.generate_token("alice", audience=audience) if succes else None
        handler = _auditer_authentification(
            lambda payload, request=None: AuthenticateResponse(
                success=succes, authenticated=succes, token=jeton, message="ok"
            )
        )
        handler(demande(service=service))

    def services(self):
        return [s["service"] for s in self.store.list_service_authorizations("alice")]

    def test_connexion_reussie_sur_un_partenaire_cree_le_lien(self):
        self.authentifier("maison-macaron", "maison-macaron")

        self.assertEqual(self.services(), ["maison-macaron"])

    def test_connexion_a_l_espace_facein_ne_cree_pas_de_lien(self):
        self.authentifier(None, None)

        self.assertEqual(self.services(), [])

    def test_connexion_refusee_ne_cree_pas_de_lien(self):
        self.authentifier("maison-macaron", "maison-macaron", succes=False)

        self.assertEqual(self.services(), [])


class TestRouteSitesAutorises(BaseConnexions):
    def setUp(self):
        super().setUp()
        self.store.save_partenaire("maison-macaron", "Maison Macaron", ["https://macaron.example"])
        self.store.create_user_with_engagement("alice", "111")
        self.jeton = jwt_manager.generate_token("alice")

    def lister(self, jeton):
        from routes.account import lister_sites

        return lister_sites(requete(jeton)).sites

    def test_sans_jeton_refuse(self):
        from fastapi import HTTPException

        with self.assertRaises(HTTPException) as ctx:
            self.lister(None)
        self.assertEqual(ctx.exception.status_code, 401)

    def test_site_autorise_avec_nom_origine_et_derniere_connexion(self):
        self.store.record_service_authorization("alice", "maison-macaron")
        self.evenement("alice", service="maison-macaron")
        self.evenement("alice", result="refuse", service="maison-macaron")

        sites = self.lister(self.jeton)

        self.assertEqual(len(sites), 1)
        site = sites[0]
        self.assertEqual((site.site, site.nom, site.origine), ("maison-macaron", "Maison Macaron", "https://macaron.example"))
        self.assertEqual(site.statut, "actif")
        self.assertIsNotNone(site.autorise_le)
        self.assertIsNotNone(site.derniere_connexion)

    def test_partenaire_supprime_garde_son_identifiant(self):
        self.store.record_service_authorization("alice", "ancien-site")

        site = self.lister(self.jeton)[0]

        self.assertEqual((site.site, site.nom, site.origine), ("ancien-site", "ancien-site", None))
        self.assertIsNone(site.derniere_connexion)


class TestJournalBackoffice(BaseConnexions):
    def test_le_journal_donne_le_nom_du_site(self):
        from routes import admin

        self.store.save_partenaire("maison-macaron", "Maison Macaron", ["https://macaron.example"])
        self.evenement("alice", service=None)
        self.evenement("alice", service="facein")
        self.evenement("alice", service="maison-macaron")

        sites = [audit["site"] for audit in admin.overview(user_limit=100, audit_limit=100)["audits"]]

        self.assertEqual(sites, ["Maison Macaron", "FaceIN", "-"])


if __name__ == "__main__":
    unittest.main()
