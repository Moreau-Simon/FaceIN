# Métriques

> Fichier généré par `monitoring/zabbix/templates/generate_template.py --doc` : ne pas modifier à la main.

Chaque item dépendant est extrait (JSONPath) du document de l'item maître `facein.check[<composant>]` produit par `facein_check.py`. Les valeurs absentes (`null`) sont ignorées plutôt que de rendre l'item non supporté.

## api

| Clé | Nom | Unité | Source |
|---|---|---|---|
| `facein.check[api]` | FaceIN : collecte api |  | `—` |
| `facein.api.collecte_ms` | FaceIN : durée de collecte api | ms | `$.collecte_ms` |
| `facein.api.collecte_ok` | FaceIN : collecte api réussie |  | `$.collecte_ok` |
| `facein.api.instances_total` | API : instances configurées |  | `$.instances_total` |
| `facein.api.instances_up` | API : instances qui répondent |  | `$.instances_up` |
| `facein.api.instances_en_ligne` | API : instances en ligne (statut en_ligne) |  | `$.instances_en_ligne` |
| `facein.api.stockage_ko` | API : instances sans stockage |  | `$.stockage_ko` |
| `facein.api.zkp_ko` | API : instances sans vérificateur ZKP |  | `$.zkp_ko` |
| `facein.api.zkp_simulation` | API : vérification ZKP simulée |  | `$.zkp_simulation` |

## nodes

| Clé | Nom | Unité | Source |
|---|---|---|---|
| `facein.check[nodes]` | FaceIN : collecte nodes |  | `—` |
| `facein.nodes.collecte_ms` | FaceIN : durée de collecte nodes | ms | `$.collecte_ms` |
| `facein.nodes.collecte_ok` | FaceIN : collecte nodes réussie |  | `$.collecte_ok` |
| `facein.nodes.total` | Nœuds : configurés |  | `$.nodes_total` |
| `facein.nodes.majorite` | Nœuds : majorité requise |  | `$.majorite` |
| `facein.nodes.transport_up` | Nœuds : transport TCP joignable |  | `$.transport_up` |
| `facein.nodes.grpc_serving` | Nœuds : service gRPC SERVING |  | `$.grpc_serving` |
| `facein.nodes.quorum_grpc` | Nœuds : quorum gRPC atteint |  | `$.quorum_grpc` |
| `facein.nodes.consensus_possible` | Consensus : seuil atteignable |  | `$.consensus_possible` |
| `facein.nodes.decisions_total` | Consensus : décisions (cumul) |  | `$.decisions_total` |
| `facein.nodes.decisions_rate` | Consensus : décisions par minute | /min | `$.decisions_total` |
| `facein.nodes.refusees_total` | Consensus : refus (cumul) |  | `$.refusees_total` |
| `facein.nodes.erreurs_total` | Consensus : erreurs (cumul) |  | `$.erreurs_total` |
| `facein.nodes.transitions_total` | Nœuds : changements d'état des pairs (cumul) |  | `$.transitions_total` |
| `facein.nodes.max_heartbeat_age` | Nœuds : plus vieux heartbeat reçu | s | `$.max_heartbeat_age_s` |

## patroni

| Clé | Nom | Unité | Source |
|---|---|---|---|
| `facein.check[patroni]` | FaceIN : collecte patroni |  | `—` |
| `facein.patroni.collecte_ms` | FaceIN : durée de collecte patroni | ms | `$.collecte_ms` |
| `facein.patroni.collecte_ok` | FaceIN : collecte patroni réussie |  | `$.collecte_ok` |
| `facein.patroni.api_joignables` | Patroni : API REST joignables |  | `$.api_joignables` |
| `facein.patroni.leaders` | Patroni : leaders |  | `$.leaders` |
| `facein.patroni.replicas` | Patroni : réplicas en streaming |  | `$.replicas_streaming` |
| `facein.patroni.members_running` | Patroni : membres en fonctionnement |  | `$.members_running` |
| `facein.patroni.max_lag` | Patroni : retard de réplication maximal | B | `$.max_lag_bytes` |
| `facein.patroni.timeline` | Patroni : timeline |  | `$.timeline` |
| `facein.patroni.failovers` | Patroni : bascules depuis la création |  | `$.failovers_total` |

