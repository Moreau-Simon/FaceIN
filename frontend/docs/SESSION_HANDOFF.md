# Compte rendu de session : frontend FaceIN (jusqu’au 4 décembre 2026)

Ce document résume le travail fait sur le frontend pendant la session, pour pouvoir la reprendre dans une nouvelle session sans perdre le contexte. Le détail de chaque choix est dans `docs/DECISIONS.md`, les vérifications dans `docs/QUALITY_REPORT.md`.

## 1. Pour reprendre en deux minutes

- **Dépôt** : `C:\Users\manon\Desktop\BUT3\FaceIn`, frontend dans `frontend/`.
- **Branche** : `frontend_FACEIN_client` (branche principale : `main`).
- **État** : tout est commité. Dernier commit : `98386ff feat(widget): ameliorations plus new animation for introduction`. L’arbre de travail est propre.
- **Commits de la session** :
  - `c4df538` : page Démo dédiée (espace utilisateur et espace partenaire) ;
  - `28d668e` : finition Hallmark de la page Démo ;
  - `98386ff` : widgets de l’accueil, page Fonctionnement, revue d’affichage de tout le site, introduction « fuite de données / bouclier ».
- **Lancer** (depuis `frontend/`) :
  - `npm run dev` : serveur de développement Vite ;
  - `npm run typecheck` : TypeScript, sans émission ;
  - `npm run build` : typecheck puis build Vite.
- **Ports** : l’équipe garde son propre serveur sur 5173. L’aperçu de Claude utilise la configuration `frontend` de `.claude/launch.json` (à la racine du dépôt) ; comme 5173 est pris, il bascule sur 5174. Arrêter l’aperçu en fin de tâche.
- **Pile** : Vite en multipage, React 19, TypeScript, `motion` (motion/react), `three` et `@react-three/fiber` pour le hero, police Inter auto-hébergée (`@fontsource-variable/inter`).

## 2. Règles à respecter (`frontend/AGENTS.md` et demandes de l’équipe)

- Réponses et documentation **en français** ; code, identifiants et messages de commit **en anglais** (`feat(...)`, `fix(...)`).
- **Ne commiter que si l’équipe le demande.**
- Consigner chaque choix technique dans `docs/DECISIONS.md` (le plus récent en haut) et tenir `docs/QUALITY_REPORT.md` à jour.
- Demander l’accord **avant** : une suppression irréversible importante, une dépense, une publication ou un déploiement public, un changement majeur de périmètre.
- Aucun secret dans le code ni dans la documentation.
- Exigences par défaut : WCAG AA, responsive, `prefers-reduced-motion`.
- Une tâche n’est finie qu’avec : build OK, QA, documentation à jour et rapport final.
- **Ne rien importer depuis `src/lib/`** dans le nouveau code. Ce dossier (moteur `src/lib/facein/`) existe en local mais il est ignoré par Git (`lib/` dans le `.gitignore` racine) : un clone frais ne l’a pas.
- **La connexion réelle n’est pas branchée, par décision de l’équipe** (« pour l’instant on ne branche pas la connexion »). L’API est sur la branche `api_clien_FACEIN`, non fusionnée. Ne pas s’y lancer sans demande explicite.
- Garder un ton honnête sur l’état du projet : ce qui n’existe pas encore porte l’étiquette « objectif du projet » ou « prévu », et aucun chiffre n’est inventé.

## 3. Ce qui a été fait

### 3.1 Page Démo (`demo.html`) : commits `c4df538` et `28d668e`

- La nouvelle page `src/pages/DemoPage.tsx` est chargée à la demande. Son code est dans `src/features/demo/` et ses styles dans `styles/demo.css`.
- Deux onglets, liés à l’ancre de l’URL :
  - **`#utilisateur`** : maquette cliquable (inscription, puis connexion au site fictif « Atelier Lune ») et inspecteur des échanges. Deux scénarios en lecture automatique, « Connexion réussie » et « Visage non reconnu », avec Pause, Reprendre et Rejouer.
  - **`#partenaire`** : configurateur du bouton « Se connecter avec FaceIN » et console de pilotage. Le journal reçoit les connexions jouées dans l’autre onglet.
- `simulation.ts` émet les mêmes étapes et les mêmes formats de message que l’API réelle (`/register`, `/nonce`, `/authenticate`). Brancher le réel ne changera pas l’interface.
- `connexion.html#demo` redirige vers `demo.html#utilisateur`.
- **Finition Hallmark** (`/hallmark redesign ./demo.html polish`) :
  - couleurs passées en variables `--demo-*` ;
  - fausses barres de navigateur retirées, icônes SVG à la place des caractères spéciaux ;
  - libellés reformulés, mouvement et états des contrôles revus ;
  - `--muted` foncé à `#627389` pour atteindre le contraste AA ;
  - en-tête corrigé : le flou passe sur `::before`, ce qui répare le menu mobile qui était coupé.

