import { useId, useRef } from "react";
import { motion, useInView, useReducedMotion } from "motion/react";

type RibbonProps = {
  className?: string;
  animated?: boolean;
  /** Masque le SVG aux lecteurs d'écran quand il est purement décoratif. */
  decorative?: boolean;
  /**
   * « contain » (défaut) : le dessin garde sa taille et sa boîte suit ses proportions.
   * « cover » : le dessin remplit toute la boîte imposée par le CSS (largeur ET hauteur), quitte à être rogné à gauche et en bas.
   */
  fit?: "contain" | "cover";
};

/** Trois bandes (le « drap ») : formes, dégradés et durée de dérive propre à chacune. */
type Band = { key: string; d: string; drift: { x: number[]; y: number[]; rotate: number[] }; duration: number };

/**
 * Chaque bande est prolongée au-dessus du cadre (y < 0, hors du viewBox) par un rectangle de même largeur que son bord haut.
 * Rendu avec `overflow: visible` puis rogné par le bloc parent : quand la bande dérive (translation, rotation) ou entre
 * en scène, son bord haut reste toujours au-dessus du bloc, et le fond n'apparaît jamais entre le bloc et le ruban.
 */
const TOP_BLEED = 120;
const topBleed = (fromX: number, toX: number) => `M${fromX} ${-TOP_BLEED}H${toX}V1H${fromX}Z`;

const ribbonBands: Band[] = [
  {
    key: "blue",
    d: `${topBleed(-20, 362)}M0 0h362c72 156 157 290 215 421 36 81 39 145 22 199h-91c12-75 3-139-43-202C375 275 184 132 0 0Z`,
    drift: { x: [0, 7, -3, 0], y: [0, 5, 2, 0], rotate: [0, 0.5, -0.3, 0] },
    duration: 14,
  },
  {
    key: "sunset",
    d: `${topBleed(228, 514)}M228 0h286c60 148 85 282 68 389-10 67-36 115-68 142-31-103-102-239-286-531Z`,
    drift: { x: [0, -5, 4, 0], y: [0, 7, 3, 0], rotate: [0, -0.6, 0.4, 0] },
    duration: 11.5,
  },
  {
    key: "lilac",
    d: `${topBleed(470, 622)}M470 0h152c59 168 58 349 13 493-22 70-32 113-23 127h-83c-10-66 16-136 38-218 36-135 16-272-97-402Z`,
    drift: { x: [0, 4, -6, 0], y: [0, 4, 8, 0], rotate: [0, 0.4, -0.5, 0] },
    duration: 16.5,
  },
];

const threads = [
  { d: "M347 10c109 154 188 298 215 440", opacity: 0.65 },
  { d: "M438 4c82 145 137 280 156 399", opacity: 0.55 },
  { d: "M564 12c57 158 70 312 39 438", opacity: 0.42 },
];

const enterEase: [number, number, number, number] = [0.16, 1, 0.3, 1];

/**
 * Ruban du hero et du bandeau démo.
 * Entrée : chaque bande « tombe » depuis le haut (scaleY + translation), puis les fils blancs se dessinent.
 * Repos : dérive lente et décalée (transform uniquement, composité GPU), suspendue hors écran.
 * prefers-reduced-motion : rendu statique.
 */
export function RibbonArtwork({ className = "", animated = true, decorative = false, fit = "contain" }: RibbonProps) {
  const gradientId = useId().replaceAll(":", "");
  const ref = useRef<SVGSVGElement>(null);
  const inView = useInView(ref, { amount: 0.1 });
  const entered = useInView(ref, { amount: 0.2, once: true });
  const reduceMotion = useReducedMotion();
  const shouldAnimate = animated && !reduceMotion;
  const drifting = shouldAnimate && inView && entered;

  return (
    <svg
      ref={ref}
      className={`ribbon-art ${className}`}
      viewBox="0 0 680 620"
      preserveAspectRatio={fit === "cover" ? "xMaxYMin slice" : "xMaxYMin meet"}
      overflow="visible"
      {...(decorative
        ? { "aria-hidden": true, focusable: false }
        : { role: "img", "aria-label": "Rubans de couleur illustrant le parcours de vérification FaceIN" })}
    >
      <defs>
        <linearGradient id={`${gradientId}-blue`} x1="0" y1=".16" x2="1" y2="1">
          <stop stopColor="#c9e6ff" />
          <stop offset=".42" stopColor="#a49bff" />
          <stop offset=".77" stopColor="#ed83df" />
          <stop offset="1" stopColor="#ffbfdc" />
        </linearGradient>
        <linearGradient id={`${gradientId}-sunset`} x1="0" y1=".18" x2="1" y2="1">
          <stop stopColor="#ffd45c" />
          <stop offset=".48" stopColor="#ff8c43" />
          <stop offset="1" stopColor="#f65d9c" />
        </linearGradient>
        <linearGradient id={`${gradientId}-lilac`} x1="0" y1=".16" x2="0" y2="1">
          <stop stopColor="#ff88b0" />
          <stop offset=".5" stopColor="#ffb452" />
          <stop offset="1" stopColor="#8666f5" />
        </linearGradient>
      </defs>
      {ribbonBands.map((band, index) => (
        <motion.g
          key={band.key}
          style={{ transformBox: "fill-box", transformOrigin: "50% 0%" }}
          animate={drifting ? band.drift : { x: 0, y: 0, rotate: 0 }}
          transition={drifting
            ? { duration: band.duration, ease: "easeInOut", repeat: Infinity, delay: 1.4 + index * 0.3 }
            : { duration: 0.8, ease: "easeOut" }}
        >
          <motion.path
            d={band.d}
            fill={`url(#${gradientId}-${band.key})`}
            style={{ transformBox: "fill-box", transformOrigin: "50% 0%" }}
            initial={shouldAnimate ? { opacity: 0, y: -48, scaleY: 0.82 } : false}
            animate={shouldAnimate ? (entered ? { opacity: 1, y: 0, scaleY: 1 } : { opacity: 0, y: -48, scaleY: 0.82 }) : undefined}
            transition={{ duration: 1.5, delay: 0.12 * index, ease: enterEase }}
          />
        </motion.g>
      ))}
      {threads.map((thread, index) => (
        <motion.path
          key={thread.d}
          d={thread.d}
          fill="none"
          stroke="white"
          strokeOpacity={thread.opacity}
          strokeLinecap="round"
          initial={shouldAnimate ? { pathLength: 0 } : false}
          animate={shouldAnimate ? { pathLength: entered ? 1 : 0 } : undefined}
          transition={{ duration: 1.6, delay: 0.7 + index * 0.14, ease: enterEase }}
        />
      ))}
    </svg>
  );
}

