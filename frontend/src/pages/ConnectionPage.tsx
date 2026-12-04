import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactNode, RefObject } from "react";
import { pageFiles, pageUrl } from "../app/navigation";
import { RibbonArtwork } from "../components/visuals/Artwork";

/*
 * Espace connexion / inscription — 100 % frontend.
 * Aucun appel réseau, aucune caméra, aucune authentification : les formulaires valident la saisie
 * puis affichent clairement que la fonction n'est pas encore disponible.
 * Inspiré de src/features/connection/ConnectionPage.tsx (arbre inactif), sans le moteur biométrique.
 */

type View = "accueil" | "register" | "login";
const views: View[] = ["accueil", "register", "login"];
/** La démo a sa propre page : les anciens liens connexion.html#demo y sont redirigés. */
const demoUrl = pageUrl(pageFiles.demo, "utilisateur");

function readView(): View {
  const hash = window.location.hash.slice(1) as View;
  return views.includes(hash) ? hash : "accueil";
}

/* ---------- Validation ---------- */

const PSEUDO = /^[A-Za-z0-9_-]{3,24}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

type Errors = Partial<Record<"pseudo" | "email" | "consent", string>>;

function validatePseudo(value: string): string | undefined {
  if (!value.trim()) return "Saisissez un pseudo.";
  if (!PSEUDO.test(value.trim())) return "3 à 24 caractères : lettres sans accent, chiffres, tiret ou tiret bas.";
  return undefined;
}

/* ---------- Composants de formulaire ---------- */

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div className={`field${error ? " has-error" : ""}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && !error && <small id={`${id}-hint`}>{hint}</small>}
      {error && <small id={`${id}-error`} className="field__error">{error}</small>}
    </div>
  );
}

function ErrorSummary({ errors, refEl }: { errors: Errors; refEl: RefObject<HTMLDivElement | null> }) {
  const entries = Object.entries(errors).filter(([, message]) => message);
  if (!entries.length) return null;
  return (
    <div className="callout callout--error error-summary" role="alert" tabIndex={-1} ref={refEl}>
      <strong>{entries.length === 1 ? "Un champ est à corriger" : `${entries.length} champs sont à corriger`}</strong>
      <ul>{entries.map(([field, message]) => (
        <li key={field}>
          {/* Pas de changement d'ancre (#vue) : on place directement le focus sur le champ. */}
          <a href={`#cx-${field}`} onClick={(event) => { event.preventDefault(); document.getElementById(`cx-${field}`)?.focus(); }}>{message}</a>
        </li>
      ))}</ul>
    </div>
  );
}

