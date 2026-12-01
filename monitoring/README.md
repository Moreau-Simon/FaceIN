# Supervision Zabbix de FaceIN

Supervision technique et opérationnelle de FaceIN avec **Zabbix 7.0** : API, nœuds
gRPC et consensus, PostgreSQL/Patroni, etcd, HAProxy, NGINX, conteneurs Docker,
certificats TLS/mTLS et hôte.

## Démarrage rapide (test / préproduction)

```bash
cp .env.example .env            # puis remplacer toutes les valeurs « change-me »
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml up -d --build
ZABBIX_URL=http://127.0.0.1:8081 ZABBIX_USER=Admin ZABBIX_PASSWORD=zabbix \
  python monitoring/zabbix/scripts/zabbix_setup.py
```

Interface : <http://127.0.0.1:8081> (compte `Admin`, mot de passe `zabbix` à changer
immédiatement). Les données arrivent en 1 à 2 minutes ; les certificats sont relus
toutes les heures.

## Contenu

| Chemin | Rôle |
|---|---|
| `zabbix/facein_check.py` | Collecteur appelé par l'agent : 9 composants, sortie JSON |
| `zabbix/agent2/` | Image Zabbix Agent 2 + collecteur, paramètre utilisateur `facein.check[*]` |
| `zabbix/docker-proxy/` | Proxy Docker en lecture seule (seul détenteur du socket Docker) |
| `zabbix/templates/generate_template.py` | Génère le template (source de vérité) |
| `zabbix/templates/facein_template.yaml` | Template importable « Template FaceIN Advanced Monitoring » |
| `zabbix/scripts/zabbix_setup.py` | Import du template, création de l'hôte et du tableau de bord d'alertes |
| `zabbix/tests/` | Tests unitaires (39) et scénarios de panne (`tests/integration/`) |
| `zabbix/Makefile` | `make test`, `make template`, `make integration`... |
| `../docker-compose.monitoring.yml` | Déploiement de l'agent, du proxy et d'un serveur Zabbix de test |
| `../nodes/node/monitoring/etat.py` | État publié par chaque nœud (`GET /status`, port interne 9101) |

## Documentation

- [ARCHITECTURE.md](docs/ARCHITECTURE.md) : cartographie, flux de collecte, choix techniques
- [INSTALLATION.md](docs/INSTALLATION.md) : serveur, agent, import, hôte, macros, tableaux de bord
- [METRICS.md](docs/METRICS.md) : toutes les métriques et leur source
- [ALERTS.md](docs/ALERTS.md) : déclencheurs, gravités, seuils, dépendances, diagnostic
- [SECURITY.md](docs/SECURITY.md) : surface d'attaque, données collectées, risques connus
