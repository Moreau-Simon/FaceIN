// Le site React (frontend/) ne charge aucune bibliothèque depuis un CDN : il
// sert sa copie de client_api/vendor depuis /facein/vendor/, ce qui permet à
// NGINX de lui poser une CSP « script-src 'self' ».
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const DEPOT = path.join(__dirname, "..", "..");
const VENDOR_SITE = path.join(DEPOT, "frontend", "public", "facein", "vendor");
const VENDOR_POPUP = path.join(DEPOT, "client_api", "vendor");
const lire = (...morceaux) => fs.readFileSync(path.join(DEPOT, ...morceaux), "utf8");

function empreintes(dossier) {
  return Object.fromEntries(
    fs
      .readFileSync(path.join(dossier, "SHA384SUMS"), "utf8")
      .trim()
      .split(/\r?\n/)
      .map((ligne) => {
        const [empreinte, fichier] = ligne.split(/\s+/);
        return [fichier, empreinte];
      }),
  );
}

test("chaque fichier de frontend/public/facein/vendor correspond à SHA384SUMS", () => {
  const attendu = empreintes(VENDOR_SITE);
  assert.ok(Object.keys(attendu).length > 0);
  for (const [fichier, empreinte] of Object.entries(attendu)) {
    const octets = fs.readFileSync(path.join(VENDOR_SITE, fichier));
    const calcule = "sha384-" + crypto.createHash("sha384").update(octets).digest("base64");
    assert.equal(calcule, empreinte, fichier);
  }
});

test("les bibliothèques du site sont celles de la pop-up", () => {
  const site = empreintes(VENDOR_SITE);
  const popup = empreintes(VENDOR_POPUP);
  for (const [fichier, empreinte] of Object.entries(site)) {
    assert.equal(empreinte, popup[fichier], fichier);
  }
  // Toutes les bibliothèques de la pop-up (hors polices) sont reprises.
  const attendus = Object.keys(popup).filter((f) => !f.startsWith("fonts/"));
  assert.deepEqual(Object.keys(site).sort(), attendus.sort());
});

test("vendor.ts charge les bibliothèques locales avec leur empreinte", () => {
  const source = lire("frontend", "src", "lib", "facein", "vendor.ts");
  assert.doesNotMatch(source, /https?:\/\//, "URL externe dans vendor.ts");
  const site = empreintes(VENDOR_SITE);
  const scripts = [...source.matchAll(/path: "([^"]+)",\s*integrity: "([^"]+)"/g)];
  assert.equal(scripts.length, 3);
  for (const [, fichier, integrity] of scripts) {
    assert.equal(integrity, site[fichier], fichier);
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

test("aucune ressource externe ni script en ligne dans les pages du site", () => {
  const dossier = path.join(DEPOT, "frontend");
  const pages = fs.readdirSync(dossier).filter((f) => f.endsWith(".html"));
  assert.ok(pages.length > 0);
  for (const page of pages) {
    const html = fs.readFileSync(path.join(dossier, page), "utf8");
    assert.doesNotMatch(html, /<(script|link)[^>]+(src|href)="(https?:)?\/\//i, page);
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, page);
    assert.doesNotMatch(html, /\son[a-z]+="/i, page);
  }
});

test("aucun style en ligne dans les pages du site ni dans le <head> commun", () => {
  // style-src 'self' : une balise <style> ou un attribut style= écrits dans le HTML
  // sont refusés par le navigateur (erreur de console sur chaque page).
  const dossier = path.join(DEPOT, "frontend");
  const fichiers = fs
    .readdirSync(dossier)
    .filter((f) => f.endsWith(".html"))
    .map((f) => path.join(dossier, f));
  fichiers.push(path.join(dossier, "src", "inc", "head.html"));
  for (const fichier of fichiers) {
    const html = fs.readFileSync(fichier, "utf8");
    assert.doesNotMatch(html, /<style[\s>]/i, fichier);
    assert.doesNotMatch(html, /\sstyle="/i, fichier);
  }
});

test("la démo partenaire (8443) n'a aucun script en ligne et reçoit une CSP", () => {
  const html = lire("partner-demo", "index.html");
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i);
  assert.doesNotMatch(html, /\son[a-z]+="/i);
  const conf = lire("nginx", "nginx.conf");
  const debut = conf.indexOf("listen 8443 ssl;");
  const bloc = conf.slice(debut, conf.indexOf("location = / {", debut));
  const csp = /add_header Content-Security-Policy "([^"]+)" always;/.exec(bloc);
  assert.ok(csp, "CSP absente du server 8443");
  assert.match(csp[1], /script-src 'self';/);
  assert.doesNotMatch(csp[1], /'unsafe-inline'|'unsafe-eval'/);
});
