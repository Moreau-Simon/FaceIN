-- Migration 010 : consentement horodaté et suppression des tables inutilisées
-- (RGPD : preuve du consentement, minimisation des données).
-- Appliquée par facein-migrer (database/README.md) sur un volume créé avant
-- cette version ; un nouveau volume la reçoit par 01_schema.sql.
--
-- 1. consentements : un enregistrement par consentement donné à l'inscription
--    (finalité, version du texte accepté, date). Supprimé avec le compte.
-- 2. sessions (adresse IP, géolocalisation), appareils_connus,
--    patterns_utilisateur et tokens_par_service : jamais lues ni écrites par
--    l'API. Des colonnes IP et géolocalisation sans finalité ne doivent pas
--    exister (minimisation) ; elles sont supprimées avec leurs données.

BEGIN;

CREATE TABLE IF NOT EXISTS consentements (
    id             BIGSERIAL PRIMARY KEY,
    utilisateur_id UUID NOT NULL REFERENCES utilisateurs(id) ON DELETE CASCADE,
    finalite       VARCHAR(50) NOT NULL,
    version        VARCHAR(32) NOT NULL,
    accorde_le     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_consentements_utilisateur
    ON consentements(utilisateur_id);

DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS patterns_utilisateur;
DROP TABLE IF EXISTS tokens_par_service;
DROP TABLE IF EXISTS appareils_connus;

INSERT INTO schema_migrations (version, description)
VALUES ('010_consentements_tables_inutilisees', 'Consentement horodaté ; suppression des tables sans finalité')
ON CONFLICT (version) DO NOTHING;

COMMIT;
