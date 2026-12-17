import { pageFiles, pageUrl } from "../../app/navigation";
import { PartnerDashboard } from "./PartnerDashboard";

export function PartnerSpace() {
  return (
    <div className="demo-partner">
      <nav className="demo-subnav" aria-label="Outils du site partenaire">
        <a href={pageUrl(pageFiles.demo, "tableau-de-bord")}>Tableau de bord</a>
        <a href={pageUrl(pageFiles.integration)}>Guide d’intégration</a>
      </nav>

      <section className="demo-tool" id="tableau-de-bord" aria-labelledby="tableau-de-bord-title">
        <header className="demo-tool__head">
          <h3 id="tableau-de-bord-title">Tableau de bord</h3>
          <p>Une console pour suivre vos connexions : statistiques, journal, clés et réglages de sécurité. Les connexions jouées dans l’espace utilisateur apparaissent dans le journal.</p>
        </header>
        <PartnerDashboard />
      </section>
    </div>
  );
}
