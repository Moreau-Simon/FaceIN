/**
 * FaceIn - Module de capture faciale et extraction de descripteurs
 * Utilise la webcam de l'appareil et face-api.js pour extraire un vecteur 128D du visage.
 */
class FaceCapture {
  constructor() {
    this.videoElement = null;
    this.stream = null;
    this.modelsLoaded = false;
    this.modelsLoadingPromise = null;
    // Jeton de version : facein-core.js vérifie que le module de capture sait
    // exécuter les défis. Un ancien fichier en cache ne l'a pas.
    this.supporteLiveness = true;
  }

  /**
   * Traduit une erreur getUserMedia en une consigne courte et actionnable.
   * Le détail technique reste dans la console, jamais dans l'interface.
   * @param {Error} error
   * @returns {string}
   */
  messageErreurCamera(error) {
    switch (error?.name) {
      case "InsecureContext":
        return "La caméra exige une adresse HTTPS (ou http://localhost).";
      case "NotSupportedError":
        return "Ce navigateur ne permet pas l'accès à la caméra.";
      case "PermissionsPolicyError":
        return 'Le site partenaire bloque la caméra. Si FaceIN est intégré dans une iframe, ajoutez allow="camera".';
      case "NotAllowedError":
      case "PermissionDeniedError":
      case "SecurityError":
        return "Accès refusé ou bloqué. Autorisez la caméra pour FaceIN dans les réglages du navigateur, puis réessayez.";
      case "NotFoundError":
      case "DevicesNotFoundError":
        return "Aucune caméra détectée sur cet appareil.";
      case "NotReadableError":
      case "TrackStartError":
        return "La caméra est déjà utilisée. Fermez l'autre application.";
      case "OverconstrainedError":
        return "La caméra ne correspond pas aux réglages demandés.";
      default:
        return "Caméra indisponible. Vérifiez le navigateur puis réessayez.";
    }
  }

