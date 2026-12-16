/**
 * config.js - Configuration de la démo partenaire (chargée avant
 * facein-connect.js). Fichier séparé : la CSP de NGINX (port 8443)
 * n'autorise aucun script en ligne.
 *
 * Servi par NGINX sur https://<hôte>:8443/demo/ : une origine DISTINCTE du
 * site FaceIN (https://<hôte>/). La connexion se fait par redirection vers la
 * page Connexion de FaceIN, qui revient ici avec le jeton (fragment #), et
 * seulement si cette origine est déclarée pour le service. NGINX relaie
 * /api/jetons/verifier sur cette origine. Avec un backend partenaire (ex.
 * server.py), définir PARTNER_API_URL : le jeton est transmis à ce backend,
 * qui appelle /api/verify-token.
 */
window.FACEIN_SERVICE_ID = "novapay-demo";
window.FACEIN_CONNEXION_URL =
  window.location.port === "8443"
    ? `https://${window.location.hostname}/connexion`
    : new URL("/connexion", window.location.origin).href;
