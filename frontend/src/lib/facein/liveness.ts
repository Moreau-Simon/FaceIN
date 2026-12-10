import type { LivenessChallenge, LivenessReport, NonceResponse } from "./api";
import {
  loadFaceLandmarker,
  type FaceLandmarker,
  type MediaPipeFrame,
  type MediaPipeLandmark,
} from "./vendor";

export const CHALLENGE_LABELS: Record<LivenessChallenge, { title: string; short: string }> = {
  blink: { title: "Fermez puis rouvrez les yeux", short: "Clignez des yeux" },
  turn_left: { title: "Tournez la tête vers votre gauche", short: "À gauche" },
  turn_right: { title: "Tournez la tête vers votre droite", short: "À droite" },
  smile: { title: "Souriez franchement", short: "Souriez" },
  look_up: { title: "Levez la tête", short: "Levez la tête" },
  look_down: { title: "Baissez la tête", short: "Baissez la tête" },
};

type FaceFrame = {
  landmarks: MediaPipeLandmark[];
  yaw: number;
  pitch: number;
  blink: number;
  smile: number;
  bounds: { x: number; y: number; width: number; height: number };
};

type LivenessHandlers = {
  signal?: AbortSignal;
  onCalibrating?: () => void;
  onChallenge?: (challenge: LivenessChallenge, index: number, total: number) => void;
  onChallengeDone?: (challenge: LivenessChallenge, index: number, total: number) => void;
  onLog?: (message: string, level?: "info" | "success" | "warn" | "error") => void;
};

type PassiveSample = { texture: number; screen: number; yaw: number; pitch: number; depth: number };

const FPS_INTERVAL = 1000 / 12;
const MAX_CHALLENGE_MS = 10_000;
// Le serveur refuse un défi de moins de 150 ms (DUREE_MIN_DEFI_MS,
// api/services/liveness.py). Un geste déjà en cours au départ serait validé en
// 2 frames (environ 100 à 140 ms) : il doit être tenu au moins cette durée.
const MIN_CHALLENGE_MS = 300;
const MIN_CALIBRATION_FRAMES = 8;

