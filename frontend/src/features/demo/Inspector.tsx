import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { FlowIcon } from "../../components/home/FlowDiagram";
import type { FlowIconName } from "../../components/home/FlowDiagram";
import { ACTORS, actorLabel } from "./simulation";
import type { ActorId, Channel, Exchange, LocalFacts } from "./simulation";

const actorIcons: Record<ActorId, FlowIconName> = { partner: "site", device: "device", gateway: "shield" };

const channelLabels: Record<Channel, string> = { local: "local", https: "HTTPS", redirect: "redirection" };

const localPlace: Record<ActorId, string> = { device: "sur votre appareil", gateway: "chez FaceIN", partner: "sur le site partenaire" };

export type InspectorStatus = "idle" | "live" | "paused";

const statusLabels: Record<InspectorStatus, string> = { idle: "en attente", live: "en direct", paused: "en pause" };

function formatBytes(bytes: number) {
  return bytes < 1000 ? `${bytes} o` : `${(bytes / 1000).toFixed(1).replace(".", ",")} ko`;
}

function formatTime(ms: number) {
  return `+${(ms / 1000).toFixed(1).replace(".", ",")} s`;
}

/* ---------- Schéma des acteurs, avec le message en transit ---------- */

function ActorLanes({ latest }: { latest?: Exchange }) {
  const reduce = useReducedMotion();
  const index = (id: ActorId) => ACTORS.findIndex((actor) => actor.id === id);
  const position = (i: number) => `${((i + 0.5) / ACTORS.length) * 100}%`;
  const travelling = latest && latest.channel !== "local";

  return (
    <div className="lanes" aria-hidden="true">
      <span className="lanes__track" />
      {ACTORS.map((actor) => {
        const involved = latest && (latest.from === actor.id || latest.to === actor.id);
        const local = involved && latest.channel === "local";
        return (
          <div key={actor.id} className={`lanes__actor${involved ? " is-involved" : ""}${local ? " is-local" : ""}`}>
            <span className="lanes__icon"><FlowIcon name={actorIcons[actor.id]} /></span>
            <b>{actor.label}</b>
            <small>{actor.detail}</small>
          </div>
        );
      })}
      {travelling && (
        <motion.span
          key={latest.id}
          className={`lanes__packet lanes__packet--${latest.tone ?? "neutral"}`}
          initial={reduce ? { left: position(index(latest.to)), opacity: 1 } : { left: position(index(latest.from)), opacity: 0 }}
          animate={{ left: position(index(latest.to)), opacity: 1 }}
          transition={{ duration: reduce ? 0 : 0.8, ease: "easeInOut" }}
        />
      )}
    </div>
  );
}

/* ---------- Rendu JSON lisible (chaînes longues abrégées) ---------- */

function shorten(value: string) {
  return value.length > 34 ? `${value.slice(0, 16)}…${value.slice(-8)}` : value;
}

function Json({ value, depth = 0 }: { value: unknown; depth?: number }): ReactNode {
  const pad = "  ".repeat(depth + 1);
  const end = "  ".repeat(depth);
  if (value === null) return <span className="j-null">null</span>;
  if (typeof value === "string") {
    const short = shorten(value);
    return <span className="j-str" title={short === value ? undefined : value}>"{short}"</span>;
  }
  if (typeof value === "number") return <span className="j-num">{value}</span>;
  if (typeof value === "boolean") return <span className="j-bool">{String(value)}</span>;
  if (Array.isArray(value)) {
    if (!value.length) return "[]";
    const inline = value.every((item) => typeof item !== "object" || item === null) && JSON.stringify(value).length < 48;
    if (inline) return <>[{value.map((item, i) => <Fragment key={i}>{i > 0 && ", "}<Json value={item} depth={depth + 1} /></Fragment>)}]</>;
    return (
      <>[{"\n"}{value.map((item, i) => (
        <Fragment key={i}>{pad}<Json value={item} depth={depth + 1} />{i < value.length - 1 ? "," : ""}{"\n"}</Fragment>
      ))}{end}]</>
    );
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (!entries.length) return "{}";
    return (
      <>{"{"}{"\n"}{entries.map(([key, item], i) => (
        <Fragment key={key}>{pad}<span className="j-key">"{key}"</span>: <Json value={item} depth={depth + 1} />{i < entries.length - 1 ? "," : ""}{"\n"}</Fragment>
      ))}{end}{"}"}</>
    );
  }
  return String(value);
}