## postgres

| Clé | Nom | Unité | Source |
|---|---|---|---|
| `facein.check[postgres]` | FaceIN : collecte postgres |  | `—` |
| `facein.postgres.collecte_ms` | FaceIN : durée de collecte postgres | ms | `$.collecte_ms` |
| `facein.postgres.collecte_ok` | FaceIN : collecte postgres réussie |  | `$.collecte_ok` |
| `facein.pg.up` | PostgreSQL (primaire via HAProxy) : répond |  | `$.up` |
| `facein.pg.configure` | PostgreSQL : collecte SQL configurée |  | `$.configure` |
| `facein.pg.latency` | PostgreSQL : temps de connexion + SELECT 1 | ms | `$.latency_ms` |
| `facein.pg.connexions` | PostgreSQL : connexions clientes |  | `$.connexions_total` |
| `facein.pg.connexions_actives` | PostgreSQL : connexions actives |  | `$.connexions_actives` |
| `facein.pg.connexions_attente` | PostgreSQL : connexions en attente de verrou |  | `$.connexions_attente_verrou` |
| `facein.pg.connexions_pct` | PostgreSQL : utilisation de max_connections | % | `$.connexions_pct` |
| `facein.pg.replicas` | PostgreSQL : réplicas connectées au primaire |  | `$.replicas_connectees` |
| `facein.pg.replay_lag` | PostgreSQL : retard de rejeu maximal | B | `$.max_replay_lag_bytes` |
| `facein.pg.deadlocks` | PostgreSQL : interblocages (cumul) |  | `$.deadlocks_total` |
| `facein.pg.rollbacks_rate` | PostgreSQL : annulations de transactions par minute | /min | `$.rollbacks_total` |

## etcd

| Clé | Nom | Unité | Source |
|---|---|---|---|
| `facein.check[etcd]` | FaceIN : collecte etcd |  | `—` |
| `facein.etcd.collecte_ms` | FaceIN : durée de collecte etcd | ms | `$.collecte_ms` |
| `facein.etcd.collecte_ok` | FaceIN : collecte etcd réussie |  | `$.collecte_ok` |
| `facein.etcd.members_healthy` | etcd : membres sains |  | `$.members_healthy` |
| `facein.etcd.members_total` | etcd : membres configurés |  | `$.members_total` |
| `facein.etcd.quorum` | etcd : quorum |  | `$.quorum` |
| `facein.etcd.leaders` | etcd : leaders |  | `$.leaders` |
| `facein.etcd.leader_changes` | etcd : changements de leader (cumul) |  | `$.leader_changes_max` |

## haproxy

| Clé | Nom | Unité | Source |
|---|---|---|---|
| `facein.check[haproxy]` | FaceIN : collecte haproxy |  | `—` |
| `facein.haproxy.collecte_ms` | FaceIN : durée de collecte haproxy | ms | `$.collecte_ms` |
| `facein.haproxy.collecte_ok` | FaceIN : collecte haproxy réussie |  | `$.collecte_ok` |
| `facein.haproxy.instances_up` | HAProxy : pages de statistiques joignables |  | `$.instances_up` |
| `facein.haproxy.servers_down` | HAProxy : serveurs indisponibles |  | `$.servers_down` |

## nginx

