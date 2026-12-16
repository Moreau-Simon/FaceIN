-- facein-migration: superutilisateur
-- Migration 009 : séparation du rôle propriétaire et du rôle applicatif (D1).
--
-- Avant : le rôle de l'API (facein_app) possède la base, le schéma et toutes
-- les tables ; une API compromise peut donc faire DROP, ALTER ou TRUNCATE.
-- Après :
--   - facein_owner (NOLOGIN) possède la base, le schéma public et les objets ;
--     les migrations s'exécutent sous ce rôle (facein-migrer s'en charge) ;
--   - facein_app (rôle de l'API) n'a que SELECT, INSERT, UPDATE, DELETE sur
--     les tables et l'usage des séquences, y compris pour les tables créées
--     plus tard par facein_owner (privilèges par défaut). Il ne peut plus
--     créer, modifier ni supprimer de table, ni modifier schema_migrations.
--
-- Exécutée par le superutilisateur : facein-migrer pour un volume existant,
-- patroni/post_bootstrap.sh pour un nouveau volume (les ALTER OWNER y sont
-- alors sans effet). Idempotente.
-- Variables psql : app_user (facein_app), owner_user (facein_owner).

\set ON_ERROR_STOP on
\if :{?app_user}
\else
  \set app_user facein_app
\endif
\if :{?owner_user}
\else
  \set owner_user facein_owner
\endif

-- 1. Rôle propriétaire, sans connexion directe
SELECT format('CREATE ROLE %I WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION', :'owner_user')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'owner_user')
\gexec

BEGIN;

-- 2. Base, schéma et objets confiés au propriétaire
SELECT format('ALTER DATABASE %I OWNER TO %I', current_database(), :'owner_user') \gexec
SELECT format('ALTER SCHEMA public OWNER TO %I', :'owner_user') \gexec

SELECT format('ALTER TABLE public.%I OWNER TO %I', c.relname, :'owner_user')
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
\gexec

SELECT format('ALTER SEQUENCE public.%I OWNER TO %I', c.relname, :'owner_user')
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'S'
  AND NOT EXISTS (
    SELECT 1 FROM pg_depend d
    WHERE d.objid = c.oid AND d.deptype IN ('a', 'i')
  )
\gexec

SELECT format('ALTER FUNCTION public.%I(%s) OWNER TO %I',
              p.proname, pg_get_function_identity_arguments(p.oid), :'owner_user')
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
LEFT JOIN pg_depend d ON d.objid = p.oid AND d.deptype = 'e'
WHERE n.nspname = 'public' AND d.objid IS NULL
\gexec

-- 3. Droits du rôle applicatif : données uniquement
SELECT format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), :'app_user') \gexec
SELECT format('REVOKE CREATE ON SCHEMA public FROM %I, PUBLIC', :'app_user') \gexec
SELECT format('GRANT USAGE ON SCHEMA public TO %I', :'app_user') \gexec
SELECT format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO %I', :'app_user') \gexec
SELECT format('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO %I', :'app_user') \gexec
-- Le suivi des migrations reste en lecture seule pour l'API.
SELECT format('REVOKE INSERT, UPDATE, DELETE ON schema_migrations FROM %I', :'app_user') \gexec

-- Tables et séquences créées ensuite par le propriétaire (migrations)
SELECT format(
  'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I',
  :'owner_user', :'app_user') \gexec
SELECT format(
  'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO %I',
  :'owner_user', :'app_user') \gexec

INSERT INTO schema_migrations (version, description)
VALUES ('009_roles_proprietaire_application', 'Rôle propriétaire distinct ; rôle applicatif limité aux données')
ON CONFLICT (version) DO NOTHING;

COMMIT;
