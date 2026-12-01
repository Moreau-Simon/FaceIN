# Sécurité de la supervision

## Principes appliqués

| Exigence | Mise en œuvre |
|---|---|
| Collecte en lecture seule | Requêtes HTTP `GET` uniquement ; SQL via le rôle `zabbix_monitor` (`pg_monitor`, `default_transaction_read_only = on`, `statement_timeout` de 3 s côté client) ; proxy Docker refusant toute méthode autre que `GET` (405) |
| Aucune commande arbitraire | Une seule clé `facein.check[*]` ; le script n'accepte qu'un nom de composant d'une liste blanche ; aucun shell n'est invoqué ; `UnsafeUserParameters=0` fait refuser par l'agent lui-même `; \| & $ \` ( ) < >` (vérifié : `facein.check[api;id]` → « Character ";" is not allowed ») |
| Aucune clé privée collectée | Seuls les certificats publics sont montés dans l'agent (fichiers listés un par un dans `docker-compose.monitoring.yml`, jamais de `.key`) ; le collecteur ignore tout fichier `*.key`/`privkey*` et refuse un fichier contenant `PRIVATE KEY`, même nommé `.crt` (testé) |
| Aucun secret, jeton, preuve ou donnée biométrique | Les documents JSON ne contiennent que des compteurs, états et durées ; `/status` des nœuds ne publie ni nonce, ni preuve, ni engagement, ni identifiant d'utilisateur, ni dernière erreur brute (testé) ; le proxy Docker retire les variables d'environnement des conteneurs (testé) |
| Messages d'erreur sans secret | Tronqués à 160 caractères, `password=…`, `token=…` et identifiants d'URL (`://user:mdp@`) masqués (testé) |
| Délais bornés | 3 s par requête réseau (8 s pour Docker), délai de l'item 25 s, réponses limitées à 2 Mio |
| Pas d'interface d'administration exposée | Statistiques HAProxy (8404, 7000), `stub_status` NGINX (8080, adresses privées uniquement), `/status` des nœuds (9101), API Patroni et etcd : tous internes aux réseaux Docker, aucun port publié. Interface Zabbix de test sur `127.0.0.1:8081` uniquement |
| Droits minimaux | Agent sous l'utilisateur non privilégié de l'image officielle (uid 1997), `no-new-privileges` ; aucun certificat client mTLS (voir ci-dessous) |

## Pourquoi l'agent n'a pas de certificat client mTLS

Les nœuds acceptent tout client dont le certificat est signé par la CA de FaceIN, sans
vérifier son identité. Un certificat « supervision » pourrait donc appeler toutes les RPC
(`DemanderVote`, `RevoquerEngagement`...). La santé gRPC est donc contrôlée **par le nœud
lui-même** (avec sa propre identité) et publiée en lecture seule sur `/status`. L'agent
ne fait qu'une poignée de main TLS sans certificat pour lire le certificat servi.

> Recommandation hors périmètre de la supervision : faire vérifier par les nœuds le nom
> (CN/SAN) des clients mTLS selon la RPC appelée.

## Risques résiduels (documentés)

1. **Socket Docker** : il équivaut à un accès root sur l'hôte. Seul `docker-proxy` le monte
   (lecture seule au niveau du système de fichiers, ce qui ne restreint pas l'API Docker) ;
   le proxy n'expose que trois routes `GET` et filtre les réponses. Une faille dans le proxy
   donnerait le contrôle de l'hôte : il est isolé sur `reseau-supervision` (interne), sans
   port publié, et ne fait qu'une centaine de lignes relisibles. En production, préférer
   un hôte Docker dédié ou l'API Docker en TLS avec un compte restreint.
2. **Agent sur les réseaux internes** : l'agent rejoint `reseau-api`, `reseau-noeuds`,
   `reseau-postgres`, `reseau-patroni` et `reseau-entree`. Compromis, il pourrait joindre
   les API Patroni et etcd, **qui n'ont pas d'authentification** dans la configuration
   actuelle (y compris pour les opérations d'écriture). Recommandations : activer
   `restapi.authentication` de Patroni et l'authentification (ou mTLS) d'etcd.
3. **Communication serveur ↔ agent en clair** : sur `reseau-supervision` (interne). Hors
   de Docker, activer le chiffrement PSK ou certificat de Zabbix (`TLSConnect`,
   `TLSAccept`, `TLSPSKFile`).
4. **Compte Zabbix par défaut** : `Admin` / `zabbix` sur le serveur de test ; à changer
   au premier démarrage. `zabbix_setup.py` lit le mot de passe dans l'environnement et
   ne l'affiche jamais.
5. **Rôle `zabbix_monitor`** : `pg_monitor` donne accès aux vues de statistiques (dont le
   texte des requêtes en cours dans `pg_stat_activity`) ; le collecteur n'en lit que des
   compteurs et ne renvoie jamais de texte de requête.
