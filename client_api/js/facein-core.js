/**
 * FaceIn - Orchestrateur Principal (Core)
 * Coordonne la capture biométrique, la persistance locale IndexedDB,
 * la génération de preuve ZKP et la communication avec l'API Gateway.
 */

// Mêmes règles que l'API (USER_ID_REGEX dans api/models.py) : la validation
// locale peut donc annoncer l'erreur avant l'appel réseau.
const REGEX_IDENTIFIANT = /^[A-Za-z0-9_-]{3,64}$/;
const REGEX_EMAIL = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;

// Motifs de refus de /api/authenticate (RAISON_COMPTE_* dans api/routes/authenticate.py)
const RAISON_COMPTE_INEXISTANT = "Compte inexistant";
const RAISON_COMPTE_REVOQUE = "Compte révoqué";

/**
 * Valide un identifiant public et renvoie un message actionnable.
 * @param {string} valeur
 * @returns {{ok: boolean, message: string}}
 */
function validerIdentifiant(valeur) {
    const identifiant = String(valeur ?? '').trim();
    if (!identifiant) {
        return { ok: false, message: 'Choisissez un identifiant (3 à 64 caractères).' };
    }
    if (identifiant.length < 3) {
        return { ok: false, message: 'Identifiant trop court : 3 caractères minimum.' };
    }
    if (identifiant.length > 64) {
        return { ok: false, message: 'Identifiant trop long : 64 caractères maximum.' };
    }
    if (!REGEX_IDENTIFIANT.test(identifiant)) {
        return {
            ok: false,
            message: 'Identifiant invalide : lettres, chiffres, tirets et underscores uniquement.',
        };
    }
    return { ok: true, message: '' };
}

/**
 * Valide une adresse e-mail obligatoire.
 * @param {string} valeur
 * @returns {{ok: boolean, message: string}}
 */
function validerEmail(valeur) {
    const email = String(valeur ?? '').trim();
    if (!email) {
        return { ok: false, message: 'Adresse e-mail requise pour identifier votre compte sur cet appareil.' };
    }
    if (email.length > 254) {
        return { ok: false, message: 'Adresse e-mail trop longue (254 caractères maximum).' };
    }
    if (!REGEX_EMAIL.test(email)) {
        return {
            ok: false,
            message: 'Adresse e-mail invalide : utilisez le format nom@domaine.fr.',
        };
    }
    return { ok: true, message: '' };
}

/** Titre principal de la carte selon l'onglet (le même que celui de index.html pour Inscription). */
const TITRES_ONGLETS = {
    register: 'Créez votre identité FaceIN',
    auth: 'Confirmez votre visage',
};

class FaceInCore {
    constructor() {
        this.currentTab = 'register'; // 'register' ou 'auth'
        this.isProcessing = false;
        this.cameraRetryEnCours = false;
        // Minuteur de la démonstration du geste (centre → pastille).
        this.glyphTimer = null;
        // Site partenaire qui a ouvert la pop-up (?service=<identifiant>), ou null
        // pour une connexion à l'espace FaceIN. Renseigné par chargerPartenaire().
        this.partenaire = null;
        this.partenaireInvalide = false;
        // Message de refus propre au partenaire (adresse de retour non déclarée), sinon null.
        this.refusPartenaire = null;
    }

    /**
     * Vérifie que tous les modules de cette version sont réellement chargés.
     *
     * Safari peut mélanger un `facein-core.js` récent avec un `liveness.js`
     * resté en cache (même URL, aucun en-tête de cache). Sans ce contrôle, le
     * premier clic échoue sur un `TypeError` opaque au lieu d'afficher les
     * défis. On détecte le mélange avant toute utilisation.
     * @returns {boolean}
     */
    modulesClientComplets() {
        return (
            typeof window.LivenessModule?.executerDefis === 'function' &&
            typeof window.ModeleChiffre?.chiffrer === 'function' &&
            typeof window.PasskeyManager?.creerPourInscription === 'function' &&
            typeof window.StorageManager?.saveModele === 'function' &&
            typeof window.LivenessModule?.LIBELLES === 'object' &&
            typeof window.FaceGlyph?.montrer === 'function' &&
            typeof window.FaceGlyph?.placer === 'function' &&
            typeof window.FaceMesh?.init === 'function' &&
            typeof window.FaceOverlay?.dessiner === 'function' &&
            typeof window.AntiSpoof?.verifier === 'function' &&
            typeof window.FaceCapture?.captureDescriptor === 'function' &&
            window.FaceCapture?.supporteLiveness === true &&
            typeof window.StorageManager?.getUserIdByEmail === 'function' &&
            typeof window.ZkpEngine?.genererSel === 'function'
        );
    }

    /**
     * Recharge une seule fois avec une URL neuve si des modules manquent.
     * Le paramètre `client` sert de garde anti-boucle : au second essai, on
     * affiche une consigne manuelle au lieu de recharger indéfiniment.
     * @returns {boolean} true si une navigation a été déclenchée
     */
    rechargerClientSiIncomplet() {
        if (this.modulesClientComplets()) return false;

        const version = window.CONFIG?.BUILD || 'inconnue';
        const url = new URL(window.location.href);
        if (url.searchParams.get('client') === version) {
            const message =
                "Client incomplet : une ancienne version reste en cache. " +
                "Rechargez la page (Cmd+Maj+R) ou videz le cache du site.";
            this.updateStatus(message, true);
            this.log(message, 'error');
            return false;
        }

        url.searchParams.set('client', version);
        console.warn(
            '[FaceInCore] Modules client incomplets, rechargement avec une URL neuve…',
        );
        window.location.replace(url.toString());
        return true;
    }

    /**
     * Lit ?service=<identifiant> et récupère auprès de l'API le nom et les
     * origines autorisées du site partenaire. Un site inconnu bloque la connexion.
     */
    async chargerPartenaire() {
        const identifiant = new URLSearchParams(window.location.search).get('service');
        if (!identifiant) return;

        try {
            const reponse = await fetch(
                `${window.CONFIG.API_BASE_URL}/partenaires/${encodeURIComponent(identifiant)}`,
            );
            if (!reponse.ok) throw new Error(`HTTP ${reponse.status}`);
            this.partenaire = await reponse.json();
            this.log(`[Partenaire] Connexion demandée par ${this.partenaire.nom}.`, 'success');
            const bandeau = document.getElementById('partenaire-info');
            if (bandeau) {
                bandeau.textContent = `${this.partenaire.nom} vous demande de vous identifier avec FaceIN.`;
                bandeau.hidden = false;
            }
            // Adresse de retour fournie mais non déclarée par ce site : le jeton ne lui
            // serait jamais renvoyé. On le dit tout de suite au lieu de laisser
            // l'utilisateur se connecter pour rien.
            if (new URLSearchParams(window.location.search).has('retour') && !this.retourPartenaire()) {
                this.partenaireInvalide = true;
                this.refusPartenaire =
                    `❌ Adresse de retour non autorisée pour ${this.partenaire.nom} : connexion impossible. ` +
                    `Revenez sur le site et relancez la connexion.`;
                this.log(`[Partenaire] Adresse de retour refusée : origine non déclarée par ${this.partenaire.nom}.`, 'error');
                if (bandeau) bandeau.textContent = this.refusPartenaire;
                this.signalerPartenaireInvalide();
            }
        } catch (err) {
            this.partenaireInvalide = true;
            this.log(`[Partenaire] Site '${identifiant}' non reconnu : ${err.message}`, 'error');
            // Affiché tout de suite, puis de nouveau par init() une fois la caméra prête
            this.signalerPartenaireInvalide();
        }
    }