export function ProofRays() {
  const reduceMotion = useReducedMotion();
  const centerX = 400;
  const centerY = 250;
  const rays = Array.from({ length: 48 }, (_, index) => {
    const angle = (-158 + index * 2.5) * (Math.PI / 180);
    const length = 110 + ((index * 37) % 115);
    return {
      x: centerX + Math.cos(angle) * length,
      y: centerY + Math.sin(angle) * length,
      color: ["#8a72ff", "#d27cf1", "#ff8ab4", "#ffbd69"][index % 4],
    };
  });

  return (
    <svg
      className="proof-rays"
      viewBox="0 0 800 280"
      role="img"
      aria-label="Visualisation abstraite d'une preuve examinée par plusieurs nœuds"
    >
      <defs>
        <radialGradient id="ray-origin">
          <stop stopColor="#ffba52" />
          <stop offset=".18" stopColor="#f47ebc" stopOpacity=".6" />
          <stop offset="1" stopColor="#f7f5ff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx={centerX} cy={centerY} rx="250" ry="155" fill="url(#ray-origin)" />
      {rays.map((ray, index) => (
        <motion.line
          key={index}
          x1={centerX}
          y1={centerY}
          x2={ray.x}
          y2={ray.y}
          stroke={ray.color}
          strokeOpacity=".42"
          strokeWidth="1.1"
          initial={reduceMotion ? false : { pathLength: 0, opacity: 0 }}
          whileInView={reduceMotion ? undefined : { pathLength: 1, opacity: 1 }}
          viewport={{ once: true, amount: 0.35 }}
          transition={{ duration: 0.55, delay: index * 0.008 }}
        />
      ))}
      <circle cx={centerX} cy={centerY} r="5" fill="#ff9c5e" />
    </svg>
  );
}

export function NetworkSphere() {
  const dots = Array.from({ length: 100 }, (_, index) => {
    const row = Math.floor(index / 10);
    const column = index % 10;
    const offset = row % 2 ? 5 : 0;
    const x = 25 + column * 10 + offset;
    const y = 16 + row * 8;
    const distance = Math.hypot(x - 70, y - 53);
    return { x, y, opacity: Math.max(0.18, 1 - distance / 80) };
  });

  return (
    <svg className="network-sphere" viewBox="0 0 150 110" aria-hidden="true">
      {dots.map((dot, index) => (
        <circle
          key={index}
          cx={dot.x}
          cy={dot.y}
          r="1.35"
          fill={index % 7 === 0 ? "#fd7c9f" : "#7868f6"}
          opacity={dot.opacity}
        />
      ))}
      <path d="m47 45 47 15-26 24-21-39Z" fill="none" stroke="#a79cff" strokeDasharray="2 3" />
      <circle cx="47" cy="45" r="5.5" fill="white" stroke="#6b5bff" strokeWidth="1.5" />
      <circle cx="94" cy="60" r="5.5" fill="white" stroke="#6b5bff" strokeWidth="1.5" />
      <circle cx="68" cy="84" r="5.5" fill="white" stroke="#6b5bff" strokeWidth="1.5" />
      <text x="47" y="47" textAnchor="middle" fontSize="5" fill="#5545df">A</text>
      <text x="94" y="62" textAnchor="middle" fontSize="5" fill="#5545df">B</text>
      <text x="68" y="86" textAnchor="middle" fontSize="5" fill="#5545df">C</text>
    </svg>
  );
}