### 3.2 Accueil : widgets et fenêtres agrandies (commit `98386ff`)

- **Widget « Que garde le serveur ? »** (`StorageVisual`, `src/components/home/Widgets.tsx`) :
  - sélecteur Mot de passe / Biométrie / FaceIN ;
  - jauge en dégradé « Protection en cas de fuite » : moyenne, faible, forte (visée) ;
  - histogramme en dégradé, en échelle logarithmique, avec des ordres de grandeur annoncés comme tels.
- Le grand widget « Tableau de bord illustratif » a été retiré.
- **Fenêtres agrandies** (`WidgetCard.tsx`, `WidgetStories.tsx`, `StepPlayer` dans `FlowDiagram.tsx`) :
  - elles montrent la vignette en grand, pilotée étape par étape ;
  - à partir de 1 000 px : schéma à gauche (3/5), explication à droite (2/5), avec « Étape n sur N », le titre, le texte et les pastilles ;
  - schémas réduits pour donner plus de place au texte ; textes d’étape étoffés.

### 3.3 Page Fonctionnement (`comment-ca-marche.html`) : commit `98386ff`

- `src/components/how/HowStory.tsx` : récit au défilement. Les cinq étapes défilent à gauche, avec une scène SVG collante à droite.
- `src/components/ui/SectionNav.tsx` : sommaire collant. La section active est calculée d’après les positions, et le lien actif reste visible sur mobile.
- `src/components/how/HowHeroArt.tsx` : illustration animée du hero.
- Les styles sont dans `styles/how.css`.

### 3.4 Revue d’affichage de tout le site (11 pages, 1440 et 390 px)

- **Cause racine trouvée** : `how.css` était injectée avant `site.css`, si bien que la couche `pages` passait en dernière priorité sur toutes les pages. Corrigé dans `src/main.tsx` (CSS importée avant `App`) et par une instruction d’ordre des couches en tête de `how.css` et `demo.css`.
- **Corrections** :
  - menu mobile qui perdait l’en-tête ;
  - cartes de la page Connexion écrasées ;
  - ancres du sommaire décalées de 88 px ;
  - texte du récit masqué sur mobile ;
  - cartes de tarifs mal alignées ;
  - double « + » dans la FAQ ;
  - espaces insécables avant « ? » et « ! » ;
  - plusieurs espacements de hero.

### 3.5 Introduction « fuite de données / bouclier » (`src/components/home/LeakIntro.tsx`) : commit `98386ff`

- Placée sur l’accueil juste après le hero et le ruban (`<LeakIntro />` dans `src/pages/HomePage.tsx`). C’est une création originale, inspirée de l’éventail de stripe.com sans en reprendre le code ni l’image.
- **Version finale, interactive** (la version pilotée par le défilement a été abandonnée à la demande de l’équipe) :
  - L’éventail de vecteurs jaillit tout seul quand la section devient visible.
  - L’interrupteur « Sans FaceIN / Avec FaceIN » fait rentrer les vecteurs dans un bouclier violet, puis ressortir.
  - Les vecteurs suivent la souris (ou le doigt) : le trait pointé tourne et s’allonge vers le pointeur, et ses voisins se penchent.
  - Une bulle affiche alors un exemple de donnée, avec une valeur fictive, sa gravité et une phrase simple.
  - **Sans FaceIN** : huit exemples (adresse IP, date de naissance, e-mail, photo du visage, empreinte du visage, mot de passe, téléphone, historique de connexion).
  - **Avec FaceIN** : la photo et l’empreinte du visage restent dans le bouclier (« protégée »). Trois traits en pointillés sortent encore : e-mail (« moins grave »), code de vérification (« sans danger »), mot de passe (« aucun »). Le message voulu par l’équipe : FaceIN **limite** les fuites et les rend **beaucoup moins graves**.
  - Une consigne « Passez la souris sur les traits… » (« Touchez… » sur mobile) et un halo sur le premier exemple invitent à interagir.
  - **Vocabulaire simple** : plus de « preuve », « engagement » ni « gabarit ». Titres : « Une base de visages qui fuit ne se répare pas. », puis « Votre visage reste chez vous. », avec l’étiquette « objectif du projet ».
  - **Accessibilité** :
    - au clavier, la scène prend le focus, les flèches parcourent les exemples et un texte `aria-live` les annonce ;
    - en mouvement réduit, tout change sans animation.
  - **Mobile** : la scène passe au-dessus du texte, en format 1,2 : 1, avec l’interrupteur juste dessous.
- **Rendu** :
  - canevas 2D et une seule boucle `requestAnimationFrame`, qui s’arrête quand tout est immobile ;
  - couleurs dans les variables CSS `--leak-*` de `.leak-intro` (fin de `styles/site.css`).
- **Poids** : +4,7 kB gzip sur `main-*.js`, qui fait maintenant 519 kB minifiés et 164 kB gzip.

