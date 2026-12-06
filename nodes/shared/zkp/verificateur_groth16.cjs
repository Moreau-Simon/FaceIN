// Vérificateur Groth16 persistant (audit C11).
//
// Lancer « snarkjs groth16 verify » démarre Node, charge snarkjs et construit la
// courbe BN254 à chaque preuve, soit l'essentiel du coût, quatre fois par
// connexion (API + 3 nœuds). Ce processus reste démarré : snarkjs et la courbe
// sont chargés une fois, les clés de vérification sont mises en cache.
//
// Protocole : une requête JSON par ligne sur stdin
//   {"id": 1, "vk": "/chemin/verification_key.json", "proof": {...}, "public": [...]}
// et une réponse par ligne sur stdout
//   {"id": 1, "ok": true}  ou  {"id": 1, "ok": false, "erreur": "..."}
// Toute erreur donne ok=false : une preuve n'est jamais acceptée par défaut.
"use strict";

const fs = require("fs");
const path = require("path");
const readline = require("readline");

function chargerSnarkjs() {
  const candidats = [
    process.env.SNARKJS_MODULE,
    "snarkjs",
    path.join(__dirname, "..", "..", "..", "circuits", "node_modules", "snarkjs"),
    "/usr/lib/node_modules/snarkjs",
    "/usr/local/lib/node_modules/snarkjs",
  ].filter(Boolean);
  for (const candidat of candidats) {
    try {
      return require(candidat);
    } catch (e) {
      // candidat suivant
    }
  }
  process.stderr.write("snarkjs introuvable (SNARKJS_MODULE)\n");
  process.exit(2);
}

const snarkjs = chargerSnarkjs();
const cles = new Map();

function cle(chemin) {
  const stat = fs.statSync(chemin);
  const enCache = cles.get(chemin);
  if (enCache && enCache.mtimeMs === stat.mtimeMs) return enCache.vk;
  const vk = JSON.parse(fs.readFileSync(chemin, "utf8"));
  cles.set(chemin, { vk, mtimeMs: stat.mtimeMs });
  return vk;
}

function repondre(reponse) {
  process.stdout.write(JSON.stringify(reponse) + "\n");
}

// Traitement en série : une réponse par requête, dans l'ordre.
let file = Promise.resolve();
readline.createInterface({ input: process.stdin }).on("line", (ligne) => {
  file = file.then(async () => {
    let id = null;
    try {
      const requete = JSON.parse(ligne);
      id = requete.id;
      const ok = await snarkjs.groth16.verify(cle(requete.vk), requete.public, requete.proof);
      repondre({ id, ok: ok === true });
    } catch (e) {
      repondre({ id, ok: false, erreur: String((e && e.message) || e).slice(0, 300) });
    }
  });
});
process.stdin.on("end", () => file.then(() => process.exit(0)));
repondre({ id: null, pret: true });
