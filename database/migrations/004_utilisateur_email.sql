-- Migration 004 : adresse e-mail unique et normalisée (insensible à la casse).
-- Appliquée par facein-migrer (database/README.md) sur un volume créé avant
-- cette version ; un nouveau volume la reçoit par 01_schema.sql.
BEGIN;

ALTER TABLE utilisateurs ADD COLUMN IF NOT EXISTS email VARCHAR(254);
CREATE UNIQUE INDEX IF NOT EXISTS idx_utilisateurs_email_ci
    ON utilisateurs (lower(email)) WHERE email IS NOT NULL;

INSERT INTO schema_migrations (version, description)
VALUES ('004_utilisateur_email', 'Adresse e-mail unique et normalisée pour les nouveaux comptes')
ON CONFLICT (version) DO NOTHING;

COMMIT;
