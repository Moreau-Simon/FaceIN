import { fallbackPortrait } from "./fallbackPortrait";

/**
 * Repli sans WebGL : le même visage, figé, exporté depuis le rendu temps réel.
 * Le texte reste de vrais caractères ASCII, colorés par le dégradé FaceIN (background-clip: text).
 */
export function AsciiFaceFallback() {
  return <pre className="ascii-face__fallback">{fallbackPortrait}</pre>;
}
