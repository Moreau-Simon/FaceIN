/**
 * FaceIn — Maillage facial 3D léger (points et traits)
 *
 * Dessine les 468 repères MediaPipe sur un canvas superposé à la vidéo, pendant
 * le test de vie. Le rendu est volontairement discret : quelques dizaines de
 * points et les contours du visage, pas la tessellation complète.
 *
 * Le canvas reprend exactement le cadrage de la vidéo (`object-fit: cover`) et
 * le même miroir CSS. Aucune image n'est lue ni transmise : on ne dessine que
 * les coordonnées déjà calculées localement par face-mesh.js.
 *
 * `prefers-reduced-motion` ne change rien ici : le maillage suit le visage mais
 * n'ajoute aucune animation autonome.
 */
class FaceOverlay {
  constructor() {
    /** @type {WeakMap<HTMLVideoElement, HTMLCanvasElement>} */
    this.canvases = new WeakMap();
    this.derniereFrame = 0;

    // Contours du visage (indices MediaPipe). Volontairement peu nombreux :
    // le maillage doit rester une aide visuelle, pas masquer le visage.
    this.CONTOURS = [
      // Ovale du visage
      [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365,
        379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93,
        234, 127, 162, 21, 54, 103, 67, 109, 10],
      // Yeux
      [33, 160, 158, 133, 153, 144, 33],
      [362, 385, 387, 263, 373, 380, 362],
      // Sourcils
      [70, 63, 105, 66, 107, 55, 65, 52, 53, 46],
      [300, 293, 334, 296, 336, 285, 295, 282, 283, 276],
      // Arête et base du nez
      [168, 6, 197, 195, 5, 4, 1, 2],
      [98, 327, 326, 94, 370, 369, 395, 378, 400, 377, 152],
      // Lèvres (contour extérieur puis intérieur)
      [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267,
        0, 37, 39, 40, 185, 61],
      [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312,
        13, 82, 81, 80, 191, 78],
    ];

    // Points mis en avant, en plus d'un sous-échantillonnage régulier.
    this.POINTS = new Set([
      10, 152, 168, 6, 197, 1, 33, 133, 362, 263, 61, 291, 13, 14, 78, 308,
      234, 454, 127, 356, 70, 300, 105, 334,
    ]);
  }

  /** Retrouve (ou crée) le canvas associé à une vidéo. */
  _canvasPour(video) {
    const connu = this.canvases.get(video);
    if (connu && connu.isConnected) return connu;

    const medaillon = video.closest(".scanner__medallion");
    const canvas = medaillon && medaillon.querySelector(".scanner__mesh");
    if (!canvas) return null;
    this.canvases.set(video, canvas);
    return canvas;
  }

  /** Aligne la résolution interne du canvas sur celle de la vidéo. */
  _dimensionner(canvas, video) {
    const largeur = video.videoWidth;
    const hauteur = video.videoHeight;
    if (!largeur || !hauteur) return false;
    if (canvas.width !== largeur || canvas.height !== hauteur) {
      canvas.width = largeur;
      canvas.height = hauteur;
    }
    return true;
  }

  /**
   * Dessine le maillage d'une frame déjà analysée.
   * @param {HTMLVideoElement} video
   * @param {Object|null} frame - Mesures renvoyées par FaceMesh.detecter()
   */
  dessiner(video, frame) {
    const canvas = this._canvasPour(video);
    if (!canvas) return;

    const landmarks = frame && frame.landmarks;
    if (!Array.isArray(landmarks) || landmarks.length < 468) {
      this.effacer(video);
      return;
    }
    if (!this._dimensionner(canvas, video)) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const { width: largeur, height: hauteur } = canvas;
    ctx.clearRect(0, 0, largeur, hauteur);

    // Épaisseur proportionnelle à la résolution : la vidéo est souvent
    // analysée en 640×480 mais affichée dans un cercle de ~300 px.
    const echelle = Math.max(0.8, Math.min(2.4, largeur / 640));
    const epaisseur = 0.9 * echelle;
    const px = (point) => point.x * largeur;
    const py = (point) => point.y * hauteur;

    // Couleurs lues sur le canvas lui-même : intégrée au site (/connexion), la feuille du client
    // déclare ses variables sur le conteneur de la carte et non sur <html>. Lues sur <html>, elles
    // étaient vides et le canvas gardait son noir par défaut. Repli explicite si une variable manque.
    const styles = getComputedStyle(canvas);
    const couleur = (nom, repli) => styles.getPropertyValue(nom).trim() || repli;
    const ligneHalo = couleur("--mesh-line-a07", "rgb(83 58 253 / 7%)");
    const ligne = couleur("--mesh-line-a30", "rgb(83 58 253 / 30%)");
    const pointCouleur = couleur("--mesh-point-a55", "rgb(122 92 255 / 55%)");

    // Halo très léger : deux traits fins, le large reste presque transparent.
    for (const [couleurTrait, facteur] of [
      [ligneHalo, 2.4],
      [ligne, 1],
    ]) {
      ctx.strokeStyle = couleurTrait;
      ctx.lineWidth = epaisseur * facteur;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      for (const contour of this.CONTOURS) {
        ctx.beginPath();
        for (let i = 0; i < contour.length; i += 1) {
          const point = landmarks[contour[i]];
          if (!point) continue;
          if (i === 0) ctx.moveTo(px(point), py(point));
          else ctx.lineTo(px(point), py(point));
        }
        ctx.stroke();
      }
    }

    // Points : un sur six, plus les repères structurants. Le rayon varie
    // légèrement avec la profondeur (z MediaPipe) pour un effet 3D discret.
    for (let i = 0; i < landmarks.length; i += 1) {
      if (i % 6 !== 0 && !this.POINTS.has(i)) continue;
      const point = landmarks[i];
      if (!point) continue;
      const profondeur = Math.max(-0.05, Math.min(0.05, point.z || 0));
      const rayon = 1.3 * echelle * (1 - profondeur * 5);
      ctx.beginPath();
      ctx.fillStyle = pointCouleur;
      ctx.arc(px(point), py(point), Math.max(0.7, rayon), 0, Math.PI * 2);
      ctx.fill();
    }

    canvas.classList.add("is-active");
  }

  /** Efface le maillage (aucun visage, fin du test, caméra arrêtée). */
  effacer(video) {
    if (!video) return;
    const canvas = this._canvasPour(video);
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    canvas.classList.remove("is-active");
  }

  /** Efface tous les maillages connus (arrêt caméra, changement d'onglet). */
  effacerTout() {
    document.querySelectorAll(".scanner__mesh").forEach((canvas) => {
      const ctx = canvas.getContext("2d");
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
      canvas.classList.remove("is-active");
    });
  }
}

// Exposition globale (même convention que les autres modules de client_api).
window.FaceOverlay = new FaceOverlay();
