// C6 : les artefacts du circuit livrés (pop-up, frontend, nœuds) sont ceux dont
// circuits/build.sh a publié l'empreinte dans client_api/circuit/SHA256SUMS.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const RACINE = path.join(__dirname, "..", "..");
const EMPLACEMENTS = {
  "distance.wasm": ["client_api/circuit", "frontend/public/facein/circuit"],
  "distance.zkey": ["client_api/circuit", "frontend/public/facein/circuit"],
  "verification_key.json": ["nodes/shared"],
};

function empreintes() {
  const texte = fs.readFileSync(path.join(RACINE, "client_api/circuit/SHA256SUMS"), "utf8");
  return Object.fromEntries(
    texte
      .split("\n")
      .filter(Boolean)
      .map((ligne) => {
        const [hash, nom] = ligne.split(/\s+\*?/);
        return [nom, hash];
      }),
  );
}

const sha256 = (fichier) => crypto.createHash("sha256").update(fs.readFileSync(fichier)).digest("hex");

test("SHA256SUMS couvre le prouveur et la clé de vérification", () => {
  assert.deepEqual(Object.keys(empreintes()).sort(), Object.keys(EMPLACEMENTS).sort());
});

for (const [nom, dossiers] of Object.entries(EMPLACEMENTS)) {
  for (const dossier of dossiers) {
    test(`${dossier}/${nom} correspond à l'empreinte publiée`, (t) => {
      const fichier = path.join(RACINE, dossier, nom);
      if (!fs.existsSync(fichier)) {
        t.skip(`${dossier} absent de cette copie du dépôt`);
        return;
      }
      assert.equal(
        sha256(fichier),
        empreintes()[nom],
        `${dossier}/${nom} ne provient pas du build publié : relancer circuits/build.sh`,
      );
    });
  }
}
