# Sécurité de la supervision

## Principes appliqués

| Exigence | Mise en œuvre |
|---|---|
| Collecte en lecture seule | Requêtes HTTP `GET` uniquement ; SQL via le rôle `zabbix_monitor` (`pg_monitor`, `default_transaction_read_only = on`, `statement_timeout` de 3 s côté client) ; proxy Docker refusant toute méthode autre que `GET` (405) |
| Aucune commande arbitraire | Une seule clé `facein.check[*]` ; le script n'accepte qu'un nom de composant d'une liste blanche ; aucun shell n'est invoqué ; `UnsafeUserParameters=0` fait refuser par l'agent lui-même `; \| & $ \` ( ) < >` (vérifié : `facein.check[api;id]` → « Character ";" is not allowed ») |
| Aucune clé privée collectée | L'agent natif lit les certificats publics des chemins configurés par `FACEIN_CERT_GLOB` ; le collecteur ignore tout fichier `*.key`/`privkey*` et refuse un fichier contenant `PRIVATE KEY`, même nommé `.crt` (testé) |
| Aucun secret, jeton, preuve ou donnée biométrique | Les documents JSON ne contiennent que des compteurs, états et durées ; `/status` des nœuds ne publie ni nonce, ni preuve, ni engagement, ni identifiant d'utilisateur, ni dernière erreur brute (testé) ; le proxy Docker retire les variables d'environnement des conteneurs (testé) |
| Messages d'erreur sans secret | Tronqués à 160 caractères, `password=…`, `token=…` et identifiants d'URL (`://user:mdp@`) masqués (testé) |
| Délais bornés | 3 s par requête réseau (8 s pour Docker), délai de l'item 25 s, réponses limitées à 2 Mio |
| Pas d'interface d'administration exposée publiquement | Aucun port applicatif, de base ou d'administration n'est publié (réseaux Docker internes) ; seul le frontal NGINX publie volontairement 80/443 en production. `docker-proxy` est lié à `127.0.0.1:${FACEIN_DOCKER_PROXY_PORT:-2375}` et `monitoring-readonly-proxy` à `127.0.0.1:18111`. Le serveur Zabbix existant est géré hors de Compose |
| Droits minimaux | Agent natif exécuté sous l'utilisateur système configuré pour Zabbix ; `no-new-privileges` sur les proxies ; passerelle Patroni/etcd avec routes GET en liste blanche ; aucun certificat client mTLS (voir ci-dessous) |

## Pourquoi l'agent n'a pas de certificat client mTLS

Les nœuds acceptent tout client dont le certificat est signé par la CA de FaceIN, sans
vérifier son identité. Un certificat « supervision » pourrait donc appeler toutes les RPC
(`DemanderVote`, `RevoquerEngagement`...). La santé gRPC est donc contrôlée **par le nœud
lui-même** (avec sa propre identité) et publiée en lecture seule sur `/status`. La sonde
TLS générique ne vérifie que NGINX; elle ne contacte pas les ports gRPC mTLS des nœuds.

> Recommandation hors périmètre de la supervision : faire vérifier par les nœuds le nom
> (CN/SAN) des clients mTLS selon la RPC appelée.

## Risques résiduels (documentés)

1. **Socket Docker** : il équivaut à un accès root sur l'hôte. Seul `docker-proxy` le monte
   (lecture seule au niveau du système de fichiers, ce qui ne restreint pas l'API Docker) ;
   le proxy n'expose que trois routes `GET` et filtre les réponses. Son API est publiée
   uniquement sur le loopback de VM1 : un processus local compromis pourrait l'interroger.
   Une faille dans le proxy donnerait le contrôle de l'hôte. En production, préférer un
   hôte Docker dédié ou l'API Docker en TLS avec un compte restreint.
2. **Services de gestion Patroni/etcd** : leurs API internes ne sont pas authentifiées,
   mais leurs ports ne sont pas publiés sur l'hôte. L'agent passe par
   `monitoring-readonly-proxy`, lié au loopback, qui n'offre que
   `GET /collecte/<composant>` (exécution du collecteur, requêtes `GET` et SQL en
   lecture seule) et `GET /nginx_status` ; il ne relaie aucune requête arbitraire,
   refuse les redirections upstream et toute autre méthode. Il est relié à tous les
   réseaux qu'il supervise : un processus local de VM1 peut donc lire ces métriques,
   mais pas modifier un service. Les conteneurs connectés au réseau interne `reseau-patroni` peuvent
   toujours joindre directement ces API.
   Une compromission d'un de ces conteneurs reste donc dans le périmètre de confiance
   du cluster.
3. **Communication serveur ↔ agent** : elle passe par le réseau entre VM2 et VM1, pas
   par un réseau Docker interne. Conserver la configuration TLS/PSK Zabbix existante.
4. **Compte Zabbix** : utiliser un compte autorisé sur le serveur Zabbix existant.
   `zabbix_setup.py` lit son mot de passe dans l'environnement et ne l'affiche jamais.
5. **Rôle `zabbix_monitor`** : `pg_monitor` donne accès aux vues de statistiques (dont le
   texte des requêtes en cours dans `pg_stat_activity`) ; le collecteur n'en lit que des
   compteurs et ne renvoie jamais de texte de requête.
6. **Réseaux Docker internes** : les réseaux applicatifs sont `internal: true`, ce qui
   supprime la sortie réseau directe des conteneurs et empêche Docker de publier leurs
   ports. Seuls deux réseaux ne sont pas internes : `reseau-public` (NGINX, 80/443) et
   `reseau-supervision` (`docker-proxy` et `monitoring-readonly-proxy`, publiés sur
   `127.0.0.1`). `scripts/verifier_exposition.py`, exécuté par la CI, refuse toute autre
   publication ou tout autre réseau non interne.
