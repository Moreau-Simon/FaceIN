import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter } from "three";

/**
 * Rapport largeur / hauteur d'une cellule : cellules quasi carrées (0,78). Le glyphe (chasse ≈ 0,6 em) y est
 * centré avec un espacement des lettres d'environ un quart de cellule : texture isotrope, sans stries.
 */
export const GLYPH_ASPECT = 0.78;

/**
 * Caractères ASCII candidats pour la rampe de densité (classés à l'exécution selon leur encre réelle).
 * Exclus : les glyphes horizontaux (` ' , - ~ = ^ "), qui dessinent des bandes une fois répétés sur une
 * ligne, et les plus lourds (# & B @), qui faisaient des taches sombres sur les yeux et la bouche.
 */
const RAMP_CANDIDATES = [
  " ", ".", ":", ";", "!", "i", "r", "+", "*", "c", "v", "x", "z", "o", "e", "a", "s", "%", "8",
];

/** 15 niveaux régulièrement espacés en quantité d'encre mesurée : dégradé progressif, sans glyphe lourd. */
const RAMP_SIZE = 15;
/** Interligne ≈ 1 : corps de 0,95 × la cellule, léger étirement vertical (×1,15) pour remplir la ligne. */
const FONT_SCALE = 0.95;
const STRETCH = 1.15;
/** Caractères gras : traits plus épais, donc plus de pixels colorés par cellule (couleurs plus vives). */
const FONT_WEIGHT = 800;
/**
 * Graisse ajoutée au-delà de la plus lourde graisse de la police (SF Mono s'arrête à 800) : contour du glyphe
 * de 7 % du corps, soit ≈ 3,5 % ajoutés de chaque côté de chaque trait.
 */
const EMBOLDEN = 0.07;
const FONT_STACK = 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';

export type GlyphAtlas = {
  texture: CanvasTexture;
  glyphs: string[];
  rampSize: number;
};

/** Encre blanche sur fond noir, police et contour d'épaississement communs à la mesure et à l'atlas. */
function prepareContext(context: CanvasRenderingContext2D, width: number, height: number, font: string, fontSize: number) {
  context.fillStyle = "#000";
  context.fillRect(0, 0, width, height);
  context.fillStyle = "#fff";
  context.strokeStyle = "#fff";
  context.lineWidth = fontSize * EMBOLDEN;
  context.lineJoin = "round";
  context.font = font;
  context.textAlign = "center";
  context.textBaseline = "alphabetic";
}

/** Glyphe centré sur sa hauteur d'x puis étiré verticalement (police à chasse fixe : hauteur d'x ≈ 0,53 em). */
function drawGlyph(context: CanvasRenderingContext2D, glyph: string, x: number, width: number, height: number, fontSize: number) {
  context.save();
  context.translate(x + width / 2, height / 2);
  context.scale(1, STRETCH);
  context.fillText(glyph, 0, fontSize * 0.265);
  context.strokeText(glyph, 0, fontSize * 0.265);
  context.restore();
}

/**
 * Mesure l'encre de chaque candidat dans la police réellement disponible, puis retient `RAMP_SIZE` glyphes
 * répartis régulièrement entre le blanc et le plus dense : la rampe reste monotone quel que soit le système.
 */
function pickRamp(tileWidth: number, tileHeight: number, font: string, fontSize: number): string[] {
  const canvas = document.createElement("canvas");
  canvas.width = tileWidth * RAMP_CANDIDATES.length;
  canvas.height = tileHeight;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return RAMP_CANDIDATES.slice(0, RAMP_SIZE);
  prepareContext(context, canvas.width, canvas.height, font, fontSize);
  RAMP_CANDIDATES.forEach((glyph, index) => drawGlyph(context, glyph, index * tileWidth, tileWidth, tileHeight, fontSize));
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);

  const measured = RAMP_CANDIDATES.map((glyph, index) => {
    let ink = 0;
    for (let y = 0; y < tileHeight; y += 1) {
      for (let x = index * tileWidth; x < (index + 1) * tileWidth; x += 1) ink += data[(y * canvas.width + x) * 4];
    }
    return { glyph, ink };
  }).sort((a, b) => a.ink - b.ink);

  const max = measured[measured.length - 1].ink || 1;
  const ramp: string[] = [" "];
  const used = new Set([" "]);
  for (let level = 1; level < RAMP_SIZE; level += 1) {
    const target = (level / (RAMP_SIZE - 1)) * max;
    let best = measured[measured.length - 1];
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const candidate of measured) {
      if (used.has(candidate.glyph)) continue;
      const distance = Math.abs(candidate.ink - target);
      if (distance < bestDistance) {
        best = candidate;
        bestDistance = distance;
      }
    }
    used.add(best.glyph);
    ramp.push(best.glyph);
  }
  // Garantit l'ordre croissant même si deux niveaux se croisent.
  return ramp.sort((a, b) => measured.findIndex((m) => m.glyph === a) - measured.findIndex((m) => m.glyph === b));
}

/** Atlas d'une ligne contenant la rampe de densité, dessiné à deux fois la taille d'affichage. */
export function buildGlyphAtlas(cellWidth: number, cellHeight: number): GlyphAtlas {
  const tileWidth = Math.max(8, Math.round(cellWidth * 2));
  const tileHeight = Math.max(14, Math.round(cellHeight * 2));
  const fontSize = Math.round(tileHeight * FONT_SCALE);
  const font = `${FONT_WEIGHT} ${fontSize}px ${FONT_STACK}`;
  const ramp = pickRamp(tileWidth, tileHeight, font, fontSize);
  const glyphs = ramp;

  const canvas = document.createElement("canvas");
  canvas.width = tileWidth * glyphs.length;
  canvas.height = tileHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D indisponible pour l'atlas de glyphes.");
  prepareContext(context, canvas.width, canvas.height, font, fontSize);
  glyphs.forEach((glyph, index) => drawGlyph(context, glyph, index * tileWidth, tileWidth, tileHeight, fontSize));

  const texture = new CanvasTexture(canvas);
  texture.generateMipmaps = true;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.needsUpdate = true;

  return { texture, glyphs, rampSize: ramp.length };
}
