import { useState } from "react";
import type { CSSProperties } from "react";
import { motion, useReducedMotion } from "motion/react";
import { pageFiles, pageUrl } from "../app/navigation";
import { Reveal } from "../components/ui/Reveal";
import { SectionHeading } from "../components/ui/SectionHeading";

/**
 * Offres destinées aux entreprises qui intègrent FaceIN : les utilisateurs finaux ne paient jamais.
 * Le prix suit le nombre d'utilisateurs actifs dans le mois sur le site du partenaire.
 */
const offers = [
  {
    name: "Découverte",
    level: 1,
    description: "Pour tester l’intégration sur un site de test.",
    price: "Gratuit",
    cadence: "jusqu’à 500 utilisateurs actifs",
    action: "Créer un compte partenaire",
    features: [
      "Pop-up FaceIN prête à intégrer",
      "Vérification du jeton par l’API",
      "Contrôlée par 3 vérificateurs indépendants",
      "Détection du vivant et passkey",
      "1 site autorisé",
    ],
  },
  {
    name: "Essentiel",
    level: 2,
    description: "Pour un site en production avec un trafic modéré.",
    price: "19 €",
    cadence: "par mois, 5 000 utilisateurs actifs",
    action: "Nous contacter",
    features: [
      "Tout de l’offre Découverte",
      "Usage commercial",
      "3 sites autorisés",
      "Support par e-mail",
    ],
  },
  {
    name: "Pro",
    level: 3,
    description: "Pour les services à fort trafic.",
    price: "49 €",
    cadence: "par mois, 25 000 utilisateurs actifs",
    action: "Nous contacter",
    features: [
      "Tout de l’offre Essentiel",
      "Révocation des jetons",
      "Sites autorisés illimités",
      "Support prioritaire",
    ],
    featured: true,
  },
  {
    name: "Entreprise",
    level: 4,
    description: "Pour les organisations et leurs équipes.",
    price: "Sur devis",
    cadence: "selon le volume de connexions",
    action: "Nous contacter",
    features: [
      "Tout de l’offre Pro",
      "Volume adapté à votre trafic",
      "Accompagnement par l’équipe FaceIN",
    ],
  },
];

/** « oui » et « non » s'affichent en coche ou en tiret ; le reste tel quel. */
const YES = "oui";
const NO = "non";

const comparisons = [
  ["Utilisateurs actifs inclus", "500", "5 000", "25 000", "Sur mesure"],
  ["Au-delà du volume inclus", "Bloqué", "0,004 € / utilisateur", "0,002 € / utilisateur", "Dégressif"],
  ["Usage commercial", NO, YES, YES, YES],
  ["Preuve ZKP et consensus 2 sur 3", YES, YES, YES, YES],
  ["Détection du vivant et passkey", YES, YES, YES, YES],
  ["Sites autorisés", "1", "3", "Illimités", "Illimités"],
  ["Révocation des jetons", NO, NO, YES, YES],
  ["Support", "Documentation", "E-mail", "Prioritaire", "Dédié"],
  ["Tarification", "Gratuit", "19 € / mois", "49 € / mois", "Sur devis"],
];

const questions = [
  ["Mes utilisateurs devront-ils payer ?", "Non, jamais. FaceIN est gratuit pour les personnes qui se connectent. Seule l’entreprise qui l’intègre sur son site paie, selon son trafic."],
  ["Qu’est-ce qu’un utilisateur actif ?", "Une personne qui s’est connectée au moins une fois à votre site dans le mois."],
  ["Puis-je changer d’offre ?", "Oui. Contactez-nous et nous adaptons votre formule à votre trafic."],
  ["Comment fonctionne l’offre Entreprise ?", "Le tarif est établi selon votre volume de connexions, avec un accompagnement par l’équipe FaceIN."],
];

type OfferName = (typeof offers)[number]["name"];

function ComparisonValue({ value }: { value: string }) {
  if (value === YES) return <span className="comparison-table__yes" aria-label="Inclus">✓</span>;
  if (value === NO) return <span className="comparison-table__no" aria-label="Non inclus">–</span>;
  return <>{value}</>;
}

/** Hiérarchie lisible des quatre offres : un volume d'utilisateurs actifs croissant. */
function OfferLadder({ active, onSelect }: { active: OfferName | null; onSelect: (name: OfferName | null) => void }) {
  const reduce = useReducedMotion();
  return (
    <figure className="offer-ladder">
      <figcaption>Utilisateurs actifs inclus par mois</figcaption>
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
  // Chaque offre a sa couleur (tone-1 à 4), identique sur sa carte, sa barre et sa colonne du comparatif.
  const tone = (name: OfferName) => `tone-${offers.findIndex((offer) => offer.name === name) + 1}`;
  const columnClass = (name: OfferName) => {
    const featured = offers.find((offer) => offer.name === name)?.featured ? " is-featured" : "";
    return `${tone(name)}${featured}${active === name ? " is-highlight" : active ? " is-dim" : ""}`;
  };

  return (
    <div className="page-pricing">
      <section className="page-hero grid-lines">
        <div className="container page-hero__inner">
          <div>
          <h1>Gratuit pour vos utilisateurs, <span>adapté à votre trafic.</span></h1>
          <p className="note">FaceIN ne coûte rien aux personnes qui se connectent. Votre entreprise commence gratuitement, puis choisit l’offre qui suit le nombre d’utilisateurs actifs sur son site.</p>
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
                <p className="pricing-card__level" aria-label={`Niveau ${offer.level} sur ${offers.length}`}>{offers.map((o) => <i key={o.level} className={o.level <= offer.level ? "is-on" : ""} aria-hidden="true" />)}</p>
                <h2>{offer.name}</h2>
                <p>{offer.description}</p>
                <div className="pricing-price"><strong>{offer.price}</strong><span>{offer.cadence}</span></div>
                <a className={`button ${offer.featured ? "button-primary" : "button-outline"} button-full`} href={pageUrl(pageFiles.contact)}>{offer.action}</a>
                <ul>{offer.features.map((feature) => <li key={feature}><span aria-hidden="true">✓</span>{feature}</li>)}</ul>
                <a className="text-link pricing-card__compare" href={pageUrl(pageFiles.pricing, "comparatif")} onClick={() => setActive(offer.name)}>Comparer cette offre <span className="button-arrow" aria-hidden="true" /></a>
              </div>
            </Reveal>
          ))}
        </div>
      </section>
      <section className="container section-padding" id="comparatif">
        <SectionHeading title="Comparer les offres." align="center" />
        <div className="comparison-table-wrap">
          <table className="comparison-table">
            <thead><tr><th scope="col"><span className="sr-only">Fonctionnalité</span></th>{offers.map((offer) => (
              <th scope="col" key={offer.name} className={columnClass(offer.name)}>
                <span className="comparison-table__offer"><i aria-hidden="true" />{offer.name}</span>
              </th>
            ))}</tr></thead>
            <tbody>{comparisons.map(([feature, ...values]) => (
              <tr key={feature}><th scope="row">{feature}</th>{values.map((value, index) => <td key={offers[index].name} className={columnClass(offers[index].name)}><ComparisonValue value={value} /></td>)}</tr>
            ))}</tbody>
          </table>
        </div>
      </section>
      <section className="container section-padding">
        <SectionHeading title="Une question sur les formules ?" align="center" />
        <div className="faq-list">
          {questions.map(([question, answer]) => <details key={question}><summary>{question}<span className="accordion-plus" aria-hidden="true" /></summary><p>{answer}</p></details>)}
        </div>
      </section>
    </div>
  );
}
