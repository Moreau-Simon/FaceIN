import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { RibbonArtwork } from "../Artwork";
import { AsciiRibbonEngine, supportsWebGL2, type RibbonMode } from "./ribbonEngine";

let webgl2: boolean | null = null;
function hasWebGL2() {
  if (webgl2 === null) webgl2 = typeof window !== "undefined" && supportsWebGL2();
  return webgl2;
}

function useRibbonEngine(mode: RibbonMode, enabled: boolean, heroSelector?: string) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reduceMotion = Boolean(useReducedMotion());
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!enabled || !canvas) return;
    const engine = AsciiRibbonEngine.create(canvas, {
      mode,
      still: reduceMotion,
      heroHeight: heroSelector ? () => (document.querySelector<HTMLElement>(heroSelector)?.offsetHeight ?? window.innerHeight) : undefined,
    });
    return () => engine?.destroy();
  }, [mode, enabled, reduceMotion, heroSelector]);
  return canvasRef;
}

/**
 * Accueil : rubans ASCII interactifs en fond fixe, sous l'en-tête, qui accompagnent tout le défilement.
 * Ils passent derrière les sections transparentes et sont masqués par les blocs opaques.
 */
export function AsciiRibbonBackdrop() {
  const [enabled] = useState(hasWebGL2);
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRibbonEngine("rich", enabled, ".home-hero");

  // Le fond démarre juste sous l'en-tête : le haut des rubans reste collé à la navigation.
  useEffect(() => {
    const host = hostRef.current;
    const header = document.querySelector<HTMLElement>(".site-header");
    if (!enabled || !host || !header) return;
    const sync = () => host.style.setProperty("--ascii-top", `${header.offsetHeight}px`);
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(header);
    return () => observer.disconnect();
  }, [enabled]);

  if (!enabled) return null;
  return (
    <div ref={hostRef} className="ascii-backdrop" aria-hidden="true">
      <canvas ref={canvasRef} />
    </div>
  );
}

/** Repli du hero quand WebGL2 est indisponible : l'ancien ruban SVG. */
export function HeroRibbonFallback() {
  const [enabled] = useState(hasWebGL2);
  return enabled ? null : <RibbonArtwork className="home-hero__ribbons" decorative fit="cover" />;
}

/** Autres pages : mêmes rubans ASCII, en version légère (sans curseur ni défilement, 30 images/s). */
export function AsciiRibbonArt({ className = "" }: { className?: string }) {
  const [enabled] = useState(hasWebGL2);
  const canvasRef = useRibbonEngine("simple", enabled);
  if (!enabled) return <RibbonArtwork className={className} decorative />;
  return (
    <div className={`${className} ascii-ribbons`} aria-hidden="true">
      <canvas ref={canvasRef} />
    </div>
  );
}
