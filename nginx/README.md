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

NGINX attend un certificat PEM avec sa chaîne et une clé privée PEM. Par défaut,
ils sont lus dans `certs/nginx/fullchain.pem` et `certs/nginx/privkey.pem`. Ils
ne doivent jamais être ajoutés à Git : le répertoire `certs/` est ignoré.

Les chemins hôte sont configurables dans `.env` :

```dotenv
NGINX_TLS_CERT_HOST_PATH=./certs/nginx/fullchain.pem
NGINX_TLS_KEY_HOST_PATH=./certs/nginx/privkey.pem
```

### CA racine dédiée (environnement interne)

Le script `scripts/creation_cert_nginx.sh` (ou `scripts/creation_cert_nginx.ps1`)
génère une CA racine auto-signée réservée à NGINX et un certificat serveur
`CN=nginx` / `SAN=DNS:nginx,DNS:localhost`. `localhost` est nécessaire au nom
TLS attendu par défaut par le collecteur Zabbix :

```text
certs/nginx/ca.key        clé privée de la CA (à conserver hors ligne)
certs/nginx/ca.crt        CA racine (magasin de confiance du collecteur)
certs/nginx/nginx.crt     certificat serveur
certs/nginx/fullchain.pem certificat serveur + CA, monté dans NGINX
certs/nginx/privkey.pem   clé privée du serveur, montée dans NGINX
```

```powershell
.\scripts\creation_cert_nginx.ps1
```

```bash
bash scripts/creation_cert_nginx.sh
```

Le générateur refuse d'écraser une CA ou une clé existante. Pour les remplacer
volontairement (ce qui invalide les certificats signés par l'ancienne CA), utiliser
`.\scripts\creation_cert_nginx.ps1 -Force` ou `bash scripts/creation_cert_nginx.sh --force`.
La clé de CA (`ca.key`) doit rester hors ligne ; les clés privées ne doivent pas
être commitées.

Le collecteur Zabbix doit alors pointer vers la CA racine, pas vers le certificat
serveur : `FACEIN_NGINX_CA=/opt/facein/certs/nginx/ca.crt`. Par défaut,
`FACEIN_NGINX_SERVER_NAME=localhost`, inclus dans le SAN. Pour employer un autre
nom, modifier `server_name` / `$serverName` dans le générateur et configurer le
collecteur avec le même nom ; le SAN `localhost` restera également présent.

Ne régénérez pas la CA à chaque déploiement : tous les clients qui lui font
confiance devraient être mis à jour. Sauvegardez `certs/nginx/ca.key` dans un
emplacement protégé et assurez-vous que l'utilisateur Zabbix peut lire les certificats
publics et traverser leurs répertoires parents, et que le conteneur NGINX peut lire
`privkey.pem`. Le générateur Bash règle les droits de traversée des dossiers et protège
les clés par des permissions restreintes.

### CA publique (service exposé)

Pour un domaine public, fournissez un certificat émis par une CA publique et
laissez `FACEIN_NGINX_CA` vide afin que le collecteur utilise le trust store
système. Configurez `WEBAUTHN_RP_ID` et `WEBAUTHN_ORIGINS` pour ce nom. Aucun
certificat public n'est généré par le dépôt.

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

En production, seuls les ports `80` et `443` de NGINX sont publiés sur toutes
les interfaces de l'hôte. Les ports de collecte nécessaires à l'agent natif
(notamment `18080`, `18404`, `18000/18001`, `5000/5001`, `7000`, `12379-12381`,
`15051-15053`, `19101-19103` et `2375`) restent liés à `127.0.0.1` ; `8000`
et `3000` ne sont pas publiés. NGINX écrase les en-têtes proxy entrants pour
transmettre l'adresse du client ; HAProxy API conserve cette adresse et
l'utilise pour l'affinité des instances. Les réponses 4xx/5xx de l'API sont
transmises sans réécriture. La taille maximale d'une requête est de 10 Mo et
les timeouts API sont de 180 secondes.

## Segmentation des réseaux Docker

Les réseaux privés sont déclarés `internal: true`. Le réseau d'entrée et les
réseaux `reseau-pub-*` ne sont pas internes : ils permettent la publication des
ports liés au loopback, en reprenant les mêmes groupes de services que leurs
réseaux privés correspondants. Il n'existe pas de réseau de collecte commun à
toute la stack.

| Réseau | Services connectés | Flux permis |
| --- | --- | --- |
| `reseau-entree` | NGINX, `haproxy-api`, `client_api` | NGINX vers le proxy API et la pop-up |
| `reseau-api` | `haproxy-api`, `api`, `api-2` | Proxy HTTP vers les deux instances API |
| `reseau-noeuds` | `api`, `api-2`, `node-a`, `node-b`, `node-c` | API vers les nœuds gRPC et réplication entre nœuds |
| `reseau-base-client` | `api`, `api-2`, HAProxy PostgreSQL | API vers le point d'accès PostgreSQL |
| `reseau-postgres` | HAProxy PostgreSQL, `pg-1`, `pg-2`, `pg-3` | Proxy vers les bases et réplication Patroni |
| `reseau-patroni` | `pg-1`, `pg-2`, `pg-3`, `etcd-1`, `etcd-2`, `etcd-3` | Patroni vers etcd et quorum etcd |
| `reseau-pub-noeuds` | `api`, `api-2`, `node-a/b/c` | Publication loopback, groupe API et nœuds |
| `reseau-pub-postgres` | `haproxy`, `pg-1/2/3` | Publication loopback, groupe PostgreSQL |
| `reseau-pub-patroni` | `pg-1/2/3`, `etcd-1/2/3` | Publication loopback, groupe Patroni/etcd |
| `reseau-pub-docker` | `docker-proxy` | Publication loopback isolée du proxy Docker |
| `reseau-supervision` | `docker-proxy` (overlay de supervision) | Réseau interne dédié au proxy Docker |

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

Cette commande ajoute automatiquement le service de supervision Zabbix
(`docker-proxy`, via `extends`) et exige `MONITORING_DB_PASSWORD`.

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
Dans `docker compose ps` en production, seuls les ports 80/443 de NGINX sont
publiés sur toutes les interfaces ; les ports de collecte publiés sont liés à
`127.0.0.1`. `client_api` reste sans publication hôte ; le port applicatif
`8000` de HAProxy API est interne, mais son port de statistiques `8404` est
publié sur `127.0.0.1:18404`. Les ports `18000/18001` des API sont eux aussi
publiés sur le loopback.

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
