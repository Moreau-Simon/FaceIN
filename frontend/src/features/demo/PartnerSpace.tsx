import { pageFiles, pageUrl } from "../../app/navigation";
import { ButtonConfigurator } from "./ButtonConfigurator";
import { PartnerDashboard } from "./PartnerDashboard";

export function PartnerSpace({ onShowUser }: { onShowUser: () => void }) {
  return (
    <div className="demo-partner">
      <nav className="demo-subnav" aria-label="Outils du site partenaire">
        <a href="#configurateur"><span>1</span>Configurateur de bouton</a>
        <a href="#tableau-de-bord"><span>2</span>Tableau de bord</a>
        <a href={pageUrl(pageFiles.integration)}><span>3</span>Guide d’intégration ↗</a>
      </nav>

      <section className="demo-tool" id="configurateur" aria-labelledby="configurateur-title">
        <header className="demo-tool__head">
          <p className="lead-label">Outil 1 · Intégration</p>
          <h3 id="configurateur-title">Un bouton à votre image, en deux lignes de code</h3>
          <p>Choisissez l’apparence et le comportement du bouton « Se connecter avec FaceIN ». L’aperçu et le code se mettent à jour en direct.</p>
        </header>
        <ButtonConfigurator onTryUser={onShowUser} />
      </section>

      <section className="demo-tool" id="tableau-de-bord" aria-labelledby="tableau-de-bord-title">
        <header className="demo-tool__head">
          <p className="lead-label">Outil 2 · Pilotage</p>
          <h3 id="tableau-de-bord-title">Une console pour suivre vos connexions</h3>
          <p>Statistiques, journal, clés et réglages de sécurité. Les connexions jouées dans l’espace utilisateur apparaissent dans le journal.</p>
        </header>
        <PartnerDashboard />
      </section>
    </div>
  );
}
