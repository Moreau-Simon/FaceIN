import { loadFaceApi, type FaceApiResult } from "./vendor";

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
  return error instanceof Error ? error.message : "Impossible de démarrer la caméra.";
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
