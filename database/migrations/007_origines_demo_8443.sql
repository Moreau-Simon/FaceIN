-- Migration 007 : la démo partenaire NovaPay passe sur une origine
-- distincte de la pop-up FaceIN (https://localhost:8443/demo/).
--
-- Sur la même origine que la pop-up, le site partenaire pouvait lire
-- l'IndexedDB FaceInDB (vecteur facial de référence). Les origines déclarées
-- doivent suivre, sinon la pop-up n'enverrait plus le jeton à la démo.
--
-- L'API applique déjà cette mise à jour au démarrage hors production, si la
-- liste n'a pas été modifiée. Cette migration couvre les autres cas.
-- Appliquée par facein-migrer (database/README.md) sur un volume créé avant
-- cette version ; un nouveau volume la reçoit par 01_schema.sql.

BEGIN;

UPDATE partenaires
SET origines = array_cat(
        ARRAY['https://localhost:8443', 'https://127.0.0.1:8443'],
        array_remove(array_remove(array_remove(array_remove(origines,
            'https://localhost'), 'https://127.0.0.1'),
            'https://localhost:8443'), 'https://127.0.0.1:8443'))
WHERE identifiant = 'novapay-demo';

INSERT INTO schema_migrations (version, description)
VALUES ('007_origines_demo_8443', 'Démo partenaire sur une origine distincte de la pop-up')
ON CONFLICT (version) DO NOTHING;

COMMIT;
