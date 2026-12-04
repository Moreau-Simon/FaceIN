import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  base: "./",
  plugins: [react()],
  build: {
    outDir: "dist",
    rolldownOptions: {
      input: {
        home: resolve(root, "index.html"),
        connection: resolve(root, "connexion.html"),
        demo: resolve(root, "demo.html"),
        howItWorks: resolve(root, "comment-ca-marche.html"),
        integration: resolve(root, "integrer.html"),
        pricing: resolve(root, "tarif.html"),
        espace: resolve(root, "espace.html"),
        about: resolve(root, "a-propos.html"),
        privacy: resolve(root, "confidentialite.html"),
        terms: resolve(root, "conditions-generales.html"),
        legalNotice: resolve(root, "mentions-legales.html"),
      },
    },
  },
});
