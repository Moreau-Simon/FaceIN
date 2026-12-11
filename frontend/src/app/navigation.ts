/**
 * Adresses des pages : un nom français par page, sans extension (/offres, /connexion…).
 * Chaque nom correspond à une entrée HTML du même nom (offres.html…) déclarée dans
 * `vite.config.ts` ; NGINX sert /offres depuis offres.html et redirige les anciennes adresses.
 * Liens relatifs : le site fonctionne aussi publié dans un sous-dossier. Toute URL interne part d'ici.
 */
export const pageFiles = {
  home: "./",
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
} as const;

export type PageFile = (typeof pageFiles)[keyof typeof pageFiles];

/** Construit une URL interne, avec ancre optionnelle. */
export function pageUrl(page: PageFile, hash?: string): string {
  return hash ? `${page}#${hash}` : page;
}

/** Menu principal. `highlight` : onglet mis en avant (pastille et couleur). */
export const mainNavigation: readonly { label: string; href: string; highlight?: boolean }[] = [
  { label: "Fonctionnement", href: pageUrl(pageFiles.howItWorks) },
  { label: "Démonstration", href: pageUrl(pageFiles.demo), highlight: true },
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
      ["Ressources d’intégration", pageUrl(pageFiles.integration, "resources")],
      ["Démonstration", pageUrl(pageFiles.demo, "utilisateur")],
    ],
  },
  {
    title: "Développeurs",
    links: [
      ["Guide d’intégration", pageUrl(pageFiles.integration)],
      ["Redirection FaceIN", pageUrl(pageFiles.integration, "redirect")],
      ["Module Python", pageUrl(pageFiles.integration, "verify-token")],
      ["Démo site partenaire", pageUrl(pageFiles.demo, "partenaire")],
      ["Connexion", pageUrl(pageFiles.connection)],
    ],
  },
  {
    title: "Projet",
    links: [
      ["À propos", pageUrl(pageFiles.about, "projet")],
      ["L’équipe", pageUrl(pageFiles.about, "equipe")],
      ["Contact", pageUrl(pageFiles.contact)],
    ],
  },
  {
    title: "Légal",
    links: [
      ["Confidentialité", pageUrl(pageFiles.privacy)],
      ["CGV", pageUrl(pageFiles.terms)],
      ["Mentions légales", pageUrl(pageFiles.legalNotice)],
    ],
  },
];
