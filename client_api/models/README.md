# Modèles du client FaceIN

Ce dossier contient les modèles chargés localement par `client_api`.

- `face_landmarker.task` : modèle MediaPipe Face Landmarker utilisé par le test
  de vie pour estimer les points du visage, les blendshapes et la pose.
- Les fichiers face-api.js (manifestes et shards SSD MobileNet, landmarks 68
  points et reconnaissance faciale) sont à télécharger selon les instructions
  de [`../README.md`](../README.md).

Le modèle MediaPipe est déjà présent dans le dépôt. Le runtime JavaScript/WASM
est chargé depuis le CDN configuré dans `js/config.js`; les images de la caméra
restent traitées dans le navigateur et ne sont pas envoyées au CDN ni à l’API.
