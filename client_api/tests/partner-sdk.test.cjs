const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../js/partner-sdk.js"), "utf8");

const POPUP = "https://facein.example/popup/";
const TOKEN = "x".repeat(40);

// Fenêtre simulée : window.open, écouteurs de messages et fetch enregistrés.
function createWindow(fetchResponse = { status: 200, body: { valid: true, user_id: "alice" } }) {
  const listeners = new Set();
  const popup = { closed: false, focus() {}, close() { this.closed = true; } };
  const win = {
    opened: [],
    requests: [],
    open(url) {
      this.opened.push(url);
      return popup;
    },
    addEventListener(type, fn) {
      if (type === "message") listeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === "message") listeners.delete(fn);
    },
    async fetch(url, init) {
      this.requests.push({ url, init });
      return {
        ok: fetchResponse.status >= 200 && fetchResponse.status < 300,
        status: fetchResponse.status,
        json: async () => fetchResponse.body,
      };
    },
  };
  const sandbox = { window: win, URL, console };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return {
    win,
    popup,
    FaceInPartner: win.FaceInPartner,
    send(event) {
      for (const fn of [...listeners]) fn(event);
    },
    listenerCount: () => listeners.size,
  };
}

function partner(env, options = {}) {
  return new env.FaceInPartner({
    popupUrl: POPUP,
    serviceId: "facein-web",
    verifyUrl: "/api/facein/verify-token",
    ...options,
  });
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test("open() uses the ?service= protocol of the popup", () => {
  const env = createWindow();
  partner(env).open();
  const url = new URL(env.win.opened[0]);
  assert.equal(url.origin + url.pathname, POPUP);
  assert.equal(url.searchParams.get("service"), "facein-web");
  assert.equal(url.searchParams.get("mode"), "login");
});

test("configuration is validated", () => {
  const env = createWindow();
  assert.throws(() => partner(env, { serviceId: "Mon Site" }), /serviceId/);
  assert.throws(() => partner(env, { verifyUrl: "" }), /verifyUrl/);
  assert.throws(() => partner(env, { popupUrl: "http://facein.example/popup/" }), /HTTPS/);
  assert.doesNotThrow(() => partner(env, { popupUrl: "http://localhost/popup/" }));
});

test("messages from another origin, window or service are ignored", async () => {
  const env = createWindow();
  const sdk = partner(env);
  const results = [];
  sdk.listen((r) => results.push(r));
  sdk.open();

  const valid = { type: "FACEIN_AUTH_SUCCESS", token: TOKEN, user_id: "alice", service: "facein-web" };
  env.send({ origin: "https://evil.example", source: env.popup, data: valid });
  env.send({ origin: "https://facein.example", source: {}, data: valid });
  env.send({ origin: "https://facein.example", source: env.popup, data: { ...valid, service: "autre-site" } });
  env.send({ origin: "https://facein.example", source: env.popup, data: { ...valid, token: "court" } });
  env.send({ origin: "https://facein.example", source: env.popup, data: { ...valid, type: "AUTRE" } });
  await flush();

  assert.equal(env.win.requests.length, 0);
  assert.deepEqual(results, []);
});

test("a valid message is verified by the partner backend before the callback", async () => {
  const env = createWindow();
  const sdk = partner(env);
  const results = [];
  sdk.listen((r) => results.push(r));
  sdk.open();

  env.send({
    origin: "https://facein.example",
    source: env.popup,
    data: { type: "FACEIN_AUTH_SUCCESS", token: TOKEN, user_id: "alice", service: "facein-web" },
  });
  await flush();

  assert.equal(env.win.requests.length, 1);
  assert.equal(env.win.requests[0].url, "/api/facein/verify-token");
  assert.deepEqual(JSON.parse(env.win.requests[0].init.body), { token: TOKEN, service_id: "facein-web" });
  assert.equal(results.length, 1);
  assert.equal(results[0].valid, true);
  assert.equal(results[0].user_id, "alice");
  assert.equal(env.popup.closed, true);
});

test("a token refused by FaceIN gives valid=false, a server error calls onError", async () => {
  const refused = createWindow({ status: 401, body: { valid: false } });
  assert.equal((await partner(refused).verify(TOKEN)).valid, false);

  const broken = createWindow({ status: 502, body: {} });
  const sdk = partner(broken);
  const errors = [];
  sdk.listen(() => assert.fail("pas de résultat attendu"), (e) => errors.push(e));
  sdk.open();
  broken.send({
    origin: "https://facein.example",
    source: broken.popup,
    data: { type: "FACEIN_AUTH_SUCCESS", token: TOKEN, user_id: "alice", service: "facein-web" },
  });
  await flush();
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /HTTP 502/);
});

test("listen() returns a function that stops listening", () => {
  const env = createWindow();
  const stop = partner(env).listen(() => {});
  assert.equal(env.listenerCount(), 1);
  stop();
  assert.equal(env.listenerCount(), 0);
});
