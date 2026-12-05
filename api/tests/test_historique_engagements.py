"""
Tests de la traçabilité des engagements : historique_engagements et listes_revocation.

Chaque création, remplacement ou révocation d'engagement laisse une trace,
avec la raison de la révocation. Couvre le MemoryStore, le PostgresStore avec
curseur simulé, la route POST /api/revoke et, si TEST_POSTGRES_URL est définie,
une vraie base PostgreSQL.
"""

from concurrent.futures import ThreadPoolExecutor
import os
import sys
import threading
import unittest
from unittest.mock import MagicMock, Mock, patch

os.environ.setdefault("STORE_BACKEND", "memory")

from starlette.requests import Request  # noqa: E402

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
API_DIR = os.path.dirname(CURRENT_DIR)
if API_DIR not in sys.path:
    sys.path.insert(0, API_DIR)

from models import RevokeRequest  # noqa: E402
from routes.revoke import revoke  # noqa: E402
from services import jwt_manager, rate_limiter, store  # noqa: E402

QUORUM_OK = {"quorum": True, "majority": "3/3"}


def actions(historique, user_id):
    return [(h["action"], h["commitment"], h["raison"]) for h in historique if h["user_id"] == user_id]


class _StoreMemoire(unittest.TestCase):
    """Force le backend mémoire, même si STORE_BACKEND=postgres (job PostgreSQL de la CI)."""

    def setUp(self):
        self._env = patch.dict(os.environ, {"STORE_BACKEND": "memory"})
        self._env.start()
        store.reset_store()
        rate_limiter.reset_rate_limiter()
        jwt_manager.reset_blacklist()
        self.store = store.get_store()

    def tearDown(self):
        store.reset_store()
        rate_limiter.reset_rate_limiter()
        jwt_manager.reset_blacklist()
        self._env.stop()


# =====================================================================
# MemoryStore
# =====================================================================
class TestHistoriqueMemoire(_StoreMemoire):
    def test_creation_tracee(self):
        self.assertTrue(self.store.create_user_with_engagement("alice", "111"))
        self.assertEqual(actions(self.store.historique_engagements, "alice"), [("creation", "111", None)])
        self.assertEqual(self.store.listes_revocation, [])

    def test_revocation_tracee_avec_sa_raison(self):
        self.store.create_user_with_engagement("alice", "111")

        self.assertTrue(self.store.revoke_engagement("alice", "perte de l'appareil"))

        self.assertEqual(
            actions(self.store.historique_engagements, "alice"),
            [("creation", "111", None), ("revocation", "111", "perte de l'appareil")],
        )
        self.assertEqual(len(self.store.listes_revocation), 1)
        self.assertEqual(self.store.listes_revocation[0]["commitment"], "111")

    def test_revocation_sans_engagement_actif_ne_trace_rien(self):
        self.store.create_user_with_engagement("alice", "111")
        self.store.revoke_engagement("alice")
        self.assertFalse(self.store.revoke_engagement("alice", "deuxième essai"))
        self.assertFalse(self.store.revoke_engagement("inconnu"))
        self.assertEqual(len(self.store.historique_engagements), 2)
        self.assertEqual(len(self.store.listes_revocation), 1)

    def test_remplacement_trace_revocation_et_creation(self):
        self.store.save_engagement("alice", "v1")
        self.store.save_engagement("alice", "v2")
        self.assertEqual(
            actions(self.store.historique_engagements, "alice"),
            [
                ("creation", "v1", None),
                ("revocation", "v1", store.RAISON_REMPLACEMENT),
                ("creation", "v2", None),
            ],
        )
        self.assertEqual([r["commitment"] for r in self.store.listes_revocation], ["v1"])

    def test_inscription_en_double_ne_trace_rien(self):
        self.store.create_user_with_engagement("alice", "111")
        self.assertFalse(self.store.create_user_with_engagement("alice", "222"))
        self.assertEqual(len(self.store.historique_engagements), 1)

    def test_effacement_retire_les_traces_de_l_utilisateur(self):
        for user_id in ("alice", "bob"):
            self.store.create_user_with_engagement(user_id, "111")
            self.store.revoke_engagement(user_id, "test")

        self.assertTrue(self.store.delete_user("alice"))

        self.assertEqual(actions(self.store.historique_engagements, "alice"), [])
        self.assertEqual(len(actions(self.store.historique_engagements, "bob")), 2)
        self.assertEqual([r["user_id"] for r in self.store.listes_revocation], ["bob"])

    def test_clear_vide_les_traces(self):
        self.store.create_user_with_engagement("alice", "111")
        self.store.revoke_engagement("alice")
        self.store.clear()
        self.assertEqual(self.store.historique_engagements, [])
        self.assertEqual(self.store.listes_revocation, [])


