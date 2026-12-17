import { useEffect, useState } from "react";
import { useReducedMotion } from "motion/react";
import { FlowIcon } from "../components/home/FlowDiagram";
import { PartnerSpace } from "../features/demo/PartnerSpace";
import { UserSpace } from "../features/demo/UserSpace";
import { useTabs } from "../features/demo/ui";
import { SECTION_EVENT, currentSection, sectionUrl } from "../app/sections";
import "../../styles/demo.css";

/*
 * Page Démo : deux espaces distincts.
 * - Espace utilisateur : deux scénarios joués automatiquement, côte à côte (connexion réussie, visage non reconnu).
 * - Espace site partenaire : console de pilotage.
 * L'ancre (#utilisateur, #partenaire) garde l'espace choisi dans l'URL.
 */

type Space = "utilisateur" | "partenaire";
const SPACES: readonly Space[] = ["utilisateur", "partenaire"];
// « configurateur » : ancienne section, gardée pour que les liens existants mènent encore à l'espace partenaire.
const PARTNER_ANCHORS = ["partenaire", "configurateur", "tableau-de-bord"];

/** Espace choisi d'après l'adresse : /demonstration/utilisateur, /demonstration/partenaire (ou une de ses sections). */
function readSpace(): Space | null {
  const section = currentSection() ?? "";
  if (section === "utilisateur") return "utilisateur";
  return PARTNER_ANCHORS.includes(section) ? "partenaire" : null;
}

export function DemoPage() {
  const reduce = useReducedMotion();
  const [space, setSpace] = useState<Space>(() => readSpace() ?? "utilisateur");

  useEffect(() => {
    const onHash = () => {
      const next = readSpace();
      if (next) setSpace(next);
    };
    window.addEventListener(SECTION_EVENT, onHash);
    return () => window.removeEventListener(SECTION_EVENT, onHash);
  }, []);

  function select(next: Space) {
    setSpace(next);
    window.history.replaceState(null, "", sectionUrl(next) + window.location.search);
  }

  /** Bascule depuis un bouton interne : on remonte au sélecteur d'espaces. */
  function switchTo(next: Space) {
    select(next);
    window.requestAnimationFrame(() => {
      document.getElementById("demo-spaces")?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
      document.getElementById(`demo-space-tab-${next}`)?.focus({ preventScroll: true });
    });
  }

  const tabs = useTabs("demo-space", SPACES, space, select);

  return (
    <div className="demo-page">
      <section className="demo-hero grid-lines">
        <div className="container demo-hero__inner">
          <h1>FaceIN en action, <span>côté utilisateur et côté site partenaire.</span></h1>
          <p className="demo-hero__lead">Comparez une connexion réussie et une tentative refusée, côte à côte. Ou mettez-vous à la place d’un site qui intègre FaceIN.</p>
          <div className="callout callout--info demo-hero__note" role="note">
            <strong>Démonstration interactive</strong>
            <p>Aucune caméra n’est utilisée et aucune donnée n’est envoyée : les messages affichés reprennent ceux échangés avec l’API FaceIN.</p>
          </div>
        </div>
      </section>

      <div className="container demo-spaces" id="demo-spaces">
        <div className="space-tabs" role="tablist" aria-label="Espaces de démonstration">
          <button {...tabs.tab("utilisateur")} className="space-tab">
            <span className="space-tab__icon"><FlowIcon name="face" /></span>
            <span className="space-tab__text"><b>Espace utilisateur</b><small>Je compare une connexion réussie et un visage non reconnu.</small></span>
          </button>
          <button {...tabs.tab("partenaire")} className="space-tab">
            <span className="space-tab__icon"><FlowIcon name="site" /></span>
            <span className="space-tab__text"><b>Espace site partenaire</b><small>J’intègre FaceIN à mon site et je pilote mes connexions.</small></span>
          </button>
        </div>

        <div {...tabs.panel("utilisateur")} className="space-panel">
          <h2 className="sr-only">Espace utilisateur</h2>
          <UserSpace active={space === "utilisateur"} onShowPartner={() => switchTo("partenaire")} />
        </div>
        <div {...tabs.panel("partenaire")} className="space-panel">
          <h2 className="sr-only">Espace site partenaire</h2>
          <PartnerSpace />
        </div>
      </div>
    </div>
  );
}
