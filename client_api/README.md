# FaceIN - Pop-up d'inscription et de connexion (`client_api/`)

Ce module est la **fenêtre FaceIN** qu'ouvre un site partenaire ayant intégré l'API FaceIN, lorsqu'un
utilisateur veut s'inscrire ou se connecter sur ce site. Elle réalise la capture biométrique, la preuve
ZKP et les appels à l'API Gateway, puis renvoie le jeton de session au site partenaire.

> Le site web de présentation de FaceIN (React) est dans `frontend/` ; `partner-demo/` est un exemple de
> site partenaire.

### Intégration avec l'API et les sites partenaires
- La pop-up est servie par NGINX sur `/popup/` et provisoirement à la racine.
  Elle utilise la même origine HTTPS que l'API ; configurez cette origine dans
  `WEBAUTHN_ORIGINS`. `CORS_ALLOWED_ORIGINS` n'est nécessaire que si l'API est
  appelée depuis une autre origine.
- L'adresse de l'API est définie par `API_BASE_URL` dans `js/config.js`.
- Le site partenaire ouvre la pop-up avec son identifiant : `?service=<identifiant>`
  (ex. `https://localhost/popup/?service=novapay-demo&mode=login`). La pop-up lit son nom et ses
  origines autorisées via `GET /api/partenaires/<identifiant>` ; un site non déclaré est refusé.
- Le nonce, les défis de vie, le challenge de passkey et le jeton sont alors **liés à ce site** :
  le jeton (audience = identifiant du site) n'est valable que pour lui.
- Après une connexion réussie, le jeton est transmis à la fenêtre qui a ouvert la pop-up
  (`window.opener.postMessage`), **uniquement** vers les origines déclarées par ce site ; aucune
  autre origine ne le reçoit.
- Le message envoyé est `{ type: "FACEIN_AUTH_SUCCESS", token, user_id, service }`.
- Le site vérifie ensuite le jeton depuis son serveur : `POST /api/jetons/verifier` avec
  `{"token": "...", "service": "<identifiant>"}` renvoie `{"valide", "user_id", "email", "expire_le"}`.
  Le format `POST /api/verify-token` (`{token, service_id}` → `{valid, user_id, email, ...}`)
  reste accepté ; le SDK `facein_verify.py` à la racine du dépôt l'utilise.
- Les sites partenaires sont déclarés dans la table `partenaires` (`database/01_schema.sql`),
  gérée par l'API admin (`GET`/`POST /api/admin/partners` avec `{ identifiant, nom, origines,
  actif }`, `DELETE /api/admin/partners/<identifiant>`). Le site de démonstration
  `novapay-demo` (`partner-demo/`) y est inséré par défaut.
- Sans `?service=`, la pop-up connecte à l'espace FaceIN : c'est seulement là que sont proposés
  l'ajout d'une passkey et la suppression du compte.

### Intégrer FaceIN sur un site partenaire

**1. Déclarer le site** (une fois, sur le serveur FaceIN, par l'API admin du port 9443) :

```bash
curl --cacert certs/ca.crt -X POST https://localhost:9443/api/admin/partners \
  -H "Authorization: Bearer $BACKOFFICE_ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"identifiant": "facein-web", "nom": "Maison Macaron",
       "origines": ["https://b2-gp25.kevinpecro.info"], "actif": true}'
```

L'identifiant (minuscules, chiffres, tirets) devient le paramètre `?service=` et l'audience
des jetons ; seules les origines listées reçoivent le jeton. Pris en compte sans redéploiement.

**2. Côté navigateur**, charger le SDK servi par FaceIN (`js/partner-sdk.js`) :

```html
<script src="https://<hôte FaceIN>/popup/js/partner-sdk.js"></script>
<script>
  const faceIn = new FaceInPartner({
    popupUrl: "https://<hôte FaceIN>/popup/",
    serviceId: "facein-web",
    verifyUrl: "/api/facein/verify-token", // route du backend du site partenaire
  });
  faceIn.listen(
    (resultat) => { if (resultat.valid) { /* session ouverte pour resultat.user_id */ } },
    (erreur) => console.error(erreur),
  );
  document.getElementById("connexion-facein").addEventListener("click", () => faceIn.open());
