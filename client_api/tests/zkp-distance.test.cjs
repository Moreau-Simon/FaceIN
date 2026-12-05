// Distance contrôlée en JS avant la preuve, et messages de refus lisibles.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function chargerZkp(appels, config = { SCALE_FACTOR: 10000, DISTANCE_THRESHOLD: 16000000 }) {
  const sandbox = {
    window: {
      CONFIG: config,
      snarkjs: {
        groth16: {
          async fullProve(entrees) {
            appels.push(entrees.sel ? { sel: entrees.sel } : "fullProve");
            return { proof: {}, publicSignals: [] };
          },
        },
      },
    },
    console: { log() {}, warn() {}, error() {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, "../js/zkp-engine.js"), "utf8"),
    sandbox,
  );
  return sandbox.window.ZkpEngine;
}

const NONCE = "ab".repeat(32);

test("des visages trop éloignés sont refusés avant fullProve", async () => {
  const appels = [];
  const zkp = chargerZkp(appels);
  const reference = new Array(128).fill(0);
  const autre = new Array(128).fill(0.1); // distance 1.13 > seuil 0.40
  await assert.rejects(
    zkp.generateProof(reference, autre, "1", 16000000, NONCE, "5"),
    (err) => err.code === "DISTANCE_TROP_GRANDE",
  );
  assert.deepEqual(appels, []);
});

test("des visages proches lancent la preuve", async () => {
  const appels = [];
  const zkp = chargerZkp(appels);
  const reference = new Array(128).fill(0);
  const proche = new Array(128).fill(0.01); // distance 0.11 < seuil 0.40
  await zkp.generateProof(reference, proche, "1", 16000000, NONCE, "5");
  assert.equal(appels.length, 1);
});

test("le sel est transmis au circuit, le nonce et le seuil sont exigés", async () => {
  const appels = [];
  const zkp = chargerZkp(appels);
  const reference = new Array(128).fill(0);
  await zkp.generateProof(reference, reference, "1", 16000000, NONCE, "42");
  assert.equal(appels.at(-1).sel, "42");

  await assert.rejects(zkp.generateProof(reference, reference, "1", 16000000, "ab".repeat(31), "42"), /64 caractères/);
  await assert.rejects(zkp.generateProof(reference, reference, "1", 16000000, undefined, "42"), /nonce/i);

  const sansSeuil = chargerZkp([], { SCALE_FACTOR: 10000 });
  await assert.rejects(sansSeuil.generateProof(reference, reference, "1", undefined, NONCE, "42"), /Seuil/);
});

test("une composante hors de la plage du circuit est refusée", () => {
  const zkp = chargerZkp([]);
  const vecteur = new Array(128).fill(0);
  vecteur[3] = 1.7; // 17000 > 16383
  assert.throws(() => zkp.scaleVector(vecteur), /hors plage/);
});

test("l'engagement salé est identique à celui du circuit", async () => {
  // Valeur calculée par circomlibjs (circuits/node_modules) et acceptée par le
  // témoin du circuit compilé (circuits/build/distance_js/distance.wasm).
  const sandbox = {
    window: { CONFIG: { SCALE_FACTOR: 10000 } },
    console: { log() {}, warn() {}, error() {} },
    setTimeout,
    // Le bundle navigateur référence ces objets au chargement (non utilisés par Poseidon).
    Worker: class {},
    navigator: { hardwareConcurrency: 1 },
    crypto: globalThis.crypto,
    btoa,
    atob,
  };
  vm.createContext(sandbox);
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, "../vendor/circomlibjs/circomlibjs-poseidon.min.js"), "utf8"),
    sandbox,
  );
  sandbox.window.circomlibjs = sandbox.circomlibjs;
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../js/zkp-engine.js"), "utf8"), sandbox);
  const zkp = sandbox.window.ZkpEngine;
  const vecteur = Array.from({ length: 128 }, (_, i) => String((i % 7) * 1000 - 3000));
  const engagement = await zkp.computeCommitment(vecteur, "123456789012345678901234567890");
  assert.equal(
    engagement,
    "2247050433904654440046372069519237095215276494795251883400420199777821619305",
  );
  await assert.rejects(zkp.computeCommitment(vecteur), /sel/);
});

test("un nonce expiré produit une consigne de recommencer", () => {
  const sandbox = {
    window: {},
    document: { addEventListener() {}, getElementById: () => null },
    console,
  };
  vm.createContext(sandbox);
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, "../js/facein-core.js"), "utf8"),
    sandbox,
  );
  const core = sandbox.window.FaceInCore;
  assert.match(core.messageRefus("nonce invalide ou expiré"), /Recommencez/);
  assert.equal(core.messageRefus("Accès service refusé"), "Accès service refusé");
});
