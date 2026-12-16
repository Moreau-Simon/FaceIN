/**
 * Adresses des pages : un nom français par page, sans extension (/offres, /connexion…).
 * Chaque nom correspond à une entrée HTML du même nom (offres.html…) déclarée dans
 * `vite.config.ts` ; NGINX sert /offres depuis offres.html et redirige les anciennes adresses.
 * Une section d'une page a sa propre adresse : /fonctionnement/echanges (et non plus #echanges).
 * Les URL partent de la base de Vite (« / », ou un sous-dossier au build). Toute URL interne part d'ici.
 */
export const pageFiles = {
  home: "",
  connection: "connexion",
  signup: "inscription",
  demo: "demonstration",
  espace: "espace",
  howItWorks: "fonctionnement",
  integration: "integration",
  pricing: "offres",
  contact: "contact",
  about: "a-propos",
  privacy: "confidentialite",
  terms: "conditions-generales",
  legalNotice: "mentions-legales",
  notFound: "introuvable",
} as const;

export type PageFile = (typeof pageFiles)[keyof typeof pageFiles];

const BASE = import.meta.env.BASE_URL.endsWith("/") ? import.meta.env.BASE_URL : `${import.meta.env.BASE_URL}/`;

/** Construit une URL interne : /offres, ou /fonctionnement/echanges pour une section. */
export function pageUrl(page: PageFile, section?: string): string {
  const path = `${BASE}${page}`;
  return section ? `${path.replace(/\/$/, "")}/${section}` : path;
}

/** Chemin de l'adresse sans la base de Vite, découpé : [page, section]. */
export function pathSegments(pathname: string): string[] {
  const rest = pathname.startsWith(BASE) ? pathname.slice(BASE.length) : pathname.replace(/^\/+/, "");
  return rest.split("/").filter(Boolean);
}

/** Menu principal : tous les onglets ont le même style. */
export const mainNavigation: readonly { label: string; href: string }[] = [
  { label: "Fonctionnement", href: pageUrl(pageFiles.howItWorks) },
  { label: "Démonstration", href: pageUrl(pageFiles.demo) },
  { label: "Intégrer", href: pageUrl(pageFiles.integration) },
  { label: "Offres", href: pageUrl(pageFiles.pricing) },
  { label: "Contact", href: pageUrl(pageFiles.contact) },
];

export const footerGroups = [
  {
    title: "Produit",
    links: [
      ["Fonctionnement", pageUrl(pageFiles.howItWorks)],
      ["Offres", pageUrl(pageFiles.pricing)],
      ["Démonstration", pageUrl(pageFiles.demo, "utilisateur")],
      ["Contact", pageUrl(pageFiles.contact)],
    ],
  },
  {
    title: "Développeurs",
    links: [
      ["Guide d’intégration", pageUrl(pageFiles.integration)],
      ["Redirection FaceIN", pageUrl(pageFiles.integration, "redirection")],
      ["Module Python", pageUrl(pageFiles.integration, "verifier-le-jeton")],
      ["Démo site partenaire", pageUrl(pageFiles.demo, "partenaire")],
    ],
  },
  {
    title: "Légal",
    links: [
      ["À propos", pageUrl(pageFiles.about)],
      ["Confidentialité", pageUrl(pageFiles.privacy)],
      ["CGV", pageUrl(pageFiles.terms)],
      ["Mentions légales", pageUrl(pageFiles.legalNotice)],
    ],
  },
];
