# PostgreSQL haute disponibilité

Le profil Docker Compose démarre trois instances PostgreSQL 16 gérées par
Patroni, un quorum etcd de trois membres et HAProxy. Les trois instances ont
des volumes distincts ; Patroni élit le primaire et réplique ses données.

## Démarrage

À la racine du dépôt, créez le fichier `.env` à partir de `.env.example`, puis
remplacez les deux secrets PostgreSQL par des valeurs fortes et différentes.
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
(`docker compose exec pg-1 psql -U postgres`).

L'API FaceIN tourne sur deux instances internes derrière un HAProxy HTTP,
lui-même accessible uniquement par NGINX. Les routes et certificats HTTPS
sont décrits dans [nginx/README.md](../nginx/README.md). HAProxy contrôle
`/api/health` et conserve l'adresse client transmise par NGINX. L'affinité
par adresse IP conserve un même client sur la même instance tant qu'elle est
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
