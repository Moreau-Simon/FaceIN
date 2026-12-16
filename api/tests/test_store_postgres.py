"""
Tests unitaires et d'intégration pour le backend PostgreSQL du store FaceIn.
Couvre les exigences du stockage persistant :
- Pool thread-safe (ThreadedConnectionPool)
- Contrôle de disponibilité (ping)
- Inscription et mise à jour atomique d'engagements
- Unicité et méthode user_exists() indépendante du statut
- Consommation atomique des nonces via DELETE ... RETURNING
- Protection de reset_store contre le TRUNCATE destructeur
- Fermeture propre des connexions (close)
"""

from concurrent.futures import ThreadPoolExecutor
import os
import sys
import threading
import time
from datetime import datetime, timedelta, timezone
import unittest
from unittest.mock import MagicMock, Mock, patch

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
API_DIR = os.path.dirname(CURRENT_DIR)
if API_DIR not in sys.path:
    sys.path.insert(0, API_DIR)

from services import store


class TestStorePostgresUnit(unittest.TestCase):
    """Tests unitaires du backend PostgresStore avec pool simulé."""

    def setUp(self):
        # Pool simulé : la validation SELECT 1 des connexions (R11) est testée
        # sur une vraie base ; ici, seules les requêtes métier sont comptées.
        validation = patch.object(store.PostgresStore, "_connexion_valide", lambda pg: pg._pool.getconn())
        validation.start()
        self.addCleanup(validation.stop)
        # Assure un état propre
        store.reset_store()

    def tearDown(self):
        store.reset_store()

    def test_postgres_store_requires_psycopg2(self):
        """Vérifie que PostgresStore lève ImportError si psycopg2 est absent."""
        original_psycopg2 = store.psycopg2
        try:
            store.psycopg2 = None
            with self.assertRaises(ImportError):
                store.PostgresStore()
        finally:
            store.psycopg2 = original_psycopg2

    def test_postgres_store_uses_threaded_pool(self):
        """Vérifie l'instanciation de ThreadedConnectionPool pour le multithreading."""
        mock_psycopg2 = Mock()
        mock_pool = Mock()
        mock_threaded_pool = Mock()
        mock_pool.ThreadedConnectionPool.return_value = mock_threaded_pool

        with patch.object(store, "psycopg2", mock_psycopg2), patch.object(
            store, "pool", mock_pool
        ):
            instance = store.PostgresStore("postgresql://test:test@localhost:5432/testdb")
            mock_pool.ThreadedConnectionPool.assert_called_once_with(
                minconn=2,
                maxconn=20,
                dsn="postgresql://test:test@localhost:5432/testdb",
                connect_timeout=5,
                keepalives=1,
                keepalives_idle=30,
                keepalives_interval=10,
                keepalives_count=3,
            )
            self.assertEqual(instance._pool, mock_threaded_pool)

    def test_postgres_store_ping_success(self):
        """Vérifie que ping() renvoie True lorsque la DB répond."""
        mock_conn = MagicMock(closed=0)
        mock_cursor = MagicMock()
        mock_cursor.fetchone.return_value = (1,)
        mock_conn.cursor.return_value.__enter__.return_value = mock_cursor

        mock_pool = Mock()
        mock_pool.getconn.return_value = mock_conn

        with patch.object(store, "psycopg2", Mock()), patch.object(
            store, "pool", Mock(ThreadedConnectionPool=Mock(return_value=mock_pool))
        ):
            inst = store.PostgresStore()
            self.assertTrue(inst.ping())
            mock_cursor.execute.assert_called_with("SELECT 1;")
            mock_pool.putconn.assert_called_with(mock_conn, close=False)

    def test_postgres_store_registration_inserts_normalized_email(self):
        mock_conn = MagicMock()
        mock_cursor = MagicMock()
        mock_cursor.fetchone.return_value = ("00000000-0000-0000-0000-000000000001",)
        mock_conn.cursor.return_value.__enter__.return_value = mock_cursor
        mock_pool = Mock()
        mock_pool.getconn.return_value = mock_conn

        with patch.object(store, "psycopg2", Mock()), patch.object(
            store, "pool", Mock(ThreadedConnectionPool=Mock(return_value=mock_pool))
        ):
            instance = store.PostgresStore()
            self.assertTrue(
                instance.create_user_with_engagement(
                    "alice", "123456789", "Alice@Example.fr"
                )
            )

        insert_sql, params = mock_cursor.execute.call_args_list[0].args
        self.assertIn("INSERT INTO utilisateurs (nom, email)", insert_sql)
        self.assertIn("ON CONFLICT DO NOTHING", insert_sql)
        self.assertEqual(params, ("alice", "alice@example.fr"))

    def test_postgres_store_user_exists_by_email_is_case_insensitive(self):
        mock_conn = MagicMock()
        mock_cursor = MagicMock()
        mock_cursor.fetchone.return_value = (1,)
        mock_conn.cursor.return_value.__enter__.return_value = mock_cursor
        mock_pool = Mock()
        mock_pool.getconn.return_value = mock_conn

        with patch.object(store, "psycopg2", Mock()), patch.object(
            store, "pool", Mock(ThreadedConnectionPool=Mock(return_value=mock_pool))
        ):
            instance = store.PostgresStore()
            self.assertTrue(instance.user_exists_by_email("Alice@Example.fr"))

        sql, params = mock_cursor.execute.call_args.args
        self.assertIn("lower(email)", sql)
        self.assertEqual(params, ("alice@example.fr",))

    def test_postgres_store_ping_failure(self):
        """Vérifie que ping() renvoie False en cas d'erreur de connexion."""
        mock_pool = Mock()
        mock_pool.getconn.side_effect = RuntimeError("DB down")

        with patch.object(store, "psycopg2", Mock()), patch.object(
            store, "pool", Mock(ThreadedConnectionPool=Mock(return_value=mock_pool))
        ):
            inst = store.PostgresStore()
            self.assertFalse(inst.ping())

    def test_postgres_store_close_shuts_down_pool(self):
        """Vérifie que close() ferme toutes les connexions du pool."""
        mock_pool = Mock()

        with patch.object(store, "psycopg2", Mock()), patch.object(
            store, "pool", Mock(ThreadedConnectionPool=Mock(return_value=mock_pool))
        ):
            inst = store.PostgresStore()
            inst.close()
            mock_pool.closeall.assert_called_once()
            self.assertIsNone(inst._pool)

    def test_postgres_store_save_engagement_atomic(self):
        """Vérifie que save_engagement effectue un upsert atomique ON CONFLICT."""
        mock_conn = MagicMock()
        mock_cursor = MagicMock()
        mock_cursor.fetchone.return_value = ("00000000-0000-0000-0000-000000000001",)
        mock_conn.cursor.return_value.__enter__.return_value = mock_cursor

        mock_pool = Mock()
        mock_pool.getconn.return_value = mock_conn

        with patch.object(store, "psycopg2", Mock()), patch.object(
            store, "pool", Mock(ThreadedConnectionPool=Mock(return_value=mock_pool))
        ):
            inst = store.PostgresStore()
            inst.save_engagement("alice", "123456789")

            # 3 requêtes exécutées dans la transaction
            calls = mock_cursor.execute.call_args_list
            self.assertEqual(len(calls), 3)

            # 1. Insertion / Upsert utilisateur
            insert_user_sql = calls[0].args[0]
            self.assertIn("ON CONFLICT (nom) DO UPDATE", insert_user_sql)
            self.assertEqual(calls[0].args[1], ("alice", None))

            # 2. Révocation des anciens engagements
            revoke_sql = calls[1].args[0]
            self.assertIn("UPDATE engagements_cryptographiques", revoke_sql)

            # 3. Insertion du nouvel engagement actif
            insert_comm_sql = calls[2].args[0]
            self.assertIn("INSERT INTO engagements_cryptographiques", insert_comm_sql)

    def test_postgres_store_user_exists_independent_of_engagement(self):
        """Vérifie que user_exists teste la table utilisateurs directement."""
        mock_conn = MagicMock()
        mock_cursor = MagicMock()
        mock_cursor.fetchone.return_value = (1,)
        mock_conn.cursor.return_value.__enter__.return_value = mock_cursor

        mock_pool = Mock()
        mock_pool.getconn.return_value = mock_conn

        with patch.object(store, "psycopg2", Mock()), patch.object(
            store, "pool", Mock(ThreadedConnectionPool=Mock(return_value=mock_pool))
        ):
            inst = store.PostgresStore()
            self.assertTrue(inst.user_exists("alice"))

            sql, params = mock_cursor.execute.call_args.args
            self.assertIn("FROM utilisateurs WHERE nom = %s", sql)
            self.assertEqual(params, ("alice",))

    def test_postgres_store_consume_nonce_atomic_delete_returning(self):
        """Vérifie la consommation atomique par DELETE ... RETURNING en 1 seule requête."""
        mock_conn = MagicMock()
        mock_cursor = MagicMock()
        mock_cursor.fetchone.return_value = ("my-nonce",)
        mock_conn.cursor.return_value.__enter__.return_value = mock_cursor

        mock_pool = Mock()
        mock_pool.getconn.return_value = mock_conn

        with patch.object(store, "psycopg2", Mock()), patch.object(
            store, "pool", Mock(ThreadedConnectionPool=Mock(return_value=mock_pool))
        ):
            inst = store.PostgresStore()
            result = inst.consume_nonce("nonce-123", user_id="bob", now=1000.0)

            self.assertTrue(result)
            self.assertEqual(mock_cursor.execute.call_count, 1)

            sql, params = mock_cursor.execute.call_args.args
            self.assertIn("DELETE FROM nonces", sql)
            self.assertIn("RETURNING nonce", sql)
            self.assertEqual(params[0], "nonce-123")
            self.assertEqual(params[1], "bob")

    def test_postgres_store_destructive_truncate_blocked_without_env_flag(self):
        """Vérifie que clear() et reset_store() refusent le TRUNCATE par défaut."""
        mock_conn = MagicMock()
        mock_cursor = MagicMock()
        mock_conn.cursor.return_value.__enter__.return_value = mock_cursor

        mock_pool = Mock()
        mock_pool.getconn.return_value = mock_conn

        with patch.dict(os.environ, {"ALLOW_DESTRUCTIVE_STORE_RESET": "false"}), patch.object(
            store, "psycopg2", Mock()
        ), patch.object(
            store, "pool", Mock(ThreadedConnectionPool=Mock(return_value=mock_pool))
        ):
            inst = store.PostgresStore()
            inst.clear()
            # Aucune requête TRUNCATE ne doit avoir été exécutée
            mock_cursor.execute.assert_not_called()

    def test_postgres_store_destructive_truncate_allowed_with_flag(self):
        """Vérifie que clear() autorise le TRUNCATE si ALLOW_DESTRUCTIVE_STORE_RESET=true."""
        mock_conn = MagicMock()
        mock_cursor = MagicMock()
        mock_conn.cursor.return_value.__enter__.return_value = mock_cursor

        mock_pool = Mock()
        mock_pool.getconn.return_value = mock_conn

        with patch.dict(os.environ, {"ALLOW_DESTRUCTIVE_STORE_RESET": "true"}), patch.object(
            store, "psycopg2", Mock()
        ), patch.object(
            store, "pool", Mock(ThreadedConnectionPool=Mock(return_value=mock_pool))
        ):
            inst = store.PostgresStore()
            inst.clear()
            mock_cursor.execute.assert_called_once()
            self.assertIn("TRUNCATE TABLE", mock_cursor.execute.call_args.args[0])


