"""
Tests de la racine de Merkle des engagements actifs.

Couvre :
- le calcul (services/merkle.py), vérifié par les vecteurs de référence et par
  une réimplémentation naïve avec hashlib ;
- la persistance (MemoryStore, PostgresStore avec curseur simulé) ;
- la comparaison des racines entre nœuds ;
- les routes (inscription, révocation, consensus) ;
- les contraintes CHECK de racines_merkle (01_schema.sql, migration 011).

Les tests d'intégration PostgreSQL s'exécutent si TEST_POSTGRES_URL est définie.
La propagation gRPC est toujours remplacée par un résultat fixé.
"""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
import itertools
import json
import os
import sys
import unittest
from unittest.mock import MagicMock, Mock, patch

os.environ.setdefault("STORE_BACKEND", "memory")

from fastapi import HTTPException  # noqa: E402
from starlette.requests import Request  # noqa: E402

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
API_DIR = os.path.dirname(CURRENT_DIR)
NODES_DIR = os.path.join(os.path.dirname(API_DIR), "nodes", "node")
if API_DIR not in sys.path:
    sys.path.insert(0, API_DIR)
if NODES_DIR not in sys.path:
    sys.path.insert(0, NODES_DIR)

from models import RegisterRequest, RevokeRequest  # noqa: E402
from routes import admin  # noqa: E402
from routes.account import supprimer_compte  # noqa: E402
from routes.merkle import declencher_recalcul_merkle, merkle_consensus  # noqa: E402
from routes.register import register  # noqa: E402
from routes.revoke import revoke  # noqa: E402
from services import jwt_manager, merkle, rate_limiter, store  # noqa: E402
import api.main as api_main  # noqa: E402

# --- Vecteurs de référence (non négociables : racines déjà validées) ---
A = "11111111111111111111"
B = "22222222222222222222"
C = "33333333333333333333"
RACINE_VIDE_ATTENDUE = "4cc6307d019110aa45a2bf6fab3d7347117f1b09e39637ffe915fbcedfcabd30"
RACINE_ALICE = "7ed2d18220acaf9f4caec913e4d9f008e6862a31ea1ba17233c5cb8b2c7fba81"
RACINE_ALICE_BOB = "79b2795c2df0e7001d45dc0bf67239a876275129da941fa32353a82af18974a9"
RACINE_ALICE_BOB_CAROL = "4d802c72a7f00abbc0ec4fa80c12c2fa22cc1f271352f15485682c6120c1d69e"
RACINE_ALICE_CAROL_BOB_REVOQUE = "7e8dddaab5362fb1b60ffde28cb8b5dfa1ced9097d20bae72d065de930753af2"

QUORUM_OK = {"quorum": True, "majority": "3/3"}
QUORUM_KO = {"quorum": False, "majority": "0/3"}


def eng(utilisateur_id, valeur, statut="actif", algorithme="poseidon"):
    return {
        "utilisateur_id": utilisateur_id,
        "valeur": valeur,
        "algorithme": algorithme,
        "statut": statut,
    }


def racine_naive(engagements):
    """Réimplémentation indépendante des règles de services/merkle.py."""
    actifs = sorted(
        (e["utilisateur_id"], e["valeur"], e["algorithme"])
        for e in engagements
        if e["statut"] == "actif"
    )
    if not actifs:
        return hashlib.sha256(b"FACEIN:API:MERKLE:EMPTY").hexdigest()
    niveau = [
        hashlib.sha256(
            b"FACEIN:API:MERKLE:LEAF:"
            + json.dumps(
                {"utilisateur_id": u, "valeur": v, "algorithme": a},
                sort_keys=True,
                separators=(",", ":"),
                ensure_ascii=False,
            ).encode("utf-8")
        ).digest()
        for u, v, a in actifs
    ]
    while len(niveau) > 1:
        if len(niveau) % 2:
            niveau.append(niveau[-1])
        niveau = [
            hashlib.sha256(b"FACEIN:API:MERKLE:NODE:" + niveau[i] + niveau[i + 1]).digest()
            for i in range(0, len(niveau), 2)
        ]
    return niveau[0].hex()


def engagements_numerotes(n):
    return [eng(f"user{i:02d}", str(10**19 + i)) for i in range(n)]


def requete(methode="POST", chemin="/api/revoke", jeton=None):
    headers = [(b"authorization", f"Bearer {jeton}".encode())] if jeton else []
    return Request(
        {
            "type": "http",
            "method": methode,
            "path": chemin,
            "headers": headers,
            "client": ("127.0.0.1", 12345),
            "query_string": b"",
        }
    )


