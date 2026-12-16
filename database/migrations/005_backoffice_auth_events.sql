-- Migration 005 : journal opérationnel des authentifications (backoffice).
-- Appliquée par facein-migrer (database/README.md) sur un volume créé avant
-- cette version ; un nouveau volume la reçoit par 01_schema.sql.
-- Même définition que database/01_schema.sql. L'API créait auparavant cette
-- table elle-même ; elle n'exécute plus aucun DDL.

BEGIN;

CREATE TABLE IF NOT EXISTS evenements_authentification (
    id              BIGSERIAL PRIMARY KEY,
    utilisateur_id  VARCHAR(64),
    horodatage      TIMESTAMPTZ NOT NULL DEFAULT now(),
    resultat        VARCHAR(10) NOT NULL CHECK (resultat IN ('accepte', 'refuse')),
    motif           TEXT NOT NULL DEFAULT '',
    noeud           VARCHAR(50) NOT NULL DEFAULT 'gateway',
    votes           JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_evenements_auth_horodatage
    ON evenements_authentification(horodatage DESC);
CREATE INDEX IF NOT EXISTS idx_evenements_auth_utilisateur
    ON evenements_authentification(utilisateur_id);

INSERT INTO schema_migrations (version, description)
VALUES ('005_backoffice_auth_events', 'Journal opérationnel des authentifications pour le backoffice')
ON CONFLICT (version) DO NOTHING;

COMMIT;
