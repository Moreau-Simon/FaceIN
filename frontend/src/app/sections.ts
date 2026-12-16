import { pageUrl, pathSegments, type PageFile } from "./navigation";

/**
 * Sections adressables : /fonctionnement/echanges plutôt que /fonctionnement#echanges.
 *
 * - Un lien vers une section de la page affichée ne recharge pas la page : l'adresse change
 *   (history.pushState) et la page défile jusqu'à la section. Retour et Suivant font de même.
 * - À l'ouverture d'une adresse de section, la page défile jusqu'à elle une fois rendue.
 * - Les anciens liens en #section sont réécrits en /page/section, sauf l'évitement « #main-content »
 *   (un lien d'accessibilité, pas une adresse) et les ancres propres à Connexion (#register, #demo).
 * - Les pages qui dépendent de la section (Démonstration : espace utilisateur ou partenaire)
 *   écoutent l'évènement SECTION_EVENT.
 */
export const SECTION_EVENT = "facein:section";

const KEPT_FRAGMENTS = new Set(["main-content", "register", "demo"]);

/** Anciens noms de section (en anglais) : redirigés vers leur nom français. */
const RENAMED: Record<string, string> = {
  architecture: "qui-fait-quoi",
  privacy: "donnees",
  revocation: "appareil-perdu",
  security: "securite",
  team: "equipe",
  developers: "developpeurs",
  requirements: "prerequis",
  overview: "vue-ensemble",
  resources: "ressources",
  "declare-service": "declarer-le-service",
  redirect: "redirection",
  "verify-token": "verifier-le-jeton",
  "api-contract": "contrat-api",
};

/** Page affichée (premier segment de l'adresse). */
function currentPage(): string {
  return (pathSegments(window.location.pathname)[0] ?? "").replace(/\.html$/, "");
}

/** Section affichée : segment après la page, sinon ancien fragment #section. */
export function currentSection(): string | null {
  const fromPath = pathSegments(window.location.pathname)[1];
  if (fromPath) return decodeURIComponent(fromPath);
  const fragment = window.location.hash.slice(1);
  return fragment && !KEPT_FRAGMENTS.has(fragment) ? fragment : null;
}

/** Adresse d'une section de la page affichée. */
export function sectionUrl(id: string): string {
  return pageUrl(currentPage() as PageFile, id);
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Défile jusqu'à la section ; la page étant parfois rendue en différé, on réessaie un court moment. */
export function scrollToSection(id: string, smooth = true): () => void {
  let frame = 0;
  let tries = 0;
  const attempt = () => {
    const target = document.getElementById(id);
    if (target) {
      target.scrollIntoView({ behavior: smooth && !prefersReducedMotion() ? "smooth" : "instant", block: "start" });
      return;
    }
    if (tries++ < 120) frame = window.requestAnimationFrame(attempt);
  };
  frame = window.requestAnimationFrame(attempt);
  return () => window.cancelAnimationFrame(frame);
}

/** Va à une section de la page affichée, en changeant l'adresse. */
export function goToSection(id: string, { replace = false, scroll = true } = {}) {
  const url = sectionUrl(id) + window.location.search;
  if (replace) window.history.replaceState(null, "", url);
  else if (url !== window.location.pathname + window.location.search) window.history.pushState(null, "", url);
  if (scroll) scrollToSection(id);
  window.dispatchEvent(new CustomEvent(SECTION_EVENT, { detail: id }));
}

/** Installe la gestion des liens de section pour tout le document. Renvoie la fonction de retrait. */
export function installSectionLinks(): () => void {
  // Anciens liens #section ou anciens noms anglais : même section, adresse en /page/section française.
  const legacy = window.location.hash.slice(1);
  const fromPath = pathSegments(window.location.pathname)[1];
  if (legacy && !KEPT_FRAGMENTS.has(legacy) && !legacy.includes("=")) {
    window.history.replaceState(null, "", sectionUrl(RENAMED[legacy] ?? legacy) + window.location.search);
  } else if (fromPath && RENAMED[fromPath]) {
    window.history.replaceState(null, "", sectionUrl(RENAMED[fromPath]) + window.location.search + window.location.hash);
  }

  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element | null)?.closest?.("a[href]");
    if (!(link instanceof HTMLAnchorElement) || link.target === "_blank" || link.hasAttribute("download")) return;
    const raw = link.getAttribute("href") ?? "";
    if (raw.startsWith("#")) {
      const id = raw.slice(1);
      if (!id || KEPT_FRAGMENTS.has(id)) return;
      event.preventDefault();
      goToSection(id);
      return;
    }
    const url = new URL(link.href);
    if (url.origin !== window.location.origin) return;
    const [page, section] = pathSegments(url.pathname);
    if (!section || (page ?? "") !== currentPage()) return;
    event.preventDefault();
    goToSection(decodeURIComponent(section));
  };

  const onPopState = () => {
    const id = currentSection();
    if (id) scrollToSection(id);
    else window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "instant" : "smooth" });
    window.dispatchEvent(new CustomEvent(SECTION_EVENT, { detail: id }));
  };

  document.addEventListener("click", onClick);
  window.addEventListener("popstate", onPopState);
  return () => {
    document.removeEventListener("click", onClick);
    window.removeEventListener("popstate", onPopState);
  };
}
