# Connexions partenaires côté serveur - plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** enregistrer chaque connexion (site, jeton, fin) côté serveur et l'afficher dans l'espace client et le backoffice.

**Architecture:** `evenements_authentification` reçoit 4 colonnes ; le décorateur d'audit de `/authenticate` les remplit ; `save_revoked_jti` date la fin ; `routes/account.py` expose les connexions du titulaire du jeton ; l'espace client et le backoffice les lisent.

**Tech Stack:** FastAPI, PostgreSQL / MemoryStore, PyJWT, React + TypeScript (Vite), JS du backoffice.

**Spec:** `docs/superpowers/specs/2026-12-12-connexions-partenaires-design.md`

## Global Constraints

- Jamais de tiret cadratin dans le code, les textes ou les commits : toujours « - ».
- Le `jti` n'est jamais renvoyé au navigateur.
- Identifiant de service stocké : identifiant du partenaire, ou `facein` pour l'espace FaceIN.
- Hors périmètre : `autorisations_service`, intégration Maison Macaron.
- Aucun commit sans validation du message par l'utilisateur.

## Review Focus

- Un tiers tente de se connecter sous l'identifiant d'Alice : le refus apparaît chez Alice (alerte utile), jamais chez lui.
- `POST /compte/connexions/{id}/fin` sur la connexion d'un autre : 404, rien n'est révoqué.
- Révocation d'un jeton sans événement associé (jeton de test) : aucune erreur.
- Compte supprimé : ses événements ont `utilisateur_id = NULL` et ne sont plus listés.
- Partenaire désactivé après coup : la connexion reste listée avec son identifiant comme nom.

---

### Task 1: Schéma et store

**Files:** Create `database/migrations/013_connexions_par_site.sql` ; Modify `database/01_schema.sql`, `api/services/store.py` ; Test `api/tests/test_connexions.py`

**Interfaces - Produces:**
- `record_authentication_event(user_id, result, reason, node, node_votes, service=None, jti=None, expires_at=None)` (`expires_at` : timestamp Unix)
- `list_user_connections(user_id: str, limit: int = 200) -> List[dict]` : clés `id, timestamp, service, result, expires_at, ended_at, jti` (dates `datetime` UTC ou None)
- `get_user_connection(user_id: str, event_id: int) -> Optional[dict]` (mêmes clés)
- `save_revoked_jti` renseigne aussi `ended_at` de l'événement du même `jti` s'il est vide.
- `list_authentication_events` ajoute la clé `service`.

- [ ] Tests : événement enregistré avec service/jti/expiration ; listé seulement pour son utilisateur, du plus récent au plus ancien ; `save_revoked_jti` date la fin une seule fois ; jti inconnu sans erreur ; événements d'un compte supprimé absents.
- [ ] Implémenter (Memory + Postgres) ; migration 013 `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, index `jeton_jti`.
- [ ] Tests verts.

### Task 2: Audit de `/authenticate`

**Files:** Modify `api/routes/authenticate.py` ; Test `api/tests/test_connexions.py`

- [ ] Tests : refus sur site inconnu → service None ; refus « Engagement introuvable » sans partenaire → `facein` ; succès simulé → jti et expiration égaux à ceux du jeton renvoyé.
- [ ] Le décorateur résout le service (`resoudre_service`, `SERVICE_CIBLE` → `facein`, erreur → None) et lit `jti`/`exp` du jeton renvoyé via `verify_token(token, audience=..., verify_revocation=False)`.

### Task 3: Routes du compte

**Files:** Modify `api/routes/account.py`, `api/models.py` ; Test `api/tests/test_connexions.py`

- `GET /api/compte/connexions` → `{connexions: [{id, site, nom, origine, date, expire_le, fin_le, statut, courante}]}` ; statut `refused` | `ended` | `expired` | `active`.
- `POST /api/compte/connexions/{id}/fin` → révoque le jti ; 404 si autre utilisateur ou ligne absente ; 409 si la connexion n'est pas en cours.
- [ ] Tests : 401 sans jeton ; liste du titulaire seulement ; `courante` vrai pour le jeton présenté ; fin d'une connexion partenaire → jeton refusé par `verify_service_access`, statut `ended` ; connexion d'un autre → 404.

### Task 4: Espace client

**Files:** Modify `frontend/src/lib/facein/api.ts`, `frontend/src/pages/EspacePage.tsx`, `frontend/src/features/connection/ConnectionPage.tsx` ; Delete `frontend/src/lib/facein/connections.ts`

- [ ] `listConnections(token)`, `endConnection(token, id)` dans `api.ts`.
- [ ] La page charge l'API, rafraîchit après une action, affiche une erreur si l'API est injoignable ; « Mettre fin » : connexion courante → déconnexion ; autre → révocation + note pour les sites partenaires.
- [ ] `npm run build` sans erreur ; vérification dans le navigateur.

### Task 5: Backoffice

**Files:** Modify `api/routes/admin.py`, `backoffice/index.html`, `backoffice/admin.js` ; Test `api/tests/test_admin.py`

- [ ] `overview` ajoute `site` à chaque audit (nom du partenaire, « FaceIN », ou « - »).
- [ ] Colonne « Site » dans les deux tableaux du journal ; filtre « Site » ; recherche sur le site.
