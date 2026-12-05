"""
Tests unitaires pour le magasin d'engagements cryptographiques (EngagementsStore).

Couvre :
- Persistance atomique sur disque
- Format enrichi (statut, updated_at, version)
- Révocation et idempotence
- sync_batch idempotent
- Rétrocompatibilité ancien format chaîne
- Thread-safety
"""

import json
import os
import sys
import tempfile
import threading
import time
import unittest
import unittest.mock

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from store.engagements import EngagementsStore


class TestEngagementsStore(unittest.TestCase):
    """Vérifie le bon fonctionnement du magasin d'engagements."""

    def setUp(self):
        # Chaque test utilise un fichier temporaire isolé (pas /app/data inaccessible)
        self._tmp = tempfile.NamedTemporaryFile(
            suffix=".json", delete=False, mode="w", encoding="utf-8"
        )
        self._tmp.close()
        os.unlink(self._tmp.name)  # On supprime le fichier vide : le store le créera
        self.store = EngagementsStore(persistence_file=self._tmp.name)

    def tearDown(self):
        if os.path.exists(self._tmp.name):
            os.unlink(self._tmp.name)

    # ------------------------------------------------------------------
    # 1. Initialisation vide
    # ------------------------------------------------------------------
    def test_initialisation_vide(self):
        self.assertEqual(self.store.count(), 0)
        self.assertEqual(self.store.all(), {})
        self.assertFalse(self.store.exists("alice"))
        self.assertIsNone(self.store.get("alice"))

    # ------------------------------------------------------------------
    # 2. Sauvegarde et récupération d'un engagement actif
    # ------------------------------------------------------------------
    def test_sauvegarde_et_recuperation(self):
        engagement = "0x123456789abcdef"
        self.store.save("alice", engagement)

        self.assertEqual(self.store.count(), 1)
        self.assertTrue(self.store.exists("alice"))
        self.assertEqual(self.store.get("alice"), engagement)
        self.assertFalse(self.store.exists("bob"))
        self.assertIsNone(self.store.get("bob"))

    # ------------------------------------------------------------------
    # 3. Mise à jour — idempotence temporelle
    # ------------------------------------------------------------------
    def test_mise_a_jour_plus_recente_ecrase(self):
        t0 = time.time() - 10
        t1 = time.time()
        self.store.save("alice", "engagement_v1", timestamp=t0)
        self.store.save("alice", "engagement_v2", timestamp=t1)
        self.assertEqual(self.store.get("alice"), "engagement_v2")
        self.assertEqual(self.store.count(), 1)

    def test_mise_a_jour_plus_ancienne_ignoree(self):
        t0 = time.time()
        t_vieux = t0 - 100
        self.store.save("alice", "engagement_recent", timestamp=t0)
        self.store.save("alice", "engagement_vieux", timestamp=t_vieux)
        # La version récente doit être conservée
        self.assertEqual(self.store.get("alice"), "engagement_recent")

    # ------------------------------------------------------------------
    # 4. Révocation
    # ------------------------------------------------------------------
    def test_revocation(self):
        self.store.save("alice", "0xabc")
        result = self.store.revoke("alice", raison="fraude détectée")
        self.assertTrue(result)
        # Après révocation : get() et exists() retournent None / False
        self.assertIsNone(self.store.get("alice"))
        self.assertFalse(self.store.exists("alice"))
        # count() n'inclut pas les révoqués
        self.assertEqual(self.store.count(), 0)

    def test_revocation_utilisateur_inexistant(self):
        # Ne doit pas lever d'exception
        result = self.store.revoke("inconnu", raison="test")
        self.assertFalse(result)

    def test_revocation_idempotente(self):
        self.store.save("bob", "0xdef")
        self.assertTrue(self.store.revoke("bob"))
        # Deuxième appel : idempotent, retourne True
        self.assertTrue(self.store.revoke("bob"))

    # ------------------------------------------------------------------
    # 5. all() ne retourne que les actifs
    # ------------------------------------------------------------------
    def test_all_ne_retourne_que_actifs(self):
        self.store.save("alice", "hash_alice")
        self.store.save("bob", "hash_bob")
        self.store.revoke("bob")

        tous = self.store.all()
        self.assertIn("alice", tous)
        self.assertNotIn("bob", tous)
        self.assertEqual(len(tous), 1)

    # ------------------------------------------------------------------
    # 6. count() ne compte que les actifs
    # ------------------------------------------------------------------
    def test_count_actifs_seulement(self):
        self.store.save("alice", "hash_alice")
        self.store.save("bob", "hash_bob")
        self.store.save("charlie", "hash_charlie")
        self.store.revoke("alice")
        self.assertEqual(self.store.count(), 2)

    # ------------------------------------------------------------------
    # 7. all_entries() retourne actifs ET révoqués
    # ------------------------------------------------------------------
    def test_all_entries_inclut_revoques(self):
        self.store.save("alice", "hash_alice")
        self.store.save("bob", "hash_bob")
        self.store.revoke("alice")

        entries = self.store.all_entries()
        self.assertIn("alice", entries)
        self.assertIn("bob", entries)
        self.assertEqual(entries["alice"]["statut"], "revoque")
        self.assertEqual(entries["bob"]["statut"], "actif")

    # ------------------------------------------------------------------
    # 8. sync_batch — idempotent (doublon ignoré)
    # ------------------------------------------------------------------
    def test_sync_batch_idempotent(self):
        ts = time.time()
        entry = {"utilisateur_id": "alice", "commitment": "0xabc", "updated_at": ts, "version": 1, "statut": "actif"}
        nb = self.store.sync_batch([entry, entry])
        # Le deuxième est ignoré (même timestamp)
        self.assertEqual(nb, 1)
        self.assertEqual(self.store.count(), 1)

    # ------------------------------------------------------------------
    # 9. sync_batch — mise à jour si plus récent
    # ------------------------------------------------------------------
    def test_sync_batch_met_a_jour_si_plus_recent(self):
        t0 = time.time() - 5
        t1 = time.time()
        self.store.sync_batch([{"utilisateur_id": "alice", "commitment": "v1", "updated_at": t0, "version": 1, "statut": "actif"}])
        nb = self.store.sync_batch([{"utilisateur_id": "alice", "commitment": "v2", "updated_at": t1, "version": 2, "statut": "actif"}])
        self.assertEqual(nb, 1)
        self.assertEqual(self.store.get("alice"), "v2")

    # ------------------------------------------------------------------
    # 10. Persistance atomique — rechargement depuis fichier
    # ------------------------------------------------------------------
    def test_persistance_atomique(self):
        self.store.save("alice", "0xabc")
        self.store.save("bob", "0xdef")
        self.store.revoke("bob")

        # Vérifier que le fichier a bien été créé
        self.assertTrue(os.path.exists(self._tmp.name))

        # Recharger depuis le fichier dans un nouveau store
        store2 = EngagementsStore(persistence_file=self._tmp.name)
        self.assertEqual(store2.get("alice"), "0xabc")
        self.assertIsNone(store2.get("bob"))  # révoqué → non retourné
        self.assertEqual(store2.count(), 1)

    # ------------------------------------------------------------------
    # 11. Rétrocompatibilité — ancien format chaîne JSON
    # ------------------------------------------------------------------
    def test_retro_compatibilite_format_chaine(self):
        # Simuler un fichier JSON au format v1 (clé → chaîne)
        old_data = {"alice": "0xancien_commitment", "bob": "0xbob_commitment"}
        with open(self._tmp.name, "w", encoding="utf-8") as f:
            json.dump(old_data, f)

        store = EngagementsStore(persistence_file=self._tmp.name)
        self.assertEqual(store.get("alice"), "0xancien_commitment")
        self.assertEqual(store.get("bob"), "0xbob_commitment")
        self.assertEqual(store.count(), 2)
        self.assertTrue(store.exists("alice"))

    # ------------------------------------------------------------------
    # 12. Thread-safety (concurrence)
    # ------------------------------------------------------------------
    def test_concurrence_thread_safe(self):
        def travailleur(debut, fin):
            for i in range(debut, fin):
                self.store.save(f"user_{i}", f"hash_{i}")
                _ = self.store.get(f"user_{i}")
                _ = self.store.exists(f"user_{i}")

        threads = []
        for t in range(5):
            th = threading.Thread(target=travailleur, args=(t * 20, (t + 1) * 20))
            threads.append(th)
            th.start()

        for th in threads:
            th.join()

        self.assertEqual(self.store.count(), 100)


