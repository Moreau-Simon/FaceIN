import { loadCircomlibJs, loadSnarkJs, type CircomlibPoseidon } from "./vendor";

const SCALE_FACTOR = 10_000;
const DISTANCE_THRESHOLD = 16_000_000;
// Plage de chaque composante quantifiée, contrôlée par le circuit (Num2Bits(15)).
const COMPOSANTE_MIN = -16_384;
const COMPOSANTE_MAX = 16_383;
const WASM_PATH = "/facein/circuit/distance.wasm";
const ZKEY_PATH = "/facein/circuit/distance.zkey";

let poseidonPromise: Promise<CircomlibPoseidon> | null = null;

async function getPoseidon(): Promise<CircomlibPoseidon> {
  if (!poseidonPromise) {
    poseidonPromise = loadCircomlibJs()
      .then((circomlib) => circomlib.buildPoseidon())
      .catch((error: unknown) => {
        poseidonPromise = null;
        throw error;
      });
  }
  return poseidonPromise;
}

export async function warmUpZkp(): Promise<void> {
  await Promise.all([loadSnarkJs(), getPoseidon()]);
}

export function scaleVector(vector: Float32Array | Float64Array | number[]): string[] {
  if (vector.length !== 128 || Array.from(vector).some((value) => !Number.isFinite(value))) {
    throw new Error("Le vecteur biométrique doit contenir 128 valeurs finies.");
  }
  return Array.from(vector, (value) => {
    const entier = Math.round(value * SCALE_FACTOR);
    if (entier < COMPOSANTE_MIN || entier > COMPOSANTE_MAX) {
      throw new Error("Descripteur facial hors plage : recommencez la capture.");
    }
    return String(entier);
  });
}

/** Sel privé de l'engagement : 248 bits aléatoires (< ordre du corps BN254). */
export function genererSel(): string {
  const octets = new Uint8Array(31);
  crypto.getRandomValues(octets);
  return BigInt(`0x${Array.from(octets, (o) => o.toString(16).padStart(2, "0")).join("")}`).toString();
}

/**
 * Engagement Poseidon salé, identique au circuit : 8 blocs de 16 composantes,
 * puis 2 blocs de 4, puis Poseidon(h2a, h2b, sel). Sans le sel, connaître le
 * visage ne suffit pas à retrouver ou tester l'engagement publié.
 */
export async function computeCommitment(vector: Float32Array | Float64Array | number[], sel: string): Promise<string> {
  if (!/^[0-9]{1,80}$/.test(sel)) throw new Error("Le sel de l'engagement est requis.");
  const scaled = scaleVector(vector);
  const poseidon = await getPoseidon();
  const toField = (value: string) => {
    const prime = poseidon.F.p;
    const bigint = BigInt(value);
    return ((bigint % prime) + prime) % prime;
  };
  const layerOne: bigint[] = [];
  for (let offset = 0; offset < 128; offset += 16) {
    layerOne.push(poseidon.F.toObject(poseidon(scaled.slice(offset, offset + 16).map(toField))));
  }
  const layerTwo = [
    poseidon.F.toObject(poseidon(layerOne.slice(0, 4))),
    poseidon.F.toObject(poseidon(layerOne.slice(4, 8))),
  ];
  return poseidon.F.toString(poseidon([...layerTwo, BigInt(sel)]));
}

function splitNonce(nonce: string): { nonceHi: string; nonceLo: string } {
  if (!/^[0-9a-f]{64}$/i.test(nonce)) throw new Error("Le nonce de session doit contenir 64 caractères hexadécimaux.");
  return {
    nonceHi: BigInt(`0x${nonce.slice(0, 32)}`).toString(),
    nonceLo: BigInt(`0x${nonce.slice(32)}`).toString(),
  };
}

export async function generateProof(
  reference: Float32Array | Float64Array,
  current: Float32Array | Float64Array,
  commitment: string,
  nonce: string,
  sel: string,
): Promise<{ proof: Record<string, unknown>; publicSignals: string[] }> {
  const snarkjs = await loadSnarkJs();
  const { nonceHi, nonceLo } = splitNonce(nonce);
  const original = scaleVector(reference);
  const courant = scaleVector(current);
  // Même calcul que le circuit : un visage différent est refusé ici avec un
  // message clair, au lieu d'une erreur Circom illisible dans fullProve.
  const distance = original.reduce((somme, valeur, i) => {
    const ecart = BigInt(valeur) - BigInt(courant[i]);
    return somme + ecart * ecart;
  }, 0n);
  if (distance > BigInt(DISTANCE_THRESHOLD)) {
    throw new Error("Visage non reconnu : il ne correspond pas à celui enregistré sur cet appareil.");
  }
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(
    {
      vecteurOriginal: original,
      vecteurDuJour: courant,
      engagementAttendu: commitment,
      sel,
      seuilMax: String(DISTANCE_THRESHOLD),
      nonceHi,
      nonceLo,
    },
    WASM_PATH,
    ZKEY_PATH,
  );
  if (publicSignals.length !== 4) {
    throw new Error(`Le circuit FaceIN chargé est obsolète : 4 signaux publics attendus, ${publicSignals.length} reçus.`);
  }
  return { proof, publicSignals };
}
