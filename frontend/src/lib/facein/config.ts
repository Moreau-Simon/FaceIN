/**
 * Configuration du parcours biométrique FaceIN.
 * Reprise de `fronted_api/js/config.js` (branche capture_camera_photo).
 */
const base = import.meta.env.BASE_URL.endsWith("/")
  ? import.meta.env.BASE_URL
  : `${import.meta.env.BASE_URL}/`;

export const FACEIN_CONFIG = {
  /** URL de base de l'API Gateway FaceIN (surchargeable avec VITE_FACEIN_API_URL).
   *  Par défaut, même origine : NGINX en production, proxy Vite en développement. */
  apiBaseUrl: (import.meta.env.VITE_FACEIN_API_URL as string | undefined) || "/api",
  /** Conversion des descripteurs flottants (-1..1) en entiers pour le circuit Circom. */
  scaleFactor: 10000,
  /** Distance euclidienne au carré maximale : (0.40 × 10 000)². */
  distanceThreshold: 16000000,
  wasmPath: `${base}facein/circuit/distance.wasm`,
  zkeyPath: `${base}facein/circuit/distance.zkey`,
  modelsPath: `${base}facein/models`,
} as const;

// Les bibliothèques tierces (face-api, snarkjs, circomlibjs) ne viennent pas d'un CDN :
// vendor.ts charge les copies locales de client_api/vendor, ce qu'exige la CSP « script-src 'self' ».
