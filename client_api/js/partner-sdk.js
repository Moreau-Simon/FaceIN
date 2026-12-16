/**
 * partner-sdk.js - SDK navigateur pour les sites partenaires de FaceIN.
 *
 * À charger par le site partenaire depuis FaceIN :
 *   <script src="https://<hôte FaceIN>/popup/js/partner-sdk.js"></script>
 *
 * Usage :
 *   const faceIn = new FaceInPartner({
 *     popupUrl: "https://<hôte FaceIN>/popup/",
 *     serviceId: "mon-site",                       // identifiant déclaré auprès de FaceIN
 *     verifyUrl: "/api/facein/verify-token",       // route du backend du partenaire
 *   });
 *   faceIn.listen((resultat) => { ... });          // { valid, user_id, email, ... }
 *   bouton.addEventListener("click", () => faceIn.open());
 *
 * Protocole (client_api/README.md) :
 * 1. open() ouvre la pop-up avec ?service=<serviceId>.
 * 2. Après la connexion, la pop-up envoie { type: "FACEIN_AUTH_SUCCESS", token,
 *    user_id, service } par postMessage, uniquement aux origines déclarées
 *    pour ce site dans la table partenaires.
 * 3. Le SDK n'accepte que les messages de l'origine de la pop-up, venant de la
 *    fenêtre qu'il a ouverte et émis pour ce site.
 * 4. Le jeton est transmis au backend du partenaire (verifyUrl), qui le fait
 *    vérifier par FaceIN (POST /api/verify-token, ex. facein_verify.py). Le
 *    navigateur ne décide jamais seul : user_id dans le message n'est qu'une
 *    indication tant que le backend n'a pas validé le jeton.
 */
(function (global) {
  "use strict";

  const TYPE_SUCCES = "FACEIN_AUTH_SUCCESS";
  const IDENTIFIANT = /^[a-z0-9][a-z0-9-]{1,62}$/; // table partenaires (CHECK)

  class FaceInPartner {
    /**
     * @param {Object} options
     * @param {string} options.popupUrl - Adresse de la pop-up FaceIN (…/popup/)
     * @param {string} options.serviceId - Identifiant du site déclaré auprès de FaceIN
     * @param {string} options.verifyUrl - Route du backend partenaire qui vérifie le jeton
     * @param {string} [options.mode] - "login" (défaut) ou "register"
     */
    constructor(options) {
      if (!options || typeof options !== "object") {
        throw new Error("FaceInPartner : configuration requise.");
      }
      const popup = new URL(String(options.popupUrl || ""));
      if (popup.protocol !== "https:" && !FaceInPartner._local(popup.hostname)) {
        throw new Error("FaceInPartner : la pop-up doit être servie en HTTPS.");
      }
      this.popupUrl = popup.href;
      this.popupOrigin = popup.origin;
      this.serviceId = String(options.serviceId || "").trim();
      if (!IDENTIFIANT.test(this.serviceId)) {
        throw new Error("FaceInPartner : serviceId invalide.");
      }
      this.verifyUrl = String(options.verifyUrl || "");
      if (!this.verifyUrl) {
        throw new Error("FaceInPartner : verifyUrl (backend du site) requis.");
      }
      this.mode = options.mode === "register" ? "register" : "login";
      this.fenetre = null;
    }

    static _local(hote) {
      return hote === "localhost" || hote === "127.0.0.1" || hote === "[::1]";
    }

    /** Ouvre la pop-up FaceIN (à appeler depuis un clic). Renvoie null si bloquée. */
    open() {
      if (this.fenetre && !this.fenetre.closed) {
        this.fenetre.focus();
        return this.fenetre;
      }
      const url = new URL(this.popupUrl);
      url.searchParams.set("service", this.serviceId);
      url.searchParams.set("mode", this.mode);
      this.fenetre = global.open(url.toString(), "facein", "popup=yes,width=560,height=820");
      return this.fenetre;
    }

    /**
     * Écoute la pop-up ; onResult reçoit la réponse du backend partenaire
     * ({ valid, user_id, ... }), onError une erreur de vérification.
     * Renvoie une fonction qui arrête l'écoute.
     */
    listen(onResult, onError) {
      if (typeof onResult !== "function") {
        throw new Error("FaceInPartner : fonction de rappel requise.");
      }
      const traiter = (event) => {
        if (event.origin !== this.popupOrigin) return;
        if (!this.fenetre || event.source !== this.fenetre) return;
        const donnees = event.data || {};
        if (
          donnees.type !== TYPE_SUCCES ||
          typeof donnees.token !== "string" ||
          donnees.token.length < 20 ||
          donnees.service !== this.serviceId
        ) {
          return;
        }
        this.verify(donnees.token)
          .then((resultat) => {
            try {
              if (this.fenetre && !this.fenetre.closed) this.fenetre.close();
            } catch (_erreur) {
              // Fenêtre déjà fermée par la pop-up elle-même.
            }
            onResult(resultat);
          })
          .catch((erreur) => {
            if (typeof onError === "function") onError(erreur);
          });
      };
      global.addEventListener("message", traiter);
      return () => global.removeEventListener("message", traiter);
    }

    /** Transmet le jeton au backend du partenaire, qui le fait vérifier par FaceIN. */
    async verify(token) {
      const reponse = await global.fetch(this.verifyUrl, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, service_id: this.serviceId }),
      });
      const donnees = await reponse.json().catch(() => ({}));
      // 401 : jeton refusé par FaceIN, réponse normale { valid: false }.
      if (!reponse.ok && reponse.status !== 401) {
        throw new Error(`Vérification FaceIN impossible (HTTP ${reponse.status}).`);
      }
      return { ...donnees, valid: donnees.valid === true };
    }
  }

  global.FaceInPartner = FaceInPartner;
})(window);