</script>
```

Le SDK ouvre la pop-up avec `?service=`, n'accepte que les messages de la pop-up qu'il a ouverte
et émis pour ce site, puis envoie `{ token, service_id }` à `verifyUrl`. Si la CSP du site
partenaire limite les scripts, elle doit autoriser l'origine FaceIN dans `script-src`.

**3. Côté serveur du partenaire**, `verifyUrl` fait vérifier le jeton par FaceIN
(`POST /api/verify-token`, par exemple avec `facein_verify.py`) et renvoie
`{ valid, user_id, ... }` au navigateur. La session ne s'ouvre qu'après cette réponse :
`user_id` dans le message de la pop-up n'est qu'une indication.

L'application s'exécute **intégralement dans le navigateur** en utilisant :
- **face-api.js** : Détection du visage et extraction du vecteur descripteur 128D du circuit ZKP.
- **MediaPipe Face Landmarker** : 468 points 3D + blendshapes + matrice de pose, utilisés
  uniquement pour le test de vie (aucune image n'est transmise).
- **snarkjs & circomlibjs** : Calcul de l'engagement Poseidon et génération de preuve Zero-Knowledge Proof (Groth16).
- **IndexedDB (`FaceInDB`, version 2)** : modèle facial de référence (vecteur et sel) **chiffré** en AES-GCM (`js/template-crypto.js`) sur l'appareil de l'utilisateur.

> 🔒 **Garantie de confidentialité :** Aucune image ni vecteur biométrique brut ne transite sur le réseau. À l'inscription, l'identifiant public, l'adresse e-mail, l'engagement cryptographique salé, le rapport de défis et la clé publique de la passkey sont envoyés à l'API (jamais le sel) ; l'e-mail et l'identifiant sont enregistrés en base. L'engagement est propagé aux nœuds. Lors de la connexion, l'API reçoit la preuve ZKP et le rapport de test de vie, jamais le visage ni son vecteur.

## Ce que l’API gère actuellement

L’API FastAPI est une passerelle vers le stockage PostgreSQL et les nœuds gRPC ;
elle ne reçoit ni l’image du visage ni le vecteur 128D.

- `POST /api/inscription/preparer` tire les défis de vie de l'inscription (liés à
  l'identifiant, HMAC) et les options de création de passkey.
- `POST /api/register` reçoit l'identifiant public, l'adresse e-mail, l'engagement
  Poseidon salé, le rapport des défis imposés et la passkey (obligatoire :
  `FACEIN_PASSKEY_OBLIGATOIRE`, toujours actif en production). L'identifiant et l'e-mail
  sont enregistrés dans `utilisateurs`, la passkey dans `cles_webauthn` (même
  transaction). L'engagement est propagé aux nœuds : **sans quorum (2 sur 3), le compte
  est annulé** (503) et rien ne reste en base. Un identifiant, un e-mail ou une passkey
  déjà utilisés sont refusés (409).
- `GET /api/nonce/{user_id}` demande un nonce à usage unique au réseau gRPC et renvoie
  les défis de vie signés pour cette session ainsi que les paramètres WebAuthn.
- `POST /api/authenticate` vérifie le rapport de défis, les signaux publics et la preuve
  ZKP, puis exige un quorum gRPC (2 nœuds sur 3) avant d’émettre un JWT. L'assertion
  de passkey est obligatoire : un compte sans passkey (ancien compte) doit être recréé.
- `POST /api/webauthn/register/options` et `/api/webauthn/register/verify` créent et
  vérifient une passkey, avec un JWT FaceIN requis.
- `DELETE /api/compte` exige le JWT, révoque l’engagement sur le réseau puis supprime
  les données serveur.
- `GET /api/health` rapporte l’état du stockage, du vérificateur ZKP et du quorum
  (sur le réseau interne). Via NGINX, le public ne reçoit que `{"statut": ...}`
  (`/api/health/statut`).

Le backend ne gère actuellement **ni mot de passe ni récupération de compte par e-mail**.
L’e-mail est stocké comme donnée de compte, mais la connexion utilise encore l’association
locale entre l’e-mail, l’identifiant public et le vecteur dans IndexedDB ; elle ne fonctionne
donc que sur l’appareil/navigateur où le compte a été créé. Le rapport de liveness est produit par le client :
l’API contrôle son association à la session et sa plausibilité, mais ne peut pas prouver
que la personne a réellement exécuté les gestes devant une caméra. Le stockage serveur est
configurable en mémoire (volatile) ou PostgreSQL ; Docker Compose active PostgreSQL.

Pour une base existante créée avant l’ajout de l’e-mail, appliquez les migrations manquantes
avec `docker compose exec pg-1 facein-migrer` (voir [database/README.md](../database/README.md)).
L’e-mail est déclaré par l’utilisateur et n’est pas confirmé : l’API le renvoie avec
`email_verifie: false`.

---

## 📁 Architecture des fichiers

```text
client_api/
├── index.html              # Page principale (onglets Inscription & Connexion, scanner, statut et journal)
├── preview.html            # Aperçu des huit états des champs et boutons (noindex, développement)
├── css/
│   ├── style.css           # Design system FaceIN : carte claire, scanner annulaire, mode compact
│   └── preview.css         # Styles de preview.html
├── js/
│   ├── early.js            # Classe .js posée avant le rendu (pas de script en ligne : CSP)
│   ├── config.js           # Constantes globales (URL API, seuil ZKP, MediaPipe, chemins)
│   ├── storage.js          # IndexedDB FaceInDB v2 : modèle chiffré, clé locale non extractible
│   ├── face-capture.js     # Flux webcam, face-api.js, capture multi-images cohérente (128D)
│   ├── template-crypto.js  # Chiffrement AES-GCM du modèle facial (clé PRF ou clé locale)
│   ├── zkp-engine.js       # Engagement Poseidon salé (circomlibjs) et preuve Groth16 (snarkjs)
│   ├── face-mesh.js        # Chargeur MediaPipe Face Landmarker (468 points 3D, blendshapes, pose)
│   ├── anti-spoof.js       # Analyse passive : texture/moiré, profondeur 3D, micro-mouvement
│   ├── liveness.js         # Défis actifs : clignement, rotations, sourire, tête haut/bas
│   ├── face-glyph.js       # Visage animé et consigne visuelle du défi en cours
│   ├── face-overlay.js     # Maillage facial superposé à l’aperçu caméra
│   ├── passkey.js          # Passkeys WebAuthn (création à l'inscription, extension PRF)
│   └── facein-core.js      # Orchestrateur liant l'UI, l'IA, la crypto et les appels API Gateway
├── models/                 # Modèles face-api.js et face_landmarker.task (MediaPipe)
├── circuit/                # Circuit compilé (distance.wasm, distance.zkey) et SHA256SUMS publiés par circuits/build.sh
├── vendor/                 # face-api, snarkjs, circomlibjs, MediaPipe et polices servis localement (voir vendor/README.md)
├── serve.py                # Serveur local avec en-têtes de cache adaptés au développement
├── tests/                  # Tests automatisés des défis de vie côté client
└── README.md               # Ce guide d'installation et d'exécution
```

---

## 🚀 Guide d'installation et démarrage

### 1. Télécharger les modèles face-api.js

L'application nécessite les modèles pré-entraînés pour la détection SSD MobileNet V1, les 68 points de repère faciaux, et l'extraction de descripteur de visage.

Placez-vous dans le dossier `client_api/models/` et téléchargez les 7 fichiers requis depuis le dépôt officiel :

```bash
cd client_api/models

