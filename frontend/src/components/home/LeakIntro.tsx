import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { motion, useReducedMotion } from "motion/react";

/*
 * Introduction de l'accueil, en deux situations que l'utilisateur choisit avec un interrupteur :
 * 1. « Sans FaceIN » : un éventail de vecteurs jaillit d'un point, ce sont les données d'un service qui fuit ;
 * 2. « Avec FaceIN » : un bouclier se referme sur l'origine, le visage reste dedans,
 *    et seuls quelques traits peu sensibles en sortent encore.
 * Les vecteurs se penchent vers la souris (ou le doigt) ; le trait pointé affiche un exemple de donnée.
 * Au clavier, la scène se parcourt avec les flèches, et un texte masqué annonce l'exemple courant.
 * En mouvement réduit, tout change d'un coup, sans animation ni inclinaison.
 */

type Mode = "leak" | "shield";
type Tone = "danger" | "mild" | "safe";
type Example = { label: string; value: string; status: string; tone: Tone; note: string };
type Vector = { angle: number; len: number; width: number; alpha: number; delay: number; dot: number; inside: number };
type Rgb = [number, number, number];
type Palette = { core: Rgb; mid: Rgb; violet: Rgb; cool: Rgb; safe: Rgb; safeSoft: Rgb; glow: Rgb };
type Anchor = { x: number; y: number; visible: number };

/** « Sans FaceIN » : une donnée par secteur de l'éventail, de gauche à droite. Valeurs fictives. */
const LEAK_EXAMPLES: Example[] = [
  { label: "Adresse IP", value: "203.0.113.42", status: "exposée", tone: "danger", note: "Révèle d’où vous vous connectez." },
  { label: "Date de naissance", value: "14/03/1998", status: "exposée", tone: "danger", note: "Aide à usurper votre identité." },
  { label: "Adresse e-mail", value: "camille.d@exemple.fr", status: "exposée", tone: "danger", note: "Ouvre la porte aux faux messages." },
  { label: "Photo du visage", value: "selfie_inscription.jpg", status: "irréparable", tone: "danger", note: "Votre visage ne se change pas." },
  { label: "Empreinte du visage", value: "une suite de nombres propre à vos traits", status: "irréparable", tone: "danger", note: "Permet de vous reconnaître ailleurs, à vie." },
  { label: "Mot de passe", value: "••••••••••", status: "exposé", tone: "danger", note: "Souvent réutilisé sur d’autres sites." },
  { label: "Numéro de téléphone", value: "06 39 98 12 34", status: "exposé", tone: "danger", note: "Arnaques par SMS et par appel." },
  { label: "Historique de connexion", value: "lundi, 8 h 12, Lyon", status: "exposé", tone: "danger", note: "Dessine vos habitudes." },
];

/** « Avec FaceIN » : d'abord ce qui reste dans le bouclier, puis ce que le service garde encore. */
const SHIELD_EXAMPLES: Example[] = [
  { label: "Photo du visage", value: "reste sur votre téléphone", status: "protégée", tone: "safe", note: "Jamais envoyée au service." },
  { label: "Empreinte du visage", value: "reste sur votre téléphone", status: "protégée", tone: "safe", note: "Le service ne la voit jamais." },
  { label: "Adresse e-mail", value: "camille.d@exemple.fr", status: "moins grave", tone: "mild", note: "Seule, elle ne suffit plus pour entrer dans votre compte." },
  { label: "Code de vérification", value: "7c1e…f04a", status: "sans danger", tone: "safe", note: "Impossible d’en tirer votre visage. Il peut être remplacé à tout moment." },
  { label: "Mot de passe", value: "aucun", status: "rien à voler", tone: "safe", note: "Pas de mot de passe à réutiliser ailleurs." },
];

/** Secteurs de l'éventail dont le trait porte, dans le bouclier, les deux exemples « protégés ». */
const INSIDE_SECTORS = [2, 5];
/** Traits qui sortent encore du bouclier (position dans l'éventail, longueur relative). */
const SERVER_SLOTS = [{ at: 0.22, len: 0.66 }, { at: 0.5, len: 0.84 }, { at: 0.78, len: 0.6 }];
const DEFAULT_ITEM: Record<Mode, number> = { leak: 3, shield: 0 };
const EXAMPLES: Record<Mode, Example[]> = { leak: LEAK_EXAMPLES, shield: SHIELD_EXAMPLES };

