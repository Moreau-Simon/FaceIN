import { FlowDiagram, StepPlayer } from "./FlowDiagram";
import type { FlowColumn, FlowNode, FlowState, PlayerStep } from "./FlowDiagram";

/**
 * Animations propres à chaque widget, affichées uniquement dans le dialogue agrandi.
 * Chaque histoire décrit la CIBLE du projet : aucune donnée réelle, aucune preuve calculée.
 */
type Story = { steps: (PlayerStep & { state: FlowState })[]; columns: FlowColumn[]; label: string };

const nodesABC: FlowNode[] = [
  { id: "a", label: "Nœud A", icon: "node" },
  { id: "b", label: "Nœud B", icon: "node" },
  { id: "c", label: "Nœud C", icon: "node" },
];

export type StoryName = "partner" | "security" | "proof" | "identity" | "network" | "dashboard";

const stories: Record<StoryName, Story> = {
  partner: {
    label: "Étapes du parcours de connexion visé",
    columns: [
      { id: "site", label: "Site partenaire", icon: "site" },
      { id: "device", label: "Votre appareil", icon: "face" },
      { id: "proof", label: "Preuve", icon: "proof" },
      [...nodesABC],
      { id: "decision", label: "Décision", icon: "decision" },
    ],
    steps: [
      { title: "Clic sur le bouton", detail: "Sur le site partenaire, la personne choisit « Se connecter avec FaceIN ». Le site ne reçoit encore rien.", state: { active: ["site"], edge: 0, packet: "demande" } },
      { title: "Capture locale", detail: "La caméra est utilisée sur l’appareil. Dans la conception visée, l’image ne quitte jamais cet appareil.", state: { done: ["site"], active: ["device"], notes: { device: "image gardée ici" } } },
      { title: "Preuve (simulée)", detail: "L’appareil produirait une preuve à partir de données locales. Ici, la preuve est simulée : rien n’est calculé.", state: { done: ["site", "device"], active: ["proof"], edge: 2, packet: "preuve", notes: { proof: "simulé" } } },
      { title: "Votes des nœuds", detail: "Plusieurs nœuds vérifieraient la preuve. Un nœud peut répondre trop tard : la règle à appliquer reste à définir.", state: { done: ["site", "device", "proof", "a", "b"], warn: ["c"], active: [], edge: 3, packet: "votes", notes: { c: "délai dépassé" } } },
      { title: "Décision à venir", detail: "Le seuil de décision n’est pas encore fixé. Le site partenaire recevrait seulement un résultat, jamais la biométrie.", state: { done: ["site", "device", "proof", "a", "b"], warn: ["c"], active: ["decision"], notes: { decision: "à venir" } } },
    ],
  },
  security: {
    label: "Étapes du tableau de bord illustratif",
    columns: [
      { id: "events", label: "Connexions", icon: "list" },
      { id: "aggregate", label: "Agrégation", icon: "chart" },
      { id: "level", label: "Niveau d’offre", icon: "shield" },
      { id: "view", label: "Tableau de bord", icon: "site" },
    ],
    steps: [
      { title: "Évènements", detail: "Chaque connexion produirait un évènement : date, service, résultat. Aucun visage, aucun vecteur biométrique.", state: { active: ["events"], edge: 0, packet: "évènement" } },
      { title: "Agrégation", detail: "Les évènements seraient regroupés par jour et par service pour suivre l’usage.", state: { done: ["events"], active: ["aggregate"], edge: 1, packet: "totaux" } },
      { title: "Niveau d’offre", detail: "Le niveau Standard ou Renforcé changerait les règles de vérification. Ces niveaux restent à définir.", state: { done: ["events", "aggregate"], active: ["level"], notes: { level: "à définir" }, edge: 2 } },
      { title: "Affichage", detail: "Le tableau de bord présenterait ces chiffres au service partenaire. Ceux de cette page sont des exemples.", state: { done: ["events", "aggregate", "level"], active: ["view"], notes: { view: "illustratif" } } },
    ],
  },
  proof: {
    label: "Étapes de la preuve cryptographique visée",
    columns: [
      { id: "local", label: "Données locales", icon: "data" },
      { id: "commit", label: "Engagement", icon: "lock" },
      { id: "proof", label: "Preuve", icon: "proof" },
      { id: "decision", label: "Décision", icon: "decision" },
    ],
    steps: [
      { title: "Données locales", detail: "Les caractéristiques du visage resteraient sur l’appareil, dans un coffre local.", state: { active: ["local"], notes: { local: "sur l’appareil" } } },
      { title: "Engagement", detail: "Un engagement (empreinte non réversible) serait enregistré une seule fois, à l’inscription.", state: { done: ["local"], active: ["commit"], edge: 0, packet: "empreinte" } },
      { title: "Preuve", detail: "À chaque connexion, l’appareil prouverait que le visage correspond, sans le révéler. Ici, rien n’est calculé.", state: { done: ["local", "commit"], active: ["proof"], edge: 1, packet: "preuve", notes: { proof: "simulé" } } },
      { title: "Décision", detail: "La preuve serait vérifiée puis transformée en décision. Le format du résultat reste à définir.", state: { done: ["local", "commit", "proof"], active: ["decision"], edge: 2, notes: { decision: "à venir" } } },
    ],
  },
  identity: {
    label: "Étapes de l’identité liée à un appareil",
    columns: [
      { id: "device", label: "Cet appareil", icon: "device" },
      { id: "key", label: "Clé locale", icon: "key" },
      { id: "commit", label: "Engagement", icon: "lock" },
      { id: "revoke", label: "Révocation", icon: "revoke" },
    ],
    steps: [
      { title: "Inscription", detail: "L’identité est créée sur un appareil précis. Elle n’a rien à voir avec un moyen de paiement.", state: { active: ["device"] } },
      { title: "Clé locale", detail: "Une clé et les données dérivées du visage resteraient stockées sur cet appareil.", state: { done: ["device"], active: ["key"], notes: { key: "reste ici" } } },
      { title: "Engagement", detail: "Seul un engagement est envoyé à FaceIN. Il ne permet pas de reconstruire le visage.", state: { done: ["device", "key"], active: ["commit"], edge: 1, packet: "engagement" } },
      { title: "Révocation", detail: "Si l’appareil est perdu, l’identité devrait pouvoir être révoquée. Le mécanisme reste à définir.", state: { done: ["device", "key", "commit"], warn: ["revoke"], notes: { revoke: "à définir" }, edge: 2 } },
    ],
  },
  network: {
    label: "Étapes de la vérification par les nœuds",
    columns: [
      { id: "proof", label: "Preuve reçue", icon: "proof" },
      [...nodesABC],
      { id: "threshold", label: "Seuil", icon: "decision" },
    ],
    steps: [
      { title: "Diffusion", detail: "La preuve serait envoyée à plusieurs nœuds indépendants, et non à un serveur unique.", state: { active: ["proof"], edge: 0, packet: "preuve" } },
      { title: "Vérifications", detail: "Chaque nœud vérifierait la preuve de son côté.", state: { done: ["proof"], active: ["a", "b", "c"], notes: { a: "simulé", b: "simulé", c: "simulé" } } },
      { title: "Votes", detail: "Les nœuds rendraient un vote. Un nœud lent ou en panne ne doit pas bloquer tout le monde.", state: { done: ["proof", "a", "b"], warn: ["c"], edge: 1, packet: "2 votes", notes: { c: "délai dépassé" } } },
      { title: "Seuil", detail: "La règle (par exemple 2 nœuds sur 3) n’est pas encore choisie : la décision reste à venir.", state: { done: ["proof", "a", "b"], warn: ["c"], active: ["threshold"], notes: { threshold: "à définir" } } },
    ],
  },
  dashboard: {
    label: "Étapes du tableau de bord partenaire",
    columns: [
      { id: "service", label: "Service ajouté", icon: "plus" },
      { id: "button", label: "Bouton FaceIN", icon: "site" },
      { id: "journal", label: "Journal", icon: "list" },
      { id: "stats", label: "Statistiques", icon: "chart" },
    ],
    steps: [
      { title: "Ajout d’un service", detail: "Un partenaire déclarerait son site et obtiendrait un identifiant de service.", state: { active: ["service"], edge: 0, packet: "identifiant" } },
      { title: "Intégration", detail: "Il intégrerait le bouton « Se connecter avec FaceIN ». Le SDK est encore à construire.", state: { done: ["service"], active: ["button"], notes: { button: "à venir" } } },
      { title: "Journal", detail: "Chaque tentative serait inscrite dans un journal chaîné, sans donnée biométrique.", state: { done: ["service", "button"], active: ["journal"], edge: 1, packet: "résultat" } },
      { title: "Statistiques", detail: "Les connexions par service seraient affichées. Les chiffres de la vignette sont des exemples.", state: { done: ["service", "button", "journal"], active: ["stats"], edge: 2, notes: { stats: "illustratif" } } },
    ],
  },
};

export function WidgetStory({ name }: { name: StoryName }) {
  const story = stories[name];
  return (
    <StepPlayer steps={story.steps} label={story.label}>
      {(step) => <FlowDiagram columns={story.columns} state={story.steps[step].state} />}
    </StepPlayer>
  );
}
