/**
 * FaceIn - Passkeys WebAuthn (attestation matérielle)
 *
 * - Une passkey est créée PENDANT l'inscription (options signées par
 *   /api/inscription/preparer) : l'API l'exige à chaque connexion. La preuve
 *   ZKP seule ne prouve pas qu'un visage a été capturé ; la passkey apporte
 *   la vérification de l'utilisateur par l'appareil (Windows Hello, Face ID…).
 * - Extension PRF : quand l'authentificateur la prend en charge, sa sortie
 *   (secret propre à la passkey et au sel prfSel) sert de clé au modèle facial
 *   chiffré (template-crypto.js). Cette sortie reste dans le navigateur : les
 *   résultats d'extension ne sont JAMAIS transmis à l'API.
 * - D'autres passkeys peuvent être ajoutées après une connexion réussie (JWT).
 * - Aucune image ni aucun vecteur facial n'est transmis : seule la signature
 *   de l'authentificateur quitte l'appareil.
 */
class PasskeyManager {
  constructor() {
    this.PREFIXE_STOCKAGE = "facein.passkey.";
  }

  /** Le navigateur prend-il en charge WebAuthn ? */
  estDisponible() {
    return (
      typeof window.PublicKeyCredential !== "undefined" &&
      !!navigator.credentials
    );
  }

  /** Une passkey a-t-elle été associée à ce compte depuis cet appareil ? */
  aUnePasskey(userId) {
    try {
      return localStorage.getItem(this.PREFIXE_STOCKAGE + userId) === "1";
    } catch (e) {
      return false;
    }
  }

  _memoriser(userId) {
    try {
      localStorage.setItem(this.PREFIXE_STOCKAGE + userId, "1");
    } catch (e) {
      /* stockage indisponible : la passkey sera demandée après un refus serveur */
    }
  }

  /**
   * Oublie la passkey d'un compte supprimé : retire le repère local et demande
   * au gestionnaire de passkeys de l'effacer (WebAuthn Signal API). Un site ne
   * peut pas supprimer une passkey lui-même : seul le gestionnaire le fait, et
   * seulement s'il prend en charge ce signal (Chrome et Edge récents).
   * Ne lève jamais d'erreur : le compte est déjà supprimé.
   * @param {string} userId
   * @param {string|null} credentialId - identifiant base64url de la passkey
   * @param {string} [rpId] - domaine de la passkey (par défaut celui de la page)
   * @returns {Promise<boolean>} true si le gestionnaire a reçu le signal
   */
  async oublier(userId, credentialId, rpId = window.location.hostname) {
    try {
      localStorage.removeItem(this.PREFIXE_STOCKAGE + userId);
    } catch (e) {
      /* stockage indisponible : rien à effacer */
    }
    const signal = window.PublicKeyCredential?.signalUnknownCredential;
    if (!credentialId || typeof signal !== "function") return false;
    try {
      await signal.call(window.PublicKeyCredential, { rpId, credentialId });
      return true;
    } catch (e) {
      return false;
    }
  }

