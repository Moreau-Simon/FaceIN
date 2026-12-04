# Decisions

> Journal des décisions techniques et artistiques (plus récent en haut).

## Format
`## [AAAA-MM-JJ] Titre` - Contexte - Options considérées - Décision - Raisons - Conséquences.

## [2026-12-04] Finition Hallmark de la page Démo (profondeur « polish »)

- **Contexte** : passe `/hallmark redesign ./demo.html polish` après le commit `c4df538`. Une finition garde le système (violet `#533afd`, Inter, espacements) et la mise en page ; elle ne corrige que ce que les règles Hallmark relèvent (tics de génération, contraste, états, mouvement, jetons).
- **Options** : refonte complète (nouvelle composition), restylage (nouveau thème), ou finition sur place.
- **Décision** : finition sur place, sans restructuration.
  - **Jetons** : toutes les couleurs de `styles/demo.css` passent par des variables `--demo-*` déclarées en tête de la couche `pages` (surfaces claires, site fictif « Atelier Lune », inspecteur et caméra en mode nuit). Plus aucune couleur littérale après ce bloc.
  - **Cadres dessinés retirés** : plus de fausse barre de navigateur (trois points et URL) autour de l’écran simulé, de la fenêtre FaceIN ni de la console partenaire. L’adresse affichée devient une légende « Page affichée atelier-lune.fr/… » au-dessus de l’écran (`<figure>` / `<figcaption>`), et la fenêtre FaceIN commence par sa ligne d’origine `verify.facein.fr`.
  - **Icônes** : les caractères ▶ ❚❚ ↻ ✓ ✕ ! des cartes de scénario, du lecteur et de l’écran d’échec sont remplacés par un petit jeu d’icônes SVG (`DemoIcon`, dans `ui.tsx`, `aria-hidden`).
  - **Textes** : plus de surtitres ni de pastilles numérotées ; les métadonnées ne sont plus jointes par « · » mais séparées par un filet (`.meta-row`). Libellés reformulés : titre d’onglet « Démonstration de FaceIN », intertitres « Configurateur de bouton » et « Tableau de bord » (l’ancienne accroche ouvre le paragraphe), boutons « Me connecter sur Atelier Lune » et « Voir un visage non reconnu », valeurs « — » remplacées par « aucun », étiquettes du journal « acceptée » / « refusée » sans symbole. La consigne « choisissez un scénario » n’apparaît plus qu’une fois sous les cartes et une fois dans l’écran d’accueil (intertitre « Aucun scénario en cours », ligne d’indication supprimée, inspecteur vide sans consigne).
  - **Mouvement et états** : plus de halo ni de pulsation décorative (points de statut, paquets en transit) ; un seul signal au survol (pas de translation en plus de la couleur) ; états désactivés explicites ; balayage de la caméra animé en `transform` uniquement, figé en mouvement réduit. Le voile de pause n’utilise plus `backdrop-filter`.
  - **Lisibilité** : tailles minimales relevées (petites légendes de l’inspecteur à 12 px), chiffres tabulaires dans les tableaux, cibles tactiles de 44 px pour le lecteur et le sous-menu partenaire, boutons de l’espace utilisateur sur une seule ligne jusqu’à 320 px. L’inspecteur s’aligne sur le cadre de l’écran en grand format et se termine à la même hauteur au repos ; les chiffres de ses quatre compteurs sont sur une même ligne.
- **Changements à l’échelle du site (`styles/site.css`)** : `overflow-x: clip` sur `html` et `body` (au lieu d’un débordement possible), `--muted` foncé de `#6b7c93` à `#627389` (le pied de page tombait à 4,03:1, sous le seuil AA de 4,5:1), mention de bas de pied de page remontée de 10,9 px à la taille du texte courant.
- **Revue à froid** : le quadrillage vertical du hero et le titre en deux tons sont conservés, car ils font partie du système du site (dérogations 47c et 38iii au tampon). L’en-tête partagé est ensuite corrigé à la demande de l’équipe (`SiteHeader.tsx`, `site.css`) : « Voir la démo » porte `aria-current="page"` et un fond violet clair sur la page Démo ; le chevron collé à « Créer un compte » est retiré de l’en-tête (les autres boutons fléchés du site ne changent pas) ; le flou de l’en-tête passe sur un pseudo-élément `::before`, car `backdrop-filter` posé sur l’en-tête en faisait le repère du menu mobile en `position: fixed`, qui était coupé à 48 px de haut et laissait voir la page à travers les liens sur toutes les pages.
- **Conséquences** : le tampon Hallmark en tête de `styles/demo.css` consigne les règles corrigées, les dérogations motivées (cartes de scénario de 112 px, liens du pied de page sur deux lignes à 320 px, quadrillage et titre en deux tons du site) et les libellés reformulés. Le dossier `.hallmark/` (captures avant / après, `compare.html`) est ignoré par Git. Les remarques de structure (hero court, page en deux sections, vide sous le hero) sont seulement signalées : elles relèveraient d’une refonte complète.

