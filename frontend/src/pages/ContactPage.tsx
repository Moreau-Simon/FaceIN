import { contactEmail } from "../app/content";
import { pageFiles, pageUrl } from "../app/navigation";
import { ContactForm } from "../components/ui/ContactForm";

/** Page Contact : seul endroit du site où se trouve le formulaire. */
export function ContactPage() {
  return (
    <div className="contact-page">
      <section className="page-hero page-hero--single grid-lines">
        <div className="container page-hero__inner">
          <div>
            <p className="lead-label">Contact</p>
            <h1>Contactez l’équipe FaceIN.</h1>
            <p className="note">Une question, un projet d’intégration ou une demande sur vos données : écrivez-nous, nous répondons par e-mail.</p>
          </div>
        </div>
      </section>

      <section className="home-section grid-lines" aria-labelledby="contact-title">
        <div className="container contact-section">
          <div className="contact-section__intro">
            <h2 id="contact-title">Votre message</h2>
            <p>Tous les champs sont obligatoires.</p>
            <ul className="contact-page__reasons">
              <li><b>Intégrer FaceIN</b> à votre site : décrivez votre service, nous vous envoyons votre identifiant.</li>
              <li><b>Vos données</b> : accès, rectification ou effacement. Vous pouvez aussi supprimer votre compte depuis <a href={pageUrl(pageFiles.espace)}>votre espace</a>.</li>
              <li><b>Une question</b> sur le projet ou son fonctionnement.</li>
            </ul>
          </div>
          <ContactForm />
        </div>
        <p className="container note contact-note">Vous préférez l’e-mail ? Écrivez à <a href={`mailto:${contactEmail}`}>{contactEmail}</a>.</p>
      </section>
    </div>
  );
}