@unittest.skipUnless(
    os.getenv("TEST_POSTGRES_URL"),
    "TEST_POSTGRES_URL non définie (tests d'intégration PostgreSQL isolés ignorés en local)",
)
class TestStorePostgresIntegration(unittest.TestCase):
    """Tests d'intégration sur une base PostgreSQL de test isolée."""

    def setUp(self):
        self.db_url = os.environ["TEST_POSTGRES_URL"]
        self.pg = store.PostgresStore(database_url=self.db_url)
        with patch.dict(os.environ, {"ALLOW_DESTRUCTIVE_STORE_RESET": "true"}):
            self.pg.clear()

    def tearDown(self):
        with patch.dict(os.environ, {"ALLOW_DESTRUCTIVE_STORE_RESET": "true"}):
            self.pg.clear()
        self.pg.close()

    def test_postgres_roundtrip_engagement_nonce_revocation_jwt(self):
        self.assertTrue(self.pg.ping())
        self.pg.save_engagement("pg_alice", "123456789")
        self.assertEqual(self.pg.get_engagement("pg_alice")["commitment"], "123456789")

        # Nonce atomique à usage unique
        self.pg.save_nonce("pg_nonce_1", "pg_alice", time.time() + 60.0)
        self.assertTrue(self.pg.consume_nonce("pg_nonce_1", "pg_alice"))
        self.assertFalse(self.pg.consume_nonce("pg_nonce_1", "pg_alice"))

        # Révocation JTI et autorisation par service
        self.pg.save_revoked_jti("pg-jti-1", time.time() + 120.0)
        self.assertTrue(self.pg.is_jti_revoked("pg-jti-1"))

        self.pg.set_service_authorization("pg_alice", "facein-web", "revoque")
        self.assertFalse(self.pg.is_service_authorized("pg_alice", "facein-web"))

    def test_postgres_connexion_morte_remplacee_par_le_pool(self):
        """Après une bascule, une connexion coupée du pool est remplacée (R11)."""
        conn = self.pg._pool.getconn()
        with conn.cursor() as cur:
            cur.execute("SELECT pg_backend_pid();")
            pid = cur.fetchone()[0]
        conn.rollback()
        with self.pg.get_cursor() as cur:  # coupe la connexion depuis une autre
            cur.execute("SELECT pg_terminate_backend(%s);", (pid,))
        self.pg._pool.putconn(conn)  # remise dans le pool, morte
        for _ in range(4):  # toutes les connexions du pool passent par la validation
            self.assertTrue(self.pg.ping())

    def test_postgres_creation_utilisateur_en_double_refusee(self):
        self.assertTrue(self.pg.create_user_with_engagement("pg_bob", "111"))
        self.assertFalse(self.pg.create_user_with_engagement("pg_bob", "222"))
        # L'engagement initial n'est pas écrasé par la tentative en double
        self.assertEqual(self.pg.get_engagement("pg_bob")["commitment"], "111")

    def test_postgres_email_est_persistant_et_unique_sans_casse(self):
        self.assertTrue(
            self.pg.create_user_with_engagement("pg_email", "333", "Alice@Example.fr")
        )
        self.assertTrue(self.pg.user_exists_by_email("alice@example.fr"))
        self.assertFalse(
            self.pg.create_user_with_engagement("pg_other_email", "444", "ALICE@example.fr")
        )

    def test_postgres_inscriptions_concurrentes_meme_utilisateur(self):
        nb = 10
        barriere = threading.Barrier(nb)

        def inscrire(idx):
            barriere.wait(timeout=10)
            return self.pg.create_user_with_engagement("pg_race", str(9000 + idx))

        with ThreadPoolExecutor(max_workers=nb) as pool:
            resultats = list(pool.map(inscrire, range(nb)))

        self.assertEqual(resultats.count(True), 1)
        gagnant = str(9000 + resultats.index(True))
        self.assertEqual(self.pg.get_engagement("pg_race")["commitment"], gagnant)
        with self.pg.get_cursor() as cur:
            cur.execute(
                """
                SELECT count(*) FROM engagements_cryptographiques ec
                JOIN utilisateurs u ON u.id = ec.utilisateur_id WHERE u.nom = %s;
                """,
                ("pg_race",),
            )
            self.assertEqual(cur.fetchone()[0], 1)

    def test_postgres_mise_a_jour_engagement_un_seul_actif(self):
        self.pg.save_engagement("pg_carol", "1")
        self.pg.save_engagement("pg_carol", "2")
        self.assertEqual(self.pg.get_engagement("pg_carol")["commitment"], "2")
        with self.pg.get_cursor() as cur:
            cur.execute(
                """
                SELECT ec.statut, count(*) FROM engagements_cryptographiques ec
                JOIN utilisateurs u ON u.id = ec.utilisateur_id
                WHERE u.nom = %s GROUP BY ec.statut;
                """,
                ("pg_carol",),
            )
            statuts = dict(cur.fetchall())
        self.assertEqual(statuts, {"actif": 1, "revoque": 1})

    def test_postgres_consommations_simultanees_nonce_une_seule_reussit(self):
        self.pg.save_engagement("pg_dave", "42")
        self.pg.save_nonce("pg_nonce_conc", "pg_dave", time.time() + 60.0)
        nb = 16
        barriere = threading.Barrier(nb)

        def consommer(_):
            barriere.wait(timeout=10)
            return self.pg.consume_nonce("pg_nonce_conc", "pg_dave")

        with ThreadPoolExecutor(max_workers=nb) as pool:
            resultats = list(pool.map(consommer, range(nb)))
        self.assertEqual(resultats.count(True), 1)

    def test_postgres_nonce_mauvais_utilisateur_non_consomme(self):
        self.pg.save_engagement("pg_erin", "42")
        self.pg.save_nonce("pg_nonce_owner", "pg_erin", time.time() + 60.0)
        self.assertFalse(self.pg.consume_nonce("pg_nonce_owner", "pg_mallory"))
        # Le nonce du vrai propriétaire reste utilisable une seule fois
        self.assertTrue(self.pg.consume_nonce("pg_nonce_owner", "pg_erin"))
        self.assertFalse(self.pg.consume_nonce("pg_nonce_owner", "pg_erin"))

    def test_postgres_nonce_expire_refuse(self):
        self.pg.save_engagement("pg_frank", "42")
        self.pg.save_nonce("pg_nonce_exp", "pg_frank", time.time() - 1.0)
        self.assertFalse(self.pg.consume_nonce("pg_nonce_exp", "pg_frank"))

    def test_postgres_messages_contact(self):
        premier = self.pg.save_contact_message("Premier", "p@example.test", "Premier message de test.")
        second = self.pg.save_contact_message("Second", "s@example.test", "Second message de test.")
        self.assertEqual([m["id"] for m in self.pg.list_contact_messages()], [second, premier])
        self.assertEqual(self.pg.count_contact_messages(), 2)
        self.assertTrue(self.pg.mark_contact_message_read(premier))
        self.assertTrue(next(m for m in self.pg.list_contact_messages() if m["id"] == premier)["lu"])
        self.assertTrue(self.pg.delete_contact_message(premier))
        self.assertFalse(self.pg.delete_contact_message(premier))
        self.assertFalse(self.pg.mark_contact_message_read(premier))
        futur = datetime.now(timezone.utc) + timedelta(days=1)
        self.assertEqual(self.pg.purge_contact_messages(futur), 1)
        self.assertEqual(self.pg.count_contact_messages(), 0)

    def test_postgres_persistance_apres_redemarrage_du_pool(self):
        self.pg.save_engagement("pg_gina", "777")
        self.pg.save_revoked_jti("pg-jti-persist", time.time() + 120.0)
        self.pg.close()
        # Pool fermé : la disponibilité est signalée négative, jamais simulée
        self.assertFalse(self.pg.ping())
        with self.assertRaises(RuntimeError):
            self.pg.get_engagement("pg_gina")

        # Nouvelle instance = redémarrage de l'API
        self.pg = store.PostgresStore(database_url=self.db_url)
        self.assertTrue(self.pg.ping())
        self.assertEqual(self.pg.get_engagement("pg_gina")["commitment"], "777")
        self.assertTrue(self.pg.is_jti_revoked("pg-jti-persist"))

    def test_postgres_passkeys_ajout_doublon_et_compteur_conditionnel(self):
        self.pg.save_engagement("pg_henri", "1")
        self.assertTrue(self.pg.add_webauthn_credential("pg_henri", "cred-1", b"\x01\x02", 0, ["internal"]))
        self.assertFalse(self.pg.add_webauthn_credential("pg_henri", "cred-1", b"\x03", 0, []))
        self.assertFalse(self.pg.add_webauthn_credential("pg_inconnu", "cred-2", b"\x03", 0, []))
        creds = self.pg.get_webauthn_credentials("pg_henri")
        self.assertEqual(len(creds), 1)
        self.assertEqual(creds[0]["public_key"], b"\x01\x02")
        self.assertEqual(creds[0]["transports"], ["internal"])
        self.assertTrue(self.pg.update_webauthn_sign_count("cred-1", 0, 5))
        self.assertFalse(self.pg.update_webauthn_sign_count("cred-1", 0, 6))  # valeur périmée
        self.assertEqual(self.pg.get_webauthn_credentials("pg_henri")[0]["sign_count"], 5)

    def test_postgres_inscription_avec_passkey_atomique(self):
        """Compte, engagement et passkey sont créés ensemble, ou pas du tout (C1)."""
        passkey = {"credential_id": "cred-insc", "public_key": b"", "sign_count": 0, "transports": ["internal"]}
        self.assertTrue(self.pg.create_user_with_engagement("pg_ines", "41", passkey=passkey))
        self.assertEqual([c["credential_id"] for c in self.pg.get_webauthn_credentials("pg_ines")], ["cred-insc"])
        # La même passkey présentée pour un autre compte : tout est annulé
        self.assertFalse(self.pg.create_user_with_engagement("pg_jules", "42", passkey=passkey))
        self.assertFalse(self.pg.user_exists("pg_jules"))
        self.assertIsNone(self.pg.get_engagement("pg_jules"))
        self.assertEqual(len(self.pg.get_webauthn_credentials("pg_ines")), 1)

    def test_postgres_passkeys_utilisations_concurrentes_une_seule_reussit(self):
        self.pg.save_engagement("pg_iris", "1")
        self.pg.add_webauthn_credential("pg_iris", "cred-conc", b"\x01", 3, [])
        nb = 12
        barriere = threading.Barrier(nb)

        def utiliser(_):
            barriere.wait(timeout=10)
            return self.pg.update_webauthn_sign_count("cred-conc", 3, 4)

        with ThreadPoolExecutor(max_workers=nb) as pool:
            resultats = list(pool.map(utiliser, range(nb)))
        self.assertEqual(resultats.count(True), 1)

    def test_postgres_registre_des_partenaires(self):
        # Site de démonstration inséré par database/01_schema.sql
        demo = self.pg.get_partenaire("novapay-demo")
        self.assertIsNotNone(demo)
        self.assertIn("http://localhost:8000", demo["origines"])

        self.pg.save_partenaire("pg-site", "Site PG", ["https://pg.example"])
        self.assertEqual(
            self.pg.get_partenaire("pg-site"),
            {"identifiant": "pg-site", "nom": "Site PG", "origines": ["https://pg.example"]},
        )
        self.pg.save_partenaire("pg-site", "Site PG", ["https://pg.example"], actif=False)
        self.assertIsNone(self.pg.get_partenaire("pg-site"))
        self.assertIsNone(self.pg.get_partenaire("inconnu"))

        # L'identifiant est contraint par la base elle-même
        with self.assertRaises(Exception):
            self.pg.save_partenaire("Invalide Majuscules", "X", [])

    def test_postgres_partenaire_demo_recree_sur_volume_ancien(self):
        # Volume antérieur à la migration : table vide (ou sans novapay-demo).
        with self.pg.get_cursor() as cur:
            cur.execute("DELETE FROM partenaires WHERE identifiant = 'novapay-demo';")
        neuf = store.PostgresStore(self.db_url)
        try:
            self.assertIsNotNone(neuf.get_partenaire("novapay-demo"))

            # Une modification faite depuis le backoffice n'est pas écrasée.
            neuf.save_partenaire("novapay-demo", "NovaPay modifié", ["https://nova.example"])
            autre = store.PostgresStore(self.db_url)
            try:
                self.assertEqual(autre.get_partenaire("novapay-demo")["nom"], "NovaPay modifié")
            finally:
                autre.close()
        finally:
            # Les tests suivants attendent la version par défaut (recréée au besoin).
            with self.pg.get_cursor() as cur:
                cur.execute("DELETE FROM partenaires WHERE identifiant = 'novapay-demo';")
            neuf.close()

    def test_postgres_origines_demo_migrees_vers_8443(self):
        # Volume créé quand la démo partageait l'origine de la pop-up.
        with self.pg.get_cursor() as cur:
            cur.execute(
                "UPDATE partenaires SET origines = %s WHERE identifiant = 'novapay-demo';",
                (store.ORIGINES_DEMO_AVANT_8443,),
            )
        neuf = store.PostgresStore(self.db_url)
        try:
            origines = neuf.get_partenaire("novapay-demo")["origines"]
            self.assertIn("https://localhost:8443", origines)
            self.assertNotIn("https://localhost", origines)

            # Une liste modifiée depuis le backoffice n'est jamais remplacée.
            neuf.save_partenaire("novapay-demo", "NovaPay", ["https://nova.example"])
            autre = store.PostgresStore(self.db_url)
            try:
                self.assertEqual(
                    autre.get_partenaire("novapay-demo")["origines"], ["https://nova.example"]
                )
            finally:
                autre.close()
        finally:
            with self.pg.get_cursor() as cur:
                cur.execute("DELETE FROM partenaires WHERE identifiant = 'novapay-demo';")
            neuf.close()

    def test_postgres_tokens_revoques_fournie_par_le_schema(self):
        # 01_schema.sql crée la table : l'API n'exécute plus de DDL.
        self.assertEqual(self.pg.tables_manquantes(), [])
        with self.pg.get_cursor() as cur:
            cur.execute(
                "SELECT 1 FROM pg_indexes WHERE indexname = 'idx_tokens_revoques_expiration';"
            )
            self.assertIsNotNone(cur.fetchone())

    def test_postgres_revocation_purge_les_jetons_expires(self):
        with self.pg.get_cursor() as cur:
            cur.execute("DELETE FROM tokens_revoques;")
        self.pg.save_revoked_jti("pg-jti-expire", time.time() - 10.0)
        self.pg.save_revoked_jti("pg-jti-actif", time.time() + 120.0)
        with self.pg.get_cursor() as cur:
            cur.execute("SELECT jti FROM tokens_revoques ORDER BY jti;")
            self.assertEqual([row[0] for row in cur.fetchall()], ["pg-jti-actif"])

    def test_postgres_consentement_horodate_dans_la_transaction(self):
        self.assertTrue(
            self.pg.create_user_with_engagement("pg_consent", "333", None, "2026-12-05")
        )
        consentements = self.pg.list_consentements("pg_consent")
        self.assertEqual(len(consentements), 1)
        self.assertEqual(consentements[0]["version"], "2026-12-05")
        self.assertEqual(consentements[0]["finalite"], store.FINALITE_CONSENTEMENT_INSCRIPTION)
        self.assertIsNotNone(consentements[0]["accorde_le"].tzinfo)
        # Un échec d'inscription (doublon) n'enregistre aucun consentement.
        self.assertFalse(
            self.pg.create_user_with_engagement("pg_consent", "444", None, "2026-12-05")
        )
        self.assertEqual(len(self.pg.list_consentements("pg_consent")), 1)
        # L'effacement du compte supprime le consentement (ON DELETE CASCADE).
        self.assertTrue(self.pg.delete_user("pg_consent"))
        self.assertEqual(self.pg.list_consentements("pg_consent"), [])

    def test_postgres_purge_retention(self):
        with self.pg.get_cursor() as cur:
            cur.execute("DELETE FROM evenements_authentification;")
            cur.execute("DELETE FROM tokens_revoques;")
        self.pg.record_authentication_event("pg_ancien", "accepte", "", "node-a", {})
        self.pg.record_authentication_event("pg_recent", "refuse", "motif", "node-b", {})
        with self.pg.get_cursor() as cur:
            cur.execute(
                "UPDATE evenements_authentification SET horodatage = now() - interval '120 days' "
                "WHERE utilisateur_id = 'pg_ancien';"
            )
            cur.execute(
                "INSERT INTO tokens_revoques (jti, expires_at) VALUES ('pg-expire', %s), "
                "('pg-actif', %s);",
                (time.time() - 10.0, time.time() + 120.0),
            )
        limite = datetime.now(timezone.utc) - timedelta(days=90)
        self.assertEqual(self.pg.purge_authentication_events(limite), 1)
        self.assertEqual(
            [e["user_id"] for e in self.pg.list_authentication_events()], ["pg_recent"]
        )
        self.assertEqual(self.pg.purge_expired_revoked_tokens(time.time()), 1)
        self.assertTrue(self.pg.is_jti_revoked("pg-actif"))

    def test_postgres_schema_complet_sans_ddl_api(self):
        self.assertEqual(
            self.pg.tables_manquantes(store.TABLES_AJOUTEES_PAR_MIGRATION + ("schema_migrations",)),
            [],
        )
        with self.pg.get_cursor() as cur:
            cur.execute("SELECT count(*) FROM schema_migrations;")
            self.assertGreaterEqual(cur.fetchone()[0], 10)
            for table in ("sessions", "appareils_connus", "patterns_utilisateur", "tokens_par_service"):
                cur.execute("SELECT to_regclass(%s);", (f"public.{table}",))
                self.assertIsNone(cur.fetchone()[0], table)

    def test_postgres_partenaire_demo_jamais_recree_en_production(self):
        with self.pg.get_cursor() as cur:
            cur.execute("DELETE FROM partenaires WHERE identifiant = 'novapay-demo';")
        with patch.dict(os.environ, {"FACEIN_ENV": "production"}):
            prod = store.PostgresStore(self.db_url)
            try:
                self.assertIsNone(prod.get_partenaire("novapay-demo"))
            finally:
                prod.close()

    def test_postgres_partenaire_demo_herite_desactive_en_production(self):
        """Volume créé par un ancien schéma qui insérait la démo (origines http) : D6."""
        self.assertIsNotNone(self.pg.get_partenaire("novapay-demo"))  # ajouté hors production
        with patch.dict(os.environ, {"FACEIN_ENV": "production"}):
            prod = store.PostgresStore(self.db_url)
            try:
                self.assertIsNone(prod.get_partenaire("novapay-demo"))
                # Un partenaire réel du même nom, aux origines modifiées, n'est pas touché
                prod.save_partenaire("novapay-demo", "NovaPay", ["https://nova.example"])
                autre = store.PostgresStore(self.db_url)
                try:
                    self.assertIsNotNone(autre.get_partenaire("novapay-demo"))
                finally:
                    autre.close()
            finally:
                prod.close()
                with self.pg.get_cursor() as cur:
                    cur.execute("DELETE FROM partenaires WHERE identifiant = 'novapay-demo';")

    def test_postgres_schema_n_insere_aucun_partenaire(self):
        chemin = os.path.join(os.path.dirname(API_DIR), "database", "01_schema.sql")
        with open(chemin, encoding="utf-8") as f:
            self.assertNotIn("INSERT INTO partenaires", f.read())

    def test_postgres_suppression_utilisateur_droit_a_l_effacement(self):
        self.assertTrue(self.pg.create_user_with_engagement("pg_efface", "111"))
        self.assertTrue(self.pg.create_user_with_engagement("pg_garde", "222"))
        self.pg.save_nonce("pg_nonce_efface", "pg_efface", time.time() + 60.0)
        self.pg.set_service_authorization("pg_efface", "facein-web")
        self.pg.add_webauthn_credential("pg_efface", "cred-efface", b"\x01", 0, [])

        # Lignes des tables liées à l'utilisateur SANS « ON DELETE CASCADE »
        with self.pg.get_cursor() as cur:
            cur.execute(
                """
                SELECT u.id, ec.id FROM utilisateurs u
                JOIN engagements_cryptographiques ec ON ec.utilisateur_id = u.id
                WHERE u.nom = 'pg_efface';
                """
            )
            uid, eid = cur.fetchone()
            cur.execute(
                "INSERT INTO historique_engagements (utilisateur_id, engagement_id, action) "
                "VALUES (%s, %s, 'creation');",
                (uid, eid),
            )
            cur.execute("INSERT INTO listes_revocation (engagement_id) VALUES (%s);", (eid,))
            cur.execute(
                "INSERT INTO journal_audit (hash_precedent, hash_courant, action, utilisateur_id, "
                "noeud, signature) VALUES (%s, %s, 'inscription', %s, 'node-a', 'sig');",
                ("0" * 64, "e" * 64, uid),
            )

        self.assertTrue(self.pg.delete_user("pg_efface"))
        self.assertFalse(self.pg.delete_user("pg_efface"))

        self.assertFalse(self.pg.user_exists("pg_efface"))
        self.assertIsNone(self.pg.get_engagement("pg_efface"))
        self.assertEqual(self.pg.get_webauthn_credentials("pg_efface"), [])
        self.assertFalse(self.pg.consume_nonce("pg_nonce_efface", "pg_efface"))
        with self.pg.get_cursor() as cur:
            for table, colonne in (
                ("historique_engagements", "engagement_id"),
                ("listes_revocation", "engagement_id"),
                ("engagements_cryptographiques", "id"),
            ):
                cur.execute(f"SELECT count(*) FROM {table} WHERE {colonne} = %s;", (eid,))
                self.assertEqual(cur.fetchone()[0], 0, table)
            # Le journal d'audit est conservé (chaîne de hachage) mais anonymisé
            cur.execute("SELECT utilisateur_id FROM journal_audit WHERE hash_courant = %s;", ("e" * 64,))
            self.assertEqual(cur.fetchall(), [(None,)])
        self.assertTrue(self.pg.user_exists("pg_garde"))
        self.assertEqual(self.pg.get_engagement("pg_garde")["commitment"], "222")


if __name__ == "__main__":
    unittest.main()
