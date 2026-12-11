/**
 * facein-connect.js - Intégration réelle de FaceIN par le site partenaire NovaPay.
 *
 * Connexion sans pop-up, par redirection :
 * 1. Le bouton « Se connecter avec FaceIN » mène à la page Connexion de FaceIN
 *    avec l'identifiant du site (?service=novapay-demo), l'adresse de retour
 *    (?retour=) et une valeur aléatoire (?etat=) gardée dans sessionStorage.
 * 2. FaceIN réalise la connexion (ZKP, défis de vie, consensus des nœuds) puis
 *    revient sur ?retour=, uniquement si son origine a été déclarée par ce site
 *    auprès de FaceIN. Le jeton arrive dans le fragment (#facein_token=…), qui
 *    n'est ni envoyé aux serveurs ni recopié dans le Referer.
 * 3. Au retour, le site vérifie ?etat=, efface le fragment de la barre d'adresse,
 *    puis fait vérifier le jeton par l'API FaceIN (POST /api/jetons/verifier) :
 *    il n'est accepté que s'il est authentique, valide et émis pour ce site.
 *
 * Configuration lue dans js/config.js (window.FACEIN_SERVICE_ID,
 * window.FACEIN_CONNEXION_URL, window.PARTNER_API_URL).
 * - PARTNER_API_URL défini (backend partenaire, ex. partner-demo/server.py) :
 *   le navigateur transmet le jeton au backend du site, qui appelle l'API
 *   FaceIN (POST /api/verify-token). C'est le schéma d'une vraie intégration.
 * - sinon (démo servie par NGINX sur https://<hôte>:8443/demo/ ; NGINX y relaie
 *   /api/jetons/verifier) : le jeton est vérifié par POST /api/jetons/verifier.
 */
(function () {
  const FACEIN_CONNEXION_URL = window.FACEIN_CONNEXION_URL || new URL('/connexion', window.location.origin).href;
  const FACEIN_SERVICE = window.FACEIN_SERVICE_ID || 'novapay-demo';
  const PARTNER_API = window.PARTNER_API_URL || '';
  const FACEIN_API = '/api';
  const CLE_ETAT = 'facein:etat';

  function afficher(message, etat) {
    const zone = document.getElementById('facein-statut');
    if (!zone) return;
    zone.textContent = message;
    zone.dataset.etat = etat || 'info';
    zone.hidden = false;
  }

  function ouvrir() {
    const etat = crypto.randomUUID();
    sessionStorage.setItem(CLE_ETAT, etat);
    const retour = new URL(window.location.href);
    retour.hash = '';
    const url = new URL(FACEIN_CONNEXION_URL);
    url.searchParams.set('service', FACEIN_SERVICE);
    url.searchParams.set('mode', 'login');
    url.searchParams.set('retour', retour.toString());
    url.searchParams.set('etat', etat);
    afficher('Redirection vers FaceIN…', 'info');
    window.location.assign(url.toString());
  }

  // Renvoie { valide, user_id, email } quel que soit le chemin de vérification.
  async function verifierJeton(token) {
    if (PARTNER_API) {
      const reponse = await fetch(`${PARTNER_API}/verify-token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, service_id: FACEIN_SERVICE }),
      });
      const donnees = await reponse.json().catch(() => ({}));
      if (!reponse.ok && reponse.status !== 401) {
        throw new Error(donnees.reason || `HTTP ${reponse.status}`);
      }
      return { valide: donnees.valid === true, user_id: donnees.user_id, email: donnees.email };
    }
    const reponse = await fetch(`${FACEIN_API}/jetons/verifier`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, service: FACEIN_SERVICE }),
    });
    if (!reponse.ok) throw new Error(`HTTP ${reponse.status}`);
    return reponse.json();
  }

  // Retour de FaceIN : le jeton est dans le fragment de l'adresse.
  async function lireRetour() {
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    const token = fragment.get('facein_token');
    if (!token) return;
    // Le jeton ne reste ni dans la barre d'adresse ni dans l'historique.
    history.replaceState(null, '', window.location.pathname + window.location.search);
    const etatAttendu = sessionStorage.getItem(CLE_ETAT);
    sessionStorage.removeItem(CLE_ETAT);
    if (!etatAttendu || fragment.get('etat') !== etatAttendu || fragment.get('service') !== FACEIN_SERVICE) {
      afficher('Connexion refusée : réponse FaceIN inattendue.', 'erreur');
      return;
    }

    afficher('Vérification du jeton auprès de FaceIN…', 'info');
    try {
      const resultat = await verifierJeton(token);
      if (!resultat.valide) {
        afficher('Connexion refusée : jeton FaceIN invalide.', 'erreur');
        return;
      }
      const qui = resultat.email || resultat.user_id;
      afficher(`Connecté en tant que ${qui} (vérifié par FaceIN).`, 'succes');
      document.dispatchEvent(
        new CustomEvent('facein:authenticated', { detail: { user_id: resultat.user_id } })
      );
    } catch (err) {
      afficher(`Vérification impossible : ${err.message}`, 'erreur');
    }
  }

  window.FaceInConnect = { ouvrir };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', lireRetour);
  } else {
    lireRetour();
  }
})();