## [2026-12-04] Page Démo dédiée : espace utilisateur et espace site partenaire

- **Contexte** : la démo n’était qu’un onglet de `connexion.html#demo` (schéma animé en 6 étapes). L’équipe veut deux espaces distincts : le parcours de l’utilisateur final avec les échanges de données en direct, et les outils proposés aux sites partenaires.
- **Options** : onglet enrichi dans `connexion.html`, deux pages séparées, ou une page `demo.html` à deux espaces.
- **Décision** : nouvelle entrée `demo.html` (`src/pages/DemoPage.tsx`, chargée à la demande avec `React.lazy`), deux onglets ARIA synchronisés avec l’ancre (`#utilisateur`, `#partenaire`). Code dans `src/features/demo/`, styles dans `styles/demo.css` (couche `pages`).
  - **Espace utilisateur** : maquette cliquable (inscription, puis connexion sur le site fictif « Atelier Lune » via une fenêtre FaceIN) et inspecteur des échanges (acteurs, message en transit, journal, contenu JSON, compteurs « image envoyée : 0 o »). Deux scénarios seulement, « Connexion réussie » et « Visage non reconnu », choisis par deux cartes : un clic lance le scénario depuis le début et il se joue tout seul (barre de lecture Pause / Reprendre / Rejouer, voile « Reprendre » sur l’écran en pause, clic dans l’écran pour avancer plus vite).
  - **Espace partenaire** : configurateur du bouton « Se connecter avec FaceIN » (aperçu en direct, code HTML et JS générés) et console de pilotage (vue d’ensemble, journal, clés et adresses de retour, paramètres). Les connexions jouées côté utilisateur arrivent dans le journal (`activity.ts`, mémoire de page uniquement).
- **Simulation d’abord, réel ensuite** : `simulation.ts` émet les mêmes étapes que le moteur réel (`FlowStep` de `lib/facein/flows.ts`) et des messages au format de l’API (`/register`, `/nonce`, `/authenticate`) . Pour brancher le réel, il suffira de faire émettre `onStep` / `onExchange` par `registerFlow` / `authenticateFlow` (et d’instrumenter `api.ts`) : l’interface ne change pas. Les échanges non encore codés (redirection du site partenaire, vérification du jeton par son serveur) sont marqués « prévu ».
- **Révision du même jour (retour de l’équipe)** : l’enchaînement « Recommencer » puis « Lecture automatique » n’était pas naturel, et les cas « vivacité échouée » et « validation par les nœuds » brouillaient le message. Retenu :
  - Choix du scénario = démarrage immédiat en lecture automatique. Chaque attente de la simulation passe par `PlaybackGate`, la pause fige donc réellement le déroulé ; changer d’espace met la lecture en pause. Sur petit écran, le lancement fait défiler jusqu’au lecteur.
  - Plus aucun nœud dans l’espace utilisateur : trois acteurs (site partenaire, appareil, FaceIN) et une seule étape de vérification, « FaceIN vérifie la preuve ». Côté partenaire, l’indicateur « Nœuds disponibles » devient « Données biométriques reçues : 0 o » et la colonne « Votes » du journal disparaît.
  - La durée inscrite au journal est une estimation d’une vraie connexion (2 à 3 s) : la démo est ralentie pour être lisible et peut être mise en pause.
  - Les nœuds restent présentés sur les pages « Fonctionnement » et « Accueil » ; seule la démo les masque, pour rester centrée sur ce que voit l’utilisateur.
  - La simulation n’importe rien depuis `src/lib/` : ce dossier est ignoré par Git (`.gitignore` racine), la démo doit compiler sur un clone frais. Les types utiles (`FlowStep`, `LivenessChallenge`, seuil de distance) y sont recopiés.
