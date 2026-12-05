-- Migration idempotente : la table des jetons révoqués fait partie du schéma.
--
-- L'API exécutait auparavant CREATE TABLE IF NOT EXISTS tokens_revoques à
-- chaque révocation et à chaque vérification de jeton (DDL à l'exécution).
-- Elle suppose désormais que la table existe : sur un volume créé avant cette
-- version, appliquer ce script une fois sur le primaire, AVANT de redémarrer
-- l'API, sous le rôle applicatif (propriétaire des tables) :
--
--   docker compose cp database/migrations/06_tokens_revoques.sql pg-1:/tmp/06.sql
--   docker compose exec pg-1 sh -c 'PGPASSWORD=$APP_DB_PASSWORD psql -h 127.0.0.1 --     -U $APP_DB_USER -d $POSTGRES_DB -v ON_ERROR_STOP=1 -f /tmp/06.sql'
--
-- Une table déjà créée par l'ancienne API est conservée (mêmes colonnes) :
-- seul l'index de purge est ajouté.

BEGIN;

CREATE TABLE IF NOT EXISTS tokens_revoques (
    jti        VARCHAR(255) PRIMARY KEY,
    expires_at DOUBLE PRECISION NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tokens_revoques_expiration
    ON tokens_revoques(expires_at);

INSERT INTO schema_migrations (version, description)
VALUES ('008_tokens_revoques', 'Table des jetons révoqués créée par le schéma, plus par l''API')
ON CONFLICT (version) DO NOTHING;

COMMIT;
