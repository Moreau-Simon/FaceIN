#!/bin/sh
set -eu

export PGPASSWORD="${POSTGRES_PASSWORD:?POSTGRES_PASSWORD requis}"

# Deux rôles (migration 009) :
#  - OWNER_DB_USER (facein_owner, sans connexion) possède la base, le schéma et
#    les tables ; le schéma et les migrations s'exécutent sous ce rôle ;
#  - APP_DB_USER (facein_app, rôle de l'API) n'a accès qu'aux données
#    (SELECT, INSERT, UPDATE, DELETE), sans DDL.
# Le superutilisateur (POSTGRES_USER) reste réservé à Patroni et à l'administration.
APP_DB_USER="${APP_DB_USER:-facein_app}"
APP_DB_PASSWORD="${APP_DB_PASSWORD:?APP_DB_PASSWORD requis}"
OWNER_DB_USER="${OWNER_DB_USER:-facein_owner}"

psql \
  --host=127.0.0.1 \
  --port=5432 \
  --username="${POSTGRES_USER:?POSTGRES_USER requis}" \
  --dbname=postgres \
  --set=ON_ERROR_STOP=1 \
  --set=db_name="${POSTGRES_DB:?POSTGRES_DB requis}" \
  --set=app_user="$APP_DB_USER" \
  --set=app_password="$APP_DB_PASSWORD" \
  --set=owner_user="$OWNER_DB_USER" \
  --set=replication_user="${PATRONI_POSTGRESQL_AUTHENTICATION_REPLICATION_USERNAME:?PATRONI_POSTGRESQL_AUTHENTICATION_REPLICATION_USERNAME requis}" \
  --set=replication_password="${PATRONI_POSTGRESQL_AUTHENTICATION_REPLICATION_PASSWORD:?PATRONI_POSTGRESQL_AUTHENTICATION_REPLICATION_PASSWORD requis}" <<'SQL'
SELECT format('CREATE ROLE %I WITH LOGIN REPLICATION PASSWORD %L', :'replication_user', :'replication_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'replication_user')
\gexec

SELECT format(
  'CREATE ROLE %I WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD %L',
  :'app_user', :'app_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app_user')
\gexec

SELECT format('CREATE ROLE %I WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION', :'owner_user')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'owner_user')
\gexec

SELECT format('CREATE DATABASE %I OWNER %I', :'db_name', :'owner_user') \gexec
SQL

# Extension et schéma public : créés par le superutilisateur, puis le schéma
# est confié au rôle propriétaire.
psql \
  --host=127.0.0.1 \
  --port=5432 \
  --username="$POSTGRES_USER" \
  --dbname="$POSTGRES_DB" \
  --set=ON_ERROR_STOP=1 \
  --set=owner_user="$OWNER_DB_USER" <<'SQL'
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
ALTER SCHEMA public OWNER TO :"owner_user";
SQL

# Schéma applicatif exécuté sous le rôle propriétaire : toutes les tables et
# séquences lui appartiennent.
PGOPTIONS="-c role=$OWNER_DB_USER" psql \
  --host=127.0.0.1 \
  --port=5432 \
  --username="$POSTGRES_USER" \
  --dbname="$POSTGRES_DB" \
  --set=ON_ERROR_STOP=1 \
  --file=/usr/local/share/facein/01_schema.sql

# Droits du rôle applicatif sur les données : même script que pour un volume
# existant (facein-migrer). Sur une base neuve il ne transfère rien et
# accorde seulement les droits.
psql \
  --host=127.0.0.1 \
  --port=5432 \
  --username="$POSTGRES_USER" \
  --dbname="$POSTGRES_DB" \
  --set=ON_ERROR_STOP=1 \
  --set=app_user="$APP_DB_USER" \
  --set=owner_user="$OWNER_DB_USER" \
  --file=/usr/local/share/facein/migrations/009_roles_proprietaire_application.sql

# Rôle de supervision en lecture seule (pg_monitor), créé seulement si
# MONITORING_DB_PASSWORD est fourni (voir docker-compose.monitoring.yml).
if [ -n "${MONITORING_DB_PASSWORD:-}" ]; then
  psql \
    --host=127.0.0.1 \
    --port=5432 \
    --username="$POSTGRES_USER" \
    --dbname="$POSTGRES_DB" \
    --set=ON_ERROR_STOP=1 \
    --set=monitor_password="$MONITORING_DB_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE zabbix_monitor WITH LOGIN PASSWORD %L', :'monitor_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zabbix_monitor')
\gexec
GRANT pg_monitor TO zabbix_monitor;
ALTER ROLE zabbix_monitor SET default_transaction_read_only = on;
SQL
fi