function abortIfNeeded(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException("Opération annulée.", "AbortError");
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  abortIfNeeded(signal);
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException("Opération annulée.", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function score(frame: MediaPipeFrame | undefined): FaceFrame | null {
  const landmarks = frame?.faceLandmarks?.[0];
  if (!landmarks || landmarks.length < 468) return null;

  const at = (index: number) => landmarks[index];
  const leftTemple = at(234);
  const rightTemple = at(454);
  const nose = at(1);
  const eyeLeft = at(33);
  const eyeRight = at(263);
  const forehead = at(10);
  const chin = at(152);
  const width = Math.max(0.001, Math.hypot(leftTemple.x - rightTemple.x, leftTemple.y - rightTemple.y));
  const height = Math.max(0.001, Math.hypot(forehead.x - chin.x, forehead.y - chin.y));
  const centerX = (leftTemple.x + rightTemple.x) / 2;
  const eyeY = (eyeLeft.y + eyeRight.y) / 2;

  const categories = frame?.faceBlendshapes?.[0]?.categories ?? [];
  const shapes = new Map(categories.map((item) => [item.categoryName, item.score ?? 0]));
  const blinkLeft = shapes.get("eyeBlinkLeft");
  const blinkRight = shapes.get("eyeBlinkRight");
  const blink = blinkLeft !== undefined && blinkRight !== undefined
    ? (blinkLeft + blinkRight) / 2
    : 0;
  const smileLeft = shapes.get("mouthSmileLeft");
  const smileRight = shapes.get("mouthSmileRight");
  const smile = smileLeft !== undefined && smileRight !== undefined
    ? (smileLeft + smileRight) / 2
    : 0;

  const xs = landmarks.map((point) => point.x);
  const ys = landmarks.map((point) => point.y);
  return {
    landmarks,
    yaw: (nose.x - centerX) / width,
    pitch: (nose.y - eyeY) / height,
    blink,
    smile,
    bounds: {
      x: Math.min(...xs),
      y: Math.min(...ys),
      width: Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys),
    },
  };
}

function eyeAspect(landmarks: MediaPipeLandmark[], indices: number[]): number {
  const distance = (a: number, b: number) =>
    Math.hypot(landmarks[a].x - landmarks[b].x, landmarks[a].y - landmarks[b].y);
  const width = distance(indices[0], indices[3]);
  return width ? (distance(indices[1], indices[5]) + distance(indices[2], indices[4])) / (2 * width) : 0.3;
}

function withEyeFallback(current: FaceFrame): FaceFrame {
  if (current.blink > 0) return current;
  const left = eyeAspect(current.landmarks, [33, 160, 158, 133, 153, 144]);
  const right = eyeAspect(current.landmarks, [362, 385, 387, 263, 373, 380]);
  return { ...current, blink: Math.max(0, Math.min(1, (0.28 - (left + right) / 2) / 0.14)) };
}

function readPassiveSample(video: HTMLVideoElement, face: FaceFrame, baseline: FaceFrame): PassiveSample {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || !video.videoWidth || !video.videoHeight) {
    return { texture: 0.3, screen: 0, yaw: face.yaw, pitch: face.pitch, depth: 0 };
  }
  canvas.width = 96;
  canvas.height = 96;
  const sx = Math.max(0, face.bounds.x * video.videoWidth);
  const sy = Math.max(0, face.bounds.y * video.videoHeight);
  const sw = Math.max(1, Math.min(video.videoWidth - sx, face.bounds.width * video.videoWidth));
  const sh = Math.max(1, Math.min(video.videoHeight - sy, face.bounds.height * video.videoHeight));
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let sum = 0;
  let sumSquared = 0;
  const luminance = new Uint8Array(canvas.width * canvas.height);
  for (let i = 0; i < luminance.length; i += 1) {
    const offset = i * 4;
    const value = Math.round(pixels[offset] * 0.299 + pixels[offset + 1] * 0.587 + pixels[offset + 2] * 0.114);
    luminance[i] = value;
    sum += value;
    sumSquared += value * value;
  }
  const variance = Math.max(0, sumSquared / luminance.length - (sum / luminance.length) ** 2);
  let horizontal = 0;
  let periodic = 0;
  for (let y = 0; y < canvas.height; y += 1) {
    for (let x = 1; x < canvas.width; x += 1) {
      const current = Math.abs(luminance[y * canvas.width + x] - luminance[y * canvas.width + x - 1]);
      horizontal += current;
      if (x > 2 && current > 0 && current === Math.abs(luminance[y * canvas.width + x - 2] - luminance[y * canvas.width + x - 3])) periodic += 1;
    }
  }
  const depth = face.landmarks.reduce((total, point, index) => {
    const reference = baseline.landmarks[index];
    return total + Math.abs(point.z - reference.z);
  }, 0) / face.landmarks.length;
  return {
    texture: Math.min(1, Math.sqrt(variance) / 48),
    screen: Math.min(0.85, horizontal > 0 ? (periodic / (canvas.height * (canvas.width - 3))) * 0.2 : 0),
    yaw: face.yaw,
    pitch: face.pitch,
    depth: Math.min(1, depth / 0.025),
  };
}

