// Modèle facial chiffré (C9) : AES-GCM, clé non extractible, liée au compte.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function charger() {
  const sandbox = { window: { crypto: globalThis.crypto }, TextEncoder, TextDecoder, Float64Array, Uint8Array };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../js/template-crypto.js"), "utf8"), sandbox);
  return sandbox.window.ModeleChiffre;
}

const MODELE = { vecteur: Array.from({ length: 128 }, (_, i) => (i - 64) / 200), sel: "123456789" };

test("le modèle chiffré se relit avec la même clé et le même compte", async () => {
  const m = charger();
  const cle = await m.genererCleLocale();
  const chiffre = await m.chiffrer(cle, "alice", MODELE);
  const texte = Buffer.from(chiffre.donnees).toString("latin1");
  assert.ok(!texte.includes("123456789"), "le sel ne doit pas apparaître en clair");
  const relu = await m.dechiffrer(cle, "alice", chiffre);
  assert.equal(relu.sel, MODELE.sel);
  assert.deepEqual(Array.from(relu.vecteur), MODELE.vecteur);
});

test("la clé locale n'est pas extractible", async () => {
  const m = charger();
  const cle = await m.genererCleLocale();
  assert.equal(cle.extractable, false);
  await assert.rejects(globalThis.crypto.subtle.exportKey("raw", cle));
});

test("autre compte, autre clé ou chiffré altéré : lecture refusée", async () => {
  const m = charger();
  const cle = await m.genererCleLocale();
  const chiffre = await m.chiffrer(cle, "alice", MODELE);
  await assert.rejects(m.dechiffrer(cle, "bob", chiffre), /illisible/);
  await assert.rejects(m.dechiffrer(await m.genererCleLocale(), "alice", chiffre), /illisible/);
  const altere = { iv: chiffre.iv, donnees: Uint8Array.from(chiffre.donnees) };
  altere.donnees[0] ^= 1;
  await assert.rejects(m.dechiffrer(cle, "alice", altere), /illisible/);
});

test("la clé dérivée de la sortie PRF de la passkey est stable et non extractible", async () => {
  const m = charger();
  const sortiePrf = new Uint8Array(32).fill(7);
  const chiffre = await m.chiffrer(await m.cleDepuisPrf(sortiePrf), "alice", MODELE);
  const cle = await m.cleDepuisPrf(sortiePrf.buffer.slice(0));
  assert.equal(cle.extractable, false);
  assert.equal((await m.dechiffrer(cle, "alice", chiffre)).sel, MODELE.sel);
  await assert.rejects(
    m.dechiffrer(await m.cleDepuisPrf(new Uint8Array(32).fill(8)), "alice", chiffre),
    /illisible/,
  );
  await assert.rejects(m.cleDepuisPrf(new Uint8Array(8)), /PRF/);
});
