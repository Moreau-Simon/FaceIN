/**
 * FaceIn - Configuration Frontend
 * Centralisation des constantes et paramètres de l'application
 */
const CONFIG = {
  // Version du client : elle est journalisée au démarrage pour distinguer
  // une ancienne copie mise en cache d'une version à jour (Safari notamment).
  BUILD: "2026.12.04-02",

  // URL de base de l'API Gateway FaceIn
  API_BASE_URL: "http://localhost:8000/api",

  // Service destinataire du jeton JWT (claim "aud"). Doit être déclaré et
  // actif dans le registre `partenaires` (API admin) et, si
  // STRICT_SERVICE_AUTH=true, autorisé pour l'utilisateur.
  SERVICE_CIBLE: "facein-web",

  // Repli local (API indisponible) : services acceptés en développement.
  // En fonctionnement normal, la liste vient de GET /api/partners/config,
  // alimentée par le registre `partenaires` en base.
  SERVICES_AUTORISES: ["facein-web", "novapay-demo"],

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
  // Le modèle .task est servi localement (aucune image n'est envoyée).
  // Le runtime WASM et l'API sont chargés depuis le CDN, comme face-api.js.
  FACE_MESH_VERSION: "0.10.21",
  FACE_MESH_CDN:
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/+esm",
  FACE_MESH_WASM:
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm",
  FACE_MESH_MODEL: "./models/face_landmarker.task",
  FACE_MESH_FPS: 12,

  // Durée de la démonstration du geste, affichée en grand au centre de la
  // caméra avant de rejoindre la pastille (une fois par défi).
  GLYPH_DEMO_MS: 1800,

  // L'inscription exécute elle aussi trois défis localement (contrôle de
  // qualité anti-photo). La vérification serveur reste celle de /authenticate.
  // Mettre à false uniquement pour un environnement de test sans webcam.
  LIVENESS_ON_REGISTER: true,

  // Origines des sites partenaires autorisés à recevoir le jeton de session
  // quand ils ouvrent FaceIN en popup. Aucune autre origine ne le reçoit.
  ORIGINES_PARTENAIRES: ["http://localhost:3001", "http://127.0.0.1:3001", "http://localhost:8000", "http://127.0.0.1:8000"],
};

// Exposition sur l'objet global window pour les autres modules
window.CONFIG = CONFIG;
