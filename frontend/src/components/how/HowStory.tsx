import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion, useScroll, useSpring } from "motion/react";
import { flowIconPath } from "../home/FlowDiagram";
import type { FlowIconName } from "../home/FlowDiagram";

/*
 * Récit au défilement de la page Fonctionnement : les étapes défilent à gauche,
 * la scène reste à l'écran à droite et montre qui échange quoi à l'étape lue.
 * La scène est décorative (aria-hidden) : le texte des étapes porte tout le contenu.
 */

export type HowStep = { title: string; description: string; status: string };

const POS = {
  service: { x: 260, y: 60 },
  device: { x: 96, y: 200 },
  device2: { x: 96, y: 318 },
  gateway: { x: 260, y: 200 },
  a: { x: 432, y: 110 },
  b: { x: 432, y: 200 },
  c: { x: 432, y: 290 },
};

/** Petits écrans : la scène est réduite, ses textes sont donc agrandis d'autant. */
function useCompact() {
  const query = "(max-width: 900px)";
  const [compact, setCompact] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const onChange = () => setCompact(list.matches);
    list.addEventListener("change", onChange);
    return () => list.removeEventListener("change", onChange);
  }, []);
  return compact;
}
type ActorId = keyof typeof POS;

const ACTORS: { id: ActorId; label: string; icon: FlowIconName; round?: boolean; labelAbove?: boolean; noteAbove?: boolean }[] = [
  { id: "service", label: "Service demandé", icon: "site", labelAbove: true },
  { id: "device", label: "Votre appareil", icon: "device" },
  { id: "device2", label: "Autre appareil", icon: "device" },
  { id: "gateway", label: "Nœud initiateur", icon: "data", noteAbove: true },
  { id: "a", label: "Pair A", icon: "node", round: true },
  { id: "b", label: "Pair B", icon: "node", round: true },
  { id: "c", label: "Pair C", icon: "node", round: true },
];
const EDGES: [ActorId, ActorId][] = [["service", "gateway"], ["device", "gateway"], ["device2", "gateway"], ["gateway", "a"], ["gateway", "b"], ["gateway", "c"]];

/** `at` : créneau de départ. Les échanges d'un même créneau partent ensemble, les créneaux s'enchaînent. */
type Flow = { from: ActorId; to: ActorId; at: number; label?: string; tone?: "ok" };
type Scene = { active: ActorId[]; done?: ActorId[]; show?: ActorId[]; flows: Flow[]; notes: Partial<Record<ActorId, string>> };

const SCENES: Scene[] = [
  {
    active: ["device"],
    flows: [{ from: "device", to: "gateway", at: 0, label: "engagement" }],
    notes: { device: "capture locale", gateway: "engagement gardé" },
  },
  {
    active: ["device2"],
    done: ["device"],
    show: ["device2"],
    flows: [{ from: "gateway", to: "device2", at: 0, label: "infos auxiliaires" }],
    notes: { device2: "valeur recalculée", gateway: "faisabilité à valider" },
  },
  {
    active: ["service", "device"],
    flows: [
      { from: "service", to: "gateway", at: 0, label: "demande" },
      { from: "gateway", to: "device", at: 1, label: "nonce" },
      { from: "device", to: "gateway", at: 2, label: "preuve" },
    ],
    notes: { device: "preuve produite" },
  },
  {
    active: ["gateway", "a", "b", "c"],
    flows: [
      { from: "gateway", to: "a", at: 0 },
      { from: "gateway", to: "b", at: 0, label: "preuve" },
      { from: "gateway", to: "c", at: 0 },
      { from: "a", to: "gateway", at: 1, tone: "ok" },
      { from: "b", to: "gateway", at: 1, label: "vote", tone: "ok" },
      { from: "c", to: "gateway", at: 1, tone: "ok" },
    ],
    notes: { gateway: "seuil à définir" },
  },
  {
    active: ["service"],
    done: ["device", "gateway", "a", "b", "c"],
    flows: [{ from: "gateway", to: "service", at: 0, label: "résultat" }],
    notes: { service: "jeton à définir" },
  },
];

const SLOT = 1.25;

function Packet({ flow, cycle, reduce, k }: { flow: Flow; cycle: number; reduce: boolean | null; k: number }) {
  const from = POS[flow.from];
  const to = POS[flow.to];
  const label = flow.label && (
    <g className="how-packet__label" transform={`translate(0 ${-18 * k})`}>
      <rect x={-(flow.label.length * 3.3 + 9) * k} y={-10 * k} width={(flow.label.length * 6.6 + 18) * k} height={20 * k} rx={10 * k} />
      <text textAnchor="middle" y={4 * k} fontSize={11 * k}>{flow.label}</text>
    </g>
  );
  if (reduce) {
    return (
      <g className={`how-packet${flow.tone ? ` is-${flow.tone}` : ""}`} transform={`translate(${(from.x + to.x) / 2} ${(from.y + to.y) / 2})`}>
        <circle r="5" />{label}
      </g>
    );
  }
  const duration = SLOT * 0.9;
  return (
    <motion.g
      className={`how-packet${flow.tone ? ` is-${flow.tone}` : ""}`}
      initial={{ x: from.x, y: from.y, opacity: 0 }}
      animate={{ x: [from.x, to.x], y: [from.y, to.y], opacity: [0, 1, 1, 0] }}
      transition={{
        x: { duration, delay: flow.at * SLOT, repeat: Infinity, repeatDelay: cycle - duration, ease: [0.45, 0, 0.25, 1] },
        y: { duration, delay: flow.at * SLOT, repeat: Infinity, repeatDelay: cycle - duration, ease: [0.45, 0, 0.25, 1] },
        opacity: { duration, delay: flow.at * SLOT, repeat: Infinity, repeatDelay: cycle - duration, times: [0, 0.15, 0.85, 1] },
      }}
    >
      <circle r="5" />{label}
    </motion.g>
  );
}