const FAN_START = Math.PI + 0.05;
const FAN_SPAN = Math.PI - 0.1;

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const limit = (value: number, max: number) => Math.min(max, Math.max(-max, value));
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const rgba = ([r, g, b]: Rgb, alpha = 1) => `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha})`;
const describe = (example: Example) => `${example.label} : ${example.value}, ${example.status}. ${example.note}`;

/** Angle d'un point vu depuis l'origine, ramené dans le demi-cercle supérieur [π, 2π]. */
function upperAngle(dx: number, dy: number) {
  if (dy >= 0) return dx < 0 ? Math.PI : Math.PI * 2;
  const angle = Math.atan2(dy, dx);
  return angle < 0 ? angle + Math.PI * 2 : angle;
}

function geometry(width: number, height: number) {
  const maxR = Math.min(width / 2 - 6, height - 8);
  return { ox: width / 2, oy: height - 2, maxR, shieldR: maxR * 0.45 };
}

function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

/** Éventail déterministe (même dessin à chaque visite), avec un trait porteur par secteur. */
function makeFan(count: number) {
  const rand = seeded(11);
  const vectors: Vector[] = Array.from({ length: count }, (_, index) => {
    const spread = (index + rand()) / count;
    return {
      angle: FAN_START + spread * FAN_SPAN,
      len: 0.32 + Math.pow(rand(), 0.65) * 0.68,
      width: 0.5 + rand() * 1.3,
      alpha: 0.22 + rand() * 0.68,
      delay: rand(),
      dot: rand() < 0.42 ? 1.2 + rand() * 2.1 : 0,
      inside: 0.5 + rand() * 0.45,
    };
  });
  const carriers = LEAK_EXAMPLES.map((_, sector) => {
    const index = Math.min(count - 1, Math.round(((sector + 0.5) / LEAK_EXAMPLES.length) * count));
    Object.assign(vectors[index], { len: 0.9, delay: 0.12, dot: 3.2, alpha: 0.95, width: 1.5, inside: 0.86 });
    return index;
  });
  return { vectors, carriers };
}

