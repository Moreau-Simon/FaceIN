/**
 * Simulation du parcours FaceIN pour la page Démo.
 *
 * Aucune caméra, aucun appel réseau : chaque étape attend un court délai puis signale
 * les messages qu'elle aurait échangés. Les étapes (`FlowStep`) et les formats des messages
 * reprennent le moteur réel (`lib/facein/flows.ts`, `lib/facein/api.ts`), pour qu'un « mode réel »
 * puisse plus tard émettre les mêmes événements sans changer l'interface (voir docs/DECISIONS.md).
 *
 * Aucun import depuis `src/lib/` : ce dossier est exclu par le .gitignore, la démo doit
 * fonctionner sur un clone frais. Les types ci-dessous recopient ceux du moteur réel.
 */

/** Recopie de `FlowStep` (lib/facein/flows.ts). */
export type FlowStep =
  | "capture" | "vault-save" | "commitment" | "register"
  | "vault-read" | "nonce" | "liveness" | "proof" | "verify";

/** Recopie de `LivenessChallenge` (lib/facein/api.ts). */
export type LivenessChallenge = "blink" | "turn_left" | "turn_right" | "smile";

/** Distance au carré maximale du circuit, (0,40 × 10 000)², comme `FACEIN_CONFIG.distanceThreshold`. */
const DISTANCE_THRESHOLD = 16_000_000;

/* ---------- Acteurs et messages ---------- */

export type ActorId = "partner" | "device" | "gateway";

export const ACTORS: readonly { id: ActorId; label: string; detail: string }[] = [
  { id: "partner", label: "Site partenaire", detail: "atelier-lune.fr" },
  { id: "device", label: "Votre appareil", detail: "navigateur" },
  { id: "gateway", label: "FaceIN", detail: "vérifie la preuve" },
];

export const actorLabel = (id: ActorId) => ACTORS.find((actor) => actor.id === id)?.label ?? id;

/** local : calcul sur place, rien ne circule. redirect : navigation du navigateur. */
export type Channel = "local" | "https" | "redirect";
export type Tone = "neutral" | "success" | "warn" | "error";
export type Phase = "Inscription" | "Connexion";

export type LocalFacts = Record<string, string | number | boolean>;

export type ExchangeInput = {
  from: ActorId;
  to: ActorId;
  channel: Channel;
  title: string;
  /** Ligne de requête (« POST /api/register »). */
  request?: string;
  /** Statut de réponse (« 200 OK »). */
  status?: string;
  /** Message réseau (affiché en JSON) ou constat local (affiché en liste). */
  payload?: unknown;
  tone?: Tone;
  /** Échange de la conception visée, pas encore codé dans le moteur réel. */
  planned?: boolean;
};

export type Exchange = ExchangeInput & { id: number; at: number; bytes: number; phase: Phase };

export type LoginScenario = "success" | "face-mismatch";

export const SCENARIOS: readonly { id: LoginScenario; label: string; story: string }[] = [
  { id: "success", label: "Connexion réussie", story: "Camille crée son identité FaceIN, puis se connecte sur le site Atelier Lune avec son visage." },
  { id: "face-mismatch", label: "Visage non reconnu", story: "Une autre personne prend l’ordinateur de Camille et tente de se connecter à son compte." },
];

/** Échec volontaire du scénario « visage non reconnu ». */
export class DemoFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DemoFailure";
  }
}

export type ChallengeState = "running" | "done";

/**
 * Pause de la lecture : chaque attente de la simulation passe par `wait`,
 * qui bloque tant que la démo est en pause.
 */
export class PlaybackGate {
  private paused = false;
  private waiters: (() => void)[] = [];

  pause() {
    this.paused = true;
  }

  resume() {
    this.paused = false;
    this.waiters.splice(0).forEach((resolve) => resolve());
  }

  wait(signal: AbortSignal) {
    if (!this.paused) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      this.waiters.push(resolve);
      signal.addEventListener("abort", () => reject(abortError()), { once: true });
    });
  }
}

export type SimHandlers = {
  onStep: (step: FlowStep) => void;
  onExchange: (exchange: ExchangeInput) => void;
  onChallenge?: (challenge: LivenessChallenge, index: number, total: number, state: ChallengeState) => void;
  signal: AbortSignal;
  gate: PlaybackGate;
};

export const SERVICE_ID = "svc_atelier_lune";

/** Consignes affichées pour chaque défi de vivacité (identifiants de l'API). */
export const CHALLENGE_LABELS: Record<LivenessChallenge, { title: string; short: string }> = {
  blink: { title: "Clignez lentement des yeux", short: "clignement" },
  turn_left: { title: "Tournez la tête vers la gauche", short: "tête à gauche" },
  turn_right: { title: "Tournez la tête vers la droite", short: "tête à droite" },
  smile: { title: "Souriez franchement", short: "sourire" },
};

