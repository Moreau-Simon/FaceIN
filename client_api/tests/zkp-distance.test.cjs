// Distance contrôlée en JS avant la preuve, et messages de refus lisibles.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function chargerZkp(appels) {
  const sandbox = {
    window: {
      CONFIG: { SCALE_FACTOR: 10000, DISTANCE_THRESHOLD: 16000000 },
      snarkjs: {
        groth16: {
          async fullProve() {
            appels.push("fullProve");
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
    zkp.generateProof(reference, autre, "1", 16000000, NONCE),
    (err) => err.code === "DISTANCE_TROP_GRANDE",
  );
  assert.deepEqual(appels, []);
});

test("des visages proches lancent la preuve", async () => {
  const appels = [];
  const zkp = chargerZkp(appels);
  const reference = new Array(128).fill(0);
  const proche = new Array(128).fill(0.01); // distance 0.11 < seuil 0.40
  await zkp.generateProof(reference, proche, "1", 16000000, NONCE);
  assert.deepEqual(appels, ["fullProve"]);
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
