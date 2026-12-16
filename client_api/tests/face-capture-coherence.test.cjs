// Capture multi-images (C3) : moyenne de la série, cohérence avec le début des défis.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function charger() {
  const sandbox = { window: {}, console: { log() {}, warn() {}, error() {} }, Float32Array, setTimeout };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../js/face-capture.js"), "utf8"), sandbox);
  return sandbox.window.FaceCapture;
}

const base = Array.from({ length: 128 }, (_, i) => Math.sin(i) / 10);
const decale = (delta) => base.map((x, i) => x + (i % 2 ? delta : -delta));

test("une série cohérente donne sa moyenne", () => {
  const fc = charger();
  const serie = [decale(0.005), decale(-0.005), decale(0.002), decale(-0.002), decale(0)];
  const moyenne = fc.verifierCoherence(base, serie);
  assert.equal(moyenne.length, 128);
  assert.ok(fc.distance(moyenne, base) < 1e-6);
});

test("une série trop courte (visage perdu) est refusée", () => {
  const fc = charger();
  assert.throws(() => fc.verifierCoherence(base, [base, base]), /Visage perdu/);
});

test("une image d'un autre visage dans la série est refusée", () => {
  const fc = charger();
  const autre = base.map((x) => -x);
  assert.throws(() => fc.verifierCoherence(null, [base, base, base, base, autre]), /instable/);
});

test("un visage différent de celui des défis est refusé", () => {
  const fc = charger();
  const autre = base.map((x, i) => x + (i < 64 ? 0.06 : -0.06)); // distance 0,68
  assert.throws(() => fc.verifierCoherence(autre, [base, base, base, base, base]), /défis/);
});
