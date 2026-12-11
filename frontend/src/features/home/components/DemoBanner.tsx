import { pageFiles, pageUrl } from "../../../app/navigation";
import { TypedTerminal } from "../../../components/ui/TypedTerminal";
import { AsciiRibbonArt } from "../../../components/visuals/ascii/AsciiRibbons";

/** Scénario du terminal : les étapes d'une connexion FaceIN. */
const demoLines = [
  { text: "capture du visage sur l’appareil", delay: 0.6 },
  { text: "preuve que c’est bien vous", delay: 0 },
  { text: "accord des serveurs : 3 sur 3", delay: 0 },
  { text: "décision : accès autorisé", delay: 0 },
] as const;

/**
 * Bandeau démo : texte à gauche, terminal à droite.
 * Le ruban est décoratif, placé SOUS la carte du terminal (z-index) qui a un fond opaque :
 * les lignes restent lisibles quelle que soit la position du ruban.
 */
export function DemoBanner() {
  return (
    <section className="demo-banner" aria-labelledby="demo-banner-title">
      <AsciiRibbonArt className="demo-banner__art" />
      <div className="demo-banner__copy">
        <p className="eyebrow eyebrow--light">Démonstration</p>
        <h2 id="demo-banner-title">Une connexion, étape par étape</h2>
        <p>Analyse du visage sur l’appareil, preuve que c’est bien vous, accord des serveurs et réponse : voyez ce qui se passe en coulisses à chaque connexion.</p>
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
        <div className="demo-terminal__bar" aria-hidden="true"><i /><i /><i /><span>facein — connexion</span></div>
        <TypedTerminal className="demo-banner__terminal" lines={demoLines} />
      </div>
    </section>
  );
}
