-- Migration idempotente : la démo partenaire NovaPay passe sur une origine
-- distincte de la pop-up FaceIN (https://localhost:8443/demo/).
--
-- Sur la même origine que la pop-up, le site partenaire pouvait lire
-- l'IndexedDB FaceInDB (vecteur facial de référence). Les origines déclarées
-- doivent suivre, sinon la pop-up n'enverrait plus le jeton à la démo.
--
-- L'API applique déjà cette mise à jour au démarrage hors production, si la
-- liste n'a pas été modifiée. Ce script sert aux bases où elle a été modifiée,
-- ou à une application manuelle (même procédure que 04_role_applicatif.sql) :
--
--   docker compose cp database/migrations/05_origines_demo_8443.sql pg-1:/tmp/05.sql
--   docker compose exec pg-1 sh -c 'PGPASSWORD=$POSTGRES_PASSWORD psql -h 127.0.0.1 \
--     -U $POSTGRES_USER -d $POSTGRES_DB -f /tmp/05.sql'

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
