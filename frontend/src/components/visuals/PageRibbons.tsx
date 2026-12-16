import { useId, useRef } from "react";
import { motion, useInView, useReducedMotion } from "motion/react";

/**
 * Rubans du haut de page (Intégrer et pages « Légal »). Mêmes dégradés que les rubans de l'accueil
 * et de Connexion, mais une forme et un mouvement propres au sujet de chaque page :
 * - integrate : deux rubans qui se croisent et se tressent (le site et FaceIN qui se relient) ;
 * - privacy : un ruban qui s'enroule sur lui-même (protection) ;
 * - terms : trois bandes droites et parallèles, coupées net (un cadre) ;
 * - legal : un ruban principal sobre, accompagné de rubans plus fins ;
 * - about : un éventail de rubans partant d'un même point (une équipe).
 *
 * Chaque ruban est un trait épais qui part 160 unités au-dessus du bloc : le haut du bloc reste
 * couvert quel que soit le mouvement (amplitudes bien inférieures), et le ruban a une vraie fin
 * (bout arrondi ou coupé), jamais un fondu. Le cadre (640 × 580) laisse au moins 40 unités de marge
 * à droite et en bas des dessins, mouvement compris : les bouts ne sont jamais coupés.
 * En mouvement réduit, les rubans sont fixes.
 */
export type RibbonVariant = "integrate" | "privacy" | "terms" | "legal" | "about";
type Tone = "blue" | "sunset" | "lilac";

type Ribbon = {
  d: string;
  tone: Tone;
  width: number;
  cap?: "round" | "butt";
  sheen?: boolean;
  /** Mouvement en boucle (x, y en unités du dessin, rotation en degrés autour de `pivot`). */
  drift: { x?: number[]; y?: number[]; rotate?: number[]; scale?: number[] };
  duration: number;
  pivot: [number, number];
};

const RIBBONS: Record<RibbonVariant, Ribbon[]> = {
  integrate: [
    { d: "M250 -160C250 40 470 120 440 240S300 360 380 470", tone: "blue", width: 56, sheen: true, drift: { x: [0, 12, 0], rotate: [0, 1.2, 0] }, duration: 9, pivot: [250, -160] },
    { d: "M560 -160C560 30 300 110 340 240S500 350 440 440", tone: "sunset", width: 48, sheen: true, drift: { x: [0, -12, 0], rotate: [0, -1.2, 0] }, duration: 9, pivot: [560, -160] },
    { d: "M410 -160C410 40 392 170 404 330", tone: "lilac", width: 18, drift: { x: [0, 4, -4, 0] }, duration: 7, pivot: [410, -160] },
  ],
  privacy: [
    { d: "M300 -160C300 40 250 160 300 250", tone: "lilac", width: 26, drift: { rotate: [0, -1.4, 0] }, duration: 8, pivot: [300, -160] },
    { d: "M420 -160C420 60 560 150 500 250C450 330 330 300 350 220C370 150 500 180 510 290C520 380 450 440 400 480", tone: "blue", width: 56, sheen: true, drift: { rotate: [0, 1, 0], scale: [1, 1.03, 1] }, duration: 10, pivot: [420, -160] },
    { d: "M560 -160C560 20 590 120 570 200", tone: "sunset", width: 30, drift: { rotate: [0, 1.6, 0] }, duration: 8.5, pivot: [560, -160] },
  ],
  terms: [
    { d: "M250 -160L430 310", tone: "blue", width: 52, cap: "butt", drift: { x: [0, 4, 0], y: [0, 10, 0] }, duration: 7, pivot: [250, -160] },
    { d: "M340 -160L540 360", tone: "sunset", width: 52, cap: "butt", drift: { x: [0, 4, 0], y: [0, 10, 0] }, duration: 7.6, pivot: [340, -160] },
    { d: "M430 -160L590 255", tone: "lilac", width: 52, cap: "butt", drift: { x: [0, 4, 0], y: [0, 10, 0] }, duration: 8.2, pivot: [430, -160] },
  ],
  legal: [
    { d: "M330 -160C330 0 300 90 340 170", tone: "sunset", width: 30, drift: { rotate: [0, 1.6, 0] }, duration: 9, pivot: [330, -160] },
    { d: "M470 -160C470 80 360 160 400 300S540 400 490 480", tone: "lilac", width: 52, sheen: true, drift: { rotate: [0, -1.5, 0, 1.2, 0] }, duration: 12, pivot: [470, -160] },
    { d: "M548 -160C548 60 450 170 470 290S590 360 572 420", tone: "blue", width: 20, drift: { rotate: [0, 1.2, 0, -1, 0] }, duration: 12, pivot: [548, -160] },
    { d: "M588 -160C588 -20 604 60 586 140", tone: "sunset", width: 24, drift: { rotate: [0, -1.8, 0] }, duration: 8, pivot: [588, -160] },
  ],
  about: [
    { d: "M440 -160Q330 120 250 330", tone: "blue", width: 34, drift: { rotate: [0, 2.4, 0] }, duration: 8, pivot: [440, -160] },
    { d: "M440 -160Q380 160 350 440", tone: "sunset", width: 36, drift: { rotate: [0, 1.2, 0] }, duration: 8, pivot: [440, -160] },
    { d: "M440 -160Q460 160 470 400", tone: "lilac", width: 34, drift: { rotate: [0, -1.2, 0] }, duration: 8, pivot: [440, -160] },
    { d: "M440 -160Q540 100 575 300", tone: "blue", width: 30, drift: { rotate: [0, -2.4, 0] }, duration: 8, pivot: [440, -160] },
  ],
};

