import { lazy } from "react";
import type { ComponentType } from "react";
import { CommentCaMarchePage } from "../pages/CommentCaMarchePage";
import { IntegrationPage } from "../pages/IntegrationPage";
import { HomePage } from "../pages/HomePage";
import { PricingPage } from "../pages/PricingPage";
import { ContactPage } from "../pages/ContactPage";
import { AboutPage, LegalNoticePage, PrivacyPage, TermsPage } from "../pages/FooterPages";
import { pageFiles } from "./navigation";

/** Page Démo chargée à la demande : son code (simulation, console) ne pèse pas sur les autres pages. */
const DemoPage = lazy(() => import("../pages/DemoPage").then((module) => ({ default: module.DemoPage })));
/** Parcours biométrique (caméra, test de vie, preuve ZKP) et espace connecté, chargés à la demande. */
const ConnectionPage = lazy(() =>
  import("../features/connection/ConnectionPage").then((module) => ({ default: module.ConnectionPage })),
);
const EspacePage = lazy(() => import("../pages/EspacePage").then((module) => ({ default: module.EspacePage })));

export type Route = {
  fileName: string;
  title: string;
  component: ComponentType;
  variant?: "default" | "auth";
};

export const routes: readonly Route[] = [
  { fileName: pageFiles.home, title: "FaceIN — Se connecter avec son visage, sans jamais l’envoyer", component: HomePage },
  { fileName: pageFiles.connection, title: "Connexion — FaceIN", component: ConnectionPage, variant: "auth" },
  { fileName: pageFiles.signup, title: "Inscription — FaceIN", component: ConnectionPage, variant: "auth" },
  { fileName: pageFiles.demo, title: "Démonstration de FaceIN", component: DemoPage },
  { fileName: pageFiles.espace, title: "Mon espace — FaceIN", component: EspacePage },
  { fileName: pageFiles.howItWorks, title: "Fonctionnement — FaceIN", component: CommentCaMarchePage },
  { fileName: pageFiles.integration, title: "Guide d’intégration — FaceIN", component: IntegrationPage },
  { fileName: pageFiles.pricing, title: "Offres — FaceIN", component: PricingPage },
  { fileName: pageFiles.contact, title: "Contact — FaceIN", component: ContactPage },
  { fileName: pageFiles.about, title: "À propos de FaceIN", component: AboutPage },
  { fileName: pageFiles.privacy, title: "Confidentialité — FaceIN", component: PrivacyPage },
  { fileName: pageFiles.terms, title: "Conditions générales — FaceIN", component: TermsPage },
  { fileName: pageFiles.legalNotice, title: "Mentions légales — FaceIN", component: LegalNoticePage },
];

const fallbackRoute = routes[0];

/**
 * Résout la page courante depuis l'adresse : /offres, /offres/ et l'ancienne forme offres.html
 * donnent la même page ; « / » et index.html donnent l'accueil. Une adresse inconnue tombe sur l'accueil.
 */
export function resolveRoute(pathname: string): Route {
  const segments = pathname.split("/").filter(Boolean);
  const slug = (segments.pop() ?? "").replace(/\.html$/, "");
  if (!slug || slug === "index") return fallbackRoute;
  return routes.find((route) => route.fileName === slug) ?? fallbackRoute;
}

export function getCurrentRoute(): Route {
  return resolveRoute(window.location.pathname);
}
