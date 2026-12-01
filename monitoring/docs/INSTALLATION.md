# Installation et exploitation

Toutes les commandes se lancent depuis la racine du dépôt, sauf mention contraire.

## 1. Prérequis

- La stack FaceIN de la branche `HA` (`docker-compose.yml`) et ses certificats :
  `certs/node-a.crt`, `node-b.crt`, `node-c.crt`, `api-gateway.crt`, la CA
  (`TLS_CA_CERT_HOST_PATH`) et le certificat NGINX (`NGINX_TLS_CERT_HOST_PATH`).
- Un fichier `.env` créé depuis `.env.example`, avec en plus :

```bash
ZABBIX_DB_PASSWORD=...          # base du serveur Zabbix de test
MONITORING_DB_PASSWORD=...      # rôle PostgreSQL zabbix_monitor (vide = pas de métriques SQL)
```

## 2. Serveur Zabbix

**Test / préproduction** : `docker-compose.monitoring.yml` fournit `zabbix-db`
(PostgreSQL 16), `zabbix-server` et `zabbix-web` (Zabbix 7.0, interface sur
`http://127.0.0.1:8081` uniquement).

**Production** : utiliser le serveur Zabbix 7.0 de l'organisation et ne déployer que
`zabbix-agent` et `docker-proxy` ; remplacer `ZBX_SERVER_HOST` de l'agent par l'adresse
du serveur ou du proxy Zabbix, qui doit pouvoir joindre l'agent sur le port 10050.

## 3. Démarrage de l'agent (et du serveur de test)

```bash
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml up -d --build
```

L'agent (`facein-zabbix-agent`) rejoint les réseaux internes de FaceIN, sans port publié.
Vérifier une collecte directement dans le conteneur :

```bash
docker exec facein-zabbix-agent zabbix_agent2 -t "facein.check[api]"
cd monitoring/zabbix && make collecte      # les 9 composants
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
ZABBIX_URL=http://127.0.0.1:8081 ZABBIX_USER=Admin ZABBIX_PASSWORD='...' \
  python monitoring/zabbix/scripts/zabbix_setup.py
```

Il importe `monitoring/zabbix/templates/facein_template.yaml`, crée le groupe `FaceIN`,
l'hôte `facein` (interface agent `zabbix-agent:10050`, en DNS) lié au template, et le
tableau de bord global **« FaceIN — alertes »** (problèmes par gravité + liste des alertes).

**Manuel** : *Collecte de données > Modèles > Importer* le fichier YAML ; créer l'hôte
`facein` avec une interface Agent `zabbix-agent`, port `10050`, « Connexion à : DNS » ;
lier le modèle « Template FaceIN Advanced Monitoring ».

Le tableau de bord **« FaceIN — vue globale »** est fourni par le template :
*Surveillance > Hôtes > facein > Tableaux de bord*. Il affiche l'état de l'API, du quorum
gRPC, du consensus, de Patroni, d'etcd, de HAProxy, de NGINX, des conteneurs, des
certificats et les ressources de l'hôte.

## 6. Macros

Toutes les valeurs par défaut sont dans le template ; les surcharger sur l'hôte `facein`
(*Configuration de l'hôte > Macros*). Liste complète et signification : [ALERTS.md](ALERTS.md).
Exemple : `{$FACEIN.API.LATENCY.WARN}` = `500` pour alerter dès 500 ms.

## 7. Notifications

Le template crée les déclencheurs ; l'envoi (courriel, Teams, Slack...) se configure dans
Zabbix : *Alertes > Types de média*, puis *Alertes > Actions > Actions de déclencheur*
avec une condition `Tag service equals facein` et, par exemple, gravité ≥ Haute.

## 8. Diagnostic

| Symptôme | Vérification |
|---|---|
| Items « Unknown metric facein.check » | Le fichier `/etc/zabbix/zabbix_agentd.d/facein.conf` est-il dans l'image ? `docker exec facein-zabbix-agent zabbix_agent2 -t "facein.check[api]"` |
| Alerte « aucune donnée de collecte » | `docker logs facein-zabbix-agent` ; interface de l'hôte disponible (icône ZBX verte) |
| `nodes` : `status_up` = 0 mais `transport_up` = 1 | Nœud d'une version sans `/status` (reconstruire l'image du nœud) ou `NODE_MONITORING_PORT=0` |
| `postgres` : `authentication failed` | Rôle `zabbix_monitor` absent ou mot de passe différent (étape 4) |
| `docker` : `up` = 0 | `docker logs facein-docker-proxy` ; socket `/var/run/docker.sock` monté |
| Certificat « hors période de validité » | `openssl x509 -in certs/node-a.crt -noout -dates` |
| Données JSON détaillées | `docker exec facein-zabbix-agent python3 /usr/local/lib/facein/facein_check.py <composant>` |

## 9. Tests de validation

```bash
cd monitoring/zabbix
make installer && make test           # 39 tests unitaires, sans Docker
make verifier-template                # le YAML livré correspond au générateur
make config                           # Compose principal + supervision
# Environnement de test UNIQUEMENT : arrête réellement des conteneurs
FACEIN_TESTS_DESTRUCTIFS=1 ZABBIX_PASSWORD='...' make integration
FACEIN_TESTS_DESTRUCTIFS=1 ZABBIX_PASSWORD='...' make integration SCENARIOS="noeud etcd"
```

Scénarios : `api`, `noeud`, `quorum`, `postgres` (arrêt du leader et bascule), `etcd`,
`haproxy`, `certificat`, `disque` (seuil abaissé par macro : simulation), `redemarrage`.

## 10. Désinstallation

```bash
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml rm -sf \
  zabbix-agent docker-proxy zabbix-web zabbix-server zabbix-db
```
