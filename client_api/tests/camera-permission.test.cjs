const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const coreSource = fs.readFileSync(
  path.join(__dirname, "../js/facein-core.js"),
  "utf8",
);
const captureSource = fs.readFileSync(
  path.join(__dirname, "../js/face-capture.js"),
  "utf8",
);

function createCore(events) {
  const sandbox = {
    window: {
      StorageManager: {
        async getUserIdByEmail() {
          events.push("lookup");
          return "existing-user";
        },
      },
      FaceCapture: {
        stop() {
          events.push("stop");
        },
      },
    },
    document: {
      addEventListener() {},
      getElementById(id) {
        return id === "consent-register" ? { checked: true } : null;
      },
    },
    console,
  };
  vm.createContext(sandbox);
  vm.runInContext(coreSource, sandbox);

  const core = sandbox.window.FaceInCore;
  core.validerInscription = () => ({
    email: "person@example.com",
    userId: "person",
  });
  core.setProcessing = () => {};
  core.updateStatus = () => {};
  core.log = () => {};
  core.demarrerCamera = () => {
    events.push("camera");
    return Promise.resolve(true);
  };
  return core;
}

function createCapture({
  secureContext = true,
  embedded = false,
  cameraAllowed = true,
} = {}) {
  let cameraRequests = 0;
  const window = { isSecureContext: secureContext, CONFIG: {} };
  window.self = window;
  window.top = embedded ? {} : window;
  const policy = { allowsFeature: () => cameraAllowed };
  const sandbox = {
    window,
    navigator: {
      mediaDevices: {
        getUserMedia() {
          cameraRequests += 1;
          return new Promise(() => {});
        },
      },
    },
    document: { permissionsPolicy: policy },
    console: { error() {}, log() {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(captureSource, sandbox);
  return { capture: window.FaceCapture, cameraRequests: () => cameraRequests };
}

test("registration requests camera from the click before local async lookup", async () => {
  const events = [];
  await createCore(events).register("person");
  assert.deepEqual(events, ["camera", "lookup", "stop"]);
});

test("insecure origins fail with an HTTPS instruction before requesting camera", async () => {
  const { capture, cameraRequests } = createCapture({ secureContext: false });
  await assert.rejects(capture.init({}), (error) =>
    error.camera && /HTTPS/.test(error.message),
  );
  assert.equal(cameraRequests(), 0);
});

test("embedded clients report when the iframe policy blocks camera", async () => {
  const { capture, cameraRequests } = createCapture({
    embedded: true,
    cameraAllowed: false,
  });
  await assert.rejects(capture.init({}), (error) =>
    error.camera && /allow="camera"/.test(error.message),
  );
  assert.equal(cameraRequests(), 0);
});
