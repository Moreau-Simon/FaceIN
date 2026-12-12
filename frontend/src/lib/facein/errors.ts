/**
 * Message affichable pour une erreur : jamais le texte technique du navigateur (souvent en anglais,
 * parfois avec un lien vers une spécification). Même règle que `messageErreur` du client FaceIN
 * (client_api/js/facein-core.js) : erreurs du navigateur reconnues à leur nom, coupure réseau
 * détectée, texte technique remplacé par `fallback` ; un message déjà rédigé en français est gardé.
 */
export function friendlyError(error: unknown, fallback: string): string {
  const name = error instanceof Error || error instanceof DOMException ? error.name : "";
  const raw = error instanceof Error || error instanceof DOMException ? error.message : String(error ?? "");

  switch (name) {
    case "NotAllowedError":
      return "Le déverrouillage de l’appareil a été annulé ou a pris trop de temps. Réessayez.";
    case "AbortError":
      return "L’opération a été annulée. Réessayez.";
    case "TimeoutError":
      return "L’opération a pris trop de temps. Réessayez.";
    case "QuotaExceededError":
      return "L’espace de stockage de votre navigateur est plein. Libérez de la place, puis réessayez.";
    default:
      break;
  }
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(raw)) {
    return "Impossible de joindre FaceIN. Vérifiez votre connexion internet, puis réessayez.";
  }
  if (!raw || /https?:\/\/|\b(the|was|is|not|failed|error|undefined|null|cannot|unexpected|invalid|operation)\b/i.test(raw)) {
    return fallback;
  }
  return raw;
}
