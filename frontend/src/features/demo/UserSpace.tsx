import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { FaceGlyph } from "../../components/auth/FaceGlyph";
import type { GlyphMode } from "../../components/auth/FaceGlyph";
import { BrandMark } from "../../components/ui/BrandMark";
import { recordActivity } from "./activity";
import { Inspector } from "./Inspector";
import {
  CHALLENGE_LABELS, DemoFailure, PlaybackGate, SCENARIOS, isAbort,
  simulateLogin, simulatePartnerRedirect, simulateRegister,
} from "./simulation";
import type { ChallengeState, Exchange, FlowStep, LivenessChallenge, LoginScenario, Phase, SimHandlers } from "./simulation";

/*
 * Espace utilisateur : le visiteur choisit un scénario, qui se joue tout seul (pause et reprise possibles).
 * Il peut aussi cliquer dans l'écran pour avancer plus vite.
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
  { id: "vault-save", label: "Rangement dans le coffre local" },
  { id: "commitment", label: "Calcul de l’engagement" },
  { id: "register", label: "Envoi de l’engagement" },
];

const LOGIN_STEPS: { id: FlowStep; label: string }[] = [
  { id: "vault-read", label: "Lecture du coffre local" },
  { id: "nonce", label: "Défi anti-rejeu" },
  { id: "liveness", label: "Test de vivacité" },
  { id: "capture", label: "Comparaison du visage" },
  { id: "proof", label: "Preuve à divulgation nulle" },
  { id: "verify", label: "Vérification par FaceIN" },
];

function urlFor(screen: Screen) {
  if (screen === "intro") return "facein.fr";
  if (screen.startsWith("register")) return "facein.fr/inscription";
  if (screen === "login-success") return "atelier-lune.fr/mon-compte";
  return "atelier-lune.fr/connexion";
}

function phaseFor(screen: Screen) {
  if (screen.startsWith("register")) return "Inscription";
  if (screen === "login-success") return "Connecté";
  if (screen === "login-failed") return "Connexion refusée";
  return "Connexion sur Atelier Lune";
}

/* ---------- Éléments de maquette ---------- */

function BrowserFrame({ url, children }: { url: string; children: ReactNode }) {
  return (
    <div className="mock-browser">
      <div className="mock-browser__bar" aria-hidden="true">
        <span className="mock-browser__dots"><i /><i /><i /></span>
        <span className="mock-browser__url"><svg viewBox="0 0 24 24"><path d="M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3" /></svg>{url}</span>
      </div>
      <div className="mock-browser__page">{children}</div>
    </div>
  );
}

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
            <div className="mock-popup__bar" aria-hidden="true"><span className="mock-browser__dots"><i /><i /><i /></span>verify.facein.fr</div>
            <div className="mock-popup__body">{popup}</div>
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

function ScenarioPicker({ active, onPick }: { active: LoginScenario | null; onPick: (scenario: LoginScenario) => void }) {
  return (
    <div className="scenario-picker">
      <p className="scenario-picker__label" id="scenario-picker-label">Choisissez un scénario</p>
      <div className="scenario-picker__cards" role="group" aria-labelledby="scenario-picker-label">
      {SCENARIOS.map((scenario) => (
        <button
          key={scenario.id}
          type="button"
          className={`scenario-card scenario-card--${scenario.id}`}
          aria-pressed={active === scenario.id}
          onClick={() => onPick(scenario.id)}
        >
          <span className="scenario-card__icon" aria-hidden="true">{scenario.id === "success" ? "✓" : "✕"}</span>
          <span className="scenario-card__text"><b>{scenario.label}</b><small>{scenario.story}</small></span>
          <span className="scenario-card__cta" aria-hidden="true">{active === scenario.id ? "Rejouer ↺" : "Lancer ▶"}</span>
        </button>
      ))}
      </div>
    </div>
  );
}

/* ---------- Espace utilisateur ---------- */

