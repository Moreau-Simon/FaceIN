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
