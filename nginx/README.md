# Point d'entrée NGINX

NGINX est l'unique point d'entrée HTTP/HTTPS publié par Compose. Il redirige
HTTP vers HTTPS, sert le site React de `frontend/` à la racine, transmet
`/popup/` au service existant `client_api` et `/api/` au HAProxy API interne.

## Site React

L'image NGINX est construite par `nginx/Dockerfile` (contexte `./frontend`) en
deux étapes : `npm ci` puis `npm run build` (vérification TypeScript et build
Vite) dans une image Node, puis copie de `dist/` dans `/usr/share/nginx/html`.
Le build fait donc partie du déploiement : aucun Node.js n'est nécessaire sur
les VMs, et un build React en échec fait échouer la mise à jour.

```bash
docker compose up -d --build nginx   # recompile le site React et redémarre NGINX
```

`nginx.conf`, la démo partenaire et les certificats restent montés en lecture
seule : les modifier ne demande qu'un redémarrage de NGINX.

| Chemin | Contenu | Cache |
|---|---|---|
| `/`, `/connexion`, `/offres`, `/demonstration`… | pages du site React (`offres.html`…) | aucun |
| `/tarif.html`, `/comment-ca-marche.html`, `/integrer.html`, `/demo.html`, `/<page>.html`, `/<page>/` | redirection 301 vers l'adresse propre | - |
| `/assets/` | JS, CSS et polices Vite (noms avec empreinte) | 1 an |
| `/facein/` | modèles faciaux et circuit ZKP du site React | 1 h |
| `/demo`, `/demo/…` | redirection vers la démo partenaire `https://<hôte>:8443/demo/` | - |
| `/popup/` | pop-up FaceIN (`client_api`) | - |

`/demonstration` est la page « Démo » du site React : seuls `/demo` et `/demo/…`
sont redirigés vers la démo partenaire, servie sur une autre origine.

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
| `443` | HTTPS, site React, pop-up et API (public, Tailscale Funnel) |
| `/` | Page d'accueil statique servie par NGINX |
| `/api/` | HAProxy API interne sur `haproxy-api:8000` |
| `/popup/` | Service existant `client_api:3000` |
| `/backoffice/`, `/api/admin/` | **404 sur 443** ; servis uniquement sur `9443` (voir ci-dessous) |
| `9443` | Administration : backoffice et `/api/admin/`, publié sur `127.0.0.1` seulement |
| `/demo/` | Site partenaire de démonstration (`partner-demo/`), servi par NGINX |
| `8080/healthz` | Healthcheck interne du conteneur NGINX, non publié |

En production, seuls les ports `80` et `443` de NGINX sont publiés sur toutes
les interfaces de l'hôte (sur `127.0.0.1` en développement) ; le port
d'administration `9443` l'est uniquement sur `127.0.0.1`. Aucun port
applicatif, de base ou de statistiques n'est publié : la supervision passe par
`docker-proxy` (`127.0.0.1:2375`) et par la passerelle `monitoring-readonly-proxy`
(`127.0.0.1:18111`), qui collecte dans les réseaux Docker. NGINX écrase les en-têtes proxy entrants pour
transmettre l'adresse du client ; HAProxy API conserve cette adresse et
l'utilise pour l'affinité des instances. Les réponses 4xx/5xx de l'API sont
transmises sans réécriture. La taille maximale d'une requête est de 10 Mo et
les timeouts API sont de 180 secondes.

## Administration : port 9443, jamais public

Le backoffice (`/backoffice/`) et les routes `/api/admin/*` ne sont **pas**
servis sur le port public 443 (réponse 404) : NGINX les sert sur un port dédié,
`9443`, publié uniquement sur `127.0.0.1` de la VM (développement et
production ; `verifier_exposition.py` le contrôle en CI).

Ce choix tient à Tailscale Funnel : toutes les requêtes publiques arrivent à
NGINX depuis le proxy Tailscale local, si bien qu'un filtrage par adresse IP
(`allow`/`deny`) laisserait passer tout Internet. Funnel n'expose que ce qui
lui est explicitement confié (443) ; le port 9443 n'en fait pas partie.

Accès depuis un poste de l'équipe :

- **par le tailnet** (recommandé), sur la VM qui porte NGINX :

  ```bash
  sudo tailscale serve --bg --https=9443 https+insecure://127.0.0.1:9443
  tailscale serve status   # 9443 doit apparaître en « tailnet only », pas en Funnel
  ```

  puis ouvrir `https://<nom-de-la-vm>.<tailnet>.ts.net:9443/backoffice/`
  (`https+insecure` : Tailscale ne vérifie pas le certificat local de NGINX).
  `tailscale funnel status` ne doit lister que le port 443 ;

- **par un tunnel SSH** : `ssh -L 9443:127.0.0.1:9443 <vm1>`, puis
  `https://localhost:9443/backoffice/`.

Les routes `/api/admin/*` exigent toujours `BACKOFFICE_ADMIN_TOKEN`.

## Segmentation des réseaux Docker

Les réseaux privés sont déclarés `internal: true` : Docker ne publie aucun port
d'un conteneur relié uniquement à des réseaux internes. Seuls deux réseaux ne sont
pas internes : `reseau-public`, rejoint par NGINX seul pour publier 80/443, et
`reseau-supervision`, rejoint par les deux proxies de supervision publiés sur le
loopback. La passerelle de collecte rejoint les réseaux qu'elle supervise ; aucun
autre service n'est relié à un réseau non interne.

| Réseau | Services connectés | Flux permis |
| --- | --- | --- |
| `reseau-entree` | NGINX, `haproxy-api`, `client_api` | NGINX vers le proxy API et la pop-up |
| `reseau-api` | `haproxy-api`, `api`, `api-2` | Proxy HTTP vers les deux instances API |
| `reseau-noeuds` | `api`, `api-2`, `node-a`, `node-b`, `node-c` | API vers les nœuds gRPC et réplication entre nœuds |
| `reseau-base-client` | `api`, `api-2`, HAProxy PostgreSQL | API vers le point d'accès PostgreSQL |
| `reseau-postgres` | HAProxy PostgreSQL, `pg-1`, `pg-2`, `pg-3` | Proxy vers les bases et réplication Patroni |
| `reseau-patroni` | `pg-1`, `pg-2`, `pg-3`, `etcd-1`, `etcd-2`, `etcd-3` | Patroni vers etcd et quorum etcd |
| `reseau-public` (non interne) | NGINX | Publication de 80/443 |
| `reseau-supervision` (non interne) | `docker-proxy`, `monitoring-readonly-proxy` | Publication loopback des deux proxies (2375, 18111) |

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
publiés sur toutes les interfaces ; seuls `docker-proxy` (2375) et
`monitoring-readonly-proxy` (18111) sont publiés en plus, sur `127.0.0.1`.
`client_api`, HAProxy API (8000/8404), les API, les nœuds et la base ne
publient aucun port.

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
