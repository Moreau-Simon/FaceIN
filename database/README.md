# PostgreSQL haute disponibilité

Le profil Docker Compose démarre trois instances PostgreSQL 16 gérées par
Patroni, un quorum etcd de trois membres et HAProxy. Les trois instances ont
des volumes distincts ; Patroni élit le primaire et réplique ses données.

## Démarrage

À la racine du dépôt, créez le fichier `.env` à partir de `.env.example`, puis
remplacez les trois secrets PostgreSQL (`POSTGRES_PASSWORD`,
`REPLICATION_PASSWORD`, `APP_DB_PASSWORD`) par des valeurs fortes et différentes.
Le Compose complet démarre également NGINX : installez d'abord son certificat
HTTPS comme décrit dans [nginx/README.md](../nginx/README.md).

```powershell
Copy-Item .env.example .env
docker compose up --build -d
docker compose ps
```

HAProxy expose, sur le réseau Docker interne `reseau-base-client` uniquement :

- `haproxy:5000` : connexions d'écriture vers le primaire (`GET /primary`).
- `haproxy:5001` : connexions de lecture vers les réplicas (`GET /replica`).
- `haproxy:7000` : statistiques HAProxy, lues par la passerelle de supervision.

Aucun de ces ports n'est publié sur l'hôte : les réseaux de la stack sont
internes. Pour une session SQL d'administration, passer par un conteneur
(`docker compose exec pg-1 psql -U facein_user -d facein`, avec la valeur de
`POSTGRES_USER`).

L'API FaceIN tourne sur deux instances internes derrière un HAProxy HTTP,
lui-même accessible uniquement par NGINX. Les routes et certificats HTTPS
sont décrits dans [nginx/README.md](../nginx/README.md). HAProxy contrôle
`/api/health/live` (le processus répond) et conserve l'adresse client
transmise par NGINX. L'affinité par adresse IP conserve un même client sur la même instance tant qu'elle est
saine. Les deux instances partagent PostgreSQL, les secrets `.env` et les
certificats mTLS.

Les ports PostgreSQL et etcd ne sont pas publiés sur l'hôte.
Les réseaux Docker sont segmentés : les API ne partagent pas le réseau etcd,
et les connexions base de données passent par HAProxy. Voir la matrice des
réseaux dans [nginx/README.md](../nginx/README.md).

Pour le profil production, utilisez
`docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d`.
Les ports PostgreSQL 5000/5001 et le port de statistiques 7000 restent
internes au réseau Docker ; la supervision les lit au travers de la passerelle
`monitoring-readonly-proxy` (`127.0.0.1:18111`). Tous les secrets
et chemins de certificats requis doivent être fournis dans `.env`.

## Rôles PostgreSQL

| Rôle | Usage | Privilèges |
|---|---|---|
| `POSTGRES_USER` (`facein_user`) | Patroni et administration | superutilisateur |
| `OWNER_DB_USER` (`facein_owner`) | propriétaire de la base, du schéma et des tables ; les migrations s'exécutent sous ce rôle | sans connexion (`NOLOGIN`) |
| `APP_DB_USER` (`facein_app`) | API FaceIN (`DATABASE_URL`) | `SELECT`, `INSERT`, `UPDATE`, `DELETE` sur les tables ; aucun DDL (ni `CREATE`, ni `ALTER`, ni `DROP`) |
| `replicator` | réplication Patroni | `REPLICATION` |
| `zabbix_monitor` | supervision | `pg_monitor`, lecture seule |

Sur un nouveau volume, `patroni/post_bootstrap.sh` crée les deux rôles,
exécute `01_schema.sql` sous `facein_owner`, puis accorde à `facein_app` ses
droits sur les données (migration `009`). L'API ne crée ni ne modifie aucune
table : si une table manque, elle journalise au démarrage « Schéma PostgreSQL
incomplet » et il faut appliquer les migrations.

## Migrations

`01_schema.sql` décrit le schéma complet ; il n'est exécuté qu'à la création
d'un volume et enregistre toutes les versions dans `schema_migrations`.
`migrations/NNN_nom.sql` fait évoluer un volume existant : le fichier porte le
nom exact de sa version.

| Version | Contenu |
|---|---|
| `001_initial_schema` | schéma initial (`01_schema.sql`) |
| `002_cles_webauthn` | clés d'accès (passkeys) |
| `003_partenaires` | sites partenaires |
| `004_utilisateur_email` | e-mail déclaré du compte |
| `005_backoffice_auth_events` | journal des authentifications du backoffice |
| `006_role_applicatif` | rôle `facein_app` distinct du superutilisateur |
| `007_origines_demo_8443` | origines de la démo partenaire sur le port 8443 |
| `008_tokens_revoques` | jetons révoqués |
| `009_roles_proprietaire_application` | rôle propriétaire `facein_owner` ; `facein_app` limité aux données |
| `010_consentements_tables_inutilisees` | consentement horodaté ; suppression des tables jamais utilisées |
| `011_racines_merkle_contraintes` | racine de Merkle en hexadécimal minuscule ; nombre de feuilles positif ou nul |

