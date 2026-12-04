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
    description: "Une formule individuelle indicative.",
    price: "Gratuit",
    cadence: "tarif indicatif",
    action: "Découvrir le parcours",
    features: [
      "Compte de démonstration",
      "Parcours de connexion visé",
      "Révocation à définir",
      "Renouvellement à définir",
    ],
  },
  {
    name: "Renforcée",
    level: 2,
    description: "Une piste pour les usages demandant plus de garanties.",
    price: "2,99 €",
    cadence: "par mois · tarif indicatif",
    action: "Voir le parcours",
    features: [
      "Tout de l’offre Standard",
      "Niveau de vérification renforcé (cible)",
      "Options à définir avec l’équipe",
    ],
    featured: true,
  },
  {
    name: "Enterprise",
    level: 3,
    description: "Une formule à construire avec les organisations.",
    price: "Sur devis",
    cadence: "tarif indicatif",
    action: "Nous contacter",
    features: [
      "Tarif adapté à la taille du groupe",
      "Abonnement centralisé pour l’équipe",
      "Contactez-nous pour définir votre offre",
    ],
  },
];

const comparisons = [
  ["Usage", "Individuel", "Individuel", "Par groupe"],
  ["Niveau de vérification", "Standard", "Renforcé", "Selon l’offre"],
  ["Disponibilité", "À venir", "À venir", "À venir"],
  ["Abonnement", "Individuel", "Individuel", "Par groupe"],
  ["Tarification", "Gratuit (indicatif)", "2,99 € / mois (indicatif)", "Selon la taille du groupe"],
];

const questions = [
  ["Puis-je changer d’offre ?", "Les modalités de changement d’offre restent à définir avec la mise en service des abonnements."],
  ["Que change une offre renforcée ?", "Le niveau de vérification et les garanties associées restent à préciser. Aucun vecteur de 256 valeurs n’est implémenté à ce stade."],
  ["Comment fonctionne l’offre Enterprise ?", "Enterprise est une piste d’abonnement par groupe, dont le tarif serait établi selon la taille de l’équipe."],
];

type OfferName = (typeof offers)[number]["name"];

/** Hiérarchie lisible des trois offres : un niveau de vérification croissant, tous indicatifs. */
function OfferLadder({ active, onSelect }: { active: OfferName | null; onSelect: (name: OfferName | null) => void }) {
  const reduce = useReducedMotion();
  return (
    <figure className="offer-ladder">
      <figcaption>Niveau de vérification visé <span className="tag">indicatif</span></figcaption>
      <div className="offer-ladder__bars">
        {offers.map((offer, index) => (
          <button
            key={offer.name}
            type="button"
            className={`offer-ladder__bar${active === offer.name ? " is-active" : ""}${offer.featured ? " is-featured" : ""}`}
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
  const columnClass = (name: OfferName) => (active === name ? "is-highlight" : active ? "is-dim" : "");

  return (
    <div className="page-pricing">
      <section className="page-hero grid-lines">
        <div className="container page-hero__inner">
          <div>
          <p className="lead-label">Offres envisagées.</p>
          <h1>Des formules à définir <span>avec les premiers services.</span></h1>
          <p className="note">Les montants ci-dessous sont indicatifs. Aucun abonnement ni paiement n’est opérationnel.</p>
          </div>
          <OfferLadder active={active} onSelect={setActive} />
        </div>
      </section>
      <section className="container section-padding">
        <div className="pricing-grid" onPointerLeave={() => setActive(null)}>
          {offers.map((offer, index) => (
            <Reveal className={`pricing-card${offer.featured ? " pricing-card--featured" : ""}${active === offer.name ? " is-active" : ""}`} key={offer.name} delay={index * 0.07}>
              <div className="pricing-card__inner" onPointerEnter={() => setActive(offer.name)} onFocus={() => setActive(offer.name)}>
                {offer.featured && <span className="pricing-recommended">Exemple</span>}
                <p className="pricing-card__level" aria-label={`Niveau ${offer.level} sur 3`}>{[1, 2, 3].map((n) => <i key={n} className={n <= offer.level ? "is-on" : ""} aria-hidden="true" />)}</p>
                <h2>{offer.name}</h2>
                <p>{offer.description}</p>
                <div className="pricing-price"><strong>{offer.price}</strong><span>{offer.cadence}</span></div>
                <a className={`button ${offer.featured ? "button-primary" : "button-outline"} button-full`} href={offer.name === "Enterprise" ? pageUrl(pageFiles.home, "contact") : pageUrl(pageFiles.demo, "partenaire")}>{offer.action}</a>
                <ul>{offer.features.map((feature) => <li key={feature}><span aria-hidden="true">✓</span>{feature}</li>)}</ul>
                <a className="text-link pricing-card__compare" href="#comparatif" onClick={() => setActive(offer.name)}>Comparer cette offre <span className="button-arrow" aria-hidden="true" /></a>
              </div>
            </Reveal>
          ))}
        </div>
        <p className="note pricing-note">Offres indicatives : aucun paiement n’est possible sur ce site.</p>
      </section>
      <section className="container section-padding" id="comparatif">
        <SectionHeading eyebrow="Comparer les offres." title="Les fonctionnalités prévues." align="center" />
        <div className="comparison-table-wrap">
          <table className="comparison-table">
            <thead><tr><th scope="col">Fonctionnalité</th>{offers.map((offer) => (
              <th scope="col" key={offer.name} className={columnClass(offer.name)}>
                <button type="button" className="comparison-table__pick" aria-pressed={active === offer.name} onClick={() => setActive(active === offer.name ? null : offer.name)}>{offer.name}</button>
              </th>
            ))}</tr></thead>
            <tbody>{comparisons.map(([feature, ...values]) => (
              <tr key={feature}><th scope="row">{feature}</th>{values.map((value, index) => <td key={offers[index].name} className={columnClass(offers[index].name)}>{value}</td>)}</tr>
            ))}</tbody>
          </table>
        </div>
        <p className="note">Les tarifs sont indicatifs : aucun abonnement ni paiement n’est relié à un service de facturation. Cliquez sur le nom d’une offre pour la surligner.</p>
      </section>
      <section className="container section-padding">
        <SectionHeading eyebrow="Questions sur les offres." title="Une question sur les formules ?" align="center" />
        <div className="faq-list">
          {questions.map(([question, answer]) => <details key={question}><summary>{question}<span className="accordion-plus" aria-hidden="true" /></summary><p>{answer}</p></details>)}
        </div>
      </section>
    </div>
  );
}