/** Message affiché après une saisie valide : rien n'a été envoyé, la fonction n'existe pas encore. */
function Unavailable({ title, children, onBack }: { title: string; children: ReactNode; onBack: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return (
    <div className="unavailable-panel" role="status" tabIndex={-1} ref={ref}>
      <span className="unavailable-panel__icon" aria-hidden="true">i</span>
      <h3>{title}</h3>
      {children}
      <p className="unavailable-panel__safe">Aucune donnée n’a été envoyée ni enregistrée. La caméra n’a pas été activée.</p>
      <div className="button-row">
        <a className="button button-primary" href={demoUrl}>Voir la démo du parcours <span className="button-arrow" aria-hidden="true" /></a>
        <button type="button" className="button button-outline" onClick={onBack}>Modifier la saisie</button>
      </div>
    </div>
  );
}

/* ---------- Vues ---------- */

function RegisterView() {
  const [pseudo, setPseudo] = useState("");
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  // Le récapitulatif n'est mis à jour qu'à l'envoi : pas de saut de mise en page pendant la saisie.
  const [summary, setSummary] = useState<Errors>({});
  const [submitted, setSubmitted] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    const next: Errors = {
      pseudo: validatePseudo(pseudo),
      email: email.trim() && !EMAIL.test(email.trim()) ? "Adresse e-mail invalide (exemple : nom@domaine.fr)." : undefined,
      consent: consent ? undefined : "Cochez la case pour confirmer que vous avez compris le fonctionnement visé.",
    };
    setErrors(next);
    setSummary(next);
    if (Object.values(next).some(Boolean)) {
      window.requestAnimationFrame(() => summaryRef.current?.focus());
      return;
    }
    setSubmitted(true);
  }

  if (submitted) {
    return (
      <Unavailable title="La création de compte n’est pas encore disponible" onBack={() => setSubmitted(false)}>
        <p>Votre saisie est valide. Dans la version finale, l’étape suivante serait la <b>capture du visage sur cet appareil</b>, puis l’envoi d’un engagement (jamais de l’image) pour le pseudo <code>{pseudo.trim()}</code>.</p>
        <p>Ces modules (caméra, preuve, nœuds) ne sont pas raccordés dans cette version du site.</p>
      </Unavailable>
    );
  }

  return (
    <form className="auth-form" noValidate onSubmit={submit} aria-describedby="register-hint">
      <p id="register-hint" className="auth-form__hint">Créez une identité FaceIN liée à cet appareil. Les champs marqués * sont obligatoires.</p>
      <ErrorSummary errors={summary} refEl={summaryRef} />
      <Field id="cx-pseudo" label="Pseudo *" hint="3 à 24 caractères : lettres, chiffres, - ou _." error={errors.pseudo}>
        <input id="cx-pseudo" name="pseudo" autoComplete="username" value={pseudo} onChange={(e) => setPseudo(e.target.value)} onBlur={() => pseudo && setErrors((prev) => ({ ...prev, pseudo: validatePseudo(pseudo) }))} aria-invalid={Boolean(errors.pseudo)} aria-describedby={errors.pseudo ? "cx-pseudo-error" : "cx-pseudo-hint"} required />
      </Field>
      <Field id="cx-email" label="E-mail (facultatif)" hint="Uniquement pour être prévenu de l’ouverture du service." error={errors.email}>
        <input id="cx-email" name="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? "cx-email-error" : "cx-email-hint"} />
      </Field>
      <div className={`checkbox-field${errors.consent ? " has-error" : ""}`}>
        <input id="cx-consent" type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} aria-invalid={Boolean(errors.consent)} aria-describedby={errors.consent ? "cx-consent-error" : undefined} />
        <label htmlFor="cx-consent">J’ai compris que la capture du visage se ferait sur cet appareil et que FaceIN ne recevrait pas mon image. *</label>
        {errors.consent && <small id="cx-consent-error" className="field__error">{errors.consent}</small>}
      </div>
      <button className="button button-primary button-full" type="submit">Continuer <span className="button-arrow" aria-hidden="true" /></button>
      <p className="auth-form__switch">Déjà un compte ? <a className="text-link" href="#login">Se connecter</a></p>
    </form>
  );
}

function LoginView() {
  const [pseudo, setPseudo] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [submitted, setSubmitted] = useState<"login" | "revoke" | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    const next: Errors = { pseudo: validatePseudo(pseudo) };
    setErrors(next);
    if (next.pseudo) { window.requestAnimationFrame(() => summaryRef.current?.focus()); return; }
    setSubmitted("login");
  }

  if (submitted === "login") {
    return (
      <Unavailable title="La connexion biométrique n’est pas encore disponible" onBack={() => setSubmitted(null)}>
        <p>Dans la version finale, l’appareil vérifierait votre visage localement puis produirait une preuve pour <code>{pseudo.trim()}</code>, vérifiée par plusieurs nœuds.</p>
        <p>Aucun compte n’existe encore : il n’y a donc rien à vérifier.</p>
      </Unavailable>
    );
  }
  if (submitted === "revoke") {
    return (
      <Unavailable title="La révocation n’est pas encore disponible" onBack={() => setSubmitted(null)}>
        <p>À terme, un appareil perdu pourrait être révoqué ; la révocation serait transmise à tous les nœuds. Le délai de propagation reste à définir.</p>
      </Unavailable>
    );
  }

  return (
    <form className="auth-form" noValidate onSubmit={submit}>
      <p className="auth-form__hint">Saisissez le pseudo utilisé lors de l’inscription.</p>
      <ErrorSummary errors={errors} refEl={summaryRef} />
      <Field id="cx-pseudo" label="Pseudo *" error={errors.pseudo} hint="Le pseudo choisi sur cet appareil.">
        <input id="cx-pseudo" name="pseudo" autoComplete="username" value={pseudo} onChange={(e) => setPseudo(e.target.value)} aria-invalid={Boolean(errors.pseudo)} aria-describedby={errors.pseudo ? "cx-pseudo-error" : "cx-pseudo-hint"} required />
      </Field>
      <button className="button button-primary button-full" type="submit">Continuer avec mon visage <span className="button-arrow" aria-hidden="true" /></button>
      <p className="auth-form__switch">
        Pas encore de compte ? <a className="text-link" href="#register">Créer un compte</a>
        <span aria-hidden="true"> · </span>
        <button type="button" className="text-button" onClick={() => setSubmitted("revoke")}>Appareil perdu ?</button>
      </p>
    </form>
  );
}

