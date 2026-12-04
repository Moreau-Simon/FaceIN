/**
 * facein-connect.js - Intégration réelle de FaceIN par le site partenaire NovaPay.
 *
 * 1. Le bouton « Se connecter avec FaceIN » ouvre la pop-up FaceIN avec
 *    l'identifiant du site (?service=novapay-demo).
 * 2. La pop-up réalise inscription/connexion (ZKP, défis de vie, consensus des
 *    nœuds) puis envoie le jeton par postMessage, uniquement aux origines que ce
 *    site a déclarées auprès de FaceIN.
 * 3. Le site n'accepte que les messages venant de l'origine de la pop-up, puis
 *    fait vérifier le jeton par l'API FaceIN (POST /api/jetons/verifier) : le
 *    jeton n'est accepté que s'il est authentique, valide et émis pour ce site.
 *
 * Dans une vraie intégration, l'étape 3 se fait côté serveur du partenaire
 * (le navigateur transmet le jeton à son backend, qui appelle l'API FaceIN).
 * Ici, la démo est servie par l'API FaceIN elle-même (même origine).
 */
(function () {
  const FACEIN_POPUP_URL = 'http://localhost:3000/';
  const FACEIN_SERVICE = 'novapay-demo';
  const FACEIN_API = '/api';

  const ORIGINE_POPUP = new URL(FACEIN_POPUP_URL).origin;
  let fenetre = null;

  function afficher(message, etat) {
    const zone = document.getElementById('facein-statut');
    if (!zone) return;
    zone.textContent = message;
    zone.dataset.etat = etat || 'info';
    zone.hidden = false;
  }

  function ouvrir() {
    const url = new URL(FACEIN_POPUP_URL);
    url.searchParams.set('service', FACEIN_SERVICE);
    url.searchParams.set('mode', 'login');
    fenetre = window.open(url.toString(), 'facein', 'width=560,height=820');
    if (!fenetre) {
      afficher("La fenêtre FaceIN a été bloquée par le navigateur : autorisez les pop-ups pour ce site.", 'erreur');
      return;
    }
    afficher('Identification en cours dans la fenêtre FaceIN…', 'info');
  }

  async function verifierJeton(token) {
    const reponse = await fetch(`${FACEIN_API}/jetons/verifier`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, service: FACEIN_SERVICE }),
    });
    if (!reponse.ok) throw new Error(`HTTP ${reponse.status}`);
    return reponse.json();
  }

  window.addEventListener('message', async (event) => {
    // Seule la pop-up FaceIN peut annoncer une connexion
    if (event.origin !== ORIGINE_POPUP) return;
    if (fenetre && event.source !== fenetre) return;
    const donnees = event.data;
    if (!donnees || donnees.type !== 'FACEIN_AUTH_SUCCESS' || typeof donnees.token !== 'string') return;
    if (donnees.service !== FACEIN_SERVICE) return;

    afficher('Vérification du jeton auprès de FaceIN…', 'info');
    try {
      const resultat = await verifierJeton(donnees.token);
      if (!resultat.valide) {
        afficher('Connexion refusée : jeton FaceIN invalide.', 'erreur');
        return;
      }
      afficher(`Connecté en tant que ${resultat.user_id} (vérifié par FaceIN).`, 'succes');
      document.dispatchEvent(
        new CustomEvent('facein:authenticated', { detail: { user_id: resultat.user_id } })
      );
    } catch (err) {
      afficher(`Vérification impossible : ${err.message}`, 'erreur');
    }
  });

  window.FaceInConnect = { ouvrir };
})();