    /**
     * Adresse de retour du site partenaire (?retour=), acceptée seulement en http(s)
     * et sur une origine déclarée par ce site. Sinon null (pas de redirection).
     */
    retourPartenaire() {
        const brut = new URLSearchParams(window.location.search).get('retour');
        if (!brut || !this.partenaire) return null;
        try {
            const url = new URL(brut);
            if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
            // Origines comparées une fois normalisées : une origine déclarée avec une
            // barre finale (« https://site.fr/ ») reste reconnue.
            const declarees = (this.partenaire.origines || []).map((o) => {
                try { return new URL(o).origin; } catch { return null; }
            });
            return declarees.includes(url.origin) ? url : null;
        } catch {
            return null;
        }
    }

    /**
     * Renvoie l'utilisateur sur le site partenaire avec le jeton dans le fragment (#) :
     * un fragment n'est ni envoyé aux serveurs ni recopié dans le Referer. Le paramètre
     * ?etat= du partenaire lui est rendu tel quel pour qu'il vérifie la réponse.
     */
    renvoyerAuPartenaire(token, userId) {
        const retour = this.retourPartenaire();
        if (!retour) return;
        const etat = new URLSearchParams(window.location.search).get('etat') || '';
        const fragment = new URLSearchParams({
            facein_token: token,
            user_id: userId,
            service: this.partenaire.identifiant,
            etat,
        });
        retour.hash = fragment.toString();
        this.log(`[Connexion] Retour vers ${this.partenaire.nom} (${retour.origin})…`, 'success');
        this.updateStatus(`✅ Authentifié ! Retour vers ${this.partenaire.nom}…`, false, 'auth');
        setTimeout(() => window.location.assign(retour.toString()), 600);
    }

    /** Affiche le refus lié à un site partenaire inconnu ou désactivé. */
    signalerPartenaireInvalide() {
        this.updateStatus(
            this.refusPartenaire || "❌ Site partenaire non reconnu par FaceIN : connexion impossible.",
            true,
            'auth',
        );
    }

    /**
     * Initialise les composants matériels, cryptographiques et l'interface utilisateur
     */
    async init() {
        // Journal technique : réservé au développement (?debug=1), jamais montré aux utilisateurs.
        const journal = document.getElementById('tech-log');
        if (journal) journal.hidden = !new URLSearchParams(window.location.search).has('debug');
        // Un cache navigateur peut servir un ancien module avec le nouveau
        // orchestrateur : on recharge avant de toucher à la caméra. Si le
        // rechargement a déjà eu lieu (garde `client`), on s'arrête pour
        // afficher la consigne manuelle au lieu de continuer à moitié.
        if (!this.modulesClientComplets()) {
            this.rechargerClientSiIncomplet();
            return;
        }

        this.log(`Client FaceIn ${window.CONFIG?.BUILD || 'inconnu'} · initialisation...`, "info");

        // 1. Liaison des écouteurs d'événements de l'interface
        this.setupTabs();
        this.setupButtons();
        this.setupValidationChamps();
        await this.chargerPartenaire();

        // 2. Initialisation de la base IndexedDB locale
        try {
            await window.StorageManager.init();
            this.log("IndexedDB (FaceInDB) initialisée avec succès.", "success");
        } catch (err) {
            this.log(`Erreur IndexedDB: ${err.message}`, "error");
        }

        // 3. Initialisation du moteur ZKP
        try {
            const wasm = window.CONFIG?.WASM_PATH || './circuit/distance.wasm';
            const zkey = window.CONFIG?.ZKEY_PATH || './circuit/distance.zkey';
            await window.ZkpEngine.init(wasm, zkey);
            this.log("Moteur ZKP et Poseidon initialisés.", "success");
        } catch (err) {
            this.log(`Attention lors de l'initialisation ZKP: ${err.message}`, "warn");
        }

        // 4. La caméra ne démarre qu'après validation des informations et du consentement.
        const urlParams = new URLSearchParams(window.location.search);
        const mode = urlParams.get('mode');
        // Intégré au site, /connexion affiche déjà l'onglet Connexion (embed.ts) :
        // le client s'aligne dessus au lieu de revenir à Inscription.
        if (mode === 'login' || mode === 'auth' || window.FACEIN_ONGLET_INITIAL === 'auth') {
            this.switchTab('auth');
        }
        const attente = this.currentTab === 'auth'
            ? "Saisissez votre e-mail pour vous connecter."
            : "Choisissez un pseudo et saisissez votre e-mail.";
        this.updateStatus(attente, false, this.currentTab);
        this.log("La caméra attend la validation du formulaire et du consentement.");
    }

    /**
     * Demande l'accès à la caméra et charge les modèles pour l'onglet actif.
     * En cas d'échec, affiche une consigne courte et le bouton de relance.
     */
    async demarrerCamera() {
        const video = document.getElementById(
            this.currentTab === 'auth' ? 'video-auth' : 'video-register',
        );
        if (!video) return false;

        try {
            await window.FaceCapture.init(video);
            this.masquerRelanceCamera();
            this.log("Webcam et modèles d'IA faciale prêts.", "success");
            this.updateStatus(
                "Caméra prête : la vérification va commencer.",
                false,
            );
            return true;
        } catch (err) {
            this.log(`Erreur d'initialisation caméra/IA: ${err.message}`, "error");
            this.afficherRelanceCamera();
            this.updateStatus(this.messageErreur(err, 'camera'), true);
            return false;
        }
    }

    /**
     * Affiche le bouton de relance et fige le scanner sur une consigne claire.
     * L'erreur détaillée reste dans la zone de statut, le scanner garde une
     * instruction actionnable au lieu de recopier le message technique.
     */
    afficherRelanceCamera() {
        this._annulerGlyphe();
        for (const section of ['register', 'auth']) {
            const bouton = document.getElementById(`btn-retry-camera-${section}`);
            if (bouton) {
                bouton.hidden = false;
                bouton.disabled = false;
                bouton.classList.remove('loading');
                bouton.removeAttribute('aria-busy');
            }

            const compteur = document.getElementById(`counter-${section}`);
            if (compteur) compteur.textContent = 'Caméra inactive';

            const titre = document.getElementById(`instruction-${section}`);
            if (titre) titre.textContent = 'Autorisez l’accès puis réessayez';

            const scanner = document.getElementById(`scanner-${section}`);
            if (scanner) {
                scanner.classList.remove('is-scanning');
                scanner.classList.add('is-error');
            }
            window.FaceGlyph?.cacher(this._glyphe(section));
        }
    }

    /** Masque les boutons de relance après un accès caméra réussi. */
    masquerRelanceCamera() {
        for (const section of ['register', 'auth']) {
            const bouton = document.getElementById(`btn-retry-camera-${section}`);
            if (!bouton) continue;
            bouton.hidden = true;
            bouton.disabled = false;
            bouton.classList.remove('loading');
            bouton.removeAttribute('aria-busy');
        }
    }

    /**
     * Relance une demande getUserMedia quand l'utilisateur a refusé la
     * caméra par erreur ou l'a autorisée entre-temps dans son navigateur.
     */
    async relancerCamera() {
        if (this.cameraRetryEnCours) return;
        this.cameraRetryEnCours = true;

        const boutons = ['register', 'auth']
            .map((section) => document.getElementById(`btn-retry-camera-${section}`))
            .filter(Boolean);
        for (const bouton of boutons) {
            bouton.disabled = true;
            bouton.classList.add('loading');
            bouton.setAttribute('aria-busy', 'true');
        }

        this.updateStatus("Nouvelle demande d’accès à la caméra…", false);
        try {
            await this.demarrerCamera();
        } finally {
            this.cameraRetryEnCours = false;
            for (const bouton of boutons) {
                bouton.disabled = false;
                bouton.classList.remove('loading');
                bouton.removeAttribute('aria-busy');
            }
        }

        // Le message « caméra prête » ne doit pas masquer un site partenaire refusé
        if (this.partenaireInvalide) {
            this.signalerPartenaireInvalide();
        }
    }

