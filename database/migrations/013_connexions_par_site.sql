-- Migration 013 : connexions enregistrées avec leur site et leur jeton.
--
-- Chaque tentative de /api/authenticate garde le site demandeur (identifiant
-- du partenaire, ou « facein » pour l'espace FaceIN) et, si un jeton est
-- émis, son identifiant (jti), son expiration et sa fin (révocation). L'espace
-- client liste ainsi ses connexions (GET /api/compte/connexions) et le
-- backoffice filtre le journal par site.
-- Appliquée par facein-migrer (database/README.md) sur un volume créé avant
-- cette version ; un nouveau volume la reçoit par 01_schema.sql.

BEGIN;

ALTER TABLE evenements_authentification
    ADD COLUMN IF NOT EXISTS service         VARCHAR(63),
    ADD COLUMN IF NOT EXISTS jeton_jti       VARCHAR(64),
    ADD COLUMN IF NOT EXISTS jeton_expire_le TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS jeton_fin_le    TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_evenements_auth_jeton
    ON evenements_authentification(jeton_jti) WHERE jeton_jti IS NOT NULL;

INSERT INTO schema_migrations (version, description)
VALUES ('013_connexions_par_site', 'Site demandeur, jeton émis et fin de chaque connexion')
ON CONFLICT (version) DO NOTHING;

COMMIT;
