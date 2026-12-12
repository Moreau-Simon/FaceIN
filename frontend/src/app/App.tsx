import { Suspense, useEffect } from "react";
import { Layout } from "../inc/Layout";
import { getCurrentRoute } from "./routes";
import { currentSection, scrollToSection } from "./sections";

export function App() {
  const route = getCurrentRoute();
  const PageComponent = route.component;

  useEffect(() => {
    document.title = route.title;
    // Adresse de section (/fonctionnement/echanges) : on y va dès que la page est rendue.
    const targetId = currentSection();
    if (!targetId) return;
    return scrollToSection(targetId, false);
  }, [route.fileName, route.title]);

  return (
    <Layout variant={route.variant}>
      <Suspense fallback={<p className="container section-padding" role="status">Chargement de la page…</p>}>
        <PageComponent />
      </Suspense>
    </Layout>
  );
}