# Base URL des poids officiels
BASE_URL="https://raw.githubusercontent.com/justadudewhohacks/face-api.js/master/weights"

# 1. ssdMobilenetv1
curl -O "$BASE_URL/ssd_mobilenetv1_model-weights_manifest.json"
curl -O "$BASE_URL/ssd_mobilenetv1_model-shard1"

# 2. faceLandmark68Net
curl -O "$BASE_URL/face_landmark_68_model-weights_manifest.json"
curl -O "$BASE_URL/face_landmark_68_model-shard1"

# 3. faceRecognitionNet
curl -O "$BASE_URL/face_recognition_model-weights_manifest.json"
curl -O "$BASE_URL/face_recognition_model-shard1"
curl -O "$BASE_URL/face_recognition_model-shard2"

cd ../..
```

---

### 1 bis. Télécharger le modèle MediaPipe du test de vie

Le test de vie utilise le modèle officiel `face_landmarker` (float16, environ 3,6 Mo),
servi **localement** par `client_api`, comme le runtime WASM/JS de MediaPipe
(`vendor/mediapipe`). La pop-up ne charge aucun script depuis un CDN : sa CSP
n'autorise que sa propre origine.

```bash
curl -L -o client_api/models/face_landmarker.task \
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task"
```

Vérifiez le chemin dans [js/config.js](js/config.js) : `FACE_MESH_MODEL` vaut
`./models/face_landmarker.task`. Le runtime est épinglé à la version `0.10.21`
(`FACE_MESH_VERSION`, `FACE_MESH_MODULE`, `FACE_MESH_WASM`).

---

### 2. Copier les fichiers du circuit ZKP

Après compilation du circuit Circom (Phase 2), copiez les artéfacts vers `client_api/circuit/` :

```bash
mkdir -p client_api/circuit
cp circuits/build/distance_js/distance.wasm client_api/circuit/
cp circuits/build/distance.zkey client_api/circuit/
```

Vérifiez que les chemins correspondent à ceux définis dans [js/config.js](js/config.js) :
- `WASM_PATH`: `./circuit/distance.wasm`
- `ZKEY_PATH`: `./circuit/distance.zkey`

---

### 3. Démarrer un serveur HTTP statique

Pour des raisons de sécurité du navigateur (`getUserMedia`, WebAssembly et requêtes CORS vers l'API), la page doit impérativement être servie via HTTP/HTTPS (l'ouverture directe en `file://` bloque la caméra et les Web Workers).

