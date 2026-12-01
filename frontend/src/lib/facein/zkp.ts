import { loadCircomlibJs, loadSnarkJs, type CircomlibPoseidon } from "./vendor";

const SCALE_FACTOR = 10_000;
const DISTANCE_THRESHOLD = 16_000_000;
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
  return Array.from(vector, (value) => String(Math.round(value * SCALE_FACTOR)));
}

export async function computeCommitment(vector: Float32Array | Float64Array | number[]): Promise<string> {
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
  return poseidon.F.toString(poseidon(layerTwo));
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
): Promise<{ proof: Record<string, unknown>; publicSignals: string[] }> {
  const snarkjs = await loadSnarkJs();
  const { nonceHi, nonceLo } = splitNonce(nonce);
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(
    {
      vecteurOriginal: scaleVector(reference),
      vecteurDuJour: scaleVector(current),
      engagementAttendu: commitment,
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