if __name__ == "__main__":
    unittest.main()


# ----------------------------------------------------------------------
# Effacement RGPD : valeur supprimée à la révocation, trace limitée dans le temps
# ----------------------------------------------------------------------
from store.engagements import empreinte_engagement  # noqa: E402


class TestEffacementEngagements(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.tmpdir.name, "engagements.json")
        self.store = EngagementsStore(persistence_file=self.path)

    def tearDown(self):
        self.tmpdir.cleanup()

    def test_revocation_efface_la_valeur_sur_disque(self):
        self.store.save("alice", "123456789")
        self.store.revoke("alice", raison="demande utilisateur")
        entree = self.store.all_entries()["alice"]
        self.assertEqual(entree["commitment"], "")
        self.assertEqual(entree["empreinte"], empreinte_engagement("123456789"))
        with open(self.path, encoding="utf-8") as f:
            self.assertNotIn("123456789", f.read())

    def test_copie_active_perimee_bloquee_par_l_empreinte(self):
        maintenant = time.time()
        self.store.save("alice", "123456789", timestamp=maintenant - 10, version=1)
        self.store.revoke("alice", timestamp=maintenant)
        nb = self.store.sync_batch([{
            "utilisateur_id": "alice", "commitment": "123456789", "statut": "actif",
            "updated_at": maintenant + 60, "version": 5,
        }])
        self.assertEqual(nb, 0)
        self.assertIsNone(self.store.get("alice"))

    def test_nouvelle_inscription_apres_effacement_acceptee_par_synchronisation(self):
        maintenant = time.time()
        self.store.save("alice", "111", timestamp=maintenant - 10, version=1)
        self.store.revoke("alice", timestamp=maintenant - 5)
        nb = self.store.sync_batch([{
            "utilisateur_id": "alice", "commitment": "222", "statut": "actif",
            "updated_at": maintenant, "version": 3,
        }])
        self.assertEqual(nb, 1)
        self.assertEqual(self.store.get("alice"), "222")

    def test_trace_supprimee_apres_la_retention(self):
        maintenant = time.time()
        self.store.save("alice", "111", timestamp=maintenant - 100 * 86400)
        self.store.revoke("alice", timestamp=maintenant - 95 * 86400)
        self.store.save("bob", "222")
        self.assertEqual(self.store.purger_revocations(), 0)  # déjà purgée par revoke()
        self.assertNotIn("alice", self.store.all_entries())
        self.assertEqual(self.store.get("bob"), "222")

    def test_retention_configurable(self):
        maintenant = time.time()
        self.store.save("alice", "111", timestamp=maintenant - 10)
        self.store.revoke("alice", timestamp=maintenant - 5)
        with unittest.mock.patch.dict(os.environ, {"ENGAGEMENTS_RETENTION_REVOCATION_JOURS": "0"}):
            self.assertEqual(self.store.purger_revocations(), 1)
        self.assertNotIn("alice", self.store.all_entries())

    def test_trace_expiree_d_un_pair_non_reintroduite(self):
        nb = self.store.sync_batch([{
            "utilisateur_id": "alice", "commitment": "", "statut": "revoque",
            "updated_at": time.time() - 200 * 86400, "version": 2,
        }])
        self.assertEqual(nb, 0)
        self.assertNotIn("alice", self.store.all_entries())

    def test_revocation_recue_en_clair_d_un_pair_stockee_sans_valeur(self):
        self.store.sync_batch([{
            "utilisateur_id": "alice", "commitment": "999", "statut": "revoque",
            "updated_at": time.time(), "version": 2,
        }])
        entree = self.store.all_entries()["alice"]
        self.assertEqual(entree["commitment"], "")
        self.assertEqual(entree["empreinte"], empreinte_engagement("999"))

    def test_ancien_fichier_nettoye_au_demarrage(self):
        maintenant = time.time()
        with open(self.path, "w", encoding="utf-8") as f:
            json.dump({
                "alice": {"commitment": "123", "statut": "revoque", "updated_at": maintenant, "version": 2},
                "vieux": {"commitment": "456", "statut": "revoque", "updated_at": maintenant - 400 * 86400, "version": 2},
                "bob": {"commitment": "789", "statut": "actif", "updated_at": maintenant, "version": 1},
            }, f)
        store = EngagementsStore(persistence_file=self.path)
        self.assertEqual(store.all_entries()["alice"]["commitment"], "")
        self.assertNotIn("vieux", store.all_entries())
        self.assertEqual(store.get("bob"), "789")
        with open(self.path, encoding="utf-8") as f:
            contenu = f.read()
        self.assertNotIn('"123"', contenu)
        self.assertNotIn('"456"', contenu)
