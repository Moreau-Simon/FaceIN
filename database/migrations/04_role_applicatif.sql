-- Migration idempotente : rôle applicatif dédié à l'API (volumes existants).
--
-- Avant cette migration, l'API se connectait avec le superutilisateur de
-- Patroni (POSTGRES_USER). Elle utilise désormais un rôle sans privilège
-- d'administration (ni SUPERUSER, ni CREATEDB, ni CREATEROLE), propriétaire de
-- la base, du schéma public et des objets applicatifs. Les nouveaux volumes
-- reçoivent ce rôle à leur création (database/patroni/post_bootstrap.sh).
--
-- À exécuter UNE FOIS, avec le superutilisateur, sur le nœud primaire Patroni,
-- avant de redémarrer l'API avec APP_DB_PASSWORD (voir database/README.md) :
--
--   docker compose cp database/migrations/04_role_applicatif.sql pg-1:/tmp/04_role_applicatif.sql
--   docker compose exec pg-1 sh -c 'PGPASSWORD=$POSTGRES_PASSWORD psql -h 127.0.0.1 \
--     -U $POSTGRES_USER -d $POSTGRES_DB -v app_user=$APP_DB_USER \
--     -v app_password=$APP_DB_PASSWORD -f /tmp/04_role_applicatif.sql'
--
-- (-h 127.0.0.1 : le socket local impose l'authentification peer.)
-- (remplacer pg-1 par le primaire courant :
--  `docker compose exec pg-1 patronictl -c /tmp/patroni.yml list`)

\if :{?app_user}
\else
  \set app_user facein_app
\endif
\set ON_ERROR_STOP on
\if :{?app_password}
\else
  DO $$ BEGIN RAISE EXCEPTION 'Variable app_password manquante : -v app_password=...'; END $$;
\endif

-- 1. Rôle applicatif (création, ou nouveau mot de passe s'il existe déjà)
SELECT format(
  'CREATE ROLE %I WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD %L',
  :'app_user', :'app_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app_user')
\gexec
SELECT format('ALTER ROLE %I WITH LOGIN PASSWORD %L', :'app_user', :'app_password') \gexec

BEGIN;

-- 2. Base et schéma public confiés au rôle applicatif
SELECT format('ALTER DATABASE %I OWNER TO %I', current_database(), :'app_user') \gexec
SELECT format('ALTER SCHEMA public OWNER TO %I', :'app_user') \gexec

-- 3. Tables, séquences, vues et fonctions du schéma public
SELECT format('ALTER TABLE public.%I OWNER TO %I', c.relname, :'app_user')
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
\gexec

-- Séquences indépendantes (celles des colonnes SERIAL suivent leur table)
SELECT format('ALTER SEQUENCE public.%I OWNER TO %I', c.relname, :'app_user')
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'S'
  AND NOT EXISTS (
    SELECT 1 FROM pg_depend d
    WHERE d.objid = c.oid AND d.deptype IN ('a', 'i')
  )
\gexec

SELECT format('ALTER FUNCTION public.%I(%s) OWNER TO %I',
              p.proname, pg_get_function_identity_arguments(p.oid), :'app_user')
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
LEFT JOIN pg_depend d ON d.objid = p.oid AND d.deptype = 'e'
WHERE n.nspname = 'public' AND d.objid IS NULL
\gexec

INSERT INTO schema_migrations (version, description)
VALUES ('006_role_applicatif', 'Rôle applicatif sans privilège d''administration pour l''API')
ON CONFLICT (version) DO NOTHING;

COMMIT;
