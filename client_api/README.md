# FaceIN — Pop-up d'inscription et de connexion (`client_api/`)

Ce module est la **fenêtre FaceIN** qu'ouvre un site partenaire ayant intégré l'API FaceIN, lorsqu'un
utilisateur veut s'inscrire ou se connecter sur ce site. Elle réalise la capture biométrique, la preuve
ZKP et les appels à l'API Gateway, puis renvoie le jeton de session au site partenaire.

> Le site web de présentation de FaceIN (React) est dans `frontend/` ; `partner-demo/` est un exemple de
> site partenaire.

### Intégration avec l'API et les sites partenaires
- La pop-up est servie sur `http://localhost:3000` (service `client_api` de `docker-compose.yml`).
  Cette origine doit figurer dans `CORS_ALLOWED_ORIGINS` et `WEBAUTHN_ORIGINS` de l'API.
- L'adresse de l'API est définie par `API_BASE_URL` dans `js/config.js`.
- Le site partenaire ouvre la pop-up avec son identifiant : `?service=<identifiant>`
  (ex. `http://localhost:3000/?service=novapay-demo&mode=login`). La pop-up lit son nom et ses
  origines autorisées via `GET /api/partenaires/<identifiant>` ; un site non déclaré est refusé.
- Le nonce, les défis de vie, le challenge de passkey et le jeton sont alors **liés à ce site** :
  le jeton (audience = identifiant du site) n'est valable que pour lui.
- Après une connexion réussie, le jeton est transmis à la fenêtre qui a ouvert la pop-up
  (`window.opener.postMessage`), **uniquement** vers les origines déclarées par ce site ; aucune
  autre origine ne le reçoit.
- Le site vérifie ensuite le jeton depuis son serveur : `POST /api/jetons/verifier` avec
  `{"token": "...", "service": "<identifiant>"}` renvoie `{"valide", "user_id", "expire_le"}`.
- Les sites partenaires sont déclarés dans la table `partenaires` (`database/01_schema.sql`).
  Le site de démonstration `novapay-demo` (`partner-demo/`) y est inséré par défaut.
- Sans `?service=`, la pop-up connecte à l'espace FaceIN : c'est seulement là que sont proposés
  l'ajout d'une passkey et la suppression du compte.

L'application s'exécute **intégralement dans le navigateur** en utilisant :
- **face-api.js** : Détection du visage et extraction du vecteur descripteur 128D.
- **snarkjs & circomlibjs** : Calcul de l'engagement Poseidon et génération de preuve Zero-Knowledge Proof (Groth16).
- **IndexedDB (`FaceInDB`)** : Stockage chiffré/local du vecteur de référence sur l'appareil de l'utilisateur.

> 🔒 **Garantie de confidentialité :** Aucune image ni vecteur biométrique brut ne transite sur le réseau. Seul l'engagement cryptographique (lors de l'inscription) et la preuve mathématique ZKP (lors de la connexion) sont transmis aux nœuds du réseau.

---

## 📁 Architecture des fichiers

