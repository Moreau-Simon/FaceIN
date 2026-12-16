/**
 * Chiffrement du modèle facial conservé sur l'appareil (AES-GCM 256).
 * Même format que la pop-up (client_api/js/template-crypto.js) : un compte
 * créé d'un côté reste lisible de l'autre sur la même origine.
 *
 * - "prf" : clé dérivée (HKDF-SHA-256) de la sortie PRF de la passkey ; elle
 *   n'existe qu'après la vérification de l'utilisateur et n'est stockée nulle part.
 * - "cle-locale" : authentificateur sans PRF ; clé AES aléatoire NON
 *   EXTRACTIBLE conservée dans IndexedDB.
 */
const INFO_HKDF = new TextEncoder().encode("FaceIN-modele-facial-v1");
const VERSION = 1;

/** Octets adossés à un ArrayBuffer (exigé par WebCrypto en TypeScript 5.7+). */
export type Octets = Uint8Array<ArrayBuffer>;
export type ModeleChiffre = { iv: Octets; donnees: Octets };
export type ModeleClair = { vecteur: Float64Array; sel: string };

export function octetsAleatoires(taille: number): Octets {
  const octets = new Uint8Array(taille);
  crypto.getRandomValues(octets);
  return octets;
}

export function genererCleLocale(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function cleDepuisPrf(sortiePrf: ArrayBuffer | Uint8Array): Promise<CryptoKey> {
  const brut: Octets = new Uint8Array(sortiePrf); // copie adossée à un ArrayBuffer
  if (brut.byteLength < 32) throw new Error("Sortie PRF de la passkey invalide.");
  const materiau = await crypto.subtle.importKey("raw", brut, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: INFO_HKDF },
    materiau,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function chiffrer(cle: CryptoKey, userId: string, modele: ModeleClair): Promise<ModeleChiffre> {
  if (modele.vecteur.length !== 128) throw new Error("Le modèle facial doit contenir un vecteur de 128 dimensions.");
  if (!/^[0-9]{1,80}$/.test(modele.sel)) throw new Error("Le sel de l'engagement est invalide.");
  const clair = new TextEncoder().encode(JSON.stringify({ v: VERSION, vecteur: Array.from(modele.vecteur), sel: modele.sel }));
  const iv = octetsAleatoires(12);
  const donnees = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(userId) },
    cle,
    clair,
  );
  return { iv, donnees: new Uint8Array(donnees) };
}

export async function dechiffrer(cle: CryptoKey, userId: string, chiffre: ModeleChiffre): Promise<ModeleClair> {
  let clair: ArrayBuffer;
  try {
    clair = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: chiffre.iv, additionalData: new TextEncoder().encode(userId) },
      cle,
      chiffre.donnees,
    );
  } catch {
    throw new Error("Modèle facial illisible : passkey ou appareil différent de l’inscription.");
  }
  const modele = JSON.parse(new TextDecoder().decode(clair)) as { v?: number; vecteur?: number[]; sel?: string };
  if (modele.v !== VERSION || !Array.isArray(modele.vecteur) || modele.vecteur.length !== 128) {
    throw new Error("Format du modèle facial non reconnu.");
  }
  return { vecteur: Float64Array.from(modele.vecteur), sel: String(modele.sel) };
}
