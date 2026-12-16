import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// Styles globaux d'abord : site.css fixe l'ordre des couches avant que les feuilles des pages (importées par App) ne soient injectées.
import "@fontsource-variable/inter";
import "../styles/site.css";
import { App } from "./app/App";
import { installSectionLinks } from "./app/sections";

// Les états cachés au repos (menu mobile, diapositives, phases) ne s'appliquent que sous html.js : sans script, tout reste visible.
document.documentElement.classList.add("js");

// Sections en /page/section : réécrit les anciens #section avant le premier rendu, puis gère les liens.
installSectionLinks();

const mountNode = document.getElementById("root");

if (!mountNode) {
  throw new Error("Élément racine React introuvable.");
}

createRoot(mountNode).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
