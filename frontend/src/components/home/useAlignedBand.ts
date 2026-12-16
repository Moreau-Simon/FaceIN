import { useEffect, useRef } from "react";

/** Marge du dégradé autour du graphique, égale au padding de `.security-visual`. */
const BAND_MARGIN = 22;

/**
 * Aligne le dégradé du widget « partenaire » sur celui du widget « Que garde le serveur ? ».
 * Le second suit son graphique en CSS ; ce hook mesure le haut de ce dégradé et le reporte dans
 * `--band-top` sur la carte partenaire, tant que les deux cartes sont côte à côte.
 * Empilées (écran étroit), la carte partenaire garde son découpage par défaut.
 */
export function useAlignedBand<T extends HTMLElement>() {
  const ref = useRef<T>(null);

  useEffect(() => {
    const grid = ref.current;
    const partner = grid?.querySelector<HTMLElement>(":scope > .widget--partner");
    const security = grid?.querySelector<HTMLElement>(":scope > .widget--security");
    const chart = security?.querySelector<HTMLElement>(":scope > .widget-card__body .chart-card");
    if (!grid || !partner || !security || !chart) return;

    const update = () => {
      const card = security.getBoundingClientRect();
      const sideBySide = Math.abs(partner.getBoundingClientRect().top - card.top) < 1;
      if (!sideBySide) {
        partner.style.removeProperty("--band-top");
        return;
      }
      const top = chart.getBoundingClientRect().top - card.top - BAND_MARGIN;
      partner.style.setProperty("--band-top", `${Math.round(top)}px`);
    };

    update();
    const observer = new ResizeObserver(update);
    [grid, security, chart].forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, []);

  return ref;
}