export function UserSpace({ active, onShowPartner }: { active: boolean; onShowPartner: () => void }) {
  const [scenario, setScenario] = useState<LoginScenario | null>(null);
  const [play, setPlay] = useState<Play>("idle");
  const [runKey, setRunKey] = useState(0);
  const [screen, setScreen] = useState<Screen>("intro");
  const [pseudo, setPseudo] = useState(DEMO_IDENTITY);
  const [pseudoError, setPseudoError] = useState<string>();
  const [identity, setIdentity] = useState<string | null>(null);
  const [step, setStep] = useState<FlowStep | null>(null);
  const [challenge, setChallenge] = useState<ChallengeView | null>(null);
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [busy, setBusy] = useState(false);

  const controllerRef = useRef<AbortController | null>(null);
  const gateRef = useRef(new PlaybackGate());
  const originRef = useRef(0);
  const idRef = useRef(0);
  const redirectStateRef = useRef("");
  const screenRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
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

  function newRun(phase: Phase): SimHandlers {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    if (!originRef.current) originRef.current = performance.now();
    const encoder = new TextEncoder();
    return {
      signal: controller.signal,
      gate: gateRef.current,
      onStep: setStep,
      onChallenge: (name, index, total, state) => setChallenge({ name, index, total, state }),
      onExchange: (input) => {
        const id = ++idRef.current;
        const bytes = input.channel === "local" ? 0 : encoder.encode(JSON.stringify(input.payload ?? {})).length;
        const at = performance.now() - originRef.current;
        setExchanges((list) => [...list, { ...input, id, at, bytes, phase }]);
      },
    };
  }

  /* ----- Lecture ----- */

  function start(next: LoginScenario) {
    controllerRef.current?.abort();
    controllerRef.current = null;
    gateRef.current.resume();
    originRef.current = 0;
    setExchanges([]);
    setStep(null);
    setChallenge(null);
    setBusy(false);
    setPseudo(DEMO_IDENTITY);
    setPseudoError(undefined);
    setScenario(next);
    setPlay("playing");
    setRunKey((key) => key + 1);
    // L'échec part d'une identité déjà créée : seule la connexion est rejouée.
    setIdentity(next === "success" ? null : DEMO_IDENTITY);
    go(next === "success" ? "register-form" : "partner-login", false);
    revealPlayer();
  }

  /** Sur petit écran, l'écran simulé est sous les cartes : on le fait remonter pour voir la lecture. */
  function revealPlayer() {
    window.requestAnimationFrame(() => {
      const player = rootRef.current?.querySelector<HTMLElement>(".demo-player");
      const device = rootRef.current?.querySelector<HTMLElement>(".demo-device");
      if (!player || !device || device.getBoundingClientRect().top < window.innerHeight * 0.6) return;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      player.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    });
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
    const h = newRun("Inscription");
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
    const h = newRun("Connexion");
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
    const h = newRun("Connexion");
    setBusy(true);
    setStep(null);
    setChallenge(null);
    go("login-working", fromUser);
    try {
      const outcome = await simulateLogin(userId, scenario ?? "success", redirectStateRef.current, h);
      recordActivity({ user: userId, accepted: true, reason: "—", durationMs: outcome.durationMs });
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
  const otherScenario = SCENARIOS.find((item) => item.id !== scenario) ?? SCENARIOS[0];

  function renderScreen(): ReactNode {
    switch (screen) {
      case "intro":
        return (
          <div className="mock-facein mock-facein--center">
            <FaceinBrand />
            <h3 tabIndex={-1}>Choisissez un scénario</h3>
            <p>Cliquez sur « Connexion réussie » ou « Visage non reconnu » : la démonstration se joue toute seule et chaque message échangé s’affiche dans l’inspecteur.</p>
            <p className="mock-intro__hint" aria-hidden="true">↑ Les scénarios sont juste au-dessus</p>
          </div>
        );

      case "register-form":
        return (
          <form className="mock-facein" noValidate onSubmit={(event: FormEvent) => { event.preventDefault(); submitPseudo(true); }}>
            <FaceinBrand />
            <h3 tabIndex={-1}>Créer votre identité FaceIN</h3>
            <div className={`field${pseudoError ? " has-error" : ""}`}>
              <label htmlFor="demo-pseudo">Pseudo</label>
              <input id="demo-pseudo" value={pseudo} autoComplete="off" onChange={(event) => setPseudo(event.target.value)} aria-invalid={Boolean(pseudoError)} aria-describedby="demo-pseudo-help" />
              <small id="demo-pseudo-help" className={pseudoError ? "field__error" : undefined}>{pseudoError ?? "Ni e-mail, ni mot de passe : juste un pseudo."}</small>
            </div>
            <button type="submit" className="button button-primary button-full" data-next>Continuer <span className="button-arrow" aria-hidden="true" /></button>
          </form>
        );

      case "register-capture":
        return (
          <div className="mock-facein">
            <FaceinBrand />
            <h3 tabIndex={-1}>Placez votre visage dans le cadre</h3>
            <CameraView mode="idle" caption="Caméra simulée : aucune image n’est captée dans cette démo." />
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
            <button type="button" className="button button-primary" data-next onClick={() => go("partner-login", true)}>Aller sur Atelier Lune pour me connecter <span className="button-arrow" aria-hidden="true" /></button>
          </div>
        );

      case "login-success":
        return (
          <PartnerPage>
            <div className="mock-account">
              <h3 tabIndex={-1}>Bonjour {userId}</h3>
              <p>Vous êtes connecté·e à Atelier Lune avec FaceIN, sans mot de passe.</p>
              <div className="mock-received">
                <div><b>Ce que le site a reçu</b><ul><li>votre pseudo</li><li>un jeton signé, valable 1 h</li></ul></div>
                <div className="is-never"><b>Ce qu’il ne reçoit jamais</b><ul><li>votre image</li><li>votre descripteur biométrique</li><li>la preuve elle-même</li></ul></div>
              </div>
              <div className="mock-actions">
                <button type="button" className="button button-primary" onClick={onShowPartner}>Voir le côté partenaire <span className="button-arrow" aria-hidden="true" /></button>
                <button type="button" className="button button-outline" onClick={() => start(otherScenario.id)}>Voir « {otherScenario.label} »</button>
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
              caption={`${CHALLENGE_LABELS[challenge.name].title} · défi ${challenge.index + 1}/${challenge.total}${challenge.state === "done" ? " ✓" : ""}`}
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
          <span className="mock-failure__icon" aria-hidden="true">!</span>
          <h3 tabIndex={-1}>Visage non reconnu</h3>
          <p>Le test de vivacité est passé : c’est bien une personne réelle. Mais ce visage ne correspond pas à celui de {userId}, alors le circuit refuse de produire une preuve. La vérification s’arrête sur l’appareil.</p>
          <p className="mock-failure__received"><b>Ce que le site a reçu :</b> aucun résultat, aucune preuve. FaceIN a seulement délivré un nonce, qui expirera sans servir.</p>
          <button type="button" className="button button-primary button-small" onClick={() => start("success")}>Voir la connexion réussie</button>
        </div>
      );
    }
    return null;
  }

  const activeScenario = SCENARIOS.find((item) => item.id === scenario);
  const inspectorStatus = play === "playing" ? "live" : play === "paused" ? "paused" : "idle";

  return (
    <div className="demo-user" ref={rootRef}>
      <ScenarioPicker active={scenario} onPick={start} />

      {activeScenario && (
        <div className="demo-player">
          <p className="demo-player__status" aria-live="polite">
            <span className={`demo-player__dot is-${play}`} aria-hidden="true" />
            <b>{play === "playing" ? "Lecture" : play === "paused" ? "En pause" : "Terminé"}</b>
            <span>{activeScenario.label} · {phaseFor(screen)}</span>
          </p>
          <div className="demo-player__actions">
            {play === "playing" && <button type="button" className="button button-secondary button-small" onClick={pause}>❚❚ Pause</button>}
            {play === "paused" && <button type="button" className="button button-secondary button-small" onClick={resume}>▶ Reprendre</button>}
            <button type="button" className="button button-secondary button-small" onClick={() => start(activeScenario.id)}>↺ Rejouer</button>
          </div>
        </div>
      )}

      <div className="demo-user__grid">
        <section className={`demo-device${play === "playing" ? " is-playing" : ""}`} aria-label="Écran simulé de l’utilisateur">
          <BrowserFrame url={urlFor(screen)}>
            <div ref={screenRef} key={`${runKey}-${screen}`} className="mock-screen" inert={play === "paused" ? true : undefined}>{renderScreen()}</div>
          </BrowserFrame>
          {play === "paused" && (
            <div className="mock-paused">
              <button type="button" className="mock-paused__button" onClick={resume}>
                <span aria-hidden="true">▶</span> Reprendre la démonstration
              </button>
            </div>
          )}
        </section>
        <Inspector exchanges={exchanges} status={inspectorStatus} />
      </div>
    </div>
  );
}
