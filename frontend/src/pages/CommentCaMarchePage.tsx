import { pageFiles } from "../app/navigation";
import { FlowIcon } from "../components/home/FlowDiagram";
import { HowHeroArt } from "../components/how/HowHeroArt";
import { HowStory } from "../components/how/HowStory";
import type { HowStep } from "../components/how/HowStory";
import { Reveal } from "../components/ui/Reveal";
import { SectionHeading } from "../components/ui/SectionHeading";
import { SectionNav } from "../components/ui/SectionNav";
import "../../styles/how.css";

const steps: HowStep[] = [
  { title: "Créer un compte FaceIN", status: "sur votre appareil", description: "Votre visage est filmé et analysé dans votre navigateur, avec quelques gestes simples pour vérifier que vous n’êtes pas une photo. FaceIN ne reçoit qu’un code de contrôle, impossible à retransformer en visage ; le reste demeure sur votre appareil, protégé par son déverrouillage (Windows Hello, Face ID…)." },
  { title: "Changer d’appareil", status: "désactiver puis recréer", description: "Votre identité est liée à votre appareil. Sur un nouvel appareil, vous désactivez l’ancien compte et en créez un nouveau en quelques secondes." },
  { title: "Prouver que c’est vous", status: "sans montrer votre visage", description: "Quand un site vous demande de vous connecter, votre appareil fabrique une preuve que c’est bien vous, valable pour cette connexion uniquement. Elle ne contient rien de votre visage." },
  { title: "Faire vérifier par plusieurs nœuds", status: "accord de 2 sur 3", description: "La preuve est vérifiée par trois nœuds indépendants, des serveurs vérificateurs gérés séparément. La connexion n’est acceptée que si au moins deux d’entre eux sont d’accord." },
  { title: "Donner la réponse au site", status: "confirmation signée", description: "Si la preuve est acceptée, le site reçoit une confirmation signée, valable pour lui seul et pour un temps limité. Il la vérifie avant de vous ouvrir l’accès." },
];

const sections = [
  { id: "etapes", label: "Étapes" },
  { id: "echanges", label: "Échanges" },
  { id: "architecture", label: "Qui fait quoi" },
  { id: "privacy", label: "Données" },
  { id: "revocation", label: "Appareil perdu" },
  { id: "questions", label: "Questions" },
];

const questions = [
  {
    question: "FaceIN stocke-t-il le visage de l’utilisateur ?",
    answer: "Non. L’image de la caméra est analysée dans votre navigateur et n’en sort pas. Ce qui sert à vous reconnaître reste protégé sur votre appareil ; FaceIN garde seulement un code de contrôle, qui ne permet pas de reconstituer votre visage.",
  },
  {
    question: "Que se passe-t-il si je change d’appareil ?",
    answer: "Votre identité FaceIN est liée à l’appareil sur lequel vous l’avez créée. Sur un nouvel appareil, vous désactivez l’ancien compte et en créez un nouveau : l’ancien appareil ne peut plus servir à se connecter.",
  },
  {
    question: "Comment prouver que c’est moi sans envoyer mon visage ?",
    answer: "Grâce à une méthode mathématique qui permet de prouver qu’une chose est vraie sans révéler l’information elle-même, un peu comme prouver qu’on connaît le code d’un cadenas en l’ouvrant devant quelqu’un, sans lui dire le code. Votre appareil prouve ainsi que c’est bien le même visage qu’à l’inscription, sans jamais le transmettre.",
  },
  {
    question: "Que se passe-t-il si un nœud tombe en panne ?",
    answer: "Chaque connexion est vérifiée par trois nœuds indépendants et acceptée dès que deux d’entre eux sont d’accord : un nœud en panne ne bloque pas les connexions. À son retour, il se remet automatiquement à jour avec les autres.",
  },
  {
    question: "Que garde FaceIN sur mes connexions ?",
    answer: "Seulement ce qui est nécessaire au fonctionnement et à la sécurité du service, et pour une durée limitée : ces informations sont ensuite effacées automatiquement. Le détail figure dans la politique de confidentialité.",
  },
];

