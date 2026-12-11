import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { AsciiFaceDebugMode, AsciiFaceEngine } from "./engine";

const AsciiFaceFallback = lazy(() => import("./AsciiFaceFallback").then((module) => ({ default: module.AsciiFaceFallback })));

type AsciiFaceProps = {
  className?: string;
};

// Moteur (Three.js + GSAP) demandé dès le premier rendu du composant, et une seule fois par page.
let enginePromise: Promise<typeof import("./engine")> | null = null;
function loadEngine() {
  enginePromise ??= import("./engine");
  return enginePromise;
}

function readDebugParam() {
  return import.meta.env.DEV ? new URLSearchParams(window.location.search).get("face") : null;
}

function readDebugMode(): AsciiFaceDebugMode {
  const mode = readDebugParam();
  return mode === "sculpt" || mode === "static" ? mode : null;
}

/**
 * Visage humain sculpté en caractères ASCII (WebGL2, Three.js, GSAP).
 *
 * Purement décoratif : masqué aux technologies d'assistance, sans interception du pointeur.
 * Le moteur (Three.js + GSAP) est chargé à la demande, hors du chemin critique de la page.
 * Sans WebGL2, ou si le contexte est perdu, un portrait ASCII statique prend le relais.
 * Cadrage réglable en CSS : --ascii-face-size, --ascii-face-y, --ascii-face-right, --ascii-face-cell
 * (et --ascii-face-fallback-size pour le repli).
 */
export function AsciiFace({ className = "" }: AsciiFaceProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  if (typeof window !== "undefined") void loadEngine().catch(() => undefined);
  // Développement : ?face=fallback affiche directement le repli sans WebGL.
  const [failed, setFailed] = useState(() => readDebugParam() === "fallback");

  useEffect(() => {
    const host = hostRef.current;
    if (!host || failed) return;
    let disposed = false;
    let engine: AsciiFaceEngine | undefined;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    loadEngine()
      .then(({ createAsciiFaceEngine }) => {
        if (disposed) return;
        engine = createAsciiFaceEngine({
          host,
          reducedMotion,
          debug: readDebugMode(),
          onFailure: () => {
            if (!disposed) setFailed(true);
          },
        });
      })
      .catch(() => {
        if (!disposed) setFailed(true);
      });

    return () => {
      disposed = true;
      engine?.dispose();
    };
  }, [failed]);

  return (
    <div ref={hostRef} className={`ascii-face ${className}`.trim()} aria-hidden="true">
      {failed ? (
        <Suspense fallback={null}>
          <AsciiFaceFallback />
        </Suspense>
      ) : null}
    </div>
  );
}
