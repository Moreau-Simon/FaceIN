import { useSyncExternalStore } from "react";

/**
 * Connexions jouées dans l'espace utilisateur, reprises dans le journal du tableau de bord partenaire.
 * Seules les connexions qui atteignent FaceIN y figurent : un échec sur l'appareil
 * (visage non reconnu) n'est jamais transmis, ni à FaceIN ni au site.
 * Mémoire de la page uniquement : rien n'est stocké.
 */
export type ActivityEntry = {
  id: number;
  at: Date;
  user: string;
  accepted: boolean;
  reason: string;
  durationMs: number;
};

let entries: ActivityEntry[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

export function recordActivity(entry: Omit<ActivityEntry, "id" | "at">) {
  entries = [{ ...entry, id: nextId++, at: new Date() }, ...entries].slice(0, 12);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const getSnapshot = () => entries;

export function useActivity() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
