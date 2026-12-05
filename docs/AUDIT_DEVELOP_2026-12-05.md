# Audit FaceIN — branche `develop`

- **Date** : 5 décembre 2026
- **Révision auditée** : `develop` @ `a2a6176` (Merge PR #30 `frontend_FACEIN_client`)
- **Méthode** : lecture seule du code, validation `docker compose config`, tests lancés dans un conteneur `python:3.12-slim` jetable (dépôt monté en lecture seule), tests JS client avec Node 24.
- **Critère principal** : la donnée biométrique brute (image ou vecteur) ne doit jamais être transmise au réseau ni stockée sur les serveurs.

## Synthèse

| Domaine | Sévérité max | Bloquant | À améliorer | OK |
|---|---|---|---|---|
| 2. Connexion (vivacité et correspondance) | **Bloquant** | 1 | 9 | 2 |
| 3. Inscription | **Bloquant** | 1 | 5 | 1 |
| 4. Sécurité réseau et HA | **Bloquant** | 1 | 10 | 2 |
| 5. Base de données et RGPD | À améliorer | 0 | 6 | 1 |
| 6. Cohérence inter-composants | À améliorer | 0 | 2 | 2 (+1 non vérifié : `compose up`) |
| 7. Qualité et CI | À améliorer | 0 | 3 | 1 |
| **Total** | | **3** | **35** | **9** |

**Verdict sur la contrainte fondamentale : respectée.** Aucune image ni aucun vecteur 128D ne quitte le navigateur. Le serveur reçoit seulement un engagement Poseidon, une preuve Groth16 et quatre signaux publics. En revanche, le vecteur de référence est stocké **en clair** dans l'IndexedDB du navigateur. Deux points l'exposent à n'importe quel script de l'origine : il n'y a pas de CSP, et la démo partenaire est servie sur la même origine que la pop-up. Enfin, la preuve ZKP démontre la **possession** de ce vecteur, pas la présence d'un visage.

---

## 1. Environnement et vue d'ensemble

`git checkout develop && git pull` : 6 commits récupérés (le dépôt est maintenant sur `develop`).

### Cartographie

| Dossier | Rôle | Techno |
|---|---|---|
| `client_api/` | Pop-up FaceIN : caméra, défis de vie, descripteur 128D, engagement, preuve | JS vanilla, face-api.js, MediaPipe, snarkjs, circomlibjs |
| `api/` | Passerelle : register, nonce, authenticate, partenaires, admin, WebAuthn, Merkle | FastAPI, PyJWT, psycopg2, grpcio |
| `nodes/` | 3 nœuds gRPC : nonces, vérification Groth16, consensus 2/3, engagements, Merkle, révocation | Python grpcio + CLI snarkjs |
| `circuits/` | Circuit `distance.circom` (distance² ≤ seuil, Poseidon, nonce) | Circom 2.1 / Groth16 |
| `database/` | Schéma PostgreSQL 16, Patroni + etcd + HAProxy | SQL |
| `nginx/` | Seul point d'entrée HTTPS | NGINX |
| `partner-demo/` | Site partenaire NovaPay (servi sur `/demo/`) | HTML/JS + `server.py` optionnel |
| `backoffice/` | Tableau de bord admin (servi par l'API) | HTML/JS |
| `frontend/` | Site vitrine React/Vite (**non servi par Compose**) | React 19, Vite |
| `monitoring/` | Supervision Zabbix (collecteur natif, proxy Docker en lecture seule) | Python |
| `lab_ia/` | Prototypes deepface / distance (hors production) | Python |

### Derniers merges sur `develop`

| PR | Branche | Changements |
|---|---|---|
| #30 | `frontend_FACEIN_client` | Widget, animation d'intro, lien console partenaire (merge « keep develop partner bridge ») |
| #28 | `fix/analyse-develop` | SRI CDN, blocage NGINX des fichiers internes, rôle applicatif PostgreSQL, IP fixe HAProxy, autorisation gRPC par certificat, alignement gRPC/protobuf |
| #27 | `HA` | Topologie HA, NGINX sert démo et backoffice, flux partenaire adapté |
| #26 | `api_clien_FACEIN` | Registre partenaires unifié, pont partenaire réel |
| #25 | `fix/vérification-connexion` | Nonce 64 caractères exigé, liaison nonce/défis/jeton au service |
| #23, #22 | `bd-historique-revocation`, `merkle-racines` | Historique des engagements, racine Merkle et consensus |

---

## 2. Vérification de la tête lors de la connexion

### Flux observé

1. `facein-core.js:811` : e-mail → `userId` local (IndexedDB), puis lecture du vecteur de référence.
2. `GET /api/nonce/{user}` : l'API demande au premier nœud disponible un nonce de 256 bits valable 60 s. Les défis sont dérivés par HMAC du nonce (`api/services/liveness.py`).
3. Défis MediaPipe et analyse anti-photo **dans le navigateur**, puis capture d'un descripteur face-api.js.
4. Preuve Groth16 : privés = vecteur de référence et vecteur du jour ; publics = `[engagement, seuil, nonceHi, nonceLo]`.
5. `POST /api/authenticate` : format du nonce, autorisation partenaire, signaux publics (engagement, seuil, nonce), rapport de vie (HMAC et plausibilité), passkey si le compte en a une, `snarkjs verify` local, puis consensus des nœuds (consommation atomique du nonce et 3 vérifications snarkjs), et enfin JWT.

### C1 — La preuve ne prouve pas la présence d'un visage — **Bloquant** (au regard de la promesse « vérification faciale »)

- **Fichiers** : `circuits/distance.circom`, `api/services/liveness.py`, `client_api/js/storage.js`
- **Preuve** : `vecteurDuJour` est une entrée privée libre, sans aucun lien avec une capture.

  ```circom
  signal input vecteurOriginal[n];
  signal input vecteurDuJour[n];   // librement choisi par le prouveur
  ```

  Un client modifié qui possède le vecteur de référence (stocké en clair dans `FaceInDB`) pose `vecteurDuJour = vecteurOriginal` (distance 0) et forge le rapport de vie. Le code le reconnaît (`liveness.py`, en-tête) : le rapport « NE PROUVE PAS que les défis ont réellement été exécutés devant la caméra ». La passkey n'est exigée que si l'utilisateur en a enregistré une (`authenticate.py`, `_verifier_presence`).
- **Conséquence** : la sécurité réelle revient à posséder le template, ce qui ressemble à un mot de passe stocké sur l'appareil.
- **Recommandations** :
  1. Rendre la passkey avec vérification de l'utilisateur **obligatoire**, au moins pour les partenaires (ou après l'inscription).
  2. Chiffrer le template avec une clé WebCrypto non extractible, idéalement dérivée de la passkey (extension WebAuthn PRF).
  3. Documenter explicitement la propriété réellement prouvée.

### C2 — Pas de contrôle de plage dans le circuit — À améliorer

- **Fichier** : `circuits/distance.circom:49`, `:160`
- **Preuve** : `diff[i] <== a[i] - b[i]` et la somme des carrés sont calculés modulo p, sans `Num2Bits` sur les composantes. Une somme proche de `p` « s'enroule » et peut satisfaire `LessEqThan(64)`. L'impact est masqué par C1, mais c'est un défaut de solidité.
- **Recommandation** : borner chaque composante (par exemple `Num2Bits(16)` après décalage de +10000), puis recompiler et régénérer zkey, vk et wasm.

### C3 — Capture sur une seule image, sans lien avec les défis — À améliorer

- **Fichier** : `client_api/js/face-capture.js:240`
- **Preuve** : après les défis, un seul `detectSingleFace(..., {minConfidence: 0.65})` produit le descripteur. Rien ne vérifie que c'est le même visage qui a fait les défis, aucun visage multiple n'est rejeté, et l'enrôlement repose lui aussi sur une seule image.
- **Recommandation** : moyenner N descripteurs pendant les défis, vérifier la cohérence entre ces descripteurs et la capture finale, et refuser s'il y a plus d'un visage.

### C4 — La fenêtre de 60 s est trop courte pour le parcours — À améliorer

- **Fichiers** : `nodes/node/verification/nonces.py:23`, `api/services/liveness.py` (`DUREE_MAX_DEFI_MS = 12_000`)
- **Preuve** : jusqu'à 3 × 12 s de défis, plus le calibrage, la preuve Groth16 (128 dimensions et Poseidon, plusieurs secondes sur mobile) et l'invite passkey, doivent tenir dans les 60 s du nonce. Au-delà, l'utilisateur reçoit un refus « nonce invalide » sans explication.
- **Recommandation** : porter la durée à 120 s de façon cohérente (nœud, API, client), afficher un compte à rebours et un message dédié « délai dépassé, recommencez ».

### C5 — Le délai de l'API est plus court que la vérification côté nœud — À améliorer (échec silencieux)

- **Fichiers** : `api/services/grpc_bridge.py:69` (`GRPC_VERIFY_TIMEOUT_SECONDS=6`), `nodes/node/consensus/validation.py:330` (`timeout=10` pour snarkjs)
- **Scénario** : sous charge, le nœud initiateur consomme le nonce, puis l'API abandonne après 6 s et le considère « injoignable ». Elle bascule vers le nœud suivant, qui répond `RAISON_NONCE_INVALIDE`. Résultat : un refus alors que la preuve était valide.
- **Recommandation** : délai API supérieur à snarkjs plus le consensus (environ 15 s). Ne pas basculer après un délai dépassé sur l'initiateur, ou renvoyer un code dédié.

### C6 — Le message d'erreur convivial ne s'affiche jamais — À améliorer

- **Fichier** : `client_api/js/facein-core.js:1051`
- **Preuve** : le client cherche `"FaceInVerifier_230 line: 145"`, alors que le wasm livré contient le template `FaceInVerifier_299` et que la contrainte de seuil est à la ligne 160 du `.circom`. On ne peut donc pas relier l'artefact livré à la source.
- **Recommandation** : vérifier la distance côté JS avant `fullProve` (elle est déjà calculée dans `zkp-engine.js`) pour afficher le message. Publier l'empreinte du wasm et de la zkey construits par la CI.

### C7 — Cohérence du nonce de 64 caractères — **OK**

- Nœud : `secrets.token_hex(32)` ; API : 64 hex stricts (`authenticate.py`) ; nœud : 64 hex stricts (`server.py:414`) ; découpage hi/lo identique dans `zkp-engine.js`, `zkp_verifier.py` et `validation.py` ; seuil imposé par le serveur (16 000 000) vérifié par l'API **et** les nœuds.
- Écarts mineurs : le client accepte un nonce de moins de 64 caractères (`padStart`, `zkp-engine.js:143`). `nonceData.nonce || nonceData` (`facein-core.js:856`) se replie silencieusement sur l'objet entier. Seuil par défaut client `6000000` (`zkp-engine.js:168`), différent de `CONFIG` : à supprimer.

### C8 — Aucune image ni aucun embedding ne transite — **OK**

- Seuls `user_id`, `email` et `commitment` (inscription) puis `proof`, `public_signals`, `nonce`, `liveness` et `webauthn` (connexion) sont envoyés. Aucun `toDataURL`, `toBlob` ni `FormData` dans `client_api/js`.
- Point mineur : les engagements complets sont journalisés en cas d'incohérence (`zkp_verifier.py`, `validation.py`), alors que `_mask_commitment` existe dans `authenticate.py`. À appliquer partout.

### C9 — Template en clair dans IndexedDB — À améliorer (lié à R1 et R2)

- **Fichier** : `client_api/js/storage.js:86` (`store.put({userId, vector: Float64Array, email})`)
- **Recommandation** : chiffrer avec AES-GCM et une clé `CryptoKey` non extractible (voir C1).

### C10 — Engagement Poseidon sans sel — À améliorer

- `computeCommitment` hache le vecteur quantifié seul. L'engagement n'est donc pas formellement « masquant ». Ajouter un sel aléatoire de 254 bits (entrée privée) stocké avec le template.

### C11 — Coût CPU : snarkjs lancé 4 fois par connexion — À améliorer

- `verify_proof` dans l'API, puis `verifier_preuve` sur chacun des 3 nœuds : un processus Node à chaque fois. Le rate-limit (15/min par IP et utilisateur) limite l'abus, mais une vérification native (py_ecc, rapidsnark) ou un démon snarkjs persistant réduirait la surface DoS.

### C12 — Trusted setup local à un seul contributeur — À améliorer (acceptable pour une SAE)

- `circuits/build.sh` génère `pot15` localement avec une seule contribution. Pour la production : ptau public (Hermez) et cérémonie de phase 2 à plusieurs contributeurs.

---

## 3. Inscription (signup)

### Flux observé

Formulaire, puis consentement (`consent-register`), contrôle local de l'e-mail, défis **locaux**, capture, `saveVector` dans IndexedDB, Poseidon, `POST /api/register {user_id, email, commitment}`. Ensuite : validation Pydantic, pré-contrôle d'unicité, `INSERT` protégé par des index uniques, recalcul Merkle et propagation gRPC non bloquante.

### I1 — Vecteur enregistré localement avant la réponse du serveur — **Bloquant** (fonctionnel)

- **Fichiers** : `client_api/js/facein-core.js:669`, `:720`, `:739` ; `client_api/js/storage.js:33`, `:86`
- **Preuve** :

  ```js
  const compteExistant = await StorageManager.getUserIdByEmail(email); // contrôle e-mail seulement
  ...
  await StorageManager.saveVector(userId, descriptor, { email });      // AVANT le POST
  ...
  const response = await fetch(apiUrl, { ... /register ... });         // 409 / 500 possible
  ```

  1. En cas de 409, 500 ou de coupure réseau, l'enregistrement local reste. Au nouvel essai : « Cette adresse est déjà liée à un compte sur cet appareil ». L'utilisateur est bloqué, alors qu'il n'a aucun compte serveur.
  2. `keyPath: 'userId'` et `store.put` **écrasent** le vecteur d'un compte local existant qui porte le même `user_id`, avant même que le serveur refuse (409). Le compte d'origine devient inutilisable.
- **Recommandation** : calculer l'engagement, faire le `POST`, puis `saveVector` **seulement** après un 200. Refuser localement un `userId` déjà présent, avec `add()` au lieu de `put()`. En cas d'échec, supprimer l'enregistrement.

### I2 — E-mail jamais confirmé mais présenté comme « vérifié » aux partenaires — À améliorer

- **Fichier** : `api/models.py:381` (`"Adresse e-mail vérifiée du compte FaceIN"`)
- Aucun flux de confirmation. Les partenaires reçoivent `email` via `/verify-token` et `/jetons/verifier`.
- **Recommandation** : lien ou code de confirmation, ou à défaut renommer le champ et la description (`email_declare`).

### I3 — Énumération des comptes — À améliorer

- `409 "Un compte existe déjà avec cet identifiant ou cette adresse e-mail."` révèle l'existence d'un compte. À accepter consciemment (c'est une UX courante) ou à masquer derrière la confirmation d'e-mail.

### I4 — Pas de rattrapage API → nœuds — À améliorer

- **Fichier** : `api/routes/register.py:82` (« sera synchronisé au rattrapage »)
- La synchronisation Merkle ne fonctionne qu'**entre nœuds** (`nodes/node/main.py`, `_boucle_sync_merkle`). Si aucun nœud n'a reçu l'engagement, il existe en base mais aucun nœud ne le connaîtra : la connexion échoue pour toujours.
- **Recommandation** : rendre la propagation bloquante (quorum obligatoire, sinon rollback), ou ajouter une tâche API qui pousse les engagements actifs absents des nœuds, en comparant les racines Merkle.

### I5 — Enrôlement : vivacité locale et une seule image — À améliorer

- `CONFIG.LIVENESS_ON_REGISTER` : défis tirés **localement**, rien n'est vérifié par le serveur à l'inscription. Une photo ou une vidéo peut servir de référence. Voir aussi C3 (une seule image).

### I6 — Validation et unicité — **OK**

- `USER_ID_REGEX ^[a-zA-Z0-9_-]{3,64}$`, e-mail normalisé en minuscules (254 caractères maximum), engagement borné dans BN254. En base : index uniques `utilisateurs(nom)` et `lower(email)`. Course entre requêtes gérée (`register_new_commitment` renvoie `False`). Consentement explicite exigé avant la caméra (RGPD art. 9).

### I7 — Parcours `frontend/` incompatible avec l'API — À améliorer

- **Fichier** : `frontend/src/lib/facein/api.ts:76`, `body: JSON.stringify({ user_id: userId, commitment })` : **pas d'e-mail**, donc un 422. La simulation affiche `POST /api/token/verify`, qui n'existe pas (la vraie route est `/api/verify-token`). Deux implémentations du même moteur (`client_api/js` et `frontend/src/lib/facein`) divergent déjà.

---

## 4. Sécurité réseau

### R1 — Pas de CSP, et des modules ESM sans SRI dans la pop-up biométrique — **Bloquant**

- **Fichiers** : `nginx/nginx.conf:57` (en-têtes : HSTS, nosniff, XFO, Referrer, Permissions, **mais aucun `Content-Security-Policy`**) ; `client_api/index.html:231` ; `client_api/js/face-mesh.js:63`
- **Preuve** :

  ```html
  import * as circomlibjs from 'https://cdn.jsdelivr.net/npm/circomlibjs@0.1.7/+esm';
  ```

  Ce module est généré à la volée par jsDelivr et ne peut pas porter d'`integrity`. MediaPipe `tasks-vision/+esm` est dans le même cas. Le commentaire du fichier reconnaît la limite. Un CDN compromis ou une XSS exécute du code sur l'origine qui détient le template (C9).
- **Recommandation** : héberger localement circomlibjs, tasks-vision (et son wasm), face-api et snarkjs dans `client_api/vendor/`. Ajouter `Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'` sur `/popup/`.

### R2 — La démo partenaire partage l'origine de la pop-up — À améliorer (priorité haute)

- **Fichier** : `nginx/nginx.conf:156` (`location ^~ /demo/`). La pop-up (`/popup/`) et NovaPay (`/demo/`) sont toutes deux sur `https://localhost`.
- **Conséquences** :
  - Tout script de la démo peut lire `FaceInDB`, donc le template.
  - Le contrôle `event.origin` et les origines déclarées n'isolent rien.
  - La démo ouvre **elle-même** la caméra (`partner-demo/js/camera.js:57`), ce qui contredit le modèle « seule la pop-up voit le visage ».
- **Recommandation** : servir la démo sur un autre hôte ou port (`demo.localhost`, `:8443`), retirer la caméra de la démo et tester le `postMessage` inter-origines.

### R3 — Le proxy de supervision fait le pont entre tous les réseaux internes — À améliorer

- **Fichier** : `docker-compose.monitoring.yml:53-58` : `monitoring-readonly-proxy` rejoint `reseau-api`, `reseau-noeuds`, `reseau-patroni`, `reseau-base-client` et `reseau-entree`, et il est publié sur `127.0.0.1:18111`. etcd écoute en HTTP **sans authentification**. Compromettre ce conteneur suffit pour réécrire les clés Patroni.
- **Recommandation** : un proxy par segment, ou exposer seulement les ports de santé via des alias dédiés. Activer l'authentification et le TLS sur etcd.

### R4 — Compose de développement : secrets par défaut et variables `.env` sans effet — À améliorer

- `docker-compose.yml:23` : `JWT_SECRET_KEY=${JWT_SECRET_KEY:-facein-dev-jwt-secret-key-not-for-prod}`. Un `.env` incomplet démarre avec une clé connue. Utiliser `:?` comme pour `FACEIN_CHALLENGE_SECRET`.
- `FACEIN_ENV`, `MOCK_ZKP_VERIFICATION`, `DISTANCE_THRESHOLD`, `STRICT_SERVICE_AUTH` et `CORS_ALLOWED_ORIGINS` figurent dans `.env.example`, mais **ne sont pas transmises** à l'API en développement. `docker-compose.prod.yml` corrige cela en production (**OK**).

### R5 — `/api/health` exposé publiquement — À améliorer

- `api/haproxy.cfg` indique que « /api/health reste réservé à la supervision », mais NGINX relaie tout `/api/`. La topologie (nœuds disponibles, quorum, simulation ZKP) est donc visible publiquement. Ajouter `location = /api/health { allow 127.0.0.1; deny all; }` ou l'équivalent.

### R6 — Autorisation gRPC partielle — À améliorer

- **Fichier** : `nodes/node/network/server.py`. `client_autorise` s'applique seulement à `EnregistrerEngagement`, `RevoquerEngagement` et `SynchroniserEngagements`. `DemanderVote:302`, `DemanderNonce:398` et `VerifierPreuve:414` acceptent tout certificat signé par la CA. Les pairs votent sans vérifier le nonce (seul l'initiateur le consomme), donc un nœud compromis peut obtenir des votes sans consommer de nonce.
- **Recommandation** : `DemanderVote` réservé aux identités `node-*`, `DemanderNonce` et `VerifierPreuve` réservés à `api-gateway`.

### R7 — Points conformes — **OK**

- NGINX : TLS 1.2/1.3, suites AEAD, `ssl_session_tickets off`, redirection 308, HSTS, `server_tokens off`. Blocage `\.(py|md|cjs)` et `tests/` placé avant la regex des ressources. `.md` et `.py` bloqués sur `/demo/` et `/backoffice/`.
- Réseaux `internal: true` partout sauf `reseau-public`. Ports 80/443 publiés sur `127.0.0.1` en développement.
- HAProxy API : IP fixe `172.31.250.10`, seule source de `X-Forwarded-For` acceptée (`TRUSTED_PROXY_IPS`), XFF client supprimé.
- mTLS gRPC `require_client_auth=True`. Certificats `node-a/b/c` et `api-gateway` validés contre `nodes/infra/tls/ca.crt` (expiration octobre 2027, SAN DNS corrects).
- SRI présent sur face-api, snarkjs (pop-up), GSAP et face_mesh (démo).
- Secrets : `.env`, `*.key` et `/certs/` ignorés ; aucun secret suivi par Git (`git ls-files` vérifié). Jeton admin comparé avec `hmac.compare_digest`.

### R8 — Clés privées dans un dossier OneDrive et pas de `.dockerignore` racine — À améliorer

- `ca.key` et `certs/*.key` sont présents dans l'arbre de travail, situé dans OneDrive : ils sont donc synchronisés dans le cloud. Le contexte de build de l'API (`.`) envoie tout le dépôt au démon, clés comprises (les `COPY` sont sélectifs, donc rien n'entre dans l'image).
- **Recommandation** : déplacer la CA hors du dépôt et ajouter un `.dockerignore` racine (`certs/`, `*.key`, `.env`, `node_modules`, `.git`).

### R9 — SDK partenaire `facein_verify.py` — À améliorer

- `facein_verify.py:27` : `API_DEFAUT = "http://localhost:8000/api"`. L'API n'est pas publiée sur 8000 sous Compose, et l'URL est en HTTP. Passer par défaut à `https://localhost/api` et refuser `http://` hors `localhost`.

### R10 — CORS par défaut en origines `http://` — À améliorer (mineur)

- `api/main.py` : la valeur par défaut liste `http://localhost:3000/3001/8000`. C'est sans effet derrière NGINX (même origine), mais trompeur. Mettre une valeur vide par défaut.

### R11 — Topologie HA — À améliorer

- Patroni, etcd et HAProxy (`/primary` et `/replica`) sont corrects. En revanche, `ThreadedConnectionPool` (`store.py:627`) ne valide pas ses connexions : après une bascule, jusqu'à 20 requêtes échouent, une par connexion morte. Ajouter un `SELECT 1` avant usage, ou une reconnexion avec `keepalives`.
- Les nœuds n'ont pas de `restart:` en développement, et l'API ne dépend pas d'eux. Les nonces vivent en mémoire du nœud émetteur : ils sont perdus à son redémarrage (acceptable avec un TTL de 60 s, à documenter).
- **Flux partenaire après le merge « keep develop partner bridge »** : **OK et cohérent**. Chaîne : `?service=` → `GET /api/partenaires/{id}` → nonce, défis et passkey liés au service → `service_cible` → JWT `aud=service` → `postMessage` vers les origines déclarées → `/api/jetons/verifier` (démo) ou `/api/verify-token` (backend).
- Réserve : `is_service_authorized` laisse tout passer par défaut (`STRICT_SERVICE_AUTH=false`, et `set_service_authorization` n'est jamais appelé). L'e-mail est transmis à un partenaire sans consentement propre à ce partenaire.

---

## 5. Base de données

### D1 — Le rôle applicatif est propriétaire de tout — À améliorer

- **Fichiers** : `database/patroni/post_bootstrap.sh`, `database/migrations/04_role_applicatif.sql:42`
- `facein_app` est `NOSUPERUSER NOCREATEDB NOCREATEROLE` (**OK**), mais il est **propriétaire** de la base, du schéma `public` et de toutes les tables. Il peut donc faire `DROP`, `ALTER` et `TRUNCATE`. Ce ne sont pas des droits minimaux. La migration est bien sortie du dossier d'initialisation (**OK**).
- **Recommandation** : un rôle `facein_owner` pour les migrations, et un rôle `facein_app` avec `GRANT SELECT, INSERT, UPDATE, DELETE` et `USAGE` sur les séquences uniquement. Cela suppose D2.

### D2 — DDL exécuté par l'API — À améliorer

- `store.py:1239` : `CREATE TABLE IF NOT EXISTS tokens_revoques` à **chaque** révocation et **chaque** vérification de jeton. Cette table est absente de `01_schema.sql`. `_ensure_dashboard_schema` et `_ensure_partner_schema` recréent aussi des tables à l'exécution.
- **Recommandation** : ajouter `tokens_revoques` (avec un index sur `expires_at`) au schéma et à une migration, puis supprimer tout DDL de l'API.

### D3 — Migrations incohérentes — À améliorer

- `04_role_applicatif.sql:72` enregistre la version `006_role_applicatif`. `02_email_account.sql` et `03_partenaires.sql` ne sont jamais exécutés : le Dockerfile Patroni copie seulement `01_schema.sql`. Ils doublonnent les `INSERT` de 01. Il n'y a pas d'outil de migration (Alembic, sqitch ou dbmate).

### D4 — Tables mortes ou sans finalité — À améliorer

- `sessions` (avec `ip INET`, `geoloc`), `patterns_utilisateur`, `appareils_connus` et `tokens_par_service` : 0 usage dans `store.py`. `services` (avec `cle_publique NOT NULL`) fait doublon avec `partenaires`, et `autorisations_service` y fait référence. Des colonnes IP et géolocalisation prévues sans finalité posent un problème de minimisation RGPD : supprimer, ou documenter la finalité.

### D5 — RGPD : rétention et effacement — À améliorer

- **Effacement** : `DELETE /api/compte` est **bien conçu** : quorum de révocation d'abord, transaction, anonymisation de `journal_audit` et `evenements_authentification`, effacement local du vecteur et de la passkey. Mais **les nœuds conservent l'engagement** avec `statut="revoque"` dans `engagements.json`, sans limite (`nodes/node/store/engagements.py:168`). Or un engagement dérivé du biométrique est une donnée pseudonymisée.
- **Rétention** : aucune purge automatique de `evenements_authentification` (identifiant et motif en clair). Les nonces ne sont purgés que via `POST /api/admin/nonces/purge`. Le consentement n'est ni horodaté ni conservé côté serveur.
- **Recommandation** : vraie suppression sur les nœuds après propagation, avec une liste de révocation qui ne contient que des empreintes. Tâche de purge (par exemple 90 j pour les événements, nonces expirés toutes les heures). Table `consentements` (version CGU, date). Durées documentées dans `frontend/confidentialite.html`.

### D6 — Schéma et contraintes — **OK** (une réserve)

- Index partiel `idx_un_seul_engagement_actif`, `ON DELETE CASCADE` sur les tables personnelles, `CHECK` sur les statuts. Le schéma correspond à ce que l'API lit et écrit (hors `tokens_revoques`, voir D2).
- Réserve : `01_schema.sql` insère `novapay-demo` avec des origines `http://` **même en production**, alors que l'API saute cet ajout quand `FACEIN_ENV=production`.

---

## 6. Cohérence inter-composants

### K1 — Contrats — **OK**

- `client_api` ↔ API : `register {user_id, email, commitment}`, `nonce`, `authenticate {user_id, proof, public_signals, nonce, liveness, webauthn, service_cible}` et `partenaires` concordent. Partenaire : `facein_verify.py` / `server.py` ↔ `/verify-token {token, service_id}` → `{valid, user_id, email, service_id, expires_at, reason}` concordent.
- gRPC : `api/verification_pb2.py` et `nodes/node/verification_pb2.py` sont identiques. `grpcio==1.68.1` et `protobuf==5.29.5` des deux côtés. Code généré 5.28.1 : compatible (runtime ≥ code généré). Les deux Dockerfiles régénèrent les pb2.

### K2 — `frontend/` hors déploiement et désynchronisé — À améliorer

- NGINX sert `nginx/static/index.html` sur `/`. Le build Vite de `frontend/` n'est servi par aucun service. Voir I7 pour le contrat cassé.

### K3 — Doublon du service de la démo — À améliorer

- `api/main.py:339-340` monte `partner-demo` sur `/demo` **et** `/`, et NGINX le sert aussi : deux copies peuvent diverger. Supprimer ce montage dans l'API.

### K4 — `docker compose up` — Non exécuté intégralement

- `docker compose config` est **valide** pour le développement, le développement avec supervision, et la production (avec un `.env` factice tiré de `.env.example`, placé hors du dépôt).
- `up` n'a pas été lancé : le dépôt n'a ni `.env` ni `certs/nginx/` (le montage NGINX échouerait). Les créer aurait modifié le dépôt, ce que la consigne de lecture seule exclut. La CI exécute ce parcours (job « Docker — stack complète et authentification de bout en bout »).

### K5 — Supervision — **OK**

- Collecteur Zabbix natif plus `docker-proxy`, qui filtre bien : `GET` seulement, 3 routes, inspection débarrassée de `Config.Env`. Rôle `zabbix_monitor` en lecture seule (`pg_monitor`, `default_transaction_read_only`). Seule réserve : R3.

---

## 7. Qualité et CI

### Résultats des tests

| Suite | Résultat |
|---|---|
| `api/tests` + `api/services/test_store.py` (sans les tests crypto réels) | **301 passés**, 23 ignorés (PostgreSQL ou artefacts absents) |
| `nodes/node/tests` | **224 passés, 3 échecs** (`test_autorisation_clients.py`) |
| `client_api/tests/*.test.cjs` (Node 24) | **7/7 passés** |
| pyflakes | Propre (1 import inutilisé dans un test, 2 avertissements dans `lab_ia/`) |
| TODO / FIXME | Aucun |

### Q1 — Échecs des tests nœuds : défaut d'isolation — À améliorer

- **Fichier** : `nodes/node/tests/test_autorisation_clients.py:44`. La fixture `EngagementsStore()` sans chemin écrit dans `/app/data/engagements.json` (`DEFAULT_PERSISTENCE_PATH`). Quand ce chemin est inscriptible (conteneur root, image du nœud), l'état fuit d'un test à l'autre (`'ancien'` relu). Sur un runner GitHub, le chemin n'est pas inscriptible, d'où un vert trompeur. Lancés dans l'image du nœud, ces tests écriraient dans le vrai volume.
- **Correctif** : `EngagementsStore(persistence_file=str(tmp_path / "e.json"))`, et une fixture `autouse` qui fixe `ENGAGEMENTS_STORE_FILE` vers `tmp_path`.

### Q2 — Tests manquants sur les parcours critiques — À améliorer

- Inscription : échec du `POST` après `saveVector`, collision locale de `user_id` (I1).
- Connexion : délai de l'initiateur après consommation du nonce (C5), expiration à 60 s (C4).
- Réseau : en-têtes NGINX (CSP absente), chemins bloqués, isolation d'origine de la démo.
- Les tests JS `client_api/tests` ne sont **pas** lancés par `.github/workflows/ci.yml`. `frontend/` n'a aucun test.

### Q3 — Code mort et bruit — À améliorer

- `nodes/node/client_verification.py` (client de démonstration qui envoie une « preuve » non ZKP), `client_api/preview.html`, `api/services/test_store.py` (un test dans `services/`), les pb2 générés **et** commités, 187 fichiers `.claude/skills/` et `frontend/.opencode/` versionnés, `skills-lock.json`.

### Q4 — CI — **OK**

- Lint flake8 et shellcheck, compose (développement, supervision, production, et interdiction de `MOCK_ZKP` en production), circuit Circom, Groth16 réel, API, nœuds, supervision, pile Docker de bout en bout, audit des dépendances (informatif). Aucun job n'active de simulation ZKP positive.

---

## 8. Les 10 actions prioritaires

| # | Action | Réf. | Effort |
|---|---|---|---|
| 1 | **Inverser l'ordre de l'inscription** : `POST /register`, puis `saveVector` seulement après un 200 ; `add()` au lieu de `put()` ; nettoyage en cas d'échec | I1 | S |
| 2 | **Héberger localement** circomlibjs, MediaPipe, face-api et snarkjs, et ajouter une **CSP stricte** sur `/popup/` | R1 | M |
| 3 | **Séparer l'origine de la démo partenaire** et retirer la caméra de la démo | R2 | S |
| 4 | **Passkey avec vérification obligatoire** (au moins pour les partenaires) et **template chiffré** par une clé non extractible ; documenter ce que prouve le ZKP | C1, C9 | M-L |
| 5 | **Circuit** : contrôles de plage sur les composantes, sel dans l'engagement, artefacts reconstruits par la CI avec empreintes publiées, message de distance calculé en JS | C2, C6, C10 | M |
| 6 | **Délais** : délai gRPC de l'API supérieur à snarkjs plus le consensus, pas de bascule après un délai dépassé, nonce à 120 s, message « délai dépassé » | C4, C5 | S |
| 7 | **RGPD** : suppression réelle sur les nœuds, purge planifiée des événements et des nonces, consentement horodaté, e-mail confirmé (ou champ renommé) | D5, I2 | M |
| 8 | **Base de données** : séparer les rôles owner et app (DML seul), `tokens_revoques` dans le schéma, plus de DDL dans l'API, numérotation des migrations corrigée | D1, D2, D3 | M |
| 9 | **Durcissement réseau** : `:?` sur `JWT_SECRET_KEY`, `/api/health` restreint, autorisation gRPC sur `DemanderVote`, `DemanderNonce` et `VerifierPreuve`, proxy de supervision segmenté, `.dockerignore`, CA hors de OneDrive | R3-R6, R8 | M |
| 10 | **Tests et CI** : isolation `tmp_path` des tests nœuds, tests JS client dans la CI, tests des parcours d'échec (I1, C4, C5) et des règles NGINX | Q1, Q2 | S |

*Effort : S ≤ 1 j, M 2-4 j, L > 1 semaine.*
