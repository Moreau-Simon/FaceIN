# Bibliothèques tierces de la pop-up

La pop-up manipule la caméra et le vecteur facial : elle ne charge **aucun
script depuis un CDN**. Toutes les dépendances sont servies depuis cette
origine, ce qui permet la politique `Content-Security-Policy` stricte posée par
NGINX sur `/popup/` (`script-src 'self'`, sans `unsafe-inline` ni
`unsafe-eval`).

`SHA384SUMS` contient l'empreinte de chaque fichier. Le test
`client_api/tests/vendor-integrity.test.cjs` (exécuté en CI) vérifie ces
empreintes et l'absence d'URL externe dans la pop-up.

| Dossier | Paquet npm | Version | Licence | Fichier d'origine |
|---|---|---|---|---|
| `face-api/` | `face-api.js` | 0.22.2 | MIT | `dist/face-api.min.js` |
| `snarkjs/` | `snarkjs` | 0.7.4 | GPL-3.0 | `build/snarkjs.min.js` |
| `circomlibjs/` | `circomlibjs` (+ `ffjavascript` 0.2.63) | 0.1.7 | GPL-3.0 | `src/poseidon_wasm.js`, empaqueté (voir ci-dessous) |
| `mediapipe/` | `@mediapipe/tasks-vision` | 0.10.21 | Apache-2.0 | `vision_bundle.mjs` (sans la ligne `sourceMappingURL`) et `wasm/` |
| `fonts/` | `@fontsource/familjen-grotesk`, `ibm-plex-sans`, `jetbrains-mono` | 5.3.0 | OFL-1.1 | `files/*-latin-<graisse>-normal.woff2` |

`face-api.min.js` et `snarkjs.min.js` sont identiques octet pour octet aux
fichiers de jsDelivr que `index.html` épinglait par SRI : les empreintes sont
les mêmes.

## Reconstruire

```sh
npm install --ignore-scripts face-api.js@0.22.2 snarkjs@0.7.4 \
  circomlibjs@0.1.7 @mediapipe/tasks-vision@0.10.21 esbuild@0.24 \
  @fontsource/familjen-grotesk@5.3.0 @fontsource/ibm-plex-sans@5.3.0 \
  @fontsource/jetbrains-mono@5.3.0
node node_modules/esbuild/install.js

# circomlibjs : seul buildPoseidon est utilisé (zkp-engine.js). Le point
# d'entrée complet tire des modules Node (buffer, events) inutiles ici.
echo 'export { buildPoseidon } from "./node_modules/circomlibjs/src/poseidon_wasm.js";' > entry.js
npx esbuild entry.js --bundle --minify --format=iife --global-name=circomlibjs \
  --platform=browser --target=es2020 --legal-comments=eof \
  --outfile=circomlibjs-poseidon.min.js
```

Le bundle `circomlibjs` a été vérifié contre la bibliothèque de référence :
`Poseidon(1, 2) = 7853200120776062878684798364095072458815029376092732009249414926327459813530`.

Après toute mise à jour, régénérer `SHA384SUMS` depuis ce dossier :

```sh
find . -type f ! -name 'LICENSE*' ! -name SHA384SUMS ! -name '*.md' | sed 's|^\./||' | sort |
  while read f; do printf "sha384-%s  %s\n" "$(openssl dgst -sha384 -binary "$f" | openssl base64 -A)" "$f"; done > SHA384SUMS
```

puis mettre à jour les attributs `integrity` de `index.html`.

## Site React

Le parcours biométrique du site React (`frontend/src/features/connection`,
inactif pour l'instant) charge ces bibliothèques depuis `/facein/vendor/`
(`frontend/src/lib/facein/vendor.ts`, avec les empreintes de `SHA384SUMS`).
Le jour où il est activé : copier `face-api/`, `snarkjs/`, `circomlibjs/` et
`mediapipe/` dans `frontend/public/facein/vendor/` avec leurs lignes de
`SHA384SUMS`, et ajouter `frontend/public/facein/vendor/** -text -diff` à
`.gitattributes`. La CSP du site (server 443 de NGINX) n'autorise aucun CDN.
