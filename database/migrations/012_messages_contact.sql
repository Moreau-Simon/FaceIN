-- Migration 012 : messages du formulaire de contact du site.
--
-- POST /api/contact enregistre le message ; l'équipe le lit et le supprime
-- dans le backoffice (GET/DELETE /api/admin/contact). La purge de rétention
-- de l'API supprime les messages après FACEIN_RETENTION_CONTACT_JOURS jours.
-- Appliquée par facein-migrer (database/README.md) sur un volume créé avant
-- cette version ; un nouveau volume la reçoit par 01_schema.sql. Exécutée
-- sous le rôle propriétaire : les privilèges par défaut (migration 009)
-- donnent au rôle applicatif l'accès à la table et à sa séquence.

BEGIN;

CREATE TABLE IF NOT EXISTS messages_contact (
    id      BIGSERIAL PRIMARY KEY,
    nom     VARCHAR(100) NOT NULL,
    email   VARCHAR(254) NOT NULL,
    message TEXT NOT NULL CHECK (char_length(message) BETWEEN 1 AND 5000),
    recu_le TIMESTAMPTZ NOT NULL DEFAULT now(),
    lu      BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS idx_messages_contact_recu_le
    ON messages_contact(recu_le);

INSERT INTO schema_migrations (version, description)
VALUES ('012_messages_contact', 'Messages du formulaire de contact, lus dans le backoffice')
ON CONFLICT (version) DO NOTHING;

COMMIT;
