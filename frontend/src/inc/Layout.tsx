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
      {/* tabIndex -1 : le lien « Aller au contenu » y déplace réellement le focus clavier. */}
      <main id="main-content" tabIndex={-1} className={`site-main site-main--${variant}`}>{children}</main>
      <Footer />
    </>
  );
}
