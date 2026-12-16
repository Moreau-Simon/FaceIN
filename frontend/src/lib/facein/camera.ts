import { loadFaceApi, type FaceApiResult } from "./vendor";
import { friendlyError } from "./errors";

let modelsPromise: Promise<void> | null = null;

export async function openCamera(video: HTMLVideoElement): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Ce navigateur ne permet pas l’accès à la caméra. Utilisez un navigateur récent en HTTPS.");
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
    audio: false,
  });
  try {
    video.srcObject = stream;
    await video.play();
    return stream;
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
    throw error;
  }
}

export function closeCamera(stream: MediaStream | null, video: HTMLVideoElement | null): void {
  stream?.getTracks().forEach((track) => track.stop());
  if (video && video.srcObject === stream) video.srcObject = null;
}

export function describeCameraError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError" || error.name === "SecurityError") {
      return "L’accès à la caméra est bloqué. Autorisez-le dans les réglages du navigateur puis réessayez.";
    }
    if (error.name === "NotFoundError" || error.name === "OverconstrainedError") {
      return "Aucune caméra compatible n’a été trouvée sur cet appareil.";
    }
    if (error.name === "NotReadableError") return "La caméra est déjà utilisée par une autre application.";
  }
  return friendlyError(error, "Impossible de démarrer la caméra.");
}

export function loadFaceModels(): Promise<void> {
  if (!modelsPromise) {
    modelsPromise = loadFaceApi()
      .then((faceapi) => {
        const modelPath = new URL("/facein/models", window.location.origin).href;
        return Promise.all([
          faceapi.nets.ssdMobilenetv1.loadFromUri(modelPath),
          faceapi.nets.faceLandmark68Net.loadFromUri(modelPath),
          faceapi.nets.faceRecognitionNet.loadFromUri(modelPath),
        ]).then(() => undefined);
      })
      .catch((error: unknown) => {
        modelsPromise = null;
        throw error instanceof Error
          ? new Error(`Impossible de charger les modèles faciaux : ${error.message}`)
          : new Error("Impossible de charger les modèles faciaux.");
      });
  }
  return modelsPromise;
}

export async function captureFaceDescriptor(video: HTMLVideoElement): Promise<FaceApiResult> {
  await loadFaceModels();
  const faceapi = await loadFaceApi();
  const result = await faceapi
    .detectSingleFace(video, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.65 }))
    .withFaceLandmarks()
    .withFaceDescriptor();
  if (!result) throw new Error("Aucun visage détecté. Regardez la caméra dans un endroit bien éclairé.");
  if (result.descriptor.length !== 128) throw new Error("Le modèle a renvoyé un descripteur facial invalide.");
  return result;
}

// Capture sur plusieurs images (audit C3), mêmes seuils que la pop-up
// (client_api/js/face-capture.js) : moyenne de 5 descripteurs cohérents, et
// visage identique à celui qui a commencé les défis de présence.
const NOMBRE_IMAGES = 5;
const INTERVALLE_IMAGES_MS = 120;
const TENTATIVES_MAX = 15;
const ECART_SERIE_MAX = 0.35;
const ECART_DEBUT_FIN_MAX = 0.45;

function distance(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let somme = 0;
  for (let i = 0; i < a.length; i += 1) somme += (a[i] - b[i]) ** 2;
  return Math.sqrt(somme);
}

/** Descripteur de l'unique visage visible ; plusieurs visages : refus. */
export async function captureSingleFace(video: HTMLVideoElement): Promise<FaceApiResult | null> {
  await loadFaceModels();
  const faceapi = await loadFaceApi();
  const results = await faceapi
    .detectAllFaces(video, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.65 }))
    .withFaceLandmarks()
    .withFaceDescriptors();
  if (results.length > 1) throw new Error("Plusieurs visages sont visibles : restez seul face à la caméra.");
  const result = results[0];
  if (result && result.descriptor.length !== 128) throw new Error("Le modèle a renvoyé un descripteur facial invalide.");
  return result ?? null;
}

/**
 * Descripteur moyen d'une série d'images cohérentes, comparé au visage pris
 * avant les défis (initial) : la personne qui a fait les défis est celle capturée.
 */
export async function captureStableDescriptor(
  video: HTMLVideoElement,
  initial: ArrayLike<number> | null,
  onFrame?: (detection: FaceApiResult) => void,
): Promise<Float64Array> {
  const serie: Float32Array[] = [];
  for (let tentative = 0; tentative < TENTATIVES_MAX && serie.length < NOMBRE_IMAGES; tentative += 1) {
    const result = await captureSingleFace(video);
    if (result) {
      serie.push(result.descriptor);
      onFrame?.(result);
    }
    await new Promise((resolve) => window.setTimeout(resolve, INTERVALLE_IMAGES_MS));
  }
  if (serie.length < NOMBRE_IMAGES) throw new Error("Visage perdu pendant la capture. Restez face à la caméra et réessayez.");
  const moyenne = new Float64Array(128);
  serie.forEach((descripteur) => descripteur.forEach((valeur, i) => { moyenne[i] += valeur / serie.length; }));
  if (serie.some((descripteur) => distance(descripteur, moyenne) > ECART_SERIE_MAX)) {
    throw new Error("Capture instable (visage différent ou mouvement brusque). Réessayez sans bouger.");
  }
  if (initial && distance(initial, moyenne) > ECART_DEBUT_FIN_MAX) {
    throw new Error("Le visage capturé n’est pas celui qui a réalisé les défis. Recommencez.");
  }
  return moyenne;
}