  /**
   * Initialise la capture vidéo et charge les réseaux de neurones face-api.js
   * @param {HTMLVideoElement} videoElement - Élément HTML video pour la prévisualisation webcam
   * @returns {Promise<void>}
   */
  async init(videoElement) {
    if (!videoElement) {
      throw new Error(
        "Un élément HTMLVideoElement valide doit être fourni à FaceCapture.init().",
      );
    }

    this.videoElement = videoElement;

    // 1. Accès à la webcam
    try {
      if (window.isSecureContext === false) {
        const error = new Error("Contexte non sécurisé.");
        error.name = "InsecureContext";
        throw error;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        const error = new Error("API caméra indisponible.");
        error.name = "NotSupportedError";
        throw error;
      }

      const cameraPolicy =
        document.permissionsPolicy || document.featurePolicy;
      if (
        window.top !== window.self &&
        typeof cameraPolicy?.allowsFeature === "function" &&
        !cameraPolicy.allowsFeature("camera")
      ) {
        const error = new Error("Caméra interdite par la politique du document.");
        error.name = "PermissionsPolicyError";
        throw error;
      }

      if (!this.stream || !this.stream.active) {
        console.log("[FaceCapture] Demande d'accès au périphérique webcam...");
        this.stream = await navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 640 },
            height: { ideal: 480 },
            facingMode: "user",
          },
          audio: false,
        });
      }

      this.videoElement.srcObject = this.stream;
      await this.videoElement.play();
      this.videoElement.classList.add("is-active");
      console.log("[FaceCapture] Flux vidéo démarré et lié à l'élément vidéo.");
    } catch (error) {
      console.error("[FaceCapture] Impossible d'accéder à la webcam:", error);
      const erreur = new Error(this.messageErreurCamera(error));
      // Marqueur explicite : l'interface peut proposer de relancer la demande
      // d'accès au lieu de laisser l'utilisateur bloqué après un refus.
      erreur.camera = true;
      throw erreur;
    }

    // 2. Chargement des modèles face-api.js (ssdMobilenetv1, faceLandmark68Net, faceRecognitionNet)
    if (!this.modelsLoaded) {
      if (!this.modelsLoadingPromise) {
        const modelsPath =
          (window.CONFIG && window.CONFIG.MODELS_PATH) || "./models";
        console.log(
          `[FaceCapture] Chargement des modèles face-api.js depuis '${modelsPath}'...`,
        );

        this.modelsLoadingPromise = Promise.all([
          faceapi.nets.ssdMobilenetv1.loadFromUri(modelsPath),
          faceapi.nets.faceLandmark68Net.loadFromUri(modelsPath),
          faceapi.nets.faceRecognitionNet.loadFromUri(modelsPath),
        ])
          .then(() => {
            this.modelsLoaded = true;
            console.log(
              "[FaceCapture] Modèles ssdMobilenetv1, landmark68 et recognition chargés avec succès.",
            );
          })
          .catch((err) => {
            this.modelsLoadingPromise = null;
            console.error(
              "[FaceCapture] Erreur critique lors du chargement des modèles face-api:",
              err,
            );
            const erreur = new Error(
              "Impossible de charger les modèles d'analyse faciale. Réessayez.",
            );
            erreur.camera = true;
            throw erreur;
          });
      }
      await this.modelsLoadingPromise;
    }
  }

  /**
   * Attache le flux caméra existant à un nouvel élément vidéo (ex: changement d'onglet)
   * @param {HTMLVideoElement} videoElement
   */
  attachTo(videoElement) {
    if (!videoElement) return;
    // Une seule vignette affiche le flux : l'onglet actif.
    document
      .querySelectorAll(".scanner__video")
      .forEach((video) => video.classList.remove("is-active"));

    this.videoElement = videoElement;
    if (this.stream && this.stream.active) {
      this.videoElement.srcObject = this.stream;
      this.videoElement
        .play()
        .then(() => this.videoElement.classList.add("is-active"))
        .catch((e) =>
          console.warn("[FaceCapture] Lecture automatique bloquée:", e),
        );
    }
  }

  /**
   * Détecte le visage, exécute (optionnellement) le test de vie anti-photo,
   * puis extrait le descripteur facial normalisé de 128 dimensions
   * @param {Object} [params]
   * @param {string[]} [params.defis] - Défis imposés par le serveur (ex: ["blink","smile"])
   * @param {Function} [params.onStatus] - Callback de progression (message affiché à l'utilisateur)
   * @param {Function} [params.onErreur] - Callback appelé en cas d'échec d'un défi
   * @param {Function} [params.onCalibrating] - Callback au début de la calibration
   * @param {Function} [params.onChallenge] - Callback (clé, index, total) au début d'un défi
   * @param {Function} [params.onChallengeDone] - Callback après la réussite d'un défi
   * @returns {Promise<Float32Array>} Vecteur descripteur facial 128D
   */
  async captureDescriptor(params = {}) {
    const {
      defis = null,
      onStatus = null,
      onErreur = null,
      onCalibrating = null,
      onChallenge = null,
      onChallengeDone = null,
    } = params;

    if (!this.videoElement || !this.stream || !this.stream.active) {
      const erreur = new Error(
        "La caméra n’est pas active. Autorisez l’accès, puis réessayez.",
      );
      erreur.camera = true;
      throw erreur;
    }

    if (!this.modelsLoaded) {
      const erreur = new Error(
        "Les modèles d’analyse faciale ne sont pas prêts. Réessayez.",
      );
      erreur.camera = true;
      throw erreur;
    }

    // --- Test de vie avant l'extraction du descripteur ---
    // Les défis compliquent les présentations statiques ; un rejeu vidéo reste
    // possible et ce contrôle ne vérifie pas l'identité de la personne.
    // Le rapport d'exécution (types + horodatages) est conservé pour /api/authenticate.
    this.dernierRapportLiveness = null;
    if (Array.isArray(defis) && defis.length > 0) {
      try {
        this.dernierRapportLiveness = await window.LivenessModule.executerDefis(
          this.videoElement,
          defis,
          {
            onStatus,
            onErreur,
            onCalibrating,
            onChallenge,
            onChallengeDone,
          },
        );
      } finally {
        // Le maillage est une aide pendant les défis : on l'efface dès que le
        // test se termine (réussite ou échec) pour ne pas figer des points.
        window.FaceOverlay?.effacer(this.videoElement);
      }
    }

    console.log(
      "[FaceCapture] Détection faciale et extraction du descripteur en cours...",
    );

    // Détection du visage avec seuil de confiance minimal (évite les faux positifs / objets)
    const options = new faceapi.SsdMobilenetv1Options({ minConfidence: 0.65 });
    const detection = await faceapi
      .detectSingleFace(this.videoElement, options)
      .withFaceLandmarks()
      .withFaceDescriptor();

    if (!detection || !detection.descriptor) {
      console.warn("[FaceCapture] Aucun visage détecté sur la vidéo.");
      throw new Error(
        "Aucun visage détecté. Veuillez vous positionner bien en face de la caméra avec un bon éclairage.",
      );
    }

    if (detection.descriptor.length !== 128) {
      throw new Error(
        `Taille de descripteur inattendue (${detection.descriptor.length} au lieu de 128).`,
      );
    }

    console.log(
      "[FaceCapture] Visage détecté avec succès ! Descripteur 128D extrait.",
    );
    return detection.descriptor;
  }

  /**
   * Arrête le flux vidéo webcam et libère les pistes matérielles
   */
  stop() {
    if (this.stream) {
      console.log("[FaceCapture] Arrêt des pistes du flux webcam.");
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }
    if (this.videoElement) {
      this.videoElement.srcObject = null;
      window.FaceOverlay?.effacer(this.videoElement);
    }
  }
}

// Exposition globale
window.FaceCapture = new FaceCapture();
