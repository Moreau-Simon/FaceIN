import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { existsSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";

/* En développement, /api et /popup sont relayés vers la pile Docker (NGINX en HTTPS sur localhost,
   certificat auto-signé) : le site, l'API et le client biométrique partagent la même origine, comme en production.
   FACEIN_API_PROXY permet de viser une autre adresse. */
const apiProxyTarget = process.env.FACEIN_API_PROXY || "https://localhost";

const root = fileURLToPath(new URL(".", import.meta.url));

/**
 * Adresses propres en développement : /offres sert offres.html, comme NGINX en production
 * (try_files $uri $uri.html). Les anciennes adresses en .html restent servies telles quelles.
 */
function cleanUrls(): Plugin {
  return {
    name: "facein-clean-urls",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const [path, query = ""] = (req.url ?? "").split("?");
        const slug = path.replace(/^\/+|\/+$/g, "");
        if (/^[a-z-]+$/.test(slug) && existsSync(resolve(root, `${slug}.html`))) {
          req.url = `/${slug}.html${query ? `?${query}` : ""}`;
        }
        next();
      });
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [react(), cleanUrls()],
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
      },
    },
  },
});
