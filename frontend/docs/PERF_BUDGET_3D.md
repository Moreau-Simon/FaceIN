# Budget performance — scène 3D du hero (accueil)

## État courant (2026-12-11) — visage ASCII 3D

- **Composant** : `src/components/visuals/ascii-face/` (`AsciiFace.tsx`, `engine.ts`, `faceModel.ts`, `shaders.ts`, `glyphAtlas.ts`, repli `AsciiFaceFallback.tsx`).
- **Modèle** : `public/models/facecap.glb` (325 kB, meshopt + quantification), 4 maillages, 8 042 triangles, 52 blendshapes sur la tête ; texture KTX2 ignorée.
- **Bibliothèques** : `three@0.187` (WebGL2 obligatoire) et `gsap@3.15`, dans un chunk chargé à la demande après l'affichage de la page.

| Métrique | Budget | Mesure / réglage |
|---|---|---|
| Passes GPU par image | 3 | rastérisation du maillage avec morphing (cible de 2 × 2 px par caractère, 4 draw calls), cellules, glyphes (plein écran) |
| Géométrie | < 30 000 triangles | 8 042 triangles, 52 cibles de morphing (influences nulles hors clignement et regard) |
| Temps par image (Mac, Chrome 156, DPR 2, 1728 × 1480 px) | < 16,7 ms | ≈ 4,7 ms en moyenne, mesuré avec relecture GPU forcée (borne haute) |
| Chargement + compilation | < 150 ms, hors fil principal | modèle en cache prêt en ≈ 19 ms, programmes compilés en ≈ 35 ms (`compileAsync`) |
| Textures | 1 atlas | atlas de glyphes 20 × 26 px par glyphe (cellule de 6,5 px, DPR 2), 15 glyphes épaissis d'un contour |
| DPR | ≤ 2 | `min(devicePixelRatio, 2)` ; la cible de scène dépend du nombre de caractères, pas du DPR |
| Mode économie | automatique | médiane de 120 images > 22 ms : cible de scène à 1 px par caractère |
| Rendu à la demande | au repos | vie permanente (respiration, micro-mouvements, saccades, clignements) : ≈ 13,8 rendus complets/s ; caractères et couleurs fixes, aucune passe légère ; 60 i/s, p95 17,6 ms (1822 px) |
| Pause | hors écran / onglet masqué | `IntersectionObserver` + `visibilitychange` ; ouverture déclenchée à 35 % de visibilité |
| Chunk 3D (lazy) | < 200 kB gzip | `engine-*.js` : 737 kB min / 198,3 kB gzip (dont chargeur glTF et décodeur meshopt WASM), demandé dès le premier rendu, + 325 kB de modèle |
| Repli | sans WebGL2 ou modèle indisponible | portrait ASCII figé (facecap, caractères gras), chunk de 0,64 kB gzip |
| Mouvement réduit | image fixe | rendu unique, sans boucle |

---

## Historique


- **Date** : 2026-11-17
- **Compétence appliquée** : `.opencode/skills/heavy-3d-animation`
- **État courant** : le modèle de rubans est remplacé par un emblème 3D de preuve d’identité ; aucun SVG n’est montré pendant le chargement ou en fonctionnement normal.
- **Intention de la scène** : un bouclier de vérification FaceIN sculpté en verre/lavande, à surface centrale vide, entouré de trois orbites rapprochées et de quatre nœuds lumineux.
- **Périmètre** : un seul usage dans `HomePage.tsx` (hero). Les autres illustrations SVG du site ne changent pas.
- **Bibliothèques vérifiées** (npm + docs officielles r3f.docs.pmnd.rs) :
  - `three@^0.187.0` — impose WebGL2 (détection + message accessible si indisponible).
  - `@react-three/fiber@^9.8.2` — peers `react/react-dom >=19 <19.4` (projet : 19.3.1 ✓), `three >=0.156` ✓.
  - **Refusés** : `@react-three/drei` (géométries natives suffisantes), `@react-three/postprocessing` (aucun effet post-traité nécessaire), `gsap` (l’horloge R3F pilote tout).