- **Conséquences** : l’onglet Démo de `connexion.html` est retiré ; `connexion.html#demo` redirige vers `demo.html#utilisateur`. Les liens « Voir la démo » (en-tête, accueil, bandeau, intégration, offres, pied de page) pointent vers la nouvelle page. `FlowDiagram` / `StepPlayer` restent utilisés par les widgets de l’accueil. Le SDK et la console restent des maquettes clairement étiquetées.

## [2026-11-29] Corrections frontend : ruban, widgets, démo, révocation, offres et espace connexion

- **Code réellement rendu (vérifié avant modification)** : `src/app/routes.ts` importe `src/pages/*.tsx`. Seul fichier actif de l’arbre `src/features/*` : `features/home/components/DemoBanner.tsx` (importé par `pages/HomePage.tsx`). Le reste de `src/features/*` (dont la scène `Identity3DArtwork`, `features/connection/ConnectionPage.tsx`) n’est pas rendu. **Doublons signalés, rien supprimé** : `features/home/HomePage.tsx`, `features/how-it-works`, `features/integration`, `features/pricing`, `components/home/DemoWalkthrough.tsx`, `components/ui/ZoomableWidget.tsx`, `components/visuals/ExperienceWidget*.tsx` (plus importé), `ConnectionUnavailablePage` (plus routée).
- **Ruban du hero** : ancré au bord droit du viewport (`right` négatif, largeur `clamp`) au lieu d’un calcul relatif au conteneur qui le ramenait vers le centre au-delà de ~1600 px ; fondu bas et gauche (masques CSS) sous 1024 px pour laisser la priorité au texte. Animation : entrée « drapé » par bande (translation + `scaleY`), fils blancs dessinés, puis dérive lente décalée en `transform` uniquement, suspendue hors écran ; statique en mouvement réduit.
- **Widgets cliquables** : le dialogue n’agrandit plus la vignette ; il affiche un texte explicatif et un déroulé pas à pas propre à chaque widget (`FlowDiagram` + `StepPlayer`, lecture/pause/précédent/suivant, `aria-live`, pas de lecture auto en mouvement réduit). Dialogue natif conservé ; focus sur « Fermer » à l’ouverture, retour au bouton d’origine, `aria-describedby`, verrou de défilement restauré à sa valeur précédente.
- **Identité liée à un appareil** : l’ancienne carte (aspect carte bancaire) est remplacée par un téléphone (clé locale, données du visage « restent ici ») relié à FaceIN qui ne reçoit qu’un « engagement ». Aucun champ bancaire.
- **Preuve** : pipeline en trois temps lisibles (données locales → preuve → décision), mention « aucune preuve n’est calculée ».
- **Bandeau démo** : grille texte / terminal ; le ruban est décoratif (`aria-hidden`), sous une carte de terminal opaque (z-index) : les quatre lignes restent lisibles à toutes les largeurs. Styles du terminal ajoutés (ils manquaient). Bouton « Explorer l’aperçu interactif » retiré du bandeau : sa modale n’avait aucun style et montrait une interface de paiement sans rapport ; remplacé par un lien vers la démo pas à pas.
- **Révocation** : nouvelle animation `RevocationPropagation` (appareil perdu → demande de révocation → nœuds A, B, C), légende « délai / panne : à définir ». Elle remplace les rayons décoratifs `ProofRays` (composant conservé).
- **Offres** : l’orbite décorative est remplacée par une échelle des niveaux (Standard → Renforcée → Enterprise) ; survol ou focus d’une carte = colonne surlignée dans le comparatif ; avertissements « indicatif / aucun paiement » conservés.
- **Entrées d’en-tête** : « Voir la démo » → `connexion.html#demo` ; « Tester le parcours » devient « Créer un compte » → `connexion.html#register`. Les liens « parcours de démonstration » du site pointent vers `#demo`.
- **Espace connexion** : nouvelle page `pages/ConnectionPage.tsx` (accueil, création de compte, connexion, démo avec reprise de l’étape via `localStorage`, validations accessibles, messages d’indisponibilité). **Aucun appel réseau, aucune caméra, aucune authentification** ; le moteur `src/lib/facein/` n’est pas importé.
- **Dépendances** : aucune nouvelle dépendance, aucun asset distant, lockfile non modifié. Aucun code externe repris ; pas de changement WebGL (budget 3D inchangé).

