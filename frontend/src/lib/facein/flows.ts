/**
 * Parcours d'inscription et de connexion du frontend, alignés sur la pop-up
 * (client_api/js/facein-core.js) : même contrat d'API et même coffre local.
 *
 * Inscription : défis imposés par le serveur (/inscription/preparer), capture
 * multi-images, passkey obligatoire, engagement Poseidon salé, modèle chiffré
 * sauvegardé seulement après l'acceptation du compte.
 * Connexion : passkey (qui déverrouille aussi le modèle), défis du nonce,
 * capture, preuve Groth16 liée au nonce.
 */
import { authenticate, prepareRegistration, registerIdentity, requestNonce } from "./api";
import { captureSingleFace, captureStableDescriptor } from "./camera";
import { runLiveness } from "./liveness";
import { createForRegistration, forgetPasskey, getAssertion } from "./passkey";
import { deleteLocalAccounts, getCleLocale, getRecord, saveModele, type Protection } from "./storage";
import { chiffrer, cleDepuisPrf, dechiffrer, genererCleLocale, octetsAleatoires } from "./template-crypto";
import { computeCommitment, generateProof, genererSel, warmUpZkp } from "./zkp";
import type { FaceApiResult } from "./vendor";
import type { LivenessChallenge } from "./api";

export type FlowStep =
  | "prepare"
  | "capture"
  | "passkey"
  | "commitment"
  | "register"
  | "vault-save"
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

const USER_ID_PATTERN = /^[A-Za-z0-9_-]{3,24}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

export function validateEmail(email: string): string | null {
  const value = email.trim();
  if (value.length > 254 || !EMAIL_PATTERN.test(value)) return "Saisissez une adresse e-mail valide.";
  return null;
}

// Motifs de refus de /api/authenticate (RAISON_COMPTE_* dans api/routes/authenticate.py)
const RAISON_COMPTE_INEXISTANT = "Compte inexistant";
const RAISON_COMPTE_REVOQUE = "Compte révoqué";

/**
 * Efface les comptes locaux d'un compte qui n'existe plus côté serveur (modèle, clé,
 * repère et passkey signalée au gestionnaire), comme effacerComptesLocaux de la pop-up.
 */
async function forgetLocalAccounts(
  criteria: { userId?: string; email?: string },
  rpId: string | undefined,
  handlers: FlowHandlers,
): Promise<{ userId: string; credentialId: string | null; passkeyForgotten: boolean }[]> {
  const deleted = await deleteLocalAccounts(criteria);
  const result = [];
  for (const account of deleted) {
    const passkeyForgotten = await forgetPasskey(account.userId, account.credentialId, rpId || undefined);
    result.push({ ...account, passkeyForgotten });
  }
  if (result.length) {
    handlers.onLog?.(`Ancien compte local effacé (compte supprimé côté serveur) : ${result.map((a) => a.userId).join(", ")}.`, "warn");
  }
  return result;
}

/** Visage pris avant les défis : la capture finale doit être la même personne. */
async function initialFace(video: HTMLVideoElement, handlers: FlowHandlers): Promise<Float32Array> {
  const detection = await captureSingleFace(video);
  if (!detection) throw new Error("Aucun visage détecté. Regardez la caméra dans un endroit bien éclairé.");
  handlers.onFrame?.(detection);
  return detection.descriptor;
}