const GRADIENTS: Record<Tone, { offset: number; color: string }[]> = {
  blue: [{ offset: 0, color: "#c9e6ff" }, { offset: 0.42, color: "#a49bff" }, { offset: 0.77, color: "#ed83df" }, { offset: 1, color: "#ffbfdc" }],
  sunset: [{ offset: 0, color: "#ffd45c" }, { offset: 0.48, color: "#ff8c43" }, { offset: 1, color: "#f65d9c" }],
  lilac: [{ offset: 0, color: "#ff88b0" }, { offset: 0.5, color: "#ffb452" }, { offset: 1, color: "#8666f5" }],
};

const enterEase = [0.22, 1, 0.36, 1] as const;
/** Rubans épaissis de 20 % par rapport aux largeurs ci-dessus (marges du cadre recontrôlées). */
const WIDTH_SCALE = 1.2;

export function PageRibbons({ variant, className = "" }: { variant: RibbonVariant; className?: string }) {
  const id = useId().replaceAll(":", "");
  const ref = useRef<SVGSVGElement>(null);
  const inView = useInView(ref, { amount: 0.1 });
  const reduceMotion = useReducedMotion();
  const ribbons = RIBBONS[variant];

  return (
    <svg
      ref={ref}
      className={`page-ribbons page-ribbons--${variant} ${className}`}
      viewBox="0 0 640 580"
      preserveAspectRatio="xMaxYMin meet"
      overflow="visible"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        {(Object.keys(GRADIENTS) as Tone[]).map((tone) => (
          <linearGradient key={tone} id={`${id}-${tone}`} x1="0" y1="0" x2=".35" y2="1">
            {GRADIENTS[tone].map((stop) => <stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />)}
          </linearGradient>
        ))}
      </defs>
      {ribbons.map((ribbon, index) => (
        <motion.g
          key={ribbon.d}
          style={{ transformBox: "view-box", transformOrigin: `${ribbon.pivot[0]}px ${ribbon.pivot[1]}px` }}
          initial={false}
          animate={!reduceMotion && inView ? ribbon.drift : { x: 0, y: 0, rotate: 0, scale: 1 }}
          transition={!reduceMotion && inView
            ? { duration: ribbon.duration, ease: "easeInOut", repeat: Infinity, delay: 1.6 + index * 0.25 }
            : { duration: 0.8, ease: "easeOut" }}
        >
          <motion.path
            d={ribbon.d}
            fill="none"
            stroke={`url(#${id}-${ribbon.tone})`}
            strokeWidth={ribbon.width * WIDTH_SCALE}
            strokeLinecap={ribbon.cap ?? "round"}
            strokeLinejoin="round"
            initial={reduceMotion ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 1.6, delay: 0.15 * index, ease: enterEase }}
          />
          {ribbon.sheen && (
            <motion.path
              d={ribbon.d}
              fill="none"
              stroke="#fff"
              strokeOpacity={0.45}
              strokeWidth={1.4}
              strokeLinecap="round"
              initial={reduceMotion ? false : { pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 1.8, delay: 0.5 + 0.15 * index, ease: enterEase }}
            />
          )}
        </motion.g>
      ))}
    </svg>
  );
}
