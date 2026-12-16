import { FACE_GLYPH_FEATURES, FACE_GLYPH_FRAME } from "./FaceGlyph";

/**
 * Le téléphone du site : un seul dessin, repris partout (schéma de Fonctionnement, widget
 * « identité », appareil perdu). Version HTML : `.identity-device` reprend les mêmes mesures.
 * - Cadre : fond blanc, trait foncé de 2, arrondi de 18 pour 96 de large (proportionnel), sans ombre.
 * - Barre du haut : grise, 29 % de la largeur, 5 de haut, à 10 du bord.
 * - Visage : le visage FaceIN dans un disque violet clair ; deux anneaux de halo quand il est actif.
 */
export const PHONE_RADIUS_RATIO = 18 / 96;
export const PHONE_BAR_RATIO = 0.29;

type PhoneProps = { x: number; y: number; width: number; height: number; className?: string };

/** Cadre de téléphone en SVG, coin haut gauche en (x, y). */
export function PhoneSvg({ x, y, width, height, className = "" }: PhoneProps) {
  const bar = width * PHONE_BAR_RATIO;
  return (
    <g className={`device-phone ${className}`}>
      <rect className="device-frame" x={x} y={y} width={width} height={height} rx={width * PHONE_RADIUS_RATIO} />
      <rect className="device-frame__bar" x={x + (width - bar) / 2} y={y + 10} width={bar} height="5" rx="2.5" />
    </g>
  );
}

/** Visage FaceIN dans son disque, centré en (cx, cy). Même rapport visage / disque que le widget « identité » (28 / 54). */
export function FaceEnclaveSvg({ cx, cy, r = 27, on = false }: { cx: number; cy: number; r?: number; on?: boolean }) {
  const glyph = (r * 2 * 28) / 54;
  const scale = glyph / 96;
  return (
    <g className={`face-enclave${on ? " is-on" : ""}`} transform={`translate(${cx} ${cy})`}>
      <circle className="face-enclave__halo face-enclave__halo--outer" r={r + 12} />
      <circle className="face-enclave__halo" r={r + 6} />
      <circle className="face-enclave__disc" r={r} />
      <g className="face-enclave__glyph" transform={`translate(${-glyph / 2} ${-glyph / 2}) scale(${scale})`}>
        <path d={FACE_GLYPH_FRAME} />
        <path d={FACE_GLYPH_FEATURES} />
      </g>
    </g>
  );
}
