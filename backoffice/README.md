# Backoffice FaceIN

L'interface est servie par l'API sur `/backoffice/`. Elle utilise les routes
`/api/admin/*` de la même origine et ne contient aucune donnée de démonstration.

NGINX ne sert ni `/backoffice/` ni `/api/admin/` sur le port public 443 : ils
sont accessibles uniquement sur le port d'administration `9443`, publié sur
`127.0.0.1` (`https://localhost:9443/backoffice/` en local ; sur les VM, via
`tailscale serve` ou un tunnel SSH, voir
[nginx/README.md](../nginx/README.md#administration--port-9443-jamais-public)).

## Accès

Définir `BACKOFFICE_ADMIN_TOKEN` dans l'environnement de l'API avant de la
démarrer. Avec Docker Compose, placer cette variable dans le fichier `.env` à
la racine du dépôt (générer un jeton avec `openssl rand -hex 32`). Laisser la
variable vide désactive les routes d'administration. Saisir le jeton dans le
formulaire du backoffice ; il reste uniquement en mémoire dans l'onglet du
navigateur. Une fois connecté, le formulaire laisse place à « Session
administrateur ouverte » et au bouton « Se déconnecter », qui efface le jeton,
la recherche et toutes les données affichées, et ferme les fenêtres ouvertes.
Le jeton est fixe côté API : il n'y a pas de session serveur à fermer, et le
changer impose de modifier `BACKOFFICE_ADMIN_TOKEN`.

Les routes acceptent le jeton avec `Authorization: Bearer <jeton>`. Utiliser
HTTPS hors d'un environnement local.

## Routes utilisées

| Méthode et route | Fonction |
|---|---|
| `GET /api/admin/overview` | Agrégats, utilisateurs, journal récent, disponibilité des nœuds et compteurs de nonces |
| `POST /api/admin/engagements/{user_id}/revoke` | Révocation propagée aux nœuds ; exige le quorum avant la mise à jour du stockage |
| `DELETE /api/admin/users/{user_id}` | Suppression du compte et de ses données (bouton « Supprimer », avec confirmation) ; un engagement encore actif est d'abord révoqué sur les nœuds, quorum obligatoire. Le pseudo et l'adresse e-mail sont libérés |
| `POST /api/admin/nonces/purge` | Suppression des métadonnées de nonces expirées |
| `GET /api/admin/partners` | Liste des sites partenaires, actifs ou non |
| `POST /api/admin/partners` | Ajout, modification ou réactivation d'un site partenaire |
| `DELETE /api/admin/partners/{identifiant}` | Désactivation, ou suppression avec `hard=true` |

## Vue d'ensemble

Toutes les statistiques sont calculées par la page à partir de
`GET /api/admin/overview` et `GET /api/admin/contact` : aucune route n'est
ajoutée. La page demande les 5 000 tentatives les plus récentes
(`audit_limit=5000`, le maximum accepté par l'API). Les compteurs par jour
des 7 derniers jours (`weeklyStats`) et le taux de réussite sur 7 jours sont
exacts ; les autres chiffres sont calculés sur ces 5 000 tentatives. Si elles
ne couvrent pas la période choisie, une note l'indique sous le graphique et
les colonnes incomplètes sont hachurées.

Chaque carte a son propre choix de période : 24 h, 7 jours, 30 jours ou
3 mois pour l'activité (graphique et bande de chiffres), 24 h, 7 jours ou
30 jours pour les motifs de refus et pour les comptes les plus refusés. Les
indicateurs du haut gardent leur période fixe (7 jours et 24 heures). Changer de période ne rappelle pas l'API. L'API supprime les
tentatives de plus de 90 jours (`FACEIN_RETENTION_EVENEMENTS_JOURS`) : la vue
sur 3 mois ne peut pas remonter au-delà.

| Élément | Contenu | Pourquoi c'est utile |
|---|---|---|
| État du service | Pastille « Action requise », « À surveiller » ou « Tout va bien », puis les alertes : quorum indisponible ou nœud hors ligne, aucune réussite sur 24 h ou au moins 50 % de refus (dès 5 tentatives), comptes refusés au moins 3 fois en une heure, messages non lus. Chaque alerte mène à l'onglet concerné. | Montre en 2 secondes ce qui demande une action. Les nonces expirés n'y figurent pas : l'API les purge automatiquement. |
| Comptes actifs | Nombre d'engagements actifs, part du total, nombre de révoqués. | Situe la base d'utilisateurs réellement utilisable. |
| Réussite des authentifications | Taux sur 7 jours (vert dès 80 %, orange dès 50 %, rouge en dessous), jauge, acceptées et refusées. | Tendance de la semaine, comptée exactement par le serveur. |
| Tentatives sur 24 heures | Nombre, taux de réussite, utilisateurs distincts, dernière réussite. | Révèle une panne actuelle que la vue sur 7 jours lisse. |
| Nœuds en ligne | Nœuds joignables sur 3, quorum (2 votes), latence moyenne. | Dit si les authentifications peuvent aboutir. |
| Activité | Barres empilées acceptées / refusées sur la période choisie : une par heure (24 h), par jour UTC (7 et 30 jours) ou par semaine (3 mois). Axe gradué, détail au survol ou au clavier (flèches), tableau « Voir le détail chiffré ». Dessous : utilisateurs authentifiés, part des comptes actifs utilisés, nouveaux engagements. | Situe un pic de refus dans le temps ; les utilisateurs authentifiés et la part des comptes utilisés mesurent l'usage réel. |
| Motifs de refus | Refus de la période choisie classés par motif, avec nombre et pourcentage. | Distingue un problème d'utilisation, une panne ou une attaque. |
| Comptes les plus refusés | Les 5 comptes les plus refusés sur la période, avec leur dernier motif et son ancienneté. | Désigne un utilisateur bloqué à aider, ou un compte visé par une usurpation. |
| Dernières tentatives | Quand, utilisateur, résultat, motif (catégorie et texte brut de l'API), nœud. | Contrôle rapide des derniers événements avant d'ouvrir le journal complet. |

Les refus sont classés d'après leur texte (`detail`) par la liste ordonnée
`MOTIFS_REFUS` de `admin.js` : la première expression qui correspond
l'emporte, sinon « Autre motif ». Un motif qui apparaît souvent en « Autre
motif » signale un texte de l'API à ajouter à cette liste.

L'API écrit « Compte révoqué » ou « Compte inexistant » (les refus plus
anciens portent « Engagement introuvable » dans les deux cas). La page précise
ce motif d'après le statut actuel du compte : « Compte révoqué », « Compte
supprimé ou inexistant » (absent de la base : compte supprimé ou nom jamais
inscrit) ou « Aucun engagement actif ». Un compte réactivé depuis le refus garde le
libellé « Compte inconnu ou révoqué ». Dans le classement et dans l'alerte des
refus répétés, un compte révoqué est signalé comme tel : un utilisateur révoqué
qui insiste est à prévenir, pas forcément une usurpation.

Le journal ne contient que les tentatives envoyées à l'API. Un échec détecté
dans le navigateur (aucun visage détecté, défis de vie non réussis) n'envoie
rien : il n'apparaît ni dans les refus ni dans les taux. Seule trace indirecte,
le nonce demandé au début de la tentative n'est jamais consommé et finit parmi
les nonces expirés (onglet Nœuds & Maintenance).

L'onglet Utilisateurs affiche la dernière connexion réussie de chaque compte
(parmi les 5 000 tentatives récentes) : elle repère les comptes inutilisés, ou
confirme qu'un utilisateur aidé arrive à se connecter. La répartition des votes
par nœud et le résumé des nonces sont dans l'onglet Nœuds & Maintenance.

## Journal d'audit

L'onglet Journal se filtre par période (dernière heure, 24 heures, 7 jours,
30 jours, 3 mois), résultat, motif de refus et nœud, en plus de la recherche
en haut de page. Les périodes ont les mêmes bornes que le graphique de la vue
d'ensemble : les nombres concordent. Les lignes s'affichent par 200, avec
« Afficher plus » pour la suite.

Le journal s'ouvre déjà filtré depuis la vue d'ensemble :

- alertes de refus sur 24 heures : refus des dernières 24 heures ;
- alerte des refus répétés : historique du compte s'il est seul, sinon refus
  de la dernière heure ;
- motif de la carte « Motifs de refus » : refus de ce motif sur la période
  choisie dans la carte ;
- « Voir tout le journal » : filtres réinitialisés.

## Sites partenaires

L'onglet « Sites partenaires » gère les sites autorisés à proposer « Se
connecter avec FaceIN ». Les changements s'appliquent immédiatement, sans
redéploiement.

- Nom affiché : montré dans la pop-up (« Maison Macaron vous demande de vous
  identifier avec FaceIN »).
- Identifiant : paramètre `?service=` de la pop-up et audience des jetons.
  La page en propose un à partir du nom ; il ne peut plus être modifié ensuite.
- Origines autorisées : seules origines qui reçoivent le jeton. La page les
  vérifie comme l'API (pas de chemin, de requête ni d'identifiants) et les
  écrit comme le navigateur les compare (`https://site.example:443` devient
  `https://site.example`). Au moins une origine est exigée : sans elle, la
  pop-up ne transmet le jeton à personne. Une origine en `http` hors de la
  machine locale est signalée.
- « Désactiver » coupe le site (pop-up et vérification des jetons, y compris
  ceux déjà émis) en gardant ses réglages ; « Réactiver » le rétablit.
  « Supprimer » l'efface du registre. Ces deux actions demandent une
  confirmation.

L'API remplace un site existant quand on enregistre le même identifiant :
la page refuse donc un ajout dont l'identifiant est déjà utilisé.

## Historique d'un utilisateur

Un clic sur le nom d'un utilisateur (onglet Utilisateurs, journal d'audit,
dernières tentatives, comptes les plus refusés) ou sur son bouton
« Historique » ouvre la fenêtre « Historique des connexions » :

