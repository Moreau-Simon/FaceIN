/**
 * FaceIn — Analyse passive anti-falsification (photo, écran, rejeu)
 *
 * Ce module ne remplace pas les défis actifs : il les complète. Trois signaux
 * sont mesurés localement, sans envoyer d'image :
 *
 * 1. Texture / écran : analyse du visage sur un canvas hors écran (netteté,
 *    contraste, écrêtage des hautes lumières, périodicité type moiré/grille).
 *    Une photo imprimée ou un écran recapturé produisent souvent une grille
 *    périodique et des pixels saturés.
 *
 * 2. Relief estimé : quand la tête tourne ou s'incline, un visage réel se
 *    déforme de façon non affine. Les landmarks sont comparés à une
 *    transformation affine apprise sur la pose neutre. C'est un signal
 *    monoculaire, pas une mesure de profondeur matérielle.
 *
 * 3. Mouvement : amplitude de pose par rapport au visage de face, mesurée sur
 *    plusieurs frames.
 *
 * LIMITE ASSUMÉE : un client modifié peut forger ces scores. Ils constituent une
 * défense en profondeur et un journal d'audit, pas une preuve cryptographique.
 * La garantie serveur forte reste la passkey WebAuthn.
 */
class AntiSpoofAnalyzer {
  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.width = 160;
    this.canvas.height = 160;
    this.ctx = this.canvas.getContext("2d", { willReadFrequently: true });

    // Points stables répartis sur le visage (contour, yeux, nez, bouche).
    this.POINTS = [
      10, 152, 234, 454, 33, 133, 362, 263, 1, 4, 6, 197, 195, 5, 168,
      61, 291, 13, 14, 58, 288, 172, 397, 0, 17,
    ];

    this.reference = null;
    this.framePrecedente = null;
    this.analysesPixels = [];
    this.frames = 0;
    this.amplitudePose = 0;
    this.profondeurMax = 0;
    this.profondeurEvaluable = false;
    this.alertes = new Set();
    this.derniereAnalysePixel = 0;