class _StoreMemoire(unittest.TestCase):
    """Force le backend mémoire, même si STORE_BACKEND=postgres (job PostgreSQL de la CI)."""

    def setUp(self):
        self._env = patch.dict(os.environ, {"STORE_BACKEND": "memory"})
        self._env.start()
        os.environ.pop("MERKLE_NOEUD_ID", None)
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
# Calcul de la racine
# =====================================================================
class TestCalculRacine(unittest.TestCase):
    def test_vecteurs_de_reference(self):
        cas = [
            ([], RACINE_VIDE_ATTENDUE),
            ([eng("alice", A)], RACINE_ALICE),
            ([eng("alice", A), eng("bob", B)], RACINE_ALICE_BOB),
            ([eng("carol", C), eng("alice", A), eng("bob", B)], RACINE_ALICE_BOB_CAROL),
            (
                [eng("alice", A), eng("bob", B, statut="revoque"), eng("carol", C)],
                RACINE_ALICE_CAROL_BOB_REVOQUE,
            ),
        ]
        for engagements, attendue in cas:
            with self.subTest(nb=len(engagements)):
                self.assertEqual(merkle.calculer_racine(engagements).racine, attendue)
                self.assertEqual(racine_naive(engagements), attendue)

    def test_arbre_vide(self):
        resultat = merkle.calculer_racine([])
        self.assertEqual(resultat, merkle.ResultatMerkle(racine=RACINE_VIDE_ATTENDUE, nb_feuilles=0))
        self.assertEqual(merkle.RACINE_VIDE, hashlib.sha256(b"FACEIN:API:MERKLE:EMPTY").hexdigest())

    def test_une_feuille_racine_egale_au_hash_de_la_feuille(self):
        e = eng("alice", A)
        self.assertEqual(merkle.calculer_racine([e]).racine, merkle.hash_feuille(e))

    def test_identique_a_l_implementation_naive(self):
        for n in (1, 2, 3, 5):
            with self.subTest(nb_feuilles=n):
                engagements = engagements_numerotes(n)
                resultat = merkle.calculer_racine(engagements)
                self.assertEqual(resultat.racine, racine_naive(engagements))
                self.assertEqual(resultat.nb_feuilles, n)

    def test_format_hexadecimal_64_caracteres(self):
        for n in range(0, 12):
            with self.subTest(nb_feuilles=n):
                racine = merkle.calculer_racine(engagements_numerotes(n)).racine
                self.assertEqual(len(racine), 64)
                self.assertTrue(merkle.est_racine_valide(racine))

    def test_ordre_d_entree_sans_influence(self):
        engagements = engagements_numerotes(4) + [eng("alice", A, statut="revoque")]
        attendue = merkle.calculer_racine(engagements).racine
        for permutation in itertools.permutations(engagements):
            self.assertEqual(merkle.calculer_racine(list(permutation)).racine, attendue)

    def test_engagements_revoques_ignores(self):
        actifs = [eng("alice", A), eng("carol", C)]
        avec_revoques = actifs + [eng("bob", B, statut="revoque"), eng("dave", "4", statut="revoque")]
        self.assertEqual(merkle.calculer_racine(avec_revoques), merkle.calculer_racine(actifs))
        self.assertEqual(merkle.calculer_racine(avec_revoques).nb_feuilles, 2)

    def test_feuille_en_double_refusee(self):
        with self.assertRaises(merkle.ErreurMerkle):
            merkle.calculer_racine([eng("alice", A), eng("bob", B), eng("alice", A)])
        # Même engagement décrit avec les deux nommages
        with self.assertRaises(merkle.ErreurMerkle):
            merkle.calculer_racine([eng("alice", A), {"user_id": "alice", "commitment": A}])
        # Un doublon révoqué n'est pas une feuille : accepté
        merkle.calculer_racine([eng("alice", A), eng("alice", A, statut="revoque")])

    def test_champs_manquants_refuses(self):
        for invalide in (
            {"valeur": A},
            {"utilisateur_id": "alice"},
            {"utilisateur_id": "", "valeur": A},
            {"utilisateur_id": "alice", "valeur": ""},
            {"user_id": None, "commitment": A},
        ):
            with self.subTest(engagement=invalide):
                with self.assertRaises(merkle.ErreurMerkle):
                    merkle.calculer_racine([invalide])
        self.assertTrue(issubclass(merkle.ErreurMerkle, ValueError))

    def test_noms_du_store_memoire_et_valeurs_par_defaut(self):
        self.assertEqual(
            merkle.normaliser_engagement({"user_id": "alice", "commitment": A}),
            eng("alice", A),
        )
        self.assertEqual(
            merkle.calculer_racine([{"user_id": "alice", "commitment": A}]).racine,
            RACINE_ALICE,
        )

    def test_separation_feuille_et_noeud_interne(self):
        self.assertNotEqual(merkle.PREFIXE_FEUILLE, merkle.PREFIXE_NOEUD)
        g = bytes.fromhex(merkle.hash_feuille(eng("alice", A)))
        d = bytes.fromhex(merkle.hash_feuille(eng("bob", B)))
        racine = merkle.calculer_racine([eng("alice", A), eng("bob", B)]).racine
        self.assertEqual(racine, hashlib.sha256(merkle.PREFIXE_NOEUD + g + d).hexdigest())
        # Préfixe de feuille ou concaténation des chaînes hexadécimales : autre racine
        self.assertNotEqual(racine, hashlib.sha256(merkle.PREFIXE_FEUILLE + g + d).hexdigest())
        self.assertNotEqual(
            racine,
            hashlib.sha256(merkle.PREFIXE_NOEUD + g.hex().encode() + d.hex().encode()).hexdigest(),
        )

    def test_duplication_du_dernier_hash_sur_niveau_impair(self):
        feuilles = [bytes.fromhex(merkle.hash_feuille(e)) for e in [eng("alice", A), eng("bob", B), eng("carol", C)]]
        noeud = lambda g, d: hashlib.sha256(merkle.PREFIXE_NOEUD + g + d).digest()  # noqa: E731
        attendue = noeud(noeud(feuilles[0], feuilles[1]), noeud(feuilles[2], feuilles[2])).hex()
        self.assertEqual(attendue, RACINE_ALICE_BOB_CAROL)

    def test_est_racine_valide(self):
        self.assertTrue(merkle.est_racine_valide(RACINE_ALICE))
        for invalide in (RACINE_ALICE.upper(), RACINE_ALICE[:63], RACINE_ALICE + "0",
                         RACINE_ALICE + "\n", "g" * 64, "", None, 42):
            with self.subTest(valeur=invalide):
                self.assertFalse(merkle.est_racine_valide(invalide))


class TestSensibiliteRacine(unittest.TestCase):
    BASE = [eng("alice", A), eng("bob", B)]

    def racine(self, engagements):
        return merkle.calculer_racine(engagements).racine

    def test_ajout_change_la_racine(self):
        self.assertNotEqual(self.racine(self.BASE), self.racine(self.BASE + [eng("carol", C)]))

    def test_revocation_restaure_la_racine_d_avant_l_ajout(self):
        avant = self.racine(self.BASE)
        apres_ajout = self.racine(self.BASE + [eng("carol", C)])
        apres_revocation = self.racine(self.BASE + [eng("carol", C, statut="revoque")])
        self.assertNotEqual(avant, apres_ajout)
        self.assertEqual(apres_revocation, avant)

    def test_valeur_modifiee(self):
        self.assertNotEqual(self.racine(self.BASE), self.racine([eng("alice", A), eng("bob", B[:-1] + "3")]))

    def test_algorithme_different(self):
        self.assertNotEqual(
            self.racine(self.BASE),
            self.racine([eng("alice", A), eng("bob", B, algorithme="sha256")]),
        )

    def test_valeurs_echangees(self):
        self.assertNotEqual(self.racine(self.BASE), self.racine([eng("alice", B), eng("bob", A)]))


