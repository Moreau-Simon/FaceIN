import type { ReactNode } from "react";
import { Footer } from "./Footer";
import { Header } from "./Header";

/**
 * Gabarit commun à toutes les pages : même en-tête, même pied de page.
 * Le <head> commun (encodage, favicon…) est dans `src/inc/head.html`, inséré dans chaque
 * entrée HTML par le plugin `htmlIncludes` de `vite.config.ts`.
 */
export function Layout({ children, variant = "default" }: { children: ReactNode; variant?: "default" | "auth" }) {
  return (
    <>
      <Header />
      <main id="main-content" className={`site-main site-main--${variant}`}>{children}</main>
      <Footer />
    </>
  );
}
