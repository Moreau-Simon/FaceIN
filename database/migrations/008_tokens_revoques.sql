-- Migration 008 : table des jetons révoqués dans le schéma.
--
-- L'API exécutait auparavant CREATE TABLE IF NOT EXISTS tokens_revoques à
-- chaque révocation et à chaque vérification de jeton (DDL à l'exécution).
-- Elle suppose désormais que la table existe.
-- Appliquée par facein-migrer (database/README.md) sur un volume créé avant
-- cette version ; un nouveau volume la reçoit par 01_schema.sql.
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
