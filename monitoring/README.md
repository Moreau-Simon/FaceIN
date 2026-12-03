# Supervision Zabbix de FaceIN

Supervision technique et opérationnelle de FaceIN avec **Zabbix 7.0** : API, nœuds
gRPC et consensus, PostgreSQL/Patroni, etcd, HAProxy, NGINX, conteneurs Docker,
certificats TLS/mTLS et hôte.

## Architecture native attendue

La supervision utilise l'agent Zabbix déjà installé sur VM1. Le dépôt ne déploie ni
serveur Zabbix, ni base Zabbix, ni deuxième agent. La PSK et la configuration TLS
existantes sont conservées ; `zabbix_setup.py` peut les aligner si les variables PSK
sont explicitement fournies.

Le collecteur est lancé par `facein.check[*]` depuis l'environnement native de l'agent.
Toutes les destinations sont configurables avec des variables d'environnement chargées
hors du dépôt, de préférence par un `EnvironmentFile=` systemd.

## Contenu

| Chemin | Rôle |
|---|---|
| `zabbix/facein_check.py` | Collecteur appelé par l'agent : 9 composants, sortie JSON |
| `zabbix/agent2/` | Exemple complémentaire du UserParameter `facein.check[*]` |
| `zabbix/docker-proxy/` | Proxy Docker en lecture seule (seul détenteur du socket Docker) |
| `zabbix/readonly-proxy/` | Passerelle de collecte (`127.0.0.1:18111`) : exécute le collecteur dans les réseaux Docker internes |
| `zabbix/scripts/verifier_exposition.py` | Contrôle CI : seuls NGINX et les deux proxies publient des ports |
| `zabbix/templates/generate_template.py` | Génère le template (source de vérité) |
| `zabbix/templates/facein_template.yaml` | Template importable « Template FaceIN Advanced Monitoring » |
| `zabbix/scripts/zabbix_setup.py` | Import du template, association à l'hôte existant (ou création configurée) et tableau de bord |
| `zabbix/tests/` | Tests unitaires et scénarios de panne (`tests/integration/`) |
| `zabbix/Makefile` | `make test`, `make template`, `make integration`... |
| `../docker-compose.monitoring.yml` | Bootstrap PostgreSQL et proxies de supervision locaux; les proxies sont repris en production (extends) |
| `../nodes/node/monitoring/etat.py` | État publié par chaque nœud (`GET /status`, port interne 9101) |

## Documentation

- [ARCHITECTURE.md](docs/ARCHITECTURE.md) : cartographie, flux de collecte, choix techniques
- [INSTALLATION.md](docs/INSTALLATION.md) : serveur, agent, import, hôte, macros, tableaux de bord
- [METRICS.md](docs/METRICS.md) : toutes les métriques et leur source
- [ALERTS.md](docs/ALERTS.md) : déclencheurs, gravités, seuils, dépendances, diagnostic
- [SECURITY.md](docs/SECURITY.md) : surface d'attaque, données collectées, risques connus