Vous pouvez utiliser n'importe quel serveur statique :

#### Avec Python 3 (recommandé) :
```bash
cd client_api
python3 serve.py 3000
```

`serve.py` ajoute `Cache-Control: no-cache, must-revalidate`. C'est important avec
Safari : `python -m http.server` n'envoie aucun en-tête de cache et le navigateur
peut continuer à exécuter une ancienne version de `face-capture.js` après une mise
à jour - l'ancien message d'erreur caméra réapparaît alors, sans bouton de relance.

Si vous utilisez Docker Compose, le service `client_api` lance déjà `serve.py`.
Après une modification de `docker-compose.yml`, recréez le conteneur :

```bash
docker compose up -d --force-recreate client_api
```

Lorsque vous modifiez un script de `js/`, changez aussi le suffixe `?v=` des
balises `<script>` dans `index.html` (et de `css/style.css`) : c'est la ceinture
et les bretelles pour les navigateurs qui auraient déjà mis l'ancienne page en
cache. Le journal technique affiche la version (`CONFIG.BUILD`) au démarrage,
ce qui permet de vérifier que le bon client est exécuté. Après le premier
chargement de cette version, un rechargement forcé peut rester nécessaire une
fois (`Cmd+Maj+R` sur Safari) si l'ancienne page était encore en mémoire.

Le client vérifie aussi au démarrage que `liveness.js`, `face-mesh.js`,
`anti-spoof.js`, `face-glyph.js` et `face-capture.js` exposent bien l'API
attendue. Si Safari a mélangé deux versions, il recharge une fois avec une URL
neuve ; si le cache persiste, le statut affiche une consigne explicite au lieu
d'un `TypeError` opaque.

#### Avec Node.js (npx serve) :
```bash
npx serve client_api -p 3000
```

---

### 4. Ouvrir dans le navigateur

1. Démarrez NGINX avec les certificats décrits dans [nginx/README.md](../nginx/README.md), puis ouvrez
   `https://localhost/popup/` (ou `https://localhost/` provisoirement).
2. Saisissez les informations requises et acceptez l’analyse avant le démarrage de la caméra.
   L’animation du visage indique que le scanner attend le clic sur **Créer un compte** ou
   **Se connecter**.
3. Au clic sur **Créer un compte**, FaceIN lance la demande caméra immédiatement, avant les
   vérifications locales asynchrones, afin que le navigateur puisse afficher son invite.
   Autorisez l'accès à la webcam lorsqu'il vous le demande. En cas de refus,
   le bouton **Réessayer la caméra** relance la demande sans recharger la page ; un message
   court indique quoi corriger dans le navigateur.
4. Vérifiez dans le **Journal d'activité** au bas de la page que la caméra et les bibliothèques sont correctement initialisées.

Pour une intégration partenaire, utilisez la fenêtre FaceIN ouverte par `window.open` : la
permission caméra est demandée pour l'origine FaceIN, pas pour celle du partenaire. Cette
origine doit être en HTTPS (ou `localhost` en développement). Si vous intégrez plutôt FaceIN
dans une `iframe`, le site partenaire doit aussi déléguer la caméra avec `allow="camera"` et
ne pas la bloquer dans son en-tête `Permissions-Policy`. Si aucune invite ne s'affiche après
un refus précédent, autorisez la caméra dans les réglages du navigateur pour l'origine FaceIN,
puis cliquez sur **Réessayer la caméra**.

