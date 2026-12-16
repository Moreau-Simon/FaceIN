import type { ReactNode } from "react";
import { contactEmail } from "../app/content";
import { pageFiles, pageUrl } from "../app/navigation";
import { PageRibbons, type RibbonVariant } from "../components/visuals/PageRibbons";

type InformationPageProps = {
  title: string;
  description: string;
  /** Forme des rubans du haut de page, propre au sujet de la page. */
  ribbons: RibbonVariant;
  children: ReactNode;
};

function InformationPage({ title, description, ribbons, children }: InformationPageProps) {
  return (
    <div className="footer-content-page">
      <section className="page-hero page-hero--single page-hero--ribbons grid-lines">
        <PageRibbons variant={ribbons} />
        <div className="container page-hero__inner">
          <div>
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
  /** Sans titre : cadre d'introduction (texte seul). */
  title?: string;
  children: ReactNode;
};

function InformationSection({ id, title, children }: InformationSectionProps) {
  const titled = Boolean(id && title);
  return (
    <section className="footer-content-page__section" id={id} aria-labelledby={titled ? `${id}-title` : undefined}>
      {title && <h2 id={titled ? `${id}-title` : undefined}>{title}</h2>}
      {children}
    </section>
  );
}

export function AboutPage() {
  return (
    <InformationPage
      ribbons="about"
      title="Votre visage. Votre identité. Votre confidentialité."
      description="FaceIN - Prouver son identité sans dévoiler ses données."
    >
      <InformationSection id="projet" title="Qui sommes-nous ?">
        <p>FaceIN est un projet innovant qui repense la manière dont nous nous authentifions dans le monde numérique. Nous sommes partis d’un constat simple : aujourd’hui, prouver son identité en ligne implique souvent de transmettre des informations personnelles sensibles à des plateformes ou à des serveurs centralisés.</p>
        <p>FaceIN est né de la volonté de proposer une alternative plus respectueuse de la vie privée, en associant biométrie, cryptographie et technologies décentralisées.</p>
        <p>Notre vision repose sur une conviction forte : chacun doit pouvoir prouver son identité sans avoir à divulguer ses données personnelles.</p>
      </InformationSection>
      <InformationSection id="solution" title="Que faisons-nous ?">
        <p>Nous développons une solution d’authentification biométrique décentralisée reposant sur la reconnaissance faciale et les preuves cryptographiques à divulgation nulle de connaissance (Zero-Knowledge Proofs ou ZKP).</p>
        <p>Concrètement, FaceIN permet à un utilisateur de s’authentifier grâce à son visage, tout en préservant la confidentialité de ses informations biométriques.</p>
        <p>Contrairement aux systèmes traditionnels, le traitement des caractéristiques biométriques et la génération de la preuve cryptographique sont réalisés directement dans le navigateur de l’utilisateur. Le réseau reçoit uniquement une preuve permettant de vérifier l’authentification, et non l’image du visage ou les caractéristiques biométriques brutes.</p>
        <p>Notre approche associe ainsi :</p>
        <ul>
          <li><b>La biométrie :</b> une authentification simple et naturelle grâce au visage.</li>
          <li><b>La cryptographie :</b> des preuves permettant de vérifier une information sans révéler les données qui la sous-tendent.</li>
          <li><b>La décentralisation :</b> un réseau de nœuds participant à la vérification des preuves, sans dépendre d’un unique serveur de confiance.</li>
          <li><b>La confidentialité :</b> une architecture conçue pour limiter au maximum l’exposition des données personnelles.</li>
        </ul>
        <a className="text-link" href={pageUrl(pageFiles.howItWorks)}>Découvrir le fonctionnement <span aria-hidden="true">↗</span></a>
      </InformationSection>
      <InformationSection id="ambition" title="Que souhaitons-nous ?">
        <p>Nous souhaitons contribuer à faire évoluer les standards de l’identification numérique en démontrant qu’il est possible de concilier simplicité d’utilisation, sécurité et respect de la vie privée.</p>
        <p>Nous voulons sortir du modèle dans lequel les utilisateurs doivent systématiquement confier leurs informations personnelles à des tiers pour accéder à un service.</p>
        <p>Notre ambition est de rendre l’authentification biométrique plus transparente, plus respectueuse des individus et accessible à de nombreux secteurs d’activité.</p>
        <p>Nous souhaitons également encourager l’adoption des technologies cryptographiques et décentralisées pour construire un environnement numérique dans lequel la confiance ne repose plus sur la collecte massive de données personnelles.</p>
      </InformationSection>
      <InformationSection id="objectif" title="Notre objectif">
        <p>Notre objectif est de faire de FaceIN une solution de référence en matière d’authentification biométrique respectueuse de la vie privée.</p>
        <p>Nous voulons permettre à chacun de démontrer qu’il est bien la personne qu’il prétend être, sans avoir à transmettre son identité biométrique à chaque service utilisé.</p>
        <p>À terme, nous souhaitons proposer une technologie intégrable dans différents environnements numériques : plateformes en ligne, services financiers, applications professionnelles, espaces sécurisés et bien d’autres usages.</p>
        <p><b>FaceIN poursuit une ambition : rendre l’identité numérique plus sûre, plus libre et plus respectueuse de chacun.</b></p>
        <p>Parce que prouver qui l’on est ne devrait jamais signifier renoncer à sa vie privée.</p>
      </InformationSection>
      <InformationSection id="equipe" title="L’équipe">
        <p>Derrière FaceIN, il y a avant tout une équipe de cinq personnes réunies autour d’une même ambition : repenser l’authentification numérique en plaçant la confidentialité et la protection des données personnelles au cœur de notre démarche.</p>
        <p>Nous sommes <b>Dorian, Manon, Raphaël, Nathan et Simon</b>. Ensemble, nous travaillons au développement de FaceIN, avec la volonté de proposer une approche différente de l’identification numérique : plus respectueuse de la vie privée, transparente et tournée vers les enjeux de demain.</p>
        <p>Au-delà de la technologie, nous partageons une conviction : chacun devrait pouvoir prouver son identité en ligne sans avoir à renoncer au contrôle de ses données personnelles.</p>
        <h3>Échanger avec nous</h3>
        <p>Une question, une suggestion, une remarque ou simplement l’envie d’en savoir plus sur FaceIN ? Nous serions ravis d’échanger avec vous.</p>
        <p>
          Vous pouvez nous contacter depuis la page <a className="text-link" href={pageUrl(pageFiles.contact)}><b>Contact</b></a> ou directement par e-mail à l’adresse suivante&nbsp;:{" "}
          <a className="text-link" href={`mailto:${contactEmail}`}><b>{contactEmail}</b></a>
        </p>
        <p><b>L’équipe FaceIN</b></p>
      </InformationSection>
    </InformationPage>
  );
}

export function PrivacyPage() {
  return (
    <InformationPage
      ribbons="privacy"
      title="Confidentialité et protection des données."
      description={"Chez FaceIN, la confidentialité n’est pas une fonctionnalité secondaire\u00a0: elle constitue l’un des fondements de notre projet."}
    >
      <InformationSection>
        <p>Nous avons conçu notre système autour d’un principe simple&nbsp;: votre identité vous appartient, et vos données biométriques doivent rester sous votre contrôle.</p>
        <p>Contrairement aux systèmes traditionnels qui centralisent les images de visages, FaceIN réalise l’analyse biométrique directement sur votre appareil. Le serveur reçoit une preuve cryptographique permettant de vérifier votre identité, et non votre image ou votre modèle facial brut.</p>
        <p>Cette page explique quelles données sont utilisées, pourquoi elles le sont, où elles sont conservées et comment vous pouvez exercer vos droits.</p>
      </InformationSection>

      <InformationSection id="responsable" title="1. Responsable et contact">
        <p>FaceIN est un projet étudiant réalisé dans le cadre d’un projet universitaire. Les traitements décrits sur cette page sont mis en œuvre par l’équipe FaceIN dans le cadre du fonctionnement du service.</p>
        <p>Nous accordons une importance particulière à la transparence concernant l’utilisation des données personnelles.</p>
        <p>
          Pour toute question relative à vos données, ou pour exercer vos droits d’accès, de rectification ou d’effacement, vous pouvez nous contacter à l’adresse suivante&nbsp;:{" "}
          <a className="text-link" href={`mailto:${contactEmail}`}><b>{contactEmail}</b></a>
        </p>
        <p>Vous pouvez également supprimer directement votre compte depuis votre espace personnel. Si vous rencontrez une difficulté concernant vos droits, vous pouvez aussi vous adresser à la CNIL.</p>
      </InformationSection>

      <InformationSection id="demo" title="2. Une démonstration sans collecte biométrique">
        <p>La page «&nbsp;Démonstration&nbsp;» permet de découvrir le fonctionnement de FaceIN à travers un parcours utilisant des données fictives.</p>
        <p>Cette démonstration&nbsp;:</p>
        <ul>
          <li>ne sollicite pas votre caméra&nbsp;;</li>
          <li>ne réalise aucune analyse biométrique&nbsp;;</li>
          <li>ne crée aucun compte réel&nbsp;;</li>
          <li>n’enregistre aucune donnée biométrique.</li>
        </ul>
        <p>La création d’un véritable compte et l’utilisation du système d’authentification s’effectuent depuis les pages «&nbsp;Inscription&nbsp;» et «&nbsp;Connexion&nbsp;». Ces fonctionnalités impliquent les traitements décrits dans les sections suivantes.</p>
      </InformationSection>

      <InformationSection id="donnees" title={"3. Quelles données utilisons-nous\u00a0?"}>
        <p>FaceIN distingue les données conservées sur votre appareil de celles nécessaires au fonctionnement du service.</p>
        <h3>Données conservées sur votre appareil</h3>
        <p>Les mesures biométriques utilisées pour reconnaître votre visage sont conservées localement dans le navigateur, sous une forme chiffrée.</p>
        <p>Elles ne sont pas envoyées au serveur FaceIN. Elles restent sur votre appareil jusqu’à la suppression du compte ou à l’effacement des données correspondantes dans votre navigateur.</p>
        <h3>Données associées à votre compte</h3>
        <p>Pour permettre la création et la gestion de votre compte, FaceIN conserve certaines informations&nbsp;:</p>
        <ul>
          <li>votre pseudonyme&nbsp;;</li>
          <li>votre adresse e-mail&nbsp;;</li>
          <li>un engagement cryptographique associé à votre modèle facial, qui ne permet pas de reconstituer directement ce modèle&nbsp;;</li>
          <li>l’identifiant public associé au mécanisme de déverrouillage de votre appareil&nbsp;;</li>
          <li>la version du consentement que vous avez accepté.</li>
        </ul>
        <p>Ces informations sont conservées jusqu’à la suppression de votre compte.</p>
        <h3>Données techniques de sécurité</h3>
        <p>Pour protéger les connexions et limiter les tentatives de rejeu ou d’utilisation frauduleuse, FaceIN utilise également des informations techniques&nbsp;:</p>
        <ul>
          <li>les défis de sécurité associés aux connexions&nbsp;;</li>
          <li>les informations nécessaires à la gestion des sessions&nbsp;;</li>
          <li>les journaux de connexion.</li>
        </ul>
        <p>Ces données sont conservées pendant des durées limitées, détaillées dans la section suivante.</p>
      </InformationSection>

      <InformationSection id="conservation" title="4. Durées de conservation">
        <p>Nous cherchons à limiter la conservation des données à ce qui est nécessaire au fonctionnement et à la sécurité de FaceIN.</p>
        <p>Les durées actuellement prévues sont les suivantes&nbsp;:</p>
        <ul>
          <li><b>Modèle facial local&nbsp;:</b> jusqu’à la suppression du compte ou l’effacement des données du navigateur.</li>
          <li><b>Informations du compte&nbsp;:</b> jusqu’à la suppression du compte depuis votre espace personnel.</li>
          <li><b>Trace de révocation sur les nœuds&nbsp;:</b> 90 jours après la suppression du compte, afin d’empêcher la réutilisation de l’ancien engagement cryptographique.</li>
          <li><b>Journal des connexions&nbsp;:</b> 90 jours, avec une purge automatique toutes les heures.</li>
          <li><b>Défi de sécurité&nbsp;:</b> expiration après 120 secondes.</li>
          <li><b>Session&nbsp;:</b> une heure au maximum, ou jusqu’à la déconnexion. Les informations de session sont conservées dans l’onglet du navigateur et effacées à sa fermeture.</li>
        </ul>
        <p>Ces durées correspondent à la configuration actuelle du service FaceIN.</p>
      </InformationSection>

      <InformationSection id="protection" title={"5. Comment protégeons-nous vos données\u00a0?"}>
        <p>La protection des données est intégrée directement dans l’architecture de FaceIN.</p>
        <h3>Une analyse réalisée localement</h3>
        <p>La capture et l’analyse du visage sont effectuées dans votre navigateur. L’image de votre visage et son vecteur biométrique brut ne sont pas transmis au serveur.</p>
        <h3>Des preuves cryptographiques</h3>
        <p>FaceIN utilise des preuves à divulgation nulle de connaissance (Zero-Knowledge Proofs). Ce mécanisme permet de vérifier certaines propriétés nécessaires à l’authentification sans communiquer les données biométriques utilisées pour produire la preuve.</p>
        <h3>Un modèle facial chiffré</h3>
        <p>Le modèle de référence est conservé dans le stockage local du navigateur sous forme chiffrée. Son déverrouillage repose sur les mécanismes de sécurité disponibles sur votre appareil.</p>
        <h3>Une vérification distribuée</h3>
        <p>Les preuves cryptographiques sont vérifiées par plusieurs nœuds indépendants du réseau FaceIN. Cette architecture évite de faire reposer toute la vérification sur un unique composant central.</p>
        <p>Ces mécanismes réduisent l’exposition des données biométriques et renforcent la confidentialité du processus d’authentification.</p>
      </InformationSection>

      <InformationSection id="contact" title="6. Formulaire de contact">
        <p>Lorsque vous utilisez notre formulaire de contact, les informations suivantes peuvent être collectées&nbsp;:</p>
        <ul>
          <li>votre nom&nbsp;;</li>
          <li>votre adresse e-mail&nbsp;;</li>
          <li>le contenu de votre message.</li>
        </ul>
        <p>Ces informations sont utilisées uniquement pour traiter votre demande et vous apporter une réponse.</p>
        <p>Elles sont enregistrées sur le serveur FaceIN, accessibles à l’équipe et supprimées après le traitement de votre demande, au plus tard un an après leur envoi. Elles ne sont pas transmises à d’autres destinataires.</p>
      </InformationSection>

      <InformationSection id="hebergement" title="7. Hébergement et infrastructure">
        <p>Les données du service FaceIN sont hébergées sur les machines virtuelles de l’IUT.</p>
        <p>La publication du site repose sur Tailscale Funnel, un service de Tailscale Inc. qui relaie les connexions chiffrées vers notre infrastructure.</p>
        <p>Cette architecture permet de rendre le service accessible tout en conservant une infrastructure maîtrisée par l’équipe du projet.</p>
      </InformationSection>

      <InformationSection id="droits" title="8. Vos droits et la suppression de votre compte">
        <p>Vous conservez des droits sur les données personnelles vous concernant.</p>
        <p>Vous pouvez notamment demander&nbsp;:</p>
        <ul>
          <li>l’accès aux données associées à votre compte&nbsp;;</li>
          <li>la rectification des informations inexactes&nbsp;;</li>
          <li>l’effacement de vos données&nbsp;;</li>
          <li>des renseignements sur leur utilisation et leur conservation.</li>
        </ul>
        <p>
          Pour exercer ces droits, contactez-nous à l’adresse{" "}
          <a className="text-link" href={`mailto:${contactEmail}`}>{contactEmail}</a>.
        </p>
        <p>Vous pouvez également supprimer votre compte depuis votre espace personnel. Cette opération entraîne la suppression des données conservées côté serveur, la révocation de l’engagement cryptographique sur les nœuds de vérification et l’effacement du modèle facial local.</p>
        <p>Une trace technique brouillée de la révocation est toutefois conservée pendant 90 jours afin d’empêcher la réutilisation de l’ancien engagement.</p>
      </InformationSection>

      <InformationSection id="engagement" title="Notre engagement">
        <p>La confiance de nos utilisateurs repose sur la transparence et le respect de leur vie privée.</p>
        <p>Nous souhaitons démontrer qu’il est possible de concevoir une authentification biométrique sans centraliser les visages ni multiplier les données personnelles échangées.</p>
        <p><b>FaceIN&nbsp;: prouver son identité sans dévoiler ses données.</b></p>
      </InformationSection>
    </InformationPage>
  );
}

export function TermsPage() {
  return (
    <InformationPage
      ribbons="terms"
      title="Conditions générales de vente."
      description="Les conditions d’utilisation du compte FaceIN et de souscription aux offres."
    >
      <InformationSection>
        <p>Les présentes conditions générales de vente ont pour objectif de définir les modalités d’accès aux services FaceIN, les conditions applicables aux offres proposées ainsi que les engagements respectifs de l’équipe FaceIN et de ses utilisateurs.</p>
        <p>FaceIN est un projet étudiant, réalisé dans le cadre d’une SAE de BUT Informatique. Notre objectif est de proposer une solution d’authentification biométrique respectueuse de la vie privée, tout en définissant clairement les conditions d’utilisation de notre service.</p>
      </InformationSection>

      <InformationSection id="presentation" title="1. Présentation de FaceIN">
        <p>FaceIN est une solution d’authentification numérique reposant sur la reconnaissance faciale et des mécanismes cryptographiques.</p>
        <p>Le service permet à un utilisateur de s’authentifier sans avoir à transmettre directement son image faciale au serveur. L’analyse biométrique est réalisée localement sur son appareil, tandis que le réseau FaceIN vérifie une preuve cryptographique.</p>
        <p>Les présentes conditions concernent les comptes FaceIN ainsi que les offres susceptibles d’être proposées par l’équipe.</p>
      </InformationSection>

      <InformationSection id="compte" title="2. Création et utilisation d’un compte">
        <p>La création d’un compte FaceIN et son utilisation pour se connecter sont actuellement gratuites.</p>
        <p>La création d’un compte ne constitue pas une souscription à un abonnement et n’entraîne aucun paiement.</p>
        <p>L’utilisateur peut accéder à son espace personnel afin de gérer son compte et utiliser les fonctionnalités disponibles.</p>
        <p>Chaque utilisateur reste responsable de l’utilisation de son compte et de la protection de son appareil ainsi que de ses moyens d’accès.</p>
        <a className="text-link" href={pageUrl(pageFiles.connection)}>Créer un compte ou se connecter <span aria-hidden="true">↗</span></a>
      </InformationSection>

      <InformationSection id="offres" title="3. Offres et prestations proposées">
        <p>FaceIN distingue l’accès gratuit au service et les éventuelles prestations payantes.</p>
        <h3>Offre gratuite</h3>
        <p>La création d’un compte et l’utilisation du parcours de connexion FaceIN sont gratuites.</p>
        <p>Aucun abonnement payant n’est automatiquement associé à la création d’un compte.</p>
        <h3>Offres Renforcée et Enterprise</h3>
        <p>FaceIN propose également des offres destinées à répondre à des besoins plus spécifiques, notamment pour des organisations ou des intégrations particulières.</p>
        <p>Les offres Renforcée et Enterprise ne sont pas souscriptibles directement depuis le site.</p>
        <p>Toute demande fait l’objet d’un échange préalable avec l’équipe FaceIN afin de définir les modalités de la prestation, notamment&nbsp;:</p>
        <ul>
          <li>les fonctionnalités et services concernés&nbsp;;</li>
          <li>les conditions techniques de mise en place&nbsp;;</li>
          <li>le prix et les modalités de facturation&nbsp;;</li>
          <li>la durée de la prestation ou de l’abonnement&nbsp;;</li>
          <li>les éventuelles conditions particulières applicables.</li>
        </ul>
        <p>Les conditions définitives sont communiquées au client avant tout engagement.</p>
        <p>Aucun paiement n’est actuellement demandé directement sur le site FaceIN.</p>
        <a className="text-link" href={pageUrl(pageFiles.pricing)}>Consulter les offres <span aria-hidden="true">↗</span></a>
      </InformationSection>

      <InformationSection id="souscription" title="4. Modalités de souscription aux offres payantes">
        <p>Pour toute demande concernant une offre Renforcée ou Enterprise, l’utilisateur ou l’organisation intéressée doit prendre contact avec l’équipe FaceIN.</p>
        <p>Une proposition adaptée au besoin exprimé pourra alors être établie.</p>
        <p>La souscription ne devient effective qu’après accord sur les conditions de la prestation et formalisation de cet accord entre les parties.</p>
        <p>Les modalités de paiement, la durée de l’engagement et les éventuelles conditions de renouvellement sont précisées dans les documents contractuels communiqués au client.</p>
      </InformationSection>

      <InformationSection id="suppression" title="5. Gestion et suppression du compte">
        <p>L’utilisateur peut supprimer son compte FaceIN à tout moment depuis son espace personnel.</p>
        <p>La suppression entraîne l’effacement des données associées au compte côté serveur ainsi que la désactivation de l’engagement cryptographique sur les nœuds de vérification.</p>
        <p>Certaines traces techniques de révocation peuvent toutefois être conservées temporairement pour des raisons de sécurité, conformément aux durées précisées dans notre politique de confidentialité.</p>
        <p>La suppression d’un compte gratuit ne donne lieu à aucun frais de résiliation.</p>
        <p>
          Pour davantage d’informations sur les données traitées et leur conservation, veuillez consulter notre page{" "}
          <a className="text-link" href={pageUrl(pageFiles.privacy)}>Confidentialité</a>.
        </p>
      </InformationSection>

      <InformationSection id="evolution" title="6. Évolution du service">
        <p>FaceIN est un projet en développement. Certaines fonctionnalités peuvent évoluer, être améliorées ou devenir temporairement indisponibles dans le cadre de travaux techniques.</p>
        <p>L’équipe FaceIN s’efforce de faire évoluer le service afin d’améliorer son fonctionnement, sa fiabilité et la protection des données de ses utilisateurs.</p>
        <p>Les évolutions du service ne modifient pas automatiquement les conditions particulières déjà convenues avec un client dans le cadre d’une prestation payante.</p>
      </InformationSection>

      <InformationSection id="contact" title="7. Contact">
        <p>
          Pour toute question concernant les présentes conditions, les offres proposées ou les modalités de souscription, vous pouvez contacter l’équipe FaceIN&nbsp;:{" "}
          <a className="text-link" href={`mailto:${contactEmail}`}><b>{contactEmail}</b></a>
        </p>
        <p>
          Vous pouvez également utiliser le formulaire disponible sur notre page{" "}
          <a className="text-link" href={pageUrl(pageFiles.contact)}>Contact</a>.
        </p>
      </InformationSection>

      <InformationSection id="vigueur" title="8. Entrée en vigueur">
        <p>Les présentes conditions décrivent les modalités actuellement applicables à l’utilisation du service FaceIN et aux offres proposées par l’équipe.</p>
        <p>Elles sont susceptibles d’être mises à jour en fonction de l’évolution du projet et de ses services.</p>
        <p><b>FaceIN - Prouver son identité sans dévoiler ses données.</b></p>
      </InformationSection>
    </InformationPage>
  );
}

export function LegalNoticePage() {
  return (
    <InformationPage
      ribbons="legal"
      title="Mentions légales."
      description="Retrouvez ici les informations légales relatives à l’édition, à l’hébergement et à l’utilisation du site FaceIN."
    >
      <InformationSection>
        <p>Conformément aux dispositions applicables à la publication de services en ligne, cette page présente les informations relatives à l’éditeur du site, à son hébergement, à la propriété intellectuelle et à la gestion des données personnelles.</p>
      </InformationSection>

      <InformationSection id="editeur" title="1. Éditeur du site">
        <dl className="footer-content-page__details">
          <dt>Nom du projet</dt><dd>FaceIN</dd>
          <dt>Nature du projet</dt><dd>Projet étudiant, réalisé dans le cadre d’une SAE de BUT Informatique.</dd>
          <dt>Éditeur</dt><dd>Équipe FaceIN.</dd>
          <dt>Membres de l’équipe</dt>
          <dd>
            <ul>
              <li>Dorian</li>
              <li>Manon</li>
              <li>Raphaël</li>
              <li>Nathan</li>
              <li>Simon</li>
            </ul>
          </dd>
          <dt>Adresse de contact</dt><dd><a className="text-link" href={`mailto:${contactEmail}`}>{contactEmail}</a></dd>
        </dl>
        <p>
          Pour toute question concernant le site, son fonctionnement ou son contenu, vous pouvez également utiliser le formulaire disponible sur notre page{" "}
          <a className="text-link" href={pageUrl(pageFiles.contact)}>Contact</a>.
        </p>
      </InformationSection>

      <InformationSection id="hebergement" title="2. Hébergement du site">
        <p>Le site FaceIN est hébergé sur des machines virtuelles mises à disposition par l’IUT, établissement de formation des membres de l’équipe.</p>
        <p>La publication du site repose sur Tailscale Funnel, un service fourni par Tailscale Inc., qui permet de rendre notre infrastructure accessible depuis Internet en relayant les connexions chiffrées vers les machines hébergeant le service.</p>
        <p>Infrastructure d’hébergement&nbsp;:</p>
        <dl className="footer-content-page__details">
          <dt>Hébergement</dt><dd>Machines virtuelles de l’IUT.</dd>
          <dt>Service de publication</dt><dd>Tailscale Funnel.</dd>
          <dt>Fournisseur du service de publication</dt><dd>Tailscale Inc.</dd>
          <dt>Site du fournisseur</dt><dd><a className="text-link" href="https://tailscale.com" target="_blank" rel="noopener noreferrer">https://tailscale.com</a></dd>
        </dl>
      </InformationSection>

      <InformationSection id="propriete" title="3. Propriété intellectuelle">
        <p>L’ensemble des éléments constituant le site FaceIN, notamment les textes, le logo, les éléments graphiques, les illustrations et les éléments de conception, sont des créations réalisées dans le cadre du projet par l’équipe FaceIN, sauf mention contraire.</p>
        <p>Ces éléments sont protégés par les dispositions applicables en matière de propriété intellectuelle.</p>
        <p>Toute reproduction, représentation, modification, adaptation ou réutilisation de tout ou partie de ces éléments nécessite l’autorisation préalable de leurs titulaires de droits, sauf exceptions prévues par la législation applicable.</p>
        <p>Les éventuels composants, bibliothèques ou ressources provenant de tiers restent soumis à leurs propres licences et conditions d’utilisation.</p>
      </InformationSection>

      <InformationSection id="donnees" title="4. Données personnelles et confidentialité">
        <p>FaceIN accorde une importance particulière à la protection des données personnelles et à la confidentialité de ses utilisateurs.</p>
        <p>Le fonctionnement du service repose notamment sur une analyse biométrique réalisée localement sur l’appareil de l’utilisateur et sur l’utilisation de preuves cryptographiques pour vérifier une identité sans transmettre directement l’image du visage au serveur.</p>
        <p>Les informations relatives aux données collectées, aux traitements réalisés, aux durées de conservation et aux droits des utilisateurs sont détaillées dans notre politique de confidentialité.</p>
        <p>
          Pour en savoir plus, consultez la page{" "}
          <a className="text-link" href={pageUrl(pageFiles.privacy)}>Confidentialité</a>.
        </p>
        <p>
          Pour toute demande concernant vos données personnelles, vous pouvez contacter l’équipe à l’adresse suivante&nbsp;:{" "}
          <a className="text-link" href={`mailto:${contactEmail}`}><b>{contactEmail}</b></a>
        </p>
      </InformationSection>

      <InformationSection id="responsabilite" title="5. Responsabilité">
        <p>L’équipe FaceIN s’efforce de fournir sur ce site des informations aussi exactes et à jour que possible.</p>
        <p>Toutefois, le projet étant susceptible d’évoluer, certaines informations, fonctionnalités ou descriptions peuvent être modifiées au fil de son développement.</p>
        <p>FaceIN étant un projet étudiant en développement, certaines fonctionnalités peuvent être expérimentales, limitées ou temporairement indisponibles.</p>
        <p>L’équipe ne peut garantir une disponibilité permanente du site ni l’absence totale d’erreurs ou d’interruptions.</p>
      </InformationSection>

      <InformationSection id="liens" title="6. Liens externes">
        <p>Le site FaceIN peut contenir des liens vers des sites ou services externes, notamment ceux de partenaires, de fournisseurs ou de ressources documentaires.</p>
        <p>L’équipe FaceIN ne contrôle pas nécessairement le contenu de ces sites tiers et ne peut être tenue responsable de leurs contenus, de leurs pratiques ou de leurs politiques de confidentialité.</p>
        <p>Les utilisateurs sont invités à consulter les conditions et politiques propres à chaque service externe.</p>
      </InformationSection>

      <InformationSection id="contact" title="7. Contact">
        <p>
          Pour toute question relative au site FaceIN, à son contenu, à son fonctionnement ou aux présentes mentions légales, vous pouvez contacter l’équipe&nbsp;:{" "}
          <a className="text-link" href={`mailto:${contactEmail}`}><b>{contactEmail}</b></a>
        </p>
        <p>
          Vous pouvez également utiliser le formulaire disponible sur notre page{" "}
          <a className="text-link" href={pageUrl(pageFiles.contact)}>Contact</a>.
        </p>
        <p><b>FaceIN - Prouver son identité sans dévoiler ses données.</b></p>
      </InformationSection>
    </InformationPage>
  );
}
