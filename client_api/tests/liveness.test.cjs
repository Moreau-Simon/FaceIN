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

test("the client draws three distinct challenges from the six supported gestures", () => {
  const module = createLivenessModule();
  const pool = Array.from(module.DEFIS_DISPONIBLES);
  const draw = Array.from(module.tirerDefisLocaux());

  assert.equal(pool.length, 6);
  assert.equal(draw.length, 3);
  assert.equal(new Set(draw).size, 3);
  assert.ok(draw.every((challenge) => pool.includes(challenge)));
  assert.ok(
    draw.some((challenge) =>
      ["turn_left", "turn_right", "look_up", "look_down"].includes(challenge),
    ),
  );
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
