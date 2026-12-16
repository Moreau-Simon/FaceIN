import type { AccountConnection, AccountSite } from "./connections";

export type LivenessChallenge =
  | "blink"
  | "turn_left"
  | "turn_right"
  | "smile"
  | "look_up"
  | "look_down";

export type NonceResponse = {
  success: boolean;
  nonce: string;
  expires_at: number;
  defis: LivenessChallenge[];
  defis_jeton: string;
  webauthn: {
    challenge: string;
    rpId: string;
    timeout: number;
    userVerification: UserVerificationRequirement;
  };
};

/** Réponse de POST /inscription/preparer : défis imposés et options de passkey. */
export type RegistrationPreparation = {
  success: boolean;
  nonce: string;
  expires_at: number;
  defis: LivenessChallenge[];
  defis_jeton: string;
  passkey: {
    options: PublicKeyCredentialCreationOptionsJSONLike;
    challenge: string;
    expires_at: number;
    jeton: string;
  };
};

/** Options de création WebAuthn telles que renvoyées en JSON par l'API (base64url). */
export type PublicKeyCredentialCreationOptionsJSONLike = {
  rp: { id?: string; name: string };
  user: { id: string; name: string; displayName: string };
  challenge: string;
  pubKeyCredParams: Array<{ type: "public-key"; alg: number }>;
  timeout?: number;
  excludeCredentials?: Array<{ id: string; type: "public-key"; transports?: AuthenticatorTransport[] }>;
  authenticatorSelection?: AuthenticatorSelectionCriteria;
  attestation?: AttestationConveyancePreference;
};

export type PasskeyRegistration = {
  credential: Record<string, unknown>;
  challenge: string;
  expires_at: number;
  jeton: string;
};

/** Version des conditions acceptées, identique à la pop-up (client_api/js/config.js). */
export const CONSENT_VERSION = "2026-12-05";

export type LivenessReport = {
  expires_at: number;
  jeton: string;
  defis: Array<{ type: LivenessChallenge; debut_ms: number; fin_ms: number }>;
  anti_spoof: {
    score: number;
    texture: number;
    profondeur: number;
    mouvement: number;
    ecran: number;
    frames: number;
    alertes: string[];
  };
};

export type AuthenticateResponse = {
  success: boolean;
  authenticated: boolean;
  token?: string | null;
  reason?: string | null;
  raison_refus?: string | null;
  message: string;
};

const API_BASE_URL = (import.meta.env.VITE_FACEIN_API_URL || "/api").replace(/\/+$/, "");

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: { Accept: "application/json", ...init?.headers },
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new Error("Le service FaceIN est injoignable. Vérifiez votre connexion puis réessayez.");
  }

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const data = body && typeof body === "object" ? body as Record<string, unknown> : {};
    const detail = data.raison_refus ?? data.message ?? data.detail;
    throw new Error(typeof detail === "string" ? detail : `La requête FaceIN a échoué (HTTP ${response.status}).`);
  }
  if (body === null) throw new Error("Le service FaceIN a renvoyé une réponse invalide.");
  return body as T;
}

export function prepareRegistration(userId: string, signal?: AbortSignal) {
  return request<RegistrationPreparation>("/inscription/preparer", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ user_id: userId }),
  });
}

/**
 * Crée le compte : engagement salé, consentement, rapport des défis imposés par
 * /inscription/preparer et passkey. Ni le visage, ni le sel ne sont envoyés.
 */
export function registerIdentity(
  registration: {
    userId: string;
    email: string;
    commitment: string;
    nonce: string;
    liveness: LivenessReport;
    passkey: PasskeyRegistration;
  },
  signal?: AbortSignal,
) {
  return request<{ success: boolean; message: string }>("/register", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      user_id: registration.userId,
      email: registration.email,
      commitment: registration.commitment,
      consentement: true,
      version_consentement: CONSENT_VERSION,
      nonce_inscription: registration.nonce,
      liveness: registration.liveness,
      passkey: registration.passkey,
    }),
  });
}

export function requestNonce(userId: string, signal?: AbortSignal) {
  return request<NonceResponse>(`/nonce/${encodeURIComponent(userId)}`, { signal });
}

export function authenticate(
  userId: string,
  nonce: string,
  proof: Record<string, unknown>,
  publicSignals: string[],
  liveness: LivenessReport,
  webauthn: Record<string, unknown> | null,
  signal?: AbortSignal,
) {
  return request<AuthenticateResponse>("/authenticate", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      user_id: userId,
      nonce,
      proof,
      public_signals: publicSignals,
      liveness,
      webauthn,
    }),
  });
}

/**
 * Droit à l'effacement : révoque l'engagement sur les nœuds puis supprime les
 * données serveur du compte du jeton. Le coffre local est effacé par l'appelant.
 */
export function deleteAccount(token: string, signal?: AbortSignal) {
  return request<{ success: boolean; message: string }>("/compte", {
    method: "DELETE",
    signal,
    headers: { Authorization: `Bearer ${token}` },
  });
}

/** Déconnexion : le jeton est révoqué côté serveur, même avant son expiration. */
export function endSession(token: string, signal?: AbortSignal) {
  return request<{ success: boolean; message: string }>("/session/fin", {
    method: "POST",
    signal,
    headers: { Authorization: `Bearer ${token}` },
  });
}

/** Compte du jeton : identifiant et adresse e-mail déclarée à l'inscription. */
export function getAccount(token: string, signal?: AbortSignal) {
  return request<{ user_id: string; email: string | null }>("/compte", {
    signal,
    headers: { Authorization: `Bearer ${token}` },
  });
}

/** Connexions du compte du jeton (espace FaceIN et sites partenaires). */
export function listAccountConnections(token: string, signal?: AbortSignal) {
  return request<{ connexions: AccountConnection[] }>("/compte/connexions", {
    signal,
    headers: { Authorization: `Bearer ${token}` },
  });
}

/** Sites partenaires liés au compte du jeton. */
export function listAccountSites(token: string, signal?: AbortSignal) {
  return request<{ sites: AccountSite[] }>("/compte/sites", {
    signal,
    headers: { Authorization: `Bearer ${token}` },
  });
}

/** Met fin à une connexion en cours : son jeton est révoqué côté serveur. */
export function endAccountConnection(token: string, id: number, signal?: AbortSignal) {
  return request<{ success: boolean; message: string }>(`/compte/connexions/${encodeURIComponent(String(id))}/fin`, {
    method: "POST",
    signal,
    headers: { Authorization: `Bearer ${token}` },
  });
}

/** Formulaire de contact : le message est lu par l'équipe dans le backoffice. */
export function sendContactMessage(
  message: { nom: string; email: string; message: string; site_web: string },
  signal?: AbortSignal,
) {
  return request<{ success: boolean; message: string }>("/contact", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(message),
  });
}
