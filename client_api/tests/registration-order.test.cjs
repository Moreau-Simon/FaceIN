// Inscription : le vecteur n'est sauvegardé localement qu'après l'acceptation
// du compte par l'API, et jamais par-dessus un compte local existant.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const coreSource = fs.readFileSync(
  path.join(__dirname, "../js/facein-core.js"),
  "utf8",
);

function createCore({ events, statusHttp = 200, vecteurLocalExistant = false, corps = [] }) {
  const statuts = [];
  const sandbox = {
    window: {
      CONFIG: { API_BASE_URL: "/api", LIVENESS_ON_REGISTER: false, CONSENT_VERSION: "2026-12-05" },
      StorageManager: {
        async getUserIdByEmail() {
          events.push("lookup-email");
          return null;
        },
        async hasVector() {
          events.push("lookup-id");
          return vecteurLocalExistant;
        },
        async saveVector() {
          events.push("save");
          return true;
        },
      },
      FaceCapture: {
        stop() {
          events.push("stop");
        },
        async captureDescriptor() {
          events.push("capture");
          return new Float64Array(128);
        },
      },
      ZkpEngine: {
        scaleVector: (v) => Array.from(v, () => "0"),
        async computeCommitment() {
          events.push("commitment");
          return "123";
        },
      },
      LivenessModule: { tirerDefisLocaux: () => [] },
    },
    document: {
      addEventListener() {},
      getElementById(id) {
        return id === "consent-register" ? { checked: true } : null;
      },
    },
    async fetch(_url, options = {}) {
      events.push("register");
      if (options.body) corps.push(JSON.parse(options.body));
      return {
        ok: statusHttp >= 200 && statusHttp < 300,
        status: statusHttp,
        async json() {
          return statusHttp === 409 ? { message: "Un compte existe déjà" } : { success: true };
        },
        async text() {
          return "";
        },
      };
    },
    console: { error() {}, log() {}, warn() {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(coreSource, sandbox);

  const core = sandbox.window.FaceInCore;
  core.validerInscription = () => ({ email: "person@example.com", userId: "person" });
  core.setProcessing = () => {};
  core.updateStatus = (msg, erreur) => statuts.push({ msg, erreur });
  core.log = () => {};
  core.afficherCalibrage = () => {};
  core.afficherDefi = () => {};
  core.gererErreurCamera = () => false;
  core.demarrerCamera = () => Promise.resolve(true);
  return { core, statuts };
}

test("le vecteur est sauvegardé après l'acceptation du compte par l'API", async () => {
  const events = [];
  const { core, statuts } = createCore({ events });
  await core.register();
  assert.ok(events.includes("save"), "le vecteur doit être sauvegardé");
  assert.ok(
    events.indexOf("register") < events.indexOf("save"),
    `ordre attendu register puis save, obtenu : ${events.join(", ")}`,
  );
  assert.match(statuts.at(-1).msg, /Inscription réussie/);
});

test("un refus de l'API (409) ne laisse aucun vecteur local", async () => {
  const events = [];
  const { core, statuts } = createCore({ events, statusHttp: 409 });
  await core.register();
  assert.ok(events.includes("register"));
  assert.ok(!events.includes("save"), `aucune sauvegarde attendue : ${events.join(", ")}`);
  assert.equal(statuts.at(-1).erreur, true);
});

test("un identifiant déjà présent sur l'appareil arrête l'inscription avant la capture", async () => {
  const events = [];
  const { core, statuts } = createCore({ events, vecteurLocalExistant: true });
  await core.register();
  assert.ok(!events.includes("capture"));
  assert.ok(!events.includes("register"));
  assert.ok(!events.includes("save"));
  assert.match(statuts.at(-1).msg, /identifiant est déjà utilisé/);
});

test("l'inscription transmet le consentement et sa version", async () => {
  const events = [];
  const corps = [];
  const { core } = createCore({ events, corps });
  await core.register();
  assert.equal(corps.length, 1);
  assert.equal(corps[0].consentement, true);
  assert.equal(corps[0].version_consentement, "2026-12-05");
});
