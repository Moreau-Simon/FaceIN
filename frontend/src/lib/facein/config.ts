/**
 * Configuration du parcours biométrique FaceIN.
 * Reprise de `fronted_api/js/config.js` (branche capture_camera_photo).
 */
const base = import.meta.env.BASE_URL.endsWith("/")
  ? import.meta.env.BASE_URL
  : `${import.meta.env.BASE_URL}/`;

export const FACEIN_CONFIG = {
  /** URL de base de l'API Gateway FaceIN (surchargeable avec VITE_FACEIN_API_URL). */
  apiBaseUrl: (import.meta.env.VITE_FACEIN_API_URL as string | undefined) ?? "http://localhost:8000/api",
  /** Conversion des descripteurs flottants (-1..1) en entiers pour le circuit Circom. */
  scaleFactor: 10000,
  /** Distance euclidienne au carré maximale : (0.40 × 10 000)². */
  distanceThreshold: 16000000,
  wasmPath: `${base}facein/circuit/distance.wasm`,
  zkeyPath: `${base}facein/circuit/distance.zkey`,
  modelsPath: `${base}facein/models`,
} as const;

/** Bibliothèques chargées à la demande, aux mêmes versions que la branche capture_camera_photo. */
export const VENDOR_URLS = {
  faceApi: "https://cdn.jsdelivr.net/npm/face-api.js@0.22.2/dist/face-api.min.js",
  snarkjs: "https://cdn.jsdelivr.net/npm/snarkjs@0.7.4/build/snarkjs.min.js",
  circomlibjs: "https://cdn.jsdelivr.net/npm/circomlibjs@0.1.7/+esm",
} as const;
