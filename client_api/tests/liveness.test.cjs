const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "../js/liveness.js"),
  "utf8",
);

function createLivenessModule() {
  const sandbox = { window: { CONFIG: { FACE_MESH_FPS: 12 } }, console };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  const module = sandbox.window.LivenessModule;
  return Object.assign(Object.create(Object.getPrototypeOf(module)), module);
}

async function runYawSequence(yaws, direction) {
  const module = createLivenessModule();
  module._framesPendant = async (_video, _duration, validate) => {
    for (const yaw of yaws) {
      if (validate({ pose: { yaw, pitch: 0 } })) return true;
    }
    return false;
  };
  return module._testerYaw(null, { yaw: 0, pitch: 0 }, direction);
}

test("yaw noise does not satisfy a turn challenge", async () => {
  assert.equal(await runYawSequence([0.01, -0.02, 0.03, -0.01, 0.02], 1), false);
});

test("the client supports the six gestures the server can draw", () => {
  // Les défis sont toujours tirés par l'API (connexion et inscription) :
  // le client doit savoir exécuter chacun d'eux (api/services/liveness.py).
  const module = createLivenessModule();
  assert.deepEqual(Array.from(module.DEFIS_DISPONIBLES).sort(), [
    "blink", "look_down", "look_up", "smile", "turn_left", "turn_right",
  ]);
});

test("turning without returning to face does not satisfy the challenge", async () => {
  assert.equal(await runYawSequence([0.08, 0.08, 0.08, 0.08], 1), false);
});

test("left and right challenges require a stable turn and return to face", async () => {
  const left = await runYawSequence(
    [0.08, 0.08, 0.08, 0.08, 0.04, 0.02, 0.01],
    1,
  );
  const right = await runYawSequence(
    [-0.08, -0.08, -0.08, -0.08, -0.04, -0.02, -0.01],
    -1,
  );
  assert.equal(left, true);
  assert.equal(right, true);
});

function serverConstant(name) {
  const python = fs.readFileSync(
    path.join(__dirname, "../../api/services/liveness.py"),
    "utf8",
  );
  const match = python.match(new RegExp(`^${name}\\s*=\\s*([0-9_]+)`, "m"));
  assert.ok(match, `${name} absent de api/services/liveness.py`);
  return Number(match[1].replaceAll("_", ""));
}

test("challenge durations stay inside the server limits", () => {
  // Le serveur refuse un défi plus court que DUREE_MIN_DEFI_MS ou plus long
  // que DUREE_MAX_DEFI_MS : le client doit rester strictement dans ces bornes.
  const module = createLivenessModule();
  assert.ok(module.DUREE_MIN_DEFI_MS > serverConstant("DUREE_MIN_DEFI_MS"));
  assert.equal(module.DUREE_MAX_DEFI_MS, serverConstant("DUREE_MAX_DEFI_MS"));

  // Même contrainte pour le test de vie du site React.
  const site = fs.readFileSync(
    path.join(__dirname, "../../frontend/src/lib/facein/liveness.ts"),
    "utf8",
  );
  const minimum = site.match(/^const MIN_CHALLENGE_MS = ([0-9_]+);/m);
  const maximum = site.match(/^const MAX_CHALLENGE_MS = ([0-9_]+);/m);
  assert.ok(minimum && maximum, "bornes absentes de frontend/src/lib/facein/liveness.ts");
  assert.ok(Number(minimum[1].replaceAll("_", "")) > serverConstant("DUREE_MIN_DEFI_MS"));
  assert.ok(Number(maximum[1].replaceAll("_", "")) <= serverConstant("DUREE_MAX_DEFI_MS"));
});

test("a gesture already held at the start is not validated before the minimum duration", async () => {
  const module = createLivenessModule();
  module._detecter = async () => ({ visage: true });
  module._plausible = () => true;
  module._continuiteOk = () => true;
  module._afficherMesures = () => {};
  module._attendre = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const start = Date.now();
  // Validateur vrai dès la première frame : geste déjà réalisé au départ.
  const result = await module._framesPendant(null, module.DUREE_MAX_DEFI_MS, () => true);
  assert.equal(result, true);
  assert.ok(
    Date.now() - start >= module.DUREE_MIN_DEFI_MS,
    `défi validé en ${Date.now() - start} ms`,
  );
});