function HomeView() {
  const choices = [
    { href: "#register", title: "Créer un compte", text: "Choisir un pseudo et préparer une identité liée à cet appareil.", tag: "indisponible pour l’instant" },
    { href: "#login", title: "Se connecter", text: "Retrouver son identité FaceIN avec son visage.", tag: "indisponible pour l’instant" },
    { href: demoUrl, title: "Voir la démo", text: "Suivre le parcours simulé et les échanges de données en direct.", tag: "disponible" },
  ];
  return (
    <ul className="choice-list">
      {choices.map((choice) => (
        <li key={choice.href}>
          <a className="choice-card" href={choice.href}>
            <span><b>{choice.title}</b><small>{choice.text}</small></span>
            <em className={`tag ${choice.tag === "disponible" ? "tag--ok" : "tag--warn"}`}>{choice.tag}</em>
          </a>
        </li>
      ))}
    </ul>
  );
}

/* ---------- Page ---------- */

const viewMeta: Record<View, { title: string; label: string }> = {
  accueil: { title: "Bienvenue dans l’espace FaceIN", label: "Accueil" },
  register: { title: "Créer un compte", label: "Créer un compte" },
  login: { title: "Se connecter", label: "Se connecter" },
};

export function ConnectionPage() {
  // Anciens liens : connexion.html#demo mène désormais à la page Démo.
  if (window.location.hash === "#demo") window.location.replace(demoUrl);
  const [view, setView] = useState<View>(readView);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const previousView = useRef(view);
  const navId = useId();

  useEffect(() => {
    // Une ancre inconnue (ex. lien interne) ne doit pas faire perdre la vue en cours.
    const onHash = () => {
      const hash = window.location.hash.slice(1) as View;
      if (!hash || views.includes(hash)) setView(readView());
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // Au changement de vue, le focus va sur le titre de la carte (annoncé par les lecteurs d'écran).
  useEffect(() => {
    if (previousView.current === view) return; // pas de focus forcé au chargement (StrictMode inclus)
    previousView.current = view;
    headingRef.current?.focus({ preventScroll: true });
    headingRef.current?.closest(".auth-card")?.scrollIntoView({ block: "nearest" });
  }, [view]);

  return (
    <div className="auth-page connection-page">
      <RibbonArtwork className="auth-page__ribbons" decorative animated={false} />
      <div className="auth-page__inner">
        <section className="auth-intro">
          <p className="lead-label">Espace connexion</p>
          <h1>Votre identité FaceIN, sans mot de passe.</h1>
          <p className="auth-intro__lead">Créez un compte ou connectez-vous. Pour voir le parcours complet, ouvrez la <a className="text-link" href={demoUrl}>page Démo</a>.</p>
          <div className="callout callout--warn" role="note">
            <strong>Version de démonstration</strong>
            <p>La caméra, la preuve et les nœuds ne sont pas encore raccordés : aucun compte ne peut être créé et aucune authentification n’est réalisée.</p>
          </div>
          <ul className="auth-assurances">
            <li><b>0</b><span>image du visage envoyée dans la conception visée</span></li>
            <li><b>Local</b><span>capture et données dérivées gardées sur l’appareil (cible)</span></li>
            <li><b>À venir</b><span>preuve cryptographique et vote des nœuds</span></li>
          </ul>
        </section>

        {/* id = vue courante : l'ancre (#register, #login…) fait défiler jusqu'à la carte, utile sur mobile. */}
        <section className="auth-card" id={view} aria-labelledby="cx-view-title">
          <nav className="auth-tabs" aria-label="Choisir une action" id={navId}>
            {views.map((item) => (
              <a key={item} href={`#${item}`} aria-current={view === item ? "page" : undefined} className={view === item ? "is-active" : ""}>{viewMeta[item].label}</a>
            ))}
          </nav>
          <h2 id="cx-view-title" tabIndex={-1} ref={headingRef}>{viewMeta[view].title}</h2>
          <div key={view} className="auth-card__view">
            {view === "accueil" && <HomeView />}
            {view === "register" && <RegisterView />}
            {view === "login" && <LoginView />}
          </div>
        </section>
      </div>
      <p className="container connection-page__back"><a className="text-link" href={pageUrl(pageFiles.home)}>‹ Retour à l’accueil</a></p>
    </div>
  );
}