export async function registerFlow(
  userId: string,
  email: string,
  video: HTMLVideoElement,
  handlers: FlowHandlers,
  consent: boolean,
): Promise<void> {
  ensureConsent(consent);
  ensureActive(handlers.signal);
  const id = userId.trim();
  const problem = validateEmail(email);
  if (problem) throw new Error(problem);
  // Un modèle local portant ce pseudo ou cet e-mail ne bloque pas l'inscription : le
  // compte a pu être supprimé côté serveur. L'API tranche (409 si le compte existe).

  handlers.onStep?.("prepare");
  const preparation = await prepareRegistration(id, handlers.signal);
  ensureActive(handlers.signal);

  handlers.onStep?.("liveness");
  const initial = await initialFace(video, handlers);
  const liveness = await runLiveness(video, preparation, handlers);
  ensureActive(handlers.signal);

  handlers.onStep?.("capture");
  const descriptor = await captureStableDescriptor(video, initial, handlers.onFrame);
  ensureActive(handlers.signal);

  handlers.onStep?.("passkey");
  const prfSalt = octetsAleatoires(32);
  const created = await createForRegistration(preparation.passkey, prfSalt);
  ensureActive(handlers.signal);

  handlers.onStep?.("commitment");
  const sel = genererSel();
  const commitment = await computeCommitment(descriptor, sel);
  let protection: Protection;
  let cle: CryptoKey;
  let cleLocale: CryptoKey | null = null;
  if (created.prfOutput) {
    protection = "prf";
    cle = await cleDepuisPrf(created.prfOutput);
  } else {
    protection = "cle-locale";
    cleLocale = await genererCleLocale();
    cle = cleLocale;
    handlers.onLog?.("Passkey sans extension PRF : modèle chiffré avec une clé locale non extractible.", "warn");
  }
  const chiffre = await chiffrer(cle, id, { vecteur: descriptor, sel });

  handlers.onStep?.("register");
  const response = await registerIdentity(
    { userId: id, email: email.trim(), commitment, nonce: preparation.nonce, liveness, passkey: created.passkey },
    handlers.signal,
  );
  if (!response.success) throw new Error(response.message || "L’inscription a été refusée.");

  // Sauvegarde après l'acceptation du compte : un refus ne laisse rien en local.
  // L'API vient d'accepter ce pseudo et cet e-mail : un modèle local qui les porte
  // appartenait à un compte supprimé, il est remplacé.
  handlers.onStep?.("vault-save");
  await forgetLocalAccounts({ userId: id, email }, preparation.passkey.options.rp?.id, handlers);
  await saveModele(
    id,
    {
      protection,
      chiffre,
      credentialId: created.credentialId,
      email,
      ...(protection === "prf" ? { prfSel: prfSalt } : {}),
    },
    cleLocale,
  );
  handlers.onLog?.("Identité FaceIN enregistrée.", "success");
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
  const record = await getRecord(id);
  if (!record) throw new Error("Aucun visage de référence n’est enregistré sur cet appareil pour ce pseudo.");
  if (record.obsolete || !record.chiffre) {
    throw new Error("Ce compte a été créé avec une ancienne version de FaceIN : supprimez-le puis réinscrivez-vous.");
  }

  handlers.onStep?.("nonce");
  const nonce = await requestNonce(id, handlers.signal);
  ensureActive(handlers.signal);
  if (!nonce.success || !/^[0-9a-f]{64}$/i.test(nonce.nonce ?? "")) {
    throw new Error("Le service n’a pas fourni de défi de sécurité valide.");
  }

  // La passkey prouve la présence de l'appareil et déverrouille le modèle (PRF).
  handlers.onStep?.("passkey");
  const { assertion, prfOutput } = await getAssertion(nonce.webauthn, {
    prfSalt: record.protection === "prf" ? record.prfSel : undefined,
    credentialId: record.credentialId,
  });
  let cle: CryptoKey | null;
  if (record.protection === "prf") {
    if (!prfOutput) throw new Error("Cette passkey n’a pas pu déverrouiller le modèle facial de cet appareil.");
    cle = await cleDepuisPrf(prfOutput);
  } else {
    cle = await getCleLocale(id);
    if (!cle) throw new Error("Clé du modèle facial introuvable sur cet appareil.");
  }
  const reference = await dechiffrer(cle, id, record.chiffre);
  ensureActive(handlers.signal);

  handlers.onStep?.("liveness");
  const initial = await initialFace(video, handlers);
  const liveness = await runLiveness(video, nonce, handlers);
  ensureActive(handlers.signal);

  handlers.onStep?.("capture");
  const descriptor = await captureStableDescriptor(video, initial, handlers.onFrame);
  const commitment = await computeCommitment(reference.vecteur, reference.sel);

  handlers.onStep?.("proof");
  await warmUpZkp();
  const { proof, publicSignals } = await generateProof(reference.vecteur, descriptor, commitment, nonce.nonce, reference.sel);
  ensureActive(handlers.signal);
  if (nonce.expires_at * 1000 <= Date.now()) throw new Error("Le défi a expiré. Recommencez la connexion.");

  handlers.onStep?.("verify");
  const result = await authenticate(id, nonce.nonce, proof, publicSignals, liveness, assertion, handlers.signal);
  if (result.raison_refus === RAISON_COMPTE_INEXISTANT) {
    // Compte supprimé côté serveur : ses données locales bloqueraient une réinscription.
    const deleted = await forgetLocalAccounts({ userId: id }, nonce.webauthn.rpId, handlers);
    const passkeyLeft = deleted.some((account) => account.credentialId && !account.passkeyForgotten);
    throw new Error(
      "Ce compte n’existe plus. Ses données ont été effacées de cet appareil, vous pouvez vous réinscrire." +
      (passkeyLeft ? " Pensez à retirer sa passkey dans les réglages de votre appareil." : ""),
    );
  }
  if (result.raison_refus === RAISON_COMPTE_REVOQUE) {
    throw new Error("Ce compte a été révoqué : il ne permet plus de se connecter. Contactez le support FaceIN.");
  }
  if (!result.success || !result.authenticated) {
    throw new Error(result.raison_refus || result.reason || result.message || "Authentification refusée par le réseau FaceIN.");
  }
  if (!result.token) throw new Error("Le serveur a validé l’identité sans fournir de jeton de session.");
  handlers.onLog?.("Preuve validée par le réseau FaceIN.", "success");
  return result.token;
}
