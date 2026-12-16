# Installation et exploitation

Toutes les commandes se lancent depuis la racine du dépôt, sauf mention contraire.

## 1. Prérequis

- L'agent Zabbix existant sur VM1. Ne pas installer ou remplacer cet agent.
- La stack FaceIN de la branche `HA` (`docker-compose.yml`) et ses certificats :
  `certs/node-a.crt`, `node-b.crt`, `node-c.crt`, `api-gateway.crt`, la CA
  (`TLS_CA_CERT_HOST_PATH`) et le certificat NGINX (`NGINX_TLS_CERT_HOST_PATH`).
  Pour NGINX, `scripts/creation_cert_nginx.sh` (ou `.ps1`) génère une CA racine
  dédiée et un certificat serveur `CN=nginx` / `SAN=DNS:nginx,DNS:localhost` dans
  `certs/nginx/`. Ces fichiers ne sont pas versionnés ; conserver `certs/nginx/ca.key`
  en lieu sûr. Le script refuse de remplacer les clés/certificats existants ; ne
  passer `--force` / `-Force` qu'en cas de rotation planifiée de la CA. Sous Windows,
  le générateur PowerShell limite les ACL des clés à l'identité de déploiement et à
  `SYSTEM`; pour la production Linux, utiliser le générateur Bash et des modes POSIX.
- Un fichier d'environnement externe sur VM1, chargé par systemd ou placé sous
  `/etc/zabbix`, contenant les variables décrites ci-dessous.

## 2. Serveur Zabbix existant

Le serveur Zabbix, sa base et son interface de VM2 sont déjà opérationnels. Réutiliser
l'hôte technique déjà supervisé sur VM2, sans changer son hostname technique, et
conserver sa configuration TLS/PSK existante. Si le PSK est fourni au script
d'installation, il doit être identique à celui de l'agent natif de VM1. Le template
FaceIN doit être ajouté à cet hôte existant.

## 3. Installation native sur VM1

1. Copier le collecteur vers un emplacement absolu choisi sur VM1, par exemple
   `<FACEIN_CHECK_ABSOLUTE_PATH>`.
2. Installer `cryptography` dans l'environnement Python appelé par Zabbix (certificats),
   puis vérifier avec `python3 -c "import cryptography"`. `psycopg2` n'est pas nécessaire
   sur VM1 : la collecte SQL s'exécute dans la passerelle `monitoring-readonly-proxy`.
3. Copier `agent2/facein.conf` dans le répertoire d'inclusion réellement utilisé par
   l'agent : `/etc/zabbix/zabbix_agentd.conf.d`, `/etc/zabbix/zabbix_agent2.d`,
   `/etc/zabbix/zabbix_agentd.d` ou un autre emplacement, selon la distribution. Remplacer
   `<FACEIN_CHECK_ABSOLUTE_PATH>` dans la copie.
