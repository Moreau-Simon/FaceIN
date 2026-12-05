# Architecture de la supervision

## Cartographie de FaceIN (branche HA)

Relevée dans `docker-compose.yml`, les configurations et le code — aucun nom n'est supposé.

| Service Compose | Rôle | Port(s) internes | Réseaux | Santé existante |
|---|---|---|---|---|
| `nginx` | Point d'entrée HTTP(S) | 80, 443 (loopback en dev, toutes interfaces en prod) ; 8080 (stats, interne) | `reseau-entree`, `reseau-public` | `/healthz` sur 8080 |
| `haproxy-api` | Répartition entre `api` et `api-2` | 8000 ; 8404 (stats, interne) | `reseau-entree`, `reseau-api` | `GET /api/health/live` |
| `api`, `api-2` | API Gateway FastAPI | 8000 (interne) | `reseau-api`, `reseau-noeuds`, `reseau-base-client` | `GET /api/health` |
| `node-a/b/c` | Nœuds de vérification gRPC (mTLS) | 50051, 50052, 50053 ; 9101 (`/status`) | `reseau-noeuds` | `grpc.health.v1` (`healthcheck.py`) |
| `haproxy` | Entrée PostgreSQL (primaire 5000, réplicas 5001) | 5000, 5001 ; 7000 (stats) | `reseau-base-client`, `reseau-postgres` | page de statistiques |
| `pg-1/2/3` | PostgreSQL 16 + Patroni | 5432 ; 8008 (API REST interne, écritures authentifiées) | `reseau-postgres`, `reseau-patroni` | `GET :8008/health` |
| `etcd-1/2/3` | DCS de Patroni (quorum 2/3), authentification active | 2379, 2380 (internes) ; 2381 (`/health`, `/metrics`) | `reseau-patroni` | `etcdctl endpoint status` |
| `etcd-auth` | Active l'authentification etcd avant Patroni (une fois) | — | `reseau-patroni` | code retour 0 |
| `docker-proxy` | API Docker en lecture seule pour l'agent natif | 2375 (publié sur `127.0.0.1`) | `reseau-supervision` | Routes GET filtrées |
| `monitoring-readonly-proxy` | Passerelle de collecte : exécute `facein_check.py` dans les réseaux Docker | 8000 (publié sur `127.0.0.1:18111`) | `reseau-supervision`, `reseau-api`, `reseau-noeuds`, `reseau-patroni`, `reseau-base-client`, `reseau-entree` | `GET /collecte/<composant>`, `GET /nginx_status` |
| `client_api` | Pop-up FaceIN (statique) | 3000 | `reseau-entree` | — |

La passerelle de collecte rejoint plusieurs réseaux, mais elle ne détient aucun
droit d'écriture (audit R3) : etcd exige un compte (seul `patroni` peut écrire,
et seulement sous `/service/`), les méthodes d'écriture de l'API REST de Patroni
exigent `PATRONI_RESTAPI_PASSWORD`, et la supervision lit etcd sur son port de
métriques 2381, qui n'expose aucune clé. Limite restante : le trafic etcd et
Patroni reste en HTTP sur le réseau interne `reseau-patroni` (pas de TLS).

Tous les réseaux applicatifs sont internes (`internal: true`) : Docker ne publie aucun
port d'un conteneur relié uniquement à des réseaux internes. Deux réseaux ne le sont pas :
`reseau-public` (NGINX seul, pour publier 80/443) et `reseau-supervision` (les deux proxies,
publiés sur `127.0.0.1`). L'agent natif collecte `api`, `nodes`, `patroni`, `postgres`,
`etcd` et `haproxy` via `GET 127.0.0.1:18111/collecte/<composant>` ; `nginx`, `tls`,
`docker` et `host` sont collectés directement sur l'hôte. `scripts/verifier_exposition.py`
(exécuté par la CI) refuse toute autre publication.

Mécanismes métier supervisés, tels qu'ils existent dans le code :
- **Consensus** (`nodes/node/consensus/validation.py`) : le nœud qui reçoit
  `VerifierPreuve` coordonne, vote lui-même puis interroge ses pairs non hors ligne
  (`DemanderVote`) ; seuil = majorité des nœuds **configurés** (2 sur 3).
- **Heartbeats** (`nodes/node/main.py`) : toutes les 5 s vers chaque pair ; un pair passe
  `suspect` puis `offline` après 3 échecs.
- **Patroni** : leader élu via etcd ; HAProxy oriente le port 5000 vers `GET /primary`
  et le port 5001 vers `GET /replica`.

## Flux de collecte

