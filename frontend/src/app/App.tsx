import { Suspense, useEffect } from "react";
import { Layout } from "../inc/Layout";
import { getCurrentRoute } from "./routes";

export function App() {
  const route = getCurrentRoute();
  const PageComponent = route.component;

  useEffect(() => {
    document.title = route.title;
    const targetId = window.location.hash.slice(1);
    if (!targetId) return;

    const frame = window.requestAnimationFrame(() => {
      document.getElementById(targetId)?.scrollIntoView({ behavior: "instant" });
    });

    return () => window.cancelAnimationFrame(frame);
  }, [route.fileName, route.title]);

  return (
    <Layout variant={route.variant}>
      <Suspense fallback={<p className="container section-padding" role="status">Chargement de la page…</p>}>
        <PageComponent />
      </Suspense>
    </Layout>
  );
}
