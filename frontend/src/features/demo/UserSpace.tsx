import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { FaceGlyph } from "../../components/auth/FaceGlyph";
import type { GlyphMode } from "../../components/auth/FaceGlyph";
import { BrandMark } from "../../components/ui/BrandMark";
import { recordActivity } from "./activity";
import { DemoIcon } from "./ui";
import {
  CHALLENGE_LABELS, DemoFailure, PlaybackGate, SCENARIOS, isAbort,
  simulateLogin, simulatePartnerRedirect, simulateRegister,
} from "./simulation";
import type { ChallengeState, FlowStep, LivenessChallenge, LoginScenario, SimHandlers } from "./simulation";

/*
 * Espace utilisateur : les deux scénarios (connexion réussie, visage non reconnu) côte à côte.
 * Chacun a son propre écran et se joue tout seul (pause et reprise possibles) ;
 * le visiteur peut aussi cliquer dans l'écran pour avancer plus vite.
 */

/* ---------- Données d'écran ---------- */

type Screen =
  | "intro" | "register-form" | "register-capture" | "register-working" | "register-done"
  | "partner-login" | "facein-pseudo" | "login-working" | "login-success" | "login-failed";

type Play = "idle" | "playing" | "paused" | "done";
type ChallengeView = { name: LivenessChallenge; index: number; total: number; state: ChallengeState };

const DEMO_IDENTITY = "camille";
const PSEUDO = /^[A-Za-z0-9_-]{3,24}$/;
/** Temps laissé au visiteur pour lire un écran avant le « clic » automatique. */
const AUTO_DELAY = 1800;

const REGISTER_STEPS: { id: FlowStep; label: string }[] = [
  { id: "capture", label: "Analyse du visage" },
  { id: "vault-save", label: "Rangement sous clé sur l’appareil" },
  { id: "commitment", label: "Calcul du code de contrôle" },
  { id: "register", label: "Envoi du code de contrôle" },
];

const LOGIN_STEPS: { id: FlowStep; label: string }[] = [
  { id: "vault-read", label: "Lecture sur l’appareil" },
  { id: "nonce", label: "Défi à usage unique" },
  { id: "liveness", label: "Gestes à faire" },
  { id: "capture", label: "Comparaison du visage" },
  { id: "proof", label: "Preuve que c’est vous" },
  { id: "verify", label: "Vérification par FaceIN" },
];

function phaseFor(screen: Screen) {
  if (screen.startsWith("register")) return "Inscription";
  if (screen === "login-success") return "Connecté";
  if (screen === "login-failed") return "Connexion refusée";
  return "Connexion sur Atelier Lune";
}

/* ---------- Éléments de maquette ---------- */

function FaceinBrand() {
  return <p className="mock-facein-brand" aria-hidden="true"><BrandMark /><span>Face<b>IN</b></span></p>;
}