# =====================================================================
# Persistance : MemoryStore
# =====================================================================
class TestPersistanceMemoire(_StoreMemoire):
    def test_lister_engagements_actifs(self):
        self.store.create_user_with_engagement("alice", A)
        self.store.create_user_with_engagement("bob", B)
        self.store.revoke_engagement("bob")
        self.assertEqual(self.store.lister_engagements_actifs(), [eng("alice", A)])

    def test_recalcul_enregistre_une_ligne(self):
        self.store.create_user_with_engagement("alice", A)
        self.store.create_user_with_engagement("bob", B)

        ligne = store.recalculer_racine_merkle()

        self.assertEqual(ligne["noeud_id"], store.MERKLE_NOEUD_ID_PAR_DEFAUT)
        self.assertEqual(ligne["racine_hash"], RACINE_ALICE_BOB)
        self.assertEqual(ligne["nb_feuilles"], 2)
        self.assertIsInstance(ligne["calculee_le"], datetime)
        self.assertEqual(store.get_derniere_racine("api-gateway"), ligne)
        self.assertEqual(self.store.noeuds["api-gateway"]["statut"], "actif")

    def test_noeud_local_configurable(self):
        with patch.dict(os.environ, {"MERKLE_NOEUD_ID": "api-secours"}):
            self.assertEqual(store.noeud_merkle_local(), "api-secours")
            self.assertEqual(store.recalculer_racine_merkle()["noeud_id"], "api-secours")
        with patch.dict(os.environ, {"MERKLE_NOEUD_ID": "   "}):
            self.assertEqual(store.noeud_merkle_local(), "api-gateway")

    def test_derniere_activite_mise_a_jour(self):
        self.store.enregistrer_racine_merkle("node-a", RACINE_ALICE, 1, adresse="node-a:50051")
        ancienne = datetime(2020, 1, 1, tzinfo=timezone.utc)
        self.store.noeuds["node-a"]["derniere_activite"] = ancienne
        self.store.noeuds["node-a"]["statut"] = "hors_ligne"

        self.store.enregistrer_racine_merkle("node-a", RACINE_ALICE_BOB, 2)

        noeud = self.store.noeuds["node-a"]
        self.assertGreater(noeud["derniere_activite"], ancienne)
        self.assertEqual(noeud["statut"], "actif")
        # Sans nouvelle adresse, l'adresse connue est conservée
        self.assertEqual(noeud["adresse"], "node-a:50051")

    def test_historique_des_racines(self):
        self.store.create_user_with_engagement("alice", A)
        r1 = store.recalculer_racine_merkle()
        self.store.create_user_with_engagement("bob", B)
        r2 = store.recalculer_racine_merkle()
        self.store.revoke_engagement("bob")
        r3 = store.recalculer_racine_merkle()

        self.assertEqual(
            [r["racine_hash"] for r in self.store.racines],
            [RACINE_ALICE, RACINE_ALICE_BOB, RACINE_ALICE],
        )
        self.assertEqual([r1["id"], r2["id"], r3["id"]], [1, 2, 3])
        self.assertEqual(store.get_derniere_racine("api-gateway")["id"], 3)
        self.assertIsNone(store.get_derniere_racine("node-inconnu"))

    def test_validation_des_entrees(self):
        for noeud_id, racine, nb in (
            ("", RACINE_ALICE, 1),
            ("   ", RACINE_ALICE, 1),
            ("n" * 51, RACINE_ALICE, 1),
            ("node-a", RACINE_ALICE.upper(), 1),
            ("node-a", RACINE_ALICE[:63], 1),
            ("node-a", RACINE_ALICE, -1),
            ("node-a", RACINE_ALICE, "1"),
        ):
            with self.subTest(noeud_id=noeud_id, racine=racine, nb=nb):
                with self.assertRaises(ValueError):
                    self.store.enregistrer_racine_merkle(noeud_id, racine, nb)
        self.assertEqual(self.store.noeuds, {})
        self.assertEqual(self.store.racines, [])
        # 50 caractères : longueur maximale de noeuds_verification.id
        self.store.enregistrer_racine_merkle("n" * 50, RACINE_ALICE, 1)

    def test_noeud_hors_ligne_exclu(self):
        self.store.enregistrer_racine_merkle("node-a", RACINE_ALICE, 1)
        self.store.enregistrer_racine_merkle("node-b", RACINE_ALICE, 1)

        self.assertTrue(self.store.marquer_noeud("node-b", "hors_ligne"))

        self.assertEqual(list(self.store.get_dernieres_racines()), ["node-a"])
        self.assertEqual(list(self.store.get_dernieres_racines(inclure_hors_ligne=True)), ["node-a", "node-b"])
        self.assertFalse(self.store.marquer_noeud("node-inconnu", "actif"))
        with self.assertRaises(ValueError):
            self.store.marquer_noeud("node-a", "en_panne")

    def test_clear_vide_noeuds_et_racines(self):
        self.store.create_user_with_engagement("alice", A)
        store.recalculer_racine_merkle()
        self.store.clear()
        self.assertEqual(self.store.noeuds, {})
        self.assertEqual(self.store.racines, [])
        self.assertEqual(store.recalculer_racine_merkle()["id"], 1)


