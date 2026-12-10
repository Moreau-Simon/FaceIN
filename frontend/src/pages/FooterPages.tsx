import type { ReactNode } from "react";
import { contactEmail, prototypeStatus, teamName } from "../app/content";
import { pageFiles, pageUrl } from "../app/navigation";

type InformationPageProps = {
  eyebrow: string;
  title: string;
  description: string;
  children: ReactNode;
};

function InformationPage({ eyebrow, title, description, children }: InformationPageProps) {
  return (
    <div className="footer-content-page">
      <section className="page-hero page-hero--single grid-lines">
        <div className="container page-hero__inner">
          <div>
            <p className="lead-label">{eyebrow}</p>
            <h1>{title}</h1>
            <p className="note">{description}</p>
          </div>
        </div>
      </section>
      <section className="container section-padding">
        <div className="footer-content-page__body">{children}</div>
      </section>
    </div>
  );
}

type InformationSectionProps = {
  id?: string;
  title: string;
  children: ReactNode;
};

function InformationSection({ id, title, children }: InformationSectionProps) {
  return (
    <section className="footer-content-page__section" id={id} aria-labelledby={id ? `${id}-title` : undefined}>
      <h2 id={id ? `${id}-title` : undefined}>{title}</h2>
      {children}
    </section>
  );
}

export function AboutPage() {
  return (
    <InformationPage
      eyebrow="Le projet"
      title="À propos de FaceIN."
      description="Un projet étudiant qui explore une autre façon de prouver son identité en ligne."
    >
      <p className="callout callout--warn" role="note">{prototypeStatus}</p>
      <InformationSection id="projet" title="Un projet de SAE 5">
        <p>FaceIN est un projet étudiant consacré à l’authentification biométrique décentralisée. Il explore l’idée de transmettre une preuve cryptographique plutôt que l’image du visage.</p>
        <p>Le site présente la cible et les maquettes du projet. Les parcours réels, la vérification complète et les garanties de sécurité restent à construire et à valider.</p>
      </InformationSection>
      <InformationSection title="Une approche à vérifier">
        <p>La conception vise à traiter la capture biométrique sur l’appareil et à limiter les informations transmises. Ce fonctionnement n’est pas encore démontré par un service opérationnel.</p>
        <a className="text-link" href={pageFiles.howItWorks}>Découvrir le fonctionnement envisagé <span aria-hidden="true">↗</span></a>
      </InformationSection>
      <InformationSection id="equipe" title="L’équipe">
        <p>{teamName}.</p>
        <p>Pour nous écrire, utilisez le formulaire de contact ou l’adresse <a className="text-link" href={`mailto:${contactEmail}`}>{contactEmail}</a>.</p>
        <a className="text-link" href={pageUrl(pageFiles.home, "contact")}>Accéder au formulaire de contact <span aria-hidden="true">↗</span></a>
      </InformationSection>
    </InformationPage>
  );
}

export function PrivacyPage() {
  return (
    <InformationPage
      eyebrow="Données personnelles"
      title="Confidentialité et données."
      description="Les données traitées par FaceIN, combien de temps elles sont gardées, et comment exercer vos droits."
    >
      <p className="callout callout--warn" role="note">{prototypeStatus} Ne l’utilisez pas pour protéger un compte réel.</p>
      <InformationSection id="responsable" title="Responsable et contact">
        <p>Les traitements décrits ici sont mis en œuvre par l’{teamName.charAt(0).toLowerCase() + teamName.slice(1)}, dans le cadre d’un projet étudiant.</p>
        <p>
          Pour accéder à vos données, les rectifier ou les faire effacer, écrivez à{" "}
          <a className="text-link" href={`mailto:${contactEmail}`}>{contactEmail}</a>. Vous pouvez aussi supprimer
          vous-même votre compte depuis votre espace. En cas de difficulté, vous pouvez saisir la CNIL (cnil.fr).
        </p>
      </InformationSection>
      <InformationSection id="prototype" title="Le prototype actuel">
        <p>La page de démonstration n’effectue aucune authentification réelle. La page « Connexion » crée un vrai compte FaceIN et ouvre de vraies sessions, avec les données décrites ci-dessous.</p>
        <p>Les offres ne déclenchent aucun paiement.</p>
      </InformationSection>
      <InformationSection id="conservation" title="Données traitées et durées de conservation">
        <p>Configuration par défaut du service FaceIN (création de compte et connexion). Aucune image du visage ni aucun descripteur facial n’est envoyé au serveur.</p>
        <ul>
          <li><b>Sur votre appareil</b> : le modèle facial de référence (descripteur et sel), chiffré, jusqu’à la suppression du compte ou l’effacement des données du navigateur.</li>
          <li><b>Compte</b> : pseudo, adresse e-mail, engagement cryptographique, clé publique de la passkey et version du consentement accepté, jusqu’à la suppression du compte depuis votre espace (effacement en base et révocation sur les nœuds).</li>
          <li><b>Nœuds de vérification</b> : après une suppression, seule une empreinte de l’engagement révoqué est gardée 90 jours, pour refuser toute réutilisation.</li>
          <li><b>Journal des connexions</b> : 90 jours, purgé automatiquement toutes les heures.</li>
          <li><b>Session</b> : le défi de sécurité (nonce) expire après 120 secondes, le jeton de session après une heure, ou dès la déconnexion. Il est gardé dans l’onglet et effacé à sa fermeture.</li>
        </ul>
      </InformationSection>
      <InformationSection id="contact" title="Formulaire de contact">
        <p>Le nom, l’adresse e-mail et le message envoyés par le formulaire de contact servent uniquement à vous répondre. Ils sont enregistrés sur le serveur FaceIN, lus par l’équipe, et supprimés après la réponse, au plus tard un an après l’envoi. Ils ne sont transmis à personne d’autre.</p>
      </InformationSection>
      <InformationSection title="Principes envisagés">
        <p>Le projet vise à traiter la capture biométrique sur l’appareil et à transmettre une preuve plutôt que l’image brute. La faisabilité et le comportement du système devront être vérifiés avant de présenter cette cible comme une garantie.</p>
        <p>Les informations auxiliaires, preuves, demandes et métadonnées peuvent aussi avoir des enjeux de confidentialité. Leur nature, leur circulation et leur protection restent à documenter.</p>
      </InformationSection>
      <InformationSection title="Hébergement">
        <p>Les données sont hébergées sur les machines virtuelles de l’IUT. Le site est publié par le service Tailscale Funnel (Tailscale Inc.), qui relaie les connexions chiffrées sans en lire le contenu.</p>
        <a className="text-link" href={pageFiles.howItWorks}>Voir les données échangées pendant le parcours <span aria-hidden="true">↗</span></a>
      </InformationSection>
    </InformationPage>
  );
}