## Budget de la scène

- **Chorégraphie unique** : révélation par mise à l’échelle de l’objet, rotation lente des orbites et parallaxe amortie, tous pilotés par R3F. Pas d’animation Motion/GSAP concurrente dans le hero.
- **Budget** : 60 fps desktop visés, 30 fps mobiles minimum ; ≤ 12 draw calls, < 30 000 triangles, 4 nœuds instanciés, aucune texture applicative, DPR ≤ 2 (≤ 1,5 sur mobile), chunk 3D < 450 kB gzip.
- **Chargement et accessibilité** : import R3F différé ; aucun SVG ou autre illustration de substitution au chargement. En mouvement réduit, rendre une seule image 3D immobile. En cas d’indisponibilité WebGL, afficher un message textuel accessible. Pause hors viewport et onglet caché.
- **Dépendances** : aucune nouvelle dépendance. Utiliser uniquement Three.js et React Three Fiber déjà installés ; ne pas superposer le composant Ribbons de React Bits, qui possède son propre canvas et sa propre boucle RAF.

## Budget chiffré

| Métrique | Budget | Justification |
|---|---|---|
| FPS desktop | 60 | Animation shader légère, scène statique hors déplacement |
| FPS mobile / économie | 30 stables minimum | DPR plafonné à 1,5 sur écrans ≤ 768 px |
| Draw calls visibles | ≤ 12 | Bouclier, trois orbites et quatre nœuds instanciés |
| Triangles visibles | < 30 000 | Géométries procédurales simples, aucune simulation dense |
| Textures applicatives | 0 | Géométries procédurales, matériaux Three.js intégrés |
| Nœuds instanciés | 4 | Un `InstancedMesh` décoratif ; aucune simulation nécessaire |
| `new` dans `useFrame` | 0 | Le modèle existant est animé par transformations de groupes ; géométries/matériaux créés hors de la boucle |
| Poids du chunk 3D (lazy) | < 450 kB gzip | `three` + `@react-three/fiber` uniquement, import dynamique hors chemin critique |
| DPR | ≤ 2 (1,5 mobile) | `dpr={[1, maxDpr]}` calculé dans `perf.ts` |
| Durée de la séquence | Boucle infinie douce | Rotation lente, horloge unique `state.clock`; arrêtée en mode mouvement réduit |
| Interaction attendue | Parallaxe discrète | Décoratif : `pointer-events: none`, `aria-hidden` + libellé accessible |

## Repli et modes

- `prefers-reduced-motion: reduce` : Canvas reste 3D, mais le rendu est figé après son image initiale ; aucune animation de rotation ou de parallaxe.
- WebGL indisponible / erreur du chunk : message textuel accessible, jamais un SVG de substitution au chargement.
- Canvas hors viewport ou onglet caché : `frameloop` passe à `never` (IntersectionObserver + `visibilitychange`).

## Méthode de mesure (rapportées dans `docs/QUALITY_REPORT.md`)

- `renderer.info.render.calls` / `.triangles` via `gl.info` exposé uniquement en dev (`import.meta.env.DEV`).
- FPS mesuré par échantillonnage `requestAnimationFrame` sur ~1 s (desktop, onglet visible).
- Poids : sortie `vite build` (gzip).
- Pause : compteur de frames `info.render.frame` avant/après sortie du viewport.
- WebGL indisponible : vérifié en neutralisant WebGL2 dans le navigateur ; le message accessible s’affiche sans canvas ni SVG.
- Non mesurable dans cet environnement : appareils physiques (mobile milieu de gamme), FPS en onglet réellement visible, heap snapshot après navigation aller-retour.


## 2026-11-29

Aucune modification WebGL : la scène 3D et son chunk différé sont inchangés. Les nouvelles animations (ruban SVG, widgets, révocation) n’utilisent que SVG/CSS et Motion, en `transform`/`opacity`, suspendues hors écran.