function readPalette(element: HTMLElement): Palette {
  const style = getComputedStyle(element);
  const read = (name: string): Rgb => {
    const hex = style.getPropertyValue(name).trim().replace("#", "");
    const full = hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex;
    const value = Number.parseInt(full || "000000", 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  };
  return { core: read("--leak-core"), mid: read("--leak-mid"), violet: read("--leak-violet"), cool: read("--leak-cool"), safe: read("--leak-safe"), safeSoft: read("--leak-safe-soft"), glow: read("--leak-glow") };
}

export function LeakIntro() {
  const reduce = useReducedMotion();
  const sectionRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const pulseRef = useRef<HTMLSpanElement>(null);
  const state = useRef({
    width: 0, height: 0, vectors: [] as Vector[], carriers: [] as number[], palette: null as Palette | null,
    started: false, burst: 0, control: 0, target: 0,
    hover: 0, hoverTarget: 0, px: 0, py: 0, cx: 0, cy: 0,
    active: DEFAULT_ITEM.leak, touched: false, frame: 0, last: 0,
  });
  const [mode, setMode] = useState<Mode>("leak");
  const [active, setActive] = useState(DEFAULT_ITEM.leak);
  const [touched, setTouched] = useState(false);
  const [announce, setAnnounce] = useState("");

  const draw = useCallback(() => {
    const s = state.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !s.palette || !s.width) return;
    const { width: w, height: h, vectors, carriers, palette } = s;
    const { ox, oy, maxR, shieldR } = geometry(w, h);
    const burst = s.burst;
    const control = s.control;
    const calm = easeInOut(control);
    const shieldMode = s.target === 1;
    const lean = reduce ? 0 : s.hover;
    const cursorAngle = upperAngle(s.cx - ox, s.cy - oy);
    const cursorR = Math.hypot(s.cx - ox, s.cy - oy);
    const insideCount = INSIDE_SECTORS.length;
    const activeCarrier = !shieldMode ? carriers[s.active] : s.active < insideCount ? carriers[INSIDE_SECTORS[s.active]] : -1;

    ctx.clearRect(0, 0, w, h);

    // Lueur au point d'origine : chaude pendant la fuite, violette une fois le bouclier fermé.
    const glow = ctx.createRadialGradient(ox, oy, 0, ox, oy, maxR * 0.62);
    glow.addColorStop(0, rgba(mix(palette.core, palette.safeSoft, calm), 0.85 * Math.max(burst, 0.25)));
    glow.addColorStop(0.4, rgba(mix(palette.core, palette.safeSoft, calm), 0.32 * burst));
    glow.addColorStop(1, rgba(palette.glow, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // Un seul dégradé radial pour tous les traits : chaud près de l'origine, froid au bout.
    const ink = ctx.createRadialGradient(ox, oy, 0, ox, oy, maxR);
    ink.addColorStop(0, rgba(mix(palette.core, palette.safeSoft, calm)));
    ink.addColorStop(0.14, rgba(mix(palette.mid, palette.safe, calm)));
    ink.addColorStop(0.45, rgba(mix(palette.violet, palette.safe, calm)));
    ink.addColorStop(1, rgba(mix(palette.cool, palette.safe, calm)));

    // Position d'un trait : jaillissement, retour dans le bouclier, puis inclinaison vers le pointeur.
    const place = (vector: Vector, index: number) => {
      const full = vector.len * maxR;
      const out = easeOut(clamp((burst - vector.delay * 0.45) / 0.55));
      const back = easeInOut(clamp((control - vector.delay * 0.3) / 0.7));
      let length = full * out + (Math.min(full, vector.inside * shieldR) - full * out) * back;
      let angle = vector.angle;
      if (lean > 0) {
        const delta = cursorAngle - angle;
        if (index === activeCarrier) {
          // Le trait pointé suit le pointeur : il tourne vers lui et, hors bouclier, s'allonge jusqu'à lui.
          angle += delta * 0.7 * lean;
          if (!shieldMode) length += (Math.min(maxR * 0.98, Math.max(maxR * 0.45, cursorR)) - length) * 0.5 * lean * out;
        } else {
          const weight = lean * Math.exp(-(delta * delta) / 0.045);
          angle += limit(delta * 0.45 * weight, 0.25);
          length *= 1 + 0.08 * weight * (1 - calm);
        }
      }
      return { x: ox + Math.cos(angle) * length, y: oy + Math.sin(angle) * length, length, visible: out * (1 - back), back };
    };

    ctx.lineCap = "round";
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    let highlighted: ReturnType<typeof place> | null = null;
    vectors.forEach((vector, index) => {
      const tip = place(vector, index);
      if (index === activeCarrier) { highlighted = tip; return; }
      if (tip.length < 1) return;
      ctx.globalAlpha = vector.alpha;
      ctx.lineWidth = vector.width;
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(tip.x, tip.y);
      ctx.stroke();
      if (vector.dot && tip.length > 6) {
        ctx.globalAlpha = Math.min(1, vector.alpha + 0.25);
        ctx.beginPath();
        ctx.arc(tip.x, tip.y, vector.dot * (1 - tip.back * 0.35), 0, Math.PI * 2);
        ctx.fill();
      }
    });
    ctx.globalAlpha = 1;

    // Bouclier : un dôme qui se referme de gauche à droite, puis se remplit.
    const sweep = easeInOut(clamp(control / 0.55));
    const fill = clamp((control - 0.35) / 0.4);
    if (sweep > 0) {
      if (fill > 0) {
        const inner = ctx.createRadialGradient(ox, oy, shieldR * 0.2, ox, oy, shieldR);
        inner.addColorStop(0, rgba(palette.safeSoft, 0));
        inner.addColorStop(1, rgba(palette.safe, 0.14 * fill));
        ctx.fillStyle = inner;
        ctx.beginPath();
        ctx.moveTo(ox - shieldR, oy);
        ctx.arc(ox, oy, shieldR, Math.PI, Math.PI * 2);
        ctx.closePath();
        ctx.fill();
      }
      ctx.save();
      ctx.shadowColor = rgba(palette.safe, 0.45);
      ctx.shadowBlur = 14;
      ctx.strokeStyle = rgba(palette.safe);
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(ox, oy, shieldR, Math.PI, Math.PI + Math.PI * sweep);
      ctx.stroke();
      ctx.restore();
    }

    // Ce que le service garde encore : quelques traits courts, en pointillés, qui partent du bouclier.
    const grow = easeOut(clamp((control - 0.6) / 0.4));
    const servers = SERVER_SLOTS.map((slot, index) => {
      let angle = FAN_START + slot.at * FAN_SPAN;
      if (lean > 0) {
        const delta = cursorAngle - angle;
        const pointed = shieldMode && s.active === insideCount + index;
        angle += limit(delta * (pointed ? 0.6 : 0.5 * Math.exp(-(delta * delta) / 0.045)) * lean, 0.3);
      }
      const start = shieldR + 4;
      const end = start + (slot.len * maxR - start) * grow;
      return {
        x0: ox + Math.cos(angle) * start, y0: oy + Math.sin(angle) * start,
        x: ox + Math.cos(angle) * end, y: oy + Math.sin(angle) * end, visible: grow,
      };
    });
    if (grow > 0) {
      ctx.strokeStyle = rgba(palette.safe, 0.7);
      ctx.fillStyle = rgba(palette.safe, 0.85);
      ctx.lineWidth = 1.6;
      servers.forEach((server, index) => {
        ctx.setLineDash([4, 6]);
        ctx.beginPath();
        ctx.moveTo(server.x0, server.y0);
        ctx.lineTo(server.x, server.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(server.x, server.y, 3.5, 0, Math.PI * 2);
        // « Mot de passe : aucun » : un point vide.
        if (index === SERVER_SLOTS.length - 1) ctx.stroke(); else ctx.fill();
      });
    }

    // Trait pointé, par-dessus le reste.
    const tone = shieldMode ? palette.safe : palette.mid;
    let anchor: Anchor | null = null;
    const ring = (x: number, y: number) => {
      ctx.fillStyle = rgba(tone);
      ctx.beginPath();
      ctx.arc(x, y, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = rgba(tone, 0.35);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, Math.PI * 2);
      ctx.stroke();
    };
    const tip = highlighted as ReturnType<typeof place> | null;
    if (tip && tip.length >= 1) {
      ctx.save();
      ctx.shadowColor = rgba(tone, 0.55);
      ctx.shadowBlur = 12;
      ctx.strokeStyle = rgba(tone);
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(tip.x, tip.y);
      ctx.stroke();
      ctx.restore();
      ring(tip.x, tip.y);
      anchor = { x: tip.x, y: tip.y, visible: shieldMode ? fill : tip.visible };
    } else if (shieldMode && s.active >= insideCount) {
      const server = servers[s.active - insideCount];
      if (server && server.visible > 0) {
        ctx.strokeStyle = rgba(tone);
        ctx.lineWidth = 2.4;
        ctx.setLineDash([4, 6]);
        ctx.beginPath();
        ctx.moveTo(server.x0, server.y0);
        ctx.lineTo(server.x, server.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ring(server.x, server.y);
        anchor = { x: server.x, y: server.y, visible: server.visible };
      }
    }

    // Bulle d'exemple et halo d'invitation (éléments HTML au-dessus du canevas).
    const bubble = bubbleRef.current;
    const pulse = pulseRef.current;
    const shown = anchor ? clamp((anchor.visible - 0.6) / 0.4) : 0;
    if (bubble) {
      bubble.style.opacity = String(shown);
      if (anchor && shown > 0) {
        const bw = bubble.offsetWidth;
        const bh = bubble.offsetHeight;
        const x = Math.min(w - 8 - bw, Math.max(8, anchor.x - bw / 2));
        const y = anchor.y - 18 - bh >= 0 ? anchor.y - 18 - bh : anchor.y + 18;
        bubble.style.transform = `translate(${x}px, ${y}px)`;
      }
    }
    if (pulse) {
      pulse.style.opacity = s.touched ? "0" : String(shown);
      if (anchor) pulse.style.transform = `translate(${anchor.x}px, ${anchor.y}px)`;
    }
  }, [reduce]);

  // Une seule boucle d'animation, qui s'arrête dès que tout est immobile.
  const tick = useCallback((now: number) => {
    const s = state.current;
    s.frame = 0;
    const dt = s.last ? Math.min(64, now - s.last) : 16;
    s.last = now;
    let moving = false;
    if (reduce) {
      s.burst = s.started ? 1 : 0;
      s.control = s.target;
      s.hover = s.hoverTarget;
      s.cx = s.px;
      s.cy = s.py;
    } else {
      const toward = (value: number, target: number, duration: number) => {
        if (value === target) return value;
        moving = true;
        const step = dt / duration;
        return value < target ? Math.min(target, value + step) : Math.max(target, value - step);
      };
      if (s.started) s.burst = toward(s.burst, 1, 1700);
      s.control = toward(s.control, s.target, 1100);
      s.hover = toward(s.hover, s.hoverTarget, 260);
      const follow = 1 - Math.exp(-dt / 70);
      s.cx += (s.px - s.cx) * follow;
      s.cy += (s.py - s.cy) * follow;
      if (Math.abs(s.px - s.cx) + Math.abs(s.py - s.cy) > 0.5) moving = true;
    }
    draw();
    if (moving) s.frame = window.requestAnimationFrame(tick);
    else s.last = 0;
  }, [draw, reduce]);

  const kick = useCallback(() => {
    const s = state.current;
    if (!s.frame) s.frame = window.requestAnimationFrame(tick);
  }, [tick]);

  const choose = useCallback((index: number) => {
    const s = state.current;
    if (s.active === index) return;
    s.active = index;
    setActive(index);
  }, []);

  const markTouched = useCallback(() => {
    const s = state.current;
    if (s.touched) return;
    s.touched = true;
    setTouched(true);
  }, []);

  /** Exemple sous le pointeur : un secteur de l'éventail, ou, avec FaceIN, le bouclier ou le trait restant le plus proche. */
  const pick = useCallback((x: number, y: number) => {
    const s = state.current;
    const { ox, oy, shieldR } = geometry(s.width, s.height);
    const fraction = clamp((upperAngle(x - ox, y - oy) - FAN_START) / FAN_SPAN);
    if (s.target === 0) return Math.min(LEAK_EXAMPLES.length - 1, Math.floor(fraction * LEAK_EXAMPLES.length));
    if (Math.hypot(x - ox, y - oy) <= shieldR * 1.08) return fraction < 0.5 ? 0 : 1;
    let best = 0;
    SERVER_SLOTS.forEach((slot, index) => {
      if (Math.abs(slot.at - fraction) < Math.abs(SERVER_SLOTS[best].at - fraction)) best = index;
    });
    return INSIDE_SECTORS.length + best;
  }, []);

  const onPointer = (event: PointerEvent<HTMLDivElement>) => {
    const s = state.current;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    if (s.hover === 0 && s.hoverTarget === 0) {
      s.cx = x;
      s.cy = y;
    }
    s.px = x;
    s.py = y;
    s.hoverTarget = 1;
    choose(pick(x, y));
    markTouched();
    kick();
  };

  const onPointerEnd = () => {
    state.current.hoverTarget = 0;
    kick();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = EXAMPLES[mode];
    const s = state.current;
    const moves: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    let next: number;
    if (event.key in moves) next = (s.active + moves[event.key] + items.length) % items.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    else return;
    event.preventDefault();
    s.hoverTarget = 0;
    choose(next);
    markTouched();
    setAnnounce(describe(items[next]));
    kick();
  };

  const switchMode = (next: Mode) => {
    if (next === mode) return;
    const s = state.current;
    setMode(next);
    s.target = next === "shield" ? 1 : 0;
    choose(s.hoverTarget ? pick(s.px, s.py) : DEFAULT_ITEM[next]);
    kick();
  };

  useEffect(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    const section = sectionRef.current;
    if (!stage || !canvas || !section) return;
    const s = state.current;
    s.palette = readPalette(section);
    const resize = () => {
      const { width, height } = stage.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.getContext("2d")?.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = width < 600 ? 140 : 260;
      if (s.vectors.length !== count) Object.assign(s, makeFan(count));
      s.width = width;
      s.height = height;
      kick();
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(stage);
    resize();
    // L'éventail jaillit la première fois que la scène devient visible.
    const visibility = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      s.started = true;
      visibility.disconnect();
      kick();
    }, { threshold: 0.35 });
    visibility.observe(stage);
    return () => {
      resizeObserver.disconnect();
      visibility.disconnect();
      window.cancelAnimationFrame(s.frame);
      s.frame = 0;
      s.last = 0;
    };
  }, [kick]);

  // La bulle change de taille avec son contenu : on la replace après le rendu.
  useEffect(() => { kick(); }, [active, mode, kick]);

  const items = EXAMPLES[mode];
  const example = items[Math.min(active, items.length - 1)];
  const shield = mode === "shield";

  return (
    <section className={`leak-intro${shield ? " is-shield" : ""}`} ref={sectionRef} aria-label="Fuites de données, sans et avec FaceIN">
      <div className="container leak-intro__inner">
        <div className="leak-intro__copy">
          <div className="leak-intro__phases">
            <div className={`leak-intro__phase${shield ? "" : " is-active"}`} aria-hidden={shield} inert={shield}>
              <p className="lead-label">Fuite de données</p>
              <h2>Une base de visages qui fuit ne se répare pas.</h2>
              <p>Pour vous reconnaître, beaucoup de services gardent une photo ou une empreinte de votre visage, à côté de vos autres données. Si leur base fuit, tout part d’un coup. Un mot de passe se change. Un visage, jamais.</p>
            </div>
            <div className={`leak-intro__phase${shield ? " is-active" : ""}`} aria-hidden={!shield} inert={!shield}>
              <p className="lead-label">Avec FaceIN</p>
              <h2>Votre visage reste chez vous.</h2>
              <p>FaceIN reconnaît votre visage directement sur votre téléphone : il n’est jamais envoyé au service. Celui-ci ne garde qu’un code impossible à retransformer en visage, et aucun mot de passe. Une fuite reste possible, mais elle expose bien moins de choses, et rien d’irréparable.</p>
              <span className="tag tag--violet">objectif du projet</span>
            </div>
          </div>
          <div className="segmented leak-intro__switch" role="group" aria-label="Choisir la situation">
            {(["leak", "shield"] as Mode[]).map((value) => (
              <button key={value} type="button" aria-pressed={mode === value} className={mode === value ? "is-active" : ""} onClick={() => switchMode(value)}>
                {mode === value && (
                  <motion.span layoutId="leak-switch-pill" className="segmented__pill" transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 34 }} />
                )}
                <span>{value === "leak" ? "Sans FaceIN" : "Avec FaceIN"}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="leak-intro__visual">
          <div
            className="leak-intro__stage"
            ref={stageRef}
            tabIndex={0}
            role="group"
            aria-label="Exemples de données. Flèches gauche et droite pour les parcourir."
            onPointerEnter={onPointer}
            onPointerMove={onPointer}
            onPointerDown={onPointer}
            onPointerLeave={onPointerEnd}
            onPointerCancel={onPointerEnd}
            onKeyDown={onKeyDown}
          >
            <canvas ref={canvasRef} aria-hidden="true" />
            <span className={`leak-intro__pulse${touched ? " is-done" : ""}`} ref={pulseRef} aria-hidden="true" />
            <div className="leak-intro__bubble" ref={bubbleRef} aria-hidden="true">
              <div className="leak-intro__bubble-head">
                <strong>{example.label}</strong>
                <span className={`leak-intro__status leak-intro__status--${example.tone}`}>{example.status}</span>
              </div>
              <span className="leak-intro__bubble-value">{example.value}</span>
              <span className="leak-intro__bubble-note">{example.note}</span>
            </div>
          </div>
          <p className="leak-intro__hint">
            <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
              <path d="M3 1.5v11.2l3-2.9 2 4.7 2-.9-2-4.6h4.2z" fill="currentColor" />
            </svg>
            <span className="leak-intro__hint-mouse">
              {shield ? "Passez la souris sur le bouclier et sur les traits qui restent." : "Passez la souris sur les traits pour voir ce qui fuit."}
            </span>
            <span className="leak-intro__hint-touch">
              {shield ? "Touchez le bouclier et les traits qui restent." : "Touchez les traits pour voir ce qui fuit."}
            </span>
          </p>
          <p className="sr-only" aria-live="polite">{announce}</p>
        </div>
      </div>
    </section>
  );
}
