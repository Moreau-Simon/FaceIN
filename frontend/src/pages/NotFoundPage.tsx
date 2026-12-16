import { pageFiles, pageUrl } from "../app/navigation";

/**
 * Page affichée pour une adresse inconnue : NGINX sert introuvable.html avec le statut 404
 * (error_page), et le site garde son en-tête, son pied de page et ses liens.
 */
export function NotFoundPage() {
  return (
    <section className="page-hero page-hero--single grid-lines">
      <div className="container page-hero__inner">
        <div>
          <h1>Page introuvable.</h1>
          <p className="note">L’adresse demandée n’existe pas ou n’existe plus. Vérifiez-la, ou repartez d’une page du site.</p>
          <div className="button-row">
            <a className="button button-primary" href={pageUrl(pageFiles.home)}>
              Retour à l’accueil <span className="button-arrow" aria-hidden="true" />
            </a>
            <a className="button button-outline" href={pageUrl(pageFiles.howItWorks)}>Découvrir le fonctionnement</a>
          </div>
        </div>
      </div>
    </section>
  );
}
