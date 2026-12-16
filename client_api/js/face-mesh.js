/**
 * FaceIn - Moteur de repères faciaux MediaPipe Face Landmarker
 *
 * Remplace les ratios 2D fragiles de face-api.js (68 points) par :
 * - 468 landmarks 3D normalisés (x, y, z) ;
 * - des blendshapes (clignement, sourire, bouche, sourcils) ;
 * - la matrice de transformation 4x4 de la tête.
 *
 * face-api.js reste utilisé pour le descripteur 128D du circuit ZKP : MediaPipe
 * ne sert qu'au test de vie. Toute l'analyse est locale, aucune image ne sort.
 *
 * Chargement paresseux : le runtime WASM (~3 Mo) et le modèle .task (~3,6 Mo)
 * ne sont demandés qu'au premier test de vie. En cas d'échec GPU, repli CPU.
 */
class FaceMeshEngine {
  constructor() {
    this.landmarker = null;
    this.chargement = null;
    this.dernierHorodatage = -1;
    this.derniereErreur = null;

    // Repères anatomiques MediaPipe utilisés par les mesures.
    this.INDICES = {
      nez: 1,
      front: 10,
      menton: 152,
      tempeGauche: 234, // côté gauche de l'image (droite du sujet)
      tempeDroite: 454, // côté droit de l'image (gauche du sujet)
      oeilGaucheExterne: 33,
      oeilDroitExterne: 263,
      levreHaute: 13,
      levreBasse: 14,
      boucheGauche: 61,
      boucheDroite: 291,
      oeilGauche: [33, 160, 158, 133, 153, 144],
      oeilDroit: [362, 385, 387, 263, 373, 380],
    };
  }

  /**
   * Charge le runtime et le modèle une seule fois.
   * @returns {Promise<boolean>}
   */
  async init() {
    if (this.landmarker) return true;
    if (!this.chargement) {
      this.chargement = this._charger().catch((erreur) => {
        this.chargement = null;
        this.derniereErreur = erreur;
        throw erreur;
      });
    }
    await this.chargement;
    return true;
  }

  async _charger() {
    if (typeof window.CONFIG === "undefined") {
      throw new Error("Configuration FaceIn absente (js/config.js).");
    }

    const version = window.CONFIG.FACE_MESH_VERSION || "0.10.21";
    const module = window.CONFIG.FACE_MESH_MODULE;
    if (!module) {
      throw new Error("Chemin du module MediaPipe absent de la configuration.");
    }

    console.log(`[FaceMesh] Chargement de MediaPipe tasks-vision ${version}...`);
    // import() résout un chemin relatif par rapport à ce script : on le
    // rend absolu par rapport à la page (/popup/).
    const vision = await import(new URL(module, document.baseURI).href);
    const { FaceLandmarker, FilesetResolver } = vision;
    if (!FaceLandmarker || !FilesetResolver) {
      throw new Error("Module MediaPipe invalide : FaceLandmarker introuvable.");
    }

    const fileset = await FilesetResolver.forVisionTasks(
      new URL(window.CONFIG.FACE_MESH_WASM, document.baseURI).href,
    );

    const options = {
      baseOptions: {
        modelAssetPath:
          window.CONFIG.FACE_MESH_MODEL || "./models/face_landmarker.task",
        delegate: "GPU",
      },
      runningMode: "VIDEO",
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
      minFaceDetectionConfidence: 0.5,
      minFacePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    };

    try {
      this.landmarker = await FaceLandmarker.createFromOptions(fileset, options);
      console.log("[FaceMesh] Modèle chargé (GPU).");
    } catch (erreurGpu) {
      console.warn(
        "[FaceMesh] Accélération GPU indisponible, repli CPU :",
        erreurGpu,
      );
      options.baseOptions.delegate = "CPU";
      this.landmarker = await FaceLandmarker.createFromOptions(fileset, options);
      console.log("[FaceMesh] Modèle chargé (CPU).");
    }
    return true;
  }

  /**
   * Analyse une frame vidéo.
   * @param {HTMLVideoElement} video
   * @returns {Promise<Object|null>} mesures normalisées ou null si aucun visage
   */
  async detecter(video) {
    await this.init();
    if (!video || video.readyState < 2 || !video.videoWidth) return null;

    // MediaPipe VIDEO exige des horodatages strictement croissants.
    const maintenant = performance.now();
    const horodatage = Math.max(maintenant, this.dernierHorodatage + 1);
    this.dernierHorodatage = horodatage;

    let resultat;
    try {
      resultat = this.landmarker.detectForVideo(video, horodatage);
    } catch (erreur) {
      // Une frame perdue (vidéo en pause, redimensionnement) ne doit pas arrêter
      // le test : on la traite comme « aucun visage ».
      console.warn("[FaceMesh] Frame ignorée :", erreur.message);
      return null;
    }

    if (!resultat || !resultat.faceLandmarks || !resultat.faceLandmarks.length) {
      return null;
    }

    const landmarks = resultat.faceLandmarks[0];
    if (!landmarks || landmarks.length < 468) return null;

    const blendshapes = this._extraireBlendshapes(resultat);
    const matrice =
      (resultat.facialTransformationMatrixes &&
        resultat.facialTransformationMatrixes[0] &&
        resultat.facialTransformationMatrixes[0].data) ||
      null;

    return this._mesurer(landmarks, blendshapes, matrice);
  }

