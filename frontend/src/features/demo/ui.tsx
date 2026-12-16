import { useRef, useState } from "react";
import type { KeyboardEvent } from "react";

/**
 * Onglets accessibles (motif ARIA « tabs ») : flèches, Début et Fin déplacent la sélection,
 * un seul onglet est atteignable avec Tab.
 */
export function useTabs<T extends string>(baseId: string, ids: readonly T[], selected: T, onSelect: (id: T) => void) {
  const refs = useRef(new Map<T, HTMLButtonElement>());

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const index = ids.indexOf(selected);
    const moves: Record<string, number> = { ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1, Home: 0, End: ids.length - 1 };
    if (!(event.key in moves)) return;
    event.preventDefault();
    const next = ids[(moves[event.key] + ids.length) % ids.length];
    onSelect(next);
    refs.current.get(next)?.focus();
  }

  return {
    tab: (id: T) => ({
      id: `${baseId}-tab-${id}`,
      type: "button" as const,
      role: "tab" as const,
      "aria-selected": selected === id,
      "aria-controls": `${baseId}-panel-${id}`,
      tabIndex: selected === id ? 0 : -1,
      onClick: () => onSelect(id),
      onKeyDown,
      ref: (element: HTMLButtonElement | null) => {
        if (element) refs.current.set(id, element);
        else refs.current.delete(id);
      },
    }),
    panel: (id: T) => ({
      id: `${baseId}-panel-${id}`,
      role: "tabpanel" as const,
      "aria-labelledby": `${baseId}-tab-${id}`,
      hidden: selected !== id,
    }),
  };
}

/** Groupe de boutons radio présenté comme un sélecteur segmenté. */
export function Segmented<T extends string>({ legend, name, value, options, onChange, hint }: {
  legend: string;
  name: string;
  value: T;
  options: readonly { value: T; label: string; disabled?: boolean }[];
  onChange: (value: T) => void;
  hint?: string;
}) {
  return (
    <fieldset className="choice-group">
      <legend>{legend}</legend>
      <div className="choice-group__options">
        {options.map((option) => (
          <label key={option.value} className={option.disabled ? "is-disabled" : undefined}>
            <input type="radio" name={name} value={option.value} checked={value === option.value} disabled={option.disabled} onChange={() => onChange(option.value)} />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
      {hint && <small className="choice-group__hint">{hint}</small>}
    </fieldset>
  );
}

/** Petites icônes de la démo, dessinées au trait dans la couleur du texte. Toujours décoratives. */
const ICON_PATHS = {
  play: <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" stroke="none" />,
  pause: <path d="M8 5h3v14H8zM13 5h3v14h-3z" fill="currentColor" stroke="none" />,
  replay: <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v4h4" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  cross: <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  alert: <path d="M12 3.5a8.5 8.5 0 1 1 0 17a8.5 8.5 0 0 1 0-17zM12 7.5v5.5M12 16.2v.3" />,
} as const;

export type DemoIconName = keyof typeof ICON_PATHS;

export function DemoIcon({ name, className }: { name: DemoIconName; className?: string }) {
  return (
    <svg className={`demo-icon${className ? ` ${className}` : ""}`} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {ICON_PATHS[name]}
    </svg>
  );
}

/** Bouton « Copier » compact avec retour annoncé. */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<"idle" | "ok" | "error">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("ok");
    } catch {
      setState("error");
    }
    window.setTimeout(() => setState("idle"), 1800);
  }
  return (
    <button type="button" className="console-copy" onClick={copy} aria-label={`Copier ${label}`}>
      {state === "ok" ? "Copié" : state === "error" ? "Impossible" : "Copier"}
      <span className="sr-only" aria-live="polite">{state === "ok" ? `${label} copié.` : state === "error" ? "Copie impossible." : ""}</span>
    </button>
  );
}
