/*
 * Connexions du compte, lues depuis l'API (GET /api/compte/connexions) :
 * espace FaceIN et sites partenaires, acceptées ou refusées, sur tous les appareils.
 */

export type ConnectionStatus = "active" | "ended" | "expired" | "refused";

/** Une connexion telle que renvoyée par l'API (dates ISO 8601). */
export type AccountConnection = {
  id: number;
  site: string | null;
  nom: string;
  origine: string | null;
  date: string;
  expire_le: string | null;
  fin_le: string | null;
  statut: ConnectionStatus;
  courante: boolean;
};

/** Site partenaire lié au compte depuis sa première connexion réussie (GET /compte/sites). */
export type AccountSite = {
  site: string;
  nom: string;
  origine: string | null;
  autorise_le: string | null;
  /** « revoque » : accès retiré, le site ne peut plus obtenir de jeton. */
  statut: "actif" | "revoque";
  derniere_connexion: string | null;
};

/** Identifiant de site enregistré pour une connexion à l'espace FaceIN lui-même. */
export const FACEIN_SITE = "facein";

/** Ancien historique local, remplacé par l'API : effacé à l'ouverture de l'espace. */
const LEGACY_STORAGE_KEY = "facein.connections";

export function clearLegacyHistory(): void {
  try {
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    /* Stockage local indisponible : rien à effacer. */
  }
}

export function toMs(value: string | null): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/** Statut à l'instant `now` : une connexion « active » passe à « expired » à son expiration. */
export function getStatus(connection: AccountConnection, now = Date.now()): ConnectionStatus {
  if (connection.statut !== "active") return connection.statut;
  const expiresAt = toMs(connection.expire_le);
  return expiresAt === null || expiresAt <= now ? "expired" : "active";
}

export function isPartner(connection: AccountConnection): boolean {
  return connection.site !== null && connection.site !== FACEIN_SITE;
}
