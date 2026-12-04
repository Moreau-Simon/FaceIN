import { useLayoutEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { FlowIcon } from "../../components/home/FlowDiagram";
import type { FlowIconName } from "../../components/home/FlowDiagram";
import { useActivity } from "./activity";
import { SERVICE_ID } from "./simulation";
import { CopyButton, Segmented, useTabs } from "./ui";

type Section = "overview" | "journal" | "keys" | "settings";

const SECTIONS: readonly { id: Section; label: string; icon: FlowIconName }[] = [
  { id: "overview", label: "Vue d’ensemble", icon: "chart" },
  { id: "journal", label: "Journal", icon: "list" },
  { id: "keys", label: "Clés et domaines", icon: "key" },
  { id: "settings", label: "Paramètres", icon: "shield" },
];
const SECTION_IDS = SECTIONS.map((section) => section.id);

/* ---------- Vue d'ensemble ---------- */

const DAILY = [
  { day: "Lun", full: "lundi", value: 142 },
  { day: "Mar", full: "mardi", value: 168 },
  { day: "Mer", full: "mercredi", value: 155 },
  { day: "Jeu", full: "jeudi", value: 201 },
  { day: "Ven", full: "vendredi", value: 236 },
  { day: "Sam", full: "samedi", value: 189 },
  { day: "Dim", full: "dimanche", value: 193 },
];

/** Barre à extrémité arrondie (4 px) posée sur la ligne de base. */
function barPath(x: number, y: number, width: number, height: number) {
  const r = Math.min(4, height, width / 2);
  return `M${x},${y + height}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + height}Z`;
}

/** Largeur réelle du conteneur : le SVG est dessiné à l'échelle 1, le texte garde sa taille. */
function useWidth<T extends HTMLElement>(fallback: number) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

function DailyChart() {
  const [hovered, setHovered] = useState<number | null>(null);
  const [plotRef, width] = useWidth<HTMLDivElement>(420);
  const height = 180;
  const top = 22;
  const bottom = 24;
  const left = 30;
  const max = 250;
  const plot = height - top - bottom;
  const slot = (width - left) / DAILY.length;
  const barWidth = Math.max(8, Math.min(36, slot * 0.5));
  const y = (value: number) => top + plot - (value / max) * plot;
  const peak = DAILY.reduce((best, item, index) => (item.value > DAILY[best].value ? index : best), 0);

  return (
    <figure className="daily-chart">
      <figcaption>Connexions par jour, 7 derniers jours</figcaption>
      <div className="daily-chart__plot" ref={plotRef}>
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Histogramme des connexions par jour, de 142 le lundi à 236 le vendredi. Détail dans le tableau ci-dessous.">
          {[0, 100, 200].map((tick) => (
            <g key={tick} className="daily-chart__grid">
              <line x1={left} x2={width} y1={y(tick)} y2={y(tick)} />
              <text x={left - 8} y={y(tick)} dy="0.32em" textAnchor="end">{tick}</text>
            </g>
          ))}
          {DAILY.map((item, index) => {
            const x = left + index * slot + (slot - barWidth) / 2;
            return (
              <g key={item.day} onMouseEnter={() => setHovered(index)} onMouseLeave={() => setHovered(null)}>
                <rect className="daily-chart__hit" x={left + index * slot} y={top} width={slot} height={plot + bottom} />
                <path className={`daily-chart__bar${hovered === index ? " is-hovered" : ""}`} d={barPath(x, y(item.value), barWidth, top + plot - y(item.value))} />
                {index === peak && <text className="daily-chart__label" x={x + barWidth / 2} y={y(item.value) - 7} textAnchor="middle">{item.value}</text>}
                <text className="daily-chart__axis" x={x + barWidth / 2} y={height - 6} textAnchor="middle">{item.day}</text>
              </g>
            );
          })}
        </svg>
        {hovered !== null && (
          <div className="daily-chart__tooltip" style={{ left: `${((left + hovered * slot + slot / 2) / width) * 100}%`, top: `${(y(DAILY[hovered].value) / height) * 100}%` }} aria-hidden="true">
            <b>{DAILY[hovered].value} connexions</b><small>{DAILY[hovered].full}</small>
          </div>
        )}
      </div>
      <details className="daily-chart__table">
        <summary>Voir les données en tableau</summary>
        <table>
          <thead><tr><th scope="col">Jour</th><th scope="col">Connexions</th></tr></thead>
          <tbody>{DAILY.map((item) => <tr key={item.day}><th scope="row">{item.full}</th><td>{item.value}</td></tr>)}</tbody>
        </table>
      </details>
    </figure>
  );
}

function Overview({ demoAccepted }: { demoAccepted: number }) {
  const total = DAILY.reduce((sum, item) => sum + item.value, 0) + demoAccepted;
  return (
    <>
      <dl className="console-kpis">
        <div><dt>Connexions (7 j)</dt><dd>{total.toLocaleString("fr-FR")}</dd>{demoAccepted > 0 && <small>dont {demoAccepted} de votre démo</small>}</div>
        <div><dt>Taux de réussite</dt><dd>97,6 %</dd></div>
        <div><dt>Vérification médiane</dt><dd>2,4 s</dd></div>
        <div><dt>Données biométriques reçues</dt><dd className="is-ok">0 o</dd></div>
      </dl>
      <DailyChart />
      <div className="console-privacy">
        <div><b>Ce que vous voyez</b><p>Un pseudonyme, le résultat et la durée de chaque connexion.</p></div>
        <div className="is-never"><b>Ce que vous ne verrez jamais</b><p>Une image, un descripteur biométrique ou une preuve.</p></div>
      </div>
    </>
  );
}

/* ---------- Journal ---------- */

type Row = { key: string; time: string; user: string; accepted: boolean; reason: string; duration: string; demo?: boolean };

const clock = (date: Date) => date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

/** Exemples datés avant le chargement de la page : les connexions de la démo restent les plus récentes. */
const loadedAt = Date.now();
const minutesAgo = (minutes: number) => clock(new Date(loadedAt - minutes * 60_000));

const SAMPLE_ROWS: Row[] = [
  { key: "s1", time: minutesAgo(3), user: "lea_m", accepted: true, reason: "—", duration: "2,1 s" },
  { key: "s2", time: minutesAgo(6), user: "tom-92", accepted: true, reason: "—", duration: "2,6 s" },
  { key: "s3", time: minutesAgo(14), user: "nora", accepted: false, reason: "Nonce expiré", duration: "0,4 s" },
  { key: "s4", time: minutesAgo(17), user: "sacha77", accepted: true, reason: "—", duration: "3,4 s" },
  { key: "s5", time: minutesAgo(30), user: "k_ben", accepted: false, reason: "Preuve invalide", duration: "2,9 s" },
  { key: "s6", time: minutesAgo(37), user: "jules", accepted: true, reason: "—", duration: "1,9 s" },
];

function Journal() {
  const activity = useActivity();
  const [filter, setFilter] = useState<"all" | "ok" | "ko">("all");
  const demoRows: Row[] = activity.map((entry) => ({
    key: `d${entry.id}`,
    time: clock(entry.at),
    user: entry.user,
    accepted: entry.accepted,
    reason: entry.reason,
    duration: `${(entry.durationMs / 1000).toFixed(1).replace(".", ",")} s`,
    demo: true,
  }));
  const rows = [...demoRows, ...SAMPLE_ROWS].filter((row) => filter === "all" || (filter === "ok") === row.accepted);

  return (
    <>
      <Segmented legend="Filtrer" name="journal-filter" value={filter} onChange={setFilter}
        options={[{ value: "all", label: "Toutes" }, { value: "ok", label: "Acceptées" }, { value: "ko", label: "Refusées" }]} />
      <div className="console-table-wrap" tabIndex={0} role="region" aria-label="Journal des connexions">
        <table className="console-table">
          <thead><tr><th scope="col">Heure</th><th scope="col">Pseudonyme</th><th scope="col">Résultat</th><th scope="col">Motif</th><th scope="col">Durée</th></tr></thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={5} className="console-table__empty">Aucune connexion pour ce filtre.</td></tr>
            ) : rows.map((row) => (
              <tr key={row.key} className={row.demo ? "is-demo" : undefined}>
                <td>{row.time}</td>
                <td>{row.user}{row.demo && <em className="tag tag--violet">votre démo</em>}</td>
                <td><span className={`tag ${row.accepted ? "tag--ok" : "tag--error"}`}>{row.accepted ? "✓ acceptée" : "✕ refusée"}</span></td>
                <td>{row.reason}</td>
                <td>{row.duration}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="note">Les échecs survenus sur l’appareil, comme un visage non reconnu, ne sont jamais transmis : ils n’apparaissent donc pas ici.</p>
    </>
  );
}

/* ---------- Clés et domaines ---------- */

function randomKey() {
  return `sk_test_${Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function validateRedirect(value: string, existing: string[]) {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return "Saisissez une adresse complète, par exemple https://monsite.fr/auth/facein.";
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return "L’adresse doit commencer par https:// (http:// est accepté pour localhost).";
  if (existing.includes(url.href)) return "Cette adresse est déjà autorisée.";
  return undefined;
}

function Keys() {
  const [secret, setSecret] = useState(randomKey);
  const [revealed, setRevealed] = useState(false);
  const [notice, setNotice] = useState("");
  const [redirects, setRedirects] = useState(["https://atelier-lune.fr/auth/facein", "http://localhost:5173/auth/facein"]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string>();

  function regenerate() {
    setSecret(randomKey());
    setRevealed(false);
    setNotice("Nouvelle clé générée. L’ancienne est révoquée immédiatement (simulation).");
  }

  function addRedirect(event: FormEvent) {
    event.preventDefault();
    const problem = validateRedirect(draft, redirects);
    setError(problem);
    if (problem) return;
    setRedirects((list) => [...list, new URL(draft.trim()).href]);
    setDraft("");
  }

  return (
    <>
      <dl className="console-keys">
        <div>
          <dt>Environnement</dt>
          <dd><span className="tag tag--violet">Test</span> <span className="tag tag--warn">Production : à venir</span></dd>
        </div>
        <div>
          <dt>Identifiant de service <small>public, à placer dans vos pages</small></dt>
          <dd><code>{SERVICE_ID}</code><CopyButton value={SERVICE_ID} label="l’identifiant de service" /></dd>
        </div>
        <div>
          <dt>Clé secrète <small>à garder sur votre serveur</small></dt>
          <dd>
            <code>{revealed ? secret : `sk_test_${"•".repeat(16)}${secret.slice(-4)}`}</code>
            <button type="button" className="console-copy" aria-pressed={revealed} onClick={() => setRevealed((value) => !value)}>{revealed ? "Masquer" : "Afficher"}</button>
            <button type="button" className="console-copy" onClick={regenerate}>Régénérer</button>
          </dd>
        </div>
      </dl>
      <p className="console-notice" role="status">{notice}</p>
      <p className="callout callout--warn"><strong>La clé secrète ne doit jamais apparaître dans le code de vos pages.</strong> Seul votre serveur l’utilise pour vérifier les jetons.</p>

      <h5 className="console-subtitle">Adresses de retour autorisées</h5>
      <ul className="console-redirects">
        {redirects.map((url) => (
          <li key={url}>
            <code>{url}</code>
            <button type="button" className="console-copy" onClick={() => setRedirects((list) => list.filter((item) => item !== url))} aria-label={`Retirer ${url}`}>Retirer</button>
          </li>
        ))}
      </ul>
      <form className="console-add" noValidate onSubmit={addRedirect}>
        <div className={`field${error ? " has-error" : ""}`}>
          <label htmlFor="console-redirect">Nouvelle adresse</label>
          <input id="console-redirect" type="url" inputMode="url" placeholder="https://monsite.fr/auth/facein" value={draft} onChange={(event) => setDraft(event.target.value)} aria-invalid={Boolean(error)} aria-describedby={error ? "console-redirect-error" : undefined} />
          {error && <small id="console-redirect-error" className="field__error">{error}</small>}
        </div>
        <button type="submit" className="button button-secondary button-small">Ajouter</button>
      </form>
    </>
  );
}

/* ---------- Paramètres ---------- */

function Settings() {
  const [challenges, setChallenges] = useState<"1" | "2" | "3">("2");
  const [ttl, setTtl] = useState<"15m" | "1h" | "24h">("1h");
  const [saved, setSaved] = useState(false);
  const touch = <T,>(setter: (value: T) => void) => (value: T) => { setter(value); setSaved(false); };

  return (
    <form className="console-settings" onSubmit={(event) => { event.preventDefault(); setSaved(true); }}>
      <Segmented legend="Défis de vivacité par connexion" name="set-challenges" value={challenges} onChange={touch(setChallenges)}
        hint={`Environ ${Number(challenges) * 2} s de vérification en plus. Davantage de défis rendent l’usage d’une vidéo plus difficile.`}
        options={[{ value: "1", label: "1" }, { value: "2", label: "2" }, { value: "3", label: "3" }]} />
      <Segmented legend="Durée de validité du jeton" name="set-ttl" value={ttl} onChange={touch(setTtl)}
        hint="Au-delà, votre site doit redemander une connexion."
        options={[{ value: "15m", label: "15 min" }, { value: "1h", label: "1 h" }, { value: "24h", label: "24 h" }]} />
      <fieldset className="console-claims">
        <legend>Informations transmises à votre site</legend>
        <label><input type="checkbox" checked disabled /> Pseudonyme <span className="tag">obligatoire</span></label>
        <label><input type="checkbox" disabled /> Majorité vérifiée (18 ans et plus) <span className="tag tag--warn">à venir</span></label>
        <label><input type="checkbox" disabled /> Adresse e-mail <span className="tag tag--warn">à venir</span></label>
      </fieldset>
      <div className="console-settings__actions">
        <button type="submit" className="button button-primary button-small">Enregistrer</button>
        <p role="status">{saved ? "Paramètres enregistrés (simulation : rien n’est envoyé)." : ""}</p>
      </div>
    </form>
  );
}

/* ---------- Console ---------- */

export function PartnerDashboard() {
  const [section, setSection] = useState<Section>("overview");
  const tabs = useTabs("console", SECTION_IDS, section, setSection);
  const activity = useActivity();
  const demoAccepted = activity.filter((entry) => entry.accepted).length;

  return (
    <div className="console">
      <div className="console__bar" aria-hidden="true">
        <span className="mock-browser__dots"><i /><i /><i /></span>
        <span className="mock-browser__url">console.facein.fr/atelier-lune</span>
      </div>
      <div className="console__body">
        <div className="console__nav" role="tablist" aria-label="Sections de la console" aria-orientation="vertical">
          <p className="console__service" aria-hidden="true"><span>AL</span>Atelier Lune</p>
          {SECTIONS.map((item) => (
            <button key={item.id} {...tabs.tab(item.id)} className="console__tab">
              <FlowIcon name={item.icon} />
              {item.label}
              {item.id === "journal" && activity.length > 0 && <span className="console__badge">{activity.length}<span className="sr-only"> de votre démo</span></span>}
            </button>
          ))}
        </div>
        {SECTIONS.map((item) => (
          <div key={item.id} {...tabs.panel(item.id)} className="console__panel" tabIndex={0}>
            <div className="console__panel-head">
              <h4>{item.label}</h4>
              <span className="tag">données d’exemple</span>
            </div>
            {/* Toutes les sections restent montées : une clé régénérée ou une adresse ajoutée survit au changement d'onglet. */}
            {item.id === "overview" ? <Overview demoAccepted={demoAccepted} />
              : item.id === "journal" ? <Journal />
              : item.id === "keys" ? <Keys />
              : <Settings />}
          </div>
        ))}
      </div>
    </div>
  );
}
