import { lazy } from "react";
import type { ComponentType } from "react";
import { CommentCaMarchePage } from "../pages/CommentCaMarchePage";
import { IntegrationPage } from "../pages/IntegrationPage";
import { HomePage } from "../pages/HomePage";
import { PricingPage } from "../pages/PricingPage";
import { ContactPage } from "../pages/ContactPage";
import { NotFoundPage } from "../pages/NotFoundPage";
import { AboutPage, LegalNoticePage, PrivacyPage, TermsPage } from "../pages/FooterPages";
import { pageFiles, pathSegments } from "./navigation";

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
  { fileName: pageFiles.home, title: "FaceIN - Accueil", component: HomePage },
  { fileName: pageFiles.connection, title: "FaceIN - Connexion", component: ConnectionPage, variant: "auth" },
  { fileName: pageFiles.signup, title: "FaceIN - Inscription", component: ConnectionPage, variant: "auth" },
  { fileName: pageFiles.demo, title: "FaceIN - Démonstration", component: DemoPage },
  { fileName: pageFiles.espace, title: "FaceIN - Mon espace", component: EspacePage },
  { fileName: pageFiles.howItWorks, title: "FaceIN - Fonctionnement", component: CommentCaMarchePage },
  { fileName: pageFiles.integration, title: "FaceIN - Intégrer", component: IntegrationPage },
  { fileName: pageFiles.pricing, title: "FaceIN - Offres", component: PricingPage },
  { fileName: pageFiles.contact, title: "FaceIN - Contact", component: ContactPage },
  { fileName: pageFiles.about, title: "FaceIN - À propos", component: AboutPage },
  { fileName: pageFiles.privacy, title: "FaceIN - Confidentialité", component: PrivacyPage },
  { fileName: pageFiles.terms, title: "FaceIN - Conditions générales", component: TermsPage },
  { fileName: pageFiles.legalNotice, title: "FaceIN - Mentions légales", component: LegalNoticePage },
  { fileName: pageFiles.notFound, title: "FaceIN - Page introuvable", component: NotFoundPage },
];

const homeRoute = routes[0];
const notFoundRoute = routes[routes.length - 1];

/**
 * Résout la page courante depuis l'adresse : /offres, /offres/ et l'ancienne forme offres.html
 * donnent la même page ; « / » et index.html donnent l'accueil. Une adresse inconnue donne la page
 * « Page introuvable » (NGINX la sert alors avec le statut 404).
 */
export function resolveRoute(pathname: string): Route {
  // Premier segment : la page ; le second, s'il existe, est une section (/fonctionnement/echanges).
  const slug = (pathSegments(pathname)[0] ?? "").replace(/\.html$/, "");
  if (!slug || slug === "index") return homeRoute;
  return routes.find((route) => route.fileName === slug) ?? notFoundRoute;
}

export function getCurrentRoute(): Route {
  return resolveRoute(window.location.pathname);
}
