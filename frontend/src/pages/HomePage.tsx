import { pageFiles, pageUrl } from "../app/navigation";
import { AsciiFace } from "../components/visuals/ascii-face/AsciiFace";
import { RevocationPropagation } from "../components/home/RevocationPropagation";
import { CodeBlock } from "../components/ui/CodeBlock";
import { WidgetCard } from "../components/home/WidgetCard";
import { LeakIntro } from "../components/home/LeakIntro";
import { IdentityVisual, NetworkVisual, PartnerLoginVisual, ProofVisual, StorageVisual } from "../components/home/Widgets";
import { BrandMark } from "../components/ui/BrandMark";
import { DemoBanner } from "../features/home/components/DemoBanner";

const compatibility = [
  "Visage analysé sur l’appareil",
  "Aucune image envoyée",
  "Sans mot de passe",
  "Un visage, plusieurs sites",
  "Windows Hello, Face ID",
  "Protection anti-photo",
  "Désactivation en cas de perte",
  "Trois serveurs indépendants",
  "Accord de 2 serveurs sur 3",
];

function TrustTicker() {
  return (
      <div className="trust-ticker" aria-label="Briques et objectifs du projet">
      {/* Défilement limité à la largeur du contenu : les fondus tombent sur les lignes de la grille. */}
      <div className="trust-ticker__viewport">
        <div className="trust-ticker__track">
          {[...compatibility, ...compatibility].map((item, index) => (
            <span key={`${item}-${index}`} aria-hidden={index >= compatibility.length}>{item}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

const benefits = [
  {
    title: "Une connexion sans mot de passe",
    detail: "Votre visage et le déverrouillage de votre appareil (Windows Hello, Face ID, empreinte…) suffisent : aucun mot de passe à retenir, à réutiliser ou à se faire voler.",
  },
  {
    title: "Un visage qui reste sur votre appareil",
    detail: "L’image de la caméra est analysée dans votre navigateur. Ce qui permet de vous reconnaître reste sur votre appareil. Rien de votre visage n’est envoyé.",
  },
  {
    title: "Appareil perdu : un accès coupé aussitôt",
    detail: "Vous désactivez votre compte et les serveurs de vérification cessent de l’accepter. La désactivation n’est validée qu’une fois confirmée par la majorité d’entre eux : personne ne peut plus se connecter avec l’ancien appareil.",
  },
];

export function HomePage() {
  return (
    <div className="home-page">
      <section className="home-hero grid-lines">
        <AsciiFace className="home-hero__face" />
        <div className="container home-hero__inner">
          {/* Pas d'apparition en fondu : le texte du hero est visible dès le premier affichage, en même temps que la navigation. */}
          <div className="home-hero__copy">
            <p className="hero-kpis">
              <span>Projet étudiant <b>en développement</b></span>
              <i aria-hidden="true" />
              <span>Vérification de bout en bout <b>en ligne</b></span>
            </p>
            <h1>
              Se connecter avec son visage, sans jamais l’envoyer.
            </h1>
            <p className="hero-footnote">FaceIN vous reconnaît grâce à votre visage, directement sur votre appareil. Le site où vous vous connectez reçoit seulement la confirmation que c’est bien vous, jamais votre image.</p>
            <div className="button-row">
              <a className="button button-primary" href={pageFiles.howItWorks}>Découvrir le fonctionnement <span className="button-arrow" aria-hidden="true" /></a>
              <a className="button button-outline" href={pageUrl(pageFiles.howItWorks, "architecture")}>Comment c’est protégé <span className="button-arrow" aria-hidden="true" /></a>
            </div>
            <p className="hero-footnote"><span>Biométrie traitée localement.</span>{" "}<span>Preuve vérifiée par le réseau de nœuds.</span></p>
            <p className="hero-footnote hero-footnote--status">{prototypeStatus}</p>
          </div>
        </div>
      </section>

      <TrustTicker />

      <LeakIntro />

      <section className="home-section grid-lines">
        <div className="container">
          <div className="section-lead">
            <p className="lead-label">Le problème</p>
            <h2>Un visage ne se change pas comme un mot de passe. Avec FaceIN, il ne quitte jamais votre appareil.</h2>
          </div>
          <div className="widget-grid widget-grid--two">
            <WidgetCard className="widget--partner" story="partner" label="Connexion à un service partenaire" title="Se connecter à un service partenaire" description="Le site demande une vérification, votre appareil la fait lui-même et seule une réponse « Oui, c’est bien vous » revient au site.">
              {() => <PartnerLoginVisual />}
            </WidgetCard>
            <WidgetCard className="widget--security" story="storage" label="Que garde le serveur ?" title="Que garde le serveur ?" description="Trois façons de se connecter, comparées : ce que le site garde, ce qui part à chaque connexion et ce qu’une fuite de données exposerait. Les tailles sont des ordres de grandeur.">
              {() => <StorageVisual />}
            </WidgetCard>
          </div>
          <div className="section-lead">
            <p className="lead-label">FaceIN en quelques mots</p>
            <h2>Trois garanties pour une identité qui vous appartient.</h2>
            <p>Votre visage analysé sur votre appareil, une preuve que c’est bien vous, et plusieurs serveurs indépendants qui la vérifient.</p>
          </div>
          <div className="widget-grid widget-grid--three">
            <WidgetCard className="widget--proof" story="proof" label="Prouver sans montrer" title="Prouver sans montrer" description="Le cœur de FaceIN : prouver que c’est bien votre visage sans jamais l’envoyer. Suivez le trajet des informations, de votre appareil jusqu’à la réponse.">
              {() => <ProofVisual />}
            </WidgetCard>
            <WidgetCard className="widget--identity" story="identity" label="Une identité liée à votre appareil" title="Une identité liée à votre appareil" description="Votre compte FaceIN est attaché à votre appareil et protégé par son déverrouillage. Ce qui sert à vous reconnaître y reste ; FaceIN garde seulement un code de contrôle, impossible à retransformer en visage.">
              {() => <IdentityVisual />}
            </WidgetCard>
            <WidgetCard className="widget--network" story="network" label="Plusieurs noeuds, pas un seul" title="Plusieurs noeuds, pas un seul" description="Plutôt qu’un noeud unique, trois noeuds indépendants vérifient chaque connexion. Elle n’est acceptée que si au moins deux d’entre eux sont d’accord.">
              {() => <NetworkVisual />}
            </WidgetCard>
          </div>
        </div>
      </section>

      <section className="home-section home-section--tight grid-lines">
        <div className="container"><DemoBanner /></div>
      </section>

      <section className="security-section grid-lines" id="security">
        <div className="container">
          <div className="revocation-block">
            <div className="revocation-block__copy">
              <p className="lead-label">Appareil perdu : que se passe-t-il ?</p>
              <h3>Vous signalez la perte, votre compte est bloqué sur tous les serveurs.</h3>
              <p>FaceIN ne peut pas deviner qu’un appareil a été perdu ou volé : c’est vous qui le signalez. Depuis un onglet où vous êtes encore connecté, supprimez votre compte dans Mon espace ; sinon, <a className="text-link" href={pageUrl(pageFiles.contact)}>écrivez-nous</a> et l’équipe bloque le compte après vérification.</p>
              <p>Dès que la majorité des serveurs est informée, plus personne ne peut se connecter à votre compte avec l’ancien appareil.</p>
            </div>
            <RevocationPropagation />
          </div>
          <div className="people-grid" id="team">
            <div className="people-intro">
              <p className="lead-label">Vos données, votre contrôle.</p>
              <h2>La sécurité dès la conception.</h2>
              <h3>Pour vous : votre visage ne devient pas une donnée stockée ailleurs</h3>
              <p>Les serveurs ne reçoivent jamais votre image ni rien qui permette de la reconstituer : seulement la preuve que c’est bien vous. Vous pouvez supprimer votre compte à tout moment depuis Mon espace.</p>
              <a className="button button-primary" href={pageUrl(pageFiles.signup)}>Créer mon identité FaceIN <span className="button-arrow" aria-hidden="true" /></a>
            </div>
            <div className="accordion-list">
              {benefits.map((item, index) => (
                <details key={item.title} open={index === 0}>
                  <summary>{item.title}<span className="accordion-plus" aria-hidden="true" /></summary>
                  <p>{item.detail}</p>
                </details>
              ))}
            </div>
          </div>
          <div className="audience-grid">
            <article><h3>Pour les services.</h3><p>Chaque site partenaire reçoit une confirmation signée, valable pour lui seul et pour une durée limitée, qu’il vérifie avant d’ouvrir la session.</p><a className="text-link" href={pageFiles.integration}>Intégrer FaceIN <span className="button-arrow" aria-hidden="true" /></a></article>
            <article><h3>Protection contre la fraude.</h3><p>De petits gestes demandés au hasard (cligner des yeux, tourner la tête) et une détection des photos écartent les tentatives simples. Chaque connexion ne sert qu’une fois.</p><a className="text-link" href={pageUrl(pageFiles.howItWorks, "privacy")}>En savoir plus <span className="button-arrow" aria-hidden="true" /></a></article>
            <article><h3>Des serveurs qui se surveillent.</h3><p>Les serveurs comparent régulièrement leurs données : si l’un d’eux diverge, c’est détecté et corrigé automatiquement.</p><a className="text-link" href={pageUrl(pageFiles.howItWorks, "revocation")}>En savoir plus <span className="button-arrow" aria-hidden="true" /></a></article>
          </div>
        </div>
      </section>

      <section className="developer-section" id="developers">
        <div className="container">
          <div className="developer-heading">
            <div>
            <p className="lead-label lead-label--light">Pour les développeurs.</p>
            <h2>Intégrez FaceIN en quelques lignes.</h2>
            <p>Un bouton sur votre site, une vérification de jeton sur votre serveur.</p>
            </div>
            <dl className="developer-stats">
            <div><dt>1</dt><dd>bouton à intégrer</dd></div>
            <div><dt>1</dt><dd>jeton signé à vérifier</dd></div>
            <div><dt>0</dt><dd>donnée biométrique reçue</dd></div>
            </dl>
          </div>
          <div className="developer-demo">
            <CodeBlock label="index.html" code={`<button id="facein">\n  Se connecter avec FaceIN\n</button>\n\n<script>\n  facein.onclick = () => location.assign(\n    "https://facein.example/connexion" +\n    "?service=votre-service&retour=" +\n    encodeURIComponent(location.href));\n</script>`} />
            <div className="developer-preview">
              <span>Résultat</span>
              <div className="developer-preview__canvas">
                <a className="facein-button" href={pageUrl(pageFiles.connection)}><BrandMark inverted /> Se connecter avec FaceIN</a>
              </div>
            </div>
          </div>
          <div className="developer-resources">
            <article><h3>Bouton de connexion.</h3><p>Ajoutez le bouton « Se connecter avec FaceIN » et personnalisez son apparence.</p><a className="text-link" href={pageUrl(pageFiles.integration, "redirect")}>Voir l’exemple <span className="button-arrow" aria-hidden="true" /></a></article>
            <article><h3>Redirection FaceIN.</h3><p>Votre page envoie le visiteur sur FaceIN, qui le ramène avec un jeton une fois la vérification terminée.</p><a className="text-link" href={pageUrl(pageFiles.integration, "redirect")}>Voir le script <span className="button-arrow" aria-hidden="true" /></a></article>
            <article><h3>Module Python.</h3><p>Vérifiez le jeton côté serveur avec <code>facein_verify</code> avant d’ouvrir une session.</p><a className="text-link" href={pageUrl(pageFiles.integration, "verify-token")}>Voir l’exemple <span className="button-arrow" aria-hidden="true" /></a></article>
          </div>
        </div>
      </section>

      <section className="home-section home-section--tight grid-lines">
        <div className="container closing-section">
          <div>
            <h2>Prêt à vous connecter sans mot de passe ?</h2>
            <p>Créez votre identité FaceIN en quelques secondes, avec la caméra et le déverrouillage de votre appareil.</p>
            <div className="button-row">
              <a className="button button-primary" href={pageUrl(pageFiles.signup)}>Créer mon identité <span className="button-arrow" aria-hidden="true" /></a>
              <a className="button button-outline" href={pageUrl(pageFiles.demo, "utilisateur")}>Voir la démo</a>
            </div>
          </div>
          <div className="closing-links">
            <article><h3>Offres</h3><p>Des formules adaptées à la taille de votre service.</p><a className="text-link" href={pageFiles.pricing}>Voir les offres <span className="button-arrow" aria-hidden="true" /></a></article>
            <article><h3>Guide d’intégration</h3><p>Toutes les étapes pour ajouter FaceIN à votre site.</p><a className="text-link" href={pageFiles.integration}>Lire le guide <span className="button-arrow" aria-hidden="true" /></a></article>
          </div>
        </div>
      </section>
    </div>
  );
}
