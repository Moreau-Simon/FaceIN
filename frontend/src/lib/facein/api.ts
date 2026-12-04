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

export function registerIdentity(userId: string, commitment: string, signal?: AbortSignal) {
  return request<{ success: boolean; message: string }>("/register", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ user_id: userId, commitment }),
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