## 4. Pièges techniques connus

- **Ordre des couches CSS** : `site.css` déclare `@layer reset, base, layout, components, pages, responsive;`. Toute nouvelle feuille de page doit **répéter cette ligne en tête**, et `site.css` doit rester importée avant `App` dans `src/main.tsx`.
- **Blocage du défilement** : `html` a `overflow-x: clip`, donc un `overflow: hidden` posé sur `body` ne bloque pas la page. Bloquer sur la racine : `html:has(body.menu-open)` côté CSS, ou `document.documentElement.style.overflow` côté JS.
- **Fins de ligne** : les fichiers sont en CRLF. Pour un remplacement par script, normaliser en `\n`, puis restaurer les CRLF à l’écriture.
- **Outil Bash de Claude** : il avale les antislashs dans les heredocs. Écrire les scripts Node dans un fichier, et utiliser des chemins avec des `/`.
- **Captures sans interface** : `puppeteer-core` est installé globalement (à charger avec `createRequire("C:/Users/manon/AppData/Roaming/npm/node_modules/")`), avec Chrome à `C:/Program Files/Google/Chrome/Application/chrome.exe`. Les scripts de capture de la session étaient dans un dossier temporaire et ne sont pas conservés : il faudra les réécrire si besoin (viewport 1440 × 900 et 390 × 844, `prefers-reduced-motion` émulé).
- **Avertissement Vite** : `main-*.js` dépasse 500 kB minifiés. C’est un avertissement connu, non bloquant.

## 5. Ce qui reste ouvert

- **Connexion réelle** : reportée par l’équipe. Elle se fera à partir de la branche `api_clien_FACEIN` et en branchant `simulation.ts` sur le moteur réel (voir DECISIONS, entrée « Page Démo dédiée »).
- **Favicon** : `/favicon.ico` renvoie un 404 sur toutes les pages, car aucune page ne déclare de favicon. Non traité.
- **Code en double, non supprimé** (lister avant toute suppression et demander l’accord de l’équipe) :
  - `features/home/HomePage.tsx` ;
  - `features/how-it-works`, `features/integration`, `features/pricing` ;
  - `features/connection/ConnectionPage.tsx` ;
  - `components/home/DemoWalkthrough.tsx`, `components/ui/ZoomableWidget.tsx`, `components/visuals/ExperienceWidget*.tsx` ;
  - `ConnectionUnavailablePage`.
- **Tests sur appareils réels** :
  - fluidité de l’introduction sur un téléphone d’entrée de gamme ;
  - lecteurs d’écran (NVDA, VoiceOver) sur l’introduction, le lecteur d’étapes et le sommaire.
  - Seules des captures sans interface ont été faites.
- **Taille du JavaScript principal** : un découpage (import dynamique) permettrait de repasser sous 500 kB.
- **`docs/FRONTEND_HANDOFF.md` est en partie dépassé**. Il dit que `src/lib/facein/` est absent, alors que le dossier existe aujourd’hui en local (toujours ignoré par Git). Sa liste de pages ne mentionne pas `demo.html`. À mettre à jour.
- Aucun test automatisé ni linter n’est configuré.

## 6. Où trouver quoi

| Besoin | Fichier |
|---|---|
| Pourquoi un choix a été fait | `docs/DECISIONS.md` (entrées du 2026-12-04 en tête) |
| Ce qui a été vérifié, et les réserves | `docs/QUALITY_REPORT.md` |
| Vue d’ensemble du projet, backlog général | `docs/PROJECT_BRIEF.md`, `docs/FRONTEND_HANDOFF.md`, `docs/IMPLEMENTATION_PLAN.md` |
| Système visuel | `docs/DESIGN_SYSTEM.md`, variables en tête de `styles/site.css` |
| Pages (une entrée HTML chacune) | `src/pages/*.tsx`, table des routes dans `src/app/routes.ts` |
| Accueil | `src/pages/HomePage.tsx`, `src/components/home/` |
| Page Démo | `src/pages/DemoPage.tsx`, `src/features/demo/`, `styles/demo.css` |
| Page Fonctionnement | `src/pages/CommentCaMarchePage.tsx`, `src/components/how/`, `styles/how.css` |

## 7. Message de reprise suggéré pour la prochaine session

> Je reprends le frontend FaceIN (dossier `frontend/`, branche `frontend_FACEIN_client`). Lis d’abord `frontend/AGENTS.md`, puis `frontend/docs/SESSION_HANDOFF.md`, et les entrées du 2026-12-04 de `frontend/docs/DECISIONS.md`. Respecte les règles de la section 2 (français, pas de commit sans demande, pas d’import depuis `src/lib/`, connexion réelle non branchée). Mon serveur tourne sur 5173 ; utilise 5174 pour ton aperçu. Ensuite : [décrire la tâche].