# =====================================================================
# Persistance : PostgresStore avec curseur simulé
# =====================================================================
class TestPostgresStoreSimule(unittest.TestCase):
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

    def test_recalcul_ordre_des_requetes(self):
        date = datetime(2026, 1, 1, tzinfo=timezone.utc)
        self.cursor.fetchall.return_value = [("bob", B, "poseidon"), ("alice", A, "poseidon")]
        self.cursor.fetchone.return_value = (7, date)

        ligne = self.pg.recalculer_racine_merkle("node-a", adresse="node-a:50051")

        appels = self.cursor.execute.call_args_list
        self.assertEqual(len(appels), 4)
        self.assertIn("pg_advisory_xact_lock", appels[0].args[0])
        self.assertEqual(appels[0].args[1], (store.MERKLE_ADVISORY_LOCK_KEY,))
        self.assertIn("FROM engagements_cryptographiques", appels[1].args[0])
        self.assertIn("statut = 'actif'", appels[1].args[0])
        self.assertIn("INSERT INTO noeuds_verification", appels[2].args[0])
        self.assertIn("ON CONFLICT (id) DO UPDATE", appels[2].args[0])
        self.assertEqual(appels[2].args[1], ("node-a", "node-a:50051"))
        self.assertIn("INSERT INTO racines_merkle", appels[3].args[0])
        self.assertIn("RETURNING id, calculee_le", appels[3].args[0])
        self.assertEqual(appels[3].args[1], ("node-a", RACINE_ALICE_BOB, 2))
        # Une seule connexion, donc une seule transaction
        self.pool.getconn.assert_called_once()
        self.assertEqual(
            ligne,
            {"id": 7, "noeud_id": "node-a", "racine_hash": RACINE_ALICE_BOB, "nb_feuilles": 2, "calculee_le": date},
        )

    def test_recalcul_noeud_par_defaut(self):
        self.cursor.fetchall.return_value = []
        self.cursor.fetchone.return_value = (1, None)
        ligne = self.pg.recalculer_racine_merkle()
        self.assertEqual(ligne["noeud_id"], "api-gateway")
        self.assertEqual(ligne["racine_hash"], RACINE_VIDE_ATTENDUE)
        self.assertEqual(self.cursor.execute.call_args_list[2].args[1], ("api-gateway", ""))

    def test_entree_invalide_aucune_requete(self):
        for args in (("", RACINE_ALICE, 1), ("node-a", "abc", 1), ("node-a", RACINE_ALICE, -3)):
            with self.subTest(args=args):
                with self.assertRaises(ValueError):
                    self.pg.enregistrer_racine_merkle(*args)
        with self.assertRaises(ValueError):
            self.pg.recalculer_racine_merkle("n" * 51)
        with self.assertRaises(ValueError):
            self.pg.marquer_noeud("node-a", "supprime")
        self.pool.getconn.assert_not_called()
        self.cursor.execute.assert_not_called()

    def test_enregistrement_upsert_puis_insertion(self):
        self.cursor.fetchone.return_value = (3, None)
        self.pg.enregistrer_racine_merkle("node-b", RACINE_ALICE, 1)
        appels = self.cursor.execute.call_args_list
        self.assertEqual(len(appels), 2)
        self.assertIn("INSERT INTO noeuds_verification", appels[0].args[0])
        self.assertIn("COALESCE(NULLIF(EXCLUDED.adresse, ''), noeuds_verification.adresse)", appels[0].args[0])
        self.assertIn("INSERT INTO racines_merkle", appels[1].args[0])

    def test_derniere_racine_retire_le_remplissage(self):
        self.cursor.fetchone.return_value = (5, "node-a", RACINE_ALICE + "  ", 1, None)
        ligne = self.pg.get_derniere_racine("node-a")
        self.assertEqual(ligne["racine_hash"], RACINE_ALICE)
        sql = self.cursor.execute.call_args.args[0]
        self.assertIn("ORDER BY calculee_le DESC, id DESC", sql)

        self.cursor.fetchone.return_value = None
        self.assertIsNone(self.pg.get_derniere_racine("node-z"))

    def test_dernieres_racines_left_join(self):
        self.cursor.fetchall.return_value = [
            ("node-a", 4, RACINE_ALICE, 1, None),
            ("node-b", None, None, None, None),
        ]
        racines = self.pg.get_dernieres_racines()
        self.assertEqual(list(racines), ["node-a", "node-b"])
        self.assertEqual(racines["node-a"]["racine_hash"], RACINE_ALICE)
        self.assertIsNone(racines["node-b"])
        sql, params = self.cursor.execute.call_args.args
        self.assertIn("LEFT JOIN LATERAL", sql)
        self.assertEqual(params, (False,))

    def test_marquer_noeud(self):
        self.cursor.rowcount = 1
        self.assertTrue(self.pg.marquer_noeud("node-a", "hors_ligne"))
        self.cursor.rowcount = 0
        self.assertFalse(self.pg.marquer_noeud("node-z", "actif"))

    def test_clear_tronque_racines_et_noeuds(self):
        with patch.dict(os.environ, {"ALLOW_DESTRUCTIVE_STORE_RESET": "true"}):
            self.pg.clear()
        requete_sql = self.cursor.execute.call_args.args[0]
        self.assertEqual(requete_sql, store._SQL_REMISE_A_ZERO)
        self.assertIn("racines_merkle", requete_sql)
        self.assertIn("noeuds_verification", requete_sql)

    def test_clear_sans_autorisation_aucune_requete(self):
        with patch.dict(os.environ, {"ALLOW_DESTRUCTIVE_STORE_RESET": "false"}):
            self.pg.clear()
        self.cursor.execute.assert_not_called()

    def test_reset_store_meme_requete_que_clear(self):
        connexion = MagicMock()
        curseur = connexion.cursor.return_value.__enter__.return_value
        environnement = {"STORE_BACKEND": "postgres", "ALLOW_DESTRUCTIVE_STORE_RESET": "true"}
        with patch.dict(os.environ, environnement), \
                patch.object(store, "psycopg2", Mock(connect=Mock(return_value=connexion))):
            store.reset_store()
        curseur.execute.assert_called_once_with(store._SQL_REMISE_A_ZERO)


# =====================================================================
# Comparaison des racines entre nœuds
# =====================================================================
class TestComparaisonRacines(unittest.TestCase):
    R1, R2, R3 = RACINE_ALICE, RACINE_ALICE_BOB, RACINE_ALICE_BOB_CAROL

    def test_tous_identiques(self):
        res = merkle.comparer_racines({"node-c": self.R1, "node-a": self.R1, "node-b": self.R1})
        self.assertTrue(res.consensus)
        self.assertTrue(res.quorum_atteint)
        self.assertEqual(res.racine_majoritaire, self.R1)
        self.assertEqual(res.noeuds_concordants, ["node-a", "node-b", "node-c"])
        self.assertEqual(res.noeuds_divergents, [])
        self.assertEqual(res.nb_noeuds, 3)

    def test_un_noeud_divergent(self):
        res = merkle.comparer_racines({"node-a": self.R1, "node-b": self.R2, "node-c": self.R1})
        self.assertFalse(res.consensus)
        self.assertTrue(res.quorum_atteint)
        self.assertEqual(res.racine_majoritaire, self.R1)
        self.assertEqual(res.noeuds_divergents, ["node-b"])

    def test_tous_differents(self):
        res = merkle.comparer_racines({"node-a": self.R3, "node-b": self.R2, "node-c": self.R1})
        self.assertFalse(res.consensus)
        self.assertFalse(res.quorum_atteint)
        # Égalité départagée par ordre lexicographique
        self.assertEqual(res.racine_majoritaire, min(self.R1, self.R2, self.R3))
        self.assertEqual(len(res.noeuds_concordants), 1)

    def test_noeud_sans_racine_divergent(self):
        res = merkle.comparer_racines({"node-a": self.R1, "node-b": None})
        self.assertEqual(res.noeuds_divergents, ["node-b"])
        self.assertFalse(res.consensus)
        self.assertFalse(res.quorum_atteint)  # 1 concordant sur 2, seuil 2

        res = merkle.comparer_racines({"node-a": None, "node-b": None})
        self.assertIsNone(res.racine_majoritaire)
        self.assertEqual(res.noeuds_divergents, ["node-a", "node-b"])

    def test_reference_l_emporte_sur_la_majorite(self):
        res = merkle.comparer_racines(
            {"node-a": self.R1, "node-b": self.R1, "node-c": self.R2}, racine_reference=self.R2
        )
        self.assertEqual(res.racine_majoritaire, self.R2)
        self.assertEqual(res.noeuds_concordants, ["node-c"])
        self.assertEqual(res.noeuds_divergents, ["node-a", "node-b"])
        self.assertFalse(res.quorum_atteint)

    def test_aucun_noeud(self):
        res = merkle.comparer_racines({})
        self.assertFalse(res.consensus)
        self.assertFalse(res.quorum_atteint)
        self.assertIsNone(res.racine_majoritaire)
        self.assertEqual(res.nb_noeuds, 0)

    def test_seuil_de_quorum_explicite(self):
        racines = {"node-a": self.R1, "node-b": self.R2, "node-c": self.R3}
        self.assertTrue(merkle.comparer_racines(racines, seuil_quorum=1).quorum_atteint)
        self.assertFalse(merkle.comparer_racines(racines, seuil_quorum=2).quorum_atteint)


