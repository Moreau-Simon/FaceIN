import { authenticate, registerIdentity, requestNonce } from "./api";
import { captureFaceDescriptor } from "./camera";
import { runLiveness } from "./liveness";
import { deleteVector, getVector, saveVector } from "./storage";
import { computeCommitment, generateProof, warmUpZkp } from "./zkp";
import type { FaceApiResult } from "./vendor";
import type { LivenessChallenge } from "./api";

export type FlowStep =
  | "capture"
  | "vault-save"
  | "commitment"
  | "register"
  | "vault-read"
  | "nonce"
  | "liveness"
  | "proof"
  | "verify";

export type FlowHandlers = {
  signal?: AbortSignal;
  onLog?: (message: string, level?: "info" | "success" | "warn" | "error") => void;
  onStep?: (step: FlowStep) => void;
  onCalibrating?: () => void;
  onChallenge?: (challenge: LivenessChallenge, index: number, total: number) => void;
  onChallengeDone?: (challenge: LivenessChallenge, index: number, total: number) => void;
  onFrame?: (detection: FaceApiResult | null) => void;
};

const PASSKEY_HINT_PREFIX = "facein.passkey.";
const USER_ID_PATTERN = /^[A-Za-z0-9_-]{3,24}$/;

function ensureConsent(consent: boolean): void {
  if (!consent) throw new Error("Votre consentement est nécessaire avant toute capture du visage.");
}

function ensureActive(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException("Opération annulée.", "AbortError");
}

export function validateUserId(userId: string): string | null {
  if (!USER_ID_PATTERN.test(userId.trim())) return "3 à 24 caractères : lettres, chiffres, tiret ou tiret bas.";
  return null;
}

export async function registerFlow(
  userId: string,
  video: HTMLVideoElement,
  handlers: FlowHandlers,
  consent: boolean,
): Promise<void> {
  ensureConsent(consent);
  ensureActive(handlers.signal);
  const id = userId.trim();
  handlers.onStep?.("capture");
  const detection = await captureFaceDescriptor(video);
  handlers.onFrame?.(detection);
  ensureActive(handlers.signal);

  handlers.onStep?.("vault-save");
  await saveVector(id, detection.descriptor);
  try {
    handlers.onStep?.("commitment");
    const commitment = await computeCommitment(detection.descriptor);
    ensureActive(handlers.signal);
    handlers.onStep?.("register");
    const response = await registerIdentity(id, commitment, handlers.signal);
    if (!response.success) throw new Error(response.message || "L’inscription a été refusée.");
    handlers.onLog?.("Identité FaceIN enregistrée.", "success");
  } catch (error) {
    try {
      await deleteVector(id);
    } catch (cleanupError) {
      const detail = cleanupError instanceof Error ? cleanupError.message : "erreur inconnue";
      throw new Error(`${error instanceof Error ? error.message : "Échec de l’inscription."} Le vecteur local n’a pas pu être effacé : ${detail}`);
    }
    throw error;
  }
}

function hasPasskeyHint(userId: string): boolean {
  try {
    return window.localStorage.getItem(`${PASSKEY_HINT_PREFIX}${userId}`) === "1";
  } catch {
    throw new Error("Impossible de vérifier la disponibilité de votre passkey sur cet appareil.");
  }
}

function base64UrlToBuffer(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0)).buffer;
}

function bufferToBase64Url(value: ArrayBuffer): string {
  const bytes = new Uint8Array(value);
  let binary = "";
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function getPasskeyAssertion(options: NonNullable<Awaited<ReturnType<typeof requestNonce>>["webauthn"]>) {
  if (!navigator.credentials || !window.PublicKeyCredential) {
    throw new Error("Ce navigateur ne prend pas en charge les passkeys WebAuthn.");
  }
  const credential = await navigator.credentials.get({
    publicKey: {
      challenge: base64UrlToBuffer(options.challenge),
      rpId: options.rpId,
      timeout: options.timeout,
      userVerification: options.userVerification,
      allowCredentials: [],
    },
  });
  if (!(credential instanceof PublicKeyCredential)) throw new Error("La vérification par passkey a été annulée.");
  const response = credential.response as AuthenticatorAssertionResponse;
  return {
    id: credential.id,
    rawId: bufferToBase64Url(credential.rawId),
    type: credential.type,
    response: {
      clientDataJSON: bufferToBase64Url(response.clientDataJSON),
      authenticatorData: bufferToBase64Url(response.authenticatorData),
      signature: bufferToBase64Url(response.signature),
      userHandle: response.userHandle ? bufferToBase64Url(response.userHandle) : null,
    },
    clientExtensionResults: credential.getClientExtensionResults(),
  };
}

export async function authenticateFlow(
  userId: string,
  video: HTMLVideoElement,
  handlers: FlowHandlers,
  consent: boolean,
): Promise<string> {
  ensureConsent(consent);
  ensureActive(handlers.signal);
  const id = userId.trim();

  handlers.onStep?.("vault-read");
  const reference = await getVector(id);
  if (!reference) throw new Error("Aucun visage de référence n’est enregistré sur cet appareil pour ce pseudo.");

  handlers.onStep?.("nonce");
  const nonce = await requestNonce(id, handlers.signal);
  ensureActive(handlers.signal);
  if (!nonce.success || !nonce.nonce) throw new Error("Le service n’a pas fourni de défi de sécurité valide.");

  handlers.onStep?.("liveness");
  const liveness = await runLiveness(video, nonce, handlers);
  ensureActive(handlers.signal);

  handlers.onStep?.("capture");
  const detection = await captureFaceDescriptor(video);
  handlers.onFrame?.(detection);
  const commitment = await computeCommitment(reference);

  handlers.onStep?.("proof");
  await warmUpZkp();
  const { proof, publicSignals } = await generateProof(reference, detection.descriptor, commitment, nonce.nonce);
  ensureActive(handlers.signal);

  const webauthn = hasPasskeyHint(id) ? await getPasskeyAssertion(nonce.webauthn) : null;
  if (nonce.expires_at * 1000 <= Date.now()) throw new Error("Le défi a expiré. Recommencez la connexion.");

  handlers.onStep?.("verify");
  const result = await authenticate(id, nonce.nonce, proof, publicSignals, liveness, webauthn, handlers.signal);
  if (!result.success || !result.authenticated) {
    throw new Error(result.raison_refus || result.reason || result.message || "Authentification refusée par le réseau FaceIN.");
  }
  if (!result.token) throw new Error("Le serveur a validé l’identité sans fournir de jeton de session.");
  handlers.onLog?.("Preuve validée par le réseau FaceIN.", "success");
  return result.token;
}
