# Rapport qualité

## Widgets alignés, menu uniforme, responsive (2026-12-11)

- `tsc --noEmit` et `npm run build` passent ; NGINX reconstruit, `/`, `/offres`, `/connexion`, `/demonstration` et `/popup/` répondent 200.
- Débordement horizontal mesuré sur 12 pages × 4 largeurs (360, 375, 768, 1024 px) : aucun, hors champ anti-robot volontairement hors écran.
- Vérifié à l'écran : widgets partenaire et serveur à 1280 px (dégradés au même niveau, graphique centré), widget partenaire et sa vue agrandie à 375 px, pages Démo, Connexion et Offres à 375 px, Offres à 1024 px.
- Pas vérifié : tablette en mode portrait sur un vrai appareil, Safari.

## Visage ASCII — vie permanente rétablie, fond sur petit écran (2026-12-11)

| Vérification | Résultat |
|---|---|
| `npm run typecheck` / `npm run build` / CSP | Réussis / 7/7. `engine-*.js` 198,3 kB gzip |
| Vie permanente (1822 px, 20 s) | 5 clignements complets (≈ toutes les 5 s), saccades et micro-mouvements actifs ; ≈ 13,8 rendus complets/s |
| Fréquence (1822 × 1024, DPR 2, 20 s) | 60,0 i/s, p95 17,6 ms, max 17,8 ms, 0 image > 20 ms |
| Petit écran | 375 et 768 px : visage en fond derrière le texte, texte lisible ; contraste calculé au pire cas (glyphe violet pur à 42 %) : ardoise ≥ 4,8:1, titre ≥ 9,9:1 |
| Non vérifié | Mouvement réduit émulé (chemin inchangé : ticker arrêté, image fixe) ; appareils mobiles réels |

## Visage ASCII — caractères plus gros et plus gras (2026-12-11)

