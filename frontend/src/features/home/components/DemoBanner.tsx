import { pageFiles, pageUrl } from "../../../app/navigation";
import { TypedTerminal } from "../../../components/ui/TypedTerminal";
import { RibbonArtwork } from "../../../components/visuals/Artwork";

/** Scénario du terminal : strictement aligné sur le statut prototype (rien de « déjà fonctionnel »). */
const demoLines = [
  { text: "capture visage (cible, appareil)", delay: 0.6 },
  { text: "preuve cryptographique générée", delay: 0 },
  { text: "votes des nœuds — simulé", delay: 0 },
  { text: "décision : statut à venir", delay: 0 },
] as const;

/**
 * Bandeau démo : texte à gauche, terminal à droite.
 * Le ruban est décoratif, placé SOUS la carte du terminal (z-index) qui a un fond opaque :
 * les lignes restent lisibles quelle que soit la position du ruban.
 */
export function DemoBanner() {
  return (
    <section className="demo-banner" aria-labelledby="demo-banner-title">
      <RibbonArtwork className="demo-banner__art" decorative />
      <div className="demo-banner__copy">
        <p className="eyebrow eyebrow--light">Démonstration envisagée</p>
        <h2 id="demo-banner-title">Le parcours que nous construisons</h2>
        <p>Une fois les fonctions implémentées : capture, preuve, votes des nœuds et décision. Pour l’instant, chaque étape est une cible ou une simulation.</p>
        <div className="button-row demo-banner__actions">
          <a className="button button-light" href={pageFiles.howItWorks}>
            Découvrir le parcours <span className="button-arrow" aria-hidden="true" />
          </a>
          <a className="button demo-banner__ghost" href={pageUrl(pageFiles.demo, "utilisateur")}>
            Voir la démo pas à pas
          </a>
        </div>
      </div>
      <div className="demo-terminal">
        <div className="demo-terminal__bar" aria-hidden="true"><i /><i /><i /><span>facein — démo</span><em>à venir</em></div>
        <TypedTerminal className="demo-banner__terminal" lines={demoLines} />
        <p className="demo-terminal__legend">cible · simulé · à venir : aucune étape n’est encore opérationnelle.</p>
      </div>
    </section>
  );
}
