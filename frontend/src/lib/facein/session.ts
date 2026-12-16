import { endSession } from "./api";

export type ClientSession = {
  userId: string;
  token: string;
  expiresAt: number;
};

/*
 * Jeton de session conservé dans sessionStorage : propre à l'onglet et effacé à
 * sa fermeture (au lieu de localStorage, qui le gardait jusqu'à expiration et
 * le partageait entre onglets). Il expire de toute façon au bout d'une heure
 * et il est révoqué côté serveur à la déconnexion (POST /api/session/fin).
 */
const SESSION_KEY = "facein.client-session";

// Les versions précédentes le gardaient dans localStorage : on l'efface.
try {
  window.localStorage.removeItem(SESSION_KEY);
} catch {
  // Stockage indisponible : rien à nettoyer.
}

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
    window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    throw new Error("Impossible de conserver la session sur cet appareil.");
  }
  return session;
}

export function getSession(): ClientSession | null {
  let stored: string | null;
  try {
    stored = window.sessionStorage.getItem(SESSION_KEY);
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
    window.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    throw new Error("Impossible d’effacer la session de cet appareil.");
  }
}

/**
 * Termine la session : révocation du jeton par le serveur, puis effacement
 * local. Renvoie false si le serveur n'a pas pu être joint (le jeton expirera
 * alors seul, au plus tard une heure après la connexion).
 */
export async function endCurrentSession(): Promise<boolean> {
  const session = getSession();
  if (!session) return true;
  let revoked = true;
  try {
    await endSession(session.token);
  } catch {
    revoked = false;
  }
  clearSession();
  return revoked;
}
