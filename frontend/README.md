# FaceIN - frontend React

Application multipage en React et TypeScript, construite avec Vite. Les entrées HTML conservent les URLs statiques; aucun routeur serveur n’est nécessaire.

Les modules d’exécution FaceIN (`src/lib/facein/`) sont présents et permettent de compiler le parcours cloud conservé dans `src/features/connection/ConnectionPage.tsx`. La route publique `/connexion.html` reste volontairement une démonstration sans capture ni authentification ; `/espace.html` reste indisponible. Le parcours bout en bout doit être validé derrière HTTPS/NGINX et avec le réseau FaceIN.

## Lancer l’application

Prérequis : Node.js `^20.19.0` ou `>=22.12.0` et npm.

```bash
npm ci
npm run dev
```

Commandes de validation et de livraison :

```bash
npm run typecheck
npm run build
npm run preview
```

Pour le backlog restant, les limites du prototype et les étapes détaillées de récupération, consulte [le guide de reprise du frontend](./docs/FRONTEND_HANDOFF.md).

Pages servies (adresses sans extension ; chaque page correspond à une entrée HTML du même nom, déclarée dans `vite.config.ts` et `src/app/navigation.ts`) :

- `/` - accueil
- `/connexion` et `/inscription` - carte FaceIN intégrée (onglet Connexion ou Inscription)
- `/espace` - Mon espace (compte, déconnexion, suppression)
- `/fonctionnement` - explication du parcours
- `/integration` - guide et exemples d’intégration
- `/offres` - offres
- `/contact` - formulaire de contact (seule page qui le contient)
- `/demonstration` - démo interactive (`/demo` est réservé à la démo partenaire, port 8443)
- `/a-propos`, `/confidentialite`, `/conditions-generales`, `/mentions-legales`

En développement, Vite sert ces adresses (`cleanUrls` dans `vite.config.ts`) ; en production, NGINX. Les anciennes adresses (`/tarif.html`, `/comment-ca-marche.html`, `/integrer.html`, `/demo.html`, `*.html`) redirigent en 301.

Le parcours cloud conservé dans `src/features/connection/ConnectionPage.tsx` inclut les modules de capture, coffre local, test de vie, preuve Groth16 et API Gateway. Il n’est pas branché à la route multipage, qui reste une démonstration. La route `/api` est relative par défaut pour fonctionner derrière le reverse proxy HTTPS ; une URL différente peut être définie avec `VITE_FACEIN_API_URL`. Les origines partenaires doivent être explicitement autorisées avec `VITE_FACEIN_PARTNER_ORIGINS` (liste d’origines séparées par des virgules).

Pour tester la connexion, démarrer l’API de la branche `capture_camera_photo` (port 8000). Une autre adresse peut être fournie au build :

```bash
VITE_FACEIN_API_URL=https://api.exemple.fr/api npm run build
```

La caméra exige HTTPS ou `localhost`. Le guide d’intégration présente des exemples illustratifs non reliés à un SDK ou à un endpoint disponible dans ce dépôt. Les chiffres et tableaux d’interface sont également signalés comme illustratifs.

## Architecture du code

```text
src/
├── app/                  # composition, table des routes, URLs et navigation
├── inc/                  # morceaux communs à toutes les pages : head.html, Header, Footer, Layout
├── components/
│   ├── ui/               # composants réutilisables (BrandMark, Reveal, …)
│   └── visuals/          # illustrations SVG et aperçu interactif
├── features/
│   └── connection/       # parcours d’inscription / connexion
├── pages/                # accueil, fonctionnement, intégration, tarifs, espace client
├── lib/facein/           # dépendances d’exécution locales, ignorées par Git
└── main.tsx              # point d’entrée React
```

Toutes les pages partagent les mêmes morceaux, rangés dans `src/inc/` : le `<head>` commun (`head.html`, inséré dans chaque entrée HTML par le plugin `htmlIncludes` de `vite.config.ts` à la place de `<!-- inc:head (src/inc/head.html) -->`), l’en-tête (`Header.tsx`), le pied de page (`Footer.tsx`) et le gabarit qui les assemble (`Layout.tsx`). Chaque entrée HTML ne garde que son titre et sa description. La feuille `styles/site.css` porte le design system. Le modèle multipage est conservé : les treize entrées HTML sont compilées dans `dist/`. Les URLs internes et les libellés de navigation sont centralisés dans `src/app/navigation.ts`; la table des pages (titre + composant) dans `src/app/routes.ts`.

## Environnement OpenCode - Frontend Premium

Équipe d'agents IA pour concevoir des sites web modernes, premium, animés (et en 3D si pertinent) à partir d'une simple idée.

Contenu : **1 agent principal + 7 sous-agents**, **9 skills**, une configuration `opencode.json`, des documents de pilotage dans `docs/`.

