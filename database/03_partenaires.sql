-- Migration idempotente : registre des sites partenaires autorisés.
-- Un partenaire = un service_id (audience JWT), un nom lisible, ses origines
-- navigateur autorisées à recevoir le jeton via postMessage, et un statut.
BEGIN;

CREATE TABLE IF NOT EXISTS partenaires (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    service_id        VARCHAR(100) NOT NULL UNIQUE,
    nom               VARCHAR(200) NOT NULL,
    origines          TEXT[] NOT NULL DEFAULT '{}',
    actif             BOOLEAN NOT NULL DEFAULT true,
    date_creation     TIMESTAMPTZ NOT NULL DEFAULT now(),
    date_mise_a_jour TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_partenaires_actif
    ON partenaires (actif);

INSERT INTO schema_migrations (version, description)
VALUES ('005_partenaires', 'Registre des sites partenaires (service_id, origines, actif)')
ON CONFLICT (version) DO NOTHING;

-- Exemple : enregistrement direct d'un partenaire (préférer l'API admin
-- POST /api/admin/partners, qui valide les origines et le service_id).
-- Adapter l'origine à l'URL réelle du site partenaire.
-- INSERT INTO partenaires (service_id, nom, origines)
-- VALUES (
--     'maison-macaron',
--     'Maison Macaron',
--     ARRAY['https://b2-gp25.kevinpecro.info']
-- )
-- ON CONFLICT (service_id) DO UPDATE
-- SET nom = EXCLUDED.nom, origines = EXCLUDED.origines, actif = true;

COMMIT;
