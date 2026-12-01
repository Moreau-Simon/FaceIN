# FaceIN
Authentification biométrique décentralisée : L'objectif est de permettre à un utilisateur de s'authentifier par biométrie sans jamais transmettre ni stocker sa donnée brute sur le réseau ou les serveurs.

## Base de données

Le déploiement PostgreSQL HA (Patroni, etcd et HAProxy) est documenté dans
[database/README.md](./database/README.md). Il nécessite un fichier `.env`
local créé depuis `.env.example`.

Le point d'entrée HTTPS NGINX, le routage de l'API et l'installation des
certificats sont documentés dans [nginx/README.md](./nginx/README.md).
