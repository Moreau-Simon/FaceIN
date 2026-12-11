import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useInView, useReducedMotion } from "motion/react";
import { BrandMark } from "../ui/BrandMark";
import { FACE_GLYPH_FEATURES, FACE_GLYPH_FRAME, FaceGlyph } from "../ui/FaceGlyph";
import { FlowIcon } from "./FlowDiagram";
import { useLoopStep } from "./useLoopStep";

const Check = () => (
  <svg className="tick" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="8" /><path d="M4.6 8.2 7 10.5l4.4-4.8" /></svg>
);

/* ------------------------------------------------------------------ */
/* 1. Connexion sur un site partenaire                                 */
/* ------------------------------------------------------------------ */

const verificationRows = [
  { label: "Analyse sur l’appareil", value: "check" },
  { label: "Image non transmise", value: "check" },
  { label: "Preuve que c’est vous", value: "check" },
];
const nodes = [
  { label: "Vérificateur A", ok: true },
  { label: "Vérificateur B", ok: true },
  { label: "Vérificateur C", ok: false },
];

/** Légende courte de chaque étape, affichée sur l'écran du site partenaire. */
const partnerCaptions = [
  "Prêt : bouton FaceIN affiché",
  "Clic sur « Se connecter avec FaceIN »",
  "Capture sur l’appareil",
  "Capture sur l’appareil",
  "Preuve que c’est bien vous",
  "Vérification indépendante",
  "Vérification indépendante",
  "Accord de 2 vérificateurs sur 3",
  "Accès accordé",
];