```
Zabbix Server (VM2) ──(passif, 10050)──► Agent Zabbix natif (VM1)
                                          │ facein.check[<composant>] → facein_check.py
                                          ├─► passerelle 127.0.0.1:18111/collecte/<c>
                                          │   (api, nodes, patroni, postgres, etcd,
                                          │    haproxy : collecte faite dans Docker)
                                          ├─► NGINX 127.0.0.1:80/443 + /nginx_status
                                          │   relayé par la passerelle
                                          ├─► docker-proxy :2375 (GET filtré, loopback)
                                          └─► certificats publics selon FACEIN_CERT_GLOB
```

Chaque appel `facein.check[x]` renvoie un document JSON (item maître, texte). Le template
en tire des **items dépendants** (prétraitement JSONPath) et des **règles de découverte
dépendantes** (API, nœuds, membres Patroni et etcd, backends et serveurs HAProxy,
conteneurs, certificats, services TLS). Un seul appel par composant et par minute
(certificats : par heure) alimente toutes ses métriques.

## Choix techniques

- **Pas de Prometheus** : `/api/health`, l'état des nœuds, les API Patroni/etcd et les
  statistiques HAProxy fournissent déjà toutes les mesures utiles ; un exporteur ajouterait
  une dépendance sans gain pour Zabbix.
- **État publié par les nœuds** (`GET /status`, port 9101) plutôt qu'un certificat client
  pour l'agent : les nœuds n'identifient leurs clients mTLS que par la signature de la CA ;
  un certificat de supervision pourrait donc appeler toutes les RPC (votes, révocation).
  Le nœud fait lui-même son contrôle `grpc.health.v1` avec sa propre identité.
- **Quatre notions distinctes** pour chaque nœud : conteneur (`facein.docker.running`),
  transport (`facein.node.transport`, connexion TCP), service gRPC
  (`facein.node.grpc`, `grpc.health.v1`) et participation au consensus
  (`facein.node.participation_age`, vote reçu par un coordinateur).
- **Docker via un proxy filtrant** : l'agent natif ne reçoit jamais le socket Docker
  (équivalent root) ; le proxy n'autorise que trois routes GET et retire les variables
  d'environnement (qui contiennent les secrets de FaceIN). Son port hôte est lié à
  `127.0.0.1`, pas exposé sur les interfaces réseau.
- **Cohérence certificat/clé sans lire de clé** : le collecteur récupère le certificat
  réellement servi par NGINX (poignée de main TLS) et vérifie qu'il correspond au fichier :
  si le service le présente, il détient la clé correspondante. Les nœuds gRPC ne sont
  pas sondés en TLS générique car leur API exige un certificat client.

## Fichiers modifiés hors de `monitoring/`

| Fichier | Modification | Raison |
|---|---|---|
| `nodes/node/monitoring/etat.py` (nouveau), `nodes/node/main.py` | Serveur `GET /status` (lecture seule) et compteurs de consensus | Heartbeats, participation et consensus n'étaient visibles que dans les journaux |
| `api/main.py`, `api/models.py` | Champ `zkp_simulation` ajouté à `/api/health` | Distinguer un ZKP simulé d'une vérification réelle ; champ additionnel, compatible |
| `api/haproxy.cfg` | Frontend de statistiques sur 8404 (interne) | Erreurs 5xx, sessions et serveurs de l'API |
| `nginx/nginx.conf` | `stub_status` sur le port interne 8080, adresses privées uniquement | Connexions et requêtes NGINX |
| `database/patroni/post_bootstrap.sh` | Rôle `zabbix_monitor` (pg_monitor, lecture seule) si `MONITORING_DB_PASSWORD` | Métriques SQL sans compte d'application |
| `docker-compose.monitoring.yml` | Variables PostgreSQL, proxy Docker et passerelle Patroni/etcd ; les deux proxies sont repris par `docker-compose.prod.yml` (extends) | Le serveur et l'agent Zabbix sont gérés hors de Compose, mais la supervision fait partie du chemin de production |
| `scripts/creation_cert_nginx.sh` / `.ps1` (nouveaux) | CA racine dédiée NGINX et certificat serveur `CN=nginx` / `SAN=DNS:nginx,DNS:localhost` dans `certs/nginx/` ; refus d'écrasement par défaut | NGINX a sa propre chaîne de confiance, sans dépendre de la CA des nœuds ; `localhost` correspond au nom attendu par le collecteur |

## Limites connues

- Les métriques « hôte » (CPU, mémoire, disque) sont lues par l'agent natif sur VM1.
- Les services de collecte sont publiés sur le loopback de VM1 afin que l'agent natif
  les joigne sans rendre leurs ports accessibles depuis les autres machines.
- La participation au consensus n'est mesurée qu'à partir des décisions réelles : sans
  authentification, l'âge reste vide (aucune décision n'a eu lieu).
- Les compteurs des nœuds sont remis à zéro à chaque redémarrage du nœud.