export function CommentCaMarchePage() {
  return (
    <div className="page-how">
      <section className="page-hero grid-lines">
        <div className="container page-hero__inner">
          <div>
            <p className="lead-label"><span className="eyebrow-number">02</span> Fonctionnement</p>
            <h1>Comment FaceIN <span>fonctionne.</span></h1>
            <p className="note">De l’analyse de votre visage sur votre appareil jusqu’à la réponse donnée au site : chaque étape, et ce qui circule entre elles.</p>
            <div className="button-row">
              <a className="button button-primary" href="#architecture">Qui fait quoi <span className="button-arrow" aria-hidden="true" /></a>
            </div>
          </div>
          <HowHeroArt />
        </div>
      </section>

      <SectionNav items={sections} label="Sections de la page Fonctionnement" />

      <section className="container section-padding" id="etapes">
        <SectionHeading eyebrow="Cinq étapes" title="De la création du compte à la connexion." align="center" />
        <HowStory steps={steps} />
      </section>

      <section className="journey-band" id="echanges">
        <div className="container journey-band__inner">
          <h2>Ce qui circule à chaque étape</h2>
          <div className="journey-track">
            <div><span>Votre visage</span><strong>Reste sur l’appareil</strong></div>
            <i aria-hidden="true" />
            <div><span>La preuve</span><strong>Envoyée aux nœuds</strong></div>
            <i aria-hidden="true" />
            <div><span>La réponse</span><strong>Confirmation signée au site</strong></div>
          </div>
        </div>
      </section>

      <section className="container section-padding" id="architecture">
        <SectionHeading eyebrow="Qui fait quoi" title="Les acteurs d’une connexion." align="center" />
        <div className="actor-grid">
          <Reveal className="actor-card actor-card--browser">
            <span className="actor-icon" aria-hidden="true"><FlowIcon name="device" /></span>
            <h3>Votre appareil</h3>
            <ul><li>Filme et analyse votre visage</li><li>Vérifie que vous n’êtes pas une photo</li><li>Fabrique la preuve</li></ul>
          </Reveal>
          <Reveal className="actor-card actor-card--server" delay={0.08}>
            <span className="actor-icon" aria-hidden="true"><FlowIcon name="data" /></span>
            <h3>Premier serveur FaceIN</h3>
            <ul><li>Reçoit la demande</li><li>La rend valable une seule fois</li><li>Consulte les nœuds de vérification</li></ul>
          </Reveal>
          <Reveal className="actor-card actor-card--nodes" delay={0.16}>
            <span className="actor-icon" aria-hidden="true"><FlowIcon name="node" /></span>
            <h3>Nœuds de vérification FaceIN</h3>
            <ul><li>Vérifient la preuve</li><li>Donnent leur avis</li><li>Accord de 2 sur 3</li></ul>
          </Reveal>
          <Reveal className="actor-card actor-card--partner" delay={0.24}>
            <span className="actor-icon" aria-hidden="true"><FlowIcon name="site" /></span>
            <h3>Le site où vous vous connectez</h3>
            <ul><li>Reçoit une confirmation signée</li><li>La vérifie avant d’ouvrir l’accès</li></ul>
          </Reveal>
        </div>
      </section>

      <section className="container section-padding" id="privacy">
        <SectionHeading eyebrow="Vos données" title="Ce qui reste chez vous, et ce qui est échangé." align="center" />
        <div className="privacy-columns">
          <article className="privacy-column privacy-column--local">
            <p className="eyebrow">Reste sur votre appareil</p>
            <ul><li>L’image de la caméra</li><li>Ce qui sert à reconnaître votre visage, sous clé</li><li>Le déverrouillage de l’appareil qui le protège</li></ul>
          </article>
          <article className="privacy-column privacy-column--sent">
            <p className="eyebrow">Échangé avec FaceIN</p>
            <ul><li>La preuve que c’est bien vous</li><li>Le site qui demande la connexion</li><li>Quelques informations utiles à la sécurité, gardées pour une durée limitée</li></ul>
          </article>
        </div>
        <a className="text-link" href={pageFiles.privacy}>Lire la politique de confidentialité <span aria-hidden="true">↗</span></a>
      </section>

      <section className="renewal-section" id="revocation">
        <div className="container renewal-section__inner">
          <div>
            <p className="lead-label">Appareil perdu</p>
            <h2>Votre compte est désactivé partout.</h2>
            <p>Après la perte d’un appareil, la désactivation est envoyée à tous les nœuds et n’est validée qu’une fois confirmée par la majorité. Un nœud absent la reçoit dès son retour.</p>
          </div>
          <div className="renewal-timelines"><div><strong>2 sur 3</strong><span>nœuds pour valider la désactivation</span></div><div><strong>Auto</strong><span>mise à jour des nœuds en retard</span></div></div>
        </div>
      </section>

      <section className="container section-padding" id="questions">
        <SectionHeading eyebrow="Questions fréquentes" title="Vos questions, nos réponses." align="center" />
        <div className="faq-list">
          {questions.map(({ question, answer }) => (
            <details key={question}>
              <summary>{question}<span className="accordion-plus" aria-hidden="true" /></summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </section>
    </div>
  );
}