```text
client_api/
├── index.html              # Page principale (onglets Inscription & Connexion, affichage vidéo, statut et logs)
├── css/
│   └── style.css           # Thème sombre moderne et ergonomique
├── js/
│   ├── config.js           # Constantes globales (URL API, facteur d'échelle, seuil ZKP, chemins)
│   ├── storage.js          # Gestionnaire IndexedDB (sauvegarde locale du descripteur Float64Array)
│   ├── face-capture.js     # Gestion du flux vidéo webcam et modèles face-api.js
│   ├── zkp-engine.js       # Arbre Poseidon (circomlibjs) et générateur de preuve Groth16 (snarkjs)
│   ├── liveness.js         # Défis de vie (clignement, rotation, sourire)
│   ├── passkey.js          # Passkeys WebAuthn
│   └── facein-core.js      # Orchestrateur liant l'UI, l'IA, la crypto et les appels API Gateway
├── models/                 # Modèles de réseaux de neurones face-api.js
├── circuit/                # Fichiers compilés du circuit Circom (distance.wasm, distance.zkey)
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

#### Avec Python 3 :
```bash
cd client_api
python3 -m http.server 3000
```

#### Avec Node.js (npx serve) :
```bash
npx serve client_api -p 3000
```

---

### 4. Ouvrir dans le navigateur

1. Rendez-vous sur [http://localhost:3000](http://localhost:3000).
2. Autorisez l'accès à la webcam lorsque le navigateur vous le demande.
3. Vérifiez dans le **Journal d'activité** au bas de la page que la caméra et les bibliothèques sont correctement initialisées.

---

## 🔄 Flux opérationnels

### Inscription (Tab "Inscription")
1. Saisissez votre identifiant / pseudo (ex : `alice_92`).
2. Cochez la case de **consentement** à l'analyse du visage (aucune capture sans elle).
3. Positionnez votre visage dans l'ovale guide de la caméra.
4. Cliquez sur **S'inscrire** :
   - Le modèle face-api extrait le vecteur descripteur à 128 dimensions.
   - Le vecteur est sauvegardé localement dans `IndexedDB` sous la base `FaceInDB` (clé `alice_92`).
   - Le descripteur est mis à l'échelle ($\times 10\,000$) et condensé via un arbre Poseidon (8×Poseidon(16) → 2×Poseidon(4) → 1×Poseidon(2)).
   - L'engagement Poseidon public est transmis à l'API Gateway via `POST http://localhost:8000/api/register` avec `{ user_id, commitment }`.

### Connexion (Tab "Connexion")
1. Saisissez votre pseudo (doit correspondre à l'inscription).
2. Cliquez sur **Se connecter** :
   - Le vecteur de référence est extrait de l'IndexedDB locale.
   - Le client réclame un nonce anti-rejeu frais via `GET http://localhost:8000/api/nonce/{userId}`.
     La réponse contient aussi les **défis de vie** (dérivés du nonce par le serveur), leur
     jeton `defis_jeton` et les paramètres `webauthn` de la session.
   - Les défis sont exécutés devant la caméra (`js/liveness.js`) ; leur rapport (types et
     horodatages) est conservé. Le vecteur du jour n'est extrait qu'après les défis.
   - Si une passkey est associée au compte, l'appareil signe le challenge de session après
     vérification de l'utilisateur (Windows Hello, Face ID…) (`js/passkey.js`).
   - Le moteur ZKP génère une preuve Groth16 prouvant que :
     1. La distance euclidienne au carré entre les deux vecteurs est $\le$ `seuilMax` (`16000000`, imposé par le serveur).
     2. Le haché Poseidon du vecteur de référence correspond exactement à l'engagement public.
     3. La preuve est liée au nonce de session (`nonceHi`, `nonceLo`).
   - La preuve, les signaux publics, le rapport de défis et l'éventuelle assertion passkey sont
     envoyés via `POST http://localhost:8000/api/authenticate`.
   - Le réseau valide la preuve sans jamais avoir eu accès au visage ni aux vecteurs.
3. Après une connexion réussie, le bouton **Associer une passkey** permet d'ajouter une passkey
   au compte (le JWT de la session est exigé par l'API). Elle devient ensuite obligatoire à
   chaque connexion de ce compte.
4. Le bouton **Supprimer mon compte et mes données** exerce le droit à l'effacement :
   `DELETE /api/compte` révoque l'engagement sur les nœuds et supprime les données serveur, puis le
   vecteur facial est effacé de l'IndexedDB.

### Test de vie et passkeys : garanties et limites
| Contrôle | Garantie côté serveur | Limite |
|---|---|---|
| Défis de vie (`liveness.js`) | Les défis sont imposés par le serveur, liés à l'utilisateur, au service et au nonce (HMAC) ; un rapport ne peut être ni rejoué, ni transposé à une autre session ; ordre et chronologie contrôlés ; un client sans module de liveness est refusé | Le rapport est produit par le navigateur : un client modifié peut le forger. Ce n'est **pas** une preuve d'exécution réelle devant la caméra |
| Passkey WebAuthn (`passkey.js`) | Signature d'un authentificateur enregistré, après vérification locale de l'utilisateur, sur un challenge dérivé du nonce (usage unique) ; origine et compteur vérifiés | Prouve la présence de l'utilisateur sur l'appareil enregistré, pas que le visage capturé par FaceIN est le sien |

Aucune image ni aucun vecteur facial n'est envoyé au serveur pour ces contrôles.
