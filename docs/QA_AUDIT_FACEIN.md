# Audit QA de FaceIN

- **Date** : 15 décembre 2026
- **Code audité** : branche `develop`, commit `7024f31` (merge de la PR #59)
- **Sites testés** : <https://facein.tail83b18e.ts.net> (FaceIN) et <https://b2-gp25.kevinpecro.info/> (partenaire Maison Macaron, intégration FaceIN uniquement)
- **Outils** : Playwright (Chromium) piloté par MCP, `curl`, `npm`, `pytest`, `node --test`
- **Périmètre exclu** : backoffice (port 9443, non exposé publiquement, aucun jeton administrateur fourni), fonctionnalités du partenaire sans lien avec FaceIN

Le client biométrique servi en production (`/popup/js/*.js`, version `2026.12.13-01`) a été comparé fichier par fichier à `client_api/js/` de `develop` : il est identique. Les résultats observés en production valent donc pour le code de `develop`.

---

## A. Résumé exécutif

### État général

Le site public est solide : toutes les pages chargent, tous les liens internes répondent, aucune page ne déborde horizontalement de 360 à 1920 px, et les en-têtes de sécurité sont en place. Côté API, les refus attendus fonctionnent (jeton forgé, `alg: none`, partenaire inconnu, CORS d'une origine étrangère, routes d'administration absentes du port public). Les suites automatisées passent, à l'exception de tests qui dépendent de l'environnement Windows.

En revanche, **le cœur du produit (inscription, connexion de bout en bout, espace client, retour vers le partenaire après authentification) n'a pas pu être exécuté par l'agent** : il exige un vrai visage devant la caméra, des défis de vivacité réalisés par une personne et une passkey Windows Hello. Ces parcours sont marqués **BLOCKED** et ne sont comptés ni comme réussis ni comme échoués.

### Fonctionnalités opérationnelles (vérifiées)

- Navigation, menus, accordéons, modales, boutons « Copier », recherche de la documentation d'intégration, sous-adresses de section (`/fonctionnement/echanges`, etc.).
- Démonstration interactive (scénarios, onglets, configurateur), qui est bien une **simulation** : aucun appel à l'API pendant son utilisation, ce que la page annonce elle-même.
- Validation des formulaires d'inscription, de connexion et de contact (sans envoi réel du formulaire de contact).
- Refus de la caméra : message clair et bouton « Réessayer la caméra ».
- Refus côté API de jetons forgés ou non signés, contrôle d'accès de `/api/compte`, absence de `/api/admin`, `/docs` et `/openapi.json` sur le port public.
- Côté partenaire : ouverture de la pop-up FaceIN avec `?service=maison-macaron`, refus d'un jeton forgé, refus d'un `state` modifié ou absent, refus d'un jeton vide.

### Fonctionnalités défaillantes

- **Origine du partenaire Maison Macaron mal enregistrée en production** (`https://b2-gp25.kevinpecro.info/` avec une barre finale) : le mode d'intégration par redirection (`?retour=`) ne peut pas fonctionner pour ce partenaire (QA-01).
- **`/api/merkle/consensus` annonce un consensus et un quorum avec un seul participant**, l'API elle-même ; aucun des trois nœuds n'y figure (QA-02).
- **Menu mobile** : la touche Échap ne le ferme pas et le focus clavier sort du menu vers la page masquée (QA-03).
- **Pop-up partenaire** : elle s'ouvre sur l'onglet Inscription alors que l'utilisateur veut se connecter, et l'erreur « site partenaire non reconnu » n'apparaît que dans l'onglet Connexion (QA-04).
- **Erreur CSP sur toutes les pages** du site, due à un `<style>` en ligne (QA-05).

### Principaux risques

1. Le parcours biométrique réel n'a pas été rejoué pendant cet audit : sa fiabilité repose sur les tests automatisés et sur le script `scripts/e2e_authentication.py`, non exécuté ici.
2. La supervision publique du réseau de nœuds (Merkle) peut afficher un état sain alors que les nœuds ne publient rien.
3. Les données de partenaires peuvent être enregistrées sans normalisation, ce qui casse silencieusement l'intégration par redirection.

---

## B. Couverture des tests

| Indicateur | Valeur |
|---|---|
| Pages FaceIN visitées | 13 pages principales, 7 adresses de section ou variantes (`/offres.html`, `/fonctionnement/echanges`…), 1 adresse inexistante, 2 variantes de la pop-up : **23 adresses** |
| Pages du partenaire visitées (intégration FaceIN seulement) | 4 (`/`, `/connexion/`, `/facein/`, `/faceincallback/`) |
| Liens testés | **45 liens uniques** (43 internes, tous en HTTP 200, 1 `mailto:`, 1 externe avec `rel="noopener noreferrer"`) |
| Boutons et contrôles testés par clic ou clavier | **environ 45** (bascules et modales de l'accueil, 6 boutons « Copier », 3 offres, 2 onglets et 2 scénarios de la démo, 4 onglets du tableau de bord, configurateur, menu mobile, onglets et boutons du client FaceIN, bouton FaceIN du partenaire) |
| Formulaires testés | **4** (contact, inscription, connexion, formulaire de rappel FaceIN du partenaire) |
| Parcours testés | **7** (navigation, responsive sur 5 tailles x 12 pages, clavier, inscription jusqu'à la caméra, connexion jusqu'à la caméra, connexion partenaire jusqu'à la pop-up, rappel partenaire) |
| Scénarios positifs exécutés | **14** |
| Scénarios négatifs exécutés | **31** |
| Scénarios bloqués (intervention humaine requise) | **13** |

---

## C. Résultats

### Synthèse

| Test | Résultat | Commentaire |
|---|---|---|
| Navigation FaceIN | **PASS** (avec réserves) | 23 adresses chargées, 43 liens internes en 200, ancres et sections correctes. Réserves : erreur CSP sur chaque page (QA-05), 404 NGINX brute (QA-07). |
| Responsive FaceIN | **PASS** (avec réserves) | Aucun débordement horizontal sur 60 combinaisons page x taille. Menu burger présent jusqu'à 768 px. Réserve : menu mobile au clavier (QA-03). |
| Inscription FaceIN | **BLOCKED** | Validation des champs : PASS. Caméra refusée : PASS. Capture, défis de vie, passkey, engagement et `POST /api/register` non exécutés (visage et Windows Hello requis). |
| Connexion FaceIN | **BLOCKED** | Validation et compte absent de l'appareil : PASS. Nonce, preuve Groth16, passkey, consensus et JWT non exécutés de bout en bout. Refus API de jetons forgés : PASS. |
| Espace utilisateur | **BLOCKED** | Redirection sans session vers `/connexion` : PASS. `/api/compte` sans jeton, jeton invalide, `alg: none` : 401, PASS. Affichage, révocation, déconnexion et suppression non testés faute de session. |
| Intégration partenaire FaceIN | **FAIL** (partiel) | Bouton, ouverture de la pop-up, `service`, refus des jetons forgés et du `state` invalide : PASS. Authentification et retour réels : BLOCKED. Origine mal enregistrée (QA-01) et pop-up sur le mauvais onglet (QA-04) : FAIL. |
| Sécurité | **PASS** (avec réserves, non garanti) | Aucun secret dans les bundles, pas de sourcemap publique, en-têtes stricts, admin non exposée, CORS fermé. Réserves : QA-02, QA-08 et pistes de la section F. |
| Tests automatisés | **PASS** (avec réserves) | Typecheck et build OK, client 53/53, nœuds 244/244, API 406 réussis et 2 échecs liés à Windows. PostgreSQL réel et preuves Groth16 réelles non exécutés. |

### Détail : navigation et interactions

| Test | Résultat | Commentaire |
|---|---|---|
| Chargement des 13 pages principales | PASS | HTTP 200, titre et `h1` cohérents. |
| `/espace` sans session | PASS | Redirection vers `/connexion`. |
| `/offres.html` (ancienne adresse) | PASS | Redirigée vers `/offres`. |
| Adresses de section (`/fonctionnement/echanges`, `/integration/verifier-le-jeton`, `/offres/comparatif`) | PASS | La section ciblée est en haut de l'écran. |
| Adresse inexistante | PASS (réserve) | HTTP 404 correct, mais page NGINX brute (QA-07). |
| Liens d'en-tête, de pied de page et internes (43) | PASS | Tous en HTTP 200, ancres `#main-content` présentes. |
| Accueil : « Sans FaceIN » / « Avec FaceIN », « Mot de passe » / « Biométrie » / « FaceIN » | PASS | Le contenu change, l'état `aria-pressed` suit. |
| Accueil : 5 boutons « Agrandir » | PASS | Modale réelle (`:modal`), focus dans la modale, fermeture par Échap et par « Fermer ». |
| Accordéons (`details`) de l'accueil, de Fonctionnement et d'Offres | PASS | Ouverture et fermeture. |
| Boutons « Copier » (accueil et Intégrer, 7) | PASS | Le presse-papiers contient bien le code affiché, libellé « Copié ». |
| Recherche « Rechercher dans la doc » | PASS | Filtrage des étapes, message « Aucune étape ne correspond » sur une recherche vide de résultats. |
| Offres : 3 formules | PASS | Sélection avec `aria-pressed`. |
| Démo : onglets utilisateur et partenaire | PASS | Adresse mise à jour, navigation aux flèches du clavier. |
| Démo : scénarios « Cas normal » et « Tentative refusée », « Rejouer » | PASS | Simulation jouée, aucune requête vers `/api`. |
| Démo : onglets du tableau de bord et configurateur | PASS | Onglets sélectionnés, le code généré suit les options. |
| Contact : envoi vide, e-mail invalide, message trop court | PASS | Validation native du navigateur, aucune requête envoyée. Envoi réel non testé (message réel interdit). |
| Contact : champ piège `site_web` | PASS | Hors écran, `tabindex=-1`, `aria-hidden`, `autocomplete=off`. |
| Console JavaScript | FAIL | 1 erreur CSP sur chaque page (QA-05). Aucune autre erreur JavaScript. |

### Détail : responsive et clavier

| Test | Résultat | Commentaire |
|---|---|---|
| 360x800, 390x844, 768x1024, 1366x768, 1920x1080 sur 12 pages | PASS | Aucun débordement horizontal, aucun élément hors écran non contenu. |
| Menu mobile : ouverture, liens, fermeture par le bouton | PASS | Le bouton passe à « Fermer le menu », les liens mènent aux pages. |
| Menu mobile : touche Échap | FAIL | Le menu reste ouvert (QA-03). |
| Menu mobile : focus clavier | FAIL | Tab sort du menu vers le contenu masqué derrière lui (QA-03). |
| Ordre de tabulation sur l'accueil | PASS | Lien d'évitement, logo, menu, puis contenu ; anneau de focus visible. |
| Lien « Aller au contenu » | PASS (réserve) | L'adresse passe à `#main-content`, mais `document.activeElement` reste `body` (QA-10). |
| Taille des cibles tactiles | Réserve | Liens du pied de page de 23 px de haut à 360 px, juste sous les 24 px de WCAG 2.5.8. |

### Détail : inscription

| Scénario | Résultat | Commentaire |
|---|---|---|
| Chargement du client biométrique dans la page | PASS | `/popup/`, sa feuille de style et 12 scripts avec empreinte `integrity`. |
| Champs vides | PASS | « Corrigez les champs signalés en rouge », messages par champ. |
| Pseudo trop court (`ab`) | PASS | « Identifiant trop court : 3 caractères minimum. » |
| Pseudo avec caractères interdits (`qa audit<script>`) | PASS | « Identifiant invalide : lettres, chiffres, tirets et underscores uniquement. » |
| E-mail invalide | PASS | Message clair et `aria-invalid=true`. |
| Consentement non coché | PASS (réserve) | Message clair, mais la case ne reçoit pas `aria-invalid` (QA-12). |
| Caméra refusée | PASS | « Accès refusé ou bloqué. Autorisez la caméra… », bouton « Réessayer la caméra ». Aucune requête API envoyée. |
| Caméra autorisée, préparation | PASS | `POST /api/inscription/preparer` renvoie le nonce, 3 défis et les options de passkey (`rp.id` = domaine FaceIN). Aucun compte créé : la préparation est sans état. |
| Détection du visage, plusieurs visages, mauvaises conditions | BLOCKED | Visage réel requis. |
| Défis de vivacité, défi raté | BLOCKED | Personne réelle requise. |
| Création de la passkey, passkey indisponible ou annulée | BLOCKED | Windows Hello requis. |
| Engagement, chiffrement IndexedDB, `POST /api/register` | BLOCKED | Dépend des étapes précédentes. |
| Ressources WASM, API indisponible, réponse invalide | Non exécuté | Exigerait de couper des ressources de production. Couvert partiellement par les tests unitaires du client. |

> **Note.** Lors du test « caméra autorisée », le navigateur de test a ouvert la vraie webcam du poste (HP TrueVision HD). La capture a été arrêtée immédiatement, les permissions retirées et la capture d'écran correspondante supprimée sans être consultée.

### Détail : connexion

| Scénario | Résultat | Commentaire |
|---|---|---|
| `/connexion` ouvre l'onglet Connexion | PASS | Onglet `aria-selected=true`, champ e-mail visible. |
| Changement d'onglet | PASS | L'adresse et le titre suivent (`/inscription` ↔ `/connexion`). |
| E-mail vide | PASS | « Adresse e-mail invalide : corrigez le champ signalé. » |
| Compte absent de l'appareil | PASS | « Aucun compte associé à cette adresse sur cet appareil. » Aucune requête API : pas d'énumération des comptes. |
| `GET /api/nonce/{inconnu}` | PASS | 200 avec nonce : la réponse ne révèle pas si le compte existe. |
| `GET /api/nonce/...?service=inconnu-qa` | PASS | 404. |
| `POST /api/authenticate` vide ou preuve incomplète | PASS | 422. |
| Nonce, preuve Groth16, passkey, consensus 2/3, JWT, redirection vers Mon espace | BLOCKED | Visage et passkey requis. |
| Nonce expiré ou réutilisé, preuve invalide, mauvais engagement | BLOCKED en E2E | Couvert par les tests automatisés (`test_verification_connexion.py`, `test_zkp_crypto.py`, nœuds). |
| Nœuds indisponibles, consensus impossible | Non exécuté en production | Couvert par les tests des nœuds (244 réussis). Couper des nœuds de production n'est pas autorisé. |

### Détail : espace utilisateur

| Scénario | Résultat | Commentaire |
|---|---|---|
| Accès sans session | PASS | Redirection vers `/connexion`. |
| `GET /api/compte` sans jeton, jeton malformé, `alg: none` | PASS | 401 dans les trois cas. |
| `POST /api/session/fin` sans jeton | PASS | 401. |
| Affichage du compte, connexions, sites autorisés, filtres, révocation, déconnexion | BLOCKED | Session réelle requise. |
| Suppression de compte | Non exécuté | Action irréversible : nécessite un compte jetable et une autorisation explicite. |

### Détail : intégration partenaire (Maison Macaron)

Le partenaire utilise le **mode pop-up** (`window.open` de `/popup/?service=maison-macaron`, puis `postMessage`), et non le mode redirection avec `retour` et `etat` décrit dans `partner-demo/`. Les contrôles demandés sur `retour` et `etat` portent donc sur le mode redirection de FaceIN, testé à part.

| Scénario | Résultat | Commentaire |
|---|---|---|
| Bouton FaceIN sur `/connexion/` du partenaire | PASS | Lien vers `/facein/`, logo FaceIN. |
| Ouverture de la pop-up FaceIN | PASS | Ouverture automatique, bouton « Ouvrir FACEIN » en repli. |
| Paramètre `service` transmis | PASS | `?service=maison-macaron`, bandeau « Maison Macaron vous demande de vous identifier avec FaceIN. » |
| Onglet affiché dans la pop-up | FAIL | Onglet Inscription au lieu de Connexion (QA-04). |
| Fermeture de la pop-up avant la fin | PASS | « Fenêtre FACEIN fermée avant la fin. Cliquez sur « Ouvrir FACEIN » pour réessayer. » |
| Contrôle du message reçu par le partenaire | PASS (lecture du code) | `event.origin` strictement égal à l'origine FaceIN, `event.source` égal à la pop-up ouverte, type et longueur du jeton vérifiés. |
| `state` serveur dans le formulaire de rappel | PASS | Champ caché généré par le serveur du partenaire. |
| Rappel : jeton forgé + `state` valide | PASS | Refusé : « FACEIN a refusé la connexion : Jeton invalide, expiré, révoqué ou non autorisé pour ce service. » |
| Rappel : jeton forgé + `state` modifié | PASS | Refusé : « Session FACEIN invalide ou expirée. » |
| Rappel : `state` absent | PASS | Refusé. |
| Rappel : jeton vide | PASS | Refusé : « Authentification FACEIN annulée ou jeton manquant. » |
| `POST /api/jetons/verifier` et `/api/verify-token` avec jeton forgé pour `maison-macaron` | PASS | `valide: false` / `valid: false`. |
| Jeton transmis hors URL | PASS | `postMessage` puis corps d'un `POST` ; aucun jeton dans une adresse. |
| Accès du partenaire à la caméra | PASS | Aucun appel à `getUserMedia` dans les scripts du partenaire ; la caméra n'est ouverte que par l'origine FaceIN (`Permissions-Policy: camera=(self)`). |
| Pop-up avec `service` inconnu | PASS (réserve) | Connexion bloquée, mais message visible seulement dans l'onglet Connexion (QA-04). |
| Mode redirection : `retour` non déclaré | PASS (réserve) | Le jeton ne serait pas envoyé (`retourPartenaire()` renvoie `null`), mais aucun message n'avertit l'utilisateur (QA-06). |
| Mode redirection pour Maison Macaron avec un `retour` légitime | FAIL | Refusé par la logique, à cause de l'origine mal enregistrée (QA-01). |
| Authentification réelle, retour, session côté partenaire, déconnexion | BLOCKED | Visage et passkey requis. |
| JWT expiré, révoqué, d'un autre partenaire, réutilisation d'un ancien jeton | BLOCKED en E2E | Exige un jeton réel. Couvert par `test_partner_verify.py` et `test_connexions.py`. |
| Double clic sur le bouton | PASS (lecture du code) | La pop-up existante reprend le focus au lieu d'en ouvrir une seconde. |

### Détail : tests automatisés

Exécutés sur une copie de `develop` (`git archive`) hors du dépôt, sans base de production.

| Suite | Résultat | Détail |
|---|---|---|
| `npm run typecheck` (frontend) | PASS | `tsc --noEmit` sans erreur. |
| `npm run build` (frontend) | PASS | Avertissement : le bloc `engine` fait 737 kB (198 kB compressé). |
| `node --test client_api/tests/*.cjs` | PASS | 53/53 (caméra, vivacité, chiffrement du modèle, SDK partenaire, CSP, intégrité des bibliothèques, ZKP). |
| `pytest nodes/node/tests` | PASS | 244/244. |
| `pytest api/tests` | PASS (réserve) | 406 réussis, 67 ignorés, 2 échecs : `TestCoherenceClesDuDepot` lance `snarkjs` par `subprocess` sans `shell`, ce qui échoue sous Windows. Probablement sans effet en CI Linux. |
| `api/tests` et `nodes/node/tests` dans un même `pytest` | FAIL (infra de test) | 5 échecs qui disparaissent quand les suites tournent séparément : dépendance à l'ordre ou au chemin d'import. `scripts/run_backend_tests.py` les sépare, donc la CI n'est pas touchée. |
| PostgreSQL réel | Non exécuté | `TEST_POSTGRES_URL` non définie (pas de base isolée disponible). |
| Preuves Groth16 réelles | Non exécuté | Artefacts de `scripts/generate_test_zkp_artifacts.sh` absents. |
| `scripts/e2e_authentication.py` | Non exécuté | Il crée un compte sur la pile visée : à lancer sur une pile isolée, pas sur la production. |

**Comparaison avec le navigateur** : les tests automatisés couvrent les refus cryptographiques (rejeu, preuve invalide, mauvais engagement, quorum), que l'audit navigateur n'a pas pu rejouer. À l'inverse, ils n'ont détecté ni QA-01 (donnée de production), ni QA-02 (le test de Merkle accepte un quorum à un participant), ni QA-05 (`site-react-csp.test.cjs` contrôle les scripts en ligne mais pas les balises `<style>`).

---

## D. Bugs détectés

> Les captures d'écran ont été prises dans un dossier temporaire de session et ne sont pas versionnées : seul ce rapport est ajouté au dépôt. Chaque bug est reproductible avec les étapes indiquées.

### QA-01 - Origine du partenaire Maison Macaron enregistrée avec une barre finale

- **Gravité** : HAUTE
- **Page** : `GET /api/partenaires/maison-macaron`, `/connexion?service=maison-macaron&retour=…`
- **Description** : en production, l'API renvoie `"origines": ["https://b2-gp25.kevinpecro.info/"]`. Le client compare `new URL(retour).origin` (sans barre finale) à cette liste avec `includes` : aucune adresse de retour du partenaire ne peut correspondre. Le mode pop-up fonctionne encore, car `postMessage` accepte une URL comme origine cible, mais le mode redirection documenté dans le README est inutilisable pour ce partenaire. La route d'administration normalise les origines (`normaliser_origines`), mais `store.save_partenaire` ne le fait pas : la donnée a été insérée par un autre chemin.
- **Reproduction** :
  1. `curl https://facein.tail83b18e.ts.net/api/partenaires/maison-macaron`
  2. Constater la barre finale dans `origines`.
  3. Dans la console : `["https://b2-gp25.kevinpecro.info/"].includes(new URL("https://b2-gp25.kevinpecro.info/faceincallback/").origin)` renvoie `false`.
- **Attendu** : `"origines": ["https://b2-gp25.kevinpecro.info"]`.
- **Obtenu** : origine avec barre finale ; retour refusé en mode redirection.
- **Fichiers concernés** : `api/services/store.py` (`save_partenaire`, deux implémentations), `api/services/partenaires.py`, `client_api/js/facein-core.js` (`retourPartenaire`, ligne 164).
- **Correction proposée** : corriger la ligne en base via l'onglet « Sites partenaires » du backoffice ; appliquer `normaliser_origines` dans `save_partenaire` ; ajouter une migration qui normalise les origines existantes ; côté client, comparer avec `new URL(o).origin`.

### QA-02 - `/api/merkle/consensus` annonce un quorum avec un seul participant

- **Gravité** : MOYENNE
- **Page** : `GET /api/merkle/consensus` (public)
- **Description** : la réponse indique `"consensus": true, "quorum_atteint": true, "nb_noeuds": 1, "noeuds_concordants": ["api-gateway"]`. Le seul participant est l'API, qui compare sa propre racine à la référence qu'elle calcule elle-même. Les nœuds `node-a`, `node-b` et `node-c` n'apparaissent pas. Le seuil de quorum est calculé sur les participants présents (`nb_noeuds // 2 + 1`), donc 1 sur 1 suffit.
- **Reproduction** : `curl https://facein.tail83b18e.ts.net/api/merkle/consensus`
- **Attendu** : les racines des trois nœuds, et un quorum calculé sur la topologie attendue (2 sur 3).
- **Obtenu** : consensus déclaré avec la seule racine de l'API.
- **Fichiers concernés** : `api/services/store.py` (`comparer_racines_noeuds`), `api/services/merkle.py` (`comparer_racines`), `api/routes/merkle.py`.
- **Correction proposée** : passer `seuil_quorum` à partir de la configuration des nœuds, exclure `api-gateway` du décompte et vérifier pourquoi les nœuds n'apparaissent pas : la route ne lit que les nœuds de `noeuds_verification` au statut `actif` et leur dernière ligne de `racines_merkle`. Ajouter un test : « un seul participant ne fait pas de quorum ».

### QA-03 - Menu mobile : pas de fermeture par Échap, focus non contenu

- **Gravité** : MOYENNE (accessibilité, WCAG 2.1.2 et 2.4.3)
- **Page** : toutes, en dessous de 769 px de large
- **Description** : le menu ouvert couvre tout l'écran, mais la touche Échap ne le ferme pas et Tab amène le focus sur les éléments de la page masquée derrière lui.
- **Reproduction** :
  1. Fenêtre de 390x844, ouvrir `/offres`.
  2. Cliquer sur « Ouvrir le menu ».
  3. Appuyer sur Échap : `aria-expanded` reste `true`.
  4. Appuyer 7 fois sur Tab : le focus arrive sur « Standard Gratuit », derrière le menu.
- **Attendu** : Échap ferme le menu et rend le focus au bouton ; le focus reste dans le menu tant qu'il est ouvert.
- **Obtenu** : menu toujours ouvert ; focus sur du contenu invisible.
- **Fichier concerné** : `frontend/src/inc/Header.tsx` (aucun gestionnaire `keydown`).
- **Correction proposée** : écouter `keydown` quand `menuOpen` est vrai, fermer sur `Escape` et remettre le focus sur le bouton ; poser `inert` sur `main` et `footer` pendant l'ouverture.

### QA-04 - Pop-up partenaire ouverte sur l'onglet Inscription ; erreur de partenaire cachée

- **Gravité** : MOYENNE
- **Page** : `/popup/?service=maison-macaron`, `/popup/?service=inconnu-qa`
- **Description** : un utilisateur qui clique sur « Continuer avec FACEIN » chez le partenaire arrive sur le formulaire d'inscription. Avec un `service` inconnu, le message « Site partenaire non reconnu par FaceIN : connexion impossible. » est écrit dans la zone de l'onglet Connexion uniquement : l'onglet affiché par défaut ne montre aucune erreur.
- **Reproduction** :
  1. Sur le partenaire, ouvrir `/connexion/` puis cliquer sur le bouton FaceIN.
  2. Dans la pop-up, l'onglet Inscription est sélectionné.
  3. Ouvrir `https://facein.tail83b18e.ts.net/popup/?service=inconnu-qa` : aucune erreur visible ; cliquer sur Connexion pour la voir.
- **Attendu** : onglet Connexion par défaut quand `?service=` est présent ; erreur de partenaire visible quel que soit l'onglet.
- **Obtenu** : onglet Inscription ; erreur masquée.
- **Fichiers concernés** : `client_api/js/facein-core.js` (`chargerPartenaire`, `signalerPartenaireInvalide`, appel `updateStatus(..., 'auth')`), `client_api/index.html`.
- **Correction proposée** : sélectionner l'onglet Connexion lorsqu'un service est présent (ou lire `?mode=login`) ; afficher le refus dans le bandeau commun `#partenaire-info`.

### QA-05 - Erreur CSP sur toutes les pages du site

- **Gravité** : FAIBLE
- **Page** : toutes les pages du site React
- **Description** : `frontend/src/inc/head.html` contient `<style>… html, body { overflow-x: clip; }</style>`, bloqué par `style-src 'self'`. La console affiche une erreur à chaque chargement et la règle n'est pas appliquée par ce biais.
- **Reproduction** : ouvrir n'importe quelle page, console : « Applying inline style violates the following Content Security Policy directive 'style-src 'self'' ».
- **Attendu** : aucune erreur console.
- **Obtenu** : 1 erreur par page.
- **Fichiers concernés** : `frontend/src/inc/head.html` (ligne 7), `client_api/tests/site-react-csp.test.cjs`.
- **Correction proposée** : déplacer la règle dans `styles/site.css` ; étendre le test CSP aux balises `<style>` et aux attributs `style`.

### QA-06 - Mode redirection : aucun message si l'adresse de retour est refusée

- **Gravité** : FAIBLE
- **Page** : `/connexion?service=…&retour=<origine non déclarée>`
- **Description** : constaté par lecture du code, non rejoué jusqu'au bout (authentification requise). Si `retour` n'est pas autorisé et qu'il n'y a pas de fenêtre parente, la connexion se termine par « Vous êtes connecté. » sans retour ni explication. Le refus est sûr, mais l'utilisateur reste bloqué.
- **Reproduction** : ouvrir `/connexion?service=maison-macaron&mode=login&retour=https%3A%2F%2Fevil.example%2Fcb&etat=qa` : aucun avertissement au chargement.
- **Attendu** : message dès le chargement, par exemple « Adresse de retour non autorisée pour ce site ».
- **Obtenu** : aucun message.
- **Fichier concerné** : `client_api/js/facein-core.js` (lignes 1225 à 1230).
- **Correction proposée** : contrôler `retour` dans `chargerPartenaire` et bloquer la connexion avec un message explicite s'il est présent et refusé.

### QA-07 - Page 404 brute de NGINX

- **Gravité** : FAIBLE
- **Page** : toute adresse inconnue, par exemple `/page-inexistante-qa`
- **Description** : page « 404 Not Found / nginx » en anglais, sans en-tête ni lien de retour. Le commentaire de `resolveRoute` (« Une adresse inconnue tombe sur l'accueil ») ne correspond pas au comportement servi.
- **Attendu** : page 404 du site, en français, avec la navigation.
- **Fichiers concernés** : configuration NGINX (`nginx/`), `frontend/src/app/routes.ts`.
- **Correction proposée** : `error_page 404 /404.html` avec une page du site ; mettre à jour le commentaire.

### QA-08 - Réponses 422 détaillées de l'API

- **Gravité** : FAIBLE
- **Page** : `POST /api/authenticate`, `/api/register`, `/api/verify-token`
- **Description** : les erreurs de validation renvoient la représentation Python complète des erreurs Pydantic, avec le champ `input` qui recopie la requête et le nom des champs internes.
- **Reproduction** : `curl -X POST -H "Content-Type: application/json" -d '{}' https://facein.tail83b18e.ts.net/api/authenticate`
- **Attendu** : en production, un message générique et la liste des champs invalides.
- **Fichiers concernés** : gestionnaire `RequestValidationError` de `api/main.py`.
- **Correction proposée** : ne pas renvoyer `detail` brut quand `FACEIN_ENV=production`.

### QA-09 - Même titre `h1` pour la connexion et l'inscription

- **Gravité** : FAIBLE
- **Page** : `/connexion`, `/inscription`, `/popup/`
- **Description** : le `h1` est « Confirmez votre visage » dans les deux cas ; seul l'onglet sélectionné indique où l'on se trouve, ce qui gêne les lecteurs d'écran.
- **Correction proposée** : titre ou sous-titre propre à l'onglet (« Créer un compte FaceIN » / « Se connecter avec FaceIN »).

### QA-10 - Lien d'évitement sans déplacement du focus

- **Gravité** : FAIBLE
- **Page** : toutes
- **Description** : « Aller au contenu » met l'adresse sur `#main-content`, mais le focus reste sur `body`. Selon le navigateur, le Tab suivant peut repartir du haut de la page.
- **Correction proposée** : `tabIndex={-1}` sur la cible `#main-content`.

### QA-11 - Tests backend dépendants de l'ordre d'exécution et de Windows

- **Gravité** : FAIBLE (outillage)
- **Description** : `pytest api/tests nodes/node/tests` dans un même processus donne 5 échecs qui disparaissent en exécutant les suites séparément ; `TestCoherenceClesDuDepot` échoue sous Windows (`FileNotFoundError` sur `snarkjs`).
- **Fichiers concernés** : `api/tests/test_zkp_crypto.py`, `api/tests/test_security_hardening.py`, `nodes/node/tests/test_autorisation_clients.py`, `nodes/node/tests/test_verification_integration.py`, `pytest.ini`.
- **Correction proposée** : résoudre `snarkjs.cmd` sous Windows (`shutil.which`) ; isoler les modules importés par les deux suites.

### QA-12 - Case de consentement sans état d'erreur accessible

- **Gravité** : FAIBLE
- **Page** : `/inscription`
- **Description** : sans consentement, le message s'affiche mais la case ne reçoit ni `aria-invalid` ni `aria-describedby` vers ce message.
- **Fichier concerné** : `client_api/js/facein-core.js` (validation du formulaire d'inscription).

---

## E. Problèmes d'ergonomie

- **Navigation** : claire et cohérente ; le lien de la page courante est mis en évidence. La page 404 ne propose aucun retour (QA-07).
- **Boutons peu clairs** : chez le partenaire, « Continuer avec FACEIN » mène à un formulaire d'inscription (QA-04).
- **Retours utilisateur** : bons messages pour les champs, la caméra refusée et la pop-up fermée. Manquent : refus de l'adresse de retour (QA-06) et refus de partenaire visible (QA-04).
- **Mobile** : pas de débordement ; menu mobile à corriger au clavier (QA-03) ; liens du pied de page à 23 px de haut à 360 px.
- **Incohérences** : le README décrit un partenaire de démonstration `novapay-demo`, qui n'existe pas en production (comportement documenté : il n'est déclaré qu'hors production) ; le partenaire réel utilise le mode pop-up, l'autre mode documenté.
- **Accessibilité** : modales, onglets et formulaires bien balisés ; points faibles : QA-03, QA-09, QA-10, QA-12.
- **Performance** : bloc JavaScript `engine` de 737 kB, chargé sur les pages biométriques.

---

## F. Problèmes de sécurité

### Vérifié, sans anomalie (ce qui ne vaut pas garantie)

- En-têtes : CSP stricte (`script-src 'self' 'wasm-unsafe-eval'`, `style-src 'self'`, `frame-ancestors 'self'`), HSTS, `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(self)`.
- `/api/admin/*`, `/backoffice/`, `/docs`, `/openapi.json` : 404 sur le port public. `/api/health` ne renvoie que `{"statut": ...}`.
- Préflight CORS depuis `https://evil.example` : 400, sans `Access-Control-Allow-Origin`.
- Jetons : `alg: none`, signature forgée et jeton malformé refusés par `/api/compte`, `/api/jetons/verifier` et `/api/verify-token`.
- Aucun secret (`JWT_SECRET`, `BACKOFFICE_ADMIN_TOKEN`, clé privée) dans les bundles du site ni de la pop-up ; sourcemaps absentes (404).
- Inscription et connexion : aucune image ni vecteur dans les requêtes observées (`/api/inscription/preparer` ne reçoit que le pseudo). Les requêtes porteuses de la preuve n'ont pas pu être observées (BLOCKED).
- Session FaceIN : jeton en `sessionStorage`, pas de `localStorage`, aucun jeton dans une adresse.
- Partenaire : jeton transmis par `postMessage` vers les origines déclarées, puis dans le corps d'un `POST` ; `state` serveur vérifié ; origine et source du message vérifiées ; aucun accès à la caméra.

### Vulnérabilités ou défauts confirmés

- **QA-01** : donnée de partenaire non normalisée ; rend une intégration inopérante (pas de fuite de jeton, le défaut est du côté refus).
- **QA-02** : indicateur public de consensus Merkle trompeur : une divergence ou une absence des nœuds ne serait pas visible par cette route.
- **QA-08** : messages d'erreur trop détaillés.

### Pistes à investiguer (non confirmées)

- **Nonces pour des comptes inexistants** : `GET /api/nonce/{n'importe quoi}` crée un nonce en mémoire d'un nœud pendant 120 s. La limite est de 30 requêtes par minute et par IP, en mémoire par instance d'API : à vérifier sous charge répartie sur plusieurs IP.
- **Divulgation du nombre de comptes** : `/api/merkle/consensus` publie `nb_feuilles_reference` (14 engagements actifs au moment de l'audit).
- **Absence de CSP sur le site partenaire** : le jeton FaceIN transite par le JavaScript de la page `/facein/` du partenaire ; une faille XSS chez lui exposerait le jeton pendant sa durée de vie (1 h). Recommandation à transmettre au partenaire.
- **Mode pop-up sans `etat` côté FaceIN** : la liaison entre la demande et la réponse repose sur `event.source` et le `state` serveur du partenaire, ce qui est correct ici ; à documenter comme exigence pour tout partenaire utilisant le SDK.
- **Rejeu de nonce, preuve d'un autre partenaire, jeton révoqué** : couverts par les tests automatisés, non rejoués en production faute de session.

---

## G. Recommandations

| Priorité | Action | Bugs |
|---|---|---|
| P1 | Corriger l'origine de Maison Macaron en production, normaliser les origines à l'enregistrement et migrer les données existantes | QA-01 |
| P1 | Rejouer le parcours complet avec un humain : inscription d'un compte jetable, connexion FaceIN, connexion Maison Macaron, Mon espace, révocation, déconnexion, puis suppression du compte jetable | BLOCKED |
| P1 | Lancer `scripts/e2e_authentication.py` et la suite PostgreSQL réelle sur une pile isolée | Couverture |
| P2 | Rendre `/api/merkle/consensus` fidèle aux trois nœuds | QA-02 |
| P2 | Ouvrir la pop-up partenaire sur Connexion et afficher les refus de partenaire dans tous les onglets | QA-04, QA-06 |
| P2 | Menu mobile : Échap et focus contenu | QA-03 |
| P3 | Supprimer le `<style>` en ligne et étendre le test CSP | QA-05 |
| P3 | Page 404 du site, messages 422 génériques en production | QA-07, QA-08 |
| P3 | Accessibilité : `h1` par onglet, lien d'évitement, état d'erreur du consentement, cibles du pied de page | QA-09, QA-10, QA-12 |
| P3 | Fiabiliser les tests sous Windows et leur isolation | QA-11 |

---

## H. Conclusion

| Niveau | Verdict | Justification |
|---|---|---|
| Prêt pour une démonstration | **Oui, sous réserve** | Le site, la démo simulée et les refus de sécurité fonctionnent. Il faut corriger QA-04 (pop-up sur Inscription) avant de montrer l'intégration Maison Macaron, et rejouer une fois le parcours biométrique réel avant la séance, puisqu'il n'a pas été exécuté pendant cet audit. |
| Prêt pour une recette fonctionnelle | **Non, pas encore** | Les parcours critiques (inscription, connexion, espace, retour partenaire, révocation, suppression) restent BLOCKED. QA-01 et QA-02 doivent être corrigés, puis la recette rejouée avec un testeur humain et un compte jetable. |
| Prêt pour une mise en production | **Non** | En plus des points ci-dessus : suite PostgreSQL réelle et preuves Groth16 réelles non exécutées dans cet audit, indicateur de consensus public trompeur, et prérequis de production propres au projet (CA de production, cérémonie Groth16 publique, voir la section 12 du README) hors du périmètre testé. |

Cet audit ne valide pas la sécurité de FaceIN : il constate qu'aucune faille n'a été trouvée dans les contrôles non destructifs effectués, et il signale les points qui n'ont pas pu être vérifiés.