---

## 🔄 Flux opérationnels

### Inscription (Tab "Inscription")
1. Saisissez votre identifiant / pseudo (ex : `alice_92`). Les règles sont annoncées
   immédiatement sous le champ : 3 à 64 caractères, lettres, chiffres, tirets et
   underscores uniquement. Le champ passe en rouge dès qu'une règle n'est pas respectée.
   Une **Adresse e-mail** valide est obligatoire. Elle est envoyée à l'API avec
   l'identifiant public et l'engagement, puis enregistrée côté serveur et dans l'`IndexedDB`
   locale pour retrouver le vecteur sur cet appareil.
2. Cochez la case de **consentement** à l'analyse du visage (aucune capture sans elle).
3. Cliquez sur **Créer un compte** ; la caméra ne démarre qu’après validation des deux
   champs et du consentement. Positionnez ensuite votre visage dans le cercle.
4. La vérification démarre :
   - `POST /api/inscription/preparer` renvoie les **défis imposés par le serveur** (liés à
     l'identifiant par HMAC) et les options de la passkey à créer.
   - Un premier descripteur est pris, puis les défis sont réalisés devant la caméra ; le
     rapport (gestes, horodatages, mesures `anti_spoof`) est vérifié par l'API.
   - **Capture multi-images** : 5 descripteurs cohérents sont moyennés ; plusieurs visages,
     une série instable ou un visage différent de celui du début des défis sont refusés.
   - **Passkey** : l'appareil crée une passkey (Windows Hello, Face ID…). Si
     l'authentificateur gère l'extension **PRF**, sa sortie devient la clé du modèle facial
     ; sinon une clé AES locale non extractible est générée.
   - Un **sel** aléatoire (248 bits) est tiré ; le descripteur, mis à l'échelle
     ($\times 10\,000$, chaque composante bornée à $[-16384, 16383]$), est condensé par un
     arbre Poseidon (8×Poseidon(16) → 2×Poseidon(4) → Poseidon(h2a, h2b, sel)).
   - `POST /api/register` reçoit `{ user_id, email, commitment, consentement,
     version_consentement, nonce_inscription, liveness, passkey }`.
   - Une fois le compte accepté seulement, le vecteur et le sel sont **chiffrés** (AES-GCM,
     identifiant en données associées) et enregistrés dans `FaceInDB` ; un refus ne laisse
     rien sur l'appareil.

### Connexion (Tab "Connexion")
1. Saisissez l'adresse e-mail utilisée à l'inscription sur ce même appareil.
2. Cliquez sur **Se connecter** :
   - L'adresse e-mail permet de retrouver localement l'identifiant public et le vecteur
     de référence dans IndexedDB. L'e-mail a déjà été envoyé et enregistré côté serveur
     lors de l'inscription ; il n'est pas renvoyé pendant la connexion.
   - Le client réclame un nonce anti-rejeu frais via `GET /api/nonce/{userId}`.
     La réponse contient aussi les **défis de vie** (dérivés du nonce par le serveur), leur
     jeton `defis_jeton` et les paramètres `webauthn` de la session.
   - **Trois défis distincts** sont tirés au sort parmi `blink`, `turn_left`, `turn_right`,
     `smile`, `look_up` et `look_down`. Le tirage sans remise garantit au moins un
     mouvement de tête. Chaque geste dispose de 12 secondes ; gauche/droite exige un
     mouvement stable suivi d'un retour de face et un relief estimé renforcé.
     Le navigateur mesure les gestes avec MediaPipe et produit le rapport ;
     le serveur vérifie son lien au nonce, son ordre et sa chronologie, mais ne peut pas
     prouver qu'un client modifié a réellement exécuté les gestes devant la caméra.
     L'analyse passive estime aussi le relief à partir des landmarks : ce n'est pas une
     mesure 3D matérielle. Un rejeu vidéo sophistiqué reste une limite.
   - La passkey du compte signe le challenge de session après vérification de
     l'utilisateur (Windows Hello, Face ID…) ; avec PRF, cette même vérification
     déverrouille le modèle facial chiffré (`js/passkey.js`, `js/template-crypto.js`).
   - Le moteur ZKP génère une preuve Groth16 prouvant que :
     1. La distance euclidienne au carré entre les deux vecteurs est $\le$ `seuilMax` (`16000000`, imposé par le serveur), chaque composante étant bornée.
     2. L'arbre Poseidon du vecteur de référence **et du sel privé** correspond exactement à l'engagement public.
     3. La preuve est liée au nonce de session (`nonceHi`, `nonceLo`).
     Ce que la preuve ne prouve pas : voir [`docs/SECURITE_PREUVE.md`](../docs/SECURITE_PREUVE.md).
   - La preuve, les signaux publics, le rapport de défis (avec `anti_spoof`) et
     l'assertion passkey sont envoyés via `POST /api/authenticate`.
   - Le réseau valide la preuve sans jamais avoir eu accès au visage ni aux vecteurs.
3. Après une connexion réussie, le bouton **Associer une passkey** permet d'ajouter une
   passkey supplémentaire au compte (le JWT de la session est exigé par l'API).
4. La suppression du compte se fait depuis **Mon espace** sur le site FaceIN (même origine,
   même base `FaceInDB`) : `DELETE /api/compte` révoque l'engagement sur les nœuds et supprime
   les données serveur, puis le modèle facial, la clé locale et le repère de passkey sont
   effacés de l'appareil, et la passkey est signalée au gestionnaire (voir ci-dessous).

### Compte supprimé ailleurs (backoffice, autre appareil)
Le modèle local d'un compte supprimé hors de cet appareil reste dans `FaceInDB`. Il est
effacé dès que l'API confirme que le compte n'existe plus :
- **Connexion** : `/api/authenticate` refuse avec le motif `Compte inexistant`. Le client
  efface le modèle, la clé locale et le repère de passkey, puis affiche « Ce compte n'existe
  plus… vous pouvez vous réinscrire ». Un compte **révoqué** (motif `Compte révoqué`) existe
  encore : ses données locales sont gardées et un message dédié s'affiche.
- **Inscription** : un modèle local portant le même pseudo ou le même e-mail ne bloque plus
  l'inscription. Si `/api/register` refuse (409), rien n'est touché. S'il accepte, aucun
  compte serveur ne porte ce pseudo ni cet e-mail : les modèles locaux qui les portent sont
  orphelins et sont effacés avant la sauvegarde du nouveau modèle.

Un site ne peut pas supprimer une passkey de l'appareil. Le client demande au gestionnaire
de passkeys de l'effacer avec `PublicKeyCredential.signalUnknownCredential` (WebAuthn Signal
API, Chrome et Edge récents). Sans cette prise en charge, le message invite l'utilisateur à
la retirer dans les réglages de son appareil.

### Test anti-photo et passkeys : garanties et limites
| Contrôle | Garantie côté serveur | Limite |
|---|---|---|
| Défis de vie (`liveness.js`, `face-mesh.js`) | Les défis sont imposés par le serveur, liés à l'utilisateur, au service et au nonce (HMAC) ; un rapport ne peut être ni rejoué, ni transposé à une autre session ; ordre, liste exacte et chronologie contrôlés ; un client sans module de liveness est refusé | Le rapport est produit par le navigateur : un client modifié peut le forger. Ce n'est **pas** une preuve d'exécution réelle devant la caméra |
| Défis d'inscription (`/api/inscription/preparer`) | Imposés et vérifiés par le serveur comme à la connexion (HMAC lié à l'identifiant, service distinct de la connexion) ; `/api/register` les exige | Même limite que les défis de connexion : rapport produit par le navigateur |
| Analyse passive (`anti-spoof.js`) | Le serveur exige un rapport `anti_spoof` et rejette certains scores incompatibles (frames insuffisantes, texture absente, écran probable, relief estimé faible) | Estimations monoculaires et scores fournis par le navigateur : ce n'est pas une preuve ni une vraie mesure 3D ; un client modifié peut les forger |
| Passkey WebAuthn (`passkey.js`) | Créée à l'inscription et exigée à chaque connexion ; signature après vérification locale de l'utilisateur, sur un challenge dérivé du nonce (usage unique) ; origine et compteur vérifiés | Prouve la présence de l'utilisateur sur l'appareil enregistré, pas que le visage capturé par FaceIN est le sien |
| Modèle chiffré (`template-crypto.js`) | Avec PRF, le modèle facial ne se déchiffre qu'après la vérification de l'utilisateur par la passkey ; une copie d'IndexedDB est illisible | Sans PRF, la clé locale est non extractible mais utilisable par un script exécuté dans la pop-up (d'où la CSP stricte) |

