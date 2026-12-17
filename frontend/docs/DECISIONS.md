# Decisions

> Journal des décisions techniques et artistiques (plus récent en haut).

## [2026-12-11] Polish Hallmark sur tout le site

- **Contexte** : audit Hallmark (`/hallmark redesign ./frontend polish`) sur les 13 pages. Le système (palette, Inter, lignes de grille, rubans, visage ASCII) et la mise en page sont conservés ; seuls les points nommés par un gate sont corrigés.
- **Décisions** : plus de sur-titres au-dessus des titres (certains intégrés au titre) ; toutes les couleurs et polices passent par des jetons `:root` (`--font-body`, `--font-mono`, teintes de composants) ; dégradés violet-rose remplacés ; points « fenêtre » retirés des blocs de code, du terminal et de la fenêtre de vérification ; textes fonctionnels à 11 px minimum ; bords de champs à 3:1 ; états désactivés sur trois canaux ; `--spring` passe à une sortie exponentielle sans rebond ; états cachés au repos limités à `html.js`.
- **Dérogations** (tampon en tête de `styles/site.css`) : 38iii, 47c, 39b, 49b, 80 (rubans), 28b (flux caméra).
- **Laissé à un restyle** : chapeaux des héros au format `.note`, pages documentaires (À propos, Confidentialité) en cartes empilées, quatre graisses sur Démonstration et Intégration.
## [2026-12-12] Retouche Hallmark (polish) du site

- Sur-titres retirés : « Fonctionnement » (haut de Fonctionnement), « Offres », « Comparer les offres », « Questions sur les offres » (Offres) ; les titres disent déjà la même chose.
- Couleurs écrites en dur du schéma de Fonctionnement remplacées par les jetons existants (`--paper`, `--green-text`, `--violet-a45`, `--muted` pour la pastille « en attente »).
- Texte des pages légales limité à 62ch (environ 80 caractères par ligne au lieu de 89).
- Onglets inactifs de Connexion en `--color-ink-2` (contraste 4,26:1 auparavant, sous le seuil AA).
- Suite de la revue, validée par l'utilisateur : pages légales et À propos sans cartes (sections séparées par un filet, texte aligné sur le titre du haut) ; phrase sous le grand titre des pages en taille de lecture (1,06rem, `--slate`) au lieu de `.note` ; titre de la bande « Ce qui circule à chaque étape » à la taille des autres titres de section (40 px) ; vide entre l'introduction et le formulaire de Contact réduit.

## [2026-12-12] Erreurs du navigateur traduites, messages simplifiés