  // --- Encodage base64url <-> ArrayBuffer ---
  _versBuffer(b64url) {
    const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    const octets = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) octets[i] = bin.charCodeAt(i);
    return octets.buffer;
  }

  _versB64url(buffer) {
    const octets = new Uint8Array(buffer);
    let bin = "";
    for (let i = 0; i < octets.length; i++) bin += String.fromCharCode(octets[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  /** Sortie PRF d'un résultat d'extension (ArrayBuffer) ou null. */
  _sortiePrf(credential) {
    const resultats = credential.getClientExtensionResults
      ? credential.getClientExtensionResults()
      : {};
    return resultats?.prf?.results?.first || null;
  }

  /** Une passkey dont l'extension PRF est active ? */
  _prfActive(credential) {
    const resultats = credential.getClientExtensionResults
      ? credential.getClientExtensionResults()
      : {};
    return resultats?.prf?.enabled === true || !!resultats?.prf?.results?.first;
  }

  /**
   * Signe le challenge de session (paramètres `webauthn` renvoyés par /api/nonce).
   * @param {Object} parametres - challenge, rpId, timeout, userVerification
   * @param {Object} [options]
   * @param {Uint8Array} [options.prfSel] - Évalue l'extension PRF (clé du modèle)
   * @param {string} [options.credentialId] - Passkey attendue (base64url)
   * @returns {Promise<{assertion: Object, sortiePrf: ArrayBuffer|null}>}
   *   assertion : JSON attendu par /api/authenticate, SANS résultat d'extension
   */
  async obtenirAssertion(parametres, { prfSel = null, credentialId = null } = {}) {
    if (!this.estDisponible()) {
      throw new Error("Ce navigateur ne permet pas de confirmer avec le déverrouillage de l’appareil. Essayez avec un navigateur récent.");
    }
    const publicKey = {
      challenge: this._versBuffer(parametres.challenge),
      rpId: parametres.rpId,
      timeout: parametres.timeout,
      userVerification: parametres.userVerification || "required",
      // Passkeys découvrables : aucune liste exposée par le serveur. Le client
      // désigne celle de l'inscription quand elle protège le modèle (PRF).
      allowCredentials: credentialId
        ? [{ type: "public-key", id: this._versBuffer(credentialId) }]
        : [],
    };
    if (prfSel) publicKey.extensions = { prf: { eval: { first: prfSel } } };
    const credential = await navigator.credentials.get({ publicKey });
    if (!credential) throw new Error("Confirmation annulée sur l’appareil.");
    const r = credential.response;
    return {
      assertion: {
        id: credential.id,
        rawId: this._versB64url(credential.rawId),
        type: credential.type,
        response: {
          clientDataJSON: this._versB64url(r.clientDataJSON),
          authenticatorData: this._versB64url(r.authenticatorData),
          signature: this._versB64url(r.signature),
          userHandle: r.userHandle ? this._versB64url(r.userHandle) : null,
        },
        // La sortie PRF est un secret de l'appareil : jamais envoyée.
        clientExtensionResults: {},
      },
      sortiePrf: this._sortiePrf(credential),
    };
  }

  /**
   * Crée la passkey du compte pendant l'inscription.
   * @param {Object} demande - champ `passkey` de /api/inscription/preparer
   *   (options, challenge, expires_at, jeton)
   * @param {Uint8Array} prfSel - Entrée PRF qui protégera le modèle facial
   * @returns {Promise<{passkey: Object, credentialId: string, sortiePrf: ArrayBuffer|null}>}
   *   passkey : objet `passkey` attendu par /api/register
   */
  async creerPourInscription(demande, prfSel) {
    if (!this.estDisponible()) {
      throw new Error(
        "Pour créer un compte, votre appareil doit permettre le déverrouillage. Essayez avec un navigateur récent.",
      );
    }
    const o = demande.options;
    const credential = await navigator.credentials.create({
      publicKey: {
        ...o,
        challenge: this._versBuffer(o.challenge),
        user: { ...o.user, id: this._versBuffer(o.user.id) },
        excludeCredentials: (o.excludeCredentials || []).map((c) => ({
          ...c,
          id: this._versBuffer(c.id),
        })),
        extensions: { ...(o.extensions || {}), prf: { eval: { first: prfSel } } },
      },
    });
    if (!credential) throw new Error("Confirmation annulée sur l’appareil.");

    const credentialId = this._versB64url(credential.rawId);
    let sortiePrf = this._sortiePrf(credential);
    if (!sortiePrf && this._prfActive(credential)) {
      // Certains navigateurs n'évaluent PRF qu'à l'authentification : une
      // seconde vérification de l'utilisateur fournit la clé du modèle. Le
      // challenge est local, cette assertion n'est pas envoyée au serveur.
      const evaluation = await this.obtenirAssertion(
        {
          challenge: this._versB64url(window.ModeleChiffre.octetsAleatoires(32)),
          rpId: o.rp?.id,
          timeout: o.timeout,
        },
        { prfSel, credentialId },
      );
      sortiePrf = evaluation.sortiePrf;
    }

    const r = credential.response;
    return {
      credentialId,
      sortiePrf,
      passkey: {
        challenge: demande.challenge,
        expires_at: demande.expires_at,
        jeton: demande.jeton,
        credential: {
          id: credential.id,
          rawId: credentialId,
          type: credential.type,
          response: {
            clientDataJSON: this._versB64url(r.clientDataJSON),
            attestationObject: this._versB64url(r.attestationObject),
            transports: r.getTransports ? r.getTransports() : [],
          },
          clientExtensionResults: {},
        },
      },
    };
  }

  /**
   * Associe une passkey au compte (session FaceIN requise).
   * @param {string} userId
   * @param {string} jeton - JWT obtenu par une authentification FaceIN réussie
   */
  async enregistrer(userId, jeton) {
    if (!this.estDisponible()) {
      throw new Error("Ce navigateur ne permet pas de confirmer avec le déverrouillage de l’appareil. Essayez avec un navigateur récent.");
    }
    const entetes = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${jeton}`,
    };
    const base = window.CONFIG.API_BASE_URL;

    const repOptions = await fetch(`${base}/webauthn/register/options`, {
      method: "POST",
      headers: entetes,
      body: JSON.stringify({ user_id: userId }),
    });
    const demande = await repOptions.json();
    if (!repOptions.ok) {
      throw new Error(demande.message || demande.detail || `Erreur HTTP ${repOptions.status}`);
    }

    const o = demande.options;
    const credential = await navigator.credentials.create({
      publicKey: {
        ...o,
        challenge: this._versBuffer(o.challenge),
        user: { ...o.user, id: this._versBuffer(o.user.id) },
        excludeCredentials: (o.excludeCredentials || []).map((c) => ({
          ...c,
          id: this._versBuffer(c.id),
        })),
      },
    });
    if (!credential) throw new Error("Confirmation annulée sur l’appareil.");

    const r = credential.response;
    const repVerif = await fetch(`${base}/webauthn/register/verify`, {
      method: "POST",
      headers: entetes,
      body: JSON.stringify({
        user_id: userId,
        challenge: demande.challenge,
        expires_at: demande.expires_at,
        jeton: demande.jeton,
        credential: {
          id: credential.id,
          rawId: this._versB64url(credential.rawId),
          type: credential.type,
          response: {
            clientDataJSON: this._versB64url(r.clientDataJSON),
            attestationObject: this._versB64url(r.attestationObject),
            transports: r.getTransports ? r.getTransports() : [],
          },
          clientExtensionResults: {},
        },
      }),
    });
    const resultat = await repVerif.json();
    if (!repVerif.ok) {
      throw new Error(resultat.message || resultat.detail || `Erreur HTTP ${repVerif.status}`);
    }
    this._memoriser(userId);
    return resultat;
  }
}

window.PasskeyManager = new PasskeyManager();
