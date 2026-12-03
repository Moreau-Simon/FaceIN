export type ConnectionStatus = "active" | "ended" | "expired" | "refused";

export type ConnectionRecord = {
  id: string;
  userId: string;
  partnerName: string;
  partnerOrigin: string;
  startedAt: number;
  expiresAt: number;
  endedAt?: number;
  refused?: boolean;
  reason?: string;
  example?: boolean;
};

export type PartnerContext = { name: string; origin: string };

export const FACEIN_SPACE: PartnerContext = { name: "FaceIN", origin: "" };
const STORAGE_KEY = "facein.connections";

export function getPartnerContext(): PartnerContext {
  if (!window.opener || window.opener.closed || !document.referrer) return FACEIN_SPACE;
  try {
    const referrer = new URL(document.referrer);
    if (referrer.origin === window.location.origin) return FACEIN_SPACE;
    const allowedOrigins = (import.meta.env.VITE_FACEIN_PARTNER_ORIGINS || "")
      .split(",")
      .map((origin: string) => origin.trim())
      .filter(Boolean);
    if (!allowedOrigins.includes(referrer.origin)) return FACEIN_SPACE;
    return { name: referrer.hostname, origin: referrer.origin };
  } catch {
    return FACEIN_SPACE;
  }
}

function readConnections(): ConnectionRecord[] {
  let stored: string | null;
  try {
    stored = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    throw new Error("Impossible d’accéder à l’historique des connexions.");
  }
  if (!stored) return [];
  const parsed: unknown = JSON.parse(stored);
  if (!Array.isArray(parsed)) throw new Error("L’historique des connexions est invalide.");
  return parsed as ConnectionRecord[];
}

function writeConnections(records: ConnectionRecord[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch {
    throw new Error("Impossible d’enregistrer l’historique des connexions sur cet appareil.");
  }
}

export function recordConnection(
  record: Omit<ConnectionRecord, "id">,
): ConnectionRecord {
  const next = { ...record, id: crypto.randomUUID() };
  const records = readConnections();
  records.unshift(next);
  writeConnections(records.slice(0, 100));
  return next;
}

export function listConnections(userId: string): { records: ConnectionRecord[]; isExample: boolean } {
  return { records: readConnections().filter((record) => record.userId === userId), isExample: false };
}

export function getStatus(record: ConnectionRecord, now = Date.now()): ConnectionStatus {
  if (record.refused) return "refused";
  if (record.endedAt !== undefined) return "ended";
  return record.expiresAt <= now ? "expired" : "active";
}

export function endConnection(id: string): void {
  const records = readConnections();
  const index = records.findIndex((record) => record.id === id);
  if (index >= 0 && !records[index].endedAt && !records[index].refused) {
    records[index] = { ...records[index], endedAt: Date.now() };
    writeConnections(records);
  }
}

export function endAllConnections(userId: string): void {
  const now = Date.now();
  writeConnections(readConnections().map((record) =>
    record.userId === userId && !record.endedAt && !record.refused
      ? { ...record, endedAt: now }
      : record,
  ));
}
