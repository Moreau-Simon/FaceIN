/**
 * app.js - Branchement du bouton « Se connecter avec FaceIN ».
 *
 * Le site partenaire n'ouvre jamais la caméra : le bouton mène à la page
 * Connexion FaceIN (js/facein-connect.js), seule habilitée à voir le visage, sur une
 * origine distincte de ce site.
 */
document.addEventListener('DOMContentLoaded', () => {
  const bouton = document.getElementById('btn-open-facein');
  if (bouton) bouton.addEventListener('click', () => window.FaceInConnect.ouvrir());

  // Formulaire classique factice : il ne s'envoie jamais (gestionnaires ici
  // plutôt qu'en ligne, interdits par la CSP).
  const formulaire = document.querySelector('.legacy-form');
  if (formulaire) formulaire.addEventListener('submit', (evenement) => evenement.preventDefault());

  document.querySelectorAll('img.brand-logo').forEach((logo) => {
    logo.addEventListener('error', () => { logo.hidden = true; });
  });
});
