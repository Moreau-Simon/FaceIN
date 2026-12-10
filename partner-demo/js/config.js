/**
 * config.js - Configuration de la démo partenaire (chargée avant
 * facein-connect.js). Fichier séparé : la CSP de NGINX (port 8443)
 * n'autorise aucun script en ligne.
 *
 * Servi par NGINX sur https://<hôte>:8443/demo/ : une origine DISTINCTE de
 * la pop-up FaceIN (https://<hôte>/popup/). La démo ne peut donc pas lire
 * les données de la pop-up (IndexedDB), et le jeton n'arrive que par
 * postMessage vers les origines déclarées. NGINX relaie /api/jetons/verifier
 * sur cette origine : le jeton est vérifié par POST /api/jetons/verifier.
 * Avec un backend partenaire (ex. server.py), définir PARTNER_API_URL : le
 * jeton est alors transmis à ce backend, qui appelle /api/verify-token.
 */
window.FACEIN_SERVICE_ID = "novapay-demo";
window.FACEIN_CLIENT_URL =
  window.location.port === "8443"
    ? `https://${window.location.hostname}/popup/`
    : new URL("/popup/", window.location.origin).href;