/** `step` : étape imposée (fenêtre agrandie) ; sans elle, la vignette tourne en boucle. */
export function PartnerLoginVisual({ step: controlled }: { step?: number }) {
  const { ref, step } = useLoopStep<HTMLDivElement>(8, 900, 3600, controlled);
  const pressed = step === 1;
  const scanning = step >= 2 && step < 4;
  const proving = step === 4;
  const done = step >= 8;
  const caption = partnerCaptions[step] ?? partnerCaptions[0];
  // Ligne du récapitulatif en cours de traitement (spinner) : avance d'une ligne par étape.
  const rowState = (index: number) => (step > index + 1 ? "is-on" : step === index + 1 ? "is-pending" : "");

  return (
    <div className="partner-visual" ref={ref}>
      <div className="laptop">
        <div className="laptop__screen">
          <div className="laptop__bar"><b>Atelier lune</b><span>Boutique</span><span>Journal</span><span>Compte</span></div>
          <div className="laptop__content">
            <p>Connexion à votre compte</p>
            {/* Cadre de visée façon reconnaissance faciale : coins arrondis, visage stylisé, coche à la fin. */}
            <div className={`scan-face${scanning ? " is-scanning" : ""}${proving ? " is-proving" : ""}${done ? " is-done" : ""}`}>
              <svg viewBox="0 0 96 96" aria-hidden="true">
                <path className="scan-face__corners" d={FACE_GLYPH_FRAME} />
                {!done && !proving && <path className="scan-face__glyph" d={FACE_GLYPH_FEATURES} />}
                {proving && <text className="scan-face__proof" x="48" y="54" textAnchor="middle">••••</text>}
                {done && <path className="scan-face__check" d="M31 49l11 11 23-24" />}
              </svg>
              {scanning && <span className="scan-face__beam" aria-hidden="true" />}
            </div>
            <small className="laptop__caption" key={caption}>{caption}</small>
            <span className={`fake-button${pressed ? " is-pressed" : ""}${done ? " is-done" : ""}`}><BrandMark inverted /> {done ? "Accès accordé" : "Se connecter avec FaceIN"}</span>
          </div>
        </div>
        <div className="laptop__base" />
      </div>

      <div className="verify-popover">
        <div className="verify-popover__bar"><i /><i /><i /><span>verify.facein.fr</span></div>
        <strong>Vérification FaceIN</strong>
        <ul>
          {verificationRows.map((row, index) => (
            <li key={row.label} className={rowState(index)}>
              <span>{row.label}</span>
              {step === index + 1 ? <span className="mini-spinner" aria-hidden="true" /> : row.value === "check" ? <Check /> : <code>{row.value}</code>}
            </li>
          ))}
        </ul>
        <ul>
          {nodes.map((node, index) => (
            <li key={node.label} className={rowState(index + 3)}>
              <span>{node.label}</span>
              {step === index + 4 ? <span className="mini-spinner" aria-hidden="true" /> : node.ok ? <Check /> : <em className="tag tag--warn" title="Ce vérificateur a répondu trop tard : l’accord des deux autres suffit.">Trop lent</em>}
            </li>
          ))}
        </ul>
        <div className={`verify-popover__total${step > 6 ? " is-on" : ""}`}><span>Accord</span><b>2 sur 3, ça suffit</b></div>
        <div className={`verify-popover__result${step > 7 ? " is-on" : ""}`}>Accès accordé</div>
      </div>
      <span className="sr-only">Animation du parcours de connexion : clic, analyse du visage sur l’appareil, preuve que c’est bien vous, vérification par trois vérificateurs indépendants et décision.</span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 2. Que garde le serveur ?                                           */
/* ------------------------------------------------------------------ */

type MethodKey = "password" | "biometric" | "facein";

/**
 * Trois façons de se connecter. Les tailles sont des ordres de grandeur, pas des mesures.
 * `protection` : appréciation qualitative de ce qu'une fuite côté serveur coûte à la personne (longueur de la jauge).
 */
const methods: Record<MethodKey, { tab: string; name: string; sub: string; holder: string; stored: string; sent: string; leak: string; tag: string; tone: "ok" | "danger"; bytes: number; size: string; sizeDetail: string; protection: number; protectionLabel: string }> = {
  password: { tab: "Mot de passe", name: "Mot de passe", sub: "Sur la plupart des sites aujourd’hui", holder: "Le serveur du site garde", stored: "Une empreinte du mot de passe", sent: "Le mot de passe", leak: "On le change", tag: "Remplaçable", tone: "ok", bytes: 20, size: "≈ 20 octets", sizeDetail: "Le mot de passe lui-même", protection: 0.5, protectionLabel: "Moyenne" },
  biometric: { tab: "Biométrie", name: "Biométrie classique", sub: "Chez d’autres services, visage comparé sur leur serveur", holder: "Le serveur du service garde", stored: "Le gabarit de votre visage", sent: "Une photo du visage", leak: "Un visage ne se change pas", tag: "Irremplaçable", tone: "danger", bytes: 50_000, size: "≈ 50 ko", sizeDetail: "Soit environ 50 000 octets : une photo de votre visage", protection: 0.14, protectionLabel: "Faible" },
  facein: { tab: "FaceIN", name: "FaceIN", sub: "Notre solution : visage vérifié sur votre appareil", holder: "Les serveurs FaceIN gardent", stored: "Un code impossible à retransformer en visage", sent: "Une preuve, jamais l’image", leak: "Le compte se désactive", tag: "Désactivable", tone: "ok", bytes: 1_000, size: "≈ 1 ko", sizeDetail: "Soit environ 1 000 octets : la preuve, sans aucune image", protection: 0.88, protectionLabel: "Forte" },
};
const methodKeys = Object.keys(methods) as MethodKey[];
/** Échelle logarithmique : 20 o, 1 ko et 50 ko restent tous visibles sur le même graphique. */
const maxLog = Math.log10(Math.max(...methodKeys.map((key) => methods[key].bytes)));

/** `step` (fenêtre agrandie) : impose la méthode affichée (0 mot de passe, 1 biométrie, 2 FaceIN) ; le sélecteur devient un simple repère. */
export function StorageVisual({ step }: { step?: number } = {}) {
  const [picked, setMethod] = useState<MethodKey>("facein");
  const controlled = step !== undefined;
  const method = controlled ? methodKeys[Math.min(Math.max(step, 0), methodKeys.length - 1)] : picked;
  const pillId = useId();
  const chartRef = useRef<HTMLDivElement>(null);
  const inView = useInView(chartRef, { once: true, amount: 0.4 });
  const reduce = useReducedMotion();
  const current = methods[method];

  return (
    <div className="security-visual storage-visual">
      <div className="plan-card" data-interactive>
        <div className="plan-switch plan-switch--three" role="group" aria-label="Choisir une façon de se connecter" inert={controlled}>
          {methodKeys.map((key) => (
            <button key={key} type="button" aria-pressed={method === key} className={method === key ? "is-active" : ""} onClick={() => setMethod(key)}>
              {method === key && <motion.span layoutId={`plan-pill-${pillId}`} className="plan-switch__pill" transition={{ type: "spring", stiffness: 500, damping: 36 }} />}
              <span>{methods[key].tab}</span>
            </button>
          ))}
        </div>
        <div className="plan-card__head">
          <span className="plan-card__icon">{method === "facein" ? <BrandMark /> : <FlowIcon name={method === "password" ? "key" : "face"} />}</span>
          <div>
            <AnimatePresence mode="wait" initial={false}>
              <motion.strong key={current.name} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.16 }}>{current.name}</motion.strong>
            </AnimatePresence>
            <small>{current.sub}</small>
          </div>
          <span className={`tag tag--${current.tone}`}>{current.tag}</span>
        </div>
        <div className="meter meter--labelled">
          <span>Protection en cas de fuite</span>
          <b>{current.protectionLabel}</b>
          <div className="meter__track"><motion.i animate={{ scaleX: current.protection }} initial={false} transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 140, damping: 20 }} /></div>
        </div>
        <dl className="plan-card__facts">
          <div><dt>{current.holder}</dt><dd>{current.stored}</dd></div>
          <div><dt>À chaque connexion</dt><dd>{current.sent}</dd></div>
          <div><dt>Après une fuite</dt><dd>{current.leak}</dd></div>
        </dl>
      </div>

      <div className="chart-card" ref={chartRef}>
        <small>Quantité de données envoyées sur Internet à chaque connexion</small>
        <strong>{current.size}</strong>
        <span className="chart-card__hint">{current.sizeDetail}</span>
        <div className="size-bars" aria-hidden="true">
          {methodKeys.map((key, index) => (
            <div key={key} className={`size-bars__col${method === key ? " is-current" : ""}`}>
              <b>{methods[key].size}</b>
              <motion.i
                style={{ height: `calc(var(--bars-h) * ${Math.log10(methods[key].bytes) / maxLog})` }}
                initial={reduce ? false : { scaleY: 0 }}
                animate={inView || reduce ? { scaleY: 1 } : undefined}
                transition={{ delay: index * 0.08, type: "spring", stiffness: 200, damping: 22 }}
              />
              <span>{methods[key].tab}</span>
            </div>
          ))}
        </div>
        <p className="chart-card__note">Ordres de grandeur. 1 ko = 1 000 octets ; un octet correspond à peu près à un caractère de texte.</p>
        <p className="sr-only">Ordres de grandeur envoyés au serveur à chaque connexion : environ 20 octets pour un mot de passe, environ 50 kilo-octets pour une photo du visage, environ 1 kilo-octet de preuve pour FaceIN, sans aucune image. Protection en cas de fuite : moyenne pour un mot de passe, faible pour la biométrie classique, forte pour FaceIN.</p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 3. Preuve à divulgation nulle                                       */
