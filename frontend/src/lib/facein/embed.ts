/*
 * Intégration du client biométrique FaceIN (client_api/, servi sur /popup/) dans une page du site.
 *
 * Le contenu n'est pas recopié : la carte (markup de /popup/index.html), sa feuille de style et
 * ses scripts sont lus à l'exécution sur la même origine. Le site et le client restent ainsi
 * identiques, et un correctif du client s'applique aux deux.
 *
 * - Markup : la carte <main class="auth-card"> de la page du client, insérée sans son id.
 * - Styles : la feuille du client est limitée au conteneur avec @scope ; html, body et :root
 *   deviennent :scope, et les styles du site sont neutralisés à l'intérieur (all: revert).
 *   Elle est adoptée par le document (CSSStyleSheet construite) : la CSP du site (style-src 'self')
 *   refuserait une balise <style> injectée.
 * - Scripts : chargés dans l'ordre de la page du client (avec leur empreinte integrity), puis
 *   les chemins relatifs de window.CONFIG sont résolus vers /popup/ et le client est démarré.
 */

export const CLIENT_BASE_URL: string = new URL(import.meta.env.VITE_FACEIN_CLIENT_URL || "/popup/", window.location.origin).href;

type ClientWindow = Window & {
  CONFIG?: Record<string, unknown>;
  FACEIN_INTEGRE?: boolean;
  FACEIN_ONGLET_INITIAL?: "register" | "auth";
  FaceInCore?: { init: () => Promise<void>; switchTab: (tab: "register" | "auth") => void };
};

/* ---------- Feuille de style : portée limitée au conteneur ---------- */

/** Découpe une feuille en blocs de premier niveau { prelude, body } (commentaires retirés). */
function splitBlocks(css: string): { prelude: string; body: string }[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const blocks: { prelude: string; body: string }[] = [];
  let depth = 0;
  let start = 0;
  let open = -1;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === "{") {
      if (depth === 0) open = index;
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        blocks.push({ prelude: source.slice(start, open).trim(), body: source.slice(open + 1, index) });
        start = index + 1;
      }
    }
  }
  return blocks;
}