- statut du compte et date de son engagement, ou « Compte supprimé ou
  inexistant » pour un nom absent de la base ;
- nombre de tentatives, taux de réussite, dernière réussite, dernier refus ;
- ses motifs de refus, classés comme dans la vue d'ensemble ;
- toutes ses tentatives, groupées par jour (heure locale), avec résultat,
  motif, texte brut de l'API et nœud, filtrables (toutes, acceptées, refusées).

L'historique est filtré dans les 5 000 tentatives les plus récentes du site,
sans appel supplémentaire à l'API : si le journal est plein, une note indique
jusqu'où il remonte. Les tentatives d'un compte supprimé (« Compte supprimé »)
ne sont pas cliquables, car l'API leur donne à toutes le même libellé.

## Actualisation

Une fois connecté, le backoffice redemande les données à l'API toutes les
30 secondes : un compte créé, révoqué ou supprimé, une nouvelle tentative de
connexion ou un message apparaît sans cliquer sur « Actualiser ». L'onglet
ouvert, la recherche, les filtres du journal et les périodes choisies sont
conservés. Ce rafraîchissement est toujours actif ; le bouton « Actualiser »
permet de ne pas attendre les 30 secondes.

Le résultat d'une révocation ou d'une suppression de compte s'affiche
seulement dans l'onglet « Utilisateurs & Engagements », au-dessus du tableau.
Une actualisation automatique le garde ; « Actualiser » l'efface.