**Ce que l'analyse passive mesure localement :**
- **Texture / écran** : netteté, contraste, saturation, périodicité (moiré/grille) sur un
  canvas hors écran. Une photo imprimée ou un écran recapturé produisent souvent une
  grille périodique et des hautes lumières écrêtées.
- **Relief estimé** : résidu d'un ajustement affine des landmarks entre la pose neutre
  et les poses tournées ou inclinées. Ce signal monoculaire n'est pas une mesure 3D matérielle ; une surface
  plane suit presque parfaitement l'ajustement.
- **Mouvement vivant** : amplitude de pose par rapport au visage de face.
- **Continuité temporelle** : un visage réel ne se « téléporte » pas entre deux frames,
  ce qui complique l'échange de plusieurs photos pendant un défi.

Ces contrôles sont une **défense en profondeur** : ils rendent l'attaque par photo ou
rejeu simple nettement plus difficile, mais ne remplacent pas une attestation matérielle.
La garantie serveur forte reste la passkey WebAuthn. Aucune image ni aucun vecteur facial
n'est envoyé au serveur pour ces contrôles : seuls des scores agrégés et des alertes le sont.

---

## 🎨 Interface et accessibilité

La pop-up reprend le design system de `frontend/` (encre `#0a2540`, violet `#533afd`,
carte blanche, scanner annulaire cyan) pour rester cohérente avec le site FaceIN :
- carte compacte : deux colonnes dès **600 px** de large (scanner à gauche, formulaire à
  droite) ; en dessous, le scanner passe en ligne, puis s'empile sous **480 px** pour
  préserver la largeur des consignes dans une pop-up étroite ;
