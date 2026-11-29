import { useEffect, useId, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { motion, useInView, useReducedMotion } from "motion/react";

/* ------------------------------------------------------------------ */
/* Icônes de schéma (traits simples, currentColor)                     */
/* ------------------------------------------------------------------ */

const iconPaths = {
  site: "M3 5h18v14H3zM3 9h18M7 7h.01M10 7h.01",
  face: "M8 4H5a1 1 0 0 0-1 1v3M16 4h3a1 1 0 0 1 1 1v3M8 20H5a1 1 0 0 1-1-1v-3M16 20h3a1 1 0 0 0 1-1v-3M9 10h.01M15 10h.01M9.5 15a3.5 3.5 0 0 0 5 0",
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

export function FlowIcon({ name }: { name: FlowIconName }) {
  return (
    <svg className="flow-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={iconPaths[name]} />
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Schéma de flux : colonnes de nœuds reliées, paquet animé            */
/* ------------------------------------------------------------------ */

export type FlowNode = { id: string; label: string; icon: FlowIconName };
/** Une colonne contient un nœud, ou plusieurs nœuds traités en parallèle (ex. nœuds A, B, C). */
export type FlowColumn = FlowNode | FlowNode[];

export type FlowState = {
  /** Nœuds en cours de traitement. */
  active?: string[];
  /** Nœuds terminés. */
  done?: string[];
  /** Nœuds en échec ou en attente (ex. délai dépassé). */
  warn?: string[];
  /** Index de la liaison parcourue par le paquet (entre la colonne n et n+1). */
  edge?: number;
  /** Libellé porté par le paquet (ex. « engagement », jamais « image »). */
  packet?: string;
  /** Petites étiquettes affichées sous un nœud : { idDuNœud: "simulé" }. */
  notes?: Record<string, string>;
};

export function FlowDiagram({ columns, state, tone = "light" }: { columns: FlowColumn[]; state: FlowState; tone?: "light" | "dark" }) {
  const reduce = useReducedMotion();
  const nodeState = (id: string) =>
    state.warn?.includes(id) ? "is-warn" : state.active?.includes(id) ? "is-active" : state.done?.includes(id) ? "is-done" : "";

  return (
    <div className={`flow-diagram flow-diagram--${tone}`} style={{ "--cols": columns.length } as CSSProperties}>
      {columns.map((column, index) => {
        const nodes = Array.isArray(column) ? column : [column];
        const edgeActive = state.edge === index;
        return (
          <div className="flow-diagram__col" key={nodes.map((n) => n.id).join("-")}>
            <div className={`flow-diagram__stack${nodes.length > 1 ? " is-group" : ""}`}>
              {nodes.map((node) => (
                <div className={`flow-node ${nodeState(node.id)}`} key={node.id}>
                  <span className="flow-node__icon"><FlowIcon name={node.icon} /></span>
                  <span className="flow-node__label">{node.label}</span>
                  {state.notes?.[node.id] && <em className="flow-node__note">{state.notes[node.id]}</em>}
                </div>
              ))}
            </div>
            {index < columns.length - 1 && (
              <span className={`flow-edge${edgeActive ? " is-active" : ""}`} aria-hidden="true">
                {edgeActive && (
                  <motion.span
                    className="flow-edge__packet"
                    initial={reduce ? false : { left: "0%", opacity: 0 }}
                    animate={reduce ? { left: "50%", opacity: 1 } : { left: ["0%", "100%"], opacity: [0, 1, 1, 0] }}
                    transition={reduce ? undefined : { duration: 1.5, ease: "easeInOut", repeat: Infinity, repeatDelay: 0.25 }}
                  >
                    {state.packet && <b>{state.packet}</b>}
                  </motion.span>
                )}
              </span>
            )}
          </div>
        );
      })}
    </div>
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
 */
export function StepPlayer({ steps, children, interval = 2800, label, initialStep = 0, onStepChange, startPaused = false }: StepPlayerProps) {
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
              <span className="step-player__title">{item.title}</span>
            </button>
          </li>
        ))}
      </ol>
      <p className="step-player__detail" aria-live="polite">
        <span className="sr-only">Étape {step + 1} sur {steps.length} : {steps[step].title}. </span>
        {steps[step].detail}
      </p>
      <div className="step-player__controls">
        <button type="button" className="step-player__btn" onClick={() => go(step - 1)} aria-label="Étape précédente">‹</button>
        <button type="button" className="step-player__btn step-player__btn--play" aria-controls={listId} aria-pressed={playing} onClick={() => setPlaying((value) => !value)}>
          {playing ? "Pause" : "Lecture"}
        </button>
        <button type="button" className="step-player__btn" onClick={() => go(step + 1)} aria-label="Étape suivante">›</button>
        <span className="step-player__count" aria-hidden="true">{step + 1} / {steps.length}</span>
      </div>
    </div>
  );
}