- Plus aucun message technique du navigateur à l'écran (par exemple l'erreur WebAuthn en anglais avec un lien w3.org quand on annule le déverrouillage de l'appareil). Client FaceIN : `messageErreur(error, contexte)` dans `facein-core.js` ; site : `friendlyError` (`src/lib/facein/errors.ts`). Les erreurs sont reconnues à leur nom (NotAllowedError, InvalidStateError, NotReadableError…), une coupure réseau est détectée, un texte technique restant est remplacé par un message générique ; un message déjà rédigé en français est gardé. Le détail technique reste dans le journal de débogage.
- Zone de messages sous la caméra : texte simple, sans cadre ni fond (gris, vert en cas de réussite, rouge en cas d'erreur). Consignes de départ raccourcies : « Saisissez votre e-mail pour vous connecter. », « Choisissez un pseudo et saisissez votre e-mail. ».
- Parenthèses « (Windows Hello, Face ID, empreinte…) » retirées des textes visibles (client et site).

## [2026-12-12] Messages de connexion sous la caméra, rubans plus grands

- Client FaceIN (Connexion et Inscription) : la zone de messages (#status-auth, #status-register) est déplacée sous la caméra, dans le scanner, en pleine largeur. Il n'y a plus de zone de messages sous le bouton. La consigne courte du scanner reste masquée (utilisée par le script uniquement) : une seule zone de messages.
- Rubans des pages Intégrer et « Légal » : épaissis de 20 %, et le haut de page fait au moins 420 à 540 px (texte centré verticalement), pour des rubans plus grands et moins de blanc. Sous 860 px : bande de 220 px au-dessus du titre. Bouts mesurés dans le bloc sur les 5 pages, de 375 à 1440 px.

## [2026-12-12] Un seul téléphone sur tout le site, sections en français

- Téléphone commun (`src/components/ui/Phone.tsx`, classes `.device-frame`, `.face-enclave`) : cadre blanc, trait foncé de 2, arrondi de 18 pour 96 de large, barre grise en haut (29 % de la largeur), sans ombre. Visage : le visage FaceIN dans un disque violet clair, avec deux anneaux de halo quand il est actif. Repris par le schéma de Fonctionnement, l'animation « appareil perdu » et le widget « identité » (version HTML aux mêmes mesures).
- Schéma de Fonctionnement : la mention sous le visage reprend celle du widget « identité » (puce verte « Image », pastille verte « reste ici »).
- Sections en français, sur leur libellé : qui-fait-quoi, donnees, appareil-perdu (Fonctionnement) ; prerequis, vue-ensemble, ressources, declarer-le-service, redirection, verifier-le-jeton, contrat-api (Intégrer) ; securite, equipe, developpeurs (Accueil). Les anciens noms anglais, en # ou en chemin, redirigent vers les nouveaux.

## [2026-12-12] Adresses de section en /page/section, titres « FaceIN - Page »

- Sections : /fonctionnement/echanges remplace /fonctionnement#echanges. Un lien vers une section de la page affichée ne recharge pas la page : l'adresse change (pushState) et la page défile ; Retour et Suivant suivent (`src/app/sections.ts`). Les anciens liens en # sont réécrits à l'ouverture. Exceptions gardées : le lien d'évitement clavier #main-content (lien d'accessibilité, pas une adresse) et les anciens #register / #demo de Connexion.
- Démonstration : l'espace choisi est dans l'adresse (/demonstration/utilisateur, /demonstration/partenaire).
- Base de Vite passée de « ./ » à « / », et liens internes absolus (`pageUrl`) : avec deux niveaux d'adresse, les chemins relatifs (./assets, « offres ») pointeraient vers /fonctionnement/assets. Le site reste publiable dans un sous-dossier en changeant la base au build.
- NGINX : /<page>/<section> sert <page>.html (liste fermée des pages). Vite en développement fait de même.
- Titres d'onglets : tous au format « FaceIN - Page » (FaceIN - Offres, FaceIN - Intégrer…).
- Rubans : cadre agrandi (640 × 580) pour que les bouts ne soient jamais coupés, mouvement compris (mesuré sur les 5 pages, de 375 à 1440 px). Mentions légales : trois rubans fins autour du ruban principal.
- Fonctionnement : schéma refait sans légende, sur la moitié de la largeur, avec un dessin identique pour les éléments de même nature (même cadre pour l'appareil et le site, mêmes cercles et pastilles pour les vérificateurs, même pointillé pour les liens).

## [2026-12-12] Rubans par page et nouvelle animation de Fonctionnement

- Rubans en haut de page sur Intégrer, À propos, Confidentialité, Conditions générales et Mentions légales (`PageRibbons`). Mêmes dégradés que le reste du site, mais une forme et un mouvement liés au sujet : rubans qui se tressent (Intégrer), éventail (À propos), ruban enroulé (Confidentialité), bandes parallèles coupées net (CGV), ruban unique (Mentions légales).
- Haut du bloc toujours couvert : chaque ruban part 160 unités au-dessus du bloc et les mouvements restent bien plus petits. Chaque ruban a une vraie fin (bout arrondi ou coupé), sans fondu.
- En dessous de 860 px, les rubans forment une bande au-dessus du titre, pour ne pas passer derrière le texte. En mouvement réduit, ils sont fixes.
- Fonctionnement : l'animation « appareil vers A, B, C » est remplacée par le trajet d'une connexion en cinq temps qui bouclent (scan, image gardée sur l'appareil, preuve envoyée, accord 2 sur 3, site connecté), avec une légende par étape.

## [2026-12-11] Maillage du visage : traits noirs et épais sur /connexion

- Cause : intégrée au site, la feuille du client déclare ses variables (`--mesh-*`) sur le conteneur de la carte (`:root` devient `:scope`). `client_api/js/face-overlay.js` les lisait sur `<html>`, où elles sont vides. Le canvas gardait donc son noir opaque par défaut, et le halo prévu presque transparent (environ 4 à 10 px de large) devenait un trait noir épais. Dans la fenêtre /popup/ seule, le problème n'apparaissait pas.
- Correctif : couleurs lues sur le canvas lui-même, avec une couleur de secours si une variable manque. Traits affinés : épaisseur de base 0,9 au lieu de 1,35, halo ×2,4 au lieu de ×3,2, points de rayon 1,3 au lieu de 1,7. Version du script portée à `v=20261211-1` contre le cache.
- Vérifié sur /connexion : variables trouvées sur le canvas, et aucun pixel noir sur un maillage de test.

## [2026-12-11] Widgets : deux bugs responsive corrigés

- Widget partenaire seul sur sa ligne (621 à 1024 px) : la zone faisait 330 px de haut, trop peu pour le portable agrandi, qui remontait de 34 px sur le titre. Elle fait maintenant 440 px minimum.
- Widgets 3 à 5 : en dessous de 860 px, ils passent sur une colonne. Entre 621 et 690 px, la carte « identité » ne faisait que 280 px de large et la carte FaceIN dépassait de 20 px.
- Contrôle : tous les widgets de l'accueil, tous les 20 px de 300 à 1300 px. Rien ne dépasse de sa carte ni ne monte sur son titre.
- Texte : l'étape « Preuve » du widget partenaire dit « L'appareil fabrique une preuve » (et non plus « Le serveur »), comme le reste du site.

## [2026-12-11] « Vérificateurs » pour le grand public, « nœuds » pour le détail technique

- Les trois serveurs qui contrôlent chaque preuve sont des nœuds. Pour un public non technique, ils s'appellent maintenant « vérificateurs » : « Vérificateur A », « 2 vérificateurs sur 3 ». Cela concerne l'accueil et ses widgets, le schéma « Appareil perdu », le bandeau démo, les offres et la page À propos.
- Le mot « nœud » est expliqué une fois (« des nœuds du réseau FaceIN »). Il est gardé pour les explications plus poussées : page Fonctionnement, terminal du bandeau démo, simulation de la démo, confidentialité. Orthographe « nœud » (au lieu de « noeud »).
- « Serveur » reste là où il s'agit vraiment d'un serveur : celui du site partenaire, l'API FaceIN (« Serveur FaceIN », « Premier serveur FaceIN »), et la comparaison « Que garde le serveur ? ».
- Rubans du bandeau démo remontés de 14 % de leur hauteur (`translate: 0 -14%`) : le départ incurvé du ruban bleu passe au-dessus du bloc, comme sur Connexion où l'en-tête le cache. Il n'y a plus de coin sombre en haut à gauche.

## [2026-12-11] Rubans : haut du bloc toujours couvert, sans marche

- Le prolongement des rubans au-dessus du cadre était un rectangle aux bords verticaux. Dès qu'un ruban dérivait (translation, rotation), le bas de ce rectangle entrait dans le bloc et formait une marche en haut.
- Chaque ruban commence maintenant 120 unités au-dessus du cadre, avec ses côtés prolongés dans leur propre direction : les bords restent d'un seul tenant pendant le mouvement.
- Le ruban rose s'élargit en haut jusqu'au-delà du bord droit (x = 700 pour un viewBox de 680) : le coin sombre en haut à droite du bandeau démo disparaît.
- Ruban bleu : son bord gauche descend presque à la verticale depuis le haut (au lieu d'un biais doux). Le triangle sombre qu'il laissait sous lui, en haut à gauche, ressemblait à un trou entre le bloc et le ruban.
- Page Connexion : variante `length="long"` des rubans (viewBox de 680 × 820). Chaque ruban se termine par une pointe ou un bout effilé, et la fin du bleu ressort sous les deux autres. Le fondu en bas est supprimé.
- Mesure : sur la ligne du haut du bandeau, les pixels non couverts restent les mêmes au repos et aux positions extrêmes (seul l'arrondi du coin), à 1280, 900, 600 et 375 px.

## [2026-12-11] Widgets de l'accueil alignés, menu uniforme, contrôle responsive

- Widget « Que garde le serveur ? » : le dégradé est dessiné autour du graphique (`.chart-card::before`, marge de 22 px partout). Il ne déborde plus et le graphique est centré dedans.
- Widget partenaire : son dégradé commence à la même hauteur que celui du voisin. `useAlignedBand` mesure ce point et le passe en `--band-top` quand les deux cartes sont côte à côte (62 % sinon). Le portable est plus grand et passe sous la fenêtre de vérification, comme dans la vue agrandie. Sous 620 px, la fenêtre se place au-dessus du portable pour ne plus cacher le visage (vignette et vue agrandie).
- Bandeau démo puis « Appareil perdu » : l'écart (≈ 280 px) est ramené à ≈ 100 px.
- Menu : « Démonstration » redevient un onglet comme les autres (plus de pastille ni de couleur) ; la page en cours garde son trait sous l'onglet.
- Titres d'onglet : « Page - FaceIN » avec un tiret simple à la place du tiret long.
- Accueil : le badge « Projet étudiant en développement / Vérification de bout en bout en ligne » est retiré.
- Connexion (client_api) : la phrase d'aide sous l'e-mail est retirée. Sa place reste réservée aux messages d'erreur, pour que le bouton ne bouge pas.
- Offres : les barres du graphique prennent la couleur de leur offre.
- Responsive : pas de débordement horizontal sur les 12 pages à 360, 375, 768 et 1024 px (seul le champ anti-robot du formulaire de contact est hors écran, exprès).

## [2026-12-11] Visage ASCII : vie permanente rétablie, visage en fond sur petit écran

- **Contexte** : la demande « enlever les animations de vie » visait les gestes des défis de connexion (tests de vie), pas les mouvements de base du visage, retirés à tort. Sur petit écran, le visage descendait sous les boutons au lieu de rester en fond.
- **Décisions** :
  - **Vie permanente rétablie** (réglages d'origine) : respiration (5,6 s), micro-mouvements de la tête, saccades du regard toutes les 0,6 à 2 s, clignements toutes les 3 à 6 s (parfois doubles). Désactivée en mouvement réduit (ticker arrêté) et dans les vues de développement figées.
  - **Restent retirés** : les gestes des défis (tourner, lever / baisser la tête, sourire, clignement fort), le scintillement des caractères et les dérives lentes de lumière et de teinte (couleurs stables et vives).
  - **Petit écran (≤ 860 px)** : le visage reste en fond du hero, derrière le texte (`--ascii-face-size` .95, `--ascii-face-y` .44, `--ascii-face-right` .3), au lieu d'une zone réservée sous les boutons. Opacité de 0,42 : sur le cœur d'un glyphe violet, le petit texte ardoise (`#425466`, 12,8 px) garde ≥ 4,8:1 ; le titre ≥ 9,9:1 ; les boutons ont un fond opaque.
- **Conséquences** : remplace « gestes retirés, visage immobile » pour la partie vie permanente. Le hero mobile retrouve sa hauteur naturelle (≈ 700 px au lieu de ≈ 1 030 px à 375 px).

## [2026-12-11] Visage ASCII : caractères plus gros et plus gras, couleurs plus franches

- **Contexte** : demande d'un rendu plus vif, d'une résolution un peu plus basse pour mieux voir l'ASCII, et de caractères encore plus gras.
- **Décisions** :
  - **Résolution** : cellule de 6,5 px CSS (au lieu de 4,5) sur ordinateur et tablette, 6 px (au lieu de 5) sur mobile. À 1440 px, la grille passe de ≈ 230 × 165 à 162 × 114 caractères ; chaque caractère se lit à l'œil nu.
  - **Graisse** : SF Mono s'arrête à 800, donc l'atlas ajoute un contour blanc de 7 % du corps autour de chaque glyphe (≈ 3,5 % de chaque côté des traits). La rampe reste classée à l'exécution sur l'encre réellement mesurée, contour compris.
  - **Couleurs plus franches** (toujours les quatre couleurs strictes) : l'encre de l'atlas est resserrée (`smoothstep(0.08, 0.55)`), le cœur des traits est entièrement opaque, donc de couleur pure ; transitions de palette encore resserrées (`smoothstep(0.35, 0.65)`) ; atténuation des zones éloignées réduite de 30 % à 15 %.
- **Conséquences** : moins de cellules, donc rendu un peu moins coûteux. Portrait de repli réexporté.

## [2026-12-11] Visage ASCII : gestes retirés, visage immobile

- **Contexte** : demande de retirer les animations restantes du visage (tourner la tête, sourire, etc.).
- **Décisions** : planificateur de gestes (`gestures.ts`) supprimé avec tout ce qui en dépendait : rotations et inclinaisons automatiques, sourire, clignement fort, sourcils, outils de développement `gesture()` / `gestures`. Les yeux restent ouverts une fois la tête levée (plus aucun clignement). Restent seulement l'ouverture (particules → visage) et le suivi du pointeur (tête jusqu'à ≈ 45°, regard), qui ne s'active qu'au mouvement de la souris.
- **Conséquences** : remplace l'entrée « gestes des défis de connexion » ci-dessous. Sans pointeur, aucune image n'est redessinée après l'ouverture. Chunk `engine-*.js` ramené à 197,9 kB gzip.

## [2026-12-11] Visage ASCII : couleurs plus vives, caractères gras, tête plus grande, plus d'animations de vie

- **Contexte** : demande de couleurs plus vives, de caractères en gras, d'une tête plus grande et de la suppression de toutes les animations de vie.
- **Décisions** :
  - **Animations de vie supprimées** : respiration, micro-mouvements de la tête, saccades des yeux, clignements spontanés, balayage lent de la lumière, dérive de la teinte et scintillement des caractères. Restent l'ouverture (particules → visage), le suivi du pointeur et les gestes des défis de connexion (dont le clignement fort). Le rendu à la demande ne redessine plus rien entre deux gestes (les passes « cellules » à 12 Hz, qui ne servaient qu'au scintillement, sont retirées).
  - **Caractères gras** : atlas en graisse 800 (au lieu de 600), repli `<pre>` aussi en 800 ; la rampe reste classée à l'exécution selon l'encre mesurée (` .:;!+rc*ixoea8`).
  - **Couleurs plus vives** (toujours les quatre couleurs strictes) : plancher d'encre relevé (les zones éclairées gardent des glyphes moyens), opacité pleine quelle que soit la densité, transitions de palette resserrées (chaque couleur reste pure plus longtemps) et demi-teintes poussées vers le corail et l'orange, le lilas `#c0a7f7` ne servant plus que de transition.
  - **Tête plus grande** : `--ascii-face-size` 1.45 (au lieu de 1.26), `--ascii-face-y` .43, `--ascii-face-right` .245 ; tablette 1.3 / .44 / .25 ; mobile 1.25 / .45 / .29. La tête occupe toute la hauteur du hero, le haut du crâne passe dans le fondu haut.
- **Conséquences** : la consigne initiale de « vie permanente subtile » est abandonnée à la demande de l'utilisateur. Portrait de repli réexporté.

## [2026-12-11] Visage ASCII : gestes des défis de connexion

- **Contexte** : faire jouer au visage les mêmes mouvements que ceux demandés à l'utilisateur à la connexion (`LivenessChallenge` : `turn_left`, `turn_right`, `look_up`, `look_down`, `smile`, `blink`), sans les enchaîner.
- **Décisions** :
  - Module `gestures.ts` (planificateur sans dépendance) : un seul geste à la fois, suivi d'une pause neutre de 4,5 à 7,5 s ; premier geste ≥ 2,5 s après la fin de l'ouverture ; ordre tiré d'un sac mélangé (les six passent avant qu'un geste revienne, jamais deux fois le même de suite).
  - Mouvements de tête vers des cibles absolues, atteints et quittés en douceur (montée 0,8–0,9 s, maintien 0,7–0,8 s, retour 0,9–1 s) : gauche −47° (trois-quarts vers le texte), droite +3° (de face), haut −17°, bas +16°. Les yeux devancent la tête de 180 ms et vont un peu plus loin, léger roulis pendant les rotations, sourcils levés quand la tête monte.
  - Sourire exagéré pour l'ASCII (`mouthSmile` 1, `cheekSquint` 0,6, `mouthDimple` 0,35, `mouthUpperUp` 0,2, `eyeSquint` 0,25) tenu 1,3 s ; clignement fort (`eyeBlink` 1, `eyeSquint` 0,75, `browDown` 0,6, `cheekSquint` 0,45, `noseSneer` 0,3) tenu 0,42 s. Blendshapes absents ignorés comme les autres.
  - Pas de clignement spontané pendant un geste ni dans la seconde qui suit ; aucun geste ne démarre pendant l'ouverture, en mouvement réduit, en mode développement figé, ni tant que le pointeur pilote la tête (reprise 1,5 s après son dernier mouvement ; un geste commencé va au bout).
- **Conséquences** : pose de rendu à la demande étendue à 19 valeurs (sourire, serrage, sourcils). Outil de développement `__asciiFace.gesture(nom)` et historique `__asciiFace.gestures`.

## [2026-12-11] Visage ASCII : plus grand, collé au bord droit, sans trait de grille

- **Contexte** : la ligne verticale droite de la grille (bord de `.grid-lines::before`) traversait le visage ; demande d'un visage plus grand, collé à droite, légèrement coupé par l'écran.
- **Décisions** :
  - Bord droit de la grille masqué dans le hero seulement (`border-right-color: transparent`, en plus du séparateur central déjà retiré) ; la ligne gauche et les lignes des autres sections restent.
  - Canevas collé au bord du viewport (`right: 0` au lieu de 24 px) ; tête agrandie de 29 % (`--ascii-face-size` 1.26, `--ascii-face-y` .445, `--ascii-face-right` .24). L'écran coupe ≈ 12–15 % de la largeur de la tête au repos, ≈ 16–19 % tournée au maximum (−46°), ≈ 4–10 % presque de face, selon la largeur.
  - Tablette (≤ 1024 px) : 1.12 / .45 / .24 (≈ 15 % coupés) ; mobile (≤ 860 px) : 1.1 / .46 / .28.
- **Conséquences** : cela annule le choix « tête entière avec 24 px de marge » de la passe précédente. Le sommet du crâne et le bas du visage touchent les fondus haut et bas.

## [2026-12-11] Visage ASCII : modèle `facecap.glb` à la place de la surface SDF

- **Contexte** : remplacer le visage sculpté en GLSL (SDF) par `public/models/facecap.glb` (exemple officiel de three.js, `examples/models/gltf/facecap.glb`, 325 kB) et l'animer uniquement avec ses blendshapes, sans jamais modifier sa géométrie.
- **Modèle** : 4 maillages (tête 2 694 sommets / 5 032 triangles avec 52 blendshapes ARKit, deux yeux de 960 triangles, dents), compressés `EXT_meshopt_compression` + `KHR_mesh_quantization`, texture KTX2 (`KHR_texture_basisu`). Liste lue à l'exécution et journalisée en console (`[AsciiFace] facecap.glb - 52 blendshapes : …`).
- **Décisions** :
  - **Chargement** : `GLTFLoader` + `MeshoptDecoder` (WASM, livré avec three, aucun nouveau paquet). La texture KTX2 est ignorée par un greffon qui remplace `KHR_texture_basisu` (pas de transcodeur Basis à embarquer ; le rendu ASCII n'utilise pas d'albédo). Poids de capture enregistrés dans le fichier remis à zéro (ils fermaient à moitié les yeux : `eyeLookDown` 0,32, `mouthRollLower` 0,35…).
  - **Normalisation** : seul un groupe parent est mis à l'échelle (hauteur de tête = 2,3 unités) et recentré (milieu des yeux à l'origine) ; sommets, normales et blendshapes intacts.
  - **Rendu** : la passe « scène » rastérise le maillage (avec morphing) au lieu de lancer des rayons. Même cible RGBA (lumière, teinte, présence, classe) : passes cellules et glyphes, rampe, palette et ouverture (poussière → visage) inchangées. Occlusion approchée par un terme radial (pas de champ de distance), iris et pupille procéduraux sur les globes oculaires.
  - **Animation (blendshapes présents uniquement, absence ignorée sans erreur)** : clignement toutes les 3 à 6 s (15 % de doubles) par `eyeBlink_L/R` à 1, avec `eyeSquint` à 30 % pour l'exagérer en ASCII ; paupières fermées pendant la montée puis ouverture ; regard vers le pointeur par rotation des nœuds `eyeLeft`/`eyeRight` accompagnée des blendshapes `eyeLookIn/Out/Up/Down` (paupières qui suivent) ; saccades toutes les 0,6 à 2 s ; micro-mouvements de tête et rotation au survol conservés (jusqu'à −45°).
  - **Cadrage** : tête un peu plus grande pour compenser l'absence de cou (`--ascii-face-size` .98 / .92 / .96, `--ascii-face-y` .46 / .46 / .47). Portrait de repli réexporté depuis facecap.
- **Limites du modèle (non corrigées, géométrie intouchée)** : pas de cou (maillage ouvert sous la mâchoire, masqué par le fondu bas) ; pas de cheveux ni de sourcils en relief (ils n'existent que dans la texture ignorée) ; visage lisse et juvénile. Sources possibles si l'on veut un cou et un modelé plus adulte : ICT-FaceKit (USC ICT, expressions de type ARKit, licence à vérifier) ou un avatar exporté avec les 52 blendshapes ARKit (conditions d'usage à vérifier). La tête Lee Perry-Smith des exemples three.js a un cou mais aucun blendshape (plus de clignement possible).
- **Licence** : le fichier vient du dépôt three.js (MIT pour le code) mais crédite l'application Face Cap (Bannaflak) ; sa licence propre n'est pas confirmée. **À vérifier avant toute mise en ligne publique.**
- **Conséquences** : chunk `engine-*.js` 198 kB gzip (+27 kB : chargeur glTF et décodeur meshopt) plus 325 kB de modèle ; 60 i/s au repos à 1822 px.

## [2026-12-11] Visage ASCII : grille plus fine, tête entière, modèle corrigé

- **Diagnostic (avant modification)** : rendu WebGL2 sur canevas (Three.js, trois passes plein écran), aucun DOM par caractère ; modèle = surface implicite (SDF) générée en GLSL, ni maillage ni carte de profondeur. Grille à 1822 px : 190 × 83 cellules de 5,5 × 9 px CSS, corps 7 px, interligne 1,29, rampe ` .:;+c*is%ea8` (sans `B @ #` depuis la passe précédente). **Joues creusées : cause géométrique** - la pommette dépassait de ≈ 1,7 cm la surface de la joue juste en dessous et le contour de face rentrait sous la pommette (visible sur la silhouette, indépendante de l'éclairage) ; l'occlusion ambiante ne faisait qu'accentuer ce creux, la table luminance → caractère est monotone. Seule la géométrie est corrigée.
- **Décisions** :
  - **Grille** : cellules de 3,5 × 4,5 px CSS (7 × 9 px physiques, rapport 0,78), corps 0,95 × cellule (interligne ≈ 1,05) avec étirement ×1,15 ; à 1822 px, 286 × 165 cellules (×1,5 colonnes, ×2 lignes, ×3 caractères). Un ×1,6 en colonnes imposait des cellules de 6 px de large (rapport 0,67) : la quasi-carrure, qui supprime les stries, a été privilégiée. Rampe de 15 niveaux ` .:!;+rc*ix%ae8`.
  - **Coût** : un rayon par caractère au-delà de 24 000 cellules (47 000 rayons au lieu de 63 000) ; rendu à la demande - le raymarching ne repart que si la pose, la lumière ou l'ouverture bougent de plus de 0,0015 (en dessous d'un caractère), le scintillement relance seulement les passes légères 12 fois par seconde, sinon l'image reste affichée.
  - **Cadrage** : canevas à 24 px du bord droit, tête entière (`--ascii-face-size: .88`, `--ascii-face-y: .44`, `--ascii-face-right: .4`), fondus haut (7 %) et bas (13 %) au lieu des coupes nettes. Ce choix remplace la tête coupée à droite demandée au départ.
  - **Séparateur** : ligne centrale en pointillés retirée du hero (`.home-hero.grid-lines::before { background: none }`), lignes pleines conservées.
  - **Modèle** : pommettes reculées (ellipsoïde rentré de 4 mm, union lissée k = 0,2) puis masque gaussien qui repousse la saillie de 2 mm sans marche ; joue comblée par un volume adipeux et un gonflement local gaussien (équivalent SDF d'un lissage laplacien) ; oreille reconstruite (corps en lentille, hélix qui s'amincit jusqu'au lobe, anthélix, conque creusée, tragus, antitragus, lobe) ; départ de l'ombre douce décalé par pixel (plus de bandes en escalier sur les zones ombrées).
- **Conséquences** : à 1822 px, 60 i/s avant comme après, mais pire image 17,8 ms au lieu de 34,3 ms et raymarching ramené de 60 à ≈ 11,5 fois par seconde au repos. Captures avant / après dans `.hallmark/shots/ascii-face/` (ignoré par Git).

## [2026-12-11] Visage ASCII : corrections après revue (délai, rendu, rythme, mise en page)

- **Contexte** : revue d'un enregistrement de l'accueil (rechargement) : visage complet seulement vers 7 s, ligne de grille seule pendant l'attente, stries horizontales, dégradé vertical sans lien avec le volume, poussière illisible, taches sombres (`B @ #`), contour dentelé (`| \`), texte du hero qui clignote, images dupliquées, bandeau saccadé, vide entre la grille et le visage, note d'état au-dessus du titre.
- **Décisions** :
  - **Délai** : moteur demandé dès le premier rendu ; boucles des shaders non déroulées (zéro inconnu à la compilation) et `compileAsync` (compilation ≈ 40–60 ms au lieu d'un blocage) ; ouverture resserrée à ≈ 3,8 s, sans délai initial : poussière violette immédiate, visage lisible vers 1,8 s, complet vers 2,7 s. Rien n'est dessiné avant l'ouverture et le canevas n'est redimensionné que si sa taille change (plus d'image parasite au démarrage).
  - **Rendu** : glyphes étirés verticalement (×1,45) et cellules un peu moins hautes (rapport 0,62) contre les stries ; rampe limitée à 13 caractères légers à moyens (` .:;+*icoxaes%8`) ; plus de glyphes de contour (silhouette adoucie sur une cellule) ; couleur pilotée par le modelé (lumière chaude → orange/corail, ombre → violet, contre-jour lilas) au lieu de la hauteur ; accents sombres adoucis (pupilles, sourcils, cils, creux) ; grain fixe sur les grands plans ; poussière et premiers caractères en violet `#9173f8`.
  - **Fluidité** : ombre douce en 16 pas, occlusion en 4, raymarching en 100 pas ; mode économie fondé sur la médiane de 120 images après 60 images de chauffe. Bandeau : piste sur son propre calque (`translate3d`, `will-change`).
  - **Mise en page** : tête plus grande (`--ascii-face-size: 1.3`), commençant contre la ligne centrale de la grille, toujours coupée en haut et à droite ; texte du hero affiché sans fondu (plus de décalage avec la navigation) ; note d'état placée après les boutons, notes limitées à 34 rem et passées en `--slate` ; bandeau limité à la largeur du contenu, texte à 1 rem.
- **Conséquences** : la composition passe d'environ 75 % à environ 65–70 % de tête visible (rognage du crâne plus fort) pour coller à la grille. Portrait de repli réexporté avec la nouvelle rampe.

## [2026-12-11] Visage ASCII 3D à la place des rubans du hero

- **Contexte** : remplacer les rubans de l'accueil par une tête humaine réaliste, entièrement faite de caractères ASCII, qui « se lève » à l'ouverture, reste vivante, se tourne vers le pointeur (jusqu'à ≈ 45°) et reste coupée par les bords de l'écran (≈ 75 % visible). Palette imposée : `#c0a7f7`, `#9173f8`, `#ef807b`, `#f4ba6f`. Références demandées : [JDhruv14/ascii-diorama](https://github.com/JDhruv14/ascii-diorama) et [artemnovitckii/claude-animation-skills](https://github.com/artemnovitckii/claude-animation-skills) (MIT tous les deux).
- **Analyse des références** :
  - *ascii-diorama* : scène Three.js rendue dans une cible, puis shader plein écran qui découpe l'image en cellules, échantillonne chaque cellule, choisit un glyphe par luminance et par direction de gradient (`| / - \`) dans un atlas généré sur canevas. **Repris (réécrit)** : chaîne cible → cellules → atlas, glyphes de contour orientés selon le gradient, bruit lent pour éviter le scintillement. **Écarté** : textures téléchargées, flou tilt-shift, caméra plongeante.
  - *claude-animation-skills* : moteurs Three.js/GSAP pour vidéos ; têtes procédurales de type dessin animé (sphères). **Repris** : timeline GSAP qui pilote des paramètres, courbes d'accélération (power/sine), micro-mouvements par somme de sinus. **Écarté** : rendu vidéo, personnages cartoon.
- **Options pour la tête** : scan 3D téléchargé (licence CC BY à créditer, visage d'une personne réelle - malvenu pour un site qui protège la biométrie), maillage procédural, ou **surface implicite (SDF) sculptée en GLSL** (retenu).
- **Décision** : composant `src/components/visuals/ascii-face/` (React + TypeScript), moteur Three.js chargé à la demande.
  - **Sculpture** : tête synthétique anonyme en SDF (crâne, massif facial, pommettes, mâchoire en U, nez, lèvres avec arc de Cupidon, paupières épaisses et fente en amande, globes oculaires avec iris/pupille, oreilles avec hélix/anthélix/conque, cou et sterno-cléido-mastoïdiens). Proportions corrigées sur les canons (tiers du visage, yeux à mi-hauteur, largeur bizygomatique ≈ 0,9 × crâne). La tête pivote sur le cou (rotation de la tête, cou fixe).
  - **Rendu en trois passes** : (1) raymarching sur une grille sur-échantillonnée 2 × 2 par caractère (éclairage « dessin » : demi-Lambert, ombre douce, occlusion au carré) ; (2) une passe par caractère : couverture, densité d'encre, contours orientés, tramage Bayer 4 × 4, scintillement lent ; (3) dessin des glyphes depuis un atlas canevas, rampe de 15 caractères ASCII classés à l'exécution selon leur encre réelle (caractères horizontaux exclus pour éviter les bandes).
  - **Couleurs** : dégradé strict des quatre couleurs, réparti par zones (lumière chaude × hauteur dans le visage) : front orangé, regard corail, joues lilas, ombres et cou violets.
  - **Ouverture (GSAP, ≈ 5,6 s)** : poussière de caractères autour d'une tête inclinée en bas à droite → la tête monte et se redresse en se tournant vers le texte, passe d'une silhouette brute aux traits sculptés (morphing SDF), les caractères se condensent puis se stabilisent, la lumière balaie le visage, les couleurs arrivent en dernier. **Vie permanente** : respiration, micro-rotations, clignements, regard qui précède la tête, lumière qui ondule, scintillement des glyphes.
  - **Cadrage réglable en CSS** (`--ascii-face-size`, `--ascii-face-y`, `--ascii-face-right`, `--ascii-face-cell`) : tête ancrée au bord droit, coupée en haut et à droite, cou coupé net en bas (pas de fondu). Sous 860 px, le visage prend sa propre place sous les boutons : aucun texte n'est recouvert.
  - **Repli** : sans WebGL2 ou en cas de perte de contexte, portrait ASCII figé (exporté du moteur) en `<pre>` coloré par `background-clip: text`, chargé à la demande. Mouvement réduit : image finale fixe, sans ouverture, vie ni suivi du pointeur.
- **Dépendances** : `three@^0.187.0` (déjà présent dans `node_modules`, remis dans `package.json`) et `gsap@^3.15.1` (licence GSAP « no charge », usage gratuit) ; `@types/three` en développement. Pas de React Three Fiber : un seul canevas impératif suffit.
- **Conséquences** : `RibbonArtwork` reste utilisé par la bannière démo et la page Connexion ; seules ses règles `.home-hero__ribbons` sont retirées. Le chunk `engine-*.js` (Three.js + GSAP + shaders) pèse ≈ 170 kB gzip, hors chemin critique. Outils de développement (`?face=sculpt|static`, `window.__asciiFace`) éliminés du build de production.
## [2026-12-11] Widgets, appareil perdu, offres : clarifications

- « Délai dépassé » (serveur C) était voulu : il devient « Trop lent », et la ligne d'accord dit « 2 sur 3, ça suffit ».
- Graphique des données : titre « Quantité de données envoyées sur Internet à chaque connexion », tailles en octets (≈ 20 octets, ≈ 50 ko soit 50 000 octets, ≈ 1 ko soit 1 000 octets) et une note « 1 ko = 1 000 octets ».
- Un seul visage sur tout le site, celui du client FaceIN : `src/components/ui/FaceGlyph.tsx` (tracés partagés, aussi en 24 × 24 pour les icônes de schéma). Téléphone du widget « identité » réaligné (« Verrou », « Visage » en bloc, « restent ici » en pastille).
- Fenêtres des widgets : 6 s par étape (au lieu de 3,4 s) ; tous les textes d'étape sont empilés dans la même case, la hauteur ne varie plus et les boutons ne bougent plus.
- Appareil perdu : FaceIN ne détecte pas une perte, la personne la signale (suppression du compte depuis Mon espace, ou demande à l'équipe via Contact, qui révoque depuis l'administration, comme le permet l'API). Légende réécrite, la règle « 2 serveurs sur 3 » devient une phrase.
- Espacement : règle générale (couche `layout`) de 24 px entre un texte et le bouton qui le suit, 16 px pour un lien ; les marges déjà fixées par un composant restent prioritaires.
- Offres : couleur fixe par offre (Standard vert, Renforcée violet, Enterprise bleu) sur la carte et la colonne du comparatif ; bouton de surlignage et consigne supprimés.
- Menu : l'onglet « Démonstration » n'a plus de fond (il ressemblait à la page en cours) ; la page en cours est marquée par un trait sous l'onglet.

## [2026-12-11] Morceaux communs (src/inc), menu, favicon, retours des camarades

- Widget « atelier lune » : sur les boutons colorés (violet, vert), le logo passe en version entièrement blanche (`BrandMark inverted`), le bleu du logo se perdait sur le violet. L'hexagone en pointillés est remplacé par un cadre de visée façon reconnaissance faciale (quatre coins arrondis, visage stylisé ; les coins pulsent pendant la capture, deviennent violets pendant la preuve, puis verts avec une coche).

- `src/inc/` regroupe ce que toutes les pages partagent : `head.html` (encodage, viewport, couleur, favicons), `Header.tsx`, `Footer.tsx`, `Layout.tsx`. Le `<head>` est inséré par un petit plugin Vite (`htmlIncludes`) plutôt que par une dépendance ; une entrée HTML sans le marqueur fait échouer le build.
- Un seul pied de page, le complet, sur toutes les pages : la page Connexion avait un pied de page réduit (retour des camarades).
- Menu : « Démonstration » rejoint les onglets de gauche, mis en avant (violet, pastille animée, coupée si mouvement réduit) ; à droite ne reste que « Se connecter » / « Mon espace ».
- Favicon : logo FaceIN en SVG (partie sombre en blanc sur onglet sombre), plus `favicon.ico` 16/32/48 et `apple-touch-icon.png` 180 px, tracés depuis les chemins du logo.
- Rubans ASCII retirés (moteur WebGL supprimé) : les rubans dégradés en SVG restent dans le bandeau démo et sur Connexion. Le haut de l'accueil n'a plus aucun ruban, sur demande (composant et règles CSS `.home-hero__ribbons` supprimés).
- Retours du document SAE-5 : la plupart visaient une ancienne version (conditionnels, « à définir », SDK « à venir », pseudo « facultatif », Contact vers l'accueil, routes) et sont déjà corrigés. Corrigés ici : comparatif mot de passe / biométrie qui laissait croire que FaceIN gardait ces données (« Ce n'est pas FaceIN », « Le serveur du site garde »), lien « Fonctionnement » du sommaire d'intégration qui quittait la page, description des CGV, première colonne figée du tableau des offres sur mobile.

## [2026-12-11] Adresses standardisées, page Contact, sélecteur de scénarios

- Adresses : un nom français par page, sans extension, cohérent avec le menu (`/fonctionnement`, `/integration`, `/offres`, `/contact`, `/connexion`, `/inscription`, `/espace`, `/demonstration`, pages légales). Fichiers HTML renommés en conséquence ; `pageFiles` (`src/app/navigation.ts`) reste la seule source des URL internes, en liens relatifs.
- `/demonstration` et non `/demo` : NGINX réserve déjà `/demo` à la redirection vers la démo partenaire (8443).
- `/inscription` remplace `/connexion#register` : même page, onglet Inscription ; l'adresse suit l'onglet choisi (history.replaceState), paramètres partenaire conservés.
- Anciennes adresses : 301 dans `nginx/nginx.conf` (le fragment est conservé par le navigateur), `/page/` → `/page` car les ressources sont en chemins relatifs. En développement, un petit plugin Vite (`cleanUrls`) sert les mêmes adresses, sans dépendance.
- Contact : page à part (`ContactPage.tsx`), seul endroit du formulaire ; la section de l'accueil est supprimée, les liens « Contact » y mènent.
- Démo, choix du scénario : titre et consigne au-dessus, cartes lues de haut en bas (pastille et type de cas, titre, histoire, bouton en bas), de même hauteur, au lieu d'une seule ligne où tout était aligné.

## [2026-12-11] Textes du site réécrits pour le grand public

- Contexte : le site s'adresse surtout à des non-spécialistes ; le vocabulaire technique (nœuds, engagement, nonce, Groth16, Merkle, passkey, vecteur, jeton, preuve cryptographique…) les perdait.
- Correspondances retenues : nœuds → serveurs (indépendants) ; engagement → code de contrôle, impossible à retransformer en visage ; preuve cryptographique / ZKP → preuve que c'est bien vous ; nonce → défi à usage unique ; passkey → déverrouillage de l'appareil (Windows Hello, Face ID…) ; révocation → désactivation ; jeton signé → confirmation signée ; défis de vie → petits gestes (cligner des yeux, tourner la tête).
- Pages reprises : accueil (hero, bandeau défilant, widgets et leurs étapes, schéma « appareil perdu », bandeau démo), Fonctionnement (étapes, schéma, « Qui fait quoi », FAQ), Offres, À propos, Confidentialité (reste précise sur les données et les durées), Mon espace, Démo (titres et constats ; les messages JSON de l'API restent tels quels, c'est l'objet de l'inspecteur), titres et descriptions des pages.
- Restent techniques, car destinés aux développeurs : le guide d'intégration, la section « Pour les développeurs » de l'accueil et l'espace site partenaire de la démo.

## [2026-12-11] Connexion pensée pour le grand public

- Suppression du compte : uniquement dans Mon espace. Le bouton et sa méthode sont retirés du client FaceIN (client_api) ; Mon espace efface aussi le marqueur local de passkey.
- Après une connexion sur le site, le visiteur arrive directement sur Mon espace (`window.FACEIN_INTEGRE`, posé par `embed.ts`, évite aussi la proposition de passkey qui ne serait pas vue). Après une inscription, le client bascule sur l'onglet Connexion.
- Vocabulaire : plus de « vecteur », « nonce », « engagement cryptographique », « preuve ZKP » ni « passkey » dans les messages visibles ; on parle de pseudo, de vérification du visage et de déverrouillage de l'appareil (Windows Hello, Face ID, empreinte).
- Journal technique masqué, affiché seulement avec `?debug=1` (les traces restent dans la console).
- Le bloc de consigne sous la caméra répétait la zone de statut : il est masqué (gardé dans le DOM pour le script), le bouton « Réessayer la caméra » passe sous le statut.

## [2026-12-11] Connexion : le client FaceIN dans la page du site, partenaires par redirection

- Contexte : la connexion doit se faire sur le site, sans pop-up, avec le style du client FaceIN (client_api) ; demande explicite de ne pas modifier le back (API, nœuds).
- Page Connexion (`src/features/connection/ConnectionPage.tsx`) : remplace le parcours React en trois étapes. `src/lib/facein/embed.ts` lit /popup/ sur la même origine, insère sa carte, limite sa feuille de style au conteneur (@scope) et charge ses scripts. La feuille est adoptée (`adoptedStyleSheets`) : la CSP du site (`style-src 'self'`) refuserait une balise <style>.
- Session du site : le client émet `facein:authentifie` après une connexion FaceIN et `facein:compte-supprime` après une suppression ; l'en-tête affiche « Se connecter » ou « Mon espace ».
- Partenaires, sans pop-up : le site partenaire envoie vers `connexion.html?service=…&retour=…&etat=…`. Après la connexion, FaceIN revient sur `retour` seulement si son origine est déclarée pour le service, avec le jeton dans le fragment (`#facein_token=…&user_id=…&service=…&etat=…`), ni envoyé aux serveurs ni recopié dans le Referer. Le partenaire contrôle `etat` et `service`, efface le fragment, puis fait vérifier le jeton. La transmission par `postMessage` reste en place pour une ancienne intégration en pop-up.
- Démo NovaPay (`partner-demo/js/facein-connect.js`) et guide d'intégration passés à la redirection. En dev, Vite relaie /api et /popup vers https://localhost (`FACEIN_API_PROXY`).

## [2026-12-11] Rubans en ASCII art : fond fixe interactif de l'accueil, version légère ailleurs

- Contexte : la demande porte sur les rubans du hero, à refaire en ASCII interactif avec le même dégradé, qui accompagnent tout le défilement, avec un impact minimal sur les performances. Remplace la scène three.js du hero et l'animation ASCII « preuve ZKP » (retirée à la demande).
- Décision : shader ASCII WebGL2 en deux passes (`src/components/visuals/ascii/ribbonEngine.ts`) : une image d'un pixel par case de caractère où le GPU calcule les trois rubans (ondulation, torsion, plis, reflet, fils blancs, bords en / | \), puis le dessin des glyphes depuis un atlas. Le processeur ne met à jour que quelques uniformes par image.
- Accueil : fond `position: fixed` sous l'en-tête (`AsciiRibbonBackdrop`), visible derrière les sections transparentes et masqué par les blocs opaques. Au défilement (lissé), les vagues et la torsion avancent ; après le hero, les rubans se resserrent à droite et s'atténuent. Le curseur écarte la soie et change les caractères proches en hexadécimal. `body` passe en fond transparent sur l'accueil (sinon il recouvre le fond fixe ; `html` reste blanc).
- Autres pages (bandeau démo, Connexion) : `AsciiRibbonArt`, mêmes rubans sans curseur ni défilement, mouvement plus lent, 30 images/s, arrêt hors écran.
- Performances : ~1,6 ms par image (GPU compris) à 1009×699 px, dpr plafonné à 1,5 ; écouteurs passifs sans lecture de mise en page ; pause quand l'onglet est masqué. `three`, `@react-three/fiber` et `@types/three` désinstallés (chunk de 932 Ko supprimé).
- Repli : sans WebGL2, ancien ruban SVG ; `prefers-reduced-motion` : une image ASCII fixe.

## [2026-12-11] Animation ASCII « preuve à divulgation nulle de connaissance » sur l'accueil

- Contexte : raconter visuellement VISAGE → EXTRACTION → ENGAGEMENT → PREUVE ZKP → VÉRIFICATION, sans modifier textes, navigation ni sections existantes.
- Emplacement : nouvelle carte sombre (`zk-section`) insérée juste après les trois briques (dont « Preuve cryptographique ») et avant le bandeau démo ; aucune autre section touchée.
- Technique : chaque caractère est une particule (`src/components/home/zk/engine.ts`) avec cible, délai et trajectoire bruitée ; visage calculé (champ de densité, aucune image), dispersion, vecteur, engagement Poseidon, prouveur et 3 nœuds (quorum 2/3), hexagone FaceIN validé. Glyphes pré-dessinés dans un atlas puis dessinés en WebGL2 instancié (`glyphgl.ts`, une commande par image) ; textes et tracés sur un calque Canvas 2D ; repli `drawImage` sans WebGL2.
- Pourquoi pas Canvas 2D seul : mesuré à ~110 ms par image pour 5 000 caractères sur la machine de test (Intel UHD 620) ; en WebGL2, ~6 ms de calcul par image.
- Pas de nouvelle dépendance (ni GSAP ni three.js) : chronologie maison, synchronisée avec les chapitres cliquables.
- Interactions : le curseur repousse et éclaire les caractères (appui = attraction), chapitres cliquables, bouton « Rejouer ». `prefers-reduced-motion` : une image fixe par chapitre. Rendu suspendu hors écran et onglet masqué ; ressources WebGL libérées au démontage (sans perdre le contexte, réutilisé au remontage).
- Textes de l'animation en anglais, comme demandé (esthétique terminal) ; une légende française est fournie aux lecteurs d'écran.

## [2026-12-10] Hero d'accueil en 3D interactive (Three.js / React Three Fiber)

- Contexte : demande d'une animation 3D immersive (profondeur, shaders, curseur, défilement, parallaxe), sans toucher aux textes, à la navigation ni à la charte, en gardant le dégradé.
- Décision : scène WebGL (`src/components/visuals/hero3d/`) : trois rubans de soie aux dégradés de la charte, déformés en GLSL (torsion, plis en bruit simplex, éclairage spéculaire et Fresnel irisé), un nuage de particules sur trois plans de profondeur qui forme l'hexagone FaceIN au défilement. Le curseur soulève la matière et incline la caméra (parallaxe) ; l'apparition fait couler la soie depuis le haut.
- Dépendances : `three`, `@react-three/fiber` (+ `@types/three` en dev). Justification : rendu GPU indispensable à cet effet ; pas de GSAP (lissage maison). La scène est un chunk séparé (≈ 248 Ko gzip) chargé à la demande sur l'accueil seulement.
- Garde-fous : haut des rubans au-dessus du cadre (jamais de fond visible), scène = tout le bloc hero jusqu'au bandeau défilant, rendu suspendu hors écran, densité réduite sur mobile / écran tactile, repli sur le ruban SVG si WebGL indisponible ou `prefers-reduced-motion`.
- Couleurs passées telles quelles (sRGB) aux shaders pour ne pas assombrir le dégradé.

## [2026-12-10] Site au ton « service en ligne », illustrations corrigées

- **Contexte** : à la demande de l’équipe, le site doit se lire comme un service professionnel déployé, sans mention interne (« prototype », « à venir », « à définir », « illustration · aucune donnée réelle », chemins du dépôt, URL locales).
- **Décision** : les textes décrivent ce que fait réellement le back de `develop` : traitement local, défis de vie, preuve Groth16, 3 nœuds avec une majorité de 2, passkey, modèle chiffré sur l’appareil, révocation confirmée par la majorité puis synchronisation Merkle, jeton signé vérifié par `/api/verify-token` ou `facein_verify`. Aucun chiffre n’est inventé. Le bloc « Contrôle, révocation et limites » (4 indicateurs) est supprimé. Le guide d’intégration utilise `facein.example` et `votre-service` à la place des URL locales, et renvoie vers l’équipe pour déclarer un service. L’exemple de code de l’accueil utilise la vraie fenêtre FaceIN (`window.open` vers `/popup/`).
- **Illustrations** : le ruban du hero commence sous la barre de navigation (essai « derrière l’en-tête » abandonné à la demande de l’équipe) et remplit toute la hauteur du hero jusqu’au bandeau défilant (`fit="cover"` : `preserveAspectRatio="xMaxYMin slice"`, fondu à gauche et en bas), de 320 à 2560 px. Chaque bande est prolongée de 120 unités au-dessus du cadre (`overflow: visible`, rognée par le bloc) : pendant la dérive et l’entrée, son bord haut reste au-dessus du bloc, le fond n’apparaît jamais (mesuré : au moins 99 px de marge). Même correction pour le bandeau démo et la page Connexion (`top: 0`). Le terminal du bandeau démo est opaque.
- **Conservé volontairement** : les mentions légales et le responsable de traitement (page Confidentialité) gardent « projet étudiant » ; les CGV indiquent qu’aucun paiement n’est demandé en ligne (offres payantes sur contact). La page Démo garde son libellé « Démonstration interactive ».
- **Points à valider par l’équipe** : contenu des offres Renforcée et Enterprise (« niveau de vérification renforcé », « accompagnement ») ; le configurateur de la page Démo montre encore un script `facein-sdk.js` à attributs `data-*` qui n’existe pas. `ExperienceWidget*` (non affiché) n’a pas été modifié.

## [2026-12-01] Restauration des modules FaceIN du parcours cloud

- **Contexte** : les imports `src/lib/facein/` ne pouvaient pas être récupérés depuis le worktree ni l’historique Git ; la pop-up `client_api/js/` et les schémas de l’API fournissaient les contrats.
- **Décision** : reconstruire les neuf modules TypeScript en gardant la route publique de démonstration inerte. Utiliser `/api` par défaut (reverse proxy HTTPS), les quatre signaux publics du circuit actuel, le rapport de vie lié au nonce et l’assertion WebAuthn lorsqu’une passkey est connue sur l’appareil. Synchroniser ensemble le WASM et la zkey avec `client_api/circuit/`.
- **Limites** : `service_cible` et `/api/jetons/verifier` ne sont pas disponibles et restent hors périmètre. La configuration partenaire est limitée aux origines explicitement autorisées. Le rapport anti-falsification calculé côté navigateur reste un signal de défense en profondeur, pas une preuve d’exécution.

## Format
`## [AAAA-MM-JJ] Titre` - Contexte - Options considérées - Décision - Raisons - Conséquences.

## [2026-12-04] Introduction de l’accueil : « fuite de données », puis bouclier

- **Contexte** : l’équipe veut une courte introduction après le hero, dans l’esprit de l’éventail radial de stripe.com.
  - Premier temps : des vecteurs jaillissent, et le texte parle des fuites de données compromettantes.
  - Second temps : FaceIN reprend le contrôle de ces vecteurs, et le texte explique que l’approche limite les fuites et les rend bien moins graves.
  - Choix de l’équipe : placement après le hero (et le ruban), vecteurs qui rentrent dans un bouclier.
- **Première version, remplacée le même jour** : déroulé au défilement (section collante de 250 vh, progression `useScroll`).
  - Retour de l’équipe : devoir défiler pour « activer » l’animation n’est pas pratique, saccadé, et on ne comprend pas comment ça marche.
  - Le mot « preuve » est trop technique pour un visiteur ; le texte doit rester le plus simple possible.
  - L’équipe veut que les vecteurs suivent la souris et fassent apparaître des exemples de données qui peuvent fuir, avec une consigne claire.
- **Options considérées** :
  - reprendre le code ou l’image de Stripe (écarté : ce n’est pas notre création) ;
  - une vidéo ou un GIF (écarté : lourd, non interactif, flou sur écran dense) ;
  - du SVG avec 260 tracés animés (écarté : coûteux à chaque image) ;
  - pour passer d’un temps à l’autre : boucle automatique, lecture unique puis « Rejouer », ou interrupteur (retenu par l’équipe) ;
  - pour la souris : tout l’éventail qui tourne, des traits qui s’écartent, ou des traits qui se penchent vers le pointeur (retenu par l’équipe).
- **Décision** : composant original `src/components/home/LeakIntro.tsx`, un canevas 2D aux couleurs de FaceIN.
  - **Déroulé** :
    - l’éventail jaillit tout seul la première fois que la scène devient visible (`IntersectionObserver`, 1,7 s) ;
    - un interrupteur « Sans FaceIN / Avec FaceIN » (même style que celui de la page Connexion, boutons `aria-pressed`) fait rentrer les vecteurs dans le bouclier, puis ressortir ;
    - la section a une hauteur normale : plus de section collante ni de lien avec le défilement.
  - **Souris et doigt** :
    - les traits proches du pointeur se penchent vers lui ; le trait pointé tourne vers le pointeur, s’allonge jusqu’à lui et s’allume ;
    - une bulle affiche alors un exemple : nature de la donnée, valeur fictive, gravité (« exposée », « irréparable », « protégée », « sans danger »…) et une phrase simple ;
    - sans FaceIN, l’éventail compte huit secteurs, un par donnée : adresse IP, date de naissance, e-mail, photo du visage, empreinte du visage, mot de passe, téléphone, historique de connexion ;
    - avec FaceIN, le bouclier porte deux exemples (photo et empreinte du visage, « restent sur votre téléphone »), et trois traits en pointillés sortent encore : e-mail (« moins grave »), code de vérification (« sans danger »), mot de passe (« aucun », point vide). L’animation montre ainsi des fuites limitées et moins graves, pas une absence totale de fuite ;
    - les valeurs sont fictives et prises dans des plages réservées : `exemple.fr`, adresse IP de documentation `203.0.113.x`, numéro en `06 39 98` réservé à la fiction ;
    - une consigne sous la scène (« Passez la souris sur les traits pour voir ce qui fuit », « Touchez… » sur écran tactile) et un halo sur le premier exemple invitent à interagir. Le halo disparaît à la première interaction.
  - **Vocabulaire** : plus de « preuve », « engagement » ni « gabarit ». Le texte parle de visage, de téléphone, de code et de mot de passe. Le second texte garde l’étiquette « objectif du projet ».
  - **Rendu** :
    - un seul dégradé radial (orange au centre, puis corail, violet, bleu) sert à tous les traits ;
    - le tirage des vecteurs est déterministe (générateur à graine fixe) ;
    - 260 vecteurs (140 sous 600 px), densité de pixels plafonnée à 2 ;
    - une seule boucle `requestAnimationFrame`, qui s’arrête dès que tout est immobile ;
    - les couleurs viennent des variables CSS `--leak-*` posées sur `.leak-intro`.
  - **Accessibilité** :
    - la scène est focalisable ; les flèches parcourent les exemples, et un texte masqué (`aria-live`) annonce l’exemple courant ;
    - le texte inactif est masqué aux lecteurs d’écran (`aria-hidden` et `inert`) ;
    - en mouvement réduit : pas de jaillissement, de bascule animée ni d’inclinaison, le halo est fixe ; la bulle reste disponible.
  - **Mobile** : la scène passe au-dessus du texte, en format plus haut (1,2 : 1), pour laisser la place à la bulle au-dessus de l’éventail. L’interrupteur se place juste sous la scène. `touch-action: pan-y` laisse défiler la page verticalement.
- **Conséquences** :
  - `main-*.js` gagne environ 13 kB minifiés (4,7 kB gzip) par rapport à la version sans introduction ;
  - toute nouvelle couleur de l’introduction passe par les variables `--leak-*` ;
  - tout nouvel exemple doit rester fictif et compréhensible sans connaissance technique.

## [2026-12-04] Ordre des couches CSS, rendu en dégradé du widget « Que garde le serveur ? », fenêtres centrées sur le texte

- **Contexte** : retours de l’équipe après la passe précédente.
  - Le nouveau widget avait perdu le rendu du petit widget d’origine (jauge et barres en dégradé).
  - Dans les fenêtres agrandies, le schéma prenait toute la place et le texte passait au second plan.
  - Des soucis d’affichage apparaissaient : double « + » dans la FAQ, texte lisible en transparence sous le sommaire collant.
- **Cause racine d’une partie des soucis** :
  - `src/main.tsx` importait `App` avant `site.css`, si bien que `styles/how.css` (importée par la page Fonctionnement, elle-même importée par `App`) était injectée en premier.
  - Son bloc `@layer pages` déclarait alors la couche `pages` avant l’instruction d’ordre de `site.css`, et en faisait la couche la plus faible, sur toutes les pages.
  - Résultat : les styles de page perdaient face aux composants et à la remise à zéro, par exemple des étiquettes `.tag--ok` grises et des boutons en 16 px.
- **Décision** :
  - **Cascade** :
    - `site.css` est importée avant `App` ;
    - `how.css` et `demo.css` répètent `@layer reset, base, layout, components, pages, responsive;` en tête. Une instruction identique est sans effet si l’ordre est déjà fixé, et protège contre un autre ordre d’injection.
    - Le build de production a été vérifié : couches dans l’ordre attendu.
  - **Widget « Que garde le serveur ? »** : on garde le contenu, on reprend le rendu d’origine.
    - Une jauge en dégradé violet→rose, « Protection en cas de fuite », donne une appréciation qualitative écrite en clair : moyenne, faible, forte (visée).
    - L’histogramme est plein, en dégradé violet.
    - L’histogramme passe en échelle logarithmique, indiquée dans le libellé : 20 o, 1 ko et 50 ko restent tous lisibles.
  - **Fenêtres agrandies** :
    - Le lecteur d’étapes (`StepPlayer`) place, à partir de 1 000 px, la scène à gauche (3/5) et l’explication à droite (2/5) : « Étape n sur N », titre de l’étape en grand, texte en 1,04 rem, puis pastilles numérotées et commandes.
    - Le titre des pastilles reste lisible par les lecteurs d’écran (`sr-only`), mais n’est plus affiché en double.
    - Sous 1 000 px, tout s’empile, et le schéma du parcours est réduit sur mobile.
    - Les textes d’étape sont un peu étoffés, sans changer le fond.
    - Le widget « Que garde le serveur ? » a aussi sa fenêtre en trois étapes (mot de passe, biométrie classique, FaceIN) ; son sélecteur y devient un simple repère (`inert`).
  - **FAQ** : le caractère « + » en trop dans `.accordion-plus` est retiré (page Fonctionnement et `SecuritySection`). L’icône est dessinée en CSS.
  - **Sommaire collant** : il a le même verre dépoli que l’en-tête (fond blanc à 90 % et flou).
- **Revue d’affichage de tout le site** (11 pages, 1440 et 390 px), corrections :
  - **Menu mobile** : ouvert après un défilement, il perdait l’en-tête et la page défilait derrière. Comme `html` a `overflow-x: clip`, un `overflow: hidden` posé sur `body` ne remonte pas à la fenêtre : `body` devient un conteneur de défilement et l’en-tête collant s’y accroche. Le blocage se fait donc sur la racine : `html:has(body.menu-open)` côté CSS, et `document.documentElement` pour les fenêtres agrandies.
  - **Sommaire de la page Fonctionnement** :
    - la section active est recalculée à partir des positions à chaque défilement, et non plus d’après l’ordre des évènements de l’`IntersectionObserver` (un saut Questions → Étapes laissait « Échanges » actif) ;
    - sur mobile, le lien actif reste visible dans la bande défilante ;
    - les ancres tombent sous le sommaire et non 88 px plus bas : `scroll-margin-top` ne compte plus l’en-tête, que `scroll-padding-top` couvre déjà.
  - **Récit des étapes sur mobile** : la ligne d’activation descend à 75 % de l’écran et les étapes passent à 30 vh, si bien que le texte de l’étape lue reste visible sous le schéma collant. La note du nœud initiateur est remontée pour ne plus toucher l’étiquette « engagement ».
  - **Tarifs** : `.pricing-card > p` ne ciblait plus rien depuis l’ajout de `.pricing-card__inner`, et les lignes de la grille s’étiraient. La règle vise maintenant les paragraphes de `__inner` (`align-content: start`) : prix et boutons sont alignés d’une carte à l’autre.
  - **Connexion (mobile)** : le badge passe au-dessus du texte des cartes de choix, et les onglets tiennent sur une ligne.
  - **En-têtes de page** (Fonctionnement, Intégrer, Offres, pages indisponibles) et **accueil** : espacement vertical entre paragraphes, encadrés et boutons.
  - **Accueil** :
    - un espace est ajouté dans « (cible). Preuve » ;
    - la pastille d’état s’affiche sur deux lignes en mobile ;
    - la note du formulaire de contact est replacée dans le conteneur ;
    - l’aperçu « Résultat » prend de l’air ;
    - l’espace sous la paire de widgets est augmenté.
  - **Détails** :
    - la mention de langue du pied de page est stylée ;
    - les liens texte (`.text-link`) gardent leur flèche après le dernier mot ;
    - une espace insécable précède « ? » et « ! » en fin de texte ;
    - les encadrés de révocation passent en pleine largeur sur mobile.
- **Conséquences** : les pages retrouvent leurs styles de couche `pages` (correctif de cascade valable pour tout le site). Toute nouvelle feuille de page doit commencer par l’instruction d’ordre des couches. Reste hors périmètre : aucune page ne déclare de favicon (404 sur `/favicon.ico`).

## [2026-12-04] Widgets d’accueil recentrés et récit au défilement sur la page Fonctionnement

- **Contexte** : retours de l’équipe. Le grand widget « Tableau de bord illustratif » répétait le premier widget sans rien apprendre au visiteur, et le petit widget voisin manquait de pertinence. Les fenêtres agrandies des widgets montraient une autre illustration que la vignette. Les animations de la page Fonctionnement manquaient de fluidité. La connexion réelle est reportée à plus tard.
- **Options** : pour les widgets, retoucher les deux, en remplacer un, ou retirer le grand. Pour les fenêtres, une illustration dédiée ou la vignette en grand. Pour Fonctionnement, des animations plus vives sur la mise en page existante, ou un récit qui suit le défilement.
- **Décision** :
  - **Widget « Que garde le serveur ? »** (`StorageVisual`, `Widgets.tsx`) : il remplace le petit widget. Un sélecteur à trois positions (mot de passe, biométrie classique, FaceIN) indique ce que le serveur conserve, ce qui part à chaque connexion et ce qu’une fuite exposerait. Un histogramme compare la taille envoyée à chaque connexion. Les tailles sont des **ordres de grandeur** et le texte le dit (« ≈ 20 o », « ≈ 50 ko », « ≈ 1 ko ») ; aucune mesure n’est inventée. Une phrase masquée reprend la comparaison pour les lecteurs d’écran.
  - **Le grand widget « Tableau de bord » est retiré**, ainsi que son code (`DashboardVisual`) et ses styles.
  - **Fenêtres agrandies = la vignette en grand** : les visuels acceptent une étape imposée (`useLoopStep(..., controlled)`). `WidgetStory` pilote ce même visuel avec le lecteur d’étapes ; chaque étape couvre une plage d’états du visuel, parcourue toutes les 750 ms (la fin est affichée directement en mouvement réduit). Le fond de la fenêtre reprend celui de la carte. Le visuel du réseau montre, étape par étape, la preuve reçue, les votes, le nœud en retard et le seuil à définir.
  - **Page Fonctionnement** :
    - un **récit au défilement** (`HowStory.tsx`) : les cinq étapes défilent à gauche et une scène SVG collante montre à droite qui échange quoi. L’étape lue est repérée par un `IntersectionObserver` et un rail de progression suit le défilement. La scène est décorative (`aria-hidden`) : le texte des étapes porte tout le contenu. Sous 900 px, la scène passe au-dessus du texte, toujours collante, et ses textes sont agrandis ;
    - un **sommaire collant** (`SectionNav.tsx`) : il suit la section lue et sa pastille glisse d’un lien à l’autre (`aria-current="location"`) ;
    - une **illustration animée dans le hero** (`HowHeroArt.tsx`), en CSS (`transform` et `opacity`). Au repos, l’image est complète.
    - Les styles de la page sont dans `styles/how.css`. Les sélecteurs sont préfixés par `.page-how`, car ce fichier est chargé avant `site.css` dans la même couche.
  - **Nettoyage** : le composant `FlowDiagram` et ses règles `.flow-diagram`, `.flow-node` et `.flow-edge` n’étaient plus utilisés ; ils sont retirés. `FlowDiagram.tsx` garde `FlowIcon`, `flowIconPath` et `StepPlayer`.
- **Raisons** : un widget qui compare ce qui est conservé et envoyé montre ce qui distingue FaceIN, et un tableau de bord fictif ne le montrait pas. Garder le même visuel dans la vignette et dans la fenêtre évite d’avoir deux illustrations à maintenir. Le récit au défilement lie chaque texte à son schéma, sans lecture automatique.
- **Conséquences** :
  - Toutes les animations ont un repli en mouvement réduit.
  - Les statuts encore ouverts restent affichés sur chaque étape : faisabilité, format de preuve, seuil, jeton.
  - **La connexion réelle n’est pas branchée** (décision de l’équipe, à reprendre plus tard). L’API se trouve sur la branche `api_clien_FACEIN`, qui n’est pas fusionnée ici.

## [2026-12-04] Finition Hallmark de la page Démo (profondeur « polish »)

- **Contexte** : passe `/hallmark redesign ./demo.html polish` après le commit `c4df538`. Une finition garde le système (violet `#533afd`, Inter, espacements) et la mise en page ; elle ne corrige que ce que les règles Hallmark relèvent (tics de génération, contraste, états, mouvement, jetons).
- **Options** : refonte complète (nouvelle composition), restylage (nouveau thème), ou finition sur place.
- **Décision** : finition sur place, sans restructuration.
  - **Jetons** : toutes les couleurs de `styles/demo.css` passent par des variables `--demo-*` déclarées en tête de la couche `pages` (surfaces claires, site fictif « Atelier Lune », inspecteur et caméra en mode nuit). Plus aucune couleur littérale après ce bloc.
  - **Cadres dessinés retirés** : plus de fausse barre de navigateur (trois points et URL) autour de l’écran simulé, de la fenêtre FaceIN ni de la console partenaire. L’adresse affichée devient une légende « Page affichée atelier-lune.fr/… » au-dessus de l’écran (`<figure>` / `<figcaption>`), et la fenêtre FaceIN commence par sa ligne d’origine `verify.facein.fr`.
  - **Icônes** : les caractères ▶ ❚❚ ↻ ✓ ✕ ! des cartes de scénario, du lecteur et de l’écran d’échec sont remplacés par un petit jeu d’icônes SVG (`DemoIcon`, dans `ui.tsx`, `aria-hidden`).
  - **Textes** : plus de surtitres ni de pastilles numérotées ; les métadonnées ne sont plus jointes par « · » mais séparées par un filet (`.meta-row`). Libellés reformulés : titre d’onglet « Démonstration de FaceIN », intertitres « Configurateur de bouton » et « Tableau de bord » (l’ancienne accroche ouvre le paragraphe), boutons « Me connecter sur Atelier Lune » et « Voir un visage non reconnu », valeurs « - » remplacées par « aucun », étiquettes du journal « acceptée » / « refusée » sans symbole. La consigne « choisissez un scénario » n’apparaît plus qu’une fois sous les cartes et une fois dans l’écran d’accueil (intertitre « Aucun scénario en cours », ligne d’indication supprimée, inspecteur vide sans consigne).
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
- **État au moment de la fusion** : les imports `src/lib/facein/` utilisés par le code cloud étaient absents du workspace ; le parcours est depuis reconstruit et reste à valider bout en bout.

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
  - `BlurText` (`components/ui/BlurText.tsx`, d'après react-bits, Motion) - titre du hero, apparition mot par mot flou→net, `aria-label` du texte original, rendu statique sous `prefers-reduced-motion`.
  - `Magnet` (`components/ui/Magnet.tsx`, d'après react-bits, springs Motion) - CTA du hero et « Tester le parcours » du header ; désactivé sans pointeur/reduced-motion.
  - `ShinyText` (`components/ui/ShinyText.tsx` + CSS, d'après react-bits) - reflet CSS pur sur les libellés CTA principaux.
  - Spotlight (`components/ui/useSpotlight.ts` + CSS, d'après SpotlightCard, react-bits) - dégradé radial suivant le curseur sur les trois cartes preuve ; aucune re-render React (variables CSS).
  - `TypedTerminal` (`components/ui/TypedTerminal.tsx`, adapté de `TypedStream`, letshackit/Portfolio, MIT) - terminal à frappe **basée temps** (~34 caractères/s, pauses inter-lignes, pause hors viewport) dans la bannière démo ; rendu instantané sous reduced-motion, résumé sr-only, libellés strictement alignés sur le statut prototype.
- **Côté R3F** (corollaire de l'analyse de react-three-examples, MIT - transcriptions GLSL, pas de TSL/WebGPU, pas de Drei ni GSAP, toujours non justifiés) : apparition « dessinée » des rubans (`uReveal` + attributs `aDelay`, technique `instance-path`), particules en vague + scintillement par graine (technique `tsl-galaxy`), parallaxe curseur amorti (`MathUtils.damp`).
- **Raisons** : effets nuls en poids (main +2,7 kB gzip), compatibles React 19/TS strict, accessibilité et reduced-motion respectés, licences vérifiées et créditées.
- **Conséquences** : budget 3D inchangé (cf. `PERF_BUDGET_3D.md` - chunk 926,71 kB min / 245,82 kB gzip) ; l'ajout d'un nouvel effet doit passer par cette vérification de licence. Mesures runtime 3D restant à refaire avec la fenêtre visible (contrainte environnement, cf. QUALITY_REPORT).

## [2026-11-17] Skill dédié à l'animation 3D lourde

- **Contexte** : une demande portait sur la génération de rendus 3D complexes en React avec optimisation ; les skills existants couvraient l'animation 2D (`advanced-web-animation`) et la 3D légère (`webgl-experience`), sans prendre en charge scènes denses, GPGPU, shaders et profiling GPU.
- **Options** : enrichir `webgl-experience`, créer un skill séparé, ou ne rien ajouter.
- **Décision** : créer `heavy-3d-animation` dans `.opencode/skills/`, cadré sur la génération et l'optimisation de scènes 3D lourdes, avec budget chiffré, mesures, repli et limites explicites vis-à-vis des skills existants.
- **Raisons** : spécialisation claire, chargement à la demande, pas de duplication et continuité avec le workflow en 9 phases.
- **Conséquences** : phase 7 du workflow mise à jour ; ce skill ne remplace pas la décision du 2026-11-16 (« Préférer SVG et Motion à la 3D ») : son activation sur FaceIN nécessite une validation de périmètre et un budget performance dédié.

## [2026-11-17] Ruban 3D WebGL sur le hero de l’accueil - décision historique, modèle ensuite remplacé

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

## [2026-12-12] Connexions de l'espace client lues depuis l'API

- **Contexte** : l'historique « Connexions en cours / Historique » était gardé dans le `localStorage` et rempli seulement par la page Connexion du site ; les connexions faites depuis la pop-up d'un site partenaire n'y apparaissaient jamais.
- **Options** : faire écrire la pop-up dans le même `localStorage`, ou enregistrer les connexions côté serveur.
- **Décision** : l'API enregistre chaque tentative avec son site et son jeton (`evenements_authentification`, migration 013) ; l'espace lit `GET /api/compte/connexions` et met fin à une connexion par `POST /api/compte/connexions/{id}/fin`.
- **Raisons** : mêmes données sur tous les appareils, connexions refusées visibles, même source que le journal du backoffice.
- **Conséquences** : l'ancien historique local (`facein.connections`) est effacé à l'ouverture de l'espace. Révoquer le jeton d'un site partenaire ne ferme pas la session que ce site a ouverte de son côté : l'interface le précise.

## [2026-12-12] Lien utilisateur / site partenaire et suppression d'un compte par l'administrateur

- **Contexte** : la table `autorisations_service` existait mais n'était jamais remplie : FaceIN ne savait pas à quels sites partenaires un compte était lié. Un compte révoqué depuis le backoffice gardait son pseudo et son adresse e-mail, ce qui empêchait la personne de se réinscrire.
- **Décision** :
  - la première connexion réussie à un site partenaire crée le lien (statut `actif`, date de première autorisation). Un lien existant n'est jamais modifié, un accès retiré n'est donc pas rétabli ;
  - l'espace client affiche ces liens dans « Sites autorisés » (`GET /api/compte/sites`). Retirer l'accès à un site n'est pas encore proposé ;
  - le backoffice peut supprimer un compte (`DELETE /api/admin/users/{user_id}`, bouton « Supprimer » avec confirmation). Un engagement encore actif est d'abord révoqué sur les nœuds, avec quorum obligatoire.
- **Raisons** : même suppression que « Supprimer mon compte » ; le journal garde la trace, anonymisée.
- **Conséquences** : un compte supprimé libère son pseudo et son adresse e-mail. Les sites partenaires gardent leurs propres comptes clients : un nouveau titulaire du même pseudo pourrait y être reconnu.

## [2026-12-17] Offres réservées aux entreprises partenaires

- **Contexte** : la page Offres proposait des formules aux particuliers (Standard gratuite, Renforcée à 2,99 € par mois, Enterprise). FaceIN ne fait pas payer les utilisateurs finaux.
- **Décision** : quatre offres pour les entreprises qui intègrent FaceIN, facturées au nombre d'utilisateurs actifs dans le mois : Découverte (gratuite, 500), Essentiel (19 €, 5 000), Pro (49 €, 25 000, recommandée) et Entreprise (sur devis). La section « Les fonctionnalités incluses » devient « Comparer les offres ».
- **Raisons** : un même compte FaceIN sert sur tous les sites partenaires ; compter les utilisateurs actifs plutôt que les inscrits suit le trafic réel du partenaire.
- **Conséquences** : une quatrième couleur d'offre (`tone-4`) ; prix et quotas indicatifs, à confirmer. Le visuel `ExperienceWidgetVisual` et les conditions générales mentionnent encore les anciennes offres Renforcée et Enterprise.