function PartnerPage({ children, popup }: { children: ReactNode; popup?: ReactNode }) {
  return (
    <div className="mock-partner">
      <div className="mock-partner__nav" aria-hidden="true">
        <b>Atelier Lune</b>
        <span>Boutique</span><span>Journal</span><span>Compte</span>
      </div>
      <div className="mock-partner__body" inert={popup ? true : undefined}>{children}</div>
      {popup && (
        <div className="mock-popup-layer">
          <div className="mock-popup" role="dialog" aria-label="Fenêtre FaceIN">
            <div className="mock-popup__body">
              <p className="mock-popup__origin">verify.facein.fr</p>
              {popup}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function CameraView({ mode, caption, tone = "neutral", scanning = false }: { mode: GlyphMode; caption: string; tone?: "neutral" | "success"; scanning?: boolean }) {
  return (
    <div className={`mock-camera mock-camera--${tone}${scanning ? " is-scanning" : ""}`}>
      <FaceGlyph mode={mode} className="mock-camera__glyph" />
      <p>{caption}</p>
    </div>
  );
}

function StepChecklist({ steps, current }: { steps: { id: FlowStep; label: string }[]; current: FlowStep | null }) {
  const currentIndex = current ? steps.findIndex((step) => step.id === current) : -1;
  return (
    <ol className="mock-steps">
      {steps.map((step, index) => {
        const state = index < currentIndex ? "done" : index === currentIndex ? "current" : "pending";
        const label = { done: "terminé", current: "en cours", pending: "à venir" }[state];
        return (
          <li key={step.id} className={`is-${state}`}>
            <span aria-hidden="true" />
            {step.label}
            <span className="sr-only"> ({label})</span>
          </li>
        );
      })}
    </ol>
  );
}

/* ---------- Un scénario : en-tête, commandes et écran simulé ---------- */

const KICKERS: Record<LoginScenario, string> = { success: "Cas normal", "face-mismatch": "Tentative refusée" };

function ScenarioPlayer({ scenario, active, onShowPartner }: { scenario: LoginScenario; active: boolean; onShowPartner: () => void }) {
  const info = SCENARIOS.find((item) => item.id === scenario)!;
  const titleId = useId();
  const pseudoId = useId();
  const [play, setPlay] = useState<Play>("idle");
  const [runKey, setRunKey] = useState(0);
  const [screen, setScreen] = useState<Screen>("intro");
  const [pseudo, setPseudo] = useState(DEMO_IDENTITY);
  const [pseudoError, setPseudoError] = useState<string>();
  const [identity, setIdentity] = useState<string | null>(null);
  const [step, setStep] = useState<FlowStep | null>(null);
  const [challenge, setChallenge] = useState<ChallengeView | null>(null);
  const [busy, setBusy] = useState(false);

  const controllerRef = useRef<AbortController | null>(null);
  const gateRef = useRef(new PlaybackGate());
  const redirectStateRef = useRef("");
  const screenRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLElement>(null);
  const focusOnChange = useRef(false);

  useEffect(() => () => controllerRef.current?.abort(), []);

  // Après un clic du visiteur dans l'écran, le focus suit le titre du nouvel écran (sans voler un focus placé ailleurs).
  useEffect(() => {
    if (!focusOnChange.current) return;
    focusOnChange.current = false;
    const container = screenRef.current;
    const activeElement = document.activeElement;
    if (!container || (activeElement && activeElement !== document.body && !container.contains(activeElement))) return;
    (container.querySelector<HTMLElement>(".mock-popup h3") ?? container.querySelector<HTMLElement>("h3"))?.focus({ preventScroll: true });
  }, [screen]);

  function go(next: Screen, fromUser: boolean) {
    focusOnChange.current = fromUser;
    setScreen(next);
  }

  function newRun(): SimHandlers {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    return {
      signal: controller.signal,
      gate: gateRef.current,
      onStep: setStep,
      onChallenge: (name, index, total, state) => setChallenge({ name, index, total, state }),
      // Les messages réseau ne sont plus affichés (inspecteur retiré).
      onExchange: () => undefined,
    };
  }

  /* ----- Lecture ----- */

  function start() {
    controllerRef.current?.abort();
    controllerRef.current = null;
    gateRef.current.resume();
    setStep(null);
    setChallenge(null);
    setBusy(false);
    setPseudo(DEMO_IDENTITY);
    setPseudoError(undefined);
    setPlay("playing");
    setRunKey((key) => key + 1);
    // L'échec part d'une identité déjà créée : seule la connexion est rejouée.
    setIdentity(scenario === "success" ? null : DEMO_IDENTITY);
    go(scenario === "success" ? "register-form" : "partner-login", false);
  }

  function pause() {
    gateRef.current.pause();
    setPlay("paused");
  }

  function resume() {
    gateRef.current.resume();
    setPlay("playing");
  }

  // Changer d'espace met la lecture en pause.
  useEffect(() => {
    if (!active && play === "playing") pause();
  }, [active, play]);

  /* ----- Actions (clic du visiteur ou lecture automatique) ----- */

  function submitPseudo(fromUser: boolean) {
    const value = pseudo.trim();
    const error = !value ? "Saisissez un pseudo." : PSEUDO.test(value) ? undefined : "3 à 24 caractères : lettres sans accent, chiffres, - ou _.";
    setPseudoError(error);
    if (!error) go("register-capture", fromUser);
  }

  async function capture(fromUser: boolean) {
    const userId = pseudo.trim();
    const h = newRun();
    setBusy(true);
    setStep(null);
    go("register-working", fromUser);
    try {
      await simulateRegister(userId, h);
      setIdentity(userId);
      go("register-done", fromUser);
    } catch (error) {
      if (!isAbort(error)) throw error;
    } finally {
      if (!h.signal.aborted) setBusy(false);
    }
  }

  async function clickFaceIN(fromUser: boolean) {
    const h = newRun();
    setBusy(true);
    try {
      redirectStateRef.current = await simulatePartnerRedirect(h);
      go("facein-pseudo", fromUser);
    } catch (error) {
      if (!isAbort(error)) throw error;
    } finally {
      if (!h.signal.aborted) setBusy(false);
    }
  }

  async function confirmLogin(fromUser: boolean) {
    const userId = identity ?? DEMO_IDENTITY;
    const h = newRun();
    setBusy(true);
    setStep(null);
    setChallenge(null);
    go("login-working", fromUser);
    try {
      const outcome = await simulateLogin(userId, scenario, redirectStateRef.current, h);
      recordActivity({ user: userId, accepted: true, reason: "aucun", durationMs: outcome.durationMs });
      go("login-success", fromUser);
    } catch (error) {
      if (isAbort(error)) return;
      if (!(error instanceof DemoFailure)) throw error;
      go("login-failed", fromUser);
    } finally {
      if (!h.signal.aborted) setBusy(false);
    }
  }

  const autoActions = useRef<Partial<Record<Screen, () => void>>>({});
  autoActions.current = {
    "register-form": () => submitPseudo(false),
    "register-capture": () => void capture(false),
    "register-done": () => go("partner-login", false),
    "partner-login": () => void clickFaceIN(false),
    "facein-pseudo": () => void confirmLogin(false),
  };

  useEffect(() => {
    if (screen === "login-success" || screen === "login-failed") {
      setPlay((current) => (current === "idle" ? current : "done"));
      return;
    }
    if (play !== "playing" || busy) return;
    const action = autoActions.current[screen];
    if (!action) return;
    const timer = window.setTimeout(action, AUTO_DELAY);
    return () => window.clearTimeout(timer);
  }, [play, screen, busy, runKey]);

  /* ----- Écrans ----- */

  const userId = identity ?? DEMO_IDENTITY;

  function renderScreen(): ReactNode {
    switch (screen) {
      case "intro":
        return (
          <div className="mock-facein mock-facein--center">
            <FaceinBrand />
            <h3 tabIndex={-1} className="sr-only">{info.label} : prêt à démarrer</h3>
            <button type="button" className="mock-start" onClick={start}>
              <DemoIcon name="play" />Lancer le scénario
            </button>
          </div>
        );

      case "register-form":
        return (
          <form className="mock-facein" noValidate onSubmit={(event: FormEvent) => { event.preventDefault(); submitPseudo(true); }}>
            <FaceinBrand />
            <h3 tabIndex={-1}>Créer votre identité FaceIN</h3>
            <div className={`field${pseudoError ? " has-error" : ""}`}>
              <label htmlFor={pseudoId}>Pseudo</label>
              <input id={pseudoId} value={pseudo} autoComplete="off" onChange={(event) => setPseudo(event.target.value)} aria-invalid={Boolean(pseudoError)} aria-describedby={`${pseudoId}-aide`} />
              <small id={`${pseudoId}-aide`} className={pseudoError ? "field__error" : undefined}>{pseudoError ?? "Ni e-mail, ni mot de passe : juste un pseudo."}</small>
            </div>
            <button type="submit" className="button button-primary button-full" data-next>Continuer</button>
          </form>
        );

      case "register-capture":
        return (
          <div className="mock-facein">
            <FaceinBrand />
            <h3 tabIndex={-1}>Placez votre visage dans le cadre</h3>
            <CameraView mode="idle" caption="Démonstration : la caméra n’est pas utilisée." />
            <button type="button" className="button button-primary button-full" data-next onClick={() => void capture(true)}>Capturer mon visage</button>
          </div>
        );

      case "register-working":
        return (
          <div className="mock-facein">
            <FaceinBrand />
            <h3 tabIndex={-1}>Création de votre identité…</h3>
            <CameraView mode="idle" caption="Tout se calcule sur cet appareil." scanning />
            <StepChecklist steps={REGISTER_STEPS} current={step} />
          </div>
        );

      case "register-done":
        return (
          <div className="mock-facein mock-facein--center">
            <FaceGlyph mode="success" className="mock-success-glyph" />
            <h3 tabIndex={-1}>Identité créée</h3>
            <p>FaceIN ne connaît que votre pseudo « {userId} » et un engagement mathématique. Votre visage et son descripteur restent sur cet appareil.</p>
            <button type="button" className="button button-primary" data-next onClick={() => go("partner-login", true)}>Me connecter sur Atelier Lune</button>
          </div>
        );

      case "login-success":
        return (
          <PartnerPage>
            <div className="mock-account">
              <h3 tabIndex={-1}>Bonjour {userId}</h3>
              <p>Vous êtes connecté·e à Atelier Lune avec FaceIN, sans mot de passe.</p>
              <div className="mock-received">
                <div><b>Ce que le site a reçu</b><ul><li>votre pseudo</li><li>une confirmation signée, valable 1 h</li></ul></div>
                <div className="is-never"><b>Ce qu’il ne reçoit jamais</b><ul><li>votre image</li><li>les mesures de votre visage</li><li>la preuve elle-même</li></ul></div>
              </div>
              <div className="mock-actions">
                <button type="button" className="button button-primary" onClick={onShowPartner}>Voir le côté partenaire</button>
              </div>
            </div>
          </PartnerPage>
        );

      default:
        return <PartnerPage popup={renderPopup()}>{partnerLogin}</PartnerPage>;
    }
  }

  const partnerLogin = (
    <div className="mock-login">
      <h3 tabIndex={-1}>Connexion à votre compte</h3>
      <button type="button" className="mock-facein-button" data-next onClick={() => void clickFaceIN(true)} disabled={busy}>
        <span className="fi-btn__logo"><BrandMark /></span> Se connecter avec FaceIN
      </button>
      <p className="mock-login__or" aria-hidden="true"><span>ou</span></p>
      <div className="mock-login__legacy" aria-hidden="true"><span>E-mail</span><span>Mot de passe</span></div>
    </div>
  );

  function renderPopup(): ReactNode {
    if (screen === "facein-pseudo") {
      return (
        <>
          <FaceinBrand />
          <h3 tabIndex={-1}>Atelier Lune souhaite vérifier votre identité</h3>
          <p className="mock-popup__who">Vous continuez en tant que <b>{userId}</b>.</p>
          <p className="mock-popup__note">Le site recevra votre pseudo et un oui ou non signé. Jamais votre image.</p>
          <button type="button" className="button button-primary button-full" data-next onClick={() => void confirmLogin(true)}>Continuer avec mon visage</button>
        </>
      );
    }
    if (screen === "login-working") {
      const live = step === "liveness" && challenge;
      const caption = step === "verify" ? "FaceIN vérifie la preuve…"
        : step === "proof" || step === "capture" ? "Calcul de la preuve sur l’appareil…"
        : "Préparation de la vérification…";
      return (
        <>
          <h3 tabIndex={-1} className="sr-only">Vérification en cours</h3>
          {live ? (
            <CameraView
              mode={challenge.state === "running" ? challenge.name : "idle"}
              tone={challenge.state === "done" ? "success" : "neutral"}
              caption={`${CHALLENGE_LABELS[challenge.name].title} (défi ${challenge.index + 1} sur ${challenge.total}${challenge.state === "done" ? ", validé" : ""})`}
            />
          ) : (
            <CameraView mode="idle" scanning caption={caption} />
          )}
          <StepChecklist steps={LOGIN_STEPS} current={step} />
        </>
      );
    }
    if (screen === "login-failed") {
      return (
        <div className="mock-failure">
          <DemoIcon name="alert" className="mock-failure__icon" />
          <h3 tabIndex={-1}>Visage non reconnu</h3>
          <p>Le test de vivacité est passé : c’est bien une personne réelle. Mais ce visage ne correspond pas à celui de {userId}, alors le circuit refuse de produire une preuve. La vérification s’arrête sur l’appareil.</p>
          <p className="mock-failure__received"><b>Ce que le site a reçu :</b> aucun résultat, aucune preuve. FaceIN a seulement délivré un défi à usage unique, qui expirera sans servir.</p>
        </div>
      );
    }
    return null;
  }

  return (
    <section className={`scenario-column scenario-column--${scenario}`} aria-labelledby={titleId} ref={rootRef}>
      <header className="scenario-column__head">
        <span className="scenario-card__top">
          <span className="scenario-card__badge"><DemoIcon name={scenario === "success" ? "check" : "cross"} className="scenario-card__icon" /></span>
          <span className="scenario-card__kicker">{KICKERS[scenario]}</span>
        </span>
        <h3 id={titleId} className="scenario-column__title">{info.label}</h3>
        <p className="scenario-column__story">{info.story}</p>
      </header>

      <div className="demo-player">
        <p className="demo-player__status" aria-live="polite">
          <span className={`demo-player__dot is-${play}`} aria-hidden="true" />
          <b>{play === "idle" ? "Prêt" : play === "playing" ? "Lecture" : play === "paused" ? "En pause" : "Terminé"}</b>
          {play !== "idle" && <span className="demo-player__meta"><span>{phaseFor(screen)}</span></span>}
        </p>
        <div className="demo-player__actions">
          {play === "playing" && <button type="button" className="button button-secondary button-small" onClick={pause}><DemoIcon name="pause" />Pause</button>}
          {play === "paused" && <button type="button" className="button button-secondary button-small" onClick={resume}><DemoIcon name="play" />Reprendre</button>}
          {play !== "idle" && <button type="button" className="button button-secondary button-small" onClick={start}><DemoIcon name="replay" />Rejouer</button>}
        </div>
      </div>

      <div className={`demo-device${play === "playing" ? " is-playing" : ""}`} aria-label={`Écran simulé : ${info.label}`} role="group">
        <div className="mock-browser__page">
          <div ref={screenRef} key={`${runKey}-${screen}`} className="mock-screen" inert={play === "paused" ? true : undefined}>{renderScreen()}</div>
        </div>
        {play === "paused" && (
          <div className="mock-paused">
            <button type="button" className="mock-paused__button" onClick={resume}>
              <DemoIcon name="play" />Reprendre
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

/* ---------- Espace utilisateur : les deux scénarios côte à côte ---------- */

export function UserSpace({ active, onShowPartner }: { active: boolean; onShowPartner: () => void }) {
  return (
    <div className="demo-user">
      <p className="scenario-intro">Chaque scénario se joue tout seul : lancez-les l’un après l’autre ou en même temps, mettez en pause ou cliquez dans l’écran pour avancer.</p>
      <div className="scenario-columns">
        {SCENARIOS.map((item) => (
          <ScenarioPlayer key={item.id} scenario={item.id} active={active} onShowPartner={onShowPartner} />
        ))}
      </div>
    </div>
  );
}
