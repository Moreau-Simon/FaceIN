import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// Styles globaux d'abord : site.css fixe l'ordre des couches avant que les feuilles des pages (importées par App) ne soient injectées.
import "@fontsource-variable/inter";
import "../styles/site.css";
import { App } from "./app/App";

const mountNode = document.getElementById("root");

if (!mountNode) {
  throw new Error("Élément racine React introuvable.");
}

createRoot(mountNode).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
