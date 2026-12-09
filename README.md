# FaceIN

FaceIN est un système d’authentification biométrique décentralisé. Le navigateur
calcule localement les caractéristiques biométriques et la preuve cryptographique ;
le réseau reçoit une preuve, pas l’image du visage ni son vecteur biométrique brut.

## Composants

- [`client_api/`](client_api/README.md) : interface d’inscription et de connexion,
  caméra, défis de vie et génération de preuve ZKP.
- `api/` : API FastAPI, inscription, authentification, WebAuthn et accès aux nœuds.
- [`backoffice/`](backoffice/README.md) : tableau de bord servi par l’API à
  `/backoffice/`, avec données opérationnelles réelles.
- `database/` : schéma PostgreSQL et migrations.
- `nodes/` : réseau gRPC chargé de vérifier les preuves et de participer au quorum.

## Démarrage avec Docker Compose

1. Copiez `.env.example` vers `.env`, puis remplacez les valeurs de développement
   et les secrets. Générez notamment le jeton du backoffice avec
   `openssl rand -hex 32`.
2. Vérifiez les prérequis et certificats décrits dans [`nodes/README.md`](nodes/README.md)
   et les ressources client décrites dans [`client_api/README.md`](client_api/README.md).
3. Lancez les services :

   ```bash
   docker compose up --build
   ```

Seul NGINX est publié (HTTPS sur `localhost`, ports 443 et 8443) ; ses certificats doivent être
créés au préalable (voir [`nginx/README.md`](nginx/README.md)). `.env` doit
définir au moins `POSTGRES_PASSWORD`, `APP_DB_PASSWORD`, `JWT_SECRET_KEY` et
`FACEIN_CHALLENGE_SECRET`, sans quoi
Docker Compose refuse de démarrer.

Accès locaux :

- Site FaceIN (React, compilé dans l'image NGINX) : <https://localhost/>
- Pop-up FaceIN : <https://localhost/popup/>
- Site partenaire de démonstration (NovaPay) : <https://localhost:8443/demo/>
  (origine distincte de la pop-up : la démo ne peut pas lire ses données locales)
- Backoffice : <https://localhost:9443/backoffice/> (port d’administration,
  publié sur 127.0.0.1 seulement : jamais exposé par Tailscale Funnel, voir
  [nginx/README.md](nginx/README.md#administration--port-9443-jamais-public))
- API : <https://localhost/api/health>

Le backoffice demande le `BACKOFFICE_ADMIN_TOKEN` configuré pour l’API. Sans ce
jeton, ses routes administratives restent désactivées. Docker Compose configure
PostgreSQL ; hors Compose, le stockage mémoire est volatile par défaut.

## Documentation détaillée

- [Client, installation, flux et limites du test de vie](client_api/README.md)
- [Backoffice, accès et données exposées](backoffice/README.md)
- [Tests backend](api/tests/README.md)
- [Configuration et fonctionnement des nœuds](nodes/README.md)

Les défis de vie et l’analyse anti-photo côté navigateur renforcent la détection
des attaques simples, mais ne constituent pas une preuve matérielle de présence
physique. Leurs limites et celles des passkeys sont décrites dans le guide client.

## Base de données et point d'entrée HTTPS

Le déploiement PostgreSQL HA (Patroni, etcd et HAProxy) est documenté dans
[database/README.md](./database/README.md). Il nécessite un fichier `.env`
local créé depuis `.env.example`.

Le point d'entrée HTTPS NGINX, le routage de l'API et l'installation des
certificats sont documentés dans [nginx/README.md](./nginx/README.md).
