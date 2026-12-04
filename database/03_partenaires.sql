-- Migration idempotente : registre des sites partenaires (volumes PostgreSQL
-- créés avant son ajout). Même définition que database/01_schema.sql (BLOC F).
-- Un partenaire = un identifiant (audience JWT et paramètre ?service= de la
-- pop-up), un nom lisible, ses origines navigateur autorisées à recevoir le
-- jeton par postMessage, et un statut.
--
-- Application sur un volume existant :
--   psql "$DATABASE_URL" -f database/03_partenaires.sql
-- (l'API crée aussi la table au premier appel partenaire si elle manque).
BEGIN;

CREATE TABLE IF NOT EXISTS partenaires (
    identifiant   VARCHAR(63) PRIMARY KEY
                  CHECK (identifiant ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
    nom           VARCHAR(100) NOT NULL,
    origines      TEXT[] NOT NULL DEFAULT '{}',
    actif         BOOLEAN NOT NULL DEFAULT true,
    date_creation TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Partenaire de démonstration (partner-demo/), comme dans 01_schema.sql.
-- DO NOTHING : une version modifiée depuis le backoffice est conservée.
-- À retirer en production.
INSERT INTO partenaires (identifiant, nom, origines)
VALUES ('novapay-demo', 'NovaPay (démonstration)',
        ARRAY['https://localhost', 'https://127.0.0.1',
              'http://localhost:3001', 'http://127.0.0.1:3001',
              'http://localhost:8000', 'http://127.0.0.1:8000'])
ON CONFLICT (identifiant) DO NOTHING;

INSERT INTO schema_migrations (version, description)
VALUES ('003_partenaires', 'Sites partenaires : origines autorisées et audience des jetons')
ON CONFLICT (version) DO NOTHING;

-- Exemple : enregistrement direct d'un partenaire (préférer l'API admin
-- POST /api/admin/partners, qui valide l'identifiant et les origines).
-- Adapter l'origine à l'URL réelle du site partenaire.
-- INSERT INTO partenaires (identifiant, nom, origines)
-- VALUES (
--     'maison-macaron',
--     'Maison Macaron',
--     ARRAY['https://b2-gp25.kevinpecro.info']
-- )
-- ON CONFLICT (identifiant) DO UPDATE
-- SET nom = EXCLUDED.nom, origines = EXCLUDED.origines, actif = true;

COMMIT;
