# Backoffice FaceIN

L'interface est servie par l'API sur `/backoffice/`. Elle utilise les routes
`/api/admin/*` de la même origine et ne contient aucune donnée de démonstration.

## Accès

Définir `BACKOFFICE_ADMIN_TOKEN` dans l'environnement de l'API avant de la
démarrer. Avec Docker Compose, placer cette variable dans le fichier `.env` à
la racine du dépôt (générer un jeton avec `openssl rand -hex 32`). Laisser la
variable vide désactive les routes d'administration. Saisir le jeton dans le
formulaire du backoffice ; il reste uniquement en mémoire dans l'onglet du
navigateur.

Les routes acceptent le jeton avec `Authorization: Bearer <jeton>`. Utiliser
HTTPS hors d'un environnement local.

## Routes utilisées

| Méthode et route | Fonction |
|---|---|
| `GET /api/admin/overview` | Agrégats, utilisateurs, journal récent, disponibilité des nœuds et compteurs de nonces |
| `POST /api/admin/engagements/{user_id}/revoke` | Révocation propagée aux nœuds ; exige le quorum avant la mise à jour du stockage |
| `POST /api/admin/nonces/purge` | Suppression des métadonnées de nonces expirées |

## Données affichées

- Utilisateurs et engagements : données de PostgreSQL, avec statut et date du
  dernier engagement.
- Journal et statistiques : résultats des appels d'authentification traités
  par l'API, avec votes gRPC lorsqu'ils sont disponibles. L'aperçu renvoie au
  plus 5 000 utilisateurs et les 1 000 tentatives les plus récentes.
- Nœuds : disponibilité et latence de connexion mesurées à l'actualisation ;
  le compteur correspond aux votes observés dans les événements enregistrés.
- Nonces : seuls des condensats SHA-256 sont conservés par l'API à des fins de
  comptage. Le nonce brut reste géré exclusivement par les nœuds. Le bouton de
  nettoyage supprime les métadonnées expirées, pas les nonces des nœuds.

Une révocation n'est confirmée dans l'interface qu'après atteinte du quorum
des nœuds et mise à jour du stockage API.

Docker Compose configure PostgreSQL. Hors Compose, `STORE_BACKEND` vaut
`memory` par défaut : les données disparaissent au redémarrage tant que
`STORE_BACKEND=postgres` et `DATABASE_URL` ne sont pas configurés.
