# Point d'entrée NGINX

NGINX est l'unique point d'entrée HTTP/HTTPS publié par Compose. Il redirige
HTTP vers HTTPS, sert une page d'accueil statique indépendante de React,
transmet `/popup/` au service existant `client_api` et `/api/` au HAProxy API
interne.

La page servie à la racine se trouve dans `nginx/static/` et est montée en
lecture seule dans le conteneur. Elle ne nécessite ni Node.js ni build React.
Le site React de `frontend/` reste séparé : ses modules
`frontend/src/lib/facein/` étant absents, son build échoue et il n'est pas
utilisé par NGINX. La pop-up FaceIN reste accessible à
`https://<hôte>/popup/`.

## Certificats HTTPS

NGINX attend un certificat PEM avec sa chaîne complète et une clé privée PEM.
Par défaut, placez-les dans `certs/nginx/fullchain.pem` et
`certs/nginx/privkey.pem`. Ils ne doivent jamais être ajoutés à Git. Le
répertoire `certs/` est ignoré par Git.

Les chemins hôte sont configurables dans `.env` :

```dotenv
NGINX_TLS_CERT_HOST_PATH=./certs/nginx/fullchain.pem
NGINX_TLS_KEY_HOST_PATH=./certs/nginx/privkey.pem
```

Remplacez-les par les chemins absolus ou relatifs vers vos certificats
existants. Ne démarrez pas le service avant d'avoir installé un certificat
valide correspondant au nom DNS utilisé. Configurez également
`WEBAUTHN_RP_ID` et `WEBAUTHN_ORIGINS` pour ce nom. Aucun certificat de
production n'est généré par le dépôt.

## Ports et routage

| Port / chemin | Usage |
| --- | --- |
| `80` | Redirection permanente vers HTTPS |
| `443` | HTTPS, page statique, pop-up et API |
| `/` | Page d'accueil statique servie par NGINX |
| `/api/` | HAProxy API interne sur `haproxy-api:8000` |
| `/popup/` | Service existant `client_api:3000` |
| `/demo/` | Site partenaire de démonstration (`partner-demo/`), servi par NGINX |
| `8080/healthz` | Healthcheck interne du conteneur NGINX, non publié |

Les ports 8000, 3000, 5000 et 5001 ne sont pas publiés en production. Le port
de statistiques PostgreSQL `7000` reste limité à localhost. NGINX écrase les
en-têtes proxy entrants pour transmettre l'adresse du client ; HAProxy API
conserve cette adresse et utilise celle-ci pour l'affinité des instances.
Les réponses 4xx/5xx de l'API sont transmises sans réécriture. La taille
maximale d'une requête est de 10 Mo et les timeouts API sont de 180 secondes.

## Segmentation des réseaux Docker

Les services ne partagent plus un réseau global. Les réseaux privés sont
déclarés `internal: true` ; seul le réseau d'entrée n'est pas marqué interne
pour permettre la publication des ports NGINX.

| Réseau | Services connectés | Flux permis |
| --- | --- | --- |
| `reseau-entree` | NGINX, `haproxy-api`, `client_api` | NGINX vers le proxy API et la pop-up |
| `reseau-api` | `haproxy-api`, `api`, `api-2` | Proxy HTTP vers les deux instances API |
| `reseau-noeuds` | `api`, `api-2`, `node-a`, `node-b`, `node-c` | API vers les nœuds gRPC et réplication entre nœuds |
| `reseau-base-client` | `api`, `api-2`, HAProxy PostgreSQL | API vers le point d'accès PostgreSQL |
| `reseau-postgres` | HAProxy PostgreSQL, `pg-1`, `pg-2`, `pg-3` | Proxy vers les bases et réplication Patroni |
| `reseau-patroni` | `pg-1`, `pg-2`, `pg-3`, `etcd-1`, `etcd-2`, `etcd-3` | Patroni vers etcd et quorum etcd |

Ainsi, NGINX n'a pas d'accès réseau direct à PostgreSQL, etcd ni aux nœuds
gRPC. Les API n'accèdent à PostgreSQL qu'au travers de son HAProxy.

## Démarrage et vérification

Créez `.env` depuis `.env.example`, renseignez les secrets, les paramètres
WebAuthn et les chemins de certificats, puis démarrez :

```powershell
Copy-Item .env.example .env
docker compose up --build -d
docker compose ps
```

Pour la publication de production sur les interfaces réseau, utilisez :

```powershell
docker compose -f docker-compose.yml -f docker-compose.prod.yml up --build -d
```

Contrôles :

```powershell
docker compose exec nginx nginx -t
docker compose logs nginx haproxy-api
curl.exe -I http://localhost/api/health
curl.exe -k https://localhost/api/health
docker compose port nginx 80
docker compose port nginx 443
docker compose ps
```

La première commande `curl` doit recevoir une redirection vers HTTPS. Le
second appel utilise `-k` uniquement pour un certificat local non approuvé ;
ne l'utilisez pas pour valider la confiance d'un certificat de production.
Dans `docker compose ps`, seuls les ports 80/443 de NGINX doivent avoir une
publication hôte ; `haproxy-api`, `client_api` et les deux API restent internes.

Arrêt sans supprimer les données :

```powershell
docker compose down
```

Consultez les états et journaux avec `docker compose ps` et
`docker compose logs nginx haproxy-api api api-2 client_api`. N'utilisez pas
`down -v` pour un arrêt courant : cette commande supprime aussi les volumes
persistants.

## Limites

NGINX est une instance unique, donc un point de défaillance unique. La
redondance des API ne protège pas contre la panne de NGINX ou de l'hôte
Docker. Une haute disponibilité du point d'entrée nécessite plusieurs
instances NGINX et un répartiteur/VIP externe. Le frontend React n'est pas
servi : il reste en attente de ses modules source manquants. La page statique
d'accueil ne remplace pas ses fonctionnalités.
