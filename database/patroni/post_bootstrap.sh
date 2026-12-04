#!/bin/sh
set -eu

export PGPASSWORD="${POSTGRES_PASSWORD:?POSTGRES_PASSWORD requis}"

# Rôle applicatif de l'API : propriétaire de la base et de ses tables, mais ni
# superutilisateur, ni création de bases ou de rôles. Le superutilisateur
# (POSTGRES_USER) reste réservé à Patroni et à l'administration.
APP_DB_USER="${APP_DB_USER:-facein_app}"
APP_DB_PASSWORD="${APP_DB_PASSWORD:?APP_DB_PASSWORD requis}"

psql \
  --host=127.0.0.1 \
  --port=5432 \
  --username="${POSTGRES_USER:?POSTGRES_USER requis}" \
  --dbname=postgres \
  --set=ON_ERROR_STOP=1 \
  --set=db_name="${POSTGRES_DB:?POSTGRES_DB requis}" \
  --set=app_user="$APP_DB_USER" \
  --set=app_password="$APP_DB_PASSWORD" \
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

SELECT format('CREATE DATABASE %I OWNER %I', :'db_name', :'app_user') \gexec
SQL

# Extension et schéma public : créés par le superutilisateur, puis le schéma
# est confié au rôle applicatif (l'API y crée des tables au besoin).
psql \
  --host=127.0.0.1 \
  --port=5432 \
  --username="$POSTGRES_USER" \
  --dbname="$POSTGRES_DB" \
  --set=ON_ERROR_STOP=1 \
  --set=app_user="$APP_DB_USER" <<'SQL'
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
ALTER SCHEMA public OWNER TO :"app_user";
SQL

# Schéma applicatif exécuté sous le rôle applicatif : toutes les tables et
# séquences lui appartiennent.
PGOPTIONS="-c role=$APP_DB_USER" psql \
  --host=127.0.0.1 \
  --port=5432 \
  --username="$POSTGRES_USER" \
  --dbname="$POSTGRES_DB" \
  --set=ON_ERROR_STOP=1 \
  --file=/usr/local/share/facein/01_schema.sql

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