class TestComparaisonNoeudsStore(_StoreMemoire):
    def test_tous_les_noeuds_a_jour(self):
        self.store.create_user_with_engagement("alice", A)
        store.recalculer_racine_merkle()
        store.enregistrer_racine_merkle("node-a", RACINE_ALICE, 1)

        res = store.comparer_racines_noeuds()

        self.assertTrue(res["consensus"])
        self.assertTrue(res["quorum_atteint"])
        self.assertEqual(res["racine_reference"], RACINE_ALICE)
        self.assertEqual(res["nb_feuilles_reference"], 1)
        self.assertEqual(res["noeuds_concordants"], ["api-gateway", "node-a"])
        calculee_le = res["racines"]["node-a"]["calculee_le"]
        self.assertIsInstance(datetime.fromisoformat(calculee_le), datetime)

    def test_noeud_en_retard_apres_une_inscription(self):
        self.store.create_user_with_engagement("alice", A)
        store.recalculer_racine_merkle()
        store.enregistrer_racine_merkle("node-a", RACINE_ALICE, 1)

        self.store.create_user_with_engagement("bob", B)
        store.recalculer_racine_merkle()  # seule l'API recalcule

        res = store.comparer_racines_noeuds()
        self.assertFalse(res["consensus"])
        self.assertEqual(res["racine_reference"], RACINE_ALICE_BOB)
        self.assertEqual(res["noeuds_concordants"], ["api-gateway"])
        self.assertEqual(res["noeuds_divergents"], ["node-a"])
        self.assertEqual(res["racines"]["node-a"]["racine_hash"], RACINE_ALICE)

    def test_racine_falsifiee(self):
        self.store.create_user_with_engagement("alice", A)
        store.recalculer_racine_merkle()
        store.enregistrer_racine_merkle("node-a", RACINE_ALICE, 1)
        store.enregistrer_racine_merkle("node-b", "f" * 64, 1)

        res = store.comparer_racines_noeuds()
        self.assertFalse(res["consensus"])
        self.assertTrue(res["quorum_atteint"])
        self.assertEqual(res["noeuds_divergents"], ["node-b"])

    def test_noeud_hors_ligne_ignore(self):
        self.store.create_user_with_engagement("alice", A)
        store.recalculer_racine_merkle()
        store.enregistrer_racine_merkle("node-b", "f" * 64, 1)
        self.store.marquer_noeud("node-b", "hors_ligne")

        res = store.comparer_racines_noeuds()
        self.assertTrue(res["consensus"])
        self.assertNotIn("node-b", res["racines"])


