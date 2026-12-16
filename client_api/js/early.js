// Chargé dans <head> : signale que JavaScript est actif avant le premier
// rendu (les règles .js du CSS masquent la caméra tant qu'elle est inactive).
// Fichier séparé, car la CSP de la pop-up interdit les scripts en ligne.
document.documentElement.classList.add("js");