### Mettre à jour un volume existant

La commande `facein-migrer`, incluse dans l'image PostgreSQL, applique dans
l'ordre les migrations absentes de `schema_migrations` et ignore les autres.
Elle s'exécute sur le primaire et s'arrête sur un réplica. Ajoutez d'abord à
`.env` les variables manquantes (`APP_DB_PASSWORD`, éventuellement
`OWNER_DB_USER`), puis :

```powershell
docker compose build pg-1 pg-2 pg-3
docker compose up -d pg-1 pg-2 pg-3
docker compose exec pg-1 patronictl -c /tmp/patroni.yml list   # repérer le Leader
docker compose exec pg-1 facein-migrer --liste                  # remplacer pg-1 par le Leader
docker compose exec pg-1 facein-migrer
docker compose up -d --force-recreate api api-2
```

Les variables (`POSTGRES_*`, `APP_DB_*`, `OWNER_DB_USER`) sont lues dans
l'environnement du conteneur, donc dans `.env` : aucun mot de passe à taper.
Une migration marquée `facein-migration: superutilisateur` (création de rôles,
transfert de propriété) s'exécute sous le superutilisateur ; les autres sous
le propriétaire actuel du schéma `public`, pour que les objets créés lui
appartiennent. La commande vérifie que chaque version s'est enregistrée et
s'arrête à la première erreur ; chaque fichier est transactionnel et peut
être relancé.

La migration `010` supprime les tables `sessions`, `appareils_connus`,
`patterns_utilisateur` et `tokens_par_service`, que l'application n'a jamais
utilisées. Sauvegardez le volume avant de l'appliquer si elles contiennent des
données que vous voulez garder.

La migration `011` ne modifie aucune ligne. Si `racines_merkle` contient une
racine invalide (autre chose que 64 caractères hexadécimaux minuscules) ou un
nombre de feuilles négatif, elle s'arrête sans rien changer ; son message
donne la requête qui liste les lignes en cause.

## Durées de conservation

| Donnée | Durée | Réglage |
|---|---|---|
| Événements d'authentification (`evenements_authentification`) | 90 jours | `FACEIN_RETENTION_EVENEMENTS_JOURS` |
| Nonces et jetons révoqués expirés | supprimés à expiration | — |
| Révocations sur les nœuds (empreinte seule, sans l'engagement) | 90 jours | `ENGAGEMENTS_RETENTION_REVOCATION_JOURS` |

L'API purge ces données au démarrage puis toutes les heures
(`FACEIN_PURGE_INTERVALLE_SECONDES`, `0` désactive la boucle) ; un
administrateur peut lancer la purge avec `POST /api/admin/retention/purge`.
La suppression d'un compte efface aussi ses consentements (clé étrangère
`ON DELETE CASCADE`).

## Contrôle de bascule

```powershell
docker compose exec pg-1 patronictl -c /tmp/patroni.yml list
# Remplacer pg-1 par le nœud indiqué comme Leader
docker compose stop pg-1
docker compose ps
```

Patroni promeut un réplica après détection de la panne ; HAProxy redirige les
nouvelles connexions vers le nouveau primaire. Redémarrez ensuite l'instance
arrêtée en remplaçant `pg-1` par le nom du nœud arrêté.

Cette configuration mono-hôte permet de tester la bascule des conteneurs,
mais ne protège pas contre la panne de l'hôte Docker. Une haute disponibilité
matérielle exige de répartir les membres PostgreSQL et etcd sur des hôtes
distincts et d'adapter leurs adresses réseau.

Les volumes `pg_*_data` contiennent les données persistantes. Ne les supprimez
pas lors d'une opération de maintenance sans sauvegarde vérifiée.
Si vous utilisiez l'ancien service PostgreSQL `db`, son volume `postgres_data`
n'est pas migré automatiquement vers le nouveau cluster : sauvegardez et
restaurez ces données explicitement avant de basculer une instance existante.

Le HAProxy HTTP est un point de défaillance unique : cette configuration
redonde l'API, pas le proxy frontal lui-même. De plus, le limiteur de débit de
l'API est en mémoire par instance ; son état n'est pas partagé et il est perdu
si une instance redémarre ou si un client bascule vers l'autre.
