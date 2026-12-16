// La pop-up biométrique ne charge rien depuis un tiers, et ses bibliothèques
// locales correspondent aux empreintes publiées (vendor/SHA384SUMS).
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const RACINE = path.join(__dirname, "..");
const VENDOR = path.join(RACINE, "vendor");
const lire = (relatif) => fs.readFileSync(path.join(RACINE, relatif), "utf8");

function empreintes() {
  return Object.fromEntries(
    fs
      .readFileSync(path.join(VENDOR, "SHA384SUMS"), "utf8")
      .trim()
      .split(/\r?\n/)
      .map((ligne) => {
        const [empreinte, fichier] = ligne.split(/\s+/);
        return [fichier, empreinte];
      }),
  );
}

test("chaque fichier de vendor/ correspond à SHA384SUMS", () => {
  const attendu = empreintes();
  assert.ok(Object.keys(attendu).length > 0);
  for (const [fichier, empreinte] of Object.entries(attendu)) {
    const octets = fs.readFileSync(path.join(VENDOR, fichier));
    const calcule =
      "sha384-" + crypto.createHash("sha384").update(octets).digest("base64");
    assert.equal(calcule, empreinte, fichier);
  }
});

test("les attributs integrity de index.html reprennent SHA384SUMS", () => {
  const attendu = empreintes();
  const html = lire("index.html");
  const scripts = [...html.matchAll(/<script src="vendor\/([^"?]+)"\s+integrity="([^"]+)"/g)];
  assert.equal(scripts.length, 3);
  for (const [, fichier, integrity] of scripts) {
    assert.equal(integrity, attendu[fichier], fichier);
  }
});

test("aucune ressource externe ni code en ligne dans la pop-up", () => {
  for (const page of ["index.html", "preview.html"]) {
    const html = lire(page);
    assert.doesNotMatch(html, /<(script|link)[^>]+(src|href)="(https?:)?\/\//i, page);
    // La CSP n'autorise ni script ni style en ligne.
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, page);
    assert.doesNotMatch(html, /<style[\s>]/i, page);
    assert.doesNotMatch(html, /\son[a-z]+="/i, page);
  }
  assert.doesNotMatch(lire("css/style.css"), /url\(["']?(https?:)?\/\//i);
  const config = lire("js/config.js");
  assert.doesNotMatch(config, /https?:\/\//);
});

test("NGINX pose une CSP stricte sur /popup/", () => {
  const conf = fs.readFileSync(
    path.join(RACINE, "..", "nginx", "nginx.conf"),
    "utf8",
  );
  const bloc = conf.slice(conf.indexOf("location /popup/ {"));
  const csp = /Content-Security-Policy "([^"]+)"/.exec(bloc.slice(0, bloc.indexOf("}")));
  assert.ok(csp, "CSP absente de location /popup/");
  const directives = csp[1];
  assert.match(directives, /script-src 'self' 'wasm-unsafe-eval';/);
  assert.match(directives, /frame-ancestors 'none'/);
  assert.doesNotMatch(directives, /'unsafe-inline'|'unsafe-eval'|https?:/);
});