| Clé | Nom | Unité | Source |
|---|---|---|---|
| `facein.check[nginx]` | FaceIN : collecte nginx |  | `—` |
| `facein.nginx.collecte_ms` | FaceIN : durée de collecte nginx | ms | `$.collecte_ms` |
| `facein.nginx.collecte_ok` | FaceIN : collecte nginx réussie |  | `$.collecte_ok` |
| `facein.nginx.https_up` | NGINX : HTTPS répond (/healthz) |  | `$.https_up` |
| `facein.nginx.https_latency` | NGINX : latence HTTPS | ms | `$.https_latency_ms` |
| `facein.nginx.tls_verifie` | NGINX : certificat vérifié (chaîne + nom) |  | `$.tls_verifie` |
| `facein.nginx.http_redirect` | NGINX : HTTP redirigé vers HTTPS |  | `$.http_redirect` |
| `facein.nginx.api_via_nginx` | NGINX : API joignable via /api/ |  | `$.api_via_nginx` |
| `facein.nginx.api_code` | NGINX : code HTTP de /api/health |  | `$.api_code` |
| `facein.nginx.popup_code` | NGINX : code HTTP de /popup/ |  | `$.popup_code` |
| `facein.nginx.cert_jours` | NGINX : jours avant expiration du certificat servi | d | `$.cert_jours_restants` |
| `facein.nginx.status_up` | NGINX : stub_status joignable |  | `$.status_up` |
| `facein.nginx.connexions` | NGINX : connexions actives |  | `$.connexions_actives` |
| `facein.nginx.requetes_rate` | NGINX : requêtes par seconde | /s | `$.requetes_total` |
| `facein.nginx.attente` | NGINX : connexions en attente (keep-alive) |  | `$.connexions_attente` |

## docker

| Clé | Nom | Unité | Source |
|---|---|---|---|
| `facein.check[docker]` | FaceIN : collecte docker |  | `—` |
| `facein.docker.collecte_ms` | FaceIN : durée de collecte docker | ms | `$.collecte_ms` |
| `facein.docker.collecte_ok` | FaceIN : collecte docker réussie |  | `$.collecte_ok` |
| `facein.docker.up` | Docker : proxy de supervision joignable |  | `$.up` |
| `facein.docker.total` | Docker : conteneurs du projet |  | `$.total` |
| `facein.docker.running` | Docker : conteneurs en cours d'exécution |  | `$.running` |
| `facein.docker.unhealthy` | Docker : conteneurs « unhealthy » |  | `$.unhealthy` |

## tls

| Clé | Nom | Unité | Source |
|---|---|---|---|
| `facein.check[tls]` | FaceIN : collecte tls |  | `—` |
| `facein.tls.collecte_ms` | FaceIN : durée de collecte tls | ms | `$.collecte_ms` |
| `facein.tls.collecte_ok` | FaceIN : collecte tls réussie |  | `$.collecte_ok` |
| `facein.tls.min_jours` | TLS : jours avant la prochaine expiration | d | `$.min_jours_restants` |
| `facein.tls.expires` | TLS : certificats expirés |  | `$.expires` |
| `facein.tls.chaine_ko` | TLS : certificats non signés par la CA |  | `$.chaine_ko` |
| `facein.tls.ca_config_ok` | TLS : CA de confiance configurées et lisibles |  | `$.ca_config_ok` |
| `facein.tls.ca_errors` | TLS : erreurs de configuration des CA |  | `$.ca_errors` |
| `facein.tls.fichiers_ok` | TLS : certificats à surveiller trouvés |  | `$.fichiers_ok` |

## infrastructure

| Clé | Nom | Unité | Source |
|---|---|---|---|
| `agent.ping` | Agent Zabbix : disponible |  | `—` |
| `system.cpu.util` | Hôte : utilisation CPU | % | `—` |
| `system.cpu.load[percpu,avg5]` | Hôte : charge moyenne (5 min) par cœur |  | `—` |
| `vm.memory.size[pavailable]` | Hôte : mémoire disponible | % | `—` |
| `vfs.fs.size[/,pused]` | Hôte : espace disque utilisé (/) | % | `—` |

## Découverte (LLD)

### Découverte des instances de l'API — `facein.api.discovery` ({#API})