export function TermsPage() {
  return (
    <InformationPage
      eyebrow="Conditions de vente"
      title="Conditions générales."
      description="Les offres FaceIN sont encore indicatives : aucune souscription ni transaction n’est disponible sur ce prototype."
    >
      <p className="callout callout--warn" role="note">Ce document informe sur l’état actuel du projet ; il ne constitue pas des conditions contractuelles applicables à un service commercial.</p>
      <InformationSection title="Aucun achat n’est proposé">
        <p>Les tarifs et formules affichés sont à confirmer. Le site ne comporte pas de paiement, de commande ou d’abonnement opérationnel.</p>
        <a className="text-link" href={pageFiles.pricing}>Consulter les offres envisagées <span aria-hidden="true">↗</span></a>
      </InformationSection>
      <InformationSection title="Conditions à définir avant une commercialisation">
        <p>Avant toute souscription, il faudra préciser notamment :</p>
        <ul>
          <li>l’identité du fournisseur et la description exacte du service ;</li>
          <li>les prix, la facturation, la durée et les modalités de résiliation ;</li>
          <li>les conditions de support, de disponibilité et de responsabilité ;</li>
          <li>les règles applicables aux données et à la fin du service.</li>
        </ul>
        <p>Ces éléments ne sont pas fixés par cette maquette et devront être validés avant publication.</p>
      </InformationSection>
      <InformationSection title="Compte FaceIN">
        <p>La création de compte et la connexion FaceIN sont gratuites et ne créent aucun abonnement. Le compte peut être supprimé à tout moment depuis votre espace.</p>
        <a className="text-link" href={pageFiles.connection}>Créer un compte ou se connecter <span aria-hidden="true">↗</span></a>
      </InformationSection>
    </InformationPage>
  );
}

export function LegalNoticePage() {
  return (
    <InformationPage
      eyebrow="Informations réglementaires"
      title="Mentions légales."
      description="FaceIN est un projet étudiant non commercial, réalisé dans le cadre d’une SAE de BUT Informatique."
    >
      <InformationSection title="Éditeur du site">
        <dl className="footer-content-page__details">
          <dt>Projet</dt><dd>FaceIN — projet étudiant non commercial, SAE 5.</dd>
          <dt>Éditeur</dt><dd>{teamName}.</dd>
          <dt>Responsable de la publication</dt><dd>{teamName}.</dd>
          <dt>Contact</dt>
          <dd>
            <a className="text-link" href={`mailto:${contactEmail}`}>{contactEmail}</a>, ou le{" "}
            <a className="text-link" href={pageUrl(pageFiles.home, "contact")}>formulaire de contact</a>.
          </dd>
        </dl>
      </InformationSection>
      <InformationSection title="Hébergement">
        <dl className="footer-content-page__details">
          <dt>Hébergeur</dt><dd>Machines virtuelles de l’IUT, établissement de formation des membres de l’équipe.</dd>
          <dt>Publication</dt><dd>Tailscale Funnel, service de Tailscale Inc. (tailscale.com), qui relaie les connexions vers ces machines.</dd>
        </dl>
      </InformationSection>
      <InformationSection title="Données personnelles">
        <p>
          Les données traitées, leurs durées de conservation et la manière d’exercer vos droits sont décrites sur la page{" "}
          <a className="text-link" href={pageFiles.privacy}>Confidentialité</a>.
        </p>
      </InformationSection>
      <InformationSection title="Propriété intellectuelle">
        <p>Les textes, le logo et les éléments graphiques du site ont été réalisés par l’équipe FaceIN. Toute reproduction demande son accord.</p>
      </InformationSection>
    </InformationPage>
  );
}
