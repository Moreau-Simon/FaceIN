# Architecture de la supervision

## Cartographie de FaceIN (branche HA)

Relevée dans `docker-compose.yml`, les configurations et le code — aucun nom n'est supposé.

| Service Compose | Rôle | Port(s) internes | Réseaux | Santé existante |
|---|---|---|---|---|
| `nginx` | Point d'entrée HTTP(S) | 80, 443 (publiés sur 127.0.0.1) ; 8080 interne | `reseau-entree` | `/healthz` sur 8080 |
| `haproxy-api` | Répartition entre `api` et `api-2` | 8000 ; 8404 (statistiques, interne) | `reseau-entree`, `reseau-api` | `GET /api/health` |
| `api`, `api-2` | API Gateway FastAPI | 8000 | `reseau-api`, `reseau-noeuds`, `reseau-base-client` | `GET /api/health` |
| `node-a/b/c` | Nœuds de vérification gRPC (mTLS) | 50051, 50052, 50053 ; 9101 (`/status`, interne) | `reseau-noeuds` | `grpc.health.v1` (`healthcheck.py`) |
| `haproxy` | Entrée PostgreSQL (primaire 5000, réplicas 5001) | 5000, 5001 ; 7000 (statistiques) | `reseau-base-client`, `reseau-postgres` | page de statistiques |
| `pg-1/2/3` | PostgreSQL 16 + Patroni | 5432 ; 8008 (API REST Patroni) | `reseau-postgres`, `reseau-patroni` | `GET :8008/health` |
| `etcd-1/2/3` | DCS de Patroni (quorum 2/3) | 2379, 2380 | `reseau-patroni` | `etcdctl endpoint health` |
| `client_api` | Pop-up FaceIN (statique) | 3000 | `reseau-entree` | — |

Réseaux internes (`internal: true`) : `reseau-api`, `reseau-noeuds`, `reseau-base-client`,
`reseau-postgres`, `reseau-patroni`. Seul `nginx` publie des ports (et `haproxy`, mais sur
des réseaux internes : voir « Limites »).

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
Zabbix Server ──(passif, 10050)──► zabbix-agent (Agent 2)
                                     │ facein.check[<composant>]  → facein_check.py
                                     ├─► api, api-2 :8000/api/health            (reseau-api)
                                     ├─► node-* :5005x (TCP, TLS) + :9101/status (reseau-noeuds)
                                     ├─► pg-* :8008/cluster, /history           (reseau-postgres)
                                     ├─► haproxy :5000 (SQL, rôle zabbix_monitor) et :7000/;csv
                                     ├─► etcd-* :2379/health, /metrics          (reseau-patroni)
                                     ├─► haproxy-api :8404/;csv, nginx :443 / :80 / :8080 (reseau-entree)
                                     ├─► docker-proxy :2375 (GET filtré)       (reseau-supervision)
                                     └─► /etc/facein/certs/*.crt (certificats publics, lecture seule)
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
- **Docker via un proxy filtrant** : l'agent ne reçoit jamais le socket Docker
  (équivalent root) ; le proxy n'autorise que trois routes GET et retire les variables
  d'environnement (qui contiennent les secrets de FaceIN).
- **Cohérence certificat/clé sans lire de clé** : le collecteur récupère le certificat
  réellement servi (NGINX et nœuds, poignée de main TLS) et vérifie qu'il correspond au
  fichier : si le service le présente, il détient la clé correspondante.

## Fichiers modifiés hors de `monitoring/`

| Fichier | Modification | Raison |
|---|---|---|
| `nodes/node/monitoring/etat.py` (nouveau), `nodes/node/main.py` | Serveur `GET /status` (lecture seule) et compteurs de consensus | Heartbeats, participation et consensus n'étaient visibles que dans les journaux |
| `api/main.py`, `api/models.py` | Champ `zkp_simulation` ajouté à `/api/health` | Distinguer un ZKP simulé d'une vérification réelle ; champ additionnel, compatible |
| `api/haproxy.cfg` | Frontend de statistiques sur 8404 (interne) | Erreurs 5xx, sessions et serveurs de l'API |
| `nginx/nginx.conf` | `stub_status` sur le port interne 8080, adresses privées uniquement | Connexions et requêtes NGINX |
| `database/patroni/post_bootstrap.sh` | Rôle `zabbix_monitor` (pg_monitor, lecture seule) si `MONITORING_DB_PASSWORD` | Métriques SQL sans compte d'application |
| `docker-compose.monitoring.yml` (nouveau) | Agent, proxy Docker, serveur Zabbix de test | Supervision séparée de la stack applicative |

## Limites connues

- Les métriques « hôte » (CPU, mémoire, disque) sont lues depuis le conteneur de l'agent :
  CPU et mémoire reflètent le noyau de l'hôte Docker (sous Docker Desktop, la machine
  virtuelle Linux), le disque est celui des données Docker.
- Les ports 5000, 5001 et 7000 de `haproxy` sont déclarés comme publiés mais ne sont pas
  joignables depuis l'hôte (Docker ignore la publication sur les réseaux `internal`) ;
  la supervision les interroge depuis le réseau Docker.
- La participation au consensus n'est mesurée qu'à partir des décisions réelles : sans
  authentification, l'âge reste vide (aucune décision n'a eu lieu).
- Les compteurs des nœuds sont remis à zéro à chaque redémarrage du nœud.
