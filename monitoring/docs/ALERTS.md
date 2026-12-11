# Alertes

> Fichier généré par `monitoring/zabbix/templates/generate_template.py --doc` : ne pas modifier à la main.

Les seuils sont des macros, modifiables sur l'hôte sans toucher au template. Les dépendances évitent les alertes en cascade : par exemple, la perte du quorum gRPC n'est pas signalée en plus de « consensus impossible », un nœud injoignable masque ses alertes de service gRPC et de heartbeat, et un certificat expiré masque ses alertes d'expiration proche. Les alertes d'information (redémarrage, bascule, changement de leader) peuvent être fermées à la main.

## Seuils (macros)

| Macro | Valeur par défaut | Rôle |
|---|---|---|
| `{$FACEIN.NODATA}` | `5m` | Délai sans donnée avant alerte de collecte |
| `{$FACEIN.NODATA.TLS}` | `3h` | Délai sans donnée pour les certificats (collectés toutes les heures) |
| `{$FACEIN.API.LATENCY.WARN}` | `1000` | Latence /api/health (ms) déclenchant un avertissement |
| `{$FACEIN.HEARTBEAT.AGE.MAX}` | `30` | Âge maximal d'un heartbeat (s) |
| `{$FACEIN.CONSENSUS.LATENCY.WARN}` | `5000` | Latence d'une décision de consensus (ms) |
| `{$FACEIN.PG.REPLICAS.MIN}` | `2` | Réplicas PostgreSQL attendues en streaming |
| `{$FACEIN.PG.LAG.WARN}` | `16777216` | Retard de réplication (octets) déclenchant un avertissement |
| `{$FACEIN.PG.CONN.PCT.WARN}` | `80` | Utilisation de max_connections (%) |
| `{$FACEIN.PG.LOCKWAIT.WARN}` | `5` | Connexions en attente de verrou |
| `{$FACEIN.HTTP.5XX.WARN}` | `5` | Réponses 5xx par minute sur un backend HAProxy |
| `{$FACEIN.HAPROXY.DOWN.MAX}` | `0` | Serveurs DOWN tolérés dans un backend HAProxy |
| `{$FACEIN.HAPROXY.DOWN.MAX:"patroni_primary"}` | `2` | Devant Patroni, seul le leader est UP dans patroni_primary : 2 serveurs DOWN normaux |
| `{$FACEIN.HAPROXY.DOWN.MAX:"patroni_replicas"}` | `1` | Le leader est DOWN dans patroni_replicas (il n'est pas réplica) : 1 serveur DOWN normal |
| `{$FACEIN.CONTAINER.MEM.WARN}` | `90` | Mémoire d'un conteneur (% de sa limite) |
| `{$FACEIN.CONTAINER.RECENT}` | `600` | Durée (s) pendant laquelle un redémarrage reste signalé |
| `{$FACEIN.CPU.WARN}` | `85` | CPU de l'hôte (%) |
| `{$FACEIN.MEM.AVAILABLE.MIN}` | `10` | Mémoire disponible minimale de l'hôte (%) |
| `{$FACEIN.DISK.WARN}` | `85` | Disque utilisé : avertissement (%) |
| `{$FACEIN.DISK.CRIT}` | `95` | Disque utilisé : saturation (%) |
| `{$FACEIN.CERT.WARN}` | `30` | Expiration d'un certificat : avertissement (jours) |
| `{$FACEIN.CERT.HIGH}` | `15` | Expiration d'un certificat : avertissement important (jours) |
| `{$FACEIN.CERT.CRIT}` | `7` | Expiration d'un certificat : critique (jours) |

## Critique (désastre) (9)

| Alerte | Expression | Dépend de |
|---|---|---|
| Panne globale du stockage : aucune instance de l'API n'accède à PostgreSQL | `last(/facein.api.stockage_ko)>0 and last(/facein.api.stockage_ko)=last(/facein.api.instances_up)` | API FaceIN complètement indisponible |
| API FaceIN complètement indisponible | `last(/facein.api.instances_up)=0` | - |
| Consensus impossible : aucun nœud ne peut réunir le seuil de votes | `last(/facein.nodes.consensus_possible)=0` | - |
| PostgreSQL sans leader (aucun primaire Patroni) | `last(/facein.patroni.leaders)=0` | Patroni : perte de communication avec l'API REST de tous les membres |
| PostgreSQL : plusieurs leaders Patroni (split-brain) | `last(/facein.patroni.leaders)>1` | - |
| etcd : perte du quorum (moins de 2 membres sains sur 3) | `last(/facein.etcd.quorum)=0` | - |
| HAProxy {#INSTANCE} : backend {#PROXY} sans aucun serveur | `last(/facein.haproxy.backend.up[{#INSTANCE},{#PROXY}])=0` | - |
| Certificat {#CERT} : EXPIRÉ | `last(/facein.tls.jours[{#CERT}])<=0` | - |
| Certificat {#CERT} : hors de sa période de validité | `last(/facein.tls.valide[{#CERT}])=0 and last(/facein.tls.present[{#CERT}])=1` | - |

## Haute (39)

| Alerte | Expression | Dépend de |
|---|---|---|
| API FaceIN dégradée (au moins une instance n'est pas en ligne) | `last(/facein.api.instances_en_ligne)<last(/facein.api.instances_total)` | API FaceIN complètement indisponible |
| PostgreSQL : le primaire ne répond pas via HAProxy | `last(/facein.pg.up)=0 and last(/facein.pg.configure)=1` | PostgreSQL sans leader (aucun primaire Patroni) |
| etcd : un membre n'est pas sain | `last(/facein.etcd.members_healthy)<last(/facein.etcd.members_total)` | etcd : perte du quorum (moins de 2 membres sains sur 3) |
| NGINX : échec de vérification TLS du certificat servi | `last(/facein.nginx.tls_verifie)=0 and last(/facein.nginx.status_up)=1` | - |
| FaceIN : collecte « api » en échec (supervision aveugle) | `last(/facein.api.collecte_ok)=0` | - |
| FaceIN : collecte « nodes » en échec (supervision aveugle) | `last(/facein.nodes.collecte_ok)=0` | - |
| FaceIN : collecte « patroni » en échec (supervision aveugle) | `last(/facein.patroni.collecte_ok)=0` | - |
| FaceIN : collecte « postgres » en échec (supervision aveugle) | `last(/facein.postgres.collecte_ok)=0` | - |
| FaceIN : collecte « etcd » en échec (supervision aveugle) | `last(/facein.etcd.collecte_ok)=0` | - |
| FaceIN : collecte « haproxy » en échec (supervision aveugle) | `last(/facein.haproxy.collecte_ok)=0` | - |
| FaceIN : collecte « nginx » en échec (supervision aveugle) | `last(/facein.nginx.collecte_ok)=0` | - |
| FaceIN : collecte « docker » en échec (supervision aveugle) | `last(/facein.docker.collecte_ok)=0` | - |
| FaceIN : collecte « tls » en échec (supervision aveugle) | `last(/facein.tls.collecte_ok)=0` | - |
| API : vérificateur ZKP indisponible | `last(/facein.api.zkp_ko)>0` | - |
| Perte du quorum gRPC : moins de la majorité des nœuds sert grpc.health.v1 | `last(/facein.nodes.quorum_grpc)=0` | Consensus impossible : aucun nœud ne peut réunir le seuil de votes |
| Patroni : perte de communication avec l'API REST de tous les membres | `last(/facein.patroni.api_joignables)=0` | - |
| PostgreSQL : réplica indisponible (< {$FACEIN.PG.REPLICAS.MIN} en streaming) | `last(/facein.patroni.replicas)<{$FACEIN.PG.REPLICAS.MIN}` | PostgreSQL sans leader (aucun primaire Patroni) |
| etcd : aucun leader ou plusieurs leaders | `last(/facein.etcd.leaders)<>1` | etcd : perte du quorum (moins de 2 membres sains sur 3) |
| HAProxy : statistiques indisponibles (instance arrêtée ?) | `last(/facein.haproxy.instances_up)<2` | - |
| NGINX : HTTPS indisponible | `last(/facein.nginx.https_up)=0` | - |
| NGINX : l'API n'est pas joignable via /api/ | `last(/facein.nginx.api_via_nginx)=0` | NGINX : HTTPS indisponible<br>API FaceIN complètement indisponible |
| NGINX : pop-up FaceIN (/popup/) indisponible | `last(/facein.nginx.popup_code)<>200` | NGINX : HTTPS indisponible |
| TLS : CA de confiance absente ou invalide | `last(/facein.tls.ca_config_ok)=0` | - |
| TLS : aucun certificat surveillé (FACEIN_CERT_GLOB) | `last(/facein.tls.fichiers_ok)=0` | - |
| Agent Zabbix FaceIN injoignable | `nodata(/agent.ping,{$FACEIN.NODATA})=1` | - |
| Hôte : disque saturé (> {$FACEIN.DISK.CRIT} %) | `last(/vfs.fs.size[/,pused])>{$FACEIN.DISK.CRIT}` | - |
| API {#API} : instance injoignable | `last(/facein.api.up[{#API}])=0` | API FaceIN complètement indisponible |
| API {#API} : instance dégradée | `last(/facein.api.etat[{#API}])=1 or last(/facein.api.etat[{#API}])=2` | - |
| Nœud {#NODE} : injoignable (transport TCP) | `last(/facein.node.transport[{#NODE}])=0` | Perte du quorum gRPC : moins de la majorité des nœuds sert grpc.health.v1 |
| PostgreSQL {#MEMBER} : instance arrêtée ou injoignable | `last(/facein.patroni.running[{#MEMBER}])=0` | PostgreSQL sans leader (aucun primaire Patroni) |
| HAProxy {#INSTANCE} : serveur indisponible dans {#PROXY} | `last(/facein.haproxy.backend.down[{#INSTANCE},{#PROXY}])>{$FACEIN.HAPROXY.DOWN.MAX:"{#PROXY}"}` | HAProxy {#INSTANCE} : backend {#PROXY} sans aucun serveur |
| Conteneur {#SERVICE} : arrêté | `last(/facein.docker.running[{#SERVICE}])=0` | - |
| Conteneur {#SERVICE} : unhealthy | `last(/facein.docker.health[{#SERVICE}])=0` | Conteneur {#SERVICE} : arrêté |
| Conteneur {#SERVICE} : arrêté par manque de mémoire (OOM) | `last(/facein.docker.oom[{#SERVICE}])=1` | - |
| Certificat {#CERT} : expire dans moins de {$FACEIN.CERT.CRIT} jours | `last(/facein.tls.jours[{#CERT}])<{$FACEIN.CERT.CRIT}` | Certificat {#CERT} : EXPIRÉ |
| Certificat {#CERT} : absent ou illisible | `last(/facein.tls.present[{#CERT}])=0` | - |
| Certificat {#CERT} : non signé par la CA de FaceIN | `last(/facein.tls.chaine[{#CERT}])=0` | - |
| TLS {#ENDPOINT} : poignée de main TLS impossible | `last(/facein.tls.handshake[{#ENDPOINT}])=0` | - |
| Nœud {#NODE} : port ouvert mais service gRPC non SERVING | `last(/facein.node.grpc[{#NODE}])=0 and last(/facein.node.transport[{#NODE}])=1` | Nœud {#NODE} : injoignable (transport TCP) |

## Moyenne (1)

| Alerte | Expression | Dépend de |
|---|---|---|
| Certificat {#CERT} : expire dans moins de {$FACEIN.CERT.HIGH} jours | `last(/facein.tls.jours[{#CERT}])<{$FACEIN.CERT.HIGH}` | Certificat {#CERT} : expire dans moins de {$FACEIN.CERT.CRIT} jours |

## Avertissement (29)

| Alerte | Expression | Dépend de |
|---|---|---|
| FaceIN : aucune donnée de collecte « api » depuis {$FACEIN.NODATA} | `nodata(/facein.check[api],{$FACEIN.NODATA})=1` | - |
| FaceIN : aucune donnée de collecte « nodes » depuis {$FACEIN.NODATA} | `nodata(/facein.check[nodes],{$FACEIN.NODATA})=1` | - |
| FaceIN : aucune donnée de collecte « patroni » depuis {$FACEIN.NODATA} | `nodata(/facein.check[patroni],{$FACEIN.NODATA})=1` | - |
| FaceIN : aucune donnée de collecte « postgres » depuis {$FACEIN.NODATA} | `nodata(/facein.check[postgres],{$FACEIN.NODATA})=1` | - |
| FaceIN : aucune donnée de collecte « etcd » depuis {$FACEIN.NODATA} | `nodata(/facein.check[etcd],{$FACEIN.NODATA})=1` | - |
| FaceIN : aucune donnée de collecte « haproxy » depuis {$FACEIN.NODATA} | `nodata(/facein.check[haproxy],{$FACEIN.NODATA})=1` | - |
| FaceIN : aucune donnée de collecte « nginx » depuis {$FACEIN.NODATA} | `nodata(/facein.check[nginx],{$FACEIN.NODATA})=1` | - |
| FaceIN : aucune donnée de collecte « docker » depuis {$FACEIN.NODATA} | `nodata(/facein.check[docker],{$FACEIN.NODATA})=1` | - |
| FaceIN : aucune donnée de collecte « tls » depuis {$FACEIN.NODATA.TLS} | `nodata(/facein.check[tls],{$FACEIN.NODATA.TLS})=1` | - |
| API : vérification ZKP SIMULÉE (MOCK_ZKP_VERIFICATION) | `last(/facein.api.zkp_simulation)=1` | - |
| Consensus : erreurs pendant une décision | `change(/facein.nodes.erreurs_total)>0` | - |
| PostgreSQL : retard de réplication élevé (> {$FACEIN.PG.LAG.WARN} octets) | `min(/facein.patroni.max_lag,5m)>{$FACEIN.PG.LAG.WARN}` | - |
| PostgreSQL : connexions bloquées sur des verrous | `min(/facein.pg.connexions_attente,5m)>{$FACEIN.PG.LOCKWAIT.WARN}` | - |
| PostgreSQL : connexions proches de max_connections | `min(/facein.pg.connexions_pct,5m)>{$FACEIN.PG.CONN.PCT.WARN}` | - |
| PostgreSQL : interblocage détecté | `change(/facein.pg.deadlocks)>0` | - |
| NGINX : HTTP n'est plus redirigé vers HTTPS | `last(/facein.nginx.http_redirect)=0` | NGINX : HTTPS indisponible |
| Docker : proxy de supervision injoignable (états des conteneurs inconnus) | `last(/facein.docker.up)=0` | - |
| Hôte : CPU élevé (> {$FACEIN.CPU.WARN} % sur 5 min) | `min(/system.cpu.util,5m)>{$FACEIN.CPU.WARN}` | - |
| Hôte : mémoire faible (< {$FACEIN.MEM.AVAILABLE.MIN} % disponible) | `max(/vm.memory.size[pavailable],5m)<{$FACEIN.MEM.AVAILABLE.MIN}` | - |
| Hôte : disque presque plein (> {$FACEIN.DISK.WARN} %) | `last(/vfs.fs.size[/,pused])>{$FACEIN.DISK.WARN}` | Hôte : disque saturé (> {$FACEIN.DISK.CRIT} %) |
| API {#API} : latence élevée (> {$FACEIN.API.LATENCY.WARN} ms sur 5 min) | `avg(/facein.api.latency[{#API}],5m)>{$FACEIN.API.LATENCY.WARN}` | - |
| Nœud {#NODE} : état de supervision (/status) indisponible | `last(/facein.node.status[{#NODE}])=0` | Nœud {#NODE} : injoignable (transport TCP) |
| Nœud {#NODE} : heartbeats en retard (> {$FACEIN.HEARTBEAT.AGE.MAX} s) | `min(/facein.node.heartbeat_age[{#NODE}],3m)>{$FACEIN.HEARTBEAT.AGE.MAX}` | Nœud {#NODE} : injoignable (transport TCP) |
| Nœud {#NODE} : consensus lent (> {$FACEIN.CONSENSUS.LATENCY.WARN} ms) | `last(/facein.node.consensus_latency[{#NODE}])>{$FACEIN.CONSENSUS.LATENCY.WARN}` | - |
| etcd {#ETCD} : propositions Raft en échec | `change(/facein.etcd.proposals_failed[{#ETCD}])>0` | - |
| HAProxy {#INSTANCE}/{#PROXY} : erreurs HTTP 5xx répétées | `min(/facein.haproxy.backend.5xx_rate[{#INSTANCE},{#PROXY}],5m)>{$FACEIN.HTTP.5XX.WARN}` | - |
| Conteneur {#SERVICE} : mémoire élevée (> {$FACEIN.CONTAINER.MEM.WARN} % de la limite) | `min(/facein.docker.mem_pct[{#SERVICE}],5m)>{$FACEIN.CONTAINER.MEM.WARN}` | - |
| Certificat {#CERT} : expire dans moins de {$FACEIN.CERT.WARN} jours | `last(/facein.tls.jours[{#CERT}])<{$FACEIN.CERT.WARN}` | Certificat {#CERT} : expire dans moins de {$FACEIN.CERT.HIGH} jours |
| TLS {#ENDPOINT} : certificat servi différent des fichiers supervisés | `last(/facein.tls.fichier[{#ENDPOINT}])="inconnu" and last(/facein.tls.handshake[{#ENDPOINT}])=1` | - |

## Information (6)

| Alerte | Expression | Dépend de |
|---|---|---|
| Nœuds : un pair a changé d'état (reconnexion ou perte) | `change(/facein.nodes.transitions_total)>0` | - |
| PostgreSQL : bascule Patroni (changement de timeline / de leader) | `change(/facein.patroni.timeline)>0` | - |
| etcd : changement de leader | `change(/facein.etcd.leader_changes)>0` | - |
| PostgreSQL {#MEMBER} : changement de rôle | `change(/facein.patroni.role[{#MEMBER}])=1` | - |
| Conteneur {#SERVICE} : redémarré ou recréé | `change(/facein.docker.uptime[{#SERVICE}])<0` | Conteneur {#SERVICE} : redémarré automatiquement (politique restart) |
| Conteneur {#SERVICE} : redémarré automatiquement (politique restart) | `change(/facein.docker.restarts[{#SERVICE}])>0` | - |
