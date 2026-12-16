-- Migration 002 : passkeys WebAuthn (attestation matérielle, chantier 11).
-- Appliquée par facein-migrer (database/README.md) sur un volume créé avant
-- cette version ; un nouveau volume la reçoit par 01_schema.sql.
-- Même définition que database/01_schema.sql. L'API créait auparavant cette
-- table elle-même ; elle n'exécute plus aucun DDL.

BEGIN;

CREATE TABLE IF NOT EXISTS cles_webauthn (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    utilisateur_id       UUID NOT NULL REFERENCES utilisateurs(id) ON DELETE CASCADE,
    credential_id        VARCHAR(1024) NOT NULL UNIQUE,
    cle_publique         BYTEA NOT NULL,
    compteur             BIGINT NOT NULL DEFAULT 0 CHECK (compteur >= 0),
    transports           VARCHAR(255) NOT NULL DEFAULT '',
    statut               VARCHAR(20) NOT NULL DEFAULT 'actif' CHECK (statut IN ('actif', 'revoque')),
    date_creation        TIMESTAMPTZ NOT NULL DEFAULT now(),
    derniere_utilisation TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_cles_webauthn_utilisateur
    ON cles_webauthn(utilisateur_id) WHERE statut = 'actif';

INSERT INTO schema_migrations (version, description)
VALUES ('002_cles_webauthn', 'Passkeys WebAuthn (attestation matérielle, chantier 11)')
ON CONFLICT (version) DO NOTHING;

COMMIT;
