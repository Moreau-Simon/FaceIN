/**
 * Passkeys WebAuthn, comme la pop-up (client_api/js/passkey.js) :
 *  - création à l'inscription (obligatoire), avec l'extension PRF lorsque
 *    l'authentificateur la prend en charge ;
 *  - assertion à la connexion, liée au nonce par le challenge de l'API.
 * La sortie PRF sert de clé au modèle facial local : elle n'est jamais envoyée
 * au serveur (clientExtensionResults toujours vide dans les requêtes).
 */
import type { NonceResponse, PasskeyRegistration, RegistrationPreparation } from "./api";
import { octetsAleatoires, type Octets } from "./template-crypto";

type ExtensionsPrf = { prf?: { enabled?: boolean; results?: { first?: ArrayBuffer } } };

export function base64UrlToBuffer(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0)).buffer;
}

export function bufferToBase64Url(value: ArrayBuffer | Uint8Array): string {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  let binary = "";
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function ensureWebAuthn(): void {
  if (!navigator.credentials || !window.PublicKeyCredential) {
    throw new Error("Une passkey est nécessaire pour FaceIN : ce navigateur ne prend pas en charge WebAuthn.");
  }
}

function prfOutput(credential: PublicKeyCredential): ArrayBuffer | null {
  return (credential.getClientExtensionResults() as ExtensionsPrf).prf?.results?.first ?? null;
}

function prfEnabled(credential: PublicKeyCredential): boolean {
  const prf = (credential.getClientExtensionResults() as ExtensionsPrf).prf;
  return prf?.enabled === true || Boolean(prf?.results?.first);
}

function extensionsPrf(prfSalt: Octets): AuthenticationExtensionsClientInputs {
  return { prf: { eval: { first: prfSalt } } } as AuthenticationExtensionsClientInputs;
}

/** Assertion WebAuthn ; évalue PRF quand prfSalt est fourni. */
export async function getAssertion(
  options: Pick<NonceResponse["webauthn"], "challenge" | "rpId" | "timeout"> & { userVerification?: UserVerificationRequirement },
  { prfSalt, credentialId }: { prfSalt?: Octets; credentialId?: string } = {},
): Promise<{ assertion: Record<string, unknown>; prfOutput: ArrayBuffer | null }> {
  ensureWebAuthn();
  const credential = await navigator.credentials.get({
    publicKey: {
      challenge: base64UrlToBuffer(options.challenge),
      rpId: options.rpId,
      timeout: options.timeout,
      userVerification: options.userVerification ?? "required",
      allowCredentials: credentialId ? [{ type: "public-key", id: base64UrlToBuffer(credentialId) }] : [],
      ...(prfSalt ? { extensions: extensionsPrf(prfSalt) } : {}),
    },
  });
  if (!(credential instanceof PublicKeyCredential)) throw new Error("La vérification par passkey a été annulée.");
  const response = credential.response as AuthenticatorAssertionResponse;
  return {
    prfOutput: prfOutput(credential),
    assertion: {
      id: credential.id,
      rawId: bufferToBase64Url(credential.rawId),
      type: credential.type,
      response: {
        clientDataJSON: bufferToBase64Url(response.clientDataJSON),
        authenticatorData: bufferToBase64Url(response.authenticatorData),
        signature: bufferToBase64Url(response.signature),
        userHandle: response.userHandle ? bufferToBase64Url(response.userHandle) : null,
      },
      clientExtensionResults: {},
    },
  };
}

/** Crée la passkey du compte pendant l'inscription. */
export async function createForRegistration(
  request: RegistrationPreparation["passkey"],
  prfSalt: Octets,
): Promise<{ passkey: PasskeyRegistration; credentialId: string; prfOutput: ArrayBuffer | null }> {
  ensureWebAuthn();
  const options = request.options;
  const credential = await navigator.credentials.create({
    publicKey: {
      ...options,
      challenge: base64UrlToBuffer(options.challenge),
      user: { ...options.user, id: base64UrlToBuffer(options.user.id) },
      excludeCredentials: (options.excludeCredentials ?? []).map((item) => ({ ...item, id: base64UrlToBuffer(item.id) })),
      extensions: extensionsPrf(prfSalt),
    },
  });
  if (!(credential instanceof PublicKeyCredential)) throw new Error("Création de la passkey annulée.");

  const credentialId = bufferToBase64Url(credential.rawId);
  let sortie = prfOutput(credential);
  if (!sortie && prfEnabled(credential)) {
    // Certains navigateurs n'évaluent PRF qu'à l'authentification : une seconde
    // vérification locale fournit la clé du modèle (challenge local, non envoyé).
    const evaluation = await getAssertion(
      { challenge: bufferToBase64Url(octetsAleatoires(32)), rpId: options.rp.id ?? window.location.hostname, timeout: options.timeout ?? 60_000 },
      { prfSalt, credentialId },
    );
    sortie = evaluation.prfOutput;
  }

  const response = credential.response as AuthenticatorAttestationResponse;
  return {
    credentialId,
    prfOutput: sortie,
    passkey: {
      challenge: request.challenge,
      expires_at: request.expires_at,
      jeton: request.jeton,
      credential: {
        id: credential.id,
        rawId: credentialId,
        type: credential.type,
        response: {
          clientDataJSON: bufferToBase64Url(response.clientDataJSON),
          attestationObject: bufferToBase64Url(response.attestationObject),
          transports: typeof response.getTransports === "function" ? response.getTransports() : [],
        },
        clientExtensionResults: {},
      },
    },
  };
}

/** Repère « passkey associée » posé par la pop-up (client_api/js/passkey.js). */
const PASSKEY_MARKER_PREFIX = "facein.passkey.";

type SignalApi = { signalUnknownCredential?: (options: { rpId: string; credentialId: string }) => Promise<void> };

/**
 * Oublie la passkey d'un compte supprimé, comme PasskeyManager.oublier de la pop-up :
 * retire le repère local et demande au gestionnaire de passkeys de l'effacer
 * (WebAuthn Signal API). Un site ne peut pas supprimer une passkey lui-même ; seul
 * un gestionnaire qui prend ce signal en charge le fait (Chrome et Edge récents).
 * Ne lève jamais d'erreur : le compte est déjà supprimé.
 * @returns true si le gestionnaire a reçu le signal
 */
export async function forgetPasskey(
  userId: string,
  credentialId: string | null | undefined,
  rpId: string = window.location.hostname,
): Promise<boolean> {
  try {
    window.localStorage.removeItem(`${PASSKEY_MARKER_PREFIX}${userId}`);
  } catch {
    /* Stockage local indisponible : rien à effacer. */
  }
  const api = window.PublicKeyCredential as unknown as SignalApi | undefined;
  if (!credentialId || typeof api?.signalUnknownCredential !== "function") return false;
  try {
    await api.signalUnknownCredential({ rpId, credentialId });
    return true;
  } catch {
    return false;
  }
}
