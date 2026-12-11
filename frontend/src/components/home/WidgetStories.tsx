import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useReducedMotion } from "motion/react";
import { StepPlayer } from "./FlowDiagram";
import type { PlayerStep } from "./FlowDiagram";
import { IdentityVisual, NetworkVisual, PartnerLoginVisual, ProofVisual, StorageVisual } from "./Widgets";

/**
 * Déroulés des fenêtres agrandies : la vignette de la carte, en grand, pilotée étape par étape.
 * Chaque étape couvre une plage d'états de la vignette (`range`), parcourue d'elle-même.
 * Les animations décrivent le fonctionnement réel de FaceIN.
 */
type StoryStep = PlayerStep & { range: [number, number] };
type Story = { label: string; steps: StoryStep[]; render: (step: number) => ReactNode };

const stories = {
  partner: {
    label: "Étapes d’une connexion à un service partenaire",
    render: (step) => <PartnerLoginVisual step={step} />,
    steps: [
      { title: "Clic sur le bouton", range: [0, 1], detail: "Sur le site partenaire, vous choisissez « Se connecter avec FaceIN ». Le site vous ouvre une popup de connexion." },
      { title: "Analyse sur l’appareil", range: [2, 3], detail: "La caméra s’allume sur votre appareil et vous demande quelques gestes simples, comme cligner des yeux. L’image est analysée sur place : elle ne quitte jamais l’appareil, et le site partenaire ne la voit pas." },
      { title: "Preuve", range: [4, 4], detail: "L’appareil fabrique une preuve que c’est bien vous, valable pour cette connexion uniquement. Personne ne peut la réutiliser plus tard." },
      { title: "Vérification", range: [5, 7], detail: "Trois vérificateurs indépendants contrôlent la preuve et donnent chacun leur avis. L’un peut répondre négativement, comme le vérificateur C ici : les deux autres suffisent." },
      { title: "Décision", range: [8, 8], detail: "Si au moins deux vérificateurs sur trois sont d’accord, l’accès est accordé. Le site partenaire reçoit une confirmation signée, valable pour lui seul et pour un temps limité." },
    ],
  },
  storage: {
    label: "Trois façons de se connecter, comparées",
    render: (step) => <StorageVisual step={step} />,
    steps: [
      { title: "Mot de passe", range: [0, 0], detail: "Ce n’est pas FaceIN : c’est la connexion classique de la plupart des sites. Le site garde une version hashée du mot de passe et la compare à chaque connexion : le mot de passe voyage donc à chaque fois, protégé par la connexion sécurisée. En cas de fuite, il peut être deviné, mais il suffit d’en changer." },
      { title: "Biométrie classique", range: [1, 1], detail: "Ce n’est pas FaceIN non plus : c’est ce que font d’autres services de reconnaissance faciale. Leur serveur garde un modèle de votre visage et reçoit une photo à chaque connexion pour la comparer lui-même. En cas de fuite, rien ne se répare : un visage ne se change pas, et ce modèle peut resservir ailleurs." },
      { title: "FaceIN", range: [2, 2], detail: "Avec FaceIN, le visage est vérifié sur votre appareil. Nos serveurs ne gardent qu’un code de contrôle, impossible à retransformer en visage, et ne reçoit qu’une preuve, sans aucune image. En cas de fuite, ce code se désactive et l’appareil en crée un nouveau." },
    ],
  },
  proof: {
    label: "Étapes de la preuve",
    render: (step) => <ProofVisual step={step} />,
    steps: [
      { title: "Votre visage", range: [0, 0], detail: "Ce qui permet de reconnaître votre visage reste sur l’appareil. À l’inscription, FaceIN n’a enregistré qu’un code de contrôle, impossible à retransformer en visage : il sert de référence sans rien révéler." },
      { title: "Preuve", range: [1, 2], detail: "À chaque connexion, l’appareil fabrique une preuve : elle montre que c’est bien le même visage qu’à l’inscription, sans le révéler. Un peu comme prouver qu’on connaît un secret sans le dire." },
      { title: "La réponse", range: [3, 3], detail: "Les vérificateurs contrôlent la preuve et donnent leur réponse. Le site reçoit une confirmation signée permettant de valider la connexion." },
    ],
  },
  identity: {
    label: "Étapes de l’identité liée à un appareil",
    render: (step) => <IdentityVisual step={step} />,
    steps: [
      { title: "Inscription", range: [0, 0], detail: "Votre identité est créée sur votre appareil, au moment de l’inscription, et protégée par le déverrouillage de l’appareil (Windows Hello, Touch ID, code de l’appareil…)." },
      { title: "Sous clé", range: [1, 1], detail: "Ce qui sert à reconnaître votre visage est rangé sous clé sur cet appareil, et seul son déverrouillage peut l’ouvrir. Il n’est envoyé nulle part." },
      { title: "Code de contrôle", range: [2, 2], detail: "Seul un code de contrôle est envoyé à FaceIN. Il sert à vérifier vos connexions suivantes, mais ne permet pas de reconstituer votre visage." },
      { title: "Désactivation", range: [3, 3], detail: "Si l’appareil est perdu ou volé, ce code est désactivé chez tous les vérificateurs. Vous pouvez ensuite recréer votre identité sur un nouvel appareil." },
    ],
  },
  network: {
    label: "Étapes du contrôle par les vérificateurs",
    render: (step) => <NetworkVisual step={step} />,
    steps: [
      { title: "Envoi", range: [0, 0], detail: "La preuve est envoyée à trois vérificateurs indépendants (des « nœuds » du réseau FaceIN), et non à un seul : personne ne décide seul." },
      { title: "Vérifications", range: [1, 1], detail: "Chaque vérificateur contrôle la preuve de son côté, sans jamais recevoir d’image ni rien de votre visage." },
      { title: "Avis", range: [2, 2], detail: "Les vérificateurs donnent chacun leur avis. Un vérificateur lent ou en panne, comme le vérificateur C ici, ne bloque pas les autres." },
      { title: "Majorité", range: [3, 3], detail: "Il faut l’accord d’au moins deux vérificateurs sur trois pour accepter la connexion. Sinon, l’accès est refusé." },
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
    <StepPlayer steps={story.steps} label={story.label} interval={6000}>
      {(step) => <StoryStage story={story} step={step} className={stageClassName} />}
    </StepPlayer>
  );
}