| Clé | Nom | Unité |
|---|---|---|
| `facein.api.up[{#API}]` | API {#API} : répond |  |
| `facein.api.etat[{#API}]` | API {#API} : état (0 en ligne, 1 dégradé, 2 critique, 3 injoignable) |  |
| `facein.api.latency[{#API}]` | API {#API} : latence /api/health | ms |
| `facein.api.http_code[{#API}]` | API {#API} : code HTTP |  |
| `facein.api.stockage_ok[{#API}]` | API {#API} : stockage disponible |  |
| `facein.api.quorum[{#API}]` | API {#API} : quorum des nœuds vu par l'API |  |
| `facein.api.noeuds_disponibles[{#API}]` | API {#API} : nœuds disponibles |  |

### Découverte des nœuds gRPC — `facein.nodes.discovery` ({#NODE})

| Clé | Nom | Unité |
|---|---|---|
| `facein.node.transport[{#NODE}]` | Nœud {#NODE} : transport TCP |  |
| `facein.node.connect_ms[{#NODE}]` | Nœud {#NODE} : temps de connexion TCP | ms |
| `facein.node.grpc[{#NODE}]` | Nœud {#NODE} : service gRPC (grpc.health.v1) |  |
| `facein.node.grpc_latency[{#NODE}]` | Nœud {#NODE} : latence grpc.health.v1 | ms |
| `facein.node.status[{#NODE}]` | Nœud {#NODE} : état de supervision publié |  |
| `facein.node.peers_online[{#NODE}]` | Nœud {#NODE} : pairs en ligne |  |
| `facein.node.vu_en_ligne[{#NODE}]` | Nœud {#NODE} : vu en ligne par N pairs |  |
| `facein.node.heartbeat_age[{#NODE}]` | Nœud {#NODE} : âge du plus vieux heartbeat reçu | s |
| `facein.node.participation_age[{#NODE}]` | Nœud {#NODE} : dernière participation à un vote (âge) | s |
| `facein.node.quorum_possible[{#NODE}]` | Nœud {#NODE} : seuil de votes atteignable |  |
| `facein.node.decisions[{#NODE}]` | Nœud {#NODE} : décisions coordonnées (cumul) |  |
| `facein.node.consensus_latency[{#NODE}]` | Nœud {#NODE} : latence de la dernière décision | ms |
| `facein.node.engagements[{#NODE}]` | Nœud {#NODE} : engagements actifs |  |
| `facein.node.uptime[{#NODE}]` | Nœud {#NODE} : durée de fonctionnement | s |

### Découverte des membres Patroni — `facein.patroni.discovery` ({#MEMBER})

| Clé | Nom | Unité |
|---|---|---|
| `facein.patroni.role[{#MEMBER}]` | PostgreSQL {#MEMBER} : rôle |  |
| `facein.patroni.running[{#MEMBER}]` | PostgreSQL {#MEMBER} : en fonctionnement |  |
| `facein.patroni.lag[{#MEMBER}]` | PostgreSQL {#MEMBER} : retard de réplication | B |

### Découverte des membres etcd — `facein.etcd.discovery` ({#ETCD})

| Clé | Nom | Unité |
|---|---|---|
| `facein.etcd.healthy[{#ETCD}]` | etcd {#ETCD} : sain |  |
| `facein.etcd.latency[{#ETCD}]` | etcd {#ETCD} : latence /health | ms |
| `facein.etcd.has_leader[{#ETCD}]` | etcd {#ETCD} : voit un leader |  |
| `facein.etcd.proposals_failed[{#ETCD}]` | etcd {#ETCD} : propositions échouées (cumul) |  |
| `facein.etcd.db_size[{#ETCD}]` | etcd {#ETCD} : taille de la base | B |

### Découverte des backends HAProxy — `facein.haproxy.backends.discovery` ({#INSTANCE}, {#PROXY})

| Clé | Nom | Unité |
|---|---|---|
| `facein.haproxy.backend.up[{#INSTANCE},{#PROXY}]` | HAProxy {#INSTANCE}/{#PROXY} : serveurs disponibles |  |
| `facein.haproxy.backend.down[{#INSTANCE},{#PROXY}]` | HAProxy {#INSTANCE}/{#PROXY} : serveurs indisponibles |  |
| `facein.haproxy.backend.sessions[{#INSTANCE},{#PROXY}]` | HAProxy {#INSTANCE}/{#PROXY} : sessions actives |  |
| `facein.haproxy.backend.5xx_rate[{#INSTANCE},{#PROXY}]` | HAProxy {#INSTANCE}/{#PROXY} : réponses 5xx par minute | /min |
| `facein.haproxy.backend.rtime[{#INSTANCE},{#PROXY}]` | HAProxy {#INSTANCE}/{#PROXY} : temps de réponse moyen | ms |
| `facein.haproxy.backend.econ[{#INSTANCE},{#PROXY}]` | HAProxy {#INSTANCE}/{#PROXY} : erreurs de connexion (cumul) |  |

### Découverte des serveurs HAProxy — `facein.haproxy.servers.discovery` ({#INSTANCE}, {#PROXY}, {#SERVER})

| Clé | Nom | Unité |
|---|---|---|
| `facein.haproxy.server.up[{#INSTANCE},{#PROXY},{#SERVER}]` | HAProxy {#INSTANCE}/{#PROXY}/{#SERVER} : disponible |  |
| `facein.haproxy.server.check[{#INSTANCE},{#PROXY},{#SERVER}]` | HAProxy {#INSTANCE}/{#PROXY}/{#SERVER} : résultat du contrôle |  |

### Découverte des conteneurs FaceIN — `facein.docker.discovery` ({#SERVICE}, {#CONTAINER})

| Clé | Nom | Unité |
|---|---|---|
| `facein.docker.running[{#SERVICE}]` | Conteneur {#SERVICE} : en cours d'exécution |  |
| `facein.docker.health[{#SERVICE}]` | Conteneur {#SERVICE} : santé (healthcheck) |  |
| `facein.docker.restarts[{#SERVICE}]` | Conteneur {#SERVICE} : redémarrages (cumul) |  |
| `facein.docker.uptime[{#SERVICE}]` | Conteneur {#SERVICE} : durée de fonctionnement | s |
| `facein.docker.cpu[{#SERVICE}]` | Conteneur {#SERVICE} : CPU (% d'un cœur) | % |
| `facein.docker.mem[{#SERVICE}]` | Conteneur {#SERVICE} : mémoire utilisée | B |
| `facein.docker.mem_pct[{#SERVICE}]` | Conteneur {#SERVICE} : mémoire / limite | % |
| `facein.docker.oom[{#SERVICE}]` | Conteneur {#SERVICE} : tué par manque de mémoire |  |

### Découverte des certificats — `facein.tls.discovery` ({#CERT})

| Clé | Nom | Unité |
|---|---|---|
| `facein.tls.jours[{#CERT}]` | Certificat {#CERT} : jours avant expiration | d |
| `facein.tls.present[{#CERT}]` | Certificat {#CERT} : présent et lisible |  |
| `facein.tls.valide[{#CERT}]` | Certificat {#CERT} : dans sa période de validité |  |
| `facein.tls.chaine[{#CERT}]` | Certificat {#CERT} : signé par la CA |  |
| `facein.tls.cn[{#CERT}]` | Certificat {#CERT} : nom commun (CN) |  |

### Découverte des services TLS — `facein.tls.endpoints.discovery` ({#ENDPOINT})

| Clé | Nom | Unité |
|---|---|---|
| `facein.tls.handshake[{#ENDPOINT}]` | TLS {#ENDPOINT} : poignée de main réussie |  |
| `facein.tls.servi_jours[{#ENDPOINT}]` | TLS {#ENDPOINT} : jours avant expiration du certificat servi | d |
| `facein.tls.fichier[{#ENDPOINT}]` | TLS {#ENDPOINT} : fichier du certificat servi |  |

### Découverte des interfaces réseau — `net.if.discovery` ({#IFNAME})

| Clé | Nom | Unité |
|---|---|---|
| `net.if.in[{#IFNAME}]` | Interface {#IFNAME} : trafic entrant | bps |
| `net.if.out[{#IFNAME}]` | Interface {#IFNAME} : trafic sortant | bps |