/* ---------- Utilitaires ---------- */

function abortError() {
  return new DOMException("Simulation interrompue", "AbortError");
}

export function isAbort(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(abortError());
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      window.clearTimeout(timer);
      reject(abortError());
    }
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Attente qui respecte la pause de la lecture. */
async function pace(ms: number, h: SimHandlers) {
  await sleep(ms, h.signal);
  await h.gate.wait(h.signal);
}

function randomBytes(length: number) {
  return crypto.getRandomValues(new Uint8Array(length));
}

function randomHex(bytes: number) {
  return Array.from(randomBytes(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Nombre décimal de 76 chiffres, à l'image d'un élément du corps de bn128. */
function fieldElement() {
  const digits = Array.from(randomBytes(76), (byte) => String(byte % 10));
  digits[0] = String((Number(digits[0]) % 9) + 1);
  return digits.join("");
}

function base64Url(value: string) {
  return btoa(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Jeton au format JWT, sans signature valable : il ne sert qu'à l'affichage. */
function fakeJwt(subject: string) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: "ES256", typ: "JWT" }));
  const payload = base64Url(JSON.stringify({ sub: subject, aud: SERVICE_ID, iat: now, exp: now + 3600 }));
  return `${header}.${payload}.${base64Url(randomHex(32))}`;
}

const ALL_CHALLENGES = Object.keys(CHALLENGE_LABELS) as LivenessChallenge[];

function pickChallenges(): LivenessChallenge[] {
  const pool = [...ALL_CHALLENGES];
  const first = pool.splice(randomBytes(1)[0] % pool.length, 1)[0];
  const second = pool[randomBytes(1)[0] % pool.length];
  return [first, second];
}

/* ---------- Inscription ---------- */

export async function simulateRegister(userId: string, h: SimHandlers) {
  h.onStep("capture");
  await pace(1100, h);
  h.onExchange({
    from: "device", to: "device", channel: "local", title: "Visage analysé sur l’appareil",
    payload: { "Source": "la caméra, sur cet appareil", "Résultat": "128 mesures qui décrivent le visage", "Image envoyée": false },
  });

  h.onStep("vault-save");
  await pace(800, h);
  h.onExchange({
    from: "device", to: "device", channel: "local", title: "Mesures du visage rangées sous clé sur l’appareil",
    payload: { "Rangées": "sur cet appareil uniquement", "Compte": userId, "Protection": "chiffrées, ouvertes seulement par le déverrouillage de l’appareil", "Envoyé sur Internet": false },
  });

  h.onStep("commitment");
  await pace(1000, h);
  const commitment = fieldElement();
  h.onExchange({
    from: "device", to: "device", channel: "local", title: "Code de contrôle calculé",
    payload: { "Principe": "les 128 mesures résumées en un seul nombre, brouillé", "Code": `${commitment.slice(0, 14)}…`, "Peut redonner le visage": false },
  });

  h.onStep("register");
  await pace(700, h);
  h.onExchange({
    from: "device", to: "gateway", channel: "https", request: "POST /api/register",
    title: "Envoi du code de contrôle et de la clé publique de l’appareil",
    payload: {
      user_id: userId,
      email: `${userId}@exemple.fr`,
      commitment,
      consentement: true,
      nonce_inscription: `${randomHex(8)}…`,
      liveness: "défis imposés par le serveur",
      passkey: "attestation WebAuthn (clé publique)",
    },
  });
  await pace(900, h);
  h.onExchange({
    from: "gateway", to: "device", channel: "https", status: "200 OK", tone: "success",
    title: "Identité enregistrée",
    payload: { success: true, message: "Utilisateur enregistré." },
  });
}

/* ---------- Connexion ---------- */

/** Le site partenaire envoie le navigateur vers FaceIN (étape de la conception visée). */
export async function simulatePartnerRedirect(h: SimHandlers) {
  const state = randomHex(8);
  h.onExchange({
    from: "partner", to: "device", channel: "redirect", request: "GET verify.facein.fr/authorize", planned: true,
    title: "Le site vous envoie vers FaceIN",
    payload: { service_id: SERVICE_ID, redirect_uri: "https://atelier-lune.fr/auth/facein", state },
  });
  await pace(400, h);
  return state;
}

/**
 * `durationMs` : durée estimée d'une vraie connexion (2 à 3 s). La démo est volontairement
 * ralentie, et peut être mise en pause : son temps d'affichage ne dit rien de la vitesse réelle.
 */
export type LoginResult = { token: string; durationMs: number };

export async function simulateLogin(userId: string, scenario: LoginScenario, state: string, h: SimHandlers): Promise<LoginResult> {
  h.onStep("vault-read");
  await pace(700, h);
  h.onExchange({
    from: "device", to: "device", channel: "local", title: "Mesures d’inscription relues sur l’appareil",
    payload: { "Lues": "sur cet appareil", "Compte": userId, "Envoyé sur Internet": false },
  });

  h.onStep("nonce");
  await pace(500, h);
  h.onExchange({
    from: "device", to: "gateway", channel: "https", request: `GET /api/nonce/${userId}`,
    title: "Demande d’un défi à usage unique",
    payload: { user_id: userId },
  });
  await pace(800, h);
  const nonce = randomHex(16);
  const defis = pickChallenges();
  h.onExchange({
    from: "gateway", to: "device", channel: "https", status: "200 OK",
    title: "Défi et gestes à faire reçus",
    payload: { nonce, expires_at: Math.floor(Date.now() / 1000) + 60, defis },
  });

  h.onStep("liveness");
  for (const [index, challenge] of defis.entries()) {
    h.onChallenge?.(challenge, index, defis.length, "running");
    await pace(1900, h);
    h.onChallenge?.(challenge, index, defis.length, "done");
    h.onExchange({
      from: "device", to: "device", channel: "local", tone: "success",
      title: `Défi « ${CHALLENGE_LABELS[challenge].short} » validé`,
      payload: { "Geste": CHALLENGE_LABELS[challenge].title, "Analyse": "68 points du visage suivis sur l’appareil", "Image envoyée": false },
    });
  }

  h.onStep("capture");
  await pace(900, h);
  const mismatch = scenario === "face-mismatch";
  const distance = mismatch ? 0.55 + Math.random() * 0.1 : 0.17 + Math.random() * 0.1;
  h.onExchange({
    from: "device", to: "device", channel: "local", tone: mismatch ? "warn" : "neutral",
    title: "Visage comparé à celui de l’inscription",
    payload: { "Écart mesuré": distance.toFixed(4), "Écart maximal accepté": "0.4000", "Verdict": mismatch ? "trop différent : autre personne" : "même personne" },
  });

  h.onStep("proof");
  await pace(1500, h);
  if (mismatch) {
    h.onExchange({
      from: "device", to: "device", channel: "local", tone: "error",
      title: "Preuve impossible : ce n’est pas le même visage",
      payload: { "Règle": "l’écart doit rester sous le maximum accepté", "Résultat": "non respectée", "Envoyé sur Internet": false },
    });
    throw new DemoFailure("Visage non reconnu.");
  }
  const proof = {
    pi_a: [fieldElement(), fieldElement(), "1"],
    pi_b: [[fieldElement(), fieldElement()], [fieldElement(), fieldElement()], ["1", "0"]],
    pi_c: [fieldElement(), fieldElement(), "1"],
    protocol: "groth16",
    curve: "bn128",
  };
  const publicSignals = [fieldElement(), String(DISTANCE_THRESHOLD)];
  h.onExchange({
    from: "device", to: "device", channel: "local", tone: "success",
    title: "Preuve que c’est bien vous fabriquée",
    payload: { "Prouve": "même visage qu’à l’inscription", "Contient le visage": false },
  });

  h.onStep("verify");
  await pace(600, h);
  h.onExchange({
    from: "device", to: "gateway", channel: "https", request: "POST /api/authenticate",
    title: "Envoi de la preuve",
    payload: { user_id: userId, proof, public_signals: publicSignals, nonce },
  });
  await pace(1200, h);
  h.onExchange({
    from: "gateway", to: "gateway", channel: "local", tone: "success",
    title: "Preuve vérifiée par les serveurs FaceIN",
    payload: { "Vérifie": "la preuve Groth16 et le nonce", "Résultat": "valide", "Voit le visage": false },
  });
  await pace(600, h);
  const token = fakeJwt(userId);
  h.onExchange({
    from: "gateway", to: "device", channel: "https", status: "200 OK", tone: "success",
    title: "Confirmation de connexion délivrée",
    payload: { authenticated: true, token },
  });
  await pace(800, h);
  h.onExchange({
    from: "device", to: "partner", channel: "redirect", request: "GET atelier-lune.fr/auth/facein", planned: true,
    title: "Retour sur le site avec la confirmation",
    payload: { token, state },
  });
  await pace(800, h);
  h.onExchange({
    from: "partner", to: "gateway", channel: "https", request: "POST /api/verify-token", planned: true,
    title: "Le site vérifie la confirmation",
    payload: { token, service_id: SERVICE_ID },
  });
  await pace(700, h);
  h.onExchange({
    from: "gateway", to: "partner", channel: "https", status: "200 OK", tone: "success", planned: true,
    title: "Confirmation valide : vous êtes connecté",
    payload: { valid: true, sub: userId, aud: SERVICE_ID, exp: Math.floor(Date.now() / 1000) + 3600 },
  });

  return { token, durationMs: 1900 + Math.round(Math.random() * 1000) };
}
