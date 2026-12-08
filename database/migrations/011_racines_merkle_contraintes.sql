-- Migration 011 : contraintes de format sur racines_merkle.
-- Une racine est une empreinte SHA-256 en 64 caractères hexadécimaux minuscules
-- (api/services/merkle.py, est_racine_valide) et un arbre a 0 feuille ou plus.
-- L'API vérifie déjà ces deux règles avant d'écrire ; la base les impose
-- désormais à toute écriture (nœud, script, session SQL).
-- Appliquée par facein-migrer (database/README.md) sur un volume créé avant
-- cette version ; un nouveau volume la reçoit par 01_schema.sql.
--
-- Aucune ligne n'est modifiée ni supprimée : si une racine déjà enregistrée ne
-- respecte pas ces règles, la migration s'arrête sans rien changer et indique
-- la requête qui liste les lignes à examiner.

BEGIN;

DO $$
DECLARE
    nb_invalides BIGINT;
BEGIN
    SELECT count(*) INTO nb_invalides
    FROM racines_merkle
    WHERE racine_hash !~ '^[0-9a-f]{64}$' OR nb_feuilles < 0;

    IF nb_invalides > 0 THEN
        RAISE EXCEPTION 'racines_merkle contient % ligne(s) invalide(s) : migration 011 arrêtée, aucune donnée modifiée', nb_invalides
            USING HINT = 'SELECT id, noeud_id, racine_hash, nb_feuilles FROM racines_merkle WHERE racine_hash !~ ''^[0-9a-f]{64}$'' OR nb_feuilles < 0;';
    END IF;

    -- Mêmes noms que les contraintes créées par 01_schema.sql.
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'racines_merkle'::regclass AND conname = 'racines_merkle_racine_hash_check'
    ) THEN
        ALTER TABLE racines_merkle
            ADD CONSTRAINT racines_merkle_racine_hash_check CHECK (racine_hash ~ '^[0-9a-f]{64}$');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'racines_merkle'::regclass AND conname = 'racines_merkle_nb_feuilles_check'
    ) THEN
        ALTER TABLE racines_merkle
            ADD CONSTRAINT racines_merkle_nb_feuilles_check CHECK (nb_feuilles >= 0);
    END IF;
END
$$;

INSERT INTO schema_migrations (version, description)
VALUES ('011_racines_merkle_contraintes', 'Racine de Merkle en hexadécimal minuscule ; nombre de feuilles positif ou nul')
ON CONFLICT (version) DO NOTHING;

COMMIT;