# =====================================================================
# Routes
# =====================================================================
class TestRoutesMerkle(_StoreMemoire):
    def inscrire(self, user_id, commitment, propagation=QUORUM_OK):
        with patch("routes.register.propagate_commitment_to_nodes", return_value=propagation) as prop:
            return register(RegisterRequest(consentement=True, user_id=user_id, email=f"{user_id}@example.com", commitment=commitment)), prop

    def revoquer(self, user_id, authorization, raison="perte de l'appareil", propagation=QUORUM_OK):
        with patch("routes.revoke.propagate_revocation_to_nodes", return_value=propagation) as prop:
            reponse = revoke(
                RevokeRequest(user_id=user_id, raison=raison),
                request=requete(),
                authorization=authorization,
            )
            return reponse, prop

    # --- Inscription ---
    def test_inscription_recalcule_la_racine(self):
        self.inscrire("alice", A)
        self.inscrire("bob", B)
        self.assertEqual(store.get_derniere_racine("api-gateway")["racine_hash"], RACINE_ALICE_BOB)
        self.assertEqual(len(self.store.racines), 2)

    def test_inscription_recalcule_avant_la_propagation(self):
        ordre = []
        with patch(
            "routes.merkle.recalculer_racine_merkle",
            side_effect=lambda: ordre.append("merkle") or store.recalculer_racine_merkle(),
        ), patch(
            "routes.register.propagate_commitment_to_nodes",
            side_effect=lambda *a, **k: ordre.append("grpc") or QUORUM_OK,
        ):
            register(RegisterRequest(consentement=True, user_id="alice", email="alice@example.com", commitment=A))
        self.assertEqual(ordre, ["merkle", "grpc"])

    def test_inscription_en_conflit_ne_recalcule_pas(self):
        self.inscrire("alice", A)
        with patch("routes.merkle.recalculer_racine_merkle") as recalcul:
            with self.assertRaises(HTTPException) as ctx:
                self.inscrire("alice", B)
        self.assertEqual(ctx.exception.status_code, 409)
        recalcul.assert_not_called()

    def test_echec_du_recalcul_non_bloquant(self):
        with patch("routes.merkle.recalculer_racine_merkle", side_effect=RuntimeError("base indisponible")):
            with self.assertLogs("facein.routes.merkle", level="WARNING"):
                reponse, prop = self.inscrire("alice", A)
            self.assertIsNone(declencher_recalcul_merkle("test"))
        self.assertTrue(reponse.success)
        prop.assert_called_once()
        self.assertEqual(store.get_commitment("alice"), A)

    # --- Révocation ---
    def test_revocation_recalcule_la_racine(self):
        for user_id, valeur in (("alice", A), ("bob", B), ("carol", C)):
            self.inscrire(user_id, valeur)
        jeton = jwt_manager.generate_token("bob")

        reponse, prop = self.revoquer("bob", f"Bearer {jeton}")

        self.assertTrue(reponse.success)
        self.assertIsNone(store.get_commitment("bob"))
        self.assertEqual(
            store.get_derniere_racine("api-gateway")["racine_hash"], RACINE_ALICE_CAROL_BOB_REVOQUE
        )
        prop.assert_called_once_with("bob", raison="perte de l'appareil")

    def test_revocation_sans_jeton_ou_avec_le_jeton_d_un_autre(self):
        self.inscrire("alice", A)
        self.inscrire("bob", B)
        jeton_bob = jwt_manager.generate_token("bob")
        for authorization in (None, "", "Basic abc", "Bearer ", f"Bearer {jeton_bob}", "Bearer invalide"):
            with self.subTest(authorization=authorization):
                rate_limiter.reset_rate_limiter()  # 6 essais > quota de 5 : on teste le 401, pas le 429
                with self.assertRaises(HTTPException) as ctx:
                    self.revoquer("alice", authorization)
                self.assertEqual(ctx.exception.status_code, 401)
                self.assertEqual(ctx.exception.headers, {"WWW-Authenticate": "Bearer"})
        self.assertEqual(store.get_commitment("alice"), A)

    def test_jeton_revoque_apres_usage(self):
        self.inscrire("alice", A)
        jeton = jwt_manager.generate_token("alice")
        self.revoquer("alice", f"Bearer {jeton}")
        self.assertIsNone(jwt_manager.verify_token(jeton))

    def test_aucun_engagement_actif_404(self):
        self.inscrire("alice", A)
        self.revoquer("alice", f"Bearer {jwt_manager.generate_token('alice')}")
        nb_racines = len(self.store.racines)

        with self.assertRaises(HTTPException) as ctx:
            self.revoquer("alice", f"Bearer {jwt_manager.generate_token('alice')}")
        self.assertEqual(ctx.exception.status_code, 404)
        self.assertEqual(ctx.exception.detail, "Aucun engagement actif à révoquer.")
        self.assertEqual(len(self.store.racines), nb_racines)

    def test_store_indisponible_503(self):
        jeton = jwt_manager.generate_token("alice")
        defaillant = Mock(revoke_engagement=Mock(side_effect=RuntimeError("base indisponible")))
        with patch("routes.revoke.get_store", return_value=defaillant):
            with self.assertRaises(HTTPException) as ctx:
                self.revoquer("alice", f"Bearer {jeton}")
        self.assertEqual(ctx.exception.status_code, 503)

    def test_propagation_en_echec_non_bloquante(self):
        self.inscrire("alice", A)
        jeton = jwt_manager.generate_token("alice")
        with self.assertLogs("facein.routes.revoke", level="WARNING"):
            reponse, _ = self.revoquer("alice", f"Bearer {jeton}", propagation=QUORUM_KO)
        self.assertTrue(reponse.success)

        self.inscrire("bob", B)
        with patch("routes.revoke.propagate_revocation_to_nodes", side_effect=RuntimeError("gRPC down")):
            reponse = revoke(
                RevokeRequest(user_id="bob"),
                request=requete(),
                authorization=f"Bearer {jwt_manager.generate_token('bob')}",
            )
        self.assertTrue(reponse.success)
        self.assertIsNone(store.get_commitment("bob"))

    # --- Suppression de compte ---
    def supprimer(self, user_id, revocation=QUORUM_OK):
        jeton = jwt_manager.generate_token(user_id)
        with patch("routes.account.propagate_revocation_to_nodes", return_value=revocation):
            return supprimer_compte(requete("DELETE", "/api/compte", jeton=jeton))

    def test_suppression_de_compte_recalcule_la_racine(self):
        for user_id, valeur in (("alice", A), ("bob", B), ("carol", C)):
            self.inscrire(user_id, valeur)

        reponse = self.supprimer("bob")

        self.assertTrue(reponse.success)
        self.assertFalse(store.user_exists("bob"))
        self.assertEqual(
            store.get_derniere_racine("api-gateway")["racine_hash"], RACINE_ALICE_CAROL_BOB_REVOQUE
        )

    def test_suppression_refusee_ne_recalcule_pas(self):
        self.inscrire("alice", A)
        with patch("routes.merkle.recalculer_racine_merkle") as recalcul:
            with self.assertRaises(HTTPException) as ctx:
                self.supprimer("alice", revocation=QUORUM_KO)
        self.assertEqual(ctx.exception.status_code, 503)
        recalcul.assert_not_called()

    def test_suppression_echec_du_recalcul_non_bloquant(self):
        self.inscrire("alice", A)
        with patch("routes.merkle.recalculer_racine_merkle", side_effect=RuntimeError("base indisponible")):
            reponse = self.supprimer("alice")
        self.assertTrue(reponse.success)
        self.assertFalse(store.user_exists("alice"))

    # --- Révocation depuis le backoffice ---
    def revoquer_admin(self, user_id, propagation=QUORUM_OK, **options):
        options.setdefault("return_value", propagation)
        with patch("routes.admin.propagate_revocation_to_nodes", **options):
            return admin.revoke_engagement(user_id)

    def racines_enregistrees(self):
        return [r["racine_hash"] for r in self.store.racines]

    def test_revocation_admin_recalcule_la_racine(self):
        for user_id, valeur in (("alice", A), ("bob", B), ("carol", C)):
            self.inscrire(user_id, valeur)

        resultat = self.revoquer_admin("bob")

        self.assertTrue(resultat["success"])
        self.assertEqual(
            store.get_derniere_racine("api-gateway")["racine_hash"], RACINE_ALICE_CAROL_BOB_REVOQUE
        )

    def test_revocation_admin_sans_quorum_racine_restauree(self):
        for user_id, valeur in (("alice", A), ("bob", B), ("carol", C)):
            self.inscrire(user_id, valeur)

        with self.assertRaises(HTTPException) as ctx:
            self.revoquer_admin("bob", propagation=QUORUM_KO)

        self.assertEqual(ctx.exception.status_code, 503)
        self.assertIsNotNone(store.get_commitment("bob"))
        # Racine sans bob pendant la propagation, puis de nouveau avec bob une fois restauré.
        self.assertEqual(
            self.racines_enregistrees()[-2:], [RACINE_ALICE_CAROL_BOB_REVOQUE, RACINE_ALICE_BOB_CAROL]
        )

    def test_revocation_admin_propagation_en_erreur_racine_restauree(self):
        self.inscrire("alice", A)

        with self.assertRaises(HTTPException) as ctx:
            self.revoquer_admin("alice", side_effect=RuntimeError("gRPC down"))

        self.assertEqual(ctx.exception.status_code, 503)
        self.assertEqual(self.racines_enregistrees()[-2:], [RACINE_VIDE_ATTENDUE, RACINE_ALICE])

    def test_revocation_admin_restauration_impossible(self):
        self.inscrire("alice", A)

        with patch.object(self.store, "restore_engagement", side_effect=RuntimeError("base indisponible")):
            with self.assertRaises(HTTPException):
                self.revoquer_admin("alice", propagation=QUORUM_KO)

        # L'engagement reste révoqué : la dernière racine (sans alice) est la bonne.
        self.assertIsNone(store.get_commitment("alice"))
        self.assertEqual(self.racines_enregistrees(), [RACINE_ALICE, RACINE_VIDE_ATTENDUE])

    def test_revocation_admin_echec_du_recalcul_non_bloquant(self):
        self.inscrire("alice", A)
        with patch("routes.merkle.recalculer_racine_merkle", side_effect=RuntimeError("base indisponible")):
            resultat = self.revoquer_admin("alice")
        self.assertTrue(resultat["success"])
        self.assertIsNone(store.get_commitment("alice"))

    # --- Consensus ---
    def test_consensus_ok(self):
        self.inscrire("alice", A)
        reponse = merkle_consensus(request=requete("GET", "/api/merkle/consensus"))
        self.assertTrue(reponse.consensus)
        self.assertEqual(reponse.racine_reference, RACINE_ALICE)
        self.assertEqual(reponse.racines["api-gateway"].racine_hash, RACINE_ALICE)

    def test_consensus_en_divergence(self):
        self.inscrire("alice", A)
        store.enregistrer_racine_merkle("node-b", RACINE_ALICE_BOB, 2)
        with self.assertLogs("facein.routes.merkle", level="WARNING"):
            reponse = merkle_consensus(request=requete("GET", "/api/merkle/consensus"))
        self.assertFalse(reponse.consensus)
        self.assertEqual(reponse.noeuds_divergents, ["node-b"])

    def test_consensus_store_indisponible_503(self):
        with patch("routes.merkle.comparer_racines_noeuds", side_effect=RuntimeError("base indisponible")):
            with self.assertRaises(HTTPException) as ctx:
                merkle_consensus(request=requete("GET", "/api/merkle/consensus"))
        self.assertEqual(ctx.exception.status_code, 503)

    def test_routes_enregistrees_dans_l_application(self):
        # Schéma OpenAPI : indépendant de la représentation interne des routeurs
        # inclus (FastAPI >= 0.13x ne les aplatit plus dans app.routes).
        routes = {
            (chemin, methode.upper())
            for chemin, operations in api_main.app.openapi()["paths"].items()
            for methode in operations
        }
        self.assertIn(("/api/revoke", "POST"), routes)
        self.assertIn(("/api/merkle/consensus", "GET"), routes)