## [2026-11-25] Fusion du frontend local et cloud

- **Décision** : conserver l’architecture et les pages locales, ajouter les parcours, assets, entrée HTML et route de l’espace client cloud, et garder les textes prudents sur l’état du prototype.
- **État** : les imports `src/lib/facein/` utilisés par le code cloud sont ignorés par Git et absents de l’espace de travail. Le typecheck échoue donc sur ces modules ; aucun push ni suppression de branche ne doit être effectué avant leur récupération et une validation réussie.

## [2026-11-17] Remplacement complet du modèle 3D du hero

- **Contexte** : l’utilisateur a jugé le modèle de rubans 3D initial insuffisant et a demandé son remplacement complet, sans SVG au chargement.
- **Analyse des sources** : [`RaihanAizvan/portfolio`](https://github.com/RaihanAizvan/portfolio) n’a pas de licence déclarée ; ne pas copier son code. [`iammagdy/MagdySaber_Portfolio`](https://github.com/iammagdy/MagdySaber_Portfolio) et [`pmndrs/react-three-examples`](https://github.com/pmndrs/react-three-examples) sont MIT ; les exemples pmndrs consultés sont WebGPU/R3F 10 alpha, donc pas des composants directement compatibles avec le projet. [`react-bits`](https://github.com/DavidHDev/react-bits) utilise MIT + Commons Clause ; son composant [Ribbons](https://reactbits.dev/animations/ribbons) créerait un second canvas et une boucle RAF distincte. [`letshackit/Portfolio`](https://github.com/letshackit/Portfolio) est MIT ; retenir le principe de repli SVG et de chargement différé, sans copier sa scène.
- **Compatibilité** : réutilisation des versions déjà installées (`react@19.3.1`, `motion@14.14.0`, `@react-three/fiber@9.8.2`, `three@0.187.0`) ; aucune dépendance, ressource ou implémentation externe copiée.
- **Décision** : remplacer les rubans par un sceau de vérification procédural (bouclier facetté à surface centrale vide, trois orbites rapprochées et nœuds lumineux instanciés). Le modèle WebGL est la seule illustration du hero au chargement ; aucune image ou SVG de substitution n’est affiché. En mouvement réduit, le même modèle reste en 3D mais figé. WebGL indisponible affiche un message accessible.
- **Raisons** : obtenir une forme-signature lisible sur le thème de la preuve d’identité, distincte du ruban peu abouti, sans simuler un traitement de biométrie réelle, copier d’asset externe ni ajouter de dépendance.
- **Conséquences** : ancien code des rubans supprimé ; budgets et résultats dans `docs/PERF_BUDGET_3D.md` et `docs/QUALITY_REPORT.md`.

## [2026-11-17] Hero d’accueil statique et sans chevauchement

- **Contexte** : le titre et le ruban 3D s’animaient simultanément à l’ouverture ; à certaines largeurs, leur composition se chevauchait. Le style du texte descriptif ciblait aussi la note de bas de page.
- **Décision** : retirer les animations d’entrée et les effets magnétiques/brillants du hero, conserver son illustration sous forme de ruban SVG statique, puis organiser le texte et l’illustration dans une grille qui s’empile sur mobile. Les animations des autres sections restent inchangées.
- **Raisons** : éviter les animations concurrentes et les chargements WebGL inutiles sur le premier écran, tout en gardant son identité visuelle et tous ses contenus.
- **Conséquences** : le hero n’importe plus la scène 3D ; le composant SVG conserve son animation optionnelle pour les autres usages.

## [2026-11-17] Effets premium DOM adaptés de dépôts tiers (analyse des 5 dépôts demandée)

- **Contexte** : l'utilisateur a demandé l'analyse de cinq dépôts GitHub (RaihanAizvan/portfolio, iammagdy/MagdySaber_Portfolio, pmndrs/react-three-examples, DavidHDev/react-bits, letshackit/Portfolio) et l'implémentation des meilleurs éléments, sans remplacer l'architecture.
- **Vérification des licences (mise à jour après vérification des dépôts)** : `react-three-examples` **MIT** ; `react-bits` **MIT + Commons Clause v1.0** (intégration dans ce site autorisée, republication en bibliothèque interdite) ; `letshackit/Portfolio` et `MagdySaber_Portfolio` **MIT** ; `RaihanAizvan/portfolio` **sans licence déclarée** (aucun code ni asset copié).
- **Décision** : cinq effets adaptés, sans aucune nouvelle dépendance :
  - `BlurText` (`components/ui/BlurText.tsx`, d'après react-bits, Motion) — titre du hero, apparition mot par mot flou→net, `aria-label` du texte original, rendu statique sous `prefers-reduced-motion`.
  - `Magnet` (`components/ui/Magnet.tsx`, d'après react-bits, springs Motion) — CTA du hero et « Tester le parcours » du header ; désactivé sans pointeur/reduced-motion.
  - `ShinyText` (`components/ui/ShinyText.tsx` + CSS, d'après react-bits) — reflet CSS pur sur les libellés CTA principaux.
  - Spotlight (`components/ui/useSpotlight.ts` + CSS, d'après SpotlightCard, react-bits) — dégradé radial suivant le curseur sur les trois cartes preuve ; aucune re-render React (variables CSS).
  - `TypedTerminal` (`components/ui/TypedTerminal.tsx`, adapté de `TypedStream`, letshackit/Portfolio, MIT) — terminal à frappe **basée temps** (~34 caractères/s, pauses inter-lignes, pause hors viewport) dans la bannière démo ; rendu instantané sous reduced-motion, résumé sr-only, libellés strictement alignés sur le statut prototype.
- **Côté R3F** (corollaire de l'analyse de react-three-examples, MIT — transcriptions GLSL, pas de TSL/WebGPU, pas de Drei ni GSAP, toujours non justifiés) : apparition « dessinée » des rubans (`uReveal` + attributs `aDelay`, technique `instance-path`), particules en vague + scintillement par graine (technique `tsl-galaxy`), parallaxe curseur amorti (`MathUtils.damp`).
- **Raisons** : effets nuls en poids (main +2,7 kB gzip), compatibles React 19/TS strict, accessibilité et reduced-motion respectés, licences vérifiées et créditées.
- **Conséquences** : budget 3D inchangé (cf. `PERF_BUDGET_3D.md` — chunk 926,71 kB min / 245,82 kB gzip) ; l'ajout d'un nouvel effet doit passer par cette vérification de licence. Mesures runtime 3D restant à refaire avec la fenêtre visible (contrainte environnement, cf. QUALITY_REPORT).

## [2026-11-17] Skill dédié à l'animation 3D lourde

- **Contexte** : une demande portait sur la génération de rendus 3D complexes en React avec optimisation ; les skills existants couvraient l'animation 2D (`advanced-web-animation`) et la 3D légère (`webgl-experience`), sans prendre en charge scènes denses, GPGPU, shaders et profiling GPU.
- **Options** : enrichir `webgl-experience`, créer un skill séparé, ou ne rien ajouter.
- **Décision** : créer `heavy-3d-animation` dans `.opencode/skills/`, cadré sur la génération et l'optimisation de scènes 3D lourdes, avec budget chiffré, mesures, repli et limites explicites vis-à-vis des skills existants.
- **Raisons** : spécialisation claire, chargement à la demande, pas de duplication et continuité avec le workflow en 9 phases.
- **Conséquences** : phase 7 du workflow mise à jour ; ce skill ne remplace pas la décision du 2026-11-16 (« Préférer SVG et Motion à la 3D ») : son activation sur FaceIN nécessite une validation de périmètre et un budget performance dédié.

## [2026-11-17] Ruban 3D WebGL sur le hero de l’accueil — décision historique, modèle ensuite remplacé

- **Contexte** : la décision du 2026-11-16 (« Préférer SVG et Motion à la 3D ») couvre les visuels décoratifs. L’utilisateur a invoqué la commande `heavy-3d-animation` sur le ruban SVG du hero, ce qui vaut validation du changement de périmètre exigé par le skill.
- **Options** : conserver le SVG animé (Motion), ou le remplacer par une scène React Three Fiber à charge différée.
- **Décision initiale** : remplacer uniquement l’usage de `RibbonArtwork` du hero par une scène WebGL2 différée. Cette scène a été remplacée ensuite par le sceau 3D documenté ci-dessus ; `DemoBanner.tsx` et les autres visuels restent en SVG/Motion.
- **Dépendances** : `three@^0.187.0` et `@react-three/fiber@^9.8.2` seulement ; `drei`, `@react-three/postprocessing` et `gsap` vérifiés puis refusés (aucun helper ni effet nécessaire, cf. `docs/PERF_BUDGET_3D.md`).
- **Raisons initiales** : étudier une scène 3D procédurale sur l’illustration d’accueil sans nouvelle dépendance.
- **Conséquences** : budget initial conservé comme historique ; les critères actifs sont dans la décision plus récente et `docs/PERF_BUDGET_3D.md`.

## [2026-11-17] Réécriture éditoriale alignée sur l’état réel du prototype

- **Contexte** : plusieurs pages répétaient des promesses non vérifiées (« 0 image », « 128 valeurs », « 2 sur 3 », « révocation en un clic », tarifs et renouvellement) alors que la vérification biométrique, le vérificateur cryptographique, la base de données et le flux de bout en bout restent à intégrer.
- **Options** : conserver les textes marketing, supprimer les sections concernées, ou réécrire les contenus en distinguant la cible du projet de ce qui est réellement développé.
- **Décision** : centraliser les mentions de statut dans `src/app/content.ts`, remplacer les promesses par le vocabulaire du document de référence, et conserver les structures, classes CSS et interactions existantes.
- **Raisons** : ne pas présenter des fonctions prévues comme opérationnelles, garder une formulation cohérente entre les pages et préserver le design existant.
- **Conséquences** : les sections « architecture », « révocation », « métadonnées » et « offres » ont été reformulées ; les maquettes et tarifs restent explicitement illustratifs ; les titres HTML et `document.title` suivent la nouvelle terminologie.

## [2026-11-17] Restructuration par fonctionnalités et centralisation de la navigation

- **Contexte** : les composants partagés, le layout et les visuels spécifiques étaient mélangés dans `src/components/`; la page d’accueil concentrait 372 lignes et neuf sous-composants locaux; le nom de fichier courant était calculé dans deux modules et les URL `.html` étaient répétées dans tout le code.
- **Options** : conserver la structure plates, adopter un routeur client, ou organiser `src/` en couches (`app/`, `components/`, `features/`) sans changer le modèle multipage.
- **Décision** : garder le build multipage (décision du 2026-11-16), déplacer les composants dans `layout/`, `ui/` et `visuals/`, isoler chaque page dans `features/<nom>/`, extraire les maquettes de l’accueil dans `features/home/components/`, et centraliser URLs (`navigation.ts`) et table des pages (`routes.ts`).
- **Raisons** : séparation claire des responsabilités, imports prévisibles, suppression des valeurs dupliquées, aucune nouvelle dépendance, comportement et design inchangés.
- **Conséquences** : ajout ou renommage d’une page = une seule entrée dans `vite.config.ts`, `navigation.ts` et `routes.ts`; le titre et l’URL d’une page restent aussi déclarés dans son fichier HTML pour le référencement et le rendu sans JavaScript.
## [2026-11-22] Connexion biométrique reprise de `capture_camera_photo`

- **Contexte** : le site devait proposer une vraie connexion, avec le fonctionnement et l’interface de capture de la branche `capture_camera_photo`.
- **Options** : réimplémenter la biométrie, ou porter en TypeScript les modules existants (`fronted_api/js/*`) et l’interface de `partner-demo`.
- **Décision** : portage fidèle dans `src/lib/facein/` (mêmes seuils, mêmes routes `/register`, `/nonce`, `/authenticate`). face-api.js 0.22.2, snarkjs 0.7.4 et circomlibjs 0.1.7 sont chargés à la demande depuis jsDelivr, aux mêmes versions que la branche d’origine ; modèles et circuit copiés dans `public/facein/`. L’interface de capture (couronne, médaillon, maillage, glyphe, pastille) est animée avec Motion au lieu de GSAP.
- **Raisons** : aucun écart de comportement avec le prototype validé, pas de nouvelle dépendance npm lourde, bibliothèques chargées uniquement sur la page de connexion.
- **Conséquences** : l’API Gateway doit tourner (`VITE_FACEIN_API_URL`, par défaut `http://localhost:8000/api`). Le premier chargement télécharge environ 25 Mo (modèles + circuit).

## [2026-11-22] Espace client alimenté par un journal local

- **Contexte** : l’espace client doit lister les connexions en cours et établies avec les sites partenaires, mais l’API n’expose pas cet historique.
- **Décision** : `src/lib/facein/connections.ts` enregistre chaque connexion (réussie ou refusée) sur l’appareil. Tant qu’aucune connexion partenaire n’existe, des lignes « Exemple » sont affichées.
- **Conséquences** : à remplacer par une route API dédiée ; l’interface de l’espace ne changera pas.

## [2026-11-22] Refonte visuelle alignée sur la maquette v3

- **Décision** : police Inter auto-hébergée (`@fontsource-variable/inter`, aucune requête tierce), grille verticale et boutons à flèche animée inspirés de stripe.com, widgets d’accueil interactifs (halo au survol, pression au clic, ouverture agrandie animée depuis la carte).
- **Conséquences** : `ExperienceWidget` (aperçu de paiement sans rapport avec le produit) et `ZoomableWidget` sont remplacés par `DemoWalkthrough` et `WidgetCard`.
## [2026-11-17] Aperçu produit dans un dialogue natif

- **Contexte** : présenter un widget interactif façon produit Stripe sans faire croire à un paiement ou à une authentification opérationnels.
- **Options** : dépendance de modal supplémentaire, couche maison, ou élément natif `<dialog>`.
- **Décision** : utiliser `<dialog>` pour la couche supérieure, le focus et l’inertie de l’arrière-plan; CSS pour les transitions, Motion déjà installé pour respecter la réduction des mouvements.
- **Raisons** : comportement clavier et modal natifs, pas de nouvelle dépendance, animation légère et contrôlable.
- **Conséquences** : la simulation de paiement est clairement étiquetée comme illustrative; les formules ne déclenchent aucune transaction.

## [2026-11-16] Garder cinq entrées HTML statiques

- **Contexte** : les maquettes correspondent à cinq URL et le dépôt ne fournit pas de réécriture SPA côté serveur.
- **Options** : routeur client avec fallback serveur ou build multipage.
- **Décision** : React/TypeScript avec Vite multipage et une entrée HTML par URL.
- **Raisons** : accès direct à chaque page, navigation statique, déploiement sans configuration serveur spécifique.
- **Conséquences** : la sélection de page est déterminée par le nom de fichier; les liens gardent les URL `.html`.

## [2026-11-16] Ne pas simuler de backend FaceIN

- **Contexte** : aucun endpoint HTTP frontend opérationnel n'a été confirmé dans le dépôt.
- **Décision** : les formulaires indiquent explicitement qu'aucun compte ou jeton n'est créé; la caméra n'est qu'un aperçu local et les exemples du guide sont marqués comme illustratifs.
- **Conséquences** : l'intégration réelle requiert un contrat d'API et un SDK validés.

## [2026-11-16] Préférer SVG et Motion à la 3D

- **Contexte** : les formes de ruban et de réseau sont décoratives et ne requièrent pas une scène interactive.
- **Options** : SVG/CSS léger ou WebGL/React Three Fiber.
- **Décision** : SVG/CSS avec Motion, révélations ponctuelles et prise en compte de `prefers-reduced-motion`.
- **Raisons** : cohérence avec les maquettes, poids et complexité moindres, amélioration progressive.

## [2026-11-16] Éviter les polices et assets distants

- **Contexte** : les maquettes reposent sur une typographie sans-serif et des motifs abstraits.
- **Décision** : pile système locale et illustrations SVG/CSS réalisées dans l'application.
- **Raisons** : rendu rapide sans requête tierce par défaut et identité visuelle propre à FaceIN.
