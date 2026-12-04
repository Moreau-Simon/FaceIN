import { useState } from "react";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { BrandMark } from "../../components/ui/BrandMark";
import { SERVICE_ID } from "./simulation";
import { Segmented } from "./ui";

type Theme = "violet" | "dark" | "light";
type Shape = "rounded" | "pill" | "square";
type Size = "sm" | "md" | "lg";
type LabelKey = "signin" | "continue" | "signup" | "signin_en" | "icon";
type Mode = "popup" | "redirect";
type CodeTab = "html" | "js";

const LABELS: Record<LabelKey, { option: string; text: string }> = {
  signin: { option: "Se connecter", text: "Se connecter avec FaceIN" },
  continue: { option: "Continuer", text: "Continuer avec FaceIN" },
  signup: { option: "S’inscrire", text: "S’inscrire avec FaceIN" },
  signin_en: { option: "English", text: "Sign in with FaceIN" },
  icon: { option: "Icône seule", text: "Se connecter avec FaceIN" },
};

const REDIRECT_URI = "https://atelier-lune.fr/auth/facein";

type Config = { theme: Theme; shape: Shape; size: Size; label: LabelKey; mode: Mode; fullWidth: boolean };

function htmlSnippet(config: Config) {
  const text = LABELS[config.label].text;
  const attributes = [
    "data-facein-login",
    `data-service-id="${SERVICE_ID}"`,
    `data-theme="${config.theme}"`,
    `data-shape="${config.shape}"`,
    `data-size="${config.size}"`,
    `data-mode="${config.mode}"`,
    config.mode === "redirect" && `data-redirect-uri="${REDIRECT_URI}"`,
    config.fullWidth && 'data-width="full"',
    config.label === "icon" && `aria-label="${text}"`,
  ].filter(Boolean);
  return [
    "<!-- 1. Le script FaceIN, une seule fois par page -->",
    '<script src="https://cdn.facein.fr/v1/facein-sdk.js" defer></script>',
    "",
    "<!-- 2. Le bouton, à l’endroit voulu -->",
    `<button\n  ${attributes.join("\n  ")}>`,
    config.label === "icon" ? "</button>" : `  ${text}\n</button>`,
  ].join("\n");
}

function jsSnippet(config: Config) {
  return [
    "// Après le chargement de facein-sdk.js",
    'FaceIN.renderButton("#facein-login", {',
    `  serviceId: "${SERVICE_ID}",`,
    `  theme: "${config.theme}",`,
    `  shape: "${config.shape}",`,
    `  size: "${config.size}",`,
    `  label: "${config.label}",`,
    `  mode: "${config.mode}",`,
    config.mode === "redirect" ? `  redirectUri: "${REDIRECT_URI}",` : null,
    `  fullWidth: ${config.fullWidth},`,
    "  onSuccess: async ({ token }) => {",
    "    // Le jeton se vérifie sur votre serveur, jamais dans le navigateur.",
    '    await fetch("/auth/facein", { method: "POST", body: token });',
    "  },",
    "  onError: ({ reason }) => console.warn(reason),",
    "});",
  ].filter((line) => line !== null).join("\n");
}

export function ButtonConfigurator({ onTryUser }: { onTryUser: () => void }) {
  const [config, setConfig] = useState<Config>({ theme: "violet", shape: "rounded", size: "md", label: "signin", mode: "popup", fullWidth: false });
  const [darkPreview, setDarkPreview] = useState(false);
  const [codeTab, setCodeTab] = useState<CodeTab>("html");
  const [clicked, setClicked] = useState(false);
  const update = <K extends keyof Config>(key: K) => (value: Config[K]) => { setConfig((current) => ({ ...current, [key]: value })); setClicked(false); };

  const text = LABELS[config.label].text;
  const buttonClass = [
    "fi-btn", `fi-btn--${config.theme}`, `fi-btn--${config.shape}`, `fi-btn--${config.size}`,
    config.fullWidth && "fi-btn--full", config.label === "icon" && "fi-btn--icon",
  ].filter(Boolean).join(" ");

  return (
    <div className="configurator">
      <form className="configurator__controls" onSubmit={(event) => event.preventDefault()} aria-label="Réglages du bouton">
        <Segmented legend="Thème" name="cfg-theme" value={config.theme} onChange={update("theme")}
          options={[{ value: "violet", label: "Violet" }, { value: "dark", label: "Sombre" }, { value: "light", label: "Clair" }]} />
        <Segmented legend="Forme" name="cfg-shape" value={config.shape} onChange={update("shape")}
          options={[{ value: "rounded", label: "Arrondie" }, { value: "pill", label: "Pilule" }, { value: "square", label: "Carrée" }]} />
        <Segmented legend="Taille" name="cfg-size" value={config.size} onChange={update("size")}
          options={[{ value: "sm", label: "Petite" }, { value: "md", label: "Moyenne" }, { value: "lg", label: "Grande" }]} />
        <Segmented legend="Libellé" name="cfg-label" value={config.label} onChange={update("label")}
          options={(Object.keys(LABELS) as LabelKey[]).map((key) => ({ value: key, label: LABELS[key].option }))} />
        <Segmented legend="Ouverture" name="cfg-mode" value={config.mode} onChange={update("mode")}
          hint={config.mode === "popup" ? "Une fenêtre FaceIN s’ouvre par-dessus votre page." : "Le visiteur quitte votre page puis y revient avec le jeton."}
          options={[{ value: "popup", label: "Fenêtre" }, { value: "redirect", label: "Redirection" }]} />
        <label className="configurator__check">
          <input type="checkbox" checked={config.fullWidth} onChange={(event) => update("fullWidth")(event.target.checked)} />
          Pleine largeur
        </label>
      </form>

      <div className="configurator__output">
        <div className={`config-preview${darkPreview ? " is-dark" : ""}`}>
          <div className="config-preview__bar">
            <span>Aperçu en direct</span>
            <label><input type="checkbox" checked={darkPreview} onChange={(event) => setDarkPreview(event.target.checked)} /> Fond sombre</label>
          </div>
          <div className="config-preview__stage">
            <div className="config-preview__card">
              <p className="config-preview__site" aria-hidden="true">Atelier Lune</p>
              <p className="config-preview__title" aria-hidden="true">Connexion à votre compte</p>
              <button type="button" className={buttonClass} aria-label={config.label === "icon" ? text : undefined} onClick={() => setClicked(true)}>
                <span className="fi-btn__logo"><BrandMark /></span>
                {config.label !== "icon" && <span>{text}</span>}
              </button>
              <p className="config-preview__or" aria-hidden="true"><span>ou</span></p>
              <span className="config-preview__legacy" aria-hidden="true">Mot de passe</span>
            </div>
          </div>
          <p className="config-preview__status" role="status">
            {clicked && <>Ce bouton ouvrirait {config.mode === "popup" ? "la fenêtre FaceIN" : "la page FaceIN"}. <button type="button" className="text-button" onClick={onTryUser}>Essayer le parcours complet</button></>}
          </p>
        </div>

        <div className="configurator__code">
          <Segmented legend="Code à copier" name="cfg-code" value={codeTab} onChange={setCodeTab}
            options={[{ value: "html", label: "HTML" }, { value: "js", label: "JavaScript" }]} />
          <CodeBlock label={codeTab === "html" ? "HTML" : "JavaScript"} code={codeTab === "html" ? htmlSnippet(config) : jsSnippet(config)} />
          <p className="note">SDK à venir : ces attributs décrivent l’API visée, aucun script n’est encore publié.</p>
        </div>
      </div>
    </div>
  );
}