# =====================================================================
# Intégration PostgreSQL
# =====================================================================
@unittest.skipUnless(
    os.getenv("TEST_POSTGRES_URL"),
    "TEST_POSTGRES_URL non définie (tests d'intégration PostgreSQL ignorés en local)",
)
class TestMerklePostgresIntegration(unittest.TestCase):
    NOEUD = "pg-merkle-api"

    def setUp(self):
        self.pg = store.PostgresStore(database_url=os.environ["TEST_POSTGRES_URL"])
        self._nettoyer()

    def tearDown(self):
        self._nettoyer()
        self.pg.close()

    def _nettoyer(self):
        # clear() vide aussi noeuds_verification : aucun nœud de test ne survit.
        with patch.dict(os.environ, {"ALLOW_DESTRUCTIVE_STORE_RESET": "true"}):
            self.pg.clear()

    def test_meme_racine_qu_en_memoire(self):
        memoire = store.MemoryStore()
        for user_id, valeur in (("carol", C), ("alice", A), ("bob", B)):
            self.assertTrue(self.pg.create_user_with_engagement(user_id, valeur))
            memoire.create_user_with_engagement(user_id, valeur)

        ligne_pg = self.pg.recalculer_racine_merkle(self.NOEUD)

        self.assertEqual(ligne_pg["racine_hash"], RACINE_ALICE_BOB_CAROL)
        self.assertEqual(ligne_pg["racine_hash"], memoire.recalculer_racine_merkle(self.NOEUD)["racine_hash"])
        self.assertEqual(ligne_pg["nb_feuilles"], 3)
        self.assertIsNotNone(ligne_pg["calculee_le"])

    def test_historique_apres_revocation(self):
        for user_id, valeur in (("alice", A), ("bob", B), ("carol", C)):
            self.pg.create_user_with_engagement(user_id, valeur)
        premiere = self.pg.recalculer_racine_merkle(self.NOEUD)
        self.assertTrue(self.pg.revoke_engagement("bob"))
        seconde = self.pg.recalculer_racine_merkle(self.NOEUD)

        self.assertEqual(premiere["racine_hash"], RACINE_ALICE_BOB_CAROL)
        self.assertEqual(seconde["racine_hash"], RACINE_ALICE_CAROL_BOB_REVOQUE)
        self.assertGreater(seconde["calculee_le"], premiere["calculee_le"])
        self.assertEqual(self.pg.get_derniere_racine(self.NOEUD), seconde)
        with self.pg.get_cursor() as cur:
            cur.execute("SELECT count(*) FROM racines_merkle WHERE noeud_id = %s;", (self.NOEUD,))
            self.assertEqual(cur.fetchone()[0], 2)

    def test_left_join_noeud_sans_racine(self):
        with self.pg.get_cursor() as cur:
            cur.execute(
                "INSERT INTO noeuds_verification (id, adresse, statut) VALUES (%s, %s, 'actif');",
                ("pg-merkle-vide", "node-x:50051"),
            )
        self.pg.recalculer_racine_merkle(self.NOEUD)

        racines = self.pg.get_dernieres_racines()
        self.assertEqual(racines[self.NOEUD]["racine_hash"], RACINE_VIDE_ATTENDUE)
        self.assertIn("pg-merkle-vide", racines)
        self.assertIsNone(racines["pg-merkle-vide"])

        self.assertTrue(self.pg.marquer_noeud("pg-merkle-vide", "hors_ligne"))
        self.assertNotIn("pg-merkle-vide", self.pg.get_dernieres_racines())
        self.assertIn("pg-merkle-vide", self.pg.get_dernieres_racines(inclure_hors_ligne=True))
        # L'adresse connue est conservée quand l'enregistrement n'en fournit pas
        self.pg.enregistrer_racine_merkle("pg-merkle-vide", RACINE_ALICE, 1)
        with self.pg.get_cursor() as cur:
            cur.execute("SELECT adresse, statut FROM noeuds_verification WHERE id = 'pg-merkle-vide';")
            self.assertEqual(cur.fetchone(), ("node-x:50051", "actif"))

    def test_clear_vide_noeuds_et_racines(self):
        self.pg.recalculer_racine_merkle(self.NOEUD)
        with self.pg.get_cursor() as cur:
            cur.execute(
                "INSERT INTO noeuds_verification (id, adresse, statut) VALUES (%s, %s, 'actif');",
                ("pg-merkle-sans-racine", "node-x:50051"),
            )
        self.assertEqual(len(self.pg.get_dernieres_racines()), 2)

        with patch.dict(os.environ, {"ALLOW_DESTRUCTIVE_STORE_RESET": "true"}):
            self.pg.clear()

        # Comme MemoryStore.clear() : aucun nœud resté actif sans racine.
        self.assertEqual(self.pg.get_dernieres_racines(inclure_hors_ligne=True), {})
        with self.pg.get_cursor() as cur:
            cur.execute("SELECT (SELECT count(*) FROM noeuds_verification), (SELECT count(*) FROM racines_merkle);")
            self.assertEqual(cur.fetchone(), (0, 0))

    def test_inscriptions_et_recalculs_concurrents(self):
        nb = 20

        def inscrire_puis_recalculer(i):
            self.assertTrue(self.pg.create_user_with_engagement(f"pg_merkle_{i:02d}", str(10**19 + i)))
            return self.pg.recalculer_racine_merkle(self.NOEUD)

        with ThreadPoolExecutor(max_workers=8) as executeur:
            lignes = list(executeur.map(inscrire_puis_recalculer, range(nb)))

        attendue = merkle.calculer_racine(self.pg.lister_engagements_actifs())
        derniere = self.pg.get_derniere_racine(self.NOEUD)
        self.assertEqual(attendue.nb_feuilles, nb)
        self.assertEqual(derniere["racine_hash"], attendue.racine)
        self.assertEqual(derniere["nb_feuilles"], nb)
        # Les recalculs sont sérialisés : l'ordre des dates suit l'ordre des identifiants
        lignes.sort(key=lambda r: r["id"])
        dates = [r["calculee_le"] for r in lignes]
        self.assertEqual(dates, sorted(dates))
        self.assertEqual([r["nb_feuilles"] for r in lignes], sorted(r["nb_feuilles"] for r in lignes))


