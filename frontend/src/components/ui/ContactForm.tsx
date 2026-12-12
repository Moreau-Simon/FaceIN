import { useState, type FormEvent } from "react";
import { contactEmail } from "../../app/content";
import { pageFiles, pageUrl } from "../../app/navigation";
import { sendContactMessage } from "../../lib/facein/api";
import { friendlyError } from "../../lib/facein/errors";

type Status = { kind: "idle" | "sending" | "sent" | "error"; text: string };

export function ContactForm() {
  const [status, setStatus] = useState<Status>({ kind: "idle", text: "" });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status.kind === "sending") return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setStatus({ kind: "sending", text: "Envoi en cours…" });
    try {
      const reponse = await sendContactMessage({
        nom: String(data.get("name") ?? ""),
        email: String(data.get("email") ?? ""),
        message: String(data.get("message") ?? ""),
        site_web: String(data.get("site_web") ?? ""),
      });
      form.reset();
      setStatus({ kind: "sent", text: reponse.message });
    } catch (error) {
      const detail = friendlyError(error, "L’envoi a échoué.");
      setStatus({ kind: "error", text: `${detail} Vous pouvez aussi écrire à ${contactEmail}.` });
    }
  }

  return (
    <form className="contact-form" onSubmit={(event) => void submit(event)}>
      <label className="field"><span>Nom</span><input name="name" autoComplete="name" required maxLength={100} /></label>
      <label className="field"><span>Adresse e-mail</span><input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
      <label className="field contact-form__message">
        <span>Message</span>
        <textarea name="message" rows={5} required minLength={10} maxLength={5000} />
      </label>
      {/* Champ piège : masqué aux visiteurs, rempli par les robots (message ignoré). */}
      <div className="contact-form__trap" aria-hidden="true">
        <label>Site web<input name="site_web" tabIndex={-1} autoComplete="off" /></label>
      </div>
      <p className="contact-form__privacy">
        Vos nom, adresse et message servent uniquement à vous répondre. Ils sont lus par l’équipe FaceIN et
        supprimés au plus tard un an après l’envoi. <a href={pageUrl(pageFiles.privacy, "contact")}>En savoir plus</a>.
      </p>
      <div className="contact-form__foot">
        <button className="button button-primary" type="submit" disabled={status.kind === "sending"}>
          {status.kind === "sending" ? "Envoi…" : "Envoyer le message"}
        </button>
        <p
          className={`contact-form__status${status.kind === "error" ? " contact-form__status--error" : ""}${status.kind === "sent" ? " contact-form__status--ok" : ""}`}
          role="status"
          aria-live="polite"
        >
          {status.text}
        </p>
      </div>
    </form>
  );
}
