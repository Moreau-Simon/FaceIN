import { useState } from "react";
import type { CSSProperties } from "react";
import { motion, useReducedMotion } from "motion/react";
import { pageFiles, pageUrl } from "../app/navigation";
import { Reveal } from "../components/ui/Reveal";
import { SectionHeading } from "../components/ui/SectionHeading";

const offers = [
  {
    name: "Standard",
    level: 1,
    description: "Pour vous connecter sans mot de passe, au quotidien.",
    price: "Gratuit",
    cadence: "sans engagement",
    action: "Créer mon compte",
    features: [
      "Connexion par le visage et le déverrouillage de l’appareil",
      "Contrôlée par 3 vérificateurs indépendants",
      "Désactivation en cas d’appareil perdu",
      "Suppression du compte à tout moment",
    ],
  },
  {
    name: "Renforcée",
    level: 2,
    description: "Pour les usages qui demandent plus de garanties.",
    price: "2,99 €",
    cadence: "par mois",
    action: "Nous contacter",
    features: [
      "Tout de l’offre Standard",
      "Niveau de vérification renforcé",
      "Accompagnement par l’équipe FaceIN",
    ],
    featured: true,
  },
  {
    name: "Enterprise",
    level: 3,
    description: "Pour les organisations et leurs équipes.",
    price: "Sur devis",
    cadence: "selon la taille du groupe",
    action: "Nous contacter",
    features: [
      "Tarif adapté à la taille du groupe",
      "Abonnement centralisé pour l’équipe",
      "Offre construite avec vous",
    ],
  },
];

const comparisons = [
  ["Usage", "Individuel", "Individuel", "Par groupe"],
  ["Niveau de vérification", "Standard", "Renforcé", "Selon l’offre"],
  ["Abonnement", "Individuel", "Individuel", "Par groupe"],
  ["Tarification", "Gratuit", "2,99 € / mois", "Selon la taille du groupe"],
];

const questions = [
  ["Puis-je changer d’offre ?", "Oui. Contactez-nous et nous adaptons votre formule à vos besoins."],
  ["Que change une offre renforcée ?", "Elle s’adresse aux services qui ont besoin d’un niveau de vérification plus exigeant. Contactez-nous pour en connaître le détail."],
  ["Comment fonctionne l’offre Enterprise ?", "Enterprise est un abonnement par groupe, dont le tarif est établi selon la taille de votre équipe."],
];

type OfferName = (typeof offers)[number]["name"];

/** Hiérarchie lisible des trois offres : un niveau de vérification croissant. */
function OfferLadder({ active, onSelect }: { active: OfferName | null; onSelect: (name: OfferName | null) => void }) {
  const reduce = useReducedMotion();
  return (
    <figure className="offer-ladder">
      <figcaption>Niveau de vérification</figcaption>
      <div className="offer-ladder__bars">
        {offers.map((offer, index) => (
          <button
            key={offer.name}
            type="button"
            className={`offer-ladder__bar tone-${index + 1}${active === offer.name ? " is-active" : ""}`}
            aria-pressed={active === offer.name}
            onClick={() => onSelect(active === offer.name ? null : offer.name)}
          >
            <motion.span
              className="offer-ladder__fill"
              style={{ "--lv": offer.level } as CSSProperties}
              initial={reduce ? false : { scaleY: 0 }}
              animate={{ scaleY: 1 }}
              transition={{ delay: 0.15 + index * 0.12, type: "spring", stiffness: 160, damping: 20 }}
            />
            <span className="offer-ladder__name">{offer.name}</span>
            <span className="offer-ladder__price">{offer.price}</span>
          </button>
        ))}
      </div>
    </figure>
  );
}

export function PricingPage() {
  // Offre mise en avant au survol / focus d'une carte : la même colonne est surlignée dans le comparatif.
  const [active, setActive] = useState<OfferName | null>(null);
  // Chaque offre a sa couleur (tone-1 à 3), identique sur sa carte et dans sa colonne du comparatif.
  const tone = (name: OfferName) => `tone-${offers.findIndex((offer) => offer.name === name) + 1}`;
  const columnClass = (name: OfferName) => `${tone(name)}${active === name ? " is-highlight" : active ? " is-dim" : ""}`;

  return (
    <div className="page-pricing">
      <section className="page-hero grid-lines">
        <div className="container page-hero__inner">
          <div>
          <p className="lead-label">Offres</p>
          <h1>Une formule pour chaque usage, <span>du particulier à l’entreprise.</span></h1>
          <p className="note">Commencez gratuitement, puis choisissez le niveau de vérification adapté à votre service.</p>
          </div>
          <OfferLadder active={active} onSelect={setActive} />
        </div>
      </section>
      <section className="container section-padding">
        <div className="pricing-grid" onPointerLeave={() => setActive(null)}>
          {offers.map((offer, index) => (
            <Reveal className={`pricing-card ${tone(offer.name)}${offer.featured ? " pricing-card--featured" : ""}${active === offer.name ? " is-active" : ""}`} key={offer.name} delay={index * 0.07}>
              <div className="pricing-card__inner" onPointerEnter={() => setActive(offer.name)} onFocus={() => setActive(offer.name)}>
                {offer.featured && <span className="pricing-recommended">Recommandée</span>}
                <p className="pricing-card__level" aria-label={`Niveau ${offer.level} sur 3`}>{[1, 2, 3].map((n) => <i key={n} className={n <= offer.level ? "is-on" : ""} aria-hidden="true" />)}</p>
                <h2>{offer.name}</h2>
                <p>{offer.description}</p>
                <div className="pricing-price"><strong>{offer.price}</strong><span>{offer.cadence}</span></div>
                <a className={`button ${offer.featured ? "button-primary" : "button-outline"} button-full`} href={offer.level === 1 ? pageUrl(pageFiles.signup) : pageUrl(pageFiles.contact)}>{offer.action}</a>
                <ul>{offer.features.map((feature) => <li key={feature}><span aria-hidden="true">✓</span>{feature}</li>)}</ul>
                <a className="text-link pricing-card__compare" href={pageUrl(pageFiles.pricing, "comparatif")} onClick={() => setActive(offer.name)}>Comparer cette offre <span className="button-arrow" aria-hidden="true" /></a>
              </div>
            </Reveal>
          ))}
        </div>
      </section>
      <section className="container section-padding" id="comparatif">
        <SectionHeading eyebrow="Comparer les offres" title="Les fonctionnalités incluses." align="center" />
        <div className="comparison-table-wrap">
          <table className="comparison-table">
            <thead><tr><th scope="col">Fonctionnalité</th>{offers.map((offer) => (
              <th scope="col" key={offer.name} className={columnClass(offer.name)}>
                <span className="comparison-table__offer"><i aria-hidden="true" />{offer.name}</span>
              </th>
            ))}</tr></thead>
            <tbody>{comparisons.map(([feature, ...values]) => (
              <tr key={feature}><th scope="row">{feature}</th>{values.map((value, index) => <td key={offers[index].name} className={columnClass(offers[index].name)}>{value}</td>)}</tr>
            ))}</tbody>
          </table>
        </div>
      </section>
      <section className="container section-padding">
        <SectionHeading eyebrow="Questions sur les offres" title="Une question sur les formules ?" align="center" />
        <div className="faq-list">
          {questions.map(([question, answer]) => <details key={question}><summary>{question}<span className="accordion-plus" aria-hidden="true" /></summary><p>{answer}</p></details>)}
        </div>
      </section>
    </div>
  );
}
