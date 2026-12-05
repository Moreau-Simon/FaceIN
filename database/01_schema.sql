-- ============================================================
-- FaceIN — Initialisation de la Base de Données (PostgreSQL 16)
-- Schéma complet : Blocs A, B, C, D, E + Table de Nonces ZKP
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ------------------------------------------------------------
-- BLOC A : L'Identité Privacy by Design
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS utilisateurs (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nom              VARCHAR(100) NOT NULL UNIQUE,
    email            VARCHAR(254),
    date_inscription TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE utilisateurs ADD COLUMN IF NOT EXISTS email VARCHAR(254);

CREATE UNIQUE INDEX IF NOT EXISTS idx_utilisateurs_nom ON utilisateurs(nom);
CREATE UNIQUE INDEX IF NOT EXISTS idx_utilisateurs_email_ci
    ON utilisateurs (lower(email)) WHERE email IS NOT NULL;

CREATE TABLE IF NOT EXISTS engagements_cryptographiques (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    utilisateur_id  UUID NOT NULL REFERENCES utilisateurs(id) ON DELETE CASCADE,
    valeur          TEXT NOT NULL,
    algorithme      VARCHAR(50) NOT NULL,
    statut          VARCHAR(20) NOT NULL DEFAULT 'actif' CHECK (statut IN ('actif', 'revoque')),
    date_creation   TIMESTAMPTZ NOT NULL DEFAULT now(),
    date_revocation TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_un_seul_engagement_actif
    ON engagements_cryptographiques (utilisateur_id)
    WHERE statut = 'actif';

CREATE INDEX IF NOT EXISTS idx_engagements_utilisateur 
    ON engagements_cryptographiques(utilisateur_id);

-- ------------------------------------------------------------
-- BLOC B : Le Registre Incorruptible
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS journal_audit (
    id              BIGSERIAL PRIMARY KEY,
    hash_precedent  CHAR(64) NOT NULL,
    hash_courant    CHAR(64) NOT NULL UNIQUE,
    action          VARCHAR(50) NOT NULL,
    utilisateur_id  UUID REFERENCES utilisateurs(id),
    noeud           VARCHAR(50) NOT NULL,
    timestamp       TIMESTAMPTZ NOT NULL DEFAULT now(),
    signature       TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_journal_utilisateur ON journal_audit(utilisateur_id);
CREATE INDEX IF NOT EXISTS idx_journal_timestamp ON journal_audit(timestamp);

-- Événements opérationnels des demandes d'authentification (sans preuve ni nonce brut)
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

-- ------------------------------------------------------------
-- BLOC D : Réseau Distribué et Résilience
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS noeuds_verification (
    id                VARCHAR(50) PRIMARY KEY,
    adresse           VARCHAR(255) NOT NULL,
    statut            VARCHAR(20) NOT NULL DEFAULT 'actif' CHECK (statut IN ('actif', 'hors_ligne')),
    derniere_activite TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS racines_merkle (
    id          BIGSERIAL PRIMARY KEY,
    noeud_id    VARCHAR(50) NOT NULL REFERENCES noeuds_verification(id),
    racine_hash CHAR(64) NOT NULL,
    calculee_le TIMESTAMPTZ NOT NULL DEFAULT now(),
    nb_feuilles INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_racines_noeud_date 
    ON racines_merkle(noeud_id, calculee_le DESC);

CREATE TABLE IF NOT EXISTS historique_engagements (
    id             BIGSERIAL PRIMARY KEY,
    utilisateur_id UUID NOT NULL REFERENCES utilisateurs(id),
    engagement_id  UUID NOT NULL REFERENCES engagements_cryptographiques(id),
    action         VARCHAR(20) NOT NULL CHECK (action IN ('creation', 'revocation')),
    raison         TEXT,
    date_action    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS listes_revocation (
    id              BIGSERIAL PRIMARY KEY,
    engagement_id   UUID NOT NULL REFERENCES engagements_cryptographiques(id),
    date_revocation TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS propagation_revocation (
    revocation_id    BIGINT NOT NULL REFERENCES listes_revocation(id),
    noeud_id         VARCHAR(50) NOT NULL REFERENCES noeuds_verification(id),
    statut           VARCHAR(20) NOT NULL DEFAULT 'en_attente' CHECK (statut IN ('en_attente', 'propagee')),
    date_propagation TIMESTAMPTZ,
    PRIMARY KEY (revocation_id, noeud_id)
);

-- ------------------------------------------------------------
-- BLOC C : Exploitation et Détection d'Anomalies
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS appareils_connus (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    utilisateur_id     UUID NOT NULL REFERENCES utilisateurs(id) ON DELETE CASCADE,
    empreinte_appareil VARCHAR(255) NOT NULL,
    premiere_connexion TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(utilisateur_id, empreinte_appareil)
);

CREATE TABLE IF NOT EXISTS sessions (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    utilisateur_id UUID NOT NULL REFERENCES utilisateurs(id) ON DELETE CASCADE,
    ip             INET NOT NULL,
    geoloc         VARCHAR(100),
    horodatage     TIMESTAMPTZ NOT NULL DEFAULT now(),
    appareil_id    UUID REFERENCES appareils_connus(id),
    noeud_utilise  VARCHAR(50) NOT NULL REFERENCES noeuds_verification(id),
    score_anomalie DECIMAL(5,2) NOT NULL DEFAULT 0.00
);

CREATE INDEX IF NOT EXISTS idx_sessions_utilisateur 
    ON sessions(utilisateur_id, horodatage DESC);

CREATE TABLE IF NOT EXISTS patterns_utilisateur (
    utilisateur_id       UUID PRIMARY KEY REFERENCES utilisateurs(id) ON DELETE CASCADE,
    plages_horaires      JSONB NOT NULL DEFAULT '{}'::jsonb,
    zones_geographiques  JSONB NOT NULL DEFAULT '{}'::jsonb,
    derniere_mise_a_jour TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------
-- BLOC E : Cloisonnement Multi-Service
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS services (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nom                 VARCHAR(100) NOT NULL UNIQUE,
    cle_publique        TEXT NOT NULL,
    date_enregistrement TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS autorisations_service (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    utilisateur_id    UUID NOT NULL REFERENCES utilisateurs(id) ON DELETE CASCADE,
    service_id        UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    statut            VARCHAR(20) NOT NULL DEFAULT 'actif' CHECK (statut IN ('actif', 'revoque')),
    date_autorisation TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(utilisateur_id, service_id)
);

CREATE TABLE IF NOT EXISTS tokens_par_service (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    autorisation_id UUID NOT NULL REFERENCES autorisations_service(id) ON DELETE CASCADE,
    token_derive    TEXT NOT NULL UNIQUE,
    date_creation   TIMESTAMPTZ NOT NULL DEFAULT now(),
    date_expiration TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tokens_expiration 
    ON tokens_par_service(date_expiration);

-- ------------------------------------------------------------
-- Index de métriques : l'API y conserve uniquement le SHA-256 du nonce brut,
-- dont l'autorité et le cycle de vie restent sur le nœud gRPC.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS nonces (
    nonce      VARCHAR(255) PRIMARY KEY,
    user_id    VARCHAR(255) NOT NULL,
    expires_at DOUBLE PRECISION NOT NULL
);

-- ------------------------------------------------------------
-- Jetons révoqués avant expiration (identifiant jti du JWT). Une entrée est
-- inutile après expires_at (horodatage Unix) : l'index sert à les purger.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tokens_revoques (
    jti        VARCHAR(255) PRIMARY KEY,
    expires_at DOUBLE PRECISION NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tokens_revoques_expiration
    ON tokens_revoques(expires_at);

-- ------------------------------------------------------------
-- Attestation matérielle : passkeys WebAuthn (chantier 11)
-- Une passkey active rend sa vérification obligatoire pour le compte.
-- ------------------------------------------------------------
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

-- ------------------------------------------------------------
-- BLOC F : Sites partenaires (intégration de la pop-up FaceIN)
-- Un site déclaré ici peut ouvrir la pop-up ; le jeton n'est transmis qu'à
-- ses origines, il est émis pour lui seul (audience = identifiant) et il le
-- vérifie par POST /api/jetons/verifier.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS partenaires (
    identifiant   VARCHAR(63) PRIMARY KEY
                  CHECK (identifiant ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
    nom           VARCHAR(100) NOT NULL,
    origines      TEXT[] NOT NULL DEFAULT '{}',
    actif         BOOLEAN NOT NULL DEFAULT true,
    date_creation TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Site de démonstration (partner-demo/), servi par NGINX sur
-- https://localhost:8443/demo/ (origine distincte de la pop-up) ; les origines http:// servent à server.py (port
-- 3001) ou à une API lancée seule (port 8000). À retirer en production.
-- Les partenaires se gèrent ensuite par l'API admin (/api/admin/partners).
INSERT INTO partenaires (identifiant, nom, origines)
VALUES ('novapay-demo', 'NovaPay (démonstration)',
        ARRAY['https://localhost:8443', 'https://127.0.0.1:8443',
              'http://localhost:3001', 'http://127.0.0.1:3001',
              'http://localhost:8000', 'http://127.0.0.1:8000'])
ON CONFLICT (identifiant) DO NOTHING;

-- ------------------------------------------------------------
-- BLOC M : Migrations Versionnées du Schéma
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS schema_migrations (
    version     VARCHAR(50) PRIMARY KEY,
    applique_le TIMESTAMPTZ NOT NULL DEFAULT now(),
    description TEXT
);

INSERT INTO schema_migrations (version, description)
VALUES ('001_initial_schema', 'Initialisation du schéma complet avec unicité utilisateurs.nom')
ON CONFLICT (version) DO NOTHING;

INSERT INTO schema_migrations (version, description)
VALUES ('002_cles_webauthn', 'Passkeys WebAuthn (attestation matérielle, chantier 11)')
ON CONFLICT (version) DO NOTHING;

INSERT INTO schema_migrations (version, description)
VALUES ('003_partenaires', 'Sites partenaires : origines autorisées et audience des jetons')
ON CONFLICT (version) DO NOTHING;

INSERT INTO schema_migrations (version, description)
VALUES ('004_utilisateur_email', 'Adresse e-mail unique et normalisée pour les nouveaux comptes')
ON CONFLICT (version) DO NOTHING;

INSERT INTO schema_migrations (version, description)
VALUES ('005_backoffice_auth_events', 'Journal opérationnel des authentifications pour le backoffice')
ON CONFLICT (version) DO NOTHING;

-- Le rôle applicatif est créé par database/patroni/post_bootstrap.sh, qui
-- exécute ce fichier sous ce rôle ; database/migrations/04_role_applicatif.sql migre
-- les volumes existants.
INSERT INTO schema_migrations (version, description)
VALUES ('006_role_applicatif', 'Rôle applicatif sans privilège d''administration pour l''API')
ON CONFLICT (version) DO NOTHING;

-- Démo partenaire sur une origine distincte de la pop-up (https://localhost:8443) ;
-- database/migrations/05_origines_demo_8443.sql migre les volumes existants.
INSERT INTO schema_migrations (version, description)
VALUES ('007_origines_demo_8443', 'Démo partenaire sur une origine distincte de la pop-up')
ON CONFLICT (version) DO NOTHING;

-- Jetons révoqués dans le schéma (l'API ne crée plus de table à l'exécution) ;
-- database/migrations/06_tokens_revoques.sql migre les volumes existants.
INSERT INTO schema_migrations (version, description)
VALUES ('008_tokens_revoques', 'Table des jetons révoqués créée par le schéma, plus par l''API')
ON CONFLICT (version) DO NOTHING;