    // Seuils calibrables (analyse locale uniquement), alignés sur les
    // garde-fous serveur de api/services/liveness.py.
    this.INTERVALLE_PIXELS_MS = 220;
    // Le seuil doit être atteint par un mouvement de tête pour rendre le relief
    // facial évaluable.
    this.SEUIL_POSE_PROFONDEUR = 0.045;
    this.SEUIL_ECRAN_FORT = 0.72;
    this.FRAMES_MIN = 10;
    this.SEUIL_ECRAN_MAX = 0.85;
    this.SEUIL_TEXTURE_MIN = 0.15;
    this.SEUIL_SCORE_MIN = 0.3;
    this.SEUIL_PROFONDEUR_MIN = 0.15;
    this.SEUIL_PROFONDEUR_MIN_YAW = 0.20;
  }

  reset() {
    this.reference = null;
    this.framePrecedente = null;
    this.analysesPixels = [];
    this.frames = 0;
    this.amplitudePose = 0;
    this.profondeurMax = 0;
    this.profondeurEvaluable = false;
    this.alertes.clear();
    this.derniereAnalysePixel = 0;
    if (this.ctx) this.ctx.clearRect(0, 0, 160, 160);
  }

  /** Fixe la pose neutre (visage de face) après la calibration. */
  definirReference(frame) {
    if (!frame || !frame.landmarks) return;
    this.reference = {
      landmarks: frame.landmarks.map((p) => ({ x: p.x, y: p.y })),
      pose: { ...frame.pose },
      largeur: frame.boite.largeur,
    };
  }

  /**
   * Analyse une frame déjà mesurée par FaceMesh.
   * @param {Object} frame - sortie de FaceMeshEngine.detecter()
   * @param {HTMLVideoElement} video
   * @returns {Object} état agrégé anti-falsification
   */
  analyser(frame, video) {
    this.frames += 1;

    if (this.reference) {
      const deltaYaw = Math.abs(frame.pose.yaw - this.reference.pose.yaw);
      const deltaPitch = Math.abs(frame.pose.pitch - this.reference.pose.pitch);
      const amplitude = Math.hypot(deltaYaw, deltaPitch);
      if (amplitude > this.amplitudePose) this.amplitudePose = amplitude;

      if (
        amplitude > this.SEUIL_POSE_PROFONDEUR &&
        frame.landmarks.length >= 468
      ) {
        this.profondeurEvaluable = true;
        const residu = this._residuelAffine(
          this.reference.landmarks,
          frame.landmarks,
          frame.boite.largeur,
        );
        if (residu > this.profondeurMax) this.profondeurMax = residu;
      }
    }

    // Analyse de pixels throttlée (le canvas coûte plus cher que les landmarks).
    if (frame.horodatage - this.derniereAnalysePixel > this.INTERVALLE_PIXELS_MS) {
      this.derniereAnalysePixel = frame.horodatage;
      const analyse = this._analyserPixels(video, frame.boite);
      if (analyse) this.analysesPixels.push(analyse);
    }

    this.framePrecedente = frame;
    return this.etat();
  }

  _analyserPixels(video, boite) {
    if (!video || !this.ctx || !video.videoWidth) return null;
    const vw = video.videoWidth;
    const vh = video.videoHeight;

    // Marge de 12 % autour de la boîte pour inclure joues et front.
    const margeX = boite.largeur * 0.12;
    const margeY = boite.hauteur * 0.12;
    const sx = Math.max(0, (boite.x - margeX) * vw);
    const sy = Math.max(0, (boite.y - margeY) * vh);
    const sw = Math.min(vw - sx, (boite.largeur + 2 * margeX) * vw);
    const sh = Math.min(vh - sy, (boite.hauteur + 2 * margeY) * vh);
    if (sw < 24 || sh < 24) return null;

    const W = this.canvas.width;
    const H = this.canvas.height;
    try {
      this.ctx.drawImage(video, sx, sy, sw, sh, 0, 0, W, H);
    } catch (e) {
      return null;
    }

    const image = this.ctx.getImageData(0, 0, W, H).data;
    const gris = new Float32Array(W * H);
    let somme = 0;
    let satures = 0;
    let saturationCouleur = 0;

    for (let i = 0, p = 0; i < image.length; i += 4, p += 1) {
      const r = image[i];
      const g = image[i + 1];
      const b = image[i + 2];
      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      gris[p] = y;
      somme += y;
      if (y < 6 || y > 249) satures += 1;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      saturationCouleur += max > 0 ? (max - min) / max : 0;
    }

    const n = W * H;
    const moyenne = somme / n;
    let variance = 0;
    for (let p = 0; p < n; p += 1) {
      const d = gris[p] - moyenne;
      variance += d * d;
    }
    const ecartType = Math.sqrt(variance / n);

    // Variance du laplacien : mesure de netteté / micro-texture.
    let sommeLap = 0;
    let sommeLap2 = 0;
    let nbLap = 0;
    for (let y = 1; y < H - 1; y += 1) {
      for (let x = 1; x < W - 1; x += 1) {
        const i = y * W + x;
        const lap =
          4 * gris[i] - gris[i - 1] - gris[i + 1] - gris[i - W] - gris[i + W];
        sommeLap += lap;
        sommeLap2 += lap * lap;
        nbLap += 1;
      }
    }
    const moyenneLap = nbLap ? sommeLap / nbLap : 0;
    const varianceLap = nbLap
      ? Math.max(0, sommeLap2 / nbLap - moyenneLap * moyenneLap)
      : 0;

    const profilLignes = new Float32Array(H);
    const profilColonnes = new Float32Array(W);
    for (let y = 0; y < H; y += 1) {
      let s = 0;
      for (let x = 0; x < W; x += 1) s += gris[y * W + x];
      profilLignes[y] = s / W;
    }
    for (let x = 0; x < W; x += 1) {
      let s = 0;
      for (let y = 0; y < H; y += 1) s += gris[y * W + x];
      profilColonnes[x] = s / H;
    }

    const periodiciteLignes = this._periodicite(profilLignes);
    const periodiciteColonnes = this._periodicite(profilColonnes);
    const periodicite = Math.max(periodiciteLignes, periodiciteColonnes);

    const tauxSatures = satures / n;
    const contraste = Math.max(0, Math.min(1, ecartType / 48));
    const nettete = Math.max(0, Math.min(1, varianceLap / 40));
    const couleur = Math.max(0, Math.min(1, saturationCouleur / n / 0.45));

    // Un visage réel a une texture riche mais peu périodique et peu saturée.
    const texture = Math.max(
      0,
      Math.min(
        1,
        0.5 * (1 - periodicite) +
          0.3 * (1 - Math.min(1, tauxSatures * 4)) +
          0.2 * Math.max(contraste, nettete),
      ),
    );
    const ecran = Math.max(
      0,
      Math.min(
        1,
        0.62 * periodicite +
          0.23 * Math.min(1, tauxSatures * 4) +
          0.15 * (1 - couleur),
      ),
    );

    return {
      periodicite,
      tauxSatures,
      contraste,
      nettete,
      texture,
      ecran,
    };
  }

  /** Autocorrélation maximale d'un profil 1D : détecte grille / moiré. */
  _periodicite(profil) {
    const n = profil.length;
    if (n < 24) return 0;
    let moyenne = 0;
    for (let i = 0; i < n; i += 1) moyenne += profil[i];
    moyenne /= n;

    let energie = 0;
    for (let i = 0; i < n; i += 1) {
      const d = profil[i] - moyenne;
      energie += d * d;
    }
    if (energie < 1e-4) return 0;

    let meilleur = 0;
    const lagMax = Math.floor(n / 3);
    for (let lag = 2; lag <= lagMax; lag += 1) {
      let dot = 0;
      for (let i = 0; i < n - lag; i += 1) {
        dot += (profil[i] - moyenne) * (profil[i + lag] - moyenne);
      }
      const r = dot / energie;
      if (r > meilleur) meilleur = r;
    }
    return Math.max(0, Math.min(1, meilleur));
  }

  /**
   * Résidu moyen d'un ajustement affine entre la pose neutre et la pose courante.
   * Un visage 3D tourné ne peut pas être expliqué par une transformation affine
   * 2D ; une photo plane, oui. Résultat normalisé par la largeur du visage.
   */
  _residuelAffine(reference, courante, largeurVisage) {
    if (!reference || !courante || reference.length < 8) return 0;
    const points = this.POINTS.filter(
      (i) => reference[i] && courante[i],
    );
    if (points.length < 6) return 0;

    const ajuster = (axe) => {
      // Résout [a b c] pour x' = a*x + b*y + c (ou y').
      let sxx = 0;
      let sxy = 0;
      let sx = 0;
      let syy = 0;
      let sy = 0;
      let n = 0;
      let sxv = 0;
      let syv = 0;
      let sv = 0;
      for (const i of points) {
        const x = reference[i].x;
        const y = reference[i].y;
        const v = axe === "x" ? courante[i].x : courante[i].y;
        sxx += x * x;
        sxy += x * y;
        sx += x;
        syy += y * y;
        sy += y;
        sxv += x * v;
        syv += y * v;
        sv += v;
        n += 1;
      }
      // Système 3x3 par la règle de Cramer.
      const det3 = (m) =>
        m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
        m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
        m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
      const base = [
        [sxx, sxy, sx],
        [sxy, syy, sy],
        [sx, sy, n],
      ];
      const det = det3(base);
      if (Math.abs(det) < 1e-9) return { a: 1, b: 0, c: 0 };
      const remplacer = (col, val) =>
        base.map((ligne, i) =>
          ligne.map((v, j) => (j === col ? val[i] : v)),
        );
      const a = det3(remplacer(0, [sxv, syv, sv])) / det;
      const b = det3(remplacer(1, [sxv, syv, sv])) / det;
      const c = det3(remplacer(2, [sxv, syv, sv])) / det;
      return { a, b, c };
    };

    const ax = ajuster("x");
    const ay = ajuster("y");
    let somme = 0;
    for (const i of points) {
      const x = reference[i].x;
      const y = reference[i].y;
      const px = ax.a * x + ax.b * y + ax.c;
      const py = ay.a * x + ay.b * y + ay.c;
      somme += Math.hypot(px - courante[i].x, py - courante[i].y);
    }
    return somme / points.length / Math.max(1e-6, largeurVisage);
  }

  /**
   * Agrège les mesures de la session.
   * @returns {Object} état prêt pour le rapport /api/authenticate
   */
  etat() {
    const pixels = this.analysesPixels;
    const mediane = (valeurs) => {
      if (!valeurs.length) return 0;
      const triees = [...valeurs].sort((a, b) => a - b);
      return triees[Math.floor(triees.length / 2)];
    };

    const texture = mediane(pixels.map((p) => p.texture));
    const ecran = mediane(pixels.map((p) => p.ecran));
    const periodicite = mediane(pixels.map((p) => p.periodicite));
    const nettete = mediane(pixels.map((p) => p.nettete));

    const profondeur = this.profondeurEvaluable
      ? Math.max(0, Math.min(1, this.profondeurMax / 0.012))
      : null;
    const mouvement = Math.max(0, Math.min(1, this.amplitudePose / 0.05));

    // Score pondéré : les signaux indisponibles sont retirés du dénominateur.
    const signaux = [
      [texture, 0.45],
      [profondeur, 0.25],
      [mouvement, 0.2],
      [nettete, 0.1],
    ].filter(([v]) => v !== null && v !== undefined);
    const poids = signaux.reduce((s, [, w]) => s + w, 0) || 1;
    const score = signaux.reduce((s, [v, w]) => s + v * w, 0) / poids;

    const alertes = new Set(this.alertes);
    if (pixels.length >= 5 && ecran > this.SEUIL_ECRAN_FORT) {
      alertes.add("ecran_periodique");
    }
    if (pixels.length >= 5 && texture < this.SEUIL_TEXTURE_MIN) {
      alertes.add("texture_faible");
    }
    if (pixels.length >= 5 && nettete < 0.04) {
      alertes.add("image_floue");
    }
    if (
      this.profondeurEvaluable &&
      profondeur !== null &&
      profondeur < this.SEUIL_PROFONDEUR_MIN
    ) {
      alertes.add("surface_plane");
    }

    return {
      score: Number(score.toFixed(3)),
      texture: Number(texture.toFixed(3)),
      profondeur:
        profondeur === null ? 0 : Number(profondeur.toFixed(3)),
      mouvement: Number(mouvement.toFixed(3)),
      ecran: Number(ecran.toFixed(3)),
      frames: this.frames,
      alertes: Array.from(alertes),
      details: {
        periodicite: Number(periodicite.toFixed(3)),
        nettete: Number(nettete.toFixed(3)),
        profondeurMesuree: Number(this.profondeurMax.toFixed(4)),
      },
    };
  }

  /**
   * Décide si la session doit être refusée pour falsification manifeste.
   * Volontairement conservateur : seuls les signaux forts bloquent, pour ne pas
   * rejeter un vrai visage mal éclairé. Les signaux faibles restent dans le
   * rapport et le score.
   * @param {string[]} [defis] Défis exécutés, pour renforcer le relief requis après yaw.
   * @returns {{accepte: boolean, raison: string}}
   */
  verifier(defis = []) {
    const etat = this.etat();
    const exigeReliefYaw = defis.some(
      (defi) => defi === "turn_left" || defi === "turn_right",
    );
    const seuilProfondeur = exigeReliefYaw
      ? this.SEUIL_PROFONDEUR_MIN_YAW
      : this.SEUIL_PROFONDEUR_MIN;
    if (etat.frames < this.FRAMES_MIN) {
      return {
        accepte: false,
        raison: "Trop peu de frames analysées pour vérifier le test anti-photo.",
      };
    }
    if (!this.profondeurEvaluable) {
      return {
        accepte: false,
        raison: exigeReliefYaw
          ? "Relief facial non évaluable. Tournez davantage la tête puis revenez de face."
          : "Relief facial non évaluable. Suivez la flèche et inclinez davantage la tête.",
      };
    }
    if (etat.profondeur < seuilProfondeur) {
      return {
        accepte: false,
        raison: exigeReliefYaw
          ? "Relief facial insuffisant pendant la rotation : photo ou écran probable."
          : "Relief facial insuffisant : photo ou écran probable. Présentez votre visage directement à la caméra.",
      };
    }
    if (etat.ecran >= this.SEUIL_ECRAN_MAX) {
      return {
        accepte: false,
        raison:
          "Écran ou image recapturée détecté (moiré/grille). Présentez un visage directement à la caméra.",
      };
    }
    if (etat.texture < this.SEUIL_TEXTURE_MIN) {
      return {
        accepte: false,
        raison:
          "Texture de peau non naturelle : photo imprimée ou écran probable. Présentez votre vrai visage.",
      };
    }
    if (etat.score < this.SEUIL_SCORE_MIN) {
      return {
        accepte: false,
        raison:
          "Visage non naturel : falsification probable (photo ou écran). Présentez votre vrai visage.",
      };
    }
    return { accepte: true, raison: "" };
  }

  /**
   * Rapport transmis au serveur dans /api/authenticate.
   * Ne contient que les champs attendus par models.AntiSpoofReport.
   */
  rapport() {
    const etat = this.etat();
    return {
      score: etat.score,
      texture: etat.texture,
      profondeur: etat.profondeur,
      mouvement: etat.mouvement,
      ecran: etat.ecran,
      frames: etat.frames,
      alertes: etat.alertes,
    };
  }
}

window.AntiSpoof = new AntiSpoofAnalyzer();