## Prérequis
- [OpenCode](https://opencode.ai) installé (`opencode --version`).
- Node.js LTS et un gestionnaire de paquets (npm, pnpm ou yarn) pour les projets générés.
- Un fournisseur de modèle configuré dans OpenCode (`opencode auth login`).

## Installation

### Option A - Dans un projet (recommandé)
Décompresse l'archive à la racine de ton projet (ou d'un dossier vide) :
```bash
unzip opencode-frontend-premium.zip -d mon-site
cd mon-site
opencode
```
`frontend-lead` est l'agent par défaut (`default_agent` dans `opencode.json`).

### Option B - Globalement
Copie les agents et skills dans la configuration globale :
```bash
mkdir -p ~/.config/opencode/agents ~/.config/opencode/skills
cp -r .opencode/agents/* ~/.config/opencode/agents/
cp -r .opencode/skills/* ~/.config/opencode/skills/
```
Puis copie le contenu de `opencode.json` dans `~/.config/opencode/opencode.json` (fusionne si le fichier existe).

## Utilisation
Lance `opencode`, puis décris ton site :
> « Crée un site vitrine pour un studio de céramique : univers organique, animations au scroll, galerie immersive. »

L'agent suit les 9 phases de `docs/WORKFLOW.md`, délègue aux spécialistes, teste et documente. Il te demande ton accord uniquement avant : suppression irréversible importante, dépense/abonnement, publication/déploiement public, changement majeur de périmètre.

## Structure
```
.
├── opencode.json            # config : agent par défaut, instructions, permissions globales
├── AGENTS.md                # règles du projet (chargées automatiquement)
├── docs/
│   ├── PROJECT_BRIEF.md
│   ├── IMPLEMENTATION_PLAN.md
│   ├── DECISIONS.md
│   ├── QUALITY_REPORT.md
│   └── WORKFLOW.md
└── .opencode/
    ├── agents/              # 8 agents (format markdown + frontmatter)
    └── skills/<nom>/SKILL.md  # 9 skills
```

## Agents
| Agent | Mode | Rôle | Écriture |
|---|---|---|---|
| `frontend-lead` | primary | Orchestration, délégation, livraison | oui |
| `frontend-architect` | subagent | Stack et architecture | non |
| `ui-ux-designer` | subagent | Direction artistique, design system | docs seulement |
| `frontend-engineer` | subagent | Implémentation et tests | oui |
| `motion-specialist` | subagent | Animations avancées | oui |
| `webgl-specialist` | subagent | 3D / WebGL | oui |
| `qa-auditor` | subagent | Audit indépendant | `docs/QUALITY_REPORT.md` seulement |
| `frontend-researcher` | subagent | Recherche documentaire | non |

Les agents peuvent aussi être invoqués manuellement avec `@nom-de-l-agent`. Le lead est le seul à pouvoir déléguer (profondeur 1).

## Skills
| Skill | Chargé surtout par |
|---|---|
| `project-orchestrator` | frontend-lead |
| `discovery-and-planning` | frontend-lead |
| `frontend-architecture` | frontend-architect |
| `ui-ux-design-system` | ui-ux-designer |
| `frontend-implementation` | frontend-engineer |
| `advanced-web-animation` | motion-specialist |
| `webgl-experience` | webgl-specialist |
| `frontend-quality-and-performance` | qa-auditor, frontend-lead |
| `frontend-documentation` | frontend-lead |

Le skill « Frontend Architect » est nommé `frontend-architecture` pour ne pas être confondu avec l'agent `frontend-architect`.

## Sécurité et permissions
- Les commandes destructrices ou publiques (`rm -rf`, `git push`, `npm publish`, `vercel`, `netlify`, `wrangler`, `firebase deploy`…) demandent confirmation.
- `qa-auditor`, `frontend-architect` et `frontend-researcher` ne peuvent pas modifier le code.
- Adapte les motifs `bash` dans `.opencode/agents/*.md` à tes outils de déploiement.

## Personnalisation
- Modèle : ajoute `model: fournisseur/modèle` dans le frontmatter d'un agent, ou `"model"` dans `opencode.json`.
- Ajuste `temperature`, permissions et prompts directement dans `.opencode/agents/`.
- Les skills sont du Markdown : modifie-les sans redémarrage de configuration complexe (relance OpenCode si besoin).

## Dépannage
- Skill non trouvé : vérifie que `name` du frontmatter = nom du dossier et que le fichier s'appelle `SKILL.md` en majuscules.
- Agent absent : le fichier doit être dans `.opencode/agents/` et contenir `description`.
- Vérifie la compatibilité avec ta version : consulte https://opencode.ai/docs/agents, /skills, /permissions et /config.
