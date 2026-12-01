#!/bin/sh
set -eu

export PGPASSWORD="${POSTGRES_PASSWORD:?POSTGRES_PASSWORD requis}"

psql \
  --host=127.0.0.1 \
  --port=5432 \
  --username="${POSTGRES_USER:?POSTGRES_USER requis}" \
  --dbname=postgres \
  --set=ON_ERROR_STOP=1 \
  --set=db_name="${POSTGRES_DB:?POSTGRES_DB requis}" \
  --set=replication_user="${PATRONI_POSTGRESQL_AUTHENTICATION_REPLICATION_USERNAME:?PATRONI_POSTGRESQL_AUTHENTICATION_REPLICATION_USERNAME requis}" \
  --set=replication_password="${PATRONI_POSTGRESQL_AUTHENTICATION_REPLICATION_PASSWORD:?PATRONI_POSTGRESQL_AUTHENTICATION_REPLICATION_PASSWORD requis}" <<'SQL'
SELECT format('CREATE ROLE %I WITH LOGIN REPLICATION PASSWORD %L', :'replication_user', :'replication_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'replication_user')
\gexec

SELECT format('CREATE DATABASE %I OWNER %I', :'db_name', current_user) \gexec
SQL

psql \
  --host=127.0.0.1 \
  --port=5432 \
  --username="$POSTGRES_USER" \
  --dbname="$POSTGRES_DB" \
  --set=ON_ERROR_STOP=1 \
  --file=/usr/local/share/facein/01_schema.sql
