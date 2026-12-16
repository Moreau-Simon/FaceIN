import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { existsSync, readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";

/* En développement, /api et /popup sont relayés vers la pile Docker (NGINX en HTTPS sur localhost,
   certificat auto-signé) : le site, l'API et le client biométrique partagent la même origine, comme en production.
   FACEIN_API_PROXY permet de viser une autre adresse. */
const apiProxyTarget = process.env.FACEIN_API_PROXY || "https://localhost";

const root = fileURLToPath(new URL(".", import.meta.url));

/**
 * Morceaux communs des pages (dossier src/inc) : chaque entrée HTML contient
 * `<!-- inc:head (src/inc/head.html) -->`, remplacé par le <head> commun en dev comme au build.
 */
function htmlIncludes(): Plugin {
  const head = resolve(root, "src/inc/head.html");
  return {
    name: "facein-html-includes",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        const marker = "<!-- inc:head (src/inc/head.html) -->";
        if (!html.includes(marker)) throw new Error("Entrée HTML sans <!-- inc:head --> : le <head> commun manquerait.");
        return html.replace(marker, readFileSync(head, "utf8").trim());
      },
    },
    configureServer(server) {
      // Modifier head.html recharge toutes les pages.
      server.watcher.add(head);
      server.watcher.on("change", (file) => {
        if (resolve(file) === head) server.ws.send({ type: "full-reload" });
      });
    },
  };
}

/**
 * Adresses propres en développement : /offres sert offres.html, et une section (/fonctionnement/echanges)
 * sert la page fonctionnement.html, comme NGINX en production. Les anciennes adresses en .html restent servies.
 */
function cleanUrls(): Plugin {
  return {
    name: "facein-clean-urls",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const [path, query = ""] = (req.url ?? "").split("?");
        const match = /^\/([a-z-]+)(?:\/[a-z0-9-]+)?\/?$/.exec(path);
        const slug = match?.[1];
        if (slug && existsSync(resolve(root, `${slug}.html`))) {
          req.url = `/${slug}.html${query ? `?${query}` : ""}`;
        }
        next();
      });
    },
  };
}

export default defineConfig({
  // Base absolue : une adresse de section (/fonctionnement/echanges) a deux niveaux, des chemins relatifs (./assets) y casseraient.
  base: "/",
  plugins: [react(), htmlIncludes(), cleanUrls()],
  server: {
    proxy: {
      "/api": { target: apiProxyTarget, changeOrigin: true, secure: false },
      // Client biométrique (client_api/) intégré à la page Connexion : scripts, modèles, circuit.
      "/popup": { target: apiProxyTarget, changeOrigin: true, secure: false },
    },
  },
  build: {
    outDir: "dist",
    rolldownOptions: {
      input: {
        home: resolve(root, "index.html"),
        connection: resolve(root, "connexion.html"),
        signup: resolve(root, "inscription.html"),
        demo: resolve(root, "demonstration.html"),
        howItWorks: resolve(root, "fonctionnement.html"),
        integration: resolve(root, "integration.html"),
        pricing: resolve(root, "offres.html"),
        contact: resolve(root, "contact.html"),
        espace: resolve(root, "espace.html"),
        about: resolve(root, "a-propos.html"),
        privacy: resolve(root, "confidentialite.html"),
        terms: resolve(root, "conditions-generales.html"),
        legalNotice: resolve(root, "mentions-legales.html"),
        // Servie par NGINX (error_page 404) pour toute adresse inconnue.
        notFound: resolve(root, "introuvable.html"),
      },
    },
  },
});
