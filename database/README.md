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
| `APP_DB_USER` (`facein_app`) | API FaceIN (`DATABASE_URL`) | propriétaire de la base et de ses tables ; ni superutilisateur, ni création de bases ou de rôles |
| `replicator` | réplication Patroni | `REPLICATION` |
| `zabbix_monitor` | supervision | `pg_monitor`, lecture seule |

Sur un nouveau volume, `patroni/post_bootstrap.sh` crée `facein_app` et
exécute `01_schema.sql` sous ce rôle.

### Volume créé avant le rôle applicatif

L'API se connecte désormais avec `facein_app`. Sur un volume existant, ajoutez
`APP_DB_PASSWORD` à `.env`, puis appliquez la migration une fois sur le
primaire, **avant** de redémarrer l'API :

```powershell
docker compose exec pg-1 patronictl -c /tmp/patroni.yml list   # repérer le Leader
docker compose cp database/migrations/04_role_applicatif.sql pg-1:/tmp/04_role_applicatif.sql
docker compose exec pg-1 sh -c 'PGPASSWORD=$POSTGRES_PASSWORD psql -h 127.0.0.1 -U $POSTGRES_USER -d $POSTGRES_DB -v app_user=$APP_DB_USER -v app_password=$APP_DB_PASSWORD -f /tmp/04_role_applicatif.sql'
docker compose up -d --force-recreate api api-2
```

### Volume créé avant la table `tokens_revoques`

L'API ne crée plus de table à l'exécution : `tokens_revoques` (jetons révoqués)
fait partie de `01_schema.sql`. Sur un volume existant, l'API journalise au
démarrage « Schéma PostgreSQL incomplet ». Appliquez la migration une fois sur
le primaire, sous le rôle applicatif (propriétaire des tables) :

```powershell
docker compose cp database/migrations/06_tokens_revoques.sql pg-1:/tmp/06.sql
docker compose exec pg-1 sh -c 'PGPASSWORD=$APP_DB_PASSWORD psql -h 127.0.0.1 -U $APP_DB_USER -d $POSTGRES_DB -v ON_ERROR_STOP=1 -f /tmp/06.sql'
docker compose up -d --force-recreate api api-2
```

Les variables sont lues dans l'environnement du conteneur (donc dans `.env`) :
aucun mot de passe à taper. La connexion passe par `127.0.0.1` parce que le
socket local exige l'authentification `peer` (utilisateur système `postgres`),
qui refuse `facein_user`. Le fichier est copié dans le conteneur plutôt que
transmis par un pipe : Windows PowerShell 5.1 réencoderait les accents.

Le script est idempotent : il crée le rôle (ou met à jour son mot de passe) et
lui transfère la base, le schéma `public` et les objets applicatifs. Il échoue
sans rien modifier si `app_password` n'est pas fourni.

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
