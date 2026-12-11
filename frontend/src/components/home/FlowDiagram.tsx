import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useInView, useReducedMotion } from "motion/react";
import { FACE_GLYPH_24 } from "../ui/FaceGlyph";

/* ------------------------------------------------------------------ */
/* Icônes de schéma (traits simples, currentColor)                     */
/* ------------------------------------------------------------------ */

const iconPaths = {
  site: "M3 5h18v14H3zM3 9h18M7 7h.01M10 7h.01",
  // Visage unique du site (dessin du client FaceIN), voir FaceGlyph.
  face: FACE_GLYPH_24,
  device: "M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2",
  lock: "M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3",
  proof: "M12 2 21 7v10l-9 5-9-5V7zM8.5 12l2.5 2.5 4.5-5",
  node: "M12 3a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM5 15a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM19 15a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM10.5 8.5 6.5 15.5M13.5 8.5l4 7M8 18h8",
  decision: "M12 3v18M5 7h14M5 7l-3 7a3 3 0 0 0 6 0zM19 7l-3 7a3 3 0 0 0 6 0zM8 21h8",
  key: "M15 7a4 4 0 1 1-3.9 4.9L4 19v2h3v-2h2v-2h2l1.1-1.1A4 4 0 0 1 15 7zM16 10h.01",
  chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  list: "M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01",
  revoke: "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM5.6 5.6l12.8 12.8",
  shield: "M12 3 4 6v6c0 5 3.4 8.4 8 9 4.6-.6 8-4 8-9V6zM9 12l2 2 4-4",
  data: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  plus: "M12 5v14M5 12h14",
} as const;

export type FlowIconName = keyof typeof iconPaths;

/** Tracé d'une icône, pour la dessiner dans un SVG existant. */
export const flowIconPath = (name: FlowIconName) => iconPaths[name];

export function FlowIcon({ name }: { name: FlowIconName }) {
  return (
    <svg className="flow-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={iconPaths[name]} />
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Lecteur d'étapes : lecture auto, pause, précédent / suivant          */
/* ------------------------------------------------------------------ */

export type PlayerStep = { title: string; detail: string };

type StepPlayerProps = {
  steps: PlayerStep[];
  /** Rendu de la scène pour l'étape courante. */
  children: (step: number) => ReactNode;
  interval?: number;
  label: string;
  /** Étape de départ (ex. reprise d'un parcours sauvegardé). */
  initialStep?: number;
  /** Appelé à chaque changement d'étape (ex. pour mémoriser la progression). */
  onStepChange?: (step: number) => void;
  /** Démarre en pause (l'utilisateur lance la lecture). */
  startPaused?: boolean;
};

/**
 * Déroulé pas à pas accessible. Lecture automatique tant que le lecteur est visible,
 * désactivée par défaut avec prefers-reduced-motion. Chaque changement d'étape est annoncé (aria-live).
 * Sur grand écran : la scène à gauche, l'explication de l'étape à droite (titre et texte), puis la navigation.
 */
export function StepPlayer({ steps, children, interval = 6000, label, initialStep = 0, onStepChange, startPaused = false }: StepPlayerProps) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { amount: 0.3 });
  const [step, setStep] = useState(() => Math.min(Math.max(initialStep, 0), steps.length - 1));
  const [playing, setPlaying] = useState(!reduce && !startPaused);

  useEffect(() => { onStepChange?.(step); }, [step, onStepChange]);
  const listId = useId();

  useEffect(() => {
    if (!playing || !inView) return;
    const timer = window.setTimeout(() => setStep((value) => (value + 1) % steps.length), step === steps.length - 1 ? interval * 1.6 : interval);
    return () => window.clearTimeout(timer);
  }, [playing, inView, step, steps.length, interval]);

  const go = (next: number) => {
    setPlaying(false);
    setStep((next + steps.length) % steps.length);
  };

  return (
    <div className="step-player" ref={ref}>
      <div className="step-player__stage">{children(step)}</div>
      <ol className="step-player__steps" id={listId} aria-label={label}>
        {steps.map((item, index) => (
          <li key={item.title} className={index < step ? "is-done" : index === step ? "is-current" : ""}>
            <button type="button" aria-current={index === step ? "step" : undefined} onClick={() => go(index)}>
              <span className="step-player__num">{index + 1}</span>
              <span className="sr-only">{item.title}</span>
            </button>
          </li>
        ))}
      </ol>
      {/*
        Tous les textes sont empilés dans la même case, seul celui de l'étape courante est visible :
        la case garde la hauteur du plus long, le texte et les boutons ne bougent pas d'une étape à l'autre.
      */}
      <div className="step-player__text">
        {steps.map((item, index) => (
          <div key={item.title} className={`step-player__slide${index === step ? " is-current" : ""}`} aria-hidden={index !== step}>
            <h3 className="step-player__heading">{item.title}</h3>
            <p className="step-player__detail">{item.detail}</p>
          </div>
        ))}
      </div>
      <p className="sr-only" aria-live="polite">Étape {step + 1} sur {steps.length} : {steps[step].title}. {steps[step].detail}</p>
      <div className="step-player__controls">
        <button type="button" className="step-player__btn" onClick={() => go(step - 1)} aria-label="Étape précédente"><svg className="step-player__chevron" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M10 3 5 8l5 5" /></svg></button>
        <button type="button" className="step-player__btn step-player__btn--play" aria-controls={listId} aria-pressed={playing} onClick={() => setPlaying((value) => !value)}>
          {playing ? "Pause" : "Lecture"}
        </button>
        <span className="step-player__count" aria-hidden="true">Étape {step + 1} sur {steps.length}</span>
        <button type="button" className="step-player__btn" onClick={() => go(step + 1)} aria-label="Étape suivante"><svg className="step-player__chevron" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="m6 3 5 5-5 5" /></svg></button>
      </div>
    </div>
  );
}