  _extraireBlendshapes(resultat) {
    const brut =
      resultat.faceBlendshapes &&
      resultat.faceBlendshapes[0] &&
      resultat.faceBlendshapes[0].categories;
    const scores = {};
    if (Array.isArray(brut)) {
      for (const categorie of brut) {
        if (categorie && categorie.categoryName) {
          scores[categorie.categoryName] = categorie.score || 0;
        }
      }
    }
    return scores;
  }

  _distance(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  /** EAR (Eye Aspect Ratio) de secours si les blendshapes manquent. */
  _ear(points) {
    if (!points || points.length < 6) return 0.3;
    const h = this._distance(points[1], points[5]) + this._distance(points[2], points[4]);
    const w = this._distance(points[0], points[3]);
    return w > 0 ? h / (2 * w) : 0.3;
  }

  _mesurer(landmarks, blendshapes, matrice) {
    const idx = this.INDICES;
    const p = (i) => landmarks[i];
    const nez = p(idx.nez);
    const front = p(idx.front);
    const menton = p(idx.menton);
    const tempeGauche = p(idx.tempeGauche);
    const tempeDroite = p(idx.tempeDroite);
    const oeilGaucheExt = p(idx.oeilGaucheExterne);
    const oeilDroitExt = p(idx.oeilDroitExterne);

    const largeurVisage = this._distance(tempeGauche, tempeDroite) || 1e-6;
    const hauteurVisage = this._distance(front, menton) || 1e-6;
    const milieuVisageX = (tempeGauche.x + tempeDroite.x) / 2;
    const milieuYeux = {
      x: (oeilGaucheExt.x + oeilDroitExt.x) / 2,
      y: (oeilGaucheExt.y + oeilDroitExt.y) / 2,
    };

    // Pose 2D normalisée, calibrée par rapport au visage de face.
    // Axe x : + quand le nez part vers la droite de l'image (gauche du sujet).
    const yaw = (nez.x - milieuVisageX) / largeurVisage;
    // Axe y (vers le bas) : + quand le nez descend sous la ligne des yeux.
    const pitch = (nez.y - milieuYeux.y) / hauteurVisage;
    const roll = Math.atan2(
      oeilDroitExt.y - oeilGaucheExt.y,
      oeilDroitExt.x - oeilGaucheExt.x,
    );

    // Boîte englobante des landmarks (continuité temporelle).
    let minX = 1;
    let minY = 1;
    let maxX = 0;
    let maxY = 0;
    for (const point of landmarks) {
      if (point.x < minX) minX = point.x;
      if (point.y < minY) minY = point.y;
      if (point.x > maxX) maxX = point.x;
      if (point.y > maxY) maxY = point.y;
    }

    const earGauche = this._ear(idx.oeilGauche.map((i) => landmarks[i]));
    const earDroit = this._ear(idx.oeilDroit.map((i) => landmarks[i]));

    const clignGauche =
      blendshapes.eyeBlinkLeft !== undefined
        ? blendshapes.eyeBlinkLeft
        : Math.max(0, Math.min(1, (0.28 - earGauche) / 0.14));
    const clignDroit =
      blendshapes.eyeBlinkRight !== undefined
        ? blendshapes.eyeBlinkRight
        : Math.max(0, Math.min(1, (0.28 - earDroit) / 0.14));

    const sourireGauche = blendshapes.mouthSmileLeft || 0;
    const sourireDroit = blendshapes.mouthSmileRight || 0;
    const sourire =
      blendshapes.mouthSmileLeft !== undefined
        ? (sourireGauche + sourireDroit) / 2
        : Math.max(
            0,
            Math.min(
              1,
              (this._distance(p(idx.boucheGauche), p(idx.boucheDroite)) /
                largeurVisage -
                0.38) /
                0.22,
            ),
          );

    const boucheOuverte =
      blendshapes.jawOpen !== undefined
        ? blendshapes.jawOpen
        : Math.max(
            0,
            Math.min(
              1,
              (this._distance(p(idx.levreHaute), p(idx.levreBasse)) /
                hauteurVisage) /
                0.12,
            ),
          );

    return {
      landmarks,
      blendshapes,
      matrice,
      boite: {
        x: minX,
        y: minY,
        largeur: Math.max(1e-6, maxX - minX),
        hauteur: Math.max(1e-6, maxY - minY),
      },
      pose: { yaw, pitch, roll },
      yeux: {
        gauche: clignGauche,
        droit: clignDroit,
        moyenne: (clignGauche + clignDroit) / 2,
        earGauche,
        earDroit,
        ear: (earGauche + earDroit) / 2,
      },
      sourire,
      boucheOuverte,
      sourcils: {
        interieurGauche: blendshapes.browInnerUp || 0,
        interieurDroit: blendshapes.browInnerUp || 0,
      },
      horodatage: performance.now(),
    };
  }
}

window.FaceMesh = new FaceMeshEngine();