# =====================================================================
# Contraintes de racines_merkle (01_schema.sql, migration 011)
# =====================================================================
DATABASE_DIR = os.path.join(os.path.dirname(API_DIR), "database")
SCHEMA_SQL = os.path.join(DATABASE_DIR, "01_schema.sql")
MIGRATION_011 = os.path.join(DATABASE_DIR, "migrations", "011_racines_merkle_contraintes.sql")
CONTRAINTES_RACINES = ("racines_merkle_nb_feuilles_check", "racines_merkle_racine_hash_check")


def lire_sql(chemin):
    with open(chemin, encoding="utf-8") as fichier:
        return fichier.read()


def corps_migration_011():
    """Migration 011 sans BEGIN/COMMIT, pour l'exécuter dans une transaction annulée par le test."""
    lignes = lire_sql(MIGRATION_011).splitlines()
    corps = [ligne for ligne in lignes if ligne.strip() not in ("BEGIN;", "COMMIT;")]
    assert len(lignes) - len(corps) == 2, "la migration 011 doit contenir un BEGIN; et un COMMIT;"
    return "\n".join(corps)


class TestContraintesRacinesFichiers(unittest.TestCase):
    """La règle SQL est la même que celle de services/merkle.py."""

    def test_meme_format_que_est_racine_valide(self):
        motif = merkle._RACINE_REGEX.pattern
        self.assertEqual(motif, "^[0-9a-f]{64}$")
        self.assertIn(f"CHECK (racine_hash ~ '{motif}')", lire_sql(SCHEMA_SQL))
        self.assertIn(f"CHECK (racine_hash ~ '{motif}')", lire_sql(MIGRATION_011))

    def test_nb_feuilles_positif_ou_nul(self):
        self.assertIn("CHECK (nb_feuilles >= 0)", lire_sql(SCHEMA_SQL))
        self.assertIn("CHECK (nb_feuilles >= 0)", lire_sql(MIGRATION_011))

    def test_migration_executee_sous_le_proprietaire(self):
        # Seul le propriétaire de la table peut ajouter une contrainte : pas de superutilisateur.
        sql = lire_sql(MIGRATION_011)
        self.assertNotIn("facein-migration: superutilisateur", sql)
        self.assertIn("'011_racines_merkle_contraintes'", sql)
        self.assertIn("'011_racines_merkle_contraintes'", lire_sql(SCHEMA_SQL))
        for nom in CONTRAINTES_RACINES:
            self.assertIn(nom, sql)


@unittest.skipUnless(
    os.getenv("TEST_POSTGRES_URL"),
    "TEST_POSTGRES_URL non définie (tests d'intégration PostgreSQL ignorés en local)",
)
class TestContraintesRacinesPostgres(unittest.TestCase):
    """
    Chaque test travaille dans une transaction annulée à la fin : les contraintes
    retirées pour simuler un volume antérieur à 011 sont restaurées par le ROLLBACK.
    """

    NOEUD = "pg-merkle-contraintes"

    def setUp(self):
        import psycopg2
        import psycopg2.errors

        self.erreurs = psycopg2.errors
        self.conn = psycopg2.connect(os.environ["TEST_POSTGRES_URL"])
        self.cur = self.conn.cursor()
        self.cur.execute(
            "INSERT INTO noeuds_verification (id, adresse, statut) VALUES (%s, 'api', 'actif');",
            (self.NOEUD,),
        )

    def tearDown(self):
        self.conn.rollback()
        self.conn.close()

    def _inserer(self, racine_hash, nb_feuilles=1):
        self.cur.execute("SAVEPOINT insertion;")
        try:
            self.cur.execute(
                "INSERT INTO racines_merkle (noeud_id, racine_hash, nb_feuilles) VALUES (%s, %s, %s);",
                (self.NOEUD, racine_hash, nb_feuilles),
            )
        finally:
            # Annule l'insertion (réussie ou non) pour garder la transaction utilisable.
            self.cur.execute("ROLLBACK TO SAVEPOINT insertion;")

    def _contraintes(self):
        self.cur.execute(
            "SELECT conname FROM pg_constraint "
            "WHERE conrelid = 'racines_merkle'::regclass AND contype = 'c' ORDER BY conname;"
        )
        return tuple(ligne[0] for ligne in self.cur.fetchall())

    def _retirer_contraintes(self):
        for nom in CONTRAINTES_RACINES:
            self.cur.execute(f"ALTER TABLE racines_merkle DROP CONSTRAINT {nom};")

    def test_noms_identiques_au_schema(self):
        self.assertEqual(self._contraintes(), CONTRAINTES_RACINES)

    def test_racines_valides_acceptees(self):
        for racine in (RACINE_VIDE_ATTENDUE, RACINE_ALICE, "0" * 64):
            with self.subTest(racine=racine):
                self._inserer(racine, 0)

    def test_racines_invalides_refusees(self):
        invalides = {
            "majuscules": RACINE_ALICE.upper(),
            "trop courte": RACINE_ALICE[:63],
            "non hexadécimale": "g" * 64,
            "préfixe 0x": "0x" + RACINE_ALICE[:62],
            "vide": "",
            "espaces": " " * 64,
        }
        for cas, racine in invalides.items():
            with self.subTest(cas=cas), self.assertRaises(self.erreurs.CheckViolation):
                self._inserer(racine)

    def test_nb_feuilles_negatif_refuse(self):
        with self.assertRaises(self.erreurs.CheckViolation):
            self._inserer(RACINE_ALICE, -1)

    def test_migration_rejouable(self):
        self.cur.execute(corps_migration_011())
        self.assertEqual(self._contraintes(), CONTRAINTES_RACINES)

    def test_migration_sur_volume_anterieur(self):
        self._retirer_contraintes()
        self.cur.execute(
            "INSERT INTO racines_merkle (noeud_id, racine_hash, nb_feuilles) VALUES (%s, %s, 2);",
            (self.NOEUD, RACINE_ALICE_BOB),
        )
        self.assertEqual(self._contraintes(), ())

        self.cur.execute(corps_migration_011())

        self.assertEqual(self._contraintes(), CONTRAINTES_RACINES)
        with self.assertRaises(self.erreurs.CheckViolation):
            self._inserer(RACINE_ALICE.upper())

    def test_migration_arretee_si_ligne_invalide(self):
        self._retirer_contraintes()
        self.cur.execute(
            "INSERT INTO racines_merkle (noeud_id, racine_hash, nb_feuilles) VALUES (%s, %s, -1);",
            (self.NOEUD, RACINE_ALICE.upper()),
        )

        with self.assertRaises(self.erreurs.RaiseException) as contexte:
            self.cur.execute(corps_migration_011())

        self.assertIn("1 ligne(s) invalide(s)", str(contexte.exception))
        self.assertIn("aucune donnée modifiée", str(contexte.exception))


if __name__ == "__main__":
    unittest.main()