function LocalFactsList({ facts }: { facts: LocalFacts }) {
  return (
    <dl className="inspector__facts">
      {Object.entries(facts).map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd className={typeof value === "boolean" ? (value ? "is-yes" : "is-no") : undefined}>
            {typeof value === "boolean" ? (value ? "oui" : "non") : value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/* ---------- Inspecteur ---------- */

export function Inspector({ exchanges, status }: { exchanges: Exchange[]; status: InspectorStatus }) {
  const reduce = useReducedMotion();
  const [pinnedId, setPinnedId] = useState<number | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const latest = exchanges.at(-1);
  const selected = exchanges.find((exchange) => exchange.id === pinnedId) ?? latest;

  useEffect(() => {
    if (!exchanges.length) setPinnedId(null);
  }, [exchanges.length]);

  // Défilement interne de la liste (jamais de la page) tant que l'on suit le direct.
  useEffect(() => {
    const list = listRef.current;
    if (!list || pinnedId !== null) return;
    list.scrollTo({ top: list.scrollHeight, behavior: reduce ? "auto" : "smooth" });
  }, [exchanges.length, pinnedId, reduce]);

  const stats = useMemo(() => {
    const network = exchanges.filter((exchange) => exchange.channel !== "local");
    const sent = network.filter((exchange) => exchange.from === "device").reduce((sum, exchange) => sum + exchange.bytes, 0);
    return { messages: network.length, sent };
  }, [exchanges]);

  return (
    <section className="inspector" aria-labelledby="inspector-title">
      <header className="inspector__head">
        <h3 id="inspector-title">Inspecteur des échanges</h3>
        <span className={`inspector__live is-${status}`}>{statusLabels[status]}</span>
      </header>

      <ActorLanes latest={latest} />

      <dl className="inspector__stats">
        <div><dt>Messages réseau</dt><dd>{stats.messages}</dd></div>
        <div><dt>Envoyé par l’appareil</dt><dd>{formatBytes(stats.sent)}</dd></div>
        <div className="is-zero"><dt>Image du visage envoyée</dt><dd>0 o</dd></div>
        <div className="is-zero"><dt>Descripteur envoyé</dt><dd>0 o</dd></div>
      </dl>

      {exchanges.length === 0 ? (
        <p className="inspector__empty">Chaque calcul et chaque message échangé s’affichera ici, au moment où il se produit.</p>
      ) : (
        <ol className="inspector__log" ref={listRef} aria-label="Messages échangés, du plus ancien au plus récent">
          {exchanges.map((exchange, index) => (
            <Fragment key={exchange.id}>
              {exchange.phase !== exchanges[index - 1]?.phase && <li className="inspector__phase" aria-hidden="true">{exchange.phase}</li>}
              <li>
                <button
                  type="button"
                  className={`log-row log-row--${exchange.tone ?? "neutral"}${selected?.id === exchange.id ? " is-selected" : ""}`}
                  aria-pressed={selected?.id === exchange.id}
                  onClick={() => setPinnedId(exchange.id === latest?.id ? null : exchange.id)}
                >
                  <span className="log-row__time">{formatTime(exchange.at)}</span>
                  <span className={`log-row__channel log-row__channel--${exchange.channel}`}>{channelLabels[exchange.channel]}</span>
                  <span className="log-row__body">
                    <b>{exchange.title}</b>
                    <small className="meta-row">
                      <span>{exchange.channel === "local" ? localPlace[exchange.from] : `${actorLabel(exchange.from)} → ${actorLabel(exchange.to)}`}</span>
                      {exchange.request && <code>{exchange.request}</code>}
                      {exchange.status && <code>{exchange.status}</code>}
                    </small>
                  </span>
                  {exchange.planned && <em className="log-row__planned" title="Échange de la conception visée, pas encore codé">prévu</em>}
                </button>
              </li>
            </Fragment>
          ))}
        </ol>
      )}

      {selected && (
        <div className="inspector__detail">
          <div className="inspector__detail-head">
            <h4>{selected.channel === "local" ? "Ce qui se passe sur place" : "Contenu du message"}</h4>
            {pinnedId !== null && <button type="button" className="inspector__follow" onClick={() => setPinnedId(null)}>Revenir au direct</button>}
          </div>
          <p className="inspector__meta meta-row">
            {selected.channel === "local"
              ? <span>Calcul {localPlace[selected.from]} : <b>rien ne circule</b>.</span>
              : <>
                  <span>{actorLabel(selected.from)} → {actorLabel(selected.to)}</span>
                  <span>{channelLabels[selected.channel]}</span>
                  <span>{formatBytes(selected.bytes)}</span>
                </>}
            {selected.planned && <em>conception visée, pas encore codée</em>}
          </p>
          {selected.channel === "local"
            ? <LocalFactsList facts={(selected.payload ?? {}) as LocalFacts} />
            : <pre className="inspector__json"><code><Json value={selected.payload ?? {}} /></code></pre>}
        </div>
      )}

      <p className="sr-only" aria-live="polite">
        {latest ? `${latest.channel === "local" ? localPlace[latest.from] : `${actorLabel(latest.from)} vers ${actorLabel(latest.to)}`} : ${latest.title}.` : ""}
      </p>
    </section>
  );
}
