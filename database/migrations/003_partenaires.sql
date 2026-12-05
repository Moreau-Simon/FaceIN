-- Migration 003 : registre des sites partenaires. Même définition que
-- database/01_schema.sql (BLOC F). Un partenaire = un identifiant (audience JWT
-- et paramètre ?service= de la pop-up), un nom lisible, ses origines navigateur
-- autorisées à recevoir le jeton par postMessage, et un statut.
-- Appliquée par facein-migrer (database/README.md) sur un volume créé avant
-- cette version ; un nouveau volume la reçoit par 01_schema.sql.
-- Le partenaire de démonstration n'est pas inséré ici : l'API l'ajoute hors
-- production (FACEIN_ENV != production), jamais en production.
BEGIN;

CREATE TABLE IF NOT EXISTS partenaires (
    identifiant   VARCHAR(63) PRIMARY KEY
                  CHECK (identifiant ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
    nom           VARCHAR(100) NOT NULL,
    origines      TEXT[] NOT NULL DEFAULT '{}',
    actif         BOOLEAN NOT NULL DEFAULT true,
    date_creation TIMESTAMPTZ NOT NULL DEFAULT now()
);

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
