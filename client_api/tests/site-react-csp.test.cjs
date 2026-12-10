// Le site React (frontend/) ne charge aucune ressource depuis un tiers, ce qui
// permet à NGINX de lui poser une CSP stricte (« script-src 'self' »).
//
// Le parcours biométrique du site (src/features/connection, inactif) charge
// ses bibliothèques depuis /facein/vendor/ : une copie de client_api/vendor à
// ajouter dans frontend/public/facein/vendor le jour où il est activé (voir
// client_api/vendor/README.md).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const DEPOT = path.join(__dirname, "..", "..");
const lire = (...morceaux) => fs.readFileSync(path.join(DEPOT, ...morceaux), "utf8");

function empreintesPopup() {
  return Object.fromEntries(
    lire("client_api", "vendor", "SHA384SUMS")
      .trim()
      .split(/\r?\n/)
      .map((ligne) => {
        const [empreinte, fichier] = ligne.split(/\s+/);
        return [fichier, empreinte];
      }),
  );
}

test("vendor.ts reprend les empreintes des bibliothèques de la pop-up", () => {
  const source = lire("frontend", "src", "lib", "facein", "vendor.ts");
  const attendu = empreintesPopup();
  const scripts = [...source.matchAll(/path: "([^"]+)",\s*integrity: "([^"]+)"/g)];
  assert.equal(scripts.length, 3);
  for (const [, fichier, integrity] of scripts) {
    assert.equal(integrity, attendu[fichier], fichier);
  }
});

test("aucun module de frontend/src/lib ne charge de ressource externe", () => {
  const dossier = path.join(DEPOT, "frontend", "src", "lib");
  const fichiers = fs.readdirSync(dossier, { recursive: true }).filter((f) => /\.tsx?$/.test(f));
  assert.ok(fichiers.length > 0);
  for (const fichier of fichiers) {
    const source = fs.readFileSync(path.join(dossier, fichier), "utf8");
    assert.doesNotMatch(source, /https?:\/\//, fichier);
  }
});

test("aucune ressource externe dans les pages HTML du site", () => {
  const dossier = path.join(DEPOT, "frontend");
  const pages = fs.readdirSync(dossier).filter((f) => f.endsWith(".html"));
  assert.ok(pages.length > 0);
  for (const page of pages) {
    const html = fs.readFileSync(path.join(dossier, page), "utf8");
    assert.doesNotMatch(html, /<(script|link)[^>]+(src|href)="(https?:)?\/\//i, page);
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, page);
  }
});

test("NGINX pose une CSP stricte sur le site React (server 443)", () => {
  const conf = lire("nginx", "nginx.conf");
  const debut = conf.indexOf("listen 443 ssl;");
  const bloc = conf.slice(debut, conf.indexOf("location = /healthz", debut));
  const csp = /add_header Content-Security-Policy "([^"]+)" always;/.exec(bloc);
  assert.ok(csp, "CSP absente du server 443");
  const directives = csp[1];
  assert.match(directives, /script-src 'self' 'wasm-unsafe-eval';/);
  assert.match(directives, /connect-src 'self';/);
  assert.match(directives, /object-src 'none'/);
  assert.doesNotMatch(directives, /'unsafe-inline'|'unsafe-eval'|https?:|\*/);
});
