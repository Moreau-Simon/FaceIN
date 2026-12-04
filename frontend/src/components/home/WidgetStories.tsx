import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useReducedMotion } from "motion/react";
import { StepPlayer } from "./FlowDiagram";
import type { PlayerStep } from "./FlowDiagram";
import { IdentityVisual, NetworkVisual, PartnerLoginVisual, ProofVisual, StorageVisual } from "./Widgets";

/**
 * Déroulés des fenêtres agrandies : la vignette de la carte, en grand, pilotée étape par étape.
 * Chaque étape couvre une plage d'états de la vignette (`range`), parcourue d'elle-même.
 * Tout reste illustratif : aucune donnée réelle, aucune preuve calculée.
 */
type StoryStep = PlayerStep & { range: [number, number] };
type Story = { label: string; steps: StoryStep[]; render: (step: number) => ReactNode };

const stories = {
  partner: {
    label: "Étapes du parcours de connexion visé",
    render: (step) => <PartnerLoginVisual step={step} />,
    steps: [
      { title: "Clic sur le bouton", range: [0, 1], detail: "Sur le site partenaire, la personne choisit « Se connecter avec FaceIN ». Le site ouvre la vérification FaceIN et ne reçoit encore rien : ni image, ni donnée biométrique." },
      { title: "Capture locale", range: [2, 3], detail: "La caméra est utilisée sur l’appareil. Dans la conception visée, l’image est analysée sur place : elle ne quitte jamais cet appareil, et le site partenaire ne la voit pas." },
      { title: "Preuve (simulée)", range: [4, 4], detail: "L’appareil produirait une preuve à partir des données locales et d’une valeur à usage unique propre à cette connexion, pour qu’elle ne puisse pas être rejouée. Ici, la preuve est simulée : rien n’est calculé." },
      { title: "Votes des nœuds", range: [5, 7], detail: "Plusieurs nœuds indépendants vérifieraient la preuve et rendraient chacun un vote. Un nœud peut répondre trop tard, comme le nœud C ici : la règle à appliquer dans ce cas reste à définir." },
      { title: "Décision à venir", range: [8, 8], detail: "Le seuil de décision n’est pas encore fixé. Le site partenaire recevrait seulement un résultat, jamais la biométrie. La forme de ce résultat (jeton, durée de validité) reste à définir." },
    ],
  },
  storage: {
    label: "Trois façons de se connecter, comparées",
    render: (step) => <StorageVisual step={step} />,
    steps: [
      { title: "Mot de passe", range: [0, 0], detail: "Le serveur garde une empreinte du mot de passe et la compare à chaque connexion : le mot de passe voyage donc à chaque fois, protégé par le chiffrement de la connexion. Si la base fuit, l’empreinte peut être attaquée, mais il suffit de changer de mot de passe." },
      { title: "Biométrie classique", range: [1, 1], detail: "Le serveur garde un gabarit du visage et reçoit une photo à chaque connexion pour la comparer lui-même. Si la base fuit, rien ne se répare : un visage ne se change pas, et le gabarit peut resservir ailleurs." },
      { title: "FaceIN (visé)", range: [2, 2], detail: "Le visage est vérifié sur l’appareil. Le serveur ne garde qu’un engagement non réversible et ne reçoit qu’une preuve, sans aucune image. Si la base fuit, l’engagement se révoque et l’appareil en crée un nouveau. Le format de la preuve, donc sa taille exacte, reste à définir." },
    ],
  },
  proof: {
    label: "Étapes de la preuve cryptographique visée",
    render: (step) => <ProofVisual step={step} />,
    steps: [
      { title: "Données locales", range: [0, 0], detail: "Les caractéristiques du visage restent sur l’appareil. À l’inscription, seul un engagement, une empreinte non réversible, a été enregistré : il servira de référence sans rien révéler." },
      { title: "Preuve", range: [1, 2], detail: "À chaque connexion, l’appareil condense ces données en une preuve : elle montre qu’elles correspondent à l’engagement, sans révéler le visage. Ici, rien n’est calculé." },
      { title: "Décision", range: [3, 3], detail: "La preuve serait vérifiée par les nœuds puis transformée en décision. Le format du résultat transmis au service reste à définir." },
    ],
  },
  identity: {
    label: "Étapes de l’identité liée à un appareil",
    render: (step) => <IdentityVisual step={step} />,
    steps: [
      { title: "Inscription", range: [0, 0], detail: "L’identité est créée sur un appareil précis, au moment de l’inscription. Elle sert à prouver qui l’on est : ce n’est ni une carte, ni un moyen de paiement." },
      { title: "Clé locale", range: [1, 1], detail: "Une clé et les données dérivées du visage resteraient stockées sur cet appareil. Elles ne sont envoyées nulle part." },
      { title: "Engagement", range: [2, 2], detail: "Seul un engagement est envoyé à FaceIN. Il sert à vérifier les preuves suivantes, mais ne permet pas de reconstruire le visage." },
      { title: "Révocation", range: [3, 3], detail: "Si l’appareil est perdu ou volé, l’identité devrait pouvoir être révoquée, puis recréée sur un nouvel appareil. Le mécanisme reste à définir." },
    ],
  },
  network: {
    label: "Étapes de la vérification par les nœuds",
    render: (step) => <NetworkVisual step={step} />,
    steps: [
      { title: "Diffusion", range: [0, 0], detail: "La preuve serait envoyée à plusieurs nœuds indépendants, et non à un serveur unique : aucun acteur ne décide seul." },
      { title: "Vérifications", range: [1, 1], detail: "Chaque nœud vérifierait la preuve de son côté, sans jamais recevoir d’image ni de donnée biométrique." },
      { title: "Votes", range: [2, 2], detail: "Les nœuds rendraient chacun un vote. Un nœud lent ou en panne, comme le nœud C ici, ne doit pas bloquer les autres." },
      { title: "Seuil", range: [3, 3], detail: "Il faudrait un nombre minimal de votes favorables, par exemple 2 nœuds sur 3. Cette règle n’est pas encore choisie : la décision reste à venir." },
    ],
  },
} satisfies Record<string, Story>;

export type StoryName = keyof typeof stories;

/** Parcourt la plage d'états d'une étape, un état toutes les 750 ms (directement le dernier en mouvement réduit). */
function useRangeStep([from, to]: [number, number], key: number) {
  const reduce = useReducedMotion();
  const [state, setState] = useState({ key, sub: reduce ? to : from });
  let current = state;
  if (state.key !== key) {
    current = { key, sub: reduce ? to : from };
    setState(current);
  }
  useEffect(() => {
    if (current.sub >= to) return;
    const timer = window.setTimeout(() => setState((value) => (value.key === key ? { key, sub: Math.min(value.sub + 1, to) } : value)), 750);
    return () => window.clearTimeout(timer);
  }, [current.sub, key, to]);
  return current.sub;
}

function StoryStage({ story, step, className }: { story: Story; step: number; className: string }) {
  const visualStep = useRangeStep(story.steps[step].range, step);
  return <div className={`widget-dialog__stage ${className}`}>{story.render(visualStep)}</div>;
}

/** `stageClassName` : la classe de la carte (`widget--partner`…), pour reprendre son fond. */
export function WidgetStory({ name, stageClassName }: { name: StoryName; stageClassName: string }) {
  const story: Story = stories[name];
  return (
    <StepPlayer steps={story.steps} label={story.label} interval={3400}>
      {(step) => <StoryStage story={story} step={step} className={stageClassName} />}
    </StepPlayer>
  );
}
