/**
 * app.js - Pont FaceIN côté site partenaire (NovaPay).
 *
 * Flux réel :
 * 1. Le bouton ouvre la popup client FaceIN (onglet Connexion) avec
 *    ?service_id=... pour lier le jeton à ce service.
 * 2. La popup réalise le ZKP/liveness puis renvoie un message postMessage :
 *    { type: "FACEIN_AUTH_SUCCESS", token, user_id, service_id }.
 * 3. Ce code vérifie l'origine puis appelle le backend partenaire
 *    /api/partner/verify-token. Le backend transmet le jeton à l'API FaceIN
 *    (/api/verify-token), qui valide signature, audience, révocation et droits.
 *
 * Aucun secret n'est mis dans le navigateur : la validation finale est serveur.
 */
document.addEventListener('DOMContentLoaded', () => {
  const $ = id => document.getElementById(id);
  const btnOpen = $('btn-open-facein');
  const statusEl = $('modal-status-text');
  const titleEl = $('fi-title');
  const modal = $('facein-modal');
  const box = modal.querySelector('.fi-modal');
  const backdrop = modal.querySelector('.fi-backdrop');
  const errorEl = $('camera-error');
  const errorDetail = $('camera-error-detail');
  const skeleton = $('camera-skeleton');

  const SERVICE_ID = window.FACEIN_SERVICE_ID || 'novapay-demo';
  const FACEIN_CLIENT_URL = window.FACEIN_CLIENT_URL || 'http://localhost:3000';
  const PARTNER_API = window.PARTNER_API_URL || 'http://localhost:8000/api/partner';
  const faceinOrigin = new URL(FACEIN_CLIENT_URL).origin;
  let popup = null;
  let watchPopup = null;

  function setUi(text, detail) {
    if (statusEl) statusEl.textContent = text;
    if (detail && errorDetail) {
      errorEl.classList.remove('hidden');
      skeleton.classList.add('hidden');
      errorDetail.textContent = detail;
    }
  }

  function openModal() {
    modal.classList.add('active');
    modal.setAttribute('aria-hidden', 'false');
    skeleton.classList.remove('hidden');
    errorEl.classList.add('hidden');
    gsap.fromTo(backdrop, { opacity: 0 }, { opacity: 1, duration: 0.25 });
    gsap.fromTo(box, { scale: 0.96, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.4, ease: 'power2.out' });
    $('btn-close-modal').focus();
  }

  function closeModal() {
    if (watchPopup) { clearInterval(watchPopup); watchPopup = null; }
    if (popup && !popup.closed) popup.close();
    gsap.to(box, { scale: 0.96, opacity: 0, duration: 0.2, ease: 'power2.in' });
    gsap.to(backdrop, {
      opacity: 0, duration: 0.2,
      onComplete: () => {
        modal.classList.remove('active');
        modal.setAttribute('aria-hidden', 'true');
        btnOpen.focus();
      }
    });
  }

  async function verifierJeton(token) {
    setUi('Jeton reçu • vérification serveur…');
    const response = await fetch(`${PARTNER_API}/verify-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, service_id: SERVICE_ID })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.valid) {
      throw new Error(data.reason || data.detail || `Vérification refusée (HTTP ${response.status}).`);
    }
    return data;
  }

  async function onFaceInMessage(event) {
    if (event.origin !== faceinOrigin) return;
    if (event.source !== popup) return;
    const data = event.data || {};
    if (data.type !== 'FACEIN_AUTH_SUCCESS' || !data.token) return;

    try {
      const result = await verifierJeton(data.token);
      setUi(`Connecté en tant que ${result.user_id} • jeton vérifié`, '');
      titleEl.textContent = 'Connexion FaceIN confirmée';
      document.dispatchEvent(new CustomEvent('facein:authenticated', { detail: result }));
      window.setTimeout(closeModal, 1200);
    } catch (err) {
      setUi('Échec de vérification du jeton', err.message || String(err));
    }
  }

  function openPopup() {
    const url = new URL(FACEIN_CLIENT_URL);
    url.searchParams.set('service_id', SERVICE_ID);
    url.searchParams.set('origin', window.location.origin);

    openModal();
    setUi('Ouverture de la popup FaceIN…');

    popup = window.open(url.toString(), 'facein-auth', 'popup=yes,width=520,height=760');
    if (!popup) {
      setUi('Popup bloquée', 'Autorisez les popups pour ce site, puis réessayez.');
      return;
    }

    setUi('En attente de la validation FaceIN…');
    if (watchPopup) clearInterval(watchPopup);
    watchPopup = setInterval(() => {
      if (popup && popup.closed) {
        clearInterval(watchPopup);
        watchPopup = null;
        if (statusEl && statusEl.textContent.startsWith('En attente')) {
          setUi('Fenêtre FaceIN fermée avant la fin.');
        }
      }
    }, 500);
  }

  window.addEventListener('message', onFaceInMessage);
  btnOpen.addEventListener('click', openPopup);
  $('btn-close-modal').addEventListener('click', closeModal);
  backdrop.addEventListener('click', closeModal);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
  const sim = $('btn-simulate-step');
  if (sim) sim.style.display = 'none';
  const retry = $('btn-retry-camera');
  if (retry) retry.style.display = 'none';
});
