/**
 * Coffre local : base FaceInDB version 2, même format que la pop-up
 * (client_api/js/storage.js). Le modèle facial n'y est jamais en clair :
 *  - vectors : {userId, format: 2, protection, chiffre, prfSel?, credentialId?, email?} ;
 *  - cles : clés AES non extractibles des comptes protégés par "cle-locale".
 * Un enregistrement de la version 1 (vecteur en clair) est signalé obsolète.
 */
import type { ModeleChiffre, Octets } from "./template-crypto";

export type Protection = "prf" | "cle-locale";

export type FaceRecord = {
  userId: string;
  format?: number;
  protection?: Protection;
  chiffre?: ModeleChiffre;
  prfSel?: Octets;
  credentialId?: string;
  email?: string;
  dateEnregistrement: string;
  obsolete?: boolean;
};

const DATABASE = "FaceInDB";
const VERSION = 2;
const STORE = "vectors";
const STORE_CLES = "cles";
let databasePromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;
  if (!("indexedDB" in window)) return Promise.reject(new Error("Le stockage local sécurisé n’est pas disponible dans ce navigateur."));

  databasePromise = new Promise((resolve, reject) => {
    const opening = indexedDB.open(DATABASE, VERSION);
    opening.onupgradeneeded = () => {
      const database = opening.result;
      if (!database.objectStoreNames.contains(STORE)) database.createObjectStore(STORE, { keyPath: "userId" });
      if (!database.objectStoreNames.contains(STORE_CLES)) database.createObjectStore(STORE_CLES, { keyPath: "userId" });
    };
    opening.onsuccess = () => {
      const database = opening.result;
      database.onversionchange = () => {
        database.close();
        databasePromise = null;
      };
      resolve(database);
    };
    opening.onerror = () => {
      databasePromise = null;
      reject(new Error(`Impossible d’ouvrir le coffre local : ${opening.error?.message ?? "erreur IndexedDB"}.`));
    };
    opening.onblocked = () => reject(new Error("Le coffre local est utilisé par un autre onglet. Fermez-le puis réessayez."));
  });
  return databasePromise;
}

function validUserId(userId: string): string {
  const id = userId.trim();
  if (!/^[A-Za-z0-9_-]{3,24}$/.test(id)) throw new Error("Identifiant utilisateur invalide.");
  return id;
}

/** Enregistre le modèle chiffré ; refuse d'écraser un compte local existant. */
export async function saveModele(
  userId: string,
  modele: { protection: Protection; chiffre: ModeleChiffre; prfSel?: Octets; credentialId?: string; email?: string },
  cleLocale: CryptoKey | null,
): Promise<void> {
  const id = validUserId(userId);
  if (modele.protection === "cle-locale" && !cleLocale) throw new Error("Clé locale manquante pour le modèle facial.");
  const database = await openDatabase();
  const record: FaceRecord = {
    userId: id,
    format: 2,
    protection: modele.protection,
    chiffre: modele.chiffre,
    dateEnregistrement: new Date().toISOString(),
  };
  if (modele.prfSel) record.prfSel = modele.prfSel;
  if (modele.credentialId) record.credentialId = modele.credentialId;
  const email = (modele.email ?? "").trim().toLowerCase();
  if (email) record.email = email;

  await new Promise<void>((resolve, reject) => {
    const stores = cleLocale ? [STORE, STORE_CLES] : [STORE];
    const transaction = database.transaction(stores, "readwrite");
    transaction.objectStore(STORE).add(record);
    if (cleLocale) transaction.objectStore(STORE_CLES).put({ userId: id, cle: cleLocale });
    transaction.oncomplete = () => resolve();
    transaction.onerror = transaction.onabort = () => {
      const erreur = transaction.error;
      reject(new Error(erreur?.name === "ConstraintError"
        ? "Un compte avec cet identifiant existe déjà sur cet appareil."
        : `Impossible de sauvegarder le coffre local : ${erreur?.message ?? "erreur IndexedDB"}.`));
    };
  });
}

export async function getRecord(userId: string): Promise<FaceRecord | null> {
  const id = validUserId(userId);
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = database.transaction(STORE, "readonly").objectStore(STORE).get(id);
    request.onsuccess = () => {
      const record = request.result as FaceRecord | undefined;
      if (!record) return resolve(null);
      resolve(record.format === 2 ? record : { ...record, obsolete: true });
    };
    request.onerror = () => reject(new Error(`Impossible de lire le coffre local : ${request.error?.message ?? "erreur IndexedDB"}.`));
  });
}

export async function getCleLocale(userId: string): Promise<CryptoKey | null> {
  const id = validUserId(userId);
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = database.transaction(STORE_CLES, "readonly").objectStore(STORE_CLES).get(id);
    request.onsuccess = () => resolve((request.result as { cle?: CryptoKey } | undefined)?.cle ?? null);
    request.onerror = () => reject(new Error(`Impossible de lire la clé locale : ${request.error?.message ?? "erreur IndexedDB"}.`));
  });
}

/** Efface le modèle et la clé locale d'un compte. */
export async function deleteRecord(userId: string): Promise<void> {
  const id = validUserId(userId);
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction([STORE, STORE_CLES], "readwrite");
    transaction.objectStore(STORE).delete(id);
    transaction.objectStore(STORE_CLES).delete(id);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(new Error(`Impossible d’effacer le coffre local : ${transaction.error?.message ?? "erreur IndexedDB"}.`));
    transaction.onabort = () => reject(new Error("L’effacement du coffre local a été annulé."));
  });
}

/**
 * Efface les comptes locaux portant cet identifiant OU cette adresse e-mail, comme
 * StorageManager.supprimerComptesLocaux de la pop-up. Appelé seulement quand l'API
 * a confirmé que ces comptes n'existent plus côté serveur.
 * @returns les comptes effacés, pour retirer aussi leur passkey
 */
export async function deleteLocalAccounts(
  { userId = "", email = "" }: { userId?: string; email?: string },
): Promise<{ userId: string; credentialId: string | null }[]> {
  const id = userId.trim();
  const address = email.trim().toLowerCase();
  if (!id && !address) return [];
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const deleted: { userId: string; credentialId: string | null }[] = [];
    const transaction = database.transaction([STORE, STORE_CLES], "readwrite");
    const vectors = transaction.objectStore(STORE);
    const reading = vectors.getAll();
    reading.onsuccess = () => {
      for (const record of reading.result as FaceRecord[]) {
        const sameId = Boolean(id) && record.userId === id;
        const sameEmail = Boolean(address) && (record.email ?? "").trim().toLowerCase() === address;
        if (!sameId && !sameEmail) continue;
        vectors.delete(record.userId);
        transaction.objectStore(STORE_CLES).delete(record.userId);
        deleted.push({ userId: record.userId, credentialId: record.credentialId ?? null });
      }
    };
    transaction.oncomplete = () => resolve(deleted);
    transaction.onerror = () => reject(new Error(`Impossible d’effacer le coffre local : ${transaction.error?.message ?? "erreur IndexedDB"}.`));
    transaction.onabort = () => reject(new Error("L’effacement du coffre local a été annulé."));
  });
}
