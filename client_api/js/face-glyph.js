/**
 * FaceIn - Glyphe « Face ID » animé du scanner.
 *
 * Pendant un défi de vie, le glyphe montre le geste attendu (clignement,
 * rotation, sourire, tête haute/basse) : d'abord en grand au centre de la
 * caméra pour la démonstration, puis dans une pastille en bas à gauche pour
 * laisser voir le visage pendant l'exécution. Le texte de la consigne reste
 * dans la zone `.scanner__instruction`, donc l'information n'est jamais portée
 * par la seule animation.
 *
 * Le rendu est un SVG autonome, animé en CSS. `prefers-reduced-motion` est
 * respecté : les poses restent lisibles, mais les boucles sont coupées.
 */
class FaceGlyph {
  constructor() {
    this.element = null;
    this.mode = null;

    // Un changement de taille pendant une démonstration doit recentrer le
    // glyphe : les décalages sont calculés en pixels depuis le dock.
    window.addEventListener("resize", () => {
      if (this.element && this.element.classList.contains("is-centered")) {
        this._centrer(this.element);
      }
    });
  }

  /** Construit le SVG du mode demandé. */
  _rendre(mode) {
    const commun =
      'class="face-glyph face-glyph--challenge" viewBox="0 0 96 96" fill="none" ' +
      'stroke="currentColor" stroke-width="4" stroke-linecap="round" ' +
      'stroke-linejoin="round" aria-hidden="true" focusable="false"';

    if (mode === "success") {
      return (
        `<svg ${commun.replace("face-glyph--challenge", "face-glyph--success")}>` +
        '<circle class="glyph-check-circle" cx="48" cy="48" r="34"></circle>' +
        '<path class="glyph-check" d="M32 49l11 11 22-23"></path>' +
        "</svg>"
      );
    }

    return (
      `<svg ${commun}>` +
      '<g class="glyph-face">' +
      '<path class="glyph-frame" d="M8 28V22a14 14 0 0 1 14-14h6M68 8h6a14 14 0 0 1 14 14v6M88 68v6a14 14 0 0 1-14 14h-6M28 88h-6A14 14 0 0 1 8 74v-6"></path>' +
      '<g class="glyph-eyes">' +
      '<path class="glyph-eye" d="M34 38v8"></path>' +
      '<path class="glyph-eye" d="M62 38v8"></path>' +
      "</g>" +
      '<path class="glyph-nose" d="M48 36v18h-5"></path>' +
      '<path class="glyph-mouth glyph-mouth--neutral" d="M36 66q12 3 24 0"></path>' +
      '<path class="glyph-mouth glyph-mouth--smile" d="M31 61q17 20 34 0"></path>' +
      "</g>" +
      '<path class="glyph-arrow glyph-arrow--turn-left" d="M14 48H2M10 40l-8 8 8 8"></path>' +
      '<path class="glyph-arrow glyph-arrow--turn-right" d="M82 48h12M86 40l8 8-8 8"></path>' +
      '<path class="glyph-arrow glyph-arrow--up" d="M48 14V2M40 10l8-8 8 8"></path>' +
      '<path class="glyph-arrow glyph-arrow--down" d="M48 82v12M40 88l8 8 8-8"></path>' +
      "</svg>"
    );
  }

  /**
   * Affiche le geste demandé dans le médaillon du scanner.
   * @param {HTMLElement|null} element
   * @param {"idle"|"success"|"blink"|"turn_left"|"turn_right"|"smile"|"look_up"|"look_down"} mode
   * @param {{placement?: "center"|"dock"}} [options] - `center` : démonstration
   *        en grand au milieu de la caméra ; `dock` : pastille en bas à gauche.
   */
  montrer(element, mode, options = {}) {
    if (!element) return;
    const connu = [
      "idle",
      "success",
      "blink",
      "turn_left",
      "turn_right",
      "smile",
      "look_up",
      "look_down",
    ];
    const suivant = connu.includes(mode) ? mode : "idle";
    const placement = options.placement === "center" ? "center" : "dock";

    if (this.element !== element || this.mode !== suivant) {
      this.element = element;
      this.mode = suivant;
      element.innerHTML = this._rendre(suivant);
      element.dataset.mode = suivant;
      element.hidden = false;
      // Force le redémarrage des animations CSS quand le défi change.
      void element.offsetWidth;
      element.classList.add("is-visible");
    }

    // Après `hidden = false` : les dimensions sont mesurables pour centrer.
    this.placer(element, placement);
  }

  /**
   * Calcule le déplacement du dock vers le centre de la caméra.
   * On n'anime que `transform` (translate + scale), jamais la mise en page.
   * @param {HTMLElement} element
   */
  _centrer(element) {
    const stage = element.closest(".scanner__stage");
    if (!stage) return;
    const largeur = element.offsetWidth;
    const hauteur = element.offsetHeight;
    const stageLargeur = stage.clientWidth;
    const stageHauteur = stage.clientHeight;
    if (!largeur || !hauteur || !stageLargeur || !stageHauteur) return;

    const cible = stageLargeur * 0.58;
    const echelle = Math.max(1, Math.min(1.6, cible / largeur));
    const dx = stageLargeur / 2 - (element.offsetLeft + largeur / 2);
    const dy = stageHauteur / 2 - (element.offsetTop + hauteur / 2);

    element.style.setProperty("--glyph-dx", `${dx.toFixed(1)}px`);
    element.style.setProperty("--glyph-dy", `${dy.toFixed(1)}px`);
    element.style.setProperty("--glyph-scale", echelle.toFixed(3));
  }

  /**
   * Déplace le glyphe sans changer le geste affiché.
   * @param {HTMLElement|null} element
   * @param {"center"|"dock"} placement
   */
  placer(element, placement = "dock") {
    if (!element) return;
    if (placement === "center") {
      element.classList.add("is-centered");
      element.classList.remove("is-docked");
      this._centrer(element);
      return;
    }
    element.classList.remove("is-centered");
    element.classList.add("is-docked");
    element.style.setProperty("--glyph-dx", "0px");
    element.style.setProperty("--glyph-dy", "0px");
    element.style.setProperty("--glyph-scale", "1");
  }

  /** Retire le glyphe (caméra inactive, erreur, fin de séquence). */
  cacher(element) {
    if (!element) return;
    element.classList.remove("is-visible", "is-centered", "is-docked");
    element.hidden = true;
    element.style.removeProperty("--glyph-dx");
    element.style.removeProperty("--glyph-dy");
    element.style.removeProperty("--glyph-scale");
    element.replaceChildren();
    if (this.element === element) {
      this.element = null;
      this.mode = null;
    }
  }
}

// Exposition globale (même convention que les autres modules de client_api).
window.FaceGlyph = new FaceGlyph();
