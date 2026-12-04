export type ClientSession = {
  userId: string;
  token: string;
  expiresAt: number;
};

const SESSION_KEY = "facein.client-session";

function tokenExpiry(token: string): number {
  const payload = token.split(".")[1];
  if (!payload) throw new Error("Le jeton de session reçu est invalide.");
  try {
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = JSON.parse(atob(base64 + "=".repeat((4 - base64.length % 4) % 4))) as { exp?: unknown };
    if (typeof decoded.exp !== "number" || !Number.isFinite(decoded.exp)) throw new Error();
    return decoded.exp * 1000;
  } catch {
    throw new Error("Le jeton de session ne contient pas d’expiration valide.");
  }
}

export function createSession(userId: string, token: string): ClientSession {
  if (!token) throw new Error("Le service n’a pas fourni de jeton de session.");
  const session: ClientSession = { userId: userId.trim(), token, expiresAt: tokenExpiry(token) };
  if (session.expiresAt <= Date.now()) throw new Error("Le jeton de session reçu est déjà expiré.");
  try {
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    throw new Error("Impossible de conserver la session sur cet appareil.");
  }
  return session;
}

export function getSession(): ClientSession | null {
  let stored: string | null;
  try {
    stored = window.localStorage.getItem(SESSION_KEY);
  } catch {
    throw new Error("Impossible de lire la session sur cet appareil.");
  }
  if (!stored) return null;

  try {
    const value = JSON.parse(stored) as Partial<ClientSession>;
    if (
      typeof value.userId !== "string" ||
      typeof value.token !== "string" ||
      typeof value.expiresAt !== "number" ||
      value.expiresAt <= Date.now()
    ) {
      clearSession();
      return null;
    }
    return value as ClientSession;
  } catch (error) {
    clearSession();
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

export function clearSession(): void {
  try {
    window.localStorage.removeItem(SESSION_KEY);
  } catch {
    throw new Error("Impossible d’effacer la session de cet appareil.");
  }
}
