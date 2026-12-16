import { pageFiles, pageUrl } from "../../app/navigation";
import { ButtonConfigurator } from "./ButtonConfigurator";
import { PartnerDashboard } from "./PartnerDashboard";

export function PartnerSpace({ onShowUser }: { onShowUser: () => void }) {
  return (
    <div className="demo-partner">
      <nav className="demo-subnav" aria-label="Outils du site partenaire">
        <a href={pageUrl(pageFiles.demo, "configurateur")}>Configurateur de bouton</a>
        <a href={pageUrl(pageFiles.demo, "tableau-de-bord")}>Tableau de bord</a>
        <a href={pageUrl(pageFiles.integration)}>Guide d’intégration</a>
      </nav>

      <section className="demo-tool" id="configurateur" aria-labelledby="configurateur-title">
        <header className="demo-tool__head">
          <h3 id="configurateur-title">Configurateur de bouton</h3>
          <p>Un bouton à votre image, en deux lignes de code. Choisissez l’apparence et le comportement du bouton « Se connecter avec FaceIN » : l’aperçu et le code se mettent à jour en direct.</p>
        </header>
        <ButtonConfigurator onTryUser={onShowUser} />
      </section>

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
