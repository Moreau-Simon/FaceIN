/**
 * FaceIn - Configuration Frontend
 * Centralisation des constantes et paramètres de l'application
 */
const CONFIG = {
  // Version du client : elle est journalisée au démarrage pour distinguer
  // une ancienne copie mise en cache d'une version à jour (Safari notamment).
  BUILD: "2026.12.05-03",

  // Version du texte de consentement de l'inscription (case « J'accepte… »).
  // À changer avec ce texte ; doit rester connue de l'API (models.py).
  CONSENT_VERSION: "2026-12-05",

  // URL de base de l'API Gateway FaceIn
  API_BASE_URL: "/api",

  // Site partenaire : il n'est pas fixé ici. La pop-up le lit dans l'URL
  // (?service=<identifiant>) et le fait confirmer par l'API ; sans ce
  // paramètre, la connexion concerne l'espace FaceIN (audience par défaut).

  // Facteur d'échelle pour convertir les descripteurs flottants face-api.js (-1..1) en entiers Circom
  SCALE_FACTOR: 10000,

  // Seuil de distance euclidienne au carré dans l'espace mis à l'échelle.
  // 0.40 : une photo de l'utilisateur teste à 0.4587 (REJETÉE), les visages
  // réels à 0.29-0.32 (ACCEPTÉS). L'ancien 0.6 laissait passer la photo.
  DISTANCE_THRESHOLD: 16000000, // = (0.40 * 10000)^2

  // Chemins vers les fichiers compilés du circuit ZKP
  WASM_PATH: "./circuit/distance.wasm",
  ZKEY_PATH: "./circuit/distance.zkey",

  // Chemin vers les modèles pré-entraînés face-api.js
  MODELS_PATH: "./models",

  // --- Test de vie MediaPipe (468 points 3D + blendshapes) ---
  // Modèle, module et runtime WASM servis localement (vendor/mediapipe) :
  // aucune image n'est envoyée et aucun script ne vient d'un CDN.
  FACE_MESH_VERSION: "0.10.21",
  FACE_MESH_MODULE: "./vendor/mediapipe/vision_bundle.mjs",
  FACE_MESH_WASM: "./vendor/mediapipe/wasm",
  FACE_MESH_MODEL: "./models/face_landmarker.task",
  FACE_MESH_FPS: 12,

  // Durée de la démonstration du geste, affichée en grand au centre de la
  // caméra avant de rejoindre la pastille (une fois par défi).
  GLYPH_DEMO_MS: 1800,

  // L'inscription exécute elle aussi trois défis localement (contrôle de
  // qualité anti-photo). La vérification serveur reste celle de /authenticate.
  // Mettre à false uniquement pour un environnement de test sans webcam.
  LIVENESS_ON_REGISTER: true,

  // Les origines autorisées à recevoir le jeton ne sont pas fixées ici : elles
  // sont déclarées par chaque site partenaire auprès de l'API
  // (GET /api/partenaires/{identifiant}, lu au chargement avec ?service=).
};

// Exposition sur l'objet global window pour les autres modules
window.CONFIG = CONFIG;