| Vérification | Résultat |
|---|---|
| `npm run typecheck` / `npm run build` / CSP | Réussis / 7/7. `engine-*.js` 197,9 kB gzip |
| Grille | 1440 px : 162 × 114 cellules de 10 × 13 px physiques ; 1822 px : 200 × 114 ; mobile : 84 × 65 |
| Fréquence (1822 × 1024, DPR 2, rendu à chaque image pendant 8 s, 6 essais) | 60 i/s, p95 17,7 ms ; 4 essais sans aucune image > 20 ms, 2 essais avec des à-coups isolés (5 à 15 images, max 83 ms) sans lien avec le coût du rendu (moins de cellules qu'avant) |
| Repos | 0 rendu sans pointeur |
| Rendu | Contrôle à la loupe : glyphes épais, cœur des traits en couleur pure ; lisible sur ordinateur, tablette (1024 px) et mobile (375 px) |

## Visage ASCII — gestes retirés (2026-12-11)

| Vérification | Résultat |
|---|---|
| `npm run typecheck` / `npm run build` / CSP | Réussis / 7/7. `engine-*.js` 197,9 kB gzip (−1,1 kB) |
| Immobilité (1822 × 1024, après l'ouverture, sans pointeur) | 25 s, 1 500 images : 0 rendu ; 60,0 i/s, p95 17,6 ms, max 17,8 ms |
| Pointeur | Toujours actif : 107 rendus pendant 1 s de mouvements simulés, retour à la pose de repos à la sortie |
| Ouverture | Terminée normalement (progression 1) |

## Visage ASCII — couleurs vives, gras, tête agrandie, sans animations de vie (2026-12-11)

| Vérification | Résultat |
|---|---|
| `npm run typecheck` / `npm run build` / CSP | Réussis / 7/7. `engine-*.js` 199,0 kB gzip ; repli 0,64 kB gzip |
| Immobilité | 30 s sur la page (1822 px) : 0 image redessinée sur 1 158 images hors gestes ; 398 sur 642 pendant les 5 gestes |
| Fréquence (1822 × 1024, DPR 2, 30 s) | 60,0 i/s, p95 17,7 ms, max 17,8 ms, 0 % > 20 ms |
| Part de la tête coupée par l'écran (repos −23° / max −46° / −6°) | 1280 : 15 / 21 / 9 % · 1440 : 13 / 17 / 7 % · 1822 et 1920 : 12 / 16 / 5 % · 1024 : 15 / 20 / 9 % |
| Écart visage → texte | ≥ 191 px de 1280 à 1920 px, 63 px à 1024 px ; mobile : visage sous les boutons |
| Rendu | Glyphes gras contrôlés à la loupe (×8) ; couleurs : orange et corail dominants sur les zones éclairées, violet dans les ombres |
| Non vérifié | `prefers-reduced-motion` émulé (chemin inchangé) ; appareils réels hors Mac |

## Visage ASCII — gestes des défis de connexion (2026-12-11)

| Vérification | Résultat |
|---|---|
| `npm run typecheck` / `npm run build` / CSP | Réussis / 7/7. `engine-*.js` 199,3 kB gzip (+1,2 kB), à la limite du budget de 200 kB |
| Console | Aucune erreur |
| Lisibilité en ASCII | Six gestes contrôlés au maximum de leur amplitude : rotations gauche / droite, tête levée / baissée, sourire et clignement fort lisibles |
| Rythme (45 s sur la page, sans pointeur) | 6 gestes, tous différents : `blink`, `turn_left`, `turn_right`, `look_down`, `smile`, `look_up` ; pauses de 5,3 à 7,0 s entre la fin d'un geste et le début du suivant ; aucun chevauchement |
| Pointeur | 12 s de mouvements simulés : aucun geste démarré ; reprise 1,7 s après le dernier mouvement |
| Fréquence (1822 × 1024, DPR 2) | Gestes enchaînés de force pendant 17,5 s : 60,0 i/s, p95 17,6 ms, max 17,8 ms, 0 % > 20 ms. Enregistrement de 45 s : 59,6 i/s, p95 17,7 ms, 0,7 % > 20 ms (un pic à 50 ms, non reproduit, probablement dû à l'outil de mesure) ; passe scène 25 fois/s en moyenne (60 pendant un geste) |
| Non vérifié | `prefers-reduced-motion` émulé (gestes désactivés et geste en cours annulé, relu) ; appareils tactiles réels |

## Visage ASCII — agrandi, collé à droite, sans trait (2026-12-11)

| Vérification | Résultat |
|---|---|
| `npm run build` / CSP | Réussi / 7/7 |
| Trait vertical | Bord droit de la grille transparent dans le hero (vérifié en style calculé et en capture) |
| Part de la tête coupée par l'écran (repos −23° / max −46° / −6°) | 1280 px : 15 / 19 / 9 % · 1440 : 14 / 18 / 7 % · 1822 : 12 / 17 / 5 % · 1920 : 12 / 16 / 4 % · 1024 : 15 / 19 / 10 % |
| Écart visage → texte | ≥ 187 px de 1280 à 1920 px, ≥ 83 px à 1024 px ; mobile : visage sous les boutons |
| Fréquence réelle (1822 × 1024, DPR 2, 5 s au repos) | 60,0 i/s, p95 17,6 ms, max 17,8 ms, 0 % > 20 ms |

## Visage ASCII — modèle facecap.glb (2026-12-11)

| Vérification | Résultat |
|---|---|
| `npm run typecheck` / `npm run build` | Réussis. `engine-*.js` 737 kB / 198 kB gzip (à la demande, +27 kB gzip) ; `main-*.js` 117 kB gzip, inchangé ; `facecap.glb` 325 kB copié dans `dist/models/` |
| CSP | 7/7 (décodeur meshopt en WASM couvert par `'wasm-unsafe-eval'`, modèle servi par `'self'`) |
| Console | Liste des 52 blendshapes journalisée, aucune erreur ni avertissement |
| Fréquence réelle (1822 × 1024, DPR 2, panneau visible, 6 s au repos) | Avant (SDF) : 60,0 i/s, p95 17,7 ms, max 17,8 ms, 0 % > 20 ms. Après : 60,0 i/s, médiane 16,7 ms, p95 17,7 ms, max 17,7 ms, 0 % > 20 ms |
| Charge GPU au repos | Passe scène 17,5 fois/s (au lieu de 11,5 : regard et saccades changent la pose), passes légères 7,8, images sans rendu 34,8 |
| Démarrage (modèle en cache) | Modèle prêt 19 ms après la création du moteur, programmes compilés 35 ms plus tard |
| Marges (premier caractère → bord droit / texte) | ≥ 80 px / ≥ 117 px à 1280, 1440, 1822 et 1920 px, pour −45°, −23°, −6° et 0° |
| Captures | Face et trois-quarts aux 4 largeurs, avant (SDF) / après (facecap), modèle éclairé, ouverture et repli : `.hallmark/shots/ascii-face/compare-facecap.html` |
| Animation | Clignement (fermeture complète), regard (±25°), saccades, ouverture et rotation contrôlés image par image ; mobile (375 px) : visage sous les boutons |
| Non vérifié | `prefers-reduced-motion` émulé (même chemin que `?face=static`, relu) ; appareils réels hors Mac ; licence de `facecap.glb` |

## Visage ASCII — grille fine, tête entière, modèle corrigé (2026-12-11)

| Vérification | Résultat |
|---|---|
| `npm run build` | Réussi. `engine-*.js` 631,75 kB / 171,04 kB gzip (à la demande) ; `main-*.js` inchangé (116,97 kB gzip) |
| CSP | 7/7 |
| Fréquence réelle (1822 × 1024, DPR 2, panneau visible, 4 s au repos) | Avant : 59,8 i/s, p95 17,7 ms, max 34,3 ms, 0,4 % d'images > 20 ms. Après : 60,0 i/s, p95 17,7 ms, max 17,8 ms, 0 % |
| Charge GPU au repos | Raymarching ≈ 11,5 fois par seconde (au lieu de 60), 9,2 passes légères, 39,5 images sans rendu |
| Marge droite (premier caractère → bord) | ≥ 62 px à 1280, 1440, 1822 et 1920 px, pour −45°, −23°, −6° et 0° ; aucun chevauchement du texte (écart minimal 50 px à 1280 px) |
| Captures | Face et trois-quarts à 1280, 1440, 1822, 1920 px, avant et après, plus zoom 1:1 et vues du modèle : `.hallmark/shots/ascii-face/compare.html` |
| Animation | Ouverture (poussière → visage) et rotation contrôlées image par image |
| Non vérifié | `prefers-reduced-motion` émulé (chemin de code inchangé, relu) ; appareils réels hors Mac |

## Visage ASCII — corrections après revue (2026-12-11)

| Vérification | Résultat |
|---|---|
| `npm run build` | Réussi. `main-*.js` 372,98 kB / 116,97 kB gzip ; `engine-*.js` 629,53 kB / 170,07 kB gzip (à la demande) ; repli 5,72 kB / 1,69 kB gzip |
| CSP (`site-react-csp.test.cjs`) | 7/7 |
| Délai d'affichage (serveur de dev, cache chaud, 1440 × 900) | Moteur prêt à 208 ms après la navigation (compilation des shaders 41 ms), contre ≈ 1,7 s de page vide auparavant ; ouverture de 3,8 s, visage lisible vers 1,8 s |
| Coût par image | ≈ 4,7 ms (DPR 2, canevas 1728 × 1480, relecture GPU forcée) malgré une tête ≈ 50 % plus grande |
| Rendu (captures 1:1) | Lignes de glyphes rapprochées, silhouette sans `| \`, plus de `@ B #`, couleurs qui suivent l'éclairage, poussière violette lisible |
| Hero | Texte visible dès le premier affichage ; ordre : pastille, titre, description, boutons, notes ; visage aligné sur la ligne centrale de la grille |
| Mobile (375 × 812) | Visage sous le texte, nouveau rendu appliqué |
| Non mesuré ici | Images dupliquées et régularité du bandeau en conditions réelles : le panneau d'aperçu était masqué (`requestAnimationFrame` bridé), seules des captures image par image ont été faites |

## Visage ASCII 3D du hero (2026-12-11)

| Vérification | Résultat |
|---|---|
| `npm run typecheck` | Réussi, 0 erreur |
| `npm run build` | Réussi. `main-*.js` : 372,80 kB min / 116,90 kB gzip. Nouveau chunk à la demande `engine-*.js` : 629,47 kB / 169,97 kB gzip (Three.js + GSAP + shaders). Repli `AsciiFaceFallback-*.js` : 4,95 kB / 1,65 kB gzip. Avertissement du seuil de 500 kB (chunk différé, non bloquant) |
| `node --test client_api/tests/site-react-csp.test.cjs` | 7/7 réussis (aucune ressource externe, aucun script ou style en ligne ajouté) |
| Ordinateur (1440 × 900) | Ouverture contrôlée image par image (timeline GSAP) : poussière → silhouette qui monte → traits sculptés → couleurs. Tête coupée en haut et à droite, cou coupé net, aucun chevauchement avec le texte. Survol à gauche : rotation vers une vue de trois quarts |
| 1024 × 768 et 1920 × 1080 | Visage à droite du texte, sans chevauchement |
| Mobile (375 × 812, DPR 2) | Visage sous les boutons, dans son propre espace, coupé à droite ; ouverture lancée quand 35 % du visage est visible |
| Contrôle de la sculpture | Vues de face, trois quarts et profil (`?face=sculpt&yaw=…`), yeux ouverts et fermés : proportions, paupières, oreilles, lèvres corrigées suite aux retours |
| Performances | ≈ 4,4 ms par image (DPR 2, 1670 × 1500 px, relecture GPU forcée) |
| Non vérifié dans cet environnement | Appareils mobiles physiques (GPU milieu de gamme), absence réelle de WebGL2 (le repli a été généré et typé, pas affiché en conditions réelles), préférence système « mouvement réduit » (chemin de code relu, non émulé) |
## Morceaux communs, menu, favicon (2026-12-11)

- `tsc` et `npm run build` : OK ; dist/ contient favicon.ico, apple-touch-icon.png, et chaque page reçoit le `<head>` commun.
- 13 pages contrôlées dans le navigateur (dev) : une seule en-tête (5 onglets), un seul pied de page (16 liens), 3 icônes, titre propre à chaque page ; /espace renvoie vers /connexion sans session (attendu).
- Mobile 375 px : graphique des offres dans le cadre, tableau défilant avec première colonne figée, menu mobile avec Démonstration mise en avant.
- Après relance de Docker : image NGINX reconstruite ; /, /offres, /connexion, /demonstration, /contact, /popup/, /favicon.ico, /favicon.svg, /apple-touch-icon.png en 200, /tarif.html en 301 vers /offres, les 3 icônes présentes dans le `<head>` servi.
- Carte de connexion réelle chargée (dev, back réel), pied de page complet affiché ; sur mobile 375 px (/inscription), carte de 343 px sans aucun débordement.
- Constaté, hors périmètre front : `/api/health` répond 404 (réponse de l'API elle-même, pas de NGINX) ; le test e2e de la CI qui l'appelle est à vérifier côté back.

## Adresses, Contact et scénarios (2026-12-11)

- `tsc` et `npm run build` : OK, 13 pages dans dist/ ; NGINX reconstruit.
- Via NGINX (curl) : 10 pages en 200 ; `/tarif.html`, `/comment-ca-marche.html?x=1` (paramètres gardés), `/integrer`, `/demo.html`, `/connexion.html`, `/index.html`, `/mentions-legales.html`, `/offres/` en 301 vers l'adresse propre ; adresse inconnue en 404 ; `/demo` toujours en 308 vers la démo partenaire. Vérification ajoutée à la CI.
- Dans le navigateur (dev) : 7 pages sans lien `.html` ni `#contact` ; formulaire présent seulement sur /contact, menu « Contact » actif ; /inscription ouvre l'onglet Inscription, l'adresse et le titre suivent les onglets ; sélecteur de scénarios affiché correctement, aucune erreur console.
- Non vérifié : retour réel depuis la démo partenaire (8443) vers /connexion, le navigateur intégré refusant son certificat auto-signé.

## Carte de connexion à largeur fixe (2026-12-11)

- Défaut : la carte FaceIN intégrée passait de 760 à 595 px selon la longueur du message affiché. Cause : le centrage du body de la pop-up (`justify-items: center`), reporté sur le conteneur par le scope, faisait prendre à la carte la largeur de son contenu.
- Correctif (`src/lib/facein/embed.ts`) : `justify-items: normal` sur le conteneur et `width: 100%` sur la carte. La pop-up autonome n'était pas touchée (`.page` à largeur fixe).
- Vérifié sur six messages successifs et au changement d'onglet : carte 760 px, caméra 395 × 385 px, formulaire 292 px, constants. Build OK, NGINX reconstruit.

## Textes grand public (2026-12-11)

- `tsc` et `npm run build` : OK ; image NGINX reconstruite.
- Texte visible de 8 pages (accueil, Fonctionnement, Offres, À propos, Confidentialité, CGU, mentions légales, Connexion) analysé : plus aucun terme technique hors section développeurs (« jeton ») et « sans engagement » (sens commercial).
- Schéma « appareil perdu » : « Désactivation » tient dans sa boîte (99 px sur 150). Page Fonctionnement : schéma et étapes vérifiés à l'écran. Aucune erreur console.
- Non vérifié à l'écran : toutes les fenêtres agrandies des widgets et le parcours complet de la démo (textes modifiés dans le code, build OK).

## Connexion grand public (2026-12-11)

- Build OK ; image NGINX reconstruite.
- Page Connexion (dev) : pas de bouton de suppression, journal et bloc sous la caméra masqués, nouveaux textes affichés, aucune erreur console.
- Connexion simulée (événement `facein:authentifie`) : redirection vers Mon espace, en-tête « Mon espace », bouton « Supprimer mon compte » présent ; session de test effacée ensuite.
- Incident corrigé : la suppression de la copie temporaire (worktree avec jonction) avait effacé une partie de `frontend/node_modules` ; restauré par `npm install`, package.json et lockfile inchangés.
- Non vérifié : connexion réelle avec caméra après ces changements ; reste du site encore à reformuler pour le grand public.

## Connexion intégrée et redirection partenaire (2026-12-11)

- `npm run build` (typecheck compris) : OK.
- Pile Docker démarrée : la page Connexion (Vite, port 5173) charge le client depuis /popup/ ; moteur ZKP prêt ; onglet Connexion par défaut ; aucune erreur console.
- `?service=novapay-demo&retour=https://localhost:8443/demo/` : bandeau NovaPay affiché, retour accepté ; un retour vers une origine non déclarée est refusé (pas de redirection).
- Démo NovaPay servie en local (origine déclarée http://127.0.0.1:3001) : le fragment est lu puis effacé de l'adresse ; un `etat` différent est refusé.
- Non vérifié : connexion biométrique complète (caméra et visage enrôlé), vérification réelle du jeton au retour sur https://localhost:8443 (certificat auto-signé refusé par le navigateur de test). https://localhost sert encore l'ancien build tant que l'image NGINX n'est pas reconstruite.

## Rubans ASCII (2026-12-11)

- `npm run build` (typecheck compris) : OK ; plus de chunk three.js.
- Navigateur intégré (Intel UHD 620) : 1,56 ms par image, GPU compris, en plein écran (1514×1049 px de tampon).
- Accueil : fond collé sous l'en-tête (69 px), présent au défilement, curseur vérifié ; bandeau démo et page Connexion en version légère ; aucune erreur console.
- 375 px : aucun débordement horizontal, rubans atténués (opacité 0,34) derrière le titre.
- L'animation ASCII « preuve ZKP » de la section précédente a été retirée à la demande (section et code supprimés).
- Non mesuré : 60 images/s réelles (le panneau de test plafonne à 30), mobiles réels.

## Animation ASCII ZKP (2026-12-11)

- `npm run build` (typecheck compris) : OK. Bundle principal +32 Ko (+13 Ko gzip).
- Navigateur intégré (GPU Intel UHD 620, 1024 px) : ~5,7 ms de calcul par image ; le panneau plafonne à 30 images/s, même sans animation.
- Les 5 chapitres vérifiés visuellement à 1024 et 375 px ; curseur (répulsion et lueur) vérifié.
- 320, 1440, 2560 px : aucun débordement horizontal ; cadre 288×440 à 320 px, 1160×620 au-delà de 1290 px.
- `prefers-reduced-motion: reduce` : image fixe (chapitre Vérification), pas de bouton Rejouer, chapitres cliquables ; repli Canvas 2D vérifié (Chrome sans GPU).
- Non mesuré : 60 images/s sur un navigateur non plafonné, mobiles réels.

## Hero 3D interactif (2026-12-10)

- `npm run build` (typecheck compris) : OK. Avertissement de taille sur le chunk `HeroScene` (932 Ko, 248 Ko gzip), chargé en différé sur l'accueil seulement.
- Chrome headless (WebGL logiciel) à 320, 375, 768, 1440 et 2560 px : scène collée sous la navigation, bas = haut du bandeau défilant, aucun débordement horizontal.
- `prefers-reduced-motion: reduce` : ruban SVG affiché, pas de WebGL.
- Mobile : rubans atténués (opacité 0,36) pour garder le titre lisible ; 650 particules au lieu de 1 800.
- Non mesuré : fluidité sur un vrai GPU (le rendu logiciel de test tourne à ~4 images/s, non représentatif).

## Textes professionnels et illustrations (2026-12-10)

| Vérification | Résultat |
|---|---|
| `npm run build` (typecheck compris) | Réussi |
| Recherche des mentions internes (« prototype », « à venir », « à définir », « illustratif », « visé », « SAE »…) dans `src/` | Plus aucune dans les pages affichées, hormis mentions légales et responsable de traitement (volontaire) et `ExperienceWidget*` (non affiché) |
| Ruban du hero, 320, 375, 768, 1024, 1440 et 2560 px | Haut du ruban = bas de la barre de navigation, bas du ruban = haut du bandeau défilant, pas de débordement horizontal, texte lisible sur mobile |
| Ruban pendant la dérive (10 s, 20 mesures) | Bord haut des bandes toujours au moins 99 px au-dessus du bloc : aucun trou |
| Bandeau démo 1440, 900 et 600 px | Terminal opaque, ruban contenu dans la carte |
| Fenêtre « Identité liée à un appareil » | Nouveau texte, sans étiquette « Illustration » |

## Introduction « fuite de données / bouclier » de l’accueil (2026-12-04, version interactive)

| Vérification | Résultat |
|---|---|
| `npm run typecheck` | Réussi, 0 erreur |
| `npm run build` | Réussi. `main-*.js` : 519,01 kB min / **163,83 kB gzip** (+13,4 kB / +4,7 kB gzip par rapport à la version sans introduction). CSS : 89,50 kB / 19,47 kB gzip. Toujours l’avertissement du seuil de 500 kB (non bloquant) |
| Ordinateur (1440 × 900), parcours complet | Jaillissement à l’apparition, bulle d’exemple par défaut avec halo, survol à gauche, en haut et à droite (le trait pointé suit la souris, ses voisins se penchent). Bascule « Avec FaceIN » : bouclier, bulles « protégée », « sans danger », « rien à voler ». Retour « Sans FaceIN » : l’éventail ressort |
| Clavier | La scène reçoit le focus (cadre violet visible), les flèches parcourent les exemples, le texte `aria-live` annonce l’exemple courant |
| Mobile (390 × 844, tactile) | Scène au-dessus, interrupteur juste dessous, consigne « Touchez… ». Toucher un trait affiche sa bulle au-dessus de l’éventail. Défaut corrigé : la bulle couvrait l’éventail et l’étiquette de gravité débordait |
| Mouvement réduit | Éventail complet d’emblée, bascule sans animation, pas d’inclinaison, halo fixe ; bulles et clavier fonctionnent |
| Débordement horizontal | Aucun (1440 et 390 px) |
| Console | Aucune erreur (captures headless et panneau d’aperçu), hormis le 404 de `/favicon.ico` |

**Réserves**
- Fluidité sur un téléphone d’entrée de gamme : non mesurée (captures headless seulement).
- Lecture par NVDA / VoiceOver de la scène et de ses annonces : à valider sur appareil réel.

## Corrections du 2026-12-04 (widgets d’accueil, fenêtres agrandies, page Fonctionnement, revue d’affichage)

| Vérification | Résultat |
|---|---|
| `npm run typecheck` | Réussi, 0 erreur |
| `npm run build` | Réussi. `main-*.js` : 505,63 kB min / **159,09 kB gzip**. CSS : 85,07 kB / 18,54 kB gzip. Vite signale le seuil de 500 kB minifiés (avertissement, non bloquant) |
| Ordre des couches CSS | Dev et production : `reset, base, layout, components, pages, responsive` (la couche `pages` passait auparavant en dernier sur toutes les pages, voir DECISIONS) |
| Revue d’affichage | 11 pages à 1440 et 390 px (captures headless) : pas de débordement horizontal, pas de texte rogné, pas d’image de taille nulle. Défauts relevés corrigés et recapturés : menu mobile, connexion, tarifs, en-têtes, sommaire, récit, accueil, lien de confidentialité, encadrés de révocation et « ? » de la FAQ |
| Ancres du sommaire (1440 px) | Les 6 liens amènent la section à 128 px du haut, titre entièrement visible. Le lien actif est correct, y compris en sautant de Questions à Étapes |
| Menu mobile (390 px) | Ouvert après un défilement de 1 200 px : l’en-tête reste visible et la page ne défile plus derrière |
| Fenêtres agrandies | Scène à gauche, explication à droite à partir de 1 000 px ; empilées en dessous. 5 fenêtres vérifiées à 1440 px ; parcours et « Que garde le serveur ? » à 390 px |
| Console | Aucune erreur, hormis le 404 de `/favicon.ico` (aucune page ne déclare de favicon) |

**Réserves**
- Favicon absent sur toutes les pages : non traité.
- Lecteurs d’écran (NVDA / VoiceOver) sur le lecteur d’étapes et le sommaire : à valider sur appareil réel.

## Restauration du parcours FaceIN (2026-12-01)

| Vérification | Résultat |
|---|---|
| `npm run typecheck` | Réussi, 0 erreur |
| `npm run build` | Réussi ; 10 entrées HTML générées |
| Signaux publics ZKP | Le client exige les 4 signaux attendus par l’API ; WASM et zkey synchronisés avec `client_api/circuit/` |
| API | Base `/api` relative par défaut ; aucune URL `http://localhost:8000` codée en dur |
| Consentement | Requis avant d’ouvrir la caméra, en inscription comme en connexion |
| Parcours réel | Non exécuté bout en bout : nécessite HTTPS/NGINX, l’API et une caméra réelle |

Le rapport de présence reste un contrôle local de défense en profondeur, non une attestation cryptographique. L’identifiant `service_cible` et `/api/jetons/verifier` n’existent pas encore et n’ont pas été implémentés. La page publique reste la démonstration actuelle ; le parcours cloud conservé dans `src/features/connection/ConnectionPage.tsx` n’est pas raccordé à la route.

## Corrections du 2026-11-29 (ruban, widgets, démo, révocation, offres, espace connexion)

| Vérification | Résultat |
|---|---|
| `npm run typecheck` | Réussi, 0 erreur (avec `src/lib/facein/` présent localement, voir réserve) |
| `npm run build` | Réussi ; 10 entrées HTML générées |
| Bundle principal | `main-*.js` 491,49 kB min / **152,90 kB gzip** (+6,5 kB gzip par rapport à l’état initial : 146,44 kB gzip ; lecteur pas à pas, schémas, page connexion) ; CSS 80,87 kB / 17,60 kB gzip |
| Console | Aucune erreur sur accueil, offres, connexion, fonctionnement, intégrer (390, 768, 1440 px). En mouvement réduit, seul l’avertissement informatif de Motion « Reduced Motion enabled » apparaît |
| Débordement horizontal | Aucun (`scrollWidth` = viewport) sur les 5 pages × 3 largeurs |
| Hero | Ruban sur le côté droit à 390, 768, 1024, 1440 et 1920 px (auparavant au milieu-droit à 1920 px, sur le titre à 768 px) |
| Dialogue des widgets | Focus sur « Fermer » à l’ouverture, Escape ferme, focus rendu au bouton « Agrandir », `overflow` du body restauré |
| Espace connexion | Envoi vide : récapitulatif d’erreurs focalisé, liens vers les champs ; saisie valide : panneau d’indisponibilité focalisé ; changement d’onglet : focus sur le titre ; reprise de la démo à l’étape mémorisée |
| Mouvement réduit | Ruban, terminal, widgets et révocation rendus à l’état final, sans boucle ; lecteur pas à pas en pause par défaut |
| WebGL | Non modifié ; budget 3D inchangé |

**Réserves**
- À cette date, `src/lib/facein/` était absent du worktree : le typecheck final dépendait de fichiers locaux non suivis. Les modules ont été reconstruits et vérifiés le 2026-12-01 (voir le rapport ci-dessus).
- `package-lock.json` n’est pas synchronisé avec `package.json` (`npm ci` échoue : `@emnapi/*` manquants). Non modifié ici.
- Classes sans style dans du code non rendu : `ExperienceWidget*`, `ZoomableWidget`, `language-link`. Les composants actifs sont stylés.
- À valider sur appareil réel : fluidité de la dérive du ruban sur mobile bas de gamme, lecteurs d’écran (NVDA / VoiceOver) sur le lecteur pas à pas.

- **État de fusion (2026-11-25)** : les résultats ci-dessous sont des relevés des branches avant fusion. Le parcours cloud dépendait de `src/lib/facein/`, alors absent du workspace ; le build a depuis été revalidé après reconstruction des modules.
- **Date** : 2026-11-22
- **Périmètre** : six pages React (accueil, connexion, espace client, comment ça marche, intégrer, tarifs)
- **Verdict** : prêt pour une première version, avec les réserves listées plus bas.

## Modèle 3D actuel du hero — sceau d’identité (2026-11-17)

| Vérification | Résultat |
|---|---|
| `npm --prefix frontend run build` (TypeScript strict + Vite) | Réussi ; 5 entrées HTML générées |
| Bundle principal | 439,73 kB min / **136,42 kB gzip** |
| Chunk R3F différé | 922,65 kB min / **244,09 kB gzip**, sous le budget 450 kB gzip ; Vite signale le seuil de taille minifiée de 500 kB |
| Rendu visible | 1 canvas, **aucun SVG dans le hero** ; `renderer.info` : **6 draw calls**, **10 904 triangles**, **0 point**, 1 texture signalée par le renderer |
| Responsive | 320, 360, 390, 768, 1024 et 1440 px : un canvas, aucun SVG et `scrollWidth` égal au viewport |
| Mouvement réduit | Le canvas 3D reste présent, aucun SVG ; le compteur de rendu reste stable pendant l’observation |
| Repli WebGL | Testé avec WebGL2 neutralisé : message `role="status"`, aucun canvas ni SVG |
| FPS / pause hors écran | Non mesurés de façon fiable dans cette session : le navigateur de contrôle marquait la page comme masquée et limitait les frames |
| Console | Aucune erreur de rendu après rechargement complet ; avertissement de dépréciation `THREE.Clock` provenant de R3F/Three.js |
| Dépendances | Aucune nouvelle dépendance ; Three.js et React Three Fiber déjà installés |

## Effets premium (upgrade R3F + effets DOM) — état antérieur (2026-11-17)

Analyse des cinq dépôts demandés puis implémentation (détails et licences dans `docs/DECISIONS.md`) ; budget 3D inchangé (`docs/PERF_BUDGET_3D.md`).

| Vérification | Résultat |
|---|---|
| `npm run typecheck` | Réussi, 0 erreur |
| `npm run build` | Réussi ; 5 entrées HTML générées |
| Chunk 3D | `RibbonScene-*.js` 926,71 kB min / **245,82 kB gzip** — sous le budget 450 kB gzip (budget inchangé : apparition + parallaxe + scintillement ne coûtent ni draw call ni triangle) |
| Bundle principal | `main-*.js` 439,43 kB min / 136,31 kB gzip, dont +2,7 kB gzip pour les cinq effets DOM (0 nouvelle dépendance npm) |
| CSS | 65,17 kB (14,94 kB gzip), +0,42 kB pour `shiny-text`, `spotlight-card`, `typed-terminal` |
| Nouveaux composants | `BlurText`, `Magnet`, `ShinyText`, `useSpotlight`, `TypedTerminal` dans `components/ui/` |
| Accessibilité | `aria-label` sur le titre BlurText, résumé `sr-only` du terminal, effets `Magnet`/spotlight sans impact clavier, `prefers-reduced-motion` respecté partout (rendu statique/instantané) |
| Statut prototype | Libellés du terminal alignés (« cible », « simulé », « à venir ») |
| Mesures runtime 3D (draw calls, FPS, pause) | **Exécutées** (fenêtre redevenue visible) : 61 fps, 3 draw calls, 900 triangles, 180 points, 0 texture ; pause hors viewport vérifiée par compteur de frames |

## Premier modèle en rubans du hero — remplacé (2026-11-17)

Intégration R3F cadrée par `docs/PERF_BUDGET_3D.md` ; décision consignée dans `docs/DECISIONS.md`.

| Vérification | Résultat |
|---|---|
| `npm run typecheck` | Réussi, 0 erreur (avec `@types/three@^0.187.0` ajouté en devDependency) |
| `npm run build` | Réussi ; le bundle principal passe de 428,95 à 431,86 kB (+2,91 kB : wrapper, détection, repli) |
| Chunk 3D différé | `RibbonScene-*.js` 924,89 kB min / **245,22 kB gzip** — sous le budget de 450 kB gzip, chargé après le premier rendu (fallback SVG pendant le chargement) |
| CSS | 63,72 kB (14,52 kB gzip), +0,21 kB pour `.ribbon-3d*` |
| Montage DOM | Wrapper `.ribbon-3d.home-hero__ribbons` présent, `aria-hidden="true"`, libellé `sr-only`, canvas monté |
| Console | Aucune erreur pendant le chargement et le montage |
| Dépendances | `three@^0.187.0` + `@react-three/fiber@^9.8.2` (peers React 19.3.1 ✓) ; `@types/three` ajouté ; drei/postprocessing/gsap refusés |
| Mesures runtime (draw calls, triangles, FPS, pause hors viewport) | **Exécutées le 2026-11-17, fenêtre visible** : 60–61 fps mesurés sur ~1 s ; `renderer.info` = **3 draw calls** (budget < 12), **900 triangles** (budget < 30 000), **180 points** (budget ≤ 200), **0 texture**, 3 géométries, 3 programmes shader. Pause vérifiée : compteur `info.render.frame` figé hors viewport (2 141 → 2 141 en 1,5 s) puis reprise au retour (2 141 → 2 215). Largeur mobile ~437 px : canvas 451×585 rendu, 3 draw calls |
| Console et responsive | 0 erreur console sur les cinq pages en prévisualisation ; aucun débordement horizontal (437 px) |
| Tests non exécutables dans cet environnement | Appareil mobile réel, WebGL désactivé, heap snapshot après navigation aller-retour |

## Réécriture éditoriale (2026-11-17)

| Vérification | Résultat |
|---|---|
| `npm run typecheck` | Réussi, 0 erreur |
| `npm run build` | Réussi ; 5 entrées HTML générées |
| Mentions de statut | Centralisées dans `src/app/content.ts` ; les pages distinguent la cible du projet et l’état du prototype |
| Pages réécrites | Accueil, fonctionnement, connexion, intégration, offres, en-tête/pied de page et aperçu interactif |
| Promesses retirées | Chiffres de connexions, « 128/256 valeurs », « 2 sur 3 », « 1 clic », renouvellement à 6/12 mois et tarifs présentés comme actifs |
| Navigation | Les cinq URL répondent en prévisualisation ; titres HTML et `document.title` à jour |
| Console navigateur | Aucune erreur pendant le contrôle des cinq pages |
| Responsive après réécriture | 439 px et 1269 px ; aucun débordement horizontal |
| Linter / tests | Toujours non disponibles : aucun linter ni test automatisé n’est configuré |

## Audit et restructuration (2026-11-17)

| Vérification | Résultat |
|---|---|
| `npm run typecheck` (TypeScript strict, `noUnusedLocals`/`noUnusedParameters`) | Réussi, 0 erreur |
| `npm run build` | Réussi ; 5 entrées HTML générées dans `dist/` |
| Graphe d’imports (`src/`) | 0 dépendance circulaire |
| URLs internes | Centralisées dans `src/app/navigation.ts`; plus aucune chaîne `.html` en dur dans les pages |
| Ancres | Cohérentes (les IDs des étapes d’intégration sont générés depuis `step.id`) |
| Routes en prévisualisation | `/index.html`, `/connexion.html`, `/comment-ca-marche.html`, `/integrer.html`, `/tarif.html` → HTTP 200 |
| Linter | Non configurable : aucun linter n’est installé dans ce dépôt (le typecheck strict en fait office) |
| Tests | Aucun test automatisé n’existe dans le frontend ; les contrôles sont manuels |

Architecturalement : `app/` (composition, routes, navigation), `components/{layout,ui,visuals}/`, `features/<page>/`, `styles/site.css`. Code mort supprimé : liste `documentationIndex` inutilisée, classe CSS `.expand-mark`, gestionnaires Échap dupliqués avec l’événement natif `cancel` des dialogues, `useMemo` sans bénéfice sur quatre éléments.

## Résultats

| Vérification | Résultat |
|---|---|
| `npm install` | Réussi; 0 vulnérabilité signalée par npm |
| `npm run build` | Réussi; TypeScript strict puis Vite 8 multipage |
| Pages dans le serveur de prévisualisation | Les cinq URL renvoient HTTP 200 |
| Responsive | Contrôle après réécriture à 439 px et 1269 px ; aucun débordement horizontal sur les cinq pages |
| Navigation et ancres | Contact atteint le formulaire depuis la page Tarifs; aucune ancre locale manquante ni ID dupliqué |
| Console navigateur | Aucune erreur JavaScript ou console pendant le contrôle des pages |
| Widget d’aperçu | Dialogue supérieur, verrouillage du défilement, focus/restauration, Échap, clic sur l’overlay, sélection d’offre, mouvement réduit et rendu mobile vérifiés |
| Navigation de l’en-tête | « Télécharger » et « À propos » retirés; Contact mène au formulaire |
| Tarifs | Formules présentées comme indicatives ; aucun abonnement ni paiement opérationnel |
| Formulaire de contact | Validation et avertissement vérifiés; aucun message n’est envoyé sans service configuré |
| Parcours d'inscription | Validation invalide bloquée; formulaire valide ouvre l'étape de démonstration et son avertissement |
| Autres interactions | Onglets, menu mobile, recherche « Python »/aucun résultat, FAQ, copie de code, lien de contact et message de révocation vérifiés |
| Clavier et mouvement réduit | Lien d'évitement visible au focus; préférence `prefers-reduced-motion` vérifiée |

## Taille du build

- JavaScript : 439,43 kB (136,31 kB gzip) après l’upgrade R3F et les cinq effets DOM ; chunk différé `RibbonScene` 926,71 kB (245,82 kB gzip), chargé à la demande.
- CSS : 65,17 kB (14,94 kB gzip) après ajout des styles `.ribbon-3d`, `.shiny-text`, `.spotlight-card`, `.typed-terminal`.
- Les métriques LCP/INP/CLS n'ont pas été mesurées.

## Contraste et accessibilité

Contrastes calculés pour les principaux tokens sur fond blanc : `--ink` 15,54:1, `--muted` 5,43:1, `--primary` 6,19:1 et `--soft-muted` 5,20:1. Le focus clavier est visible, les champs ont des labels, les FAQ utilisent les éléments natifs `details/summary`, et les graphiques décoratifs ont un nom accessible.

Ce contrôle n'est pas un audit WCAG automatisé complet; certains textes minuscules dans les maquettes illustratives restent à revoir lors d'une validation d'accessibilité formelle.

## Corrections réalisées

- Identifiants des dégradés SVG rendus uniques entre illustrations.
- Débordement horizontal du code sur petit écran corrigé; toutes les pages passent désormais les quatre largeurs testées.
- Ancres du guide d'intégration et chemins des cinq entrées vérifiés.
- Exports JSX bruts inutilisés retirés après migration de leurs rendus vers les composants React.
- Les widgets principaux de l’accueil peuvent être agrandis en premier plan dans un dialogue accessible.
- Un aperçu produit interactif reprend les codes de composition Stripe avec une illustration locale et des indicateurs explicitement fictifs.
- Le bouton de contact de la section finale a été retiré à la demande; les autres contenus de cette section sont conservés.
- Le formulaire de contact et les tarifs demandés sont intégrés; l’absence de service de soumission et de facturation est signalée clairement.
- Révocation, téléchargement et authentification ne prétendent pas appeler un service absent; les limites sont annoncées dans l'interface.
- Les textes répétitifs ont été remplacés par une formulation cohérente avec l’état du prototype : cible, limites, métadonnées et fonctions encore à implémenter.
- Les animations SVG et au scroll respectent `prefers-reduced-motion`.
- Le flux caméra est arrêté/nettoyé lors de l'arrêt, du changement d'étape et du démontage du composant.

## Réserves restantes

- Aucun backend HTTP, SDK téléchargeable, compte, reconnaissance faciale, révocation ou jeton réel n'est fourni par ce projet; ces éléments ne sont pas simulés comme fonctionnels.
- Le formulaire de contact est une maquette validable mais ne transmet pas les messages tant qu’un canal de réception n’est pas configuré.
- Les offres et prix sont affichés, mais aucun abonnement ni paiement n’est encore connecté à un service de facturation.
- L'aperçu caméra réel n'a pas été activé pendant le contrôle; il dépend d'une permission explicite et d'un appareil compatible.
- Les tarifs, mentions légales et affirmations produit doivent être confirmés avant publication.
- Un audit d'accessibilité formel et des mesures de performance réelles restent à effectuer.
- Aucun linter ni test automatisé n'est configuré dans le frontend : l'ajout d'ESLint et de Vitest reste recommandé avant une montée en charge de l'équipe.
| `npm install` puis `npm run build` | Réussi (TypeScript strict, Vite multipage). Le `package-lock.json` désynchronisé de la branche a été régénéré. |
| Débordement horizontal | Aucun à 360, 768, 1024 et 1440 px sur les six pages |
| Console navigateur | Aucune erreur JavaScript sur les six pages |
| Inscription de bout en bout | Réussie avec l’API de `capture_camera_photo` : caméra, modèles, descripteur 128D, coffre IndexedDB, engagement Poseidon, `POST /api/register` |
| Connexion | `GET /api/nonce` et défis de présence reçus et affichés. Non validée jusqu’au jeton : voir réserves. |
| Erreurs du parcours | Caméra refusée ou indisponible, pseudo inconnu sur l’appareil, API injoignable : messages explicites et bouton « Réessayer » |
| Espace client | Accès refusé sans session (redirection vers la connexion), compte à rebours, « Mettre fin », filtres de l’historique |
| Widgets de l’accueil | Survol, pression, ouverture agrandie animée, fermeture par Échap et clic extérieur, bascule d’offre, survol des barres |
| Démonstration guidée | Défilement automatique, pause, navigation par étape, fermeture clavier |
| Mouvement réduit | Animations désactivées ou figées avec `prefers-reduced-motion` |

## Réserves

- **Connexion complète non vérifiée ici** : le test s’est fait en navigateur automatisé, avec une photo comme caméra. Le calibrage du test de présence a échoué. C’est le comportement attendu face à une photo, mais l’environnement de test était aussi trop lent (environ 18 s par détection). La vérification finale par les nœuds (`POST /api/authenticate`) demande en plus le réseau de nœuds gRPC lancé avec `docker compose`. À tester sur un poste réel, avec une vraie caméra.
- **Historique des connexions** : il est enregistré sur l’appareil en attendant une route API. Les lignes « Exemple » disparaissent dès la première connexion venant d’un site partenaire.
- **Chiffres de l’accueil** : ce sont des exemples, signalés comme tels.
- **Formulaire de contact et SDK** : aucun envoi ni SDK publié, ce qui est signalé dans l’interface.

## Taille du build

- JavaScript : environ 493 kB (157 kB gzip). Les bibliothèques biométriques sont chargées à la demande, uniquement sur la page de connexion.
- CSS : environ 63 kB (14 kB gzip). La police Inter est auto-hébergée.
- Modèles et circuit (`public/facein/`) : environ 25 Mo, téléchargés uniquement au démarrage de la caméra.
