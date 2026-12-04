export type FaceRecord = {
  userId: string;
  vector: Float64Array;
  dateEnregistrement: string;
};

const DATABASE = "FaceInDB";
const STORE = "vectors";
let databasePromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;
  if (!("indexedDB" in window)) return Promise.reject(new Error("Le stockage local sécurisé n’est pas disponible dans ce navigateur."));

  databasePromise = new Promise((resolve, reject) => {
    const opening = indexedDB.open(DATABASE, 1);
    opening.onupgradeneeded = () => {
      const database = opening.result;
      if (!database.objectStoreNames.contains(STORE)) database.createObjectStore(STORE, { keyPath: "userId" });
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

export async function saveVector(userId: string, vector: Float32Array | Float64Array | number[]) {
  const id = validUserId(userId);
  if (vector.length !== 128 || Array.from(vector).some((value) => !Number.isFinite(value))) {
    throw new Error("Le descripteur facial local doit contenir 128 valeurs finies.");
  }
  const database = await openDatabase();
  const record: FaceRecord = {
    userId: id,
    vector: new Float64Array(vector),
    dateEnregistrement: new Date().toISOString(),
  };
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE, "readwrite");
    transaction.objectStore(STORE).put(record);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(new Error(`Impossible de sauvegarder le coffre local : ${transaction.error?.message ?? "erreur IndexedDB"}.`));
    transaction.onabort = () => reject(new Error("La sauvegarde du coffre local a été annulée."));
  });
}

export async function getRecord(userId: string): Promise<FaceRecord | null> {
  const id = validUserId(userId);
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = database.transaction(STORE, "readonly").objectStore(STORE).get(id);
    request.onsuccess = () => {
      const record = request.result as FaceRecord | undefined;
      if (!record || !record.vector) return resolve(null);
      const vector = record.vector instanceof Float64Array ? record.vector : new Float64Array(record.vector);
      if (vector.length !== 128) return reject(new Error("Le descripteur du coffre local est invalide."));
      resolve({ ...record, vector });
    };
    request.onerror = () => reject(new Error(`Impossible de lire le coffre local : ${request.error?.message ?? "erreur IndexedDB"}.`));
  });
}

export async function getVector(userId: string): Promise<Float64Array | null> {
  return (await getRecord(userId))?.vector ?? null;
}

export async function deleteVector(userId: string): Promise<void> {
  const id = validUserId(userId);
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE, "readwrite");
    transaction.objectStore(STORE).delete(id);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(new Error(`Impossible d’effacer le coffre local : ${transaction.error?.message ?? "erreur IndexedDB"}.`));
    transaction.onabort = () => reject(new Error("L’effacement du coffre local a été annulé."));
  });
}