async function detect(landmarker: FaceLandmarker, video: HTMLVideoElement): Promise<FaceFrame | null> {
  if (video.readyState < 2 || !video.videoWidth) return null;
  return score(landmarker.detectForVideo(video, performance.now()));
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

async function calibrate(
  landmarker: FaceLandmarker,
  video: HTMLVideoElement,
  handlers: LivenessHandlers,
): Promise<FaceFrame> {
  handlers.onCalibrating?.();
  const frames: FaceFrame[] = [];
  const deadline = Date.now() + 6_000;
  while (frames.length < MIN_CALIBRATION_FRAMES && Date.now() < deadline) {
    abortIfNeeded(handlers.signal);
    const start = performance.now();
    const frame = await detect(landmarker, video);
    if (frame && frame.bounds.width > 0.04 && frame.bounds.height > 0.04) frames.push(withEyeFallback(frame));
    await wait(Math.max(0, FPS_INTERVAL - (performance.now() - start)), handlers.signal);
  }
  if (frames.length < MIN_CALIBRATION_FRAMES) {
    throw new Error("Visage stable introuvable. Placez-vous de face dans un endroit bien éclairé.");
  }
  return {
    ...frames[frames.length - 1],
    yaw: frames.reduce((total, frame) => total + frame.yaw, 0) / frames.length,
    pitch: frames.reduce((total, frame) => total + frame.pitch, 0) / frames.length,
    blink: frames.reduce((total, frame) => total + frame.blink, 0) / frames.length,
    smile: frames.reduce((total, frame) => total + frame.smile, 0) / frames.length,
  };
}

async function executeChallenge(
  challenge: LivenessChallenge,
  index: number,
  total: number,
  reference: FaceFrame,
  landmarker: FaceLandmarker,
  video: HTMLVideoElement,
  samples: PassiveSample[],
  handlers: LivenessHandlers,
): Promise<{ type: LivenessChallenge; debut_ms: number; fin_ms: number }> {
  handlers.onChallenge?.(challenge, index, total);
  const debut_ms = Date.now();
  const deadline = performance.now() + MAX_CHALLENGE_MS;
  let blinkClosed = false;
  let stableFrames = 0;
  let previous: FaceFrame | null = null;

  while (performance.now() < deadline) {
    abortIfNeeded(handlers.signal);
    const start = performance.now();
    const frame = await detect(landmarker, video);
    if (frame) {
      const current = withEyeFallback(frame);
      samples.push(readPassiveSample(video, current, reference));
      const continuous = !previous ||
        (Math.hypot(
          current.bounds.x + current.bounds.width / 2 - previous.bounds.x - previous.bounds.width / 2,
          current.bounds.y + current.bounds.height / 2 - previous.bounds.y - previous.bounds.height / 2,
        ) / Math.max(0.001, previous.bounds.height) < 0.45);
      if (!continuous) stableFrames = 0;
      else {
        const done = (() => {
          switch (challenge) {
            case "blink":
              if (Math.abs(current.yaw - reference.yaw) > 0.022 || Math.abs(current.pitch - reference.pitch) > 0.022) {
                blinkClosed = false;
                return false;
              }
              if (current.blink >= 0.55) blinkClosed = true;
              return blinkClosed && current.blink <= 0.3;
            case "smile":
              stableFrames = current.smile >= Math.max(0.35, reference.smile + 0.3) ? stableFrames + 1 : 0;
              return stableFrames >= 2;
            case "turn_left":
              stableFrames = current.yaw >= reference.yaw + 0.045 ? stableFrames + 1 : 0;
              return stableFrames >= 2;
            case "turn_right":
              stableFrames = current.yaw <= reference.yaw - 0.045 ? stableFrames + 1 : 0;
              return stableFrames >= 2;
            case "look_up":
              stableFrames = current.pitch <= reference.pitch - 0.03 ? stableFrames + 1 : 0;
              return stableFrames >= 2;
            case "look_down":
              stableFrames = current.pitch >= reference.pitch + 0.03 ? stableFrames + 1 : 0;
              return stableFrames >= 2;
          }
        })();
        if (done && Date.now() - debut_ms >= MIN_CHALLENGE_MS) return { type: challenge, debut_ms, fin_ms: Date.now() };
      }
      previous = current;
    }
    await wait(Math.max(0, FPS_INTERVAL - (performance.now() - start)), handlers.signal);
  }
  throw new Error(`Défi non réussi à temps : « ${CHALLENGE_LABELS[challenge].title} ». Réessayez.`);
}

function buildAntiSpoof(samples: PassiveSample[]) {
  const texture = median(samples.map((sample) => sample.texture));
  const ecran = median(samples.map((sample) => sample.screen));
  const movement = Math.min(1, Math.max(
    (Math.max(...samples.map((sample) => sample.yaw)) - Math.min(...samples.map((sample) => sample.yaw))) / 0.05,
    (Math.max(...samples.map((sample) => sample.pitch)) - Math.min(...samples.map((sample) => sample.pitch))) / 0.04,
  ));
  const profondeur = Math.min(1, median(samples.map((sample) => sample.depth)));
  const score = Math.max(0, Math.min(1, texture * 0.45 + profondeur * 0.25 + movement * 0.2 + (1 - ecran) * 0.1));
  const alertes: string[] = [];
  if (texture < 0.15) alertes.push("texture_faible");
  if (ecran > 0.7) alertes.push("ecran_periodique");
  return {
    score: Number(score.toFixed(3)),
    texture: Number(texture.toFixed(3)),
    profondeur: Number(profondeur.toFixed(3)),
    mouvement: Number(movement.toFixed(3)),
    ecran: Number(ecran.toFixed(3)),
    frames: samples.length,
    alertes,
  };
}

export async function runLiveness(
  video: HTMLVideoElement,
  // Défis de /nonce (connexion) ou de /inscription/preparer (inscription)
  nonce: Pick<NonceResponse, "defis" | "defis_jeton" | "expires_at">,
  handlers: LivenessHandlers,
): Promise<LivenessReport> {
  if (!Array.isArray(nonce.defis) || nonce.defis.length < 1 || nonce.defis.length > 16) {
    throw new Error("Le service a renvoyé une liste de défis de présence invalide.");
  }
  if (nonce.defis.some((challenge) => !(challenge in CHALLENGE_LABELS))) {
    throw new Error("Le service a renvoyé un défi de présence non pris en charge.");
  }
  if (!nonce.defis_jeton || !/^[0-9a-f]{64}$/i.test(nonce.defis_jeton)) {
    throw new Error("Le jeton de défi de présence renvoyé par le service est invalide.");
  }
  if (nonce.expires_at * 1000 <= Date.now()) throw new Error("Le défi de sécurité a expiré. Recommencez la connexion.");

  handlers.onLog?.("Chargement de l’analyse faciale 3D…");
  const landmarker = await loadFaceLandmarker();
  const reference = await calibrate(landmarker, video, handlers);
  const samples: PassiveSample[] = [];
  const defis: LivenessReport["defis"] = [];
  for (let index = 0; index < nonce.defis.length; index += 1) {
    abortIfNeeded(handlers.signal);
    defis.push(await executeChallenge(
      nonce.defis[index],
      index,
      nonce.defis.length,
      reference,
      landmarker,
      video,
      samples,
      handlers,
    ));
    handlers.onChallengeDone?.(nonce.defis[index], index, nonce.defis.length);
  }
  const passiveDeadline = performance.now() + 1_500;
  while (samples.length < 10 && performance.now() < passiveDeadline) {
    abortIfNeeded(handlers.signal);
    const start = performance.now();
    const frame = await detect(landmarker, video);
    if (frame) samples.push(readPassiveSample(video, withEyeFallback(frame), reference));
    await wait(Math.max(0, FPS_INTERVAL - (performance.now() - start)), handlers.signal);
  }
  if (nonce.expires_at * 1000 <= Date.now()) throw new Error("Le défi a expiré pendant l’analyse. Recommencez la connexion.");

  const anti_spoof = buildAntiSpoof(samples);
  if (anti_spoof.frames < 10 || anti_spoof.texture < 0.15 || anti_spoof.score < 0.3 || anti_spoof.ecran > 0.85) {
    throw new Error("L’analyse de présence n’a pas pu être validée. Vérifiez l’éclairage et présentez votre visage directement à la caméra.");
  }
  handlers.onLog?.("Défis de présence et contrôles locaux réussis.", "success");
  return { expires_at: nonce.expires_at, jeton: nonce.defis_jeton, defis, anti_spoof };
}