4. Configurer un `EnvironmentFile` pour `FACEIN_*` sans inscrire de secret dans le dépôt
   (modèle à l'étape 5bis).
5. Conserver la configuration générale, PSK, `Server`, `ServerActive`, `Hostname`,
   `TLSConnect`, `TLSAccept`, `TLSPSKIdentity` et `TLSPSKFile` existantes.

Tester localement sur VM1 :

```bash
zabbix_agent2 -t "facein.check[api]"
python3 <FACEIN_CHECK_ABSOLUTE_PATH> api
```

## 4. Rôle PostgreSQL de supervision

Sur un **nouveau** cluster, `post_bootstrap.sh` crée `zabbix_monitor` (membre de
`pg_monitor`, transactions en lecture seule) si `MONITORING_DB_PASSWORD` est défini.
Sur un **cluster existant**, l'exécuter une fois sur le leader :

```bash
LEADER=$(docker exec facein-pg-1-1 patronictl -c /tmp/patroni.yml list -f json \
  | python3 -c "import json,sys; print([m['Member'] for m in json.load(sys.stdin) if m['Role']=='Leader'][0])")
docker exec -i -e MONITORING_DB_PASSWORD facein-$LEADER-1 sh -c \
  'PGPASSWORD="$POSTGRES_PASSWORD" psql -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
   -v ON_ERROR_STOP=1 -v pw="$MONITORING_DB_PASSWORD"' <<'SQL'
SELECT format('CREATE ROLE zabbix_monitor WITH LOGIN PASSWORD %L', :'pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zabbix_monitor') \gexec
SELECT format('ALTER ROLE zabbix_monitor WITH LOGIN PASSWORD %L', :'pw')
WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zabbix_monitor') \gexec
GRANT pg_monitor TO zabbix_monitor;
ALTER ROLE zabbix_monitor SET default_transaction_read_only = on;
SQL
```

(`MONITORING_DB_PASSWORD` doit être exporté dans le shell ; le mot de passe ne
transite que par l'environnement du conteneur. Sous Git Bash (Windows), lancer d'abord
`export MSYS_NO_PATHCONV=1`, sinon `/tmp/patroni.yml` est converti en chemin Windows.)

## 5. Import du template, hôte et tableaux de bord

**Automatique** (API Zabbix, idempotent) :

```bash
ZABBIX_URL='https://<serveur-zabbix>' FACEIN_ZABBIX_HOST='<hôte-technique>' \
  FACEIN_ZABBIX_AGENT_IP='<IP-VM1>' \
  ZABBIX_TLS_PSK_IDENTITY='<identité>' ZABBIX_TLS_PSK_FILE='/etc/zabbix/facein.psk' \
  ZABBIX_USER=Admin ZABBIX_PASSWORD='...' \
  python monitoring/zabbix/scripts/zabbix_setup.py
```

`ZABBIX_URL` est l'URL de base du serveur Zabbix joignable depuis la machine qui lance
le script (sans `/api_jsonrpc.php`). Il importe le template et le lie à l'hôte dont le nom
technique est indiqué par `FACEIN_ZABBIX_HOST` (par défaut `facein`), puis crée le groupe
`FaceIN` et le tableau de bord « FaceIN - alertes », privé par défaut pour les nouveaux
tableaux. Il **corrige aussi l'interface agent** de l'hôte existant (IP via
`FACEIN_ZABBIX_AGENT_IP`, sinon DNS via
`FACEIN_ZABBIX_AGENT_DNS`) et applique le PSK si `ZABBIX_TLS_PSK_IDENTITY` et
`ZABBIX_TLS_PSK_FILE` sont fournis.

Par défaut, un nouveau tableau est **privé** (`private=1`) et la visibilité d'un tableau
existant est conservée. `FACEIN_ZABBIX_DASHBOARD_PUBLIC=1` le rend public; `=0` le rend
privé; `=preserve` conserve la visibilité existante (valeur par défaut). Le script ne
modifie que le tableau appartenant au compte défini par `FACEIN_ZABBIX_DASHBOARD_OWNER`
ou, si vide, au compte API utilisé. Changer le propriétaire vers un autre compte exige
un compte **super-admin**. La cible `make setup` charge automatiquement
`../../.env` ; en lancement direct, exporter la variable ou charger `.env` :

```bash
set -a; . ./.env; set +a
python monitoring/zabbix/scripts/zabbix_setup.py
```

**Manuel** : *Collecte de données > Modèles > Importer* le fichier YAML, puis lier
« Template FaceIN Advanced Monitoring » à l'hôte technique déjà utilisé pour VM1 et
l'ajouter au groupe `FaceIN`. Vérifier que l'interface Agent pointe sur l'IP de VM1, port
`10050`, et que l'onglet Chiffrement utilise le même PSK que l'agent.

### 5bis. EnvironmentFile de l'agent natif (VM1)

Créer `/etc/zabbix/facein.env` (`root:zabbix`, `0640`) :

```ini
# Passerelle de collecte (valeur par défaut) : api, nodes, patroni, postgres, etcd, haproxy
FACEIN_PASSERELLE_URL=http://127.0.0.1:18111
FACEIN_NGINX_STATUS_URL=http://127.0.0.1:18111/nginx_status
FACEIN_NGINX_HTTPS_PORT=443
FACEIN_NGINX_SERVER_NAME=localhost
FACEIN_TLS_ENDPOINTS=nginx=127.0.0.1:443
FACEIN_CERT_GLOB="/opt/facein/certs/*.crt,/opt/facein/certs/nginx/fullchain.pem,/opt/facein/certs/nginx/ca.crt,/opt/facein/nodes/infra/tls/ca.crt"
FACEIN_CA_CERT=/opt/facein/nodes/infra/tls/ca.crt
FACEIN_NGINX_CA=/opt/facein/certs/nginx/ca.crt
FACEIN_DOCKER_PROJECT=facein
COMPOSE_PROJECT_NAME=facein
```

`FACEIN_NGINX_CA` doit pointer vers la **CA racine** qui a signé le certificat NGINX,
jamais vers `fullchain.pem`. Pour un certificat émis par une CA publique, laisser la
variable vide afin d'utiliser le trust store système. Le collecteur ajoute la CA
explicite au trust store système ; si le fichier est absent ou invalide, il le signale
dans `error` et poursuit avec le trust store système. `FACEIN_TLS_ENDPOINTS` ne doit
contenir que des services TLS accessibles sans certificat client. Les nœuds gRPC
exigent le mTLS et sont contrôlés par `/status` et les certificats publics locaux.

Les services de FaceIN sont sur des réseaux Docker internes : aucun de leurs ports
n'est publié sur l'hôte. La collecte de `api`, `nodes`, `patroni`, `postgres`, `etcd`
et `haproxy` passe par `monitoring-readonly-proxy`, publié uniquement sur
`127.0.0.1:18111` : `GET /collecte/<composant>` exécute `facein_check.py` dans les
réseaux Docker et renvoie son JSON ; `GET /nginx_status` relaie le `stub_status`
interne de NGINX. Toute autre route répond 404, toute autre méthode 405. Le mot de passe
`zabbix_monitor` est fourni à la passerelle par Compose (`MONITORING_DB_PASSWORD`) :
l'EnvironmentFile de l'agent n'en contient aucun. Si la passerelle est injoignable,
l'élément `facein.<composant>.collecte_ok` passe à 0 et déclenche une alerte haute.

`FACEIN_CERT_GLOB`, `FACEIN_CA_CERT` et `FACEIN_NGINX_CA` n'ont pas de valeur par défaut :
ils doivent être des chemins absolus. Sans `FACEIN_CERT_GLOB`, aucun certificat n'est
surveillé et l'alerte « TLS : aucun certificat surveillé » se déclenche.

Déclarer ce fichier dans le drop-in systemd de l'agent :
`EnvironmentFile=/etc/zabbix/facein.env`. Adapter `/opt/facein` au chemin réel de
déploiement. Les certificats publics doivent être lisibles par `zabbix` (`0644`) et
les répertoires parents traversables ; le générateur Bash règle le droit de traversée
sans autoriser le listage. Le fichier PSK doit être `zabbix:zabbix` `0600`.

Le tableau de bord d'hôte **« FaceIN - vue globale »** est fourni par le template :
*Surveillance > Hôtes > `<hôte-technique>` > Tableaux de bord*. Il affiche l'état de l'API, du quorum
gRPC, du consensus, de Patroni, d'etcd, de HAProxy, de NGINX, des conteneurs, des
certificats et les ressources de l'hôte.

### 5ter. Déploiement de production

`docker-compose.prod.yml` ajoute automatiquement les services `docker-proxy` et
`monitoring-readonly-proxy` (via
`extends` depuis `docker-compose.monitoring.yml`) et exige
`MONITORING_DB_PASSWORD` : la supervision fait partie du chemin de déploiement de
production. Il suffit de lancer :

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

Le démarrage est refusé si `MONITORING_DB_PASSWORD` est absent ou vide. En
développement, l'overlay de supervision reste séparé et n'est pas lancé par défaut :

```bash
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml up -d
```

## 6. Macros

Toutes les valeurs par défaut sont dans le template ; les surcharger sur l'hôte technique
(*Configuration de l'hôte > Macros*). Liste complète et signification : [ALERTS.md](ALERTS.md).
Exemple : `{$FACEIN.API.LATENCY.WARN}` = `500` pour alerter dès 500 ms.

## 7. Notifications

Le template crée les déclencheurs ; l'envoi (courriel, Teams, Slack...) se configure dans
Zabbix : *Alertes > Types de média*, puis *Alertes > Actions > Actions de déclencheur*
avec une condition `Tag service equals facein` et, par exemple, gravité ≥ Haute.

## 8. Diagnostic

| Symptôme | Vérification |
|---|---|
| Items « Unknown metric facein.check » | Vérifier le fichier inclus par l'agent natif, puis tester avec `zabbix_agent2 -t "facein.check[api]"` |
| Alerte « aucune donnée de collecte » | Vérifier le service natif (`systemctl status zabbix-agent2` ou `zabbix-agent`) et l'interface de l'hôte (icône ZBX verte) |
| `nodes` : `status_up` = 0 mais `transport_up` = 1 | Nœud d'une version sans `/status` (reconstruire l'image du nœud) ou `NODE_MONITORING_PORT=0` |
| `postgres` : `authentication failed` | Rôle `zabbix_monitor` absent ou mot de passe différent (étape 4) |
| `postgres` : `configure=0` | `MONITORING_DB_PASSWORD` absent du `.env` de Compose (passerelle `monitoring-readonly-proxy`) |
| `docker` : `up` = 0 | `docker logs facein-docker-proxy` ; socket `/var/run/docker.sock` monté |
| `collecte_ok` = 0 (api, nodes, patroni, postgres, etcd, haproxy) | Passerelle injoignable : `docker logs facein-monitoring-readonly-proxy`, puis `curl -s http://127.0.0.1:18111/collecte/api` |
| `nginx` : `error` contient « CA NGINX introuvable » ou « invalide » | Vérifier `FACEIN_NGINX_CA` : CA racine, pas `fullchain.pem` |
| `facein.tls.ca_config_ok` = 0 | Vérifier `FACEIN_CA_CERT` et `FACEIN_NGINX_CA` : fichiers CA valides, lisibles et répertoires parents traversables ; lire `facein.tls.ca_errors` |
| Certificat « hors période de validité » | `openssl x509 -in <chemin-certificat> -noout -dates` |
| Données JSON détaillées | `python3 <FACEIN_CHECK_ABSOLUTE_PATH> <composant>` |
| TLS/PSK | Depuis VM2 : `zabbix_get -s <VM1> -k agent.ping --tls-connect psk --tls-psk-identity '<id>' --tls-psk-file /etc/zabbix/facein.psk` |

## 9. Tests de validation

```bash
cd monitoring/zabbix
make installer && make test           # tests unitaires, sans Docker
make verifier-template                # le YAML livré correspond au générateur
make config                           # Compose principal + supervision
# Environnement de test UNIQUEMENT : arrête réellement des conteneurs
ZABBIX_URL='https://<serveur-zabbix>' FACEIN_TESTS_DESTRUCTIFS=1 \
  ZABBIX_PASSWORD='...' make integration
ZABBIX_URL='https://<serveur-zabbix>' FACEIN_TESTS_DESTRUCTIFS=1 \
  ZABBIX_PASSWORD='...' make integration SCENARIOS="noeud etcd"
```

Scénarios : `api`, `noeud`, `quorum`, `postgres` (arrêt du leader et bascule), `etcd`,
`haproxy`, `disque` (seuil abaissé par macro : simulation), `redemarrage`. Le scénario
de certificat n'est pas inclus : l'agent est natif et ses fichiers surveillés sont
configurés hors du dépôt ; le test ne doit pas écrire dans un chemin de certificat supposé.
`make integration` charge `.env` s'il existe et filtre les conteneurs par projet Compose
(`FACEIN_DOCKER_PROJECT`, puis `COMPOSE_PROJECT_NAME`, par défaut `facein`) ; définir ces
variables si le déploiement utilise un nom de projet différent.

## 10. Désinstallation

```bash
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml rm -sf \
  docker-proxy monitoring-readonly-proxy
```
