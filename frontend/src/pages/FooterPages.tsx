import type { ReactNode } from "react";
import { contactEmail, teamName } from "../app/content";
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
      description="Une autre façon de se connecter en ligne : avec son visage, sans jamais l’envoyer."
    >
      <InformationSection id="projet" title="Notre mission">
        <p>FaceIN permet de se connecter aux sites avec son visage. Au lieu d’envoyer l’image de votre visage, votre appareil envoie seulement la preuve que c’est bien vous, contrôlée par plusieurs vérificateurs indépendants (les nœuds du réseau FaceIN).</p>
        <p>Résultat : une connexion sans mot de passe, et aucune base de visages à protéger ou à voir fuiter.</p>
      </InformationSection>
      <InformationSection title="Notre approche">
        <p>Votre visage est filmé et analysé sur votre appareil, et n’en sort jamais. Seule la preuve que c’est bien vous circule, et vous pouvez désactiver ou supprimer votre compte à tout moment.</p>
        <a className="text-link" href={pageFiles.howItWorks}>Découvrir le fonctionnement <span aria-hidden="true">↗</span></a>
      </InformationSection>
      <InformationSection id="equipe" title="L’équipe">
        <p>{teamName}.</p>
        <p>Pour nous écrire, utilisez la page Contact ou l’adresse <a className="text-link" href={`mailto:${contactEmail}`}>{contactEmail}</a>.</p>
        <a className="text-link" href={pageUrl(pageFiles.contact)}>Écrire à l’équipe <span aria-hidden="true">↗</span></a>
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
      <InformationSection id="responsable" title="Responsable et contact">
        <p>Les traitements décrits ici sont mis en œuvre par l’{teamName.charAt(0).toLowerCase() + teamName.slice(1)}, dans le cadre d’un projet étudiant.</p>
        <p>
          Pour accéder à vos données, les rectifier ou les faire effacer, écrivez à{" "}
          <a className="text-link" href={`mailto:${contactEmail}`}>{contactEmail}</a>. Vous pouvez aussi supprimer
          vous-même votre compte depuis votre espace. En cas de difficulté, vous pouvez saisir la CNIL (cnil.fr).
        </p>
      </InformationSection>
      <InformationSection id="demo" title="Page de démonstration">
        <p>La page « Démo » présente le parcours avec des données fictives : elle n’utilise pas votre caméra et n’enregistre aucune donnée. La page « Connexion » crée un vrai compte FaceIN, avec les données décrites ci-dessous.</p>
      </InformationSection>
      <InformationSection id="conservation" title="Données traitées et durées de conservation">
        <p>Configuration par défaut du service FaceIN (création de compte et connexion). Aucune image de votre visage, ni rien qui permette de le reconnaître, n’est envoyé au serveur.</p>
        <ul>
          <li><b>Sur votre appareil</b> : les mesures de votre visage qui servent à vous reconnaître, chiffrées, jusqu’à la suppression du compte ou l’effacement des données du navigateur.</li>
          <li><b>Compte</b> : pseudo, adresse e-mail, code de contrôle (impossible à retransformer en visage), identifiant public du déverrouillage de votre appareil et version du consentement accepté, jusqu’à la suppression du compte depuis votre espace (effacement des données et désactivation sur tous les nœuds de vérification).</li>
          <li><b>Nœuds de vérification</b> : après une suppression, seule une trace brouillée du code de contrôle désactivé est gardée 90 jours, pour empêcher qu’il soit réutilisé.</li>
          <li><b>Journal des connexions</b> : 90 jours, purgé automatiquement toutes les heures.</li>
          <li><b>Session</b> : le défi de sécurité d’une connexion expire après 120 secondes, la session après une heure ou dès la déconnexion. Elle est gardée dans l’onglet et effacée à sa fermeture.</li>
        </ul>
      </InformationSection>
      <InformationSection id="contact" title="Formulaire de contact">
        <p>Le nom, l’adresse e-mail et le message envoyés par le formulaire de contact servent uniquement à vous répondre. Ils sont enregistrés sur le serveur FaceIN, lus par l’équipe, et supprimés après la réponse, au plus tard un an après l’envoi. Ils ne sont transmis à personne d’autre.</p>
      </InformationSection>
      <InformationSection title="Nos principes">
        <p>Votre visage est analysé sur votre appareil : FaceIN reçoit seulement la preuve que c’est bien vous, jamais l’image de votre visage.</p>
        <p>Les informations nécessaires à la sécurité (défis de connexion, sessions, journal des connexions) sont limitées au strict nécessaire et effacées automatiquement selon les durées ci-dessus.</p>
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
      description="Les conditions d’utilisation du compte FaceIN et de souscription aux offres."
    >
      <InformationSection title="Offres payantes">
        <p>Les offres Renforcée et Enterprise ne se souscrivent pas en ligne : contactez-nous, nous établissons avec vous les conditions, la facturation et la durée de votre abonnement. Aucun paiement n’est demandé sur ce site.</p>
        <a className="text-link" href={pageFiles.pricing}>Consulter les offres <span aria-hidden="true">↗</span></a>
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
            <a className="text-link" href={pageUrl(pageFiles.contact)}>formulaire de contact</a>.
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