    /**
     * Configure le basculement entre les onglets Inscription et Connexion
     */
    setupTabs() {
        const tabBtns = document.querySelectorAll('.tab-button');
        tabBtns.forEach(btn => {
            const actif = btn.classList.contains('active');
            btn.tabIndex = actif ? 0 : -1;
            btn.setAttribute('aria-selected', actif ? 'true' : 'false');

            btn.addEventListener('click', (e) => {
                const targetTab = e.currentTarget.getAttribute('data-tab');
                this.switchTab(targetTab);
            });

            // Navigation clavier standard des onglets (flèches gauche/droite).
            btn.addEventListener('keydown', (e) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                e.preventDefault();
                const suivant = e.key === 'ArrowRight' ? 'auth' : 'register';
                this.switchTab(suivant);
                document.getElementById(`tab-btn-${suivant}`)?.focus();
            });
        });
    }

    /**
     * Bascule l'affichage entre les onglets et réassigne le flux vidéo
     * @param {'register'|'auth'} tab 
     */
    switchTab(tab) {
        if (this.currentTab === tab) return;
        this.currentTab = tab;

        document.querySelectorAll('.tab-button').forEach(btn => {
            const actif = btn.getAttribute('data-tab') === tab;
            btn.classList.toggle('active', actif);
            btn.setAttribute('aria-selected', actif ? 'true' : 'false');
            btn.tabIndex = actif ? 0 : -1;
        });

        document.querySelectorAll('.tab-content').forEach(section => {
            section.classList.toggle('active', section.id === `tab-${tab}`);
        });

        // Titre propre à l'onglet : un lecteur d'écran sait s'il crée un compte ou se connecte.
        const titre = document.getElementById('facein-title');
        if (titre) titre.textContent = TITRES_ONGLETS[tab] || TITRES_ONGLETS.auth;

        // Transfère le flux vidéo sur l'élément vidéo de l'onglet actif
        const activeVideo = document.getElementById(tab === 'register' ? 'video-register' : 'video-auth');
        if (activeVideo && window.FaceCapture) {
            window.FaceCapture.attachTo(activeVideo);
        }

        // Reprend l'e-mail saisi dans l'autre onglet, s'il est déjà disponible.
        const emailSource = document.getElementById(
            tab === 'register' ? 'email-auth' : 'email-register',
        );
        const emailTarget = document.getElementById(
            tab === 'register' ? 'email-register' : 'email-auth',
        );
        if (emailSource?.value && emailTarget && !emailTarget.value) {
            emailTarget.value = emailSource.value;
        }

        // Le glyphe d'un défi en cours n'a pas de sens sur l'autre onglet.
        this._annulerGlyphe();
        window.FaceGlyph?.cacher(this._glyphe(tab === 'register' ? 'auth' : 'register'));
        window.FaceOverlay?.effacerTout();

        this.log(`Basculement vers l'onglet : ${tab === 'register' ? 'Inscription' : 'Connexion'}`);
    }

    /**
     * Attache les événements aux boutons d'action
     */
    setupButtons() {
        const btnRegister = document.getElementById('btn-register');
        if (btnRegister) {
            btnRegister.addEventListener('click', async () => {
                const userId = document.getElementById('user-id-register')?.value?.trim();
                await this.register(userId);
            });
        }

        const btnAuth = document.getElementById('btn-auth');
        if (btnAuth) {
            btnAuth.addEventListener('click', async () => {
                const email = document.getElementById('email-auth')?.value?.trim();
                await this.authenticate(email);
            });
        }

        const btnClear = document.getElementById('btn-clear-logs');
        if (btnClear) {
            btnClear.addEventListener('click', () => {
                const container = document.getElementById('debug-logs');
                if (container) container.innerHTML = '';
                this.majCompteurLogs();
            });
        }

        // Relance manuelle de la demande d'accès caméra après un refus.
        for (const section of ['register', 'auth']) {
            const btnRetry = document.getElementById(`btn-retry-camera-${section}`);
            if (btnRetry) {
                btnRetry.addEventListener('click', () => this.relancerCamera());
            }
        }
    }

    /**
     * Branche la validation immédiate des champs : dès la saisie et au blur,
     * le message d'aide devient l'erreur exacte, sans attendre l'appel réseau.
     */
    setupValidationChamps() {
        const champs = [
            {
                inputId: 'user-id-register',
                hintId: 'user-id-register-hint',
                valider: validerIdentifiant,
            },
            {
                inputId: 'email-auth',
                hintId: 'email-auth-hint',
                valider: validerEmail,
            },
            {
                inputId: 'email-register',
                hintId: 'email-register-hint',
                valider: validerEmail,
            },
        ];

        for (const champ of champs) {
            const input = document.getElementById(champ.inputId);
            const hint = document.getElementById(champ.hintId);
            if (!input) continue;
            if (hint && !hint.dataset.normal) {
                hint.dataset.normal = hint.textContent;
            }
            input.addEventListener('input', () => {
                this._validerChamp(champ.inputId, champ.hintId, champ.valider, false);
            });
            input.addEventListener('blur', () => {
                this._validerChamp(champ.inputId, champ.hintId, champ.valider, true);
            });
        }

        // Case de consentement : l'état d'erreur disparaît dès qu'elle est cochée.
        const consentement = document.getElementById('consent-register');
        consentement?.addEventListener('change', () => {
            if (!consentement.checked) return;
            consentement.removeAttribute('aria-invalid');
            consentement.removeAttribute('aria-describedby');
        });
    }

    /**
     * Applique le résultat d'une validation à un champ et à son message d'aide.
     * @param {string} inputId
     * @param {string} hintId
     * @param {(valeur: string) => {ok: boolean, message: string}} valider
     * @param {boolean} afficherVide - true au blur : un champ vide est signalé
     * @returns {{ok: boolean, valeur: string}}
     */
    _validerChamp(inputId, hintId, valider, afficherVide = false) {
        const input = document.getElementById(inputId);
        if (!input) return { ok: false, valeur: '' };
        const hint = document.getElementById(hintId);
        const valeur = input.value;
        const resultat = valider(valeur);
        const vide = !String(valeur).trim();
        const erreur = !resultat.ok && (afficherVide || !vide);

        input.classList.toggle('is-error', erreur);
        input.classList.toggle('is-success', resultat.ok && !vide);
        input.setAttribute('aria-invalid', erreur ? 'true' : 'false');

        if (hint) {
            hint.classList.toggle('is-error', erreur);
            hint.classList.toggle('is-success', resultat.ok && !vide);
            hint.textContent = erreur
                ? resultat.message
                : (hint.dataset.normal ?? '');
        }

        return { ok: resultat.ok, valeur: String(valeur).trim() };
    }

    /**
     * Valide l'identifiant public et l'e-mail requis avant l'inscription.
     * @returns {{userId: string, email: string}|null} null si un champ est invalide
     */
    validerInscription() {
        const identifiant = this._validerChamp(
            'user-id-register',
            'user-id-register-hint',
            validerIdentifiant,
            true,
        );
        if (!identifiant.ok) {
            document.getElementById('user-id-register')?.focus();
            return null;
        }
        const email = this._validerChamp(
            'email-register',
            'email-register-hint',
            validerEmail,
            true,
        );
        if (!email.ok) {
            document.getElementById('email-register')?.focus();
            return null;
        }
        return { userId: identifiant.valeur, email: email.valeur };
    }

    /**
     * Valide l'e-mail de connexion et le normalise.
     * @returns {string|null} adresse normalisée, ou null si invalide
     */
    validerConnexion() {
        const identifiant = this._validerChamp(
            'email-auth',
            'email-auth-hint',
            validerEmail,
            true,
        );
        if (!identifiant.ok) {
            document.getElementById('email-auth')?.focus();
            return null;
        }
        return identifiant.valeur;
    }

    /** Met à jour le compteur d'événements du journal technique. */
    majCompteurLogs() {
        const container = document.getElementById('debug-logs');
        const compteur = document.getElementById('log-count');
        if (!container || !compteur) return;
        compteur.textContent = String(container.querySelectorAll('.log-entry').length);
    }

    /**
     * Traduit une raison de refus technique de l'API en consigne utilisateur.
     * @param {string} raison
     * @returns {string}
     */
    messageRefus(raison) {
        const texte = String(raison || "");
        if (/nonce invalide ou expiré|Défis de vie expirés/i.test(texte)) {
            return "Le délai de connexion (2 minutes) est dépassé ou ce défi a déjà servi. Recommencez la connexion.";
        }
        return texte;
    }

    /**
     * Message affichable pour une erreur : jamais le texte technique du navigateur (souvent en
     * anglais, avec un lien vers une spécification). Les erreurs du navigateur sont reconnues
     * à leur nom (DOMException) ; un message déjà rédigé en français par FaceIN est gardé.
     * Le détail technique reste dans le journal (this.log).
     * @param {unknown} error
     * @param {'passkey'|'camera'|'general'} [contexte='general']
     * @returns {string}
     */
    messageErreur(error, contexte = 'general') {
        const nom = error && typeof error === 'object' ? String(error.name || '') : '';
        const brut = String((error && error.message) || error || '');

        if (contexte === 'camera') {
            if (nom === 'NotAllowedError' || nom === 'SecurityError') return "L’accès à la caméra est bloqué. Autorisez-le dans votre navigateur, puis réessayez.";
            if (nom === 'NotFoundError' || nom === 'OverconstrainedError') return "Aucune caméra n’a été trouvée sur cet appareil.";
            if (nom === 'NotReadableError' || nom === 'AbortError') return "La caméra est utilisée par une autre application. Fermez-la, puis réessayez.";
        }
        switch (nom) {
            case 'NotAllowedError':
                return "Le déverrouillage de l’appareil a été annulé ou a pris trop de temps. Réessayez.";
            case 'AbortError':
                return "L’opération a été annulée. Réessayez.";
            case 'InvalidStateError':
                return "Cet appareil est déjà associé à ce compte.";
            case 'NotSupportedError':
                return "Cet appareil ou ce navigateur ne permet pas le déverrouillage de l’appareil. Essayez avec un navigateur récent.";
            case 'SecurityError':
                return "Le déverrouillage de l’appareil n’est pas autorisé sur cette adresse.";
            case 'TimeoutError':
                return "L’opération a pris trop de temps. Réessayez.";
            case 'QuotaExceededError':
                return "L’espace de stockage de votre navigateur est plein. Libérez de la place, puis réessayez.";
            case 'UnknownError':
            case 'ConstraintError':
            case 'DataError':
            case 'OperationError':
                return "Une erreur est survenue sur cet appareil. Réessayez.";
            default:
                break;
        }
        if (/failed to fetch|networkerror|load failed|network request failed/i.test(brut)) {
            return "Impossible de joindre FaceIN. Vérifiez votre connexion internet, puis réessayez.";
        }
        if (/^Erreur HTTP (\d+)/i.test(brut) || /^HTTP \d+/i.test(brut)) {
            return "FaceIN ne répond pas pour le moment. Réessayez dans quelques instants.";
        }
        // Texte technique (anglais, lien, trace) : message générique.
        if (!brut || /https?:\/\/|\b(the|was|is|not|failed|error|undefined|null|cannot|unexpected|invalid|operation)\b/i.test(brut)) {
            return contexte === 'passkey'
                ? "Le déverrouillage de l’appareil n’a pas abouti. Réessayez."
                : contexte === 'camera'
                    ? "La caméra n’a pas pu démarrer. Réessayez."
                    : "Une erreur inattendue est survenue. Réessayez.";
        }
        return brut;
    }

    /**
     * Si l'échec vient de la caméra, affiche la consigne courte et le bouton
     * de relance, puis indique à l'appelant qu'il n'y a rien d'autre à faire.
     * @param {Error} error
     * @returns {boolean}
     */
    gererErreurCamera(error) {
        if (!error || error.camera !== true) return false;
        this.log(`[Caméra] ${error.message}`, 'error');
        this.afficherRelanceCamera();
        this.updateStatus(this.messageErreur(error, 'camera'), true);
        return true;
    }

    /** Récupère le glyphe animé d'un onglet. */
    _glyphe(section) {
        return document.getElementById(`glyph-${section}`);
    }

    /** Annule la démonstration centrée en cours (changement d'étape). */
    _annulerGlyphe() {
        if (this.glyphTimer) {
            clearTimeout(this.glyphTimer);
            this.glyphTimer = null;
        }
    }

    /**
     * Affiche la calibration dans le scanner et le glyphe de repos.
     * @param {'register'|'auth'} section
     */
    afficherCalibrage(section) {
        const scanner = document.getElementById(`scanner-${section}`);
        const compteur = document.getElementById(`counter-${section}`);
        const titre = document.getElementById(`instruction-${section}`);
        if (!scanner || !compteur || !titre) return;

        this._annulerGlyphe();
        scanner.classList.remove('is-success', 'is-error');
        scanner.classList.add('is-scanning');
        compteur.textContent = 'Calibrage';
        titre.textContent = 'Regardez la caméra, yeux ouverts';
        // Pendant la calibration, le visage doit rester visible : pastille.
        window.FaceGlyph?.montrer(this._glyphe(section), 'idle', { placement: 'dock' });
    }

    /**
     * Affiche l'étape « Défi n sur N » avec le geste animé correspondant.
     * Le geste est d'abord montré en grand au centre de la caméra, puis rejoint
     * la pastille en bas à gauche pour laisser voir le visage à exécuter.
     * @param {'register'|'auth'} section
     * @param {string} cle - Clé du défi (blink, turn_left, …)
     * @param {number} index - Index courant (0-based)
     * @param {number} total - Nombre total de défis
     */
    afficherDefi(section, cle, index, total) {
        const scanner = document.getElementById(`scanner-${section}`);
        const compteur = document.getElementById(`counter-${section}`);
        const titre = document.getElementById(`instruction-${section}`);
        if (!scanner || !compteur || !titre) return;

        const libelle = window.LivenessModule?.LIBELLES?.[cle];
        const glyphe = this._glyphe(section);
        scanner.classList.remove('is-success', 'is-error');
        scanner.classList.add('is-scanning');
        compteur.textContent = `Défi ${index + 1} sur ${total}`;
        titre.textContent = libelle?.titre || 'Suivez la consigne';
        window.FaceGlyph?.montrer(glyphe, cle, { placement: 'center' });

        // Chaque défi repart du centre, puis le glyphe se range en bas à gauche.
        this._annulerGlyphe();
        const duree = Number(window.CONFIG?.GLYPH_DEMO_MS ?? 1800);
        this.glyphTimer = setTimeout(() => {
            window.FaceGlyph?.placer(glyphe, 'dock');
            this.glyphTimer = null;
        }, duree);
    }

    /**
     * Processus d'inscription d'un nouvel utilisateur
     * 1. Défis de vie et demande de passkey tirés par le serveur (/inscription/preparer)
     * 2. Défis puis capture multi-images du descripteur 128D
     * 3. Création de la passkey du compte (exigée à chaque connexion)
     * 4. Engagement Poseidon salé et chiffrement du modèle facial
     * 5. Envoi de l'engagement, du rapport de défis et de la passkey au serveur
     * 6. Stockage local du modèle chiffré, seulement après l'acceptation du compte
     *
     * Le test anti-photo complique les présentations statiques, sans garantir le
     * rejet d'un rejeu vidéo ni vérifier l'identité. Aucune image ni aucun
     * vecteur ne quitte l'appareil.
     * @param {string} userId - Identifiant / pseudo de l'utilisateur
     */
    async register(userId) {
        if (this.isProcessing) return;

        // Si l'appelant fournit un identifiant (test, intégration), on aligne
        // le champ pour que la validation visuelle porte sur la même valeur.
        const champId = document.getElementById('user-id-register');
        if (champId && userId && champId.value !== userId) {
            champId.value = userId;
        }

        const saisie = this.validerInscription();
        if (!saisie) {
            this.updateStatus("❌ Corrigez les champs signalés en rouge.", true, 'register');
            return;
        }

        // Aucune capture biométrique sans consentement explicite (RGPD, article 9)
        const consentement = document.getElementById('consent-register');
        if (!consentement?.checked) {
            this.updateStatus("❌ Cochez la case pour accepter l’analyse de votre visage sur cet appareil.", true, 'register');
            // La case elle-même est signalée en erreur aux technologies d'assistance.
            if (consentement) {
                consentement.setAttribute('aria-invalid', 'true');
                consentement.setAttribute('aria-describedby', 'status-register');
                consentement.focus();
            }
            return;
        }

        const email = saisie.email;
        userId = saisie.userId;

        this.setProcessing(true, 'register');

        let cameraPromise;
        try {
            // Lance getUserMedia depuis le clic utilisateur, avant les accès asynchrones.
            cameraPromise = this.demarrerCamera();
            // Un modèle local portant ce pseudo ou cet e-mail ne bloque pas
            // l'inscription : le compte a pu être supprimé côté serveur (backoffice,
            // autre appareil). L'API tranche : si elle refuse (409), rien n'est
            // touché ici ; si elle accepte, ce modèle était orphelin et il est
            // remplacé à l'étape 6.
            if (!(await cameraPromise)) return;

            // Étape 1 : Défis de vie et demande de passkey tirés par le serveur
            this.updateStatus("Préparation de l'inscription...", false, 'register', { scanner: false });
            const prep = await this.envoyerJson(
                `${window.CONFIG.API_BASE_URL}/inscription/preparer`,
                { user_id: userId },
            );
            const defis = Array.isArray(prep.defis) ? prep.defis : [];
            if (defis.length === 0) {
                throw new Error("Le serveur n'a fourni aucun défi de vie. Mettez à jour l'API FaceIN puis réessayez.");
            }
            this.log(`[Inscription] Défis de vie imposés par le serveur : ${defis.join(', ')}`);
            this.afficherCalibrage('register');

            // Étape 2 : Défis puis capture multi-images du visage
            this.updateStatus("Capture du visage...", false, 'register', { scanner: false });
            this.log(`[Inscription] Capture faciale pour l'utilisateur '${userId}'...`);
            const descriptor = await window.FaceCapture.captureDescriptor({
                defis,
                // Pendant les défis, le scanner est piloté par les callbacks
                // structurés. Seul le verdict final réactive le scanner pour
                // afficher la coche de réussite.
                onStatus: (msg) => this.updateStatus(msg, false, 'register', {
                    scanner: /^Vérification réussie/i.test(msg),
                }),
                onErreur: (msg) => this.log(`[Liveness] ${msg}`, 'warn'),
                onCalibrating: () => this.afficherCalibrage('register'),
                onChallenge: (cle, index, total) => this.afficherDefi('register', cle, index, total),
            });
            const rapportLiveness = {
                expires_at: prep.expires_at,
                jeton: prep.defis_jeton,
                defis: window.FaceCapture.dernierRapportLiveness || [],
                anti_spoof: window.LivenessModule?.dernierRapportAntiSpoof || null,
            };
            this.log(`[Inscription] Descripteur 128D extrait avec succès.`);

            // Étape 3 : Passkey du compte (exigée à chaque connexion). Sa sortie
            // PRF, si l'appareil la fournit, chiffre le modèle facial.
            this.updateStatus("Confirmez avec le déverrouillage de votre appareil.", false, 'register');
            const prfSel = window.ModeleChiffre.octetsAleatoires(32);
            const creation = await window.PasskeyManager.creerPourInscription(prep.passkey, prfSel);

            // Étape 4 : Engagement salé et modèle chiffré, prêts AVANT l'appel à
            // l'API : rien n'est écrit localement si le serveur refuse.
            this.updateStatus("Sécurisation de votre compte…", false, 'register');
            const sel = window.ZkpEngine.genererSel();
            const commitment = await window.ZkpEngine.computeCommitment(
                window.ZkpEngine.scaleVector(descriptor),
                sel,
            );
            this.log(`[Inscription] Engagement calculé: ${commitment}`);
            let cle;
            let cleLocale = null;
            let protection;
            if (creation.sortiePrf) {
                cle = await window.ModeleChiffre.cleDepuisPrf(creation.sortiePrf);
                protection = 'prf';
            } else {
                cleLocale = await window.ModeleChiffre.genererCleLocale();
                cle = cleLocale;
                protection = 'cle-locale';
            }
            const chiffre = await window.ModeleChiffre.chiffrer(cle, userId, { vecteur: descriptor, sel });
            this.log(`[Inscription] Modèle facial chiffré (${protection === 'prf' ? 'clé dérivée de la passkey' : 'clé locale non extractible'}).`);

            // Étape 5 : Enregistrement du compte, de son engagement et de la passkey
            this.updateStatus("Création du compte…", false, 'register');
            const apiUrl = `${window.CONFIG.API_BASE_URL}/register`;
            this.log(`[Inscription] POST ${apiUrl} avec identifiant, e-mail, engagement et passkey.`);
            const responseData = await this.envoyerJson(apiUrl, {
                user_id: userId,
                email: email,
                commitment: commitment,
                // Case cochée (vérifié plus haut) : l'API enregistre la
                // version du texte accepté et la date du consentement.
                consentement: true,
                version_consentement: window.CONFIG.CONSENT_VERSION,
                nonce_inscription: prep.nonce,
                liveness: rapportLiveness,
                passkey: creation.passkey,
            });
            this.log(`[Inscription] Réponse serveur: ${JSON.stringify(responseData)}`, "success");

            // Étape 6 : Sauvegarde locale du modèle chiffré, compte accepté par l'API
            this.updateStatus("Enregistrement sur cet appareil…", false, 'register');
            try {
                // L'API vient d'accepter ce pseudo et cet e-mail : aucun compte ne
                // les porte côté serveur, un modèle local qui les porte est orphelin.
                const orphelins = await this.effacerComptesLocaux(
                    { userId, email },
                    prep.passkey?.options?.rp?.id,
                );
                if (orphelins.length) {
                    this.log(`[Inscription] Ancien compte local effacé (compte supprimé côté serveur) : ${orphelins.map((c) => c.userId).join(', ')}.`, 'warn');
                }
                await window.StorageManager.saveModele(
                    userId,
                    { email, protection, chiffre, prfSel, credentialId: creation.credentialId },
                    cleLocale,
                );
                window.PasskeyManager._memoriser(userId);
            } catch (erreurLocale) {
                // Compte créé côté serveur mais modèle non conservé : la
                // connexion sera impossible sur cet appareil. On le dit clairement.
                throw new Error(
                    `Votre compte a été créé, mais cet appareil n’a pas pu l’enregistrer (${erreurLocale.message}). ` +
                    "Contactez le support pour supprimer ce compte avant de vous réinscrire.",
                );
            }
            this.log(`[Inscription] Modèle chiffré stocké dans IndexedDB (FaceInDB) pour '${userId}'.`);
            this.updateStatus("✅ Compte créé ! Vous pouvez maintenant vous connecter.", false, 'register');
            // Suite logique : l'onglet Connexion (switchTab y recopie l'e-mail saisi).
            setTimeout(() => this.switchTab('auth'), 1500);

        } catch (error) {
            cameraPromise?.then((cameraReady) => {
                if (cameraReady) window.FaceCapture.stop();
            });
            console.error("[Inscription] Erreur:", error);
            this.log(`[Inscription] Erreur: ${error.message}`, "error");
            if (!this.gererErreurCamera(error)) {
                this.updateStatus(`❌ ${this.messageErreur(error)}`, true, 'register');
            }
        } finally {
            this.setProcessing(false, 'register');
        }
    }

    /**
     * Efface les comptes locaux d'un compte qui n'existe plus côté serveur :
     * modèle facial, clé locale, repère et passkey (signalée au gestionnaire).
     * N'est appelée qu'après une réponse de l'API qui le confirme.
     * @param {{userId?: string, email?: string}} critere
     * @param {string} [rpId] - domaine des passkeys (sinon celui de la page)
     * @returns {Promise<Array<{userId: string, credentialId: (string|null), passkeyOubliee: boolean}>>}
     */
    async effacerComptesLocaux(critere, rpId) {
        const effaces = await window.StorageManager.supprimerComptesLocaux(critere);
        for (const compte of effaces) {
            compte.passkeyOubliee = await window.PasskeyManager.oublier(
                compte.userId,
                compte.credentialId,
                rpId || undefined,
            );
        }
        return effaces;
    }

    /**
     * POST JSON ; lève une erreur portant le message de l'API en cas de refus.
     * @param {string} url
     * @param {Object} corps
     * @returns {Promise<Object>}
     */
    async envoyerJson(url, corps) {
        const reponse = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(corps),
        });
        if (!reponse.ok) {
            let details = `Code HTTP ${reponse.status}`;
            try {
                const erreur = await reponse.json();
                details = erreur.message || (typeof erreur.detail === 'string' ? erreur.detail : details);
            } catch (e) {
                const texte = await reponse.text().catch(() => '');
                if (texte) details = texte;
            }
            throw new Error(details);
        }
        return reponse.json().catch(() => ({}));
    }

    /**
    * Processus d'authentification biométrique Zero-Knowledge
    * 1. Recherche du modèle facial chiffré dans IndexedDB
    * 2. Demande du nonce anti-rejeu et des défis de vie au serveur
    * 3. Passkey : signature du challenge de session et clé du modèle (PRF)
    * 4. Capture du visage actuel (avec test de vie anti-photo)
    * 5. Engagement de référence et preuve ZKP
    * 6. Envoi de la preuve, du rapport de défis et de l'assertion au serveur
     * @param {string} email - Adresse de connexion enregistrée localement
     */
    async authenticate(email) {
        if (this.isProcessing) return;

        if (this.partenaireInvalide) {
            this.signalerPartenaireInvalide();
            return;
        }

        const emailValide = this.validerConnexion();
        if (!emailValide) {
            this.updateStatus("❌ Adresse e-mail invalide : corrigez le champ signalé.", true, 'auth');
            return;
        }
        email = emailValide;
        let userId;

        this.setProcessing(true, 'auth');

        try {
          // Étape 1 : Résolution du compte et du vecteur, conservés sur cet appareil.
          this.updateStatus(
            "Recherche de votre compte…",
            false,
            "auth",
          );
          userId = await window.StorageManager.getUserIdByEmail(email);
          if (!userId) {
            const msg = "Aucun compte associé à cette adresse sur cet appareil. Inscrivez-vous d’abord ici.";
            this.log(`[Connexion] ${msg}`, "warn");
            this.updateStatus(`❌ ${msg}`, true, "auth");
            return;
          }
          const enregistrement = await window.StorageManager.getEnregistrement(userId);
          if (!enregistrement) {
            const msg = "Aucun compte FaceIN n’est enregistré sur cet appareil. Inscrivez-vous d’abord.";
            this.log(`[Connexion] ${msg}`, "warn");
            this.updateStatus(`❌ ${msg}`, true, "auth");
            return;
          }
          if (enregistrement.obsolete) {
            // Version précédente : vecteur en clair et engagement sans sel,
            // incompatibles avec le circuit actuel.
            const msg =
              "Ce compte a été créé avec une version précédente de FaceIN, qui n'est plus prise en charge. " +
              "Réinscrivez-vous avec un nouveau pseudo (l'ancien compte peut être supprimé par le support).";
            this.log(`[Connexion] ${msg}`, "warn");
            this.updateStatus(`❌ ${msg}`, true, "auth");
            return;
          }
          if (!(await this.demarrerCamera())) return;

          // Étape 2 : Demande du nonce anti-rejeu + défis de vie auprès du serveur
          // (AVANT la capture : les défis doivent être imposés par le serveur,
          //  aléatoires et frais - le nonce vit 120 s, et la passkey, le test de
          //  vie, la preuve et l'appel /authenticate doivent tenir dans cette fenêtre)
          this.updateStatus("Préparation de la connexion…", false, "auth");
          let nonceUrl = `${window.CONFIG.API_BASE_URL}/nonce/${encodeURIComponent(userId)}`;
          if (this.partenaire) {
            // Nonce, défis et passkey liés au site partenaire
            nonceUrl += `?service=${encodeURIComponent(this.partenaire.identifiant)}`;
          }
          this.log(`[Connexion] GET ${nonceUrl}`);

          const nonceResp = await fetch(nonceUrl);
          if (!nonceResp.ok) {
            let errText = `Erreur HTTP ${nonceResp.status}`;
            try {
              const errJson = await nonceResp.json();
              errText = errJson.message || errJson.detail || errText;
            } catch (e) {}
            throw new Error(`Impossible d'obtenir un nonce: ${errText}`);
          }

          const nonceData = await nonceResp.json();
          const nonce = nonceData?.nonce;
          if (typeof nonce !== "string" || !/^[0-9a-f]{64}$/i.test(nonce)) {
            // Aucun repli sur l'objet entier ou sur un nonce court : même règle que l'API.
            throw new Error("Réponse du serveur invalide : nonce absent ou mal formé.");
          }
          const defis = Array.isArray(nonceData.defis) ? nonceData.defis : [];
          if (defis.length === 0) {
            // Sans défis imposés par le serveur, aucun test de vie ne peut être
            // rapporté : on refuse avant la capture au lieu de laisser une
            // authentification sans présence réussir.
            throw new Error("Le serveur n'a fourni aucun défi de vie. Mettez à jour l'API FaceIN puis réessayez.");
          }
          this.log(`[Connexion] Nonce anti-rejeu obtenu.`);
          this.log(
            `[Connexion] Défis de vie imposés par le serveur : ${defis.join(", ") || "aucun"}`,
          );

          // Étape 3 : Passkey (vérification de l'utilisateur par l'appareil).
          // Elle signe le challenge de la session et, en mode PRF, fournit la clé
          // du modèle facial : le modèle n'est lisible qu'après cette étape.
          this.updateStatus(
            "Confirmez avec le déverrouillage de votre appareil.",
            false,
            "auth",
          );
          this.log("[Connexion] Signature du challenge de session avec la passkey...");
          const parPrf = enregistrement.protection === "prf";
          const { assertion: assertionWebauthn, sortiePrf } =
            await window.PasskeyManager.obtenirAssertion(nonceData.webauthn, {
              prfSel: parPrf ? enregistrement.prfSel : null,
              credentialId: parPrf ? enregistrement.credentialId : null,
            });
          let cle;
          if (parPrf) {
            if (!sortiePrf) {
              throw new Error("Cette passkey ne fournit pas la clé du modèle facial : utilisez celle créée à l'inscription.");
            }
            cle = await window.ModeleChiffre.cleDepuisPrf(sortiePrf);
          } else {
            cle = await window.StorageManager.getCleLocale(userId);
            if (!cle) throw new Error("Clé du modèle facial introuvable sur cet appareil.");
          }
          const modele = await window.ModeleChiffre.dechiffrer(cle, userId, enregistrement.chiffre);
          const originalVector = modele.vecteur;
          this.log(`[Connexion] Modèle facial déchiffré.`);

          // Étape 4 : Capture du visage actuel AVEC test de vie anti-photo
          this.updateStatus(
            "Regardez la caméra et suivez les consignes.",
            false,
            "auth",
            { scanner: false },
          );
          this.log(`[Connexion] Capture du visage actuel avec test de vie...`);
          const currentVector = await window.FaceCapture.captureDescriptor({
            defis: defis,
            // Le scanner est piloté par les callbacks structurés ci-dessous :
            // le message de statut ne doit pas écraser « Défi 2 sur 3 ».
            onStatus: (msg) => this.updateStatus(msg, false, "auth", {
              scanner: /^Vérification réussie/i.test(msg),
            }),
            onErreur: (msg) => this.log(`[Liveness] ${msg}`, "warn"),
            onCalibrating: () => this.afficherCalibrage("auth"),
            onChallenge: (cle, index, total) => this.afficherDefi("auth", cle, index, total),
          });
          this.log(`[Connexion] Vecteur actuel extrait (test de vie réussi).`);
          const rapportLiveness = {
            expires_at: nonceData.expires_at,
            jeton: nonceData.defis_jeton,
            defis: window.FaceCapture.dernierRapportLiveness || [],
            anti_spoof: window.LivenessModule.dernierRapportAntiSpoof || null,
          };

          // Étape 5 : Engagement de référence (avec le sel) puis preuve ZKP
          this.log(
            `[Connexion] Calcul de l'engagement Poseidon de référence...`,
          );
          const commitment = await window.ZkpEngine.computeCommitment(
            window.ZkpEngine.scaleVector(originalVector),
            modele.sel,
          );
          this.updateStatus(
            "Vérification de votre visage… (quelques secondes)",
            false,
            "auth",
          );
          this.log(
            `[Connexion] Génération de la preuve Groth16 avec seuil ${window.CONFIG.DISTANCE_THRESHOLD}...`,
          );
          const { proof, publicSignals } = await window.ZkpEngine.generateProof(
            originalVector,
            currentVector,
            commitment,
            window.CONFIG.DISTANCE_THRESHOLD,
            nonce,
            modele.sel,
          );
          this.log(`[Connexion] Preuve générée avec succès.`);

          // Étape 6 : Envoi de la preuve au serveur
          this.updateStatus("Confirmation auprès de FaceIN…", false, "auth");
          const authUrl = `${window.CONFIG.API_BASE_URL}/authenticate`;
          this.log(
            `[Connexion] POST ${authUrl} avec preuve, signaux publics et nonce.`,
          );

          const authResp = await fetch(authUrl, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              user_id: userId,
              proof: proof,
              public_signals: publicSignals,
              nonce: nonce,
              liveness: rapportLiveness,
              webauthn: assertionWebauthn,
              service_cible: this.partenaire ? this.partenaire.identifiant : null,
            }),
          });

          if (!authResp.ok) {
            let errDetails = `Code HTTP ${authResp.status}`;
            try {
              const errJson = await authResp.json();
              errDetails =
                errJson.raison_refus ||
                errJson.message ||
                errJson.detail ||
                errDetails;
            } catch (e) {
              const text = await authResp.text();
              if (text) errDetails = text;
            }
            throw new Error(errDetails);
          }

          const authResult = await authResp.json();
          // Le jeton n'est jamais journalisé : seul le résultat l'est.
          this.log(
            `[Connexion] Réponse d'authentification : authentifié=${authResult.authenticated === true}`,
          );

          if (
            authResult.accepte === true ||
            authResult.success === true ||
            authResult.token
          ) {
            const token = authResult.token || "";
            // Le jeton est un secret de session : il n'est jamais affiché en entier.
            this.updateStatus(
              window.FACEIN_INTEGRE && !this.partenaire ? "✅ Vous êtes connecté. Ouverture de votre espace…" : "✅ Vous êtes connecté.",
              false,
              "auth",
            );
            this.log(
              `[Connexion] Authentification confirmée (jeton ${token ? token.slice(0, 8) + "…" : "absent"}).`,
              "success",
            );
            if (!this.partenaire) {
              // Espace FaceIN : gestion du compte (passkey, suppression).
              // Un jeton émis pour un site partenaire n'y donne pas accès.
              // Intégré au site, l'utilisateur part aussitôt vers Mon espace : rien à proposer ici.
              if (!window.FACEIN_INTEGRE) this.proposerPasskey(userId, authResult.token);
              // Client intégré au site FaceIN (/connexion) : le site ouvre sa session.
              window.dispatchEvent(new CustomEvent("facein:authentifie", {
                detail: { userId, token },
              }));
            }

            // Connexion partenaire sans pop-up : retour vers l'adresse ?retour=, si son
            // origine est l'une de celles que le site a déclarées auprès de FaceIN.
            if (token && this.partenaire && this.retourPartenaire()) {
              this.renvoyerAuPartenaire(token, userId);
              return;
            }

            // Transmission du jeton au site partenaire qui a ouvert la pop-up.
            // targetOrigin explicite : le navigateur ne livre le message que si
            // la fenêtre parente est réellement sur une origine déclarée par ce
            // site auprès de FaceIN (jamais "*").
            if (token && this.partenaire && window.opener && !window.opener.closed) {
              try {
                this.log(
                  `[Connexion] Transmission du jeton à ${this.partenaire.nom} (origines déclarées)...`,
                );
                for (const origine of this.partenaire.origines) {
                  window.opener.postMessage(
                    {
                      type: "FACEIN_AUTH_SUCCESS",
                      token: token,
                      user_id: userId,
                      service: this.partenaire.identifiant,
                    },
                    origine,
                  );
                }
                setTimeout(() => window.close(), 1500);
              } catch (openerErr) {
                console.warn(
                  "[Connexion] Impossible de notifier window.opener:",
                  openerErr,
                );
              }
            }
          } else if (authResult.raison_refus === RAISON_COMPTE_INEXISTANT) {
            // Compte supprimé côté serveur (backoffice, autre appareil) : ses données
            // locales ne servent plus à rien et bloqueraient une réinscription.
            this.log(`[Connexion] Le compte '${userId}' n'existe plus côté serveur : effacement de ses données locales.`, "warn");
            const effaces = await this.effacerComptesLocaux({ userId }, nonceData.webauthn?.rpId);
            const passkeyRestante = effaces.some((c) => c.credentialId && !c.passkeyOubliee);
            this.updateStatus(
              "❌ Ce compte n’existe plus. Ses données ont été effacées de cet appareil, vous pouvez vous réinscrire." +
              (passkeyRestante ? " Pensez à retirer sa passkey dans les réglages de votre appareil." : ""),
              true,
              "auth",
            );
          } else if (authResult.raison_refus === RAISON_COMPTE_REVOQUE) {
            const msg = "Ce compte a été révoqué : il ne permet plus de se connecter. Contactez le support FaceIN.";
            this.log(`[Connexion] ${msg}`, "error");
            this.updateStatus(`❌ ${msg}`, true, "auth");
          } else {
            const raison = this.messageRefus(
              authResult.raison_refus ||
              authResult.message ||
              "La connexion a été refusée.",
            );
            this.updateStatus(`❌ Connexion refusée : ${raison}`, true, "auth");
            this.log(`[Connexion] Rejet: ${raison}`, "error");
          }
        } catch (error) {
            console.error("[Connexion] Erreur:", error);
            if (this.gererErreurCamera(error)) return;
            let displayMsg = this.messageRefus(this.messageErreur(error));
            // Distance contrôlée en JS avant la preuve (zkp-engine.js) ; « Assert
            // Failed » reste un filet si le témoin Circom échoue malgré tout.
            if (
                error.code === "DISTANCE_TROP_GRANDE" ||
                /Assert Failed/i.test(error.message || "")
            ) {
                displayMsg = "Visage non reconnu. Placez-vous bien en face de la caméra, dans un endroit éclairé, puis réessayez.";
            }
            this.log(`[Connexion] Erreur: ${displayMsg}`, "error");
            this.updateStatus(`❌ ${displayMsg}`, true, 'auth');
        } finally {
            this.setProcessing(false, 'auth');
        }
    }

    /**
     * Propose d'associer une passkey après une connexion réussie (JWT requis par l'API).
     * Une fois associée, la passkey sera exigée à chaque connexion de ce compte.
     * @param {string} userId
     * @param {string} jeton - JWT de la session FaceIN qui vient d'être validée
     */
    proposerPasskey(userId, jeton) {
        const bouton = document.getElementById('btn-passkey');
        if (!bouton || !jeton || !window.PasskeyManager.estDisponible()
            || window.PasskeyManager.aUnePasskey(userId)) {
            return;
        }
        bouton.hidden = false;
        bouton.onclick = async () => {
            bouton.disabled = true;
            try {
                this.log('[Passkey] Création d\'une passkey pour ce compte...');
                await window.PasskeyManager.enregistrer(userId, jeton);
                this.updateStatus('✅ Passkey associée : elle sera demandée à chaque connexion.', false, 'auth');
                this.log('[Passkey] Passkey enregistrée par le serveur.', 'success');
                bouton.hidden = true;
            } catch (err) {
                this.log(`[Passkey] Échec : ${err.message}`, 'error');
                this.updateStatus(`❌ ${this.messageErreur(err, 'passkey')}`, true, 'auth');
            } finally {
                bouton.disabled = false;
            }
        };
    }

    /**
     * Met à jour le message d'état sur l'interface et dans la console de debug
     * @param {string} message - Message à afficher
     * @param {boolean} isError - Indique s'il s'agit d'une erreur
     * @param {'register'|'auth'|'all'} [section='all'] - Section cible
     * @param {{scanner?: boolean}} [options] - `scanner: false` garde le scanner
     *        sur l'étape en cours (utile pendant les défis de vie)
     */
    updateStatus(message, isError = false, section = 'all', options = {}) {
        const brut = String(message ?? '');
        // Les callouts du design system n'ont pas besoin des emojis d'état.
        const texte = brut.replace(/^[✅❌]\s*/u, '').trim();
        // Seuls les messages explicitement marqués ✅ sont des succès finaux :
        // « Test anti-photo réussi » reste une étape en cours avant l'extraction.
        const succes = !isError && brut.includes('✅');
        const type = isError ? 'status-error' : succes ? 'status-success' : 'status-info';

        const updateElem = (id) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.textContent = texte;
            el.className = `status-box ${type}`;
            // Un échec doit être annoncé immédiatement aux lecteurs d'écran.
            el.setAttribute('role', isError ? 'alert' : 'status');
        };

        const majScanner = options.scanner !== false;
        if (section === 'register' || section === 'all') {
            updateElem('status-register');
            if (majScanner) this.updateScanner('register', texte, succes, isError);
        }
        if (section === 'auth' || section === 'all') {
            updateElem('status-auth');
            if (majScanner) this.updateScanner('auth', texte, succes, isError);
        }
    }

    /**
     * Reflète l'état du test de vie dans le scanner de l'onglet concerné :
     * compte à rebours / consigne / succès / échec.
     */
    updateScanner(section, message, succes = false, erreur = false) {
        const scanner = document.getElementById(`scanner-${section}`);
        const compteur = document.getElementById(`counter-${section}`);
        const titre = document.getElementById(`instruction-${section}`);
        const glyphe = this._glyphe(section);
        if (!scanner || !compteur || !titre) return;

        this._annulerGlyphe();
        scanner.classList.toggle('is-success', Boolean(succes));
        scanner.classList.toggle('is-error', Boolean(erreur));
        scanner.classList.toggle('is-scanning', false);

        if (succes) {
            compteur.textContent = 'Terminé';
            titre.textContent = 'Visage vérifié';
            window.FaceGlyph?.montrer(glyphe, 'success');
            return;
        }
        if (erreur) {
            // L'erreur détaillée vit dans la zone de statut : la consigne du
            // scanner reste une instruction, jamais un message dupliqué.
            if (/aucun compte associé/i.test(message)) {
                compteur.textContent = 'Compte introuvable';
                titre.textContent = 'Vérifiez votre adresse e-mail';
            }
            window.FaceGlyph?.cacher(glyphe);
            return;
        }

        // Message intermédiaire après les défis : le descripteur n'est pas encore
        // extrait, le scanner doit rester actif (pas encore de succès final).
        if (/^Vérification réussie/i.test(message)) {
            scanner.classList.add('is-scanning');
            compteur.textContent = 'Présence détectée';
            titre.textContent = 'Replacez-vous de face devant la caméra…';
            window.FaceGlyph?.montrer(glyphe, 'success');
            return;
        }

        const testVie = message.match(/^(?:Test (?:de vie|anti-photo)|Vérification)\s*:\s*(.+)$/i);
        if (/demande.*caméra/i.test(message)) {
            scanner.classList.add('is-scanning');
            compteur.textContent = 'Préparation';
            titre.textContent = message;
            return;
        }
        if (testVie) {
            const instruction = testVie[1];
            scanner.classList.add('is-scanning');
            if (/chargement/i.test(instruction)) {
                compteur.textContent = 'Préparation';
            } else if (/placez-vous de face/i.test(instruction)) {
                compteur.textContent = 'Calibrage';
            } else {
                compteur.textContent = 'Test anti-photo';
            }

            titre.textContent = instruction;
            return;
        }

        if (/^(renseignez votre identifiant|saisissez (?:identifiant|l'adresse e-mail|votre e-mail)|choisissez un pseudo)/i.test(message)) {
            compteur.textContent = 'En attente';
            titre.textContent = message;
            window.FaceGlyph?.cacher(glyphe);
            return;
        }

        if (/capture|extraction|vérification|preuve|passkey|signature/i.test(message)) {
            scanner.classList.add('is-scanning');
            compteur.textContent = 'Vérification';
            titre.textContent = message;
            return;
        }

        if (/nonce|sauvegarde|engagement|connexion|compte/i.test(message)) {
            scanner.classList.add('is-scanning');
            compteur.textContent = 'Préparation';
            titre.textContent = message;
            return;
        }

        compteur.textContent = 'Caméra prête';
        titre.textContent = 'Regardez la caméra, de face';
        window.FaceGlyph?.cacher(glyphe);
    }

    /**
     * Active/désactive l'état d'attente sur les contrôles
     * @param {boolean} processing 
     * @param {'register'|'auth'} tab 
     */
    setProcessing(processing, tab) {
        this.isProcessing = processing;
        const btn = document.getElementById(tab === 'register' ? 'btn-register' : 'btn-auth');
        if (btn) {
            btn.disabled = processing;
            btn.classList.toggle('loading', processing);
        }
    }

    /**
     * Ajoute une entrée horodatée dans la console de débogage de la page
     * @param {string} message 
     * @param {'info'|'success'|'warn'|'error'} [type='info'] 
     */
    log(message, type = 'info') {
        const timestamp = new Date().toLocaleTimeString('fr-FR');
        const container = document.getElementById('debug-logs');

        console.log(`[FaceIn][${type.toUpperCase()}] ${message}`);

        if (container) {
            const entry = document.createElement('div');
            entry.className = `log-entry log-${type}`;
            entry.textContent = `[${timestamp}] ${message}`;
            container.appendChild(entry);
            container.scrollTop = container.scrollHeight;
            this.majCompteurLogs();
        }
    }
}

// Exposition globale
window.FaceInCore = new FaceInCore();

// Démarrage automatique au chargement du DOM
document.addEventListener('DOMContentLoaded', () => {
    window.FaceInCore.init().catch(err => {
        console.error("[FaceIn] Erreur fatale au démarrage:", err);
    });
});
