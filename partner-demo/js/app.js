/**
 * app.js - Branchement du bouton « Se connecter avec FaceIN ».
 *
 * Le site partenaire n'ouvre jamais la caméra : le bouton ouvre la pop-up
 * FaceIN (js/facein-connect.js), seule habilitée à voir le visage, sur une
 * origine distincte de ce site.
 */
document.addEventListener('DOMContentLoaded', () => {
  const bouton = document.getElementById('btn-open-facein');
  if (bouton) bouton.addEventListener('click', () => window.FaceInConnect.ouvrir());
});