L'actualisation attend tant qu'elle gênerait : onglet du navigateur en
arrière-plan (elle reprend dès son retour), fenêtre ouverte (historique,
formulaire, confirmation), révocation, suppression ou action sur un site
partenaire en cours, liste déroulante ouverte. Si l'API ne répond pas, les
dernières données restent affichées avec l'heure de leur mise à jour, et un
nouvel essai a lieu 30 secondes plus tard ; un jeton refusé déconnecte la
session. Chaque actualisation fait trois requêtes (aperçu, messages, sites
partenaires), loin de la limite de 120 requêtes par minute des routes
d'administration.

## Données affichées

- Utilisateurs et engagements : données de PostgreSQL, avec statut et date du
  dernier engagement.
- Journal et statistiques : résultats des appels d'authentification traités
  par l'API, avec votes gRPC lorsqu'ils sont disponibles. L'aperçu renvoie au
  plus 5 000 utilisateurs et les 5 000 tentatives les plus récentes.
- Nœuds : disponibilité et latence de connexion mesurées à l'actualisation ;
  le compteur correspond aux votes observés dans les événements enregistrés.
- Nonces : seuls des condensats SHA-256 sont conservés par l'API à des fins de
  comptage. Le nonce brut reste géré exclusivement par les nœuds. Le bouton de
  nettoyage supprime les métadonnées expirées, pas les nonces des nœuds.

Une révocation n'est confirmée dans l'interface qu'après atteinte du quorum
des nœuds et mise à jour du stockage API.

Le bouton « Révoquer » ouvre d'abord une fenêtre de confirmation ; « Annuler »
ou la touche Échap ne révoque rien. Une seule révocation peut être en cours :
les autres boutons sont désactivés jusqu'à la réponse. L'interface attend la
réponse 20 secondes, car l'API contacte les nœuds l'un après l'autre. Passé
ce délai, la révocation peut encore aboutir ou être annulée côté API : actualiser
pour connaître le statut réel.

Docker Compose configure PostgreSQL. Hors Compose, `STORE_BACKEND` vaut
`memory` par défaut : les données disparaissent au redémarrage tant que
`STORE_BACKEND=postgres` et `DATABASE_URL` ne sont pas configurés.
