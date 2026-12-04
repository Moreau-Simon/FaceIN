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

Accès locaux :

- Client : <http://localhost:3000/>
- Documentation API : <http://localhost:8000/docs>
- Backoffice : <http://localhost:8000/backoffice/>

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