/** Sépare une liste de sélecteurs sur les virgules de premier niveau (hors parenthèses). */
function splitSelectors(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of list) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function scopeSelectors(prelude: string): string {
  return splitSelectors(prelude)
    .map((selector) => selector.replace(/^(?:html|body|:root)(?=$|[\s.:#[>+~])/, ":scope"))
    .join(", ");
}

/** Règles (et @media) du client, sélecteurs racine ramenés au conteneur. */
function scopeRules(css: string): string {
  return splitBlocks(css)
    .map(({ prelude, body }) =>
      prelude.startsWith("@") ? `${prelude} {${scopeRules(body)}}` : `${scopeSelectors(prelude)} {${body}}`,
    )
    .join("\n");
}

/** Feuille du client limitée à `scopeSelector`, URL relatives résolues depuis `cssUrl`. */
export function scopeClientStylesheet(css: string, cssUrl: string, scopeSelector: string): string {
  const absolute = css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (match, quote: string, path: string) =>
    path.startsWith("data:") ? match : `url(${quote}${new URL(path, cssUrl).href}${quote})`,
  );
  const global: string[] = [];
  const scoped: string[] = [];
  for (const { prelude, body } of splitBlocks(absolute)) {
    if (/^@(?:font-face|keyframes|-webkit-keyframes)\b/.test(prelude)) global.push(`${prelude} {${body}}`);
    else scoped.push(prelude.startsWith("@") ? `${prelude} {${scopeRules(body)}}` : `${scopeSelectors(prelude)} {${body}}`);
  }
  return [
    ...global,
    `@scope (${scopeSelector}) {`,
    // Les styles du site ne s'appliquent pas dans la carte (le SVG garde ses attributs).
    ":where(:scope, :scope *:not(svg, svg *)) { all: revert; }",
    ...scoped,
    // Le corps de la page du client devient un simple conteneur dans la page du site.
    // Son centrage (justify-items) ne doit pas suivre : la carte prendrait la largeur de son
    // contenu et changerait de taille à chaque message.
    ":scope { min-height: 0; display: block; padding: 0; background: transparent; justify-items: normal; }",
    ":scope > .auth-card { width: 100%; }",
    "}",
  ].join("\n");
}

/* ---------- Chargement ---------- */

let clientLoading: Promise<void> | null = null;

function loadScript(src: string, integrity: string | null): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = false;
    if (integrity) {
      script.integrity = integrity;
      script.crossOrigin = "anonymous";
    }
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Chargement impossible : ${src}`));
    document.body.appendChild(script);
  });
}

/**
 * Active l'onglet demandé dans le markup de la carte, avant son affichage : la page du
 * client ouvre « Inscription » par défaut, et le client ne prend la main qu'une fois ses
 * scripts chargés (plusieurs secondes). Mêmes classes et attributs que FaceInCore.switchTab.
 */
function presetTab(card: Element, tab: "register" | "auth") {
  for (const button of Array.from(card.querySelectorAll<HTMLElement>(".tab-button[data-tab]"))) {
    const active = button.dataset.tab === tab;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", active ? "true" : "false");
    button.tabIndex = active ? 0 : -1;
  }
  for (const panel of Array.from(card.querySelectorAll(".tab-content"))) {
    panel.classList.toggle("active", panel.id === `tab-${tab}`);
  }
}

/** Résout les chemins relatifs de window.CONFIG (./models, ./circuit…) vers le dossier du client. */
function resolveConfigPaths(config: Record<string, unknown>) {
  for (const [key, value] of Object.entries(config)) {
    if (typeof value === "string" && value.startsWith("./")) config[key] = new URL(value, CLIENT_BASE_URL).href;
  }
}

/**
 * Insère le client FaceIN dans `container` puis le démarre.
 * `scopeClass` est la classe du conteneur à laquelle la feuille du client est limitée.
 * Un seul client par page : un second appel renvoie le même chargement.
 */
export function mountFaceinClient(container: HTMLElement, scopeClass: string, initialTab: "register" | "auth"): Promise<void> {
  if (clientLoading) return clientLoading;
  clientLoading = (async () => {
    const pageResponse = await fetch(CLIENT_BASE_URL, { cache: "no-cache" });
    if (!pageResponse.ok) throw new Error(`Client FaceIN indisponible (HTTP ${pageResponse.status}).`);
    const page = new DOMParser().parseFromString(await pageResponse.text(), "text/html");
    const card = page.querySelector("main.auth-card");
    if (!card) throw new Error("Client FaceIN incomplet : carte introuvable.");
    presetTab(card, initialTab);

    const linkHref = page.querySelector<HTMLLinkElement>('link[rel="stylesheet"]')?.getAttribute("href");
    const styleUrl = new URL(linkHref ?? "css/style.css", CLIENT_BASE_URL).href;
    const cssResponse = await fetch(styleUrl, { cache: "no-cache" });
    if (!cssResponse.ok) throw new Error(`Styles du client FaceIN indisponibles (HTTP ${cssResponse.status}).`);
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(scopeClientStylesheet(await cssResponse.text(), styleUrl, `.${scopeClass}`));
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];

    // La carte garde ses classes et attributs ; seul l'id « main » est retiré (la page a déjà son <main>).
    const section = document.createElement("section");
    for (const attribute of Array.from(card.attributes)) {
      if (attribute.name !== "id") section.setAttribute(attribute.name, attribute.value);
    }
    section.innerHTML = card.innerHTML;
    container.replaceChildren(section);
    document.documentElement.classList.add("js");

    const clientWindow = window as ClientWindow;
    // Le client sait qu'il est intégré au site : après la connexion, le site ouvre Mon espace.
    clientWindow.FACEIN_INTEGRE = true;
    // Onglet déjà affiché : le client le garde à son démarrage (consigne comprise).
    clientWindow.FACEIN_ONGLET_INITIAL = initialTab;
    for (const script of Array.from(page.querySelectorAll<HTMLScriptElement>("body script[src]"))) {
      const src = new URL(script.getAttribute("src") ?? "", CLIENT_BASE_URL).href;
      await loadScript(src, script.getAttribute("integrity"));
      // Juste après config.js : les modules suivants lisent ces chemins dès leur chargement.
      if (/\/config\.js(?:\?|$)/.test(src) && clientWindow.CONFIG) resolveConfigPaths(clientWindow.CONFIG);
    }
    if (!clientWindow.FaceInCore) throw new Error("Client FaceIN incomplet : orchestrateur absent.");
    await clientWindow.FaceInCore.init();
    if (initialTab === "auth") clientWindow.FaceInCore.switchTab("auth");
  })();
  clientLoading.catch(() => {
    clientLoading = null;
  });
  return clientLoading;
}

/** Ouvre l'onglet Inscription ou Connexion du client déjà chargé. */
export function showClientTab(tab: "register" | "auth") {
  (window as ClientWindow).FaceInCore?.switchTab(tab);
}