/* ------------------------------------------------------------------ */

const proofStages = [
  { key: "local", label: "Votre visage", note: "reste sur l’appareil" },
  { key: "proof", label: "La preuve", note: "ne révèle rien" },
  { key: "decision", label: "La réponse", note: "par les vérificateurs" },
] as const;

/**
 * Pipeline lisible en trois temps : données locales → preuve → décision.
 * Les points (données) se condensent en un sceau (preuve), puis un jeton part vers la décision.
 */
export function ProofVisual({ step: controlled }: { step?: number }) {
  const { ref, step } = useLoopStep<HTMLDivElement>(3, 1300, 3400, controlled);
  const dots = useMemo(() => Array.from({ length: 24 }, (_, i) => ({ x: 14 + (i % 6) * 14, y: 22 + Math.floor(i / 6) * 14, c: ["#7a5cff", "#ef6fb4", "#ff9a3d"][i % 3] })), []);

  return (
    <div className="proof-visual" ref={ref}>
      <ol className="proof-steps" aria-label="Étapes de la preuve">
        {proofStages.map((stage, index) => (
          <li key={stage.key} className={step > index ? "is-done" : step === index ? "is-current" : ""}>
            <span className="proof-steps__dot" aria-hidden="true" />
            <b>{stage.label}</b>
            <small>{stage.note}</small>
          </li>
        ))}
      </ol>
      <svg className="proof-stage" viewBox="0 0 300 120" aria-hidden="true">
        <rect className="proof-stage__device" x="4" y="8" width="96" height="104" rx="14" />
        <text x="52" y="104" textAnchor="middle" className="proof-stage__caption">Appareil</text>
        {step >= 1 && <text x="52" y="62" textAnchor="middle" className="proof-stage__vault">Coffre local</text>}
        {dots.map((dot, index) => (
          <motion.circle
            key={index}
            r="3.4"
            fill={dot.c}
            initial={false}
            animate={step >= 1 ? { cx: 150, cy: 60, opacity: 0, r: 1 } : { cx: dot.x, cy: dot.y, opacity: 1, r: 3.4 }}
            transition={{ duration: 0.7, delay: step >= 1 ? index * 0.012 : index * 0.01, ease: [0.22, 1, 0.36, 1] }}
          />
        ))}
        <path className="proof-stage__link" d="M104 60H128M172 60H196" />
        <motion.g initial={false} animate={{ scale: step >= 1 ? 1 : 0.6, opacity: step >= 1 ? 1 : 0.25 }} style={{ transformBox: "fill-box", transformOrigin: "center" }} transition={{ type: "spring", stiffness: 260, damping: 18 }}>
          <path className="proof-stage__seal" d="M150 30 176 45v30l-26 15-26-15V45Z" />
          <text x="150" y="65" textAnchor="middle" className="proof-stage__hash">••••</text>
        </motion.g>
        <rect className={`proof-stage__decision${step >= 3 ? " is-on" : ""}`} x="200" y="38" width="96" height="44" rx="10" />
        <text x="248" y="64" textAnchor="middle" className="proof-stage__decision-text">{step >= 3 ? "Validée" : "Décision"}</text>
        {step === 2 && (
          <motion.circle r="5" className="proof-stage__token" initial={{ cx: 176, cy: 60 }} animate={{ cx: 200, cy: 60 }} transition={{ duration: 0.9, repeat: Infinity, ease: "easeInOut" }} />
        )}
      </svg>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 4. Identité liée à un appareil                                      */
/* ------------------------------------------------------------------ */

/**
 * Remplace l'ancienne « carte » (trop proche d'une carte de paiement) :
 * un téléphone garde la clé et les données dérivées ; seul un engagement part vers FaceIN.
 */
export function IdentityVisual({ step: controlled }: { step?: number }) {
  const { ref, step } = useLoopStep<HTMLDivElement>(3, 1200, 3200, controlled);
  const reduce = useReducedMotion();

  return (
    <div className="identity-visual" ref={ref}>
      <div className="identity-device">
        <span className="identity-device__notch" aria-hidden="true" />
        <span className={`identity-device__enclave${step >= 1 ? " is-on" : ""}`} aria-hidden="true">
          <FaceGlyph />
        </span>
        <b>Cet appareil</b>
        <span className="identity-device__rows">
          <span className="identity-device__row"><i className="identity-dot" />Verrou</span>
          <span className="identity-device__row"><i className="identity-dot" />Visage</span>
        </span>
        <small>restent ici</small>
      </div>
      <div className="identity-link" aria-hidden="true">
        {step >= 2 && !reduce && (
          <motion.span className="identity-link__packet" initial={{ left: "0%", opacity: 0 }} animate={{ left: ["0%", "100%"], opacity: [0, 1, 1, 0] }} transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut" }} />
        )}
      </div>
      <div className={`identity-server${step >= 2 ? " is-on" : ""}`}>
        <span className="identity-server__icon" aria-hidden="true"><BrandMark /></span>
        <b>FaceIN</b>
        <code>Code de contrôle</code>
      </div>
      <span className="sr-only">L’identité est liée à un appareil. Le verrou et les données du visage restent sur l’appareil ; FaceIN ne reçoit qu’un code de contrôle, impossible à retransformer en visage.</span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 5. Réseau de vérification                                           */
/* ------------------------------------------------------------------ */

type Vec = [number, number, number];

/** Pastille au centre du globe, dans la fenêtre agrandie. */
const networkCenter = ["Preuve", "Preuve reçue", "2 accords sur 3", "Accès accordé"];

/**
 * Sans `step`, le globe tourne seul (vignette). Avec `step` (fenêtre agrandie) :
 * 0 diffusion de la preuve, 1 vérifications, 2 votes (C en retard), 3 majorité atteinte.
 */
export function NetworkVisual({ step }: { step?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stepRef = useRef(step);
  useEffect(() => { stepRef.current = step; }, [step]);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inView = useInView(wrapRef, { amount: 0.2 });
  const reduce = useReducedMotion();
  const speed = useRef(1);
  const [labels, setLabels] = useState<{ id: string; x: number; y: number; front: boolean }[]>([]);

  const points = useMemo<Vec[]>(() => {
    const n = 520;
    const golden = Math.PI * (3 - Math.sqrt(5));
    return Array.from({ length: n }, (_, i) => {
      const y = 1 - (i / (n - 1)) * 2;
      const r = Math.sqrt(1 - y * y);
      return [Math.cos(golden * i) * r, y, Math.sin(golden * i) * r];
    });
  }, []);

  const anchors = useMemo<{ id: string; v: Vec }[]>(() => [
    { id: "A", v: [-0.62, -0.32, 0.71] },
    { id: "B", v: [0.68, -0.18, 0.71] },
    { id: "C", v: [0.05, 0.62, 0.78] },
  ], []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let raf = 0;
    let angle = -0.25;
    let last = performance.now();
    let lastLabels = 0;

    const draw = (now: number) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = canvas.clientWidth;
      const H = canvas.clientHeight;
      if (canvas.width !== Math.round(W * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const dt = Math.min(64, now - last);
      last = now;
      if (!reduce) angle += dt * 0.00012 * speed.current;
      const R = Math.min(W, H) * 0.44;
      const cx = W / 2;
      const cy = H / 2;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const tilt = -0.32;
      const ct = Math.cos(tilt);
      const st = Math.sin(tilt);
      const proj = ([x, y, z]: Vec) => {
        const x1 = x * cos + z * sin;
        const z1 = -x * sin + z * cos;
        const y2 = y * ct - z1 * st;
        const z2 = y * st + z1 * ct;
        return { x: cx + x1 * R, y: cy + y2 * R, z: z2 };
      };

      for (const p of points) {
        const q = proj(p);
        const depth = (q.z + 1) / 2;
        ctx.globalAlpha = 0.12 + depth * 0.75;
        ctx.fillStyle = q.x < cx ? "#7a5cff" : "#c06cf0";
        ctx.beginPath();
        ctx.arc(q.x, q.y, 0.7 + depth * 1.3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Ancres suivant la rotation (légèrement fixées vers l'avant pour rester lisibles)
      const anchorProj = anchors.map((anchor) => {
        const local: Vec = [anchor.v[0] * Math.cos(angle * 0.35) - anchor.v[2] * Math.sin(angle * 0.35) * 0.2, anchor.v[1], anchor.v[2]];
        const len = Math.hypot(...local);
        const v: Vec = [local[0] / len, local[1] / len, local[2] / len];
        return { id: anchor.id, x: cx + v[0] * R, y: cy + v[1] * R, z: v[2] };
      });

      // Fenêtre agrandie : rayons du centre (la preuve) vers chaque nœud.
      const s = stepRef.current;
      if (s !== undefined) {
        anchorProj.forEach((pa, index) => {
          ctx.setLineDash([3, 5]);
          ctx.strokeStyle = s === 0 ? "rgba(83,58,253,.8)" : "rgba(83,58,253,.28)";
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(pa.x, pa.y);
          ctx.stroke();
          ctx.setLineDash([]);
          if (s === 0 && !reduce) {
            const t = (now / 1400 + index / 3) % 1;
            ctx.fillStyle = "#533afd";
            ctx.beginPath();
            ctx.arc(cx + (pa.x - cx) * t, cy + (pa.y - cy) * t, 2.8, 0, Math.PI * 2);
            ctx.fill();
          }
        });
      }

      // Arcs entre les nœuds (votes) et impulsion qui circule
      const pairs: [number, number][] = s === undefined || s >= 2 ? [[0, 1], [1, 2], [2, 0]] : [];
      pairs.forEach(([a, b], index) => {
        const pa = anchorProj[a];
        const pb = anchorProj[b];
        const mx = (pa.x + pb.x) / 2;
        const my = (pa.y + pb.y) / 2 - R * 0.28;
        const failing = b === 2 || a === 2;
        ctx.setLineDash([4, 5]);
        ctx.strokeStyle = failing ? "rgba(255,138,92,.75)" : "rgba(122,92,255,.7)";
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.quadraticCurveTo(mx, my, pb.x, pb.y);
        ctx.stroke();
        ctx.setLineDash([]);
        if (!reduce) {
          const t = ((now / 1600 + index / 3) % 1);
          const x = (1 - t) ** 2 * pa.x + 2 * (1 - t) * t * mx + t ** 2 * pb.x;
          const y = (1 - t) ** 2 * pa.y + 2 * (1 - t) * t * my + t ** 2 * pb.y;
          ctx.fillStyle = failing ? "#ff8a5c" : "#533afd";
          ctx.shadowColor = ctx.fillStyle;
          ctx.shadowBlur = 8;
          ctx.beginPath();
          ctx.arc(x, y, 2.6, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
        }
      });

      if (now - lastLabels > 90) {
        lastLabels = now;
        setLabels(anchorProj.map((a) => ({ id: a.id, x: (a.x / W) * 100, y: (a.y / H) * 100, front: a.z > 0 })));
      }
      if (inView && !reduce) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
    // En mouvement réduit, le globe est dessiné une fois : on le redessine à chaque étape imposée.
  }, [points, anchors, inView, reduce, reduce ? step : 0]);

  return (
    <div
      className="network-visual"
      ref={wrapRef}
      onPointerEnter={() => { speed.current = 3.2; }}
      onPointerLeave={() => { speed.current = 1; }}
    >
      <canvas ref={canvasRef} aria-hidden="true" />
      {step !== undefined && <span className="network-visual__center">{networkCenter[step] ?? networkCenter[0]}</span>}
      {labels.map((label) => {
        const late = label.id === "C" && (step === undefined || step >= 2);
        const tone = step === 1 ? " is-checking" : step !== undefined && step >= 2 && !late ? " is-ok" : "";
        return (
          <span key={label.id} className={`node-badge${late ? " node-badge--late" : ""}${tone}`} style={{ left: `${label.x}%`, top: `${label.y}%` }}>
            {label.id}
            {step !== undefined && step >= 1 && <small>{step === 1 ? "vérifie" : late ? "en retard" : "d’accord"}</small>}
          </span>
        );
      })}
      <span className="sr-only">Trois vérificateurs indépendants (des nœuds du réseau FaceIN) : une connexion est acceptée quand au moins deux sur trois la valident.</span>
    </div>
  );
}