class TestRaisonViaLaRoute(_StoreMemoire):
    def revoquer(self, raison):
        jeton = jwt_manager.generate_token("alice")
        requete = Request(
            {"type": "http", "method": "POST", "path": "/api/revoke", "headers": [],
             "client": ("127.0.0.1", 12345), "query_string": b""}
        )
        with patch("routes.revoke.propagate_revocation_to_nodes", return_value=QUORUM_OK), patch(
            "routes.merkle.recalculer_racine_merkle"
        ):
            return revoke(RevokeRequest(user_id="alice", raison=raison), request=requete,
                          authorization=f"Bearer {jeton}")

    def test_la_raison_saisie_est_conservee(self):
        self.store.create_user_with_engagement("alice", "111")
        self.assertTrue(self.revoquer("téléphone volé").success)
        self.assertEqual(self.store.historique_engagements[-1]["raison"], "téléphone volé")

    def test_raison_vide_enregistree_comme_absente(self):
        self.store.create_user_with_engagement("alice", "111")
        self.revoquer("")
        self.assertIsNone(self.store.historique_engagements[-1]["raison"])


# =====================================================================
# PostgresStore avec curseur simulé
# =====================================================================
class TestHistoriquePostgresSimule(unittest.TestCase):
    def setUp(self):
        # Pool simulé : la validation SELECT 1 des connexions (R11) est testée
        # sur une vraie base ; ici, seules les requêtes métier sont comptées.
        validation = patch.object(store.PostgresStore, "_connexion_valide", lambda pg: pg._pool.getconn())
        validation.start()
        self.addCleanup(validation.stop)
        self.cursor = MagicMock()
        self.conn = MagicMock()
        self.conn.cursor.return_value.__enter__.return_value = self.cursor
        self.pool = Mock()
        self.pool.getconn.return_value = self.conn
        self._patches = [
            patch.object(store, "psycopg2", Mock()),
            patch.object(store, "pool", Mock(ThreadedConnectionPool=Mock(return_value=self.pool))),
        ]
        for p in self._patches:
            p.start()
        self.pg = store.PostgresStore("postgresql://test:test@localhost:5432/testdb")

    def tearDown(self):
        for p in reversed(self._patches):
            p.stop()

    def test_revocation_une_seule_requete_avec_raison(self):
        self.cursor.rowcount = 1
        self.assertTrue(self.pg.revoke_engagement("alice", "perte"))

        self.assertEqual(self.cursor.execute.call_count, 1)
        sql, params = self.cursor.execute.call_args.args
        self.assertIn("UPDATE engagements_cryptographiques", sql)
        self.assertIn("INSERT INTO historique_engagements", sql)
        self.assertIn("'revocation'", sql)
        self.assertIn("INSERT INTO listes_revocation", sql)
        self.assertEqual(params, ("alice", "perte"))

    def test_revocation_sans_engagement_actif(self):
        self.cursor.rowcount = 0
        self.assertFalse(self.pg.revoke_engagement("alice"))
        self.assertEqual(self.cursor.execute.call_args.args[1], ("alice", None))

    def test_creation_tracee_dans_la_meme_requete(self):
        self.cursor.fetchone.return_value = ("uuid-alice",)
        self.assertTrue(self.pg.create_user_with_engagement("alice", "111"))

        appels = self.cursor.execute.call_args_list
        self.assertEqual(len(appels), 2)
        self.assertIn("INSERT INTO engagements_cryptographiques", appels[1].args[0])
        self.assertIn("INSERT INTO historique_engagements", appels[1].args[0])
        self.assertIn("'creation'", appels[1].args[0])
        self.assertEqual(appels[1].args[1], ("uuid-alice", "111"))

    def test_inscription_en_double_aucune_trace(self):
        self.cursor.fetchone.return_value = None
        self.assertFalse(self.pg.create_user_with_engagement("alice", "111"))
        self.assertEqual(self.cursor.execute.call_count, 1)

    def test_remplacement_trace_l_ancien_engagement(self):
        self.cursor.fetchone.return_value = ("uuid-alice",)
        self.pg.save_engagement("alice", "v2")

        appels = self.cursor.execute.call_args_list
        self.assertEqual(len(appels), 3)
        self.assertIn("INSERT INTO listes_revocation", appels[1].args[0])
        self.assertEqual(appels[1].args[1], ("uuid-alice", store.RAISON_REMPLACEMENT))
        self.assertIn("INSERT INTO historique_engagements", appels[2].args[0])


