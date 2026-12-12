// Inscription : défis et passkey tirés par le serveur, modèle facial chiffré
// sauvegardé seulement après l'acceptation du compte par l'API, qui seule décide
// si un ancien compte local est orphelin, et aucune donnée secrète envoyée au serveur.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const lire = (fichier) => fs.readFileSync(path.join(__dirname, "../js", fichier), "utf8");

const PREPARATION = {
  success: true,
  nonce: "ab".repeat(32),
  expires_at: 1900000000,
  defis: ["blink", "turn_left", "smile"],
  defis_jeton: "cd".repeat(32),
  passkey: { options: { rp: { id: "localhost" } }, challenge: "c".repeat(43), expires_at: 1900000000, jeton: "ef".repeat(32) },
};

function createCore({ events, statusHttp = 200, comptesLocaux = [], corps = [], sortiePrf = null, sauvegardes = [], oublis = [] }) {
  const statuts = [];
  const sandbox = {
    window: {
      crypto: globalThis.crypto,
      CONFIG: { API_BASE_URL: "/api", CONSENT_VERSION: "2026-12-05" },
      StorageManager: {
        async supprimerComptesLocaux({ userId, email }) {
          events.push(`purge:${userId}:${email}`);
          return comptesLocaux.filter((c) => c.userId === userId || c.email === email)
            .map(({ userId: id, credentialId }) => ({ userId: id, credentialId }));
        },
        async saveModele(userId, modele, cleLocale) {
          events.push("save");
          sauvegardes.push({ userId, modele, cleLocale });
          return true;
        },
      },
      FaceCapture: {
        dernierRapportLiveness: [{ type: "blink", debut_ms: 1, fin_ms: 500 }],
        stop() {
          events.push("stop");
        },
        async captureDescriptor({ defis }) {
          events.push(`capture:${defis.join(",")}`);
          return new Float64Array(128).fill(0.01);
        },
      },
      PasskeyManager: {
        _memoriser() {},
        async oublier(userId, credentialId, rpId) {
          oublis.push({ userId, credentialId, rpId });
          return true;
        },
        async creerPourInscription(demande, prfSel) {
          events.push("passkey");
          assert.equal(demande.jeton, PREPARATION.passkey.jeton);
          assert.equal(prfSel.length, 32);
          return {
            credentialId: "cred-1",
            sortiePrf,
            passkey: { credential: { id: "cred-1" }, challenge: demande.challenge, expires_at: demande.expires_at, jeton: demande.jeton },
          };
        },
      },
      ZkpEngine: {
        scaleVector: (v) => Array.from(v, () => "100"),
        genererSel: () => "777",
        async computeCommitment(_v, sel) {
          events.push(`commitment:${sel}`);
          return "123";
        },
      },
      LivenessModule: { dernierRapportAntiSpoof: { score: 0.9, frames: 40 } },
    },
    document: {
      addEventListener() {},
      getElementById(id) {
        return id === "consent-register" ? { checked: true } : null;
      },
    },
    async fetch(url, options = {}) {
      const corpsRequete = options.body ? JSON.parse(options.body) : null;
      if (url.endsWith("/inscription/preparer")) {
        events.push("preparer");
        return { ok: true, status: 200, json: async () => PREPARATION, text: async () => "" };
      }
      events.push("register");
      if (corpsRequete) corps.push(corpsRequete);
      return {
        ok: statusHttp >= 200 && statusHttp < 300,
        status: statusHttp,
        async json() {
          return statusHttp === 409 ? { detail: "Un compte existe déjà" } : { success: true };
        },
        async text() {
          return "";
        },
      };
    },
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Float64Array,
    console: { error() {}, log() {}, warn() {} },
    // register() bascule sur l'onglet Connexion après 1,5 s : sans DOM dans le
    // bac à sable, on neutralise cette bascule plutôt que de l'exécuter.
    setTimeout: () => 0,
  };
  vm.createContext(sandbox);
  vm.runInContext(lire("template-crypto.js"), sandbox);
  vm.runInContext(lire("facein-core.js"), sandbox);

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

test("ordre : défis du serveur, capture, passkey, engagement, compte, puis sauvegarde", async () => {
  const events = [];
  const { core, statuts } = createCore({ events });
  await core.register();
  assert.deepEqual(events, [
    "preparer",
    "capture:blink,turn_left,smile",
    "passkey",
    "commitment:777",
    "register",
    "purge:person:person@example.com",
    "save",
  ]);
  assert.match(statuts.at(-1).msg, /Compte créé/);
});

test("un refus de l'API (409) ne laisse aucun modèle local", async () => {
  const events = [];
  const { core, statuts } = createCore({ events, statusHttp: 409 });
  await core.register();
  assert.ok(events.includes("register"));
  assert.ok(!events.includes("save"), `aucune sauvegarde attendue : ${events.join(", ")}`);
  assert.equal(statuts.at(-1).erreur, true);
  assert.match(statuts.at(-1).msg, /existe déjà/);
});

test("un compte local encore actif côté serveur (409) n'est jamais effacé", async () => {
  const events = [];
  const oublis = [];
  const comptesLocaux = [{ userId: "person", email: "person@example.com", credentialId: "ancienne" }];
  const { core } = createCore({ events, statusHttp: 409, comptesLocaux, oublis });
  await core.register();
  assert.ok(!events.some((e) => e.startsWith("purge")), `aucun effacement attendu : ${events.join(", ")}`);
  assert.equal(oublis.length, 0);
});

test("un compte local supprimé côté serveur est remplacé, sa passkey oubliée", async () => {
  const events = [];
  const oublis = [];
  const comptesLocaux = [
    { userId: "person", email: "ancien@example.com", credentialId: "ancienne" },
    // Même e-mail sous un autre pseudo : orphelin aussi, sinon deux comptes
    // locaux porteraient cette adresse et la connexion serait bloquée.
    { userId: "ancien-pseudo", email: "person@example.com", credentialId: "autre" },
  ];
  const { core, statuts } = createCore({ events, comptesLocaux, oublis });
  await core.register();
  assert.ok(events.indexOf("register") < events.indexOf("purge:person:person@example.com"));
  assert.ok(events.indexOf("purge:person:person@example.com") < events.indexOf("save"));
  assert.deepEqual(oublis.map((o) => o.credentialId), ["ancienne", "autre"]);
  assert.equal(oublis[0].rpId, "localhost");
  assert.match(statuts.at(-1).msg, /Compte créé/);
});

test("l'inscription transmet consentement, défis et passkey, jamais le modèle ni le sel", async () => {
  const events = [];
  const corps = [];
  const { core } = createCore({ events, corps });
  await core.register();
  assert.equal(corps.length, 1);
  const envoye = corps[0];
  assert.equal(envoye.consentement, true);
  assert.equal(envoye.version_consentement, "2026-12-05");
  assert.equal(envoye.nonce_inscription, PREPARATION.nonce);
  assert.equal(envoye.liveness.jeton, PREPARATION.defis_jeton);
  assert.equal(envoye.passkey.jeton, PREPARATION.passkey.jeton);
  assert.equal(envoye.commitment, "123");
  const texte = JSON.stringify(envoye);
  assert.ok(!texte.includes("777"), "le sel ne doit jamais être envoyé");
  assert.ok(!("vecteur" in envoye) && !("descriptor" in envoye));
});

test("sans PRF, le modèle est chiffré avec une clé locale non extractible", async () => {
  const sauvegardes = [];
  const { core } = createCore({ events: [], sauvegardes });
  await core.register();
  const { modele, cleLocale } = sauvegardes[0];
  assert.equal(modele.protection, "cle-locale");
  assert.equal(cleLocale.extractable, false);
  assert.equal(modele.credentialId, "cred-1");
  const relu = await globalThis.crypto.subtle.decrypt(
    { name: "AES-GCM", iv: modele.chiffre.iv, additionalData: new TextEncoder().encode("person") },
    cleLocale,
    modele.chiffre.donnees,
  );
  assert.equal(JSON.parse(new TextDecoder().decode(relu)).sel, "777");
});

test("avec PRF, aucune clé n'est stockée : elle vient de la passkey", async () => {
  const sauvegardes = [];
  const { core } = createCore({ events: [], sauvegardes, sortiePrf: new Uint8Array(32).fill(3).buffer });
  await core.register();
  const { modele, cleLocale } = sauvegardes[0];
  assert.equal(modele.protection, "prf");
  assert.equal(cleLocale, null);
  assert.equal(modele.prfSel.length, 32);
});