function HowScene({ step }: { step: number }) {
  const reduce = useReducedMotion();
  const k = useCompact() ? 1.45 : 1;
  const scene = SCENES[step] ?? SCENES[0];
  const visible = (id: ActorId) => id !== "device2" || (scene.show ?? []).includes(id);
  const cycle = (Math.max(...scene.flows.map((flow) => flow.at)) + 1) * SLOT + 0.9;
  const stateOf = (id: ActorId) => (scene.active.includes(id) ? " is-active" : scene.done?.includes(id) ? " is-done" : "");

  return (
    <svg className="how-scene" viewBox="0 0 520 400" aria-hidden="true" focusable="false">
      {EDGES.map(([a, b]) => {
        const lit = scene.flows.some((flow) => (flow.from === a && flow.to === b) || (flow.from === b && flow.to === a));
        return (
          <line
            key={`${a}-${b}`}
            className={`how-edge${lit ? " is-lit" : ""}${visible(a) && visible(b) ? "" : " is-hidden"}`}
            x1={POS[a].x} y1={POS[a].y} x2={POS[b].x} y2={POS[b].y}
          />
        );
      })}
      {ACTORS.map((actor) => {
        const { x, y } = POS[actor.id];
        const note = scene.notes[actor.id];
        return (
          <g key={actor.id} className={`how-actor${stateOf(actor.id)}${visible(actor.id) ? "" : " is-hidden"}`} transform={`translate(${x} ${y})`}>
            {actor.round ? <circle className="how-actor__shape" r="24" /> : <rect className="how-actor__shape" x="-30" y="-24" width="60" height="48" rx="14" />}
            <svg className="how-actor__icon" x="-11" y="-11" width="22" height="22" viewBox="0 0 24 24"><path d={flowIconPath(actor.icon)} /></svg>
            <text className="how-actor__label" y={actor.labelAbove ? -34 : 40 + 4 * k} fontSize={12 * k} textAnchor="middle">{actor.label}</text>
            {note && (
              <g className="how-actor__note" transform={`translate(0 ${actor.noteAbove ? -(48 + 10 * k) : actor.labelAbove ? 50 : 50 + 12 * k})`}>
                <rect x={-(note.length * 3.2 + 10) * k} y={-11 * k} width={(note.length * 6.4 + 20) * k} height={22 * k} rx={11 * k} />
                <text textAnchor="middle" y={4 * k} fontSize={11 * k}>{note}</text>
              </g>
            )}
          </g>
        );
      })}
      <g key={step}>
        {scene.flows.map((flow, index) => <Packet key={index} flow={flow} cycle={cycle} reduce={reduce} k={k} />)}
      </g>
    </svg>
  );
}

export function HowStory({ steps }: { steps: HowStep[] }) {
  const [active, setActive] = useState(0);
  const compact = useCompact();
  const listRef = useRef<HTMLOListElement>(null);
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: listRef, offset: ["start 55%", "end 55%"] });
  const smooth = useSpring(scrollYProgress, { stiffness: 160, damping: 32, restDelta: 0.001 });

  useEffect(() => {
    const items = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-step]") ?? []);
    // Une ligne horizontale : l'étape qui la croise est l'étape lue. Sur mobile, elle est aux trois quarts de l'écran,
    // sous la scène collante, pour que le texte de l'étape lue reste visible sous le schéma.
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) setActive(Number((entry.target as HTMLElement).dataset.step));
      });
    }, { rootMargin: compact ? "-75% 0px -25% 0px" : "-62% 0px -38% 0px" });
    items.forEach((item) => observer.observe(item));
    return () => observer.disconnect();
  }, [compact]);

  return (
    <div className="how-story">
      <ol className="how-steps" ref={listRef}>
        <motion.span className="how-steps__rail" style={{ scaleY: reduce ? scrollYProgress : smooth }} aria-hidden="true" />
        {steps.map((step, index) => (
          <li key={step.title} data-step={index} className={`how-step${index === active ? " is-active" : index < active ? " is-past" : ""}`}>
            <span className="how-step__number" aria-hidden="true">{index + 1}</span>
            <div>
              <h3>{step.title}</h3>
              <p>{step.description}</p>
              <span className="tag tag--warn">{step.status}</span>
            </div>
          </li>
        ))}
      </ol>
      <div className="how-stage">
        <p className="how-stage__caption" aria-hidden="true"><b>Étape {active + 1} sur {steps.length}</b><span>{steps[active].title}</span></p>
        <HowScene step={active} />
      </div>
    </div>
  );
}