- aperçu caméra agrandi (jusqu'à 300 px sur grand écran, 148–196 px sous 480 px),
  avec un maillage 3D léger (`js/face-overlay.js`) : points et contours du visage dessinés
  sur un canvas aligné sur la vidéo, sans jamais lire ni transmettre l'image ;
- validation immédiate des champs : identifiant public (3 à 64 caractères, `[A-Za-z0-9_-]`)
  et adresse e-mail obligatoire (`nom@domaine.fr`) à l'inscription et à la connexion,
  avec `aria-invalid`, message d'erreur texte et
  focus automatique sur le premier champ invalide à la soumission ;
- onglets Inscription / Connexion avec navigation clavier (flèches gauche/droite),
  `aria-selected`, `tabIndex` et panneaux `role="tabpanel"` ;
- messages de statut en `role="status"` et `role="alert"` en cas d'échec ;
- refus caméra récupérable : un bouton **Réessayer la caméra** apparaît dans le scanner
  et relance `getUserMedia` ; les messages d'erreur sont courts et en français, le détail
  technique restant dans la console ;
- pendant un défi, le compteur affiche **Défi n sur 3** et un glyphe « Face ID »
  (`js/face-glyph.js`) montre le geste attendu : d'abord en grand au centre de la
  caméra (démonstration), puis dans une pastille sur le bord de l'anneau pour laisser
  voir les yeux et la bouche pendant l'exécution. La démonstration est rejouée à
  chaque défi ; la consigne textuelle reste toujours visible ;
- la version du client (`CONFIG.BUILD`) est écrite dans le journal technique au
  démarrage : elle permet de vérifier qu'un navigateur n'exécute pas une ancienne
  copie mise en cache ;
- boutons de 46 px de haut, focus visible, contrastes WCAG AA (audit Lighthouse : 100) ;
- conformité Hallmark : le CSS ouvre sur le stamp (`component`, `genre`, `theme`,
  critique pré-émission) ; `sloplint --scope component --render` ne relève aucun FAIL.
  Deux dérogations Reflex sont documentées dans le stamp : rythme optique 24b et
  absence de poster vidéo 28b. `preview.html` montre les huit états des champs et
  boutons (survol, focus, actif, désactivé, chargement, erreur, succès) ;
- `prefers-reduced-motion` : animations neutralisées, scanner statique mais lisible ;
- journal technique repliable, sans données biométriques.

## 🧪 Tests

Les tests serveur du test de vie ne nécessitent pas de caméra :

```bash
cd api
python -m pytest tests/test_liveness.py tests/test_gateway.py tests/test_webauthn.py -q
```

Ils couvrent la dérivation déterministe des défis, le rejeu, l'ordre, l'expiration,
l'obligation du rapport `anti_spoof`, les seuils de falsification et les défis verticaux.