# =====================================================================
# Intégration PostgreSQL
# =====================================================================
@unittest.skipUnless(
    os.getenv("TEST_POSTGRES_URL"),
    "TEST_POSTGRES_URL non définie (tests d'intégration PostgreSQL ignorés en local)",
)
class TestHistoriquePostgresIntegration(unittest.TestCase):
    def setUp(self):
        self.pg = store.PostgresStore(database_url=os.environ["TEST_POSTGRES_URL"])
        with patch.dict(os.environ, {"ALLOW_DESTRUCTIVE_STORE_RESET": "true"}):
            self.pg.clear()

    def tearDown(self):
        with patch.dict(os.environ, {"ALLOW_DESTRUCTIVE_STORE_RESET": "true"}):
            self.pg.clear()
        self.pg.close()

    def historique(self, user_id):
        with self.pg.get_cursor() as cur:
            cur.execute(
                """
                SELECT h.action, ec.valeur, h.raison
                FROM historique_engagements h
                JOIN utilisateurs u ON u.id = h.utilisateur_id
                JOIN engagements_cryptographiques ec ON ec.id = h.engagement_id
                WHERE u.nom = %s
                ORDER BY h.id;
                """,
                (user_id,),
            )
            return cur.fetchall()

    def revocations(self, user_id):
        with self.pg.get_cursor() as cur:
            cur.execute(
                """
                SELECT ec.valeur, ec.statut
                FROM listes_revocation lr
                JOIN engagements_cryptographiques ec ON ec.id = lr.engagement_id
                JOIN utilisateurs u ON u.id = ec.utilisateur_id
                WHERE u.nom = %s
                ORDER BY lr.id;
                """,
                (user_id,),
            )
            return cur.fetchall()

    def test_creation_puis_revocation_avec_raison(self):
        self.assertTrue(self.pg.create_user_with_engagement("pg_hist_alice", "111"))
        self.assertTrue(self.pg.revoke_engagement("pg_hist_alice", "perte de l'appareil"))
        self.assertFalse(self.pg.revoke_engagement("pg_hist_alice", "deuxième essai"))

        self.assertEqual(
            self.historique("pg_hist_alice"),
            [("creation", "111", None), ("revocation", "111", "perte de l'appareil")],
        )
        self.assertEqual(self.revocations("pg_hist_alice"), [("111", "revoque")])

    def test_remplacement_trace(self):
        self.pg.save_engagement("pg_hist_bob", "v1")
        self.pg.save_engagement("pg_hist_bob", "v2")
        self.assertEqual(
            self.historique("pg_hist_bob"),
            [
                ("creation", "v1", None),
                ("revocation", "v1", store.RAISON_REMPLACEMENT),
                ("creation", "v2", None),
            ],
        )
        self.assertEqual(self.revocations("pg_hist_bob"), [("v1", "revoque")])

    def test_revocations_concurrentes_une_seule_trace(self):
        self.pg.create_user_with_engagement("pg_hist_race", "42")
        nb = 10
        barriere = threading.Barrier(nb)

        def revoquer(_):
            barriere.wait(timeout=10)
            return self.pg.revoke_engagement("pg_hist_race", "concurrence")

        with ThreadPoolExecutor(max_workers=nb) as executeur:
            resultats = list(executeur.map(revoquer, range(nb)))

        self.assertEqual(resultats.count(True), 1)
        self.assertEqual(len(self.revocations("pg_hist_race")), 1)
        self.assertEqual([a for a, _, _ in self.historique("pg_hist_race")], ["creation", "revocation"])

    def test_effacement_supprime_les_traces(self):
        self.pg.create_user_with_engagement("pg_hist_efface", "111")
        self.pg.revoke_engagement("pg_hist_efface", "test")
        self.assertTrue(self.pg.delete_user("pg_hist_efface"))
        with self.pg.get_cursor() as cur:
            for table in ("historique_engagements", "listes_revocation"):
                cur.execute(f"SELECT count(*) FROM {table};")
                self.assertEqual(cur.fetchone()[0], 0, table)


if __name__ == "__main__":
    unittest.main()
