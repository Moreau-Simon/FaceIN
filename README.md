# FaceIN

**Authentification biométrique par le visage, décentralisée et respectueuse de la vie privée : aucune donnée biométrique brute ne quitte l'appareil de l'utilisateur.**

[![CI](https://github.com/Moreau-Simon/FaceIN/actions/workflows/ci.yml/badge.svg?branch=develop)](https://github.com/Moreau-Simon/FaceIN/actions/workflows/ci.yml)
![Python 3.12](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/API-FastAPI-009688?logo=fastapi&logoColor=white)
![gRPC mTLS](https://img.shields.io/badge/n%C5%93uds-gRPC%20%2B%20mTLS-244c5a)
![ZKP Groth16](https://img.shields.io/badge/ZKP-Groth16%20%2F%20BN254-6f42c1)
![PostgreSQL 16](https://img.shields.io/badge/PostgreSQL-16%20%2B%20Patroni-4169E1?logo=postgresql&logoColor=white)
![React + Vite](https://img.shields.io/badge/site-React%20%2B%20Vite-61DAFB?logo=react&logoColor=black)
![Docker Compose](https://img.shields.io/badge/d%C3%A9ploiement-Docker%20Compose-2496ED?logo=docker&logoColor=white)

> [!NOTE]
> Ce document décrit l'état de la branche `develop`, qui contient l'ensemble du projet. La branche par défaut du dépôt n'en reflète pas le contenu.

---

## Table des matières

1. [Présentation](#1-présentation)
2. [Fonctionnement de bout en bout](#2-fonctionnement-de-bout-en-bout)
3. [Gestion du compte et des autorisations](#3-gestion-du-compte-et-des-autorisations)
4. [Architecture](#4-architecture)
5. [Sécurité et vie privée](#5-sécurité-et-vie-privée)
6. [Démarrage rapide](#6-démarrage-rapide)
7. [Configuration](#7-configuration)
8. [API : endpoints principaux](#8-api--endpoints-principaux)
9. [Intégration d'un site partenaire](#9-intégration-dun-site-partenaire)
10. [Tests et intégration continue](#10-tests-et-intégration-continue)
11. [Structure du dépôt](#11-structure-du-dépôt)
12. [Démonstration et production : ce qui change](#12-démonstration-et-production--ce-qui-change)
13. [Dépannage](#13-dépannage)
14. [Documentation liée](#14-documentation-liée)
15. [Licence](#15-licence)

---

## 1. Présentation

FaceIN permet de s'authentifier avec son visage, sur le site FaceIN comme sur des sites partenaires, **sans jamais transmettre ni stocker de donnée biométrique brute** sur le réseau ou sur les serveurs.

Le principe repose sur trois idées :

- **Le visage reste sur l'appareil.** Le navigateur détecte le visage, en extrait un descripteur de 128 composantes (face-api.js) et conserve le modèle de référence (vecteur et sel) **chiffré en AES-GCM** dans IndexedDB. Aucune image ni aucun vecteur n'est envoyé.
- **Un engagement est enregistré une fois.** À l'inscription, le navigateur calcule un engagement Poseidon salé du vecteur de référence. Seul cet engagement est transmis, puis répliqué sur trois nœuds de vérification. Le sel n'est jamais envoyé : connaître le visage ne suffit pas à recalculer l'engagement.
- **Chaque connexion produit une preuve à divulgation nulle de connaissance (ZKP).** Le navigateur prouve, avec une preuve Groth16, qu'il connaît un vecteur proche du vecteur engagé, sans révéler ni l'un ni l'autre. La preuve est liée à un nonce à usage unique, vérifiée par l'API puis par un quorum de nœuds (2 sur 3), avant l'émission d'un jeton JWT.

La présence réelle de l'utilisateur est garantie par une **passkey WebAuthn obligatoire** (Windows Hello, Face ID, Touch ID, clé FIDO2…), complétée par des défis de vivacité tirés par le serveur. Les limites exactes de chaque mécanisme sont décrites dans [docs/SECURITE_PREUVE.md](docs/SECURITE_PREUVE.md).

---

## 2. Fonctionnement de bout en bout

### 2.1 Inscription

1. **Préparation** : `POST /api/inscription/preparer` renvoie les défis de vie de l'inscription et les options de création de passkey. Aucun état n'est conservé côté serveur : le nonce d'inscription, les défis et la demande de passkey sont authentifiés par HMAC (`FACEIN_CHALLENGE_SECRET`).
2. **Capture et défis de vie** : le navigateur capture 5 descripteurs cohérents (un seul visage, la même personne qu'au début des défis) et exécute les défis actifs (clignement, rotations, sourire, tête haut/bas) analysés par MediaPipe Face Landmarker, avec une analyse passive anti-falsification (texture, moiré, relief, micro-mouvement).
3. **Engagement** : le navigateur calcule l'engagement Poseidon salé du vecteur de référence (circomlibjs), puis chiffre le modèle (vecteur et sel) dans IndexedDB. Avec l'extension PRF, la clé de chiffrement provient de la passkey et n'est stockée nulle part ; sinon, une clé AES non extractible est utilisée.
4. **Passkey** : une passkey découvrable est créée sur l'appareil (`FACEIN_PASSKEY_OBLIGATOIRE`, toujours active en production).
5. **Enregistrement** : `POST /api/register` reçoit l'identifiant public, l'adresse e-mail, l'engagement, le rapport de défis et la clé publique de la passkey. L'engagement est propagé aux nœuds : **sans quorum (2 nœuds sur 3), le compte est annulé** (503) et rien ne reste en base.

### 2.2 Circuit ZKP

Le circuit [`circuits/distance.circom`](circuits/distance.circom) (circom 2.1, courbe BN254, système de preuve Groth16) établit que celui qui produit la preuve connaît :

- un vecteur de référence et un sel dont l'arbre Poseidon vaut l'engagement enregistré ;
- un vecteur du jour dont la distance euclidienne au carré au vecteur de référence est inférieure ou égale à `seuilMax` (16 000 000, soit 0,40 avant la mise à l'échelle ×10 000) ;
- des composantes bornées dans `[-16384, 16383]`, ce qui interdit tout débordement modulo p.

| Signaux publics | Entrées privées |
|---|---|
| `engagementAttendu`, `seuilMax`, `nonceHi`, `nonceLo` | `vecteurOriginal`, `vecteurDuJour` (128 composantes chacun), `sel` |

[`circuits/build.sh`](circuits/build.sh) compile le circuit, réalise le setup Groth16 et copie les artefacts (`distance.wasm`, `distance.zkey`, `verification_key.json`) vers `client_api/circuit/`, `frontend/public/facein/circuit/` et `nodes/shared/`, avec leurs empreintes dans `client_api/circuit/SHA256SUMS`.

### 2.3 Connexion

```mermaid
sequenceDiagram
    autonumber
    participant N as Navigateur
    participant A as API (FastAPI)
    participant I as Nœud initiateur
    participant P as Nœuds pairs
    N->>A: GET /api/nonce/{user_id}
    A->>I: DemanderNonce (gRPC, mTLS)
    I-->>A: nonce 256 bits (durée de vie 120 s)
    A-->>N: nonce + défis de vie signés + paramètres WebAuthn
    Note over N: Défis de vie, capture,<br/>preuve Groth16 liée au nonce,<br/>assertion de passkey
    N->>A: POST /api/authenticate
    Note over A: Format du nonce, site partenaire,<br/>signaux publics, défis, passkey,<br/>vérification locale de la preuve
    A->>I: VerifierPreuve
    Note over I: Consommation atomique du nonce<br/>et vérification Groth16
    I->>P: DemanderVote
    P-->>I: votes
    I-->>A: consensus (2/3 requis)
    A-->>N: jeton JWT (audience = site demandeur)
```

1. **Nonce** : `GET /api/nonce/{user_id}` demande un nonce à un nœud. Il est généré par `secrets.token_hex(32)` (256 bits), gardé en mémoire du nœud émetteur pendant 120 secondes et à usage unique. L'API ne conserve que son empreinte SHA-256, pour les métriques du backoffice. La réponse contient aussi la liste ordonnée des défis de vie, dérivés du nonce par HMAC, et le challenge WebAuthn, lui aussi dérivé du nonce.
2. **Preuve** : le navigateur exécute les défis, capture le vecteur du jour, génère la preuve Groth16 (snarkjs) et signe le challenge avec la passkey.
3. **Contrôles de l'API** (`POST /api/authenticate`) :
   - format du nonce (64 caractères hexadécimaux) ;
   - site demandeur déclaré et actif, puis autorisation de l'utilisateur pour ce site, **avant** toute vérification coûteuse (le nonce n'est pas consommé) : un lien dont l'accès a été retiré est refusé et, avec `STRICT_SERVICE_AUTH=true`, seul un lien actif est accepté ;
   - signaux publics conformes à l'engagement enregistré, au seuil et au nonce ;
   - rapport de défis de vie (jeton HMAC, expiration, liste exacte et ordonnée, plausibilité temporelle) et assertion WebAuthn avec vérification de l'utilisateur ;
   - vérification locale de la preuve Groth16.
4. **Consensus** : l'API transmet la preuve au réseau. Le nœud initiateur consomme le nonce de façon atomique (propriétaire, service et expiration vérifiés avant suppression), vérifie la preuve et l'engagement, puis interroge ses pairs (`DemanderVote`). Le seuil est de 2 votes, avec un délai de 1 500 ms par pair (`nodes/shared/config/noeuds.yaml`). En cas d'indisponibilité, l'API bascule sur le nœud suivant (`GRPC_CONNECT_TIMEOUT_SECONDS`, `FACEIN_NODE_COOLDOWN_SECONDS`).
5. **Jeton** : l'API émet un JWT HS256 (`iss` = `facein-api`, `aud` = identifiant du partenaire, ou `facein-web` pour l'espace FaceIN, `jti` unique, durée `JWT_EXPIRATION_SECONDS`, 3 600 s par défaut).
6. **Journal** : chaque tentative est enregistrée dans `evenements_authentification` avec le site demandeur (identifiant du partenaire, ou `facein`), le `jti` du jeton émis, son expiration et, le cas échéant, sa fin (révocation). Ces colonnes proviennent de la migration `013_connexions_par_site`. Ni la preuve ni le nonce brut n'y figurent.
7. **Lien avec le site partenaire** : à la première connexion réussie auprès d'un partenaire, l'API crée le lien entre l'utilisateur et ce site (table `autorisations_service`, statut `actif`). Un lien existant n'est pas modifié, et un échec d'enregistrement n'annule pas une connexion déjà acceptée.

### 2.4 Révocation et synchronisation Merkle

- **Fin de session** : `POST /api/session/fin` révoque le jeton présenté.
- **Fin d'une connexion** : `POST /api/compte/connexions/{id}/fin` révoque le jeton d'une connexion en cours, y compris celui reçu par un site partenaire. Les jetons révoqués sont conservés dans `tokens_revoques` jusqu'à leur expiration.
- **Suppression du compte** (`DELETE /api/compte`, droit à l'effacement) : l'engagement est d'abord révoqué sur les nœuds, **avec quorum obligatoire** (sinon 503 et rien n'est supprimé), puis l'utilisateur et ses données sont supprimés, la racine de Merkle est recalculée et le jeton est révoqué. Le client efface ensuite le modèle de son IndexedDB. Un administrateur peut faire de même depuis le backoffice (`DELETE /api/admin/users/{user_id}`, voir [section 3.3](#33-suppression-dun-compte)).
- **Synchronisation** : les nœuds échangent leurs racines de Merkle toutes les 10 secondes (`sync_merkle.intervalle_secondes`). Un nœud resté hors ligne reçoit ainsi les engagements et les révocations manqués. À la révocation, un nœud efface l'engagement et ne garde qu'une marque (empreinte SHA-256 et horodatage) qui empêche un pair en retard de le réintroduire ; ces marques sont supprimées après `ENGAGEMENTS_RETENTION_REVOCATION_JOURS` jours (90 par défaut).
- **Contrôle** : `GET /api/merkle/consensus` compare les racines de Merkle des nœuds.

---

## 3. Gestion du compte et des autorisations

L'espace client (`/espace` du site React) et le backoffice s'appuient sur les mêmes données serveur : connexions journalisées par site, liens entre utilisateurs et sites partenaires, et suppression de compte avec révocation préalable sur les nœuds.

### 3.1 Connexions par site

L'espace client affiche le compte (identifiant et adresse e-mail, `GET /api/compte`) et lit les connexions depuis l'API (`GET /api/compte/connexions`) : les mêmes données sont visibles sur tous les appareils. L'ancien historique conservé dans `localStorage` n'est plus utilisé et il est effacé à l'ouverture de l'espace.

Chaque connexion indique le site demandeur (l'espace FaceIN ou un partenaire), sa date et son statut : `active`, `ended`, `expired` ou `refused`.

- Une connexion en cours peut être terminée : pour la session courante, il s'agit d'une déconnexion complète ; pour une autre connexion, le jeton est révoqué côté serveur (`POST /api/compte/connexions/{id}/fin`).
- Pour un site partenaire, l'action « Révoquer le jeton » empêche ce site de faire vérifier le jeton par FaceIN. Elle ne ferme pas la session déjà ouverte chez lui.

### 3.2 Sites autorisés

La section « Sites autorisés » de l'espace client liste les sites partenaires auxquels l'utilisateur s'est déjà connecté (`GET /api/compte/sites`) : nom du site, origine déclarée, date d'autorisation, dernière connexion réussie et état de l'accès (« Autorisé » ou « Accès retiré »).

Aucune démarche n'est nécessaire : le lien est créé automatiquement par `POST /api/authenticate` à la première connexion réussie auprès du partenaire. Un site partenaire ne reçoit que l'identifiant et l'adresse e-mail déclarée de l'utilisateur.

> [!NOTE]
> Le retrait d'un lien depuis l'espace client n'est pas encore proposé.

### 3.3 Suppression d'un compte

| Depuis | Route | Déroulement |
|---|---|---|
| Espace client | `DELETE /api/compte` | Bouton « Supprimer mon compte », puis confirmation explicite. Le modèle chiffré est ensuite effacé de l'appareil. |
| Backoffice | `DELETE /api/admin/users/{user_id}` | Bouton « Supprimer » dans l'onglet « Utilisateurs & Engagements », puis boîte de confirmation (Échap ou « Annuler » ne suppriment rien). |

Dans les deux cas, un engagement encore actif est d'abord révoqué sur les nœuds, **avec quorum obligatoire** : sans quorum, la réponse est 503 et aucune donnée n'est supprimée. L'utilisateur et ses données, liens avec les sites partenaires compris, sont ensuite supprimés, puis la racine de Merkle est recalculée. Ses jetons sont refusés puisque le compte n'existe plus. Le pseudo et l'adresse e-mail redeviennent libres, et le journal d'audit garde la trace des opérations sous forme anonymisée.

### 3.4 Backoffice

La console d'administration ([`backoffice/`](backoffice)) est servie sur le port 9443 uniquement. Elle s'appuie sur `/api/admin/*` et ne contient aucune donnée de démonstration. Ses onglets :

- **Vue d'ensemble** : état du service et alertes, activité sur 7 jours, motifs de refus, comptes les plus refusés, dernières tentatives ;
- **Utilisateurs & Engagements** : engagements enregistrés, historique d'un utilisateur, révocation d'un engagement et **suppression d'un compte** ;
- **Sites partenaires** : ajout, modification, désactivation, réactivation, suppression ;
- **Journal d'audit ZKP** : filtres par période, résultat, motif, nœud et **site** (identifiant du partenaire ou `facein`), avec une colonne « Site » ;
- **Nœuds & Maintenance** : répartition des votes et supervision des nœuds gRPC ;
- **Messages** du formulaire de contact.

Le jeton administrateur reste uniquement en mémoire de l'onglet. Pour accéder au port 9443 depuis un poste distant, utilisez `tailscale serve` ou un tunnel SSH, comme décrit dans [nginx/README.md](nginx/README.md#administration--port-9443-jamais-public).

---

## 4. Architecture

```mermaid
flowchart LR
    U([Navigateur])

    subgraph EDGE["Entrée HTTPS"]
        NG["NGINX<br/>443 : site, pop-up, API<br/>8443 : démo partenaire<br/>9443 : administration"]
        CA["client_api<br/>pop-up FaceIN"]
    end

    subgraph APP["Passerelle"]
        HA["HAProxy API"]
        A1["api"]
        A2["api-2"]
    end

    subgraph NET["Réseau de vérification (gRPC + mTLS)"]
        NA["node-a"]
        NB["node-b"]
        NC["node-c"]
    end

    subgraph DB["PostgreSQL haute disponibilité (TLS)"]
        HP["HAProxy PostgreSQL<br/>5000 écriture / 5001 lecture"]
        P1["pg-1"]
        P2["pg-2"]
        P3["pg-3"]
        E["etcd x3"]
        BK["pg-backup"]
    end

    subgraph MON["Supervision"]
        DP["docker-proxy"]
        RP["monitoring-readonly-proxy"]
        Z["Agent Zabbix (VM1)"]
    end

    U --> NG
    NG --> CA
    NG --> HA
    HA --> A1
    HA --> A2
    A1 --> NA
    A1 --> NB
    A1 --> NC
    A2 --> NA
    A2 --> NB
    A2 --> NC
    NA <--> NB
    NB <--> NC
    NA <--> NC
    A1 --> HP
    A2 --> HP
    HP --> P1
    HP --> P2
    HP --> P3
    P1 --- E
    P2 --- E
    P3 --- E
    BK --> HP
    Z --> DP
    Z --> RP
```

| Composant | Rôle |
|---|---|
| **NGINX** | Unique point d'entrée publié. Redirige HTTP vers HTTPS, sert le site React compilé dans son image, relaie `/popup/` vers `client_api` et `/api/` vers le HAProxy de l'API. Sert la démo partenaire sur une origine distincte (port 8443) et l'administration sur le port 9443, publié sur `127.0.0.1` uniquement. |
| **Passerelle FastAPI** | Deux instances (`api`, `api-2`) derrière HAProxy, avec affinité par adresse IP. Elles partagent PostgreSQL, les secrets du `.env` et les certificats mTLS. HAProxy contrôle `/api/health/live`. |
| **Nœuds de vérification** | Trois instances (`node-a`, `node-b`, `node-c`) du même code, configurées par `NODE_ID`, `NODE_PORT` et `PEERS`. Elles émettent les nonces, vérifient les preuves Groth16, votent, conservent les engagements et se synchronisent par arbre de Merkle. |
| **PostgreSQL HA** | Trois instances PostgreSQL 16 gérées par Patroni, un quorum etcd de trois membres, un HAProxy (écriture sur le primaire, lecture sur les réplicas) et le service `pg-backup`. Tous les flux sont chiffrés avec une autorité dédiée. |
| **client_api** | Pop-up FaceIN (capture, défis de vie, preuve ZKP), servie par NGINX sur `/popup/`. |
| **Supervision** | Deux proxies publiés sur `127.0.0.1` (`docker-proxy`, `monitoring-readonly-proxy`) interrogés par l'agent Zabbix natif de la VM. |

Les réseaux Docker sont segmentés et déclarés `internal: true` : NGINX n'a aucun accès direct à PostgreSQL, à etcd ni aux nœuds, et les API n'accèdent à PostgreSQL qu'au travers de son HAProxy. La matrice complète des réseaux figure dans [nginx/README.md](nginx/README.md#segmentation-des-réseaux-docker).

### 4.1 Services gRPC des nœuds

Les contrats sont définis dans [`nodes/shared/proto/`](nodes/shared/proto).

| Fichier | Service | RPC |
|---|---|---|
| `verification.proto` | `VerificationService` | `DemanderNonce`, `VerifierPreuve`, `EnregistrerEngagement`, `RevoquerEngagement`, `SynchroniserEngagements`, `RecupererDonneeAide` |
| `consensus.proto` | `ConsensusService` | `DemanderVote` |
| `sync.proto` | `SyncService` | `EchangerRacine`, `RecupererBranche`, `Heartbeat` |
| `revocation.proto` | `RevocationService` | `PropagerRevocation`, `VerifierFraicheur` |

Chaque nœud expose aussi le protocole standard `grpc.health.v1` (utilisé par le contrôle de santé Docker, en mTLS) et un état en lecture seule `GET /status` sur le port interne 9101, lu par la supervision.

### 4.2 Ports

| Port | Service | Exposition |
|---|---|---|
| `80` | NGINX : redirection vers HTTPS | `127.0.0.1` en développement, toutes les interfaces en production |
| `443` | NGINX : site, pop-up `/popup/`, API `/api/` | `127.0.0.1` en développement, toutes les interfaces en production |
| `8443` | NGINX : site partenaire de démonstration `/demo/` | `127.0.0.1` en développement ; non publié par `docker-compose.prod.yml` |
| `9443` | NGINX : backoffice et `/api/admin/` | `127.0.0.1` uniquement, en développement comme en production |
| `2375` | `docker-proxy` (API Docker en lecture seule) | `127.0.0.1`, avec la surcharge de supervision |
| `18111` | `monitoring-readonly-proxy` (passerelle de collecte) | `127.0.0.1`, avec la surcharge de supervision |
| `8000` | HAProxy API et instances `api`, `api-2` | interne |
| `50051`, `50052`, `50053` | `node-a`, `node-b`, `node-c` (gRPC + mTLS) | interne |
| `9101` | État de supervision des nœuds (`/status`) | interne |
| `5000`, `5001`, `7000` | HAProxy PostgreSQL : écriture, lecture, statistiques | interne |
| `8008` | API REST Patroni (HTTPS) | interne |
| `2379`, `2380`, `2381` | etcd : clients (TLS), pairs (mTLS), métriques | interne |
| `3000` | `client_api` | interne |
| `8080` | NGINX : `/healthz` et `stub_status` | interne |

---

## 5. Sécurité et vie privée

### 5.1 Données traitées

| Donnée | Où elle se trouve |
|---|---|
| Images du visage, vecteur facial, sel | **Uniquement sur l'appareil** ; le modèle de référence est chiffré en AES-GCM dans IndexedDB |
| Engagement Poseidon salé | Base PostgreSQL et nœuds de vérification |
| Identifiant public, adresse e-mail déclarée, consentement horodaté | Base PostgreSQL |
| Clé publique de la passkey | Base PostgreSQL (`cles_webauthn`) |
| Preuve ZKP, rapport de défis | Transmis à la connexion, jamais stockés |
| Nonce | Mémoire du nœud émetteur (120 s) ; empreinte SHA-256 seule côté API |

### 5.2 Mesures en place

- **mTLS entre l'API et les nœuds, et entre les nœuds** : chaque composant présente un certificat signé par la CA interne. En plus, chaque méthode sensible n'accepte que certaines identités de certificat (CN ou SAN DNS), configurables par `GRPC_CLIENTS_ENGAGEMENTS`, `GRPC_CLIENTS_SYNCHRONISATION`, `GRPC_CLIENTS_VERIFICATION` et `GRPC_CLIENTS_PAIRS`. Un autre client reçoit `PERMISSION_DENIED`.
- **Quorum strict** : inscription, authentification, révocation et suppression de compte exigent 2 nœuds sur 3. Les votes de consensus ne sont jamais simulés, quel que soit l'environnement.
- **Nonces anti-rejeu** : 256 bits, usage unique, durée de vie de 120 s, consommation atomique côté nœud. La preuve, les défis de vie et le challenge de passkey sont tous liés au nonce et au site demandeur.
- **Passkeys WebAuthn** : obligatoires à l'inscription et à chaque connexion, avec vérification de l'utilisateur. Elles sont découvrables : `/api/nonce` n'expose jamais la liste des identifiants d'un compte.
- **Vivacité vérifiée côté serveur** : les défis sont tirés et signés par le serveur, puis l'ordre, l'expiration et la chronologie du rapport sont contrôlés. Le rapport étant produit par le navigateur, il ne prouve pas à lui seul l'exécution des gestes : c'est la passkey qui apporte la garantie matérielle.
- **JWT révocables** : audience propre à chaque partenaire, `jti` unique, liste de révocation persistante, rotation de clé possible avec `JWT_SECRET_KEY_PREVIOUS`. En production, l'absence de `JWT_SECRET_KEY` empêche le démarrage.
- **Limitation de débit** : fenêtre glissante d'une minute par adresse IP (et par identifiant sur certaines routes), réglable par `RATE_LIMIT_<ROUTE>`. Exemples de quotas par défaut : 15 pour `/api/authenticate`, 30 pour `/api/nonce`, 10 pour l'inscription, 3 pour le formulaire de contact, 120 pour `/api/admin/*`. `X-Forwarded-For` n'est accepté que depuis `TRUSTED_PROXY_IPS`. Le limiteur est en mémoire par instance.
- **Surface réduite** : requêtes limitées à 1 Mo par l'API, CORS fermé par défaut, détail de santé (`/api/health`) réservé au réseau interne (le public ne reçoit que `{"statut": ...}`), administration absente du port public.
- **Base de données** : rôle applicatif `facein_app` limité aux données (aucun DDL), schéma détenu par un rôle sans connexion, connexions en clair rejetées par `pg_hba`.

### 5.3 RGPD

| Donnée | Durée de conservation | Réglage |
|---|---|---|
| Événements d'authentification | 90 jours | `FACEIN_RETENTION_EVENEMENTS_JOURS` |
| Messages du formulaire de contact | 365 jours | `FACEIN_RETENTION_CONTACT_JOURS` |
| Nonces et jetons révoqués | supprimés à expiration | - |
| Marques de révocation sur les nœuds (empreinte seule) | 90 jours | `ENGAGEMENTS_RETENTION_REVOCATION_JOURS` |

L'API purge ces données au démarrage, puis toutes les `FACEIN_PURGE_INTERVALLE_SECONDES` secondes (3 600 par défaut, `0` désactive la boucle). Un administrateur peut lancer la purge avec `POST /api/admin/retention/purge`. Le droit à l'effacement s'exerce depuis l'espace client ou, sur demande, par un administrateur depuis le backoffice ([section 3.3](#33-suppression-dun-compte)). La suppression d'un compte efface aussi ses consentements (`ON DELETE CASCADE`) et ses liens avec les sites partenaires, et l'engagement révoqué est effacé des nœuds.

### 5.4 Secrets

Aucun secret n'est versionné : `.env`, `ca.key`, le dossier `certs/` et les fichiers `*.key` sont ignorés par Git. [`.env.example`](.env.example) ne contient que des valeurs de développement à remplacer, et Docker Compose refuse de démarrer si les secrets obligatoires sont absents.

> [!IMPORTANT]
> Le circuit prouve une relation entre des nombres : il ne prouve pas que le vecteur du jour provient d'une caméra. La sécurité repose aussi sur la protection du modèle chiffré et sur la passkey. Lisez [docs/SECURITE_PREUVE.md](docs/SECURITE_PREUVE.md) avant tout usage hors démonstration.

---

## 6. Démarrage rapide

### 6.1 Prérequis

- Docker et Docker Compose v2.
- OpenSSL et Bash (sous Windows : Git Bash, ou les scripts PowerShell fournis pour les certificats des nœuds et de NGINX).
- Les fichiers de la CA de test des nœuds (`ca.key`, `ca.crt`), fournis par l'équipe.
- Facultatif, pour recompiler le circuit : Node.js, npm et circom 2.x.
- Facultatif, pour le site React hors Docker : Node.js `^20.19.0` ou `>=22.12.0`.

> [!TIP]
> Les artefacts du circuit (`distance.wasm`, `distance.zkey`, `verification_key.json`) sont déjà présents dans le dépôt : il n'est pas nécessaire de recompiler le circuit pour lancer la pile.

### 6.2 Configuration

```bash
cp .env.example .env
```

Remplacez au minimum les secrets suivants par des valeurs fortes et distinctes (par exemple générées avec `openssl rand -hex 32`) : `POSTGRES_PASSWORD`, `REPLICATION_PASSWORD`, `APP_DB_PASSWORD`, `ETCD_ROOT_PASSWORD`, `ETCD_PATRONI_PASSWORD`, `PATRONI_RESTAPI_PASSWORD`, `JWT_SECRET_KEY`, `FACEIN_CHALLENGE_SECRET` et `BACKOFFICE_ADMIN_TOKEN`.

> [!WARNING]
> `FACEIN_CHALLENGE_SECRET` est obligatoire, y compris en développement, et doit être identique pour `api` et `api-2` : sinon une connexion échoue dès que le nonce et l'authentification sont traités par deux instances différentes.

### 6.3 Certificats

Placez d'abord la CA de test : `ca.key` à la racine du dépôt et `ca.crt` dans `nodes/infra/tls/ca.crt`. Générez ensuite les trois jeux de certificats :

```bash
# Nœuds et API (mTLS gRPC) : certs/node-a|b|c.*, certs/api-gateway.*
bash scripts/creation_cert.sh

# Base de données (etcd, Patroni, réplication, clients) : certs/db/
MSYS_NO_PATHCONV=1 bash scripts/creation_cert_db.sh

# NGINX (HTTPS) : CA dédiée et certificat serveur dans certs/nginx/
bash scripts/creation_cert_nginx.sh
```

Sous PowerShell, les équivalents sont `.\scripts\creation_cert.ps1` et `.\scripts\creation_cert_nginx.ps1` (après `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass`). `MSYS_NO_PATHCONV=1` évite la conversion des chemins par Git Bash.

### 6.4 Lancement

```bash
docker compose up --build -d
docker compose ps
```

Le build de l'image NGINX compile le site React (`npm ci`, vérification TypeScript, build Vite) : aucun Node.js n'est nécessaire sur l'hôte.

| Accès | Adresse |
|---|---|
| Site FaceIN | <https://localhost/> |
| Inscription, connexion, espace client | <https://localhost/inscription>, <https://localhost/connexion>, <https://localhost/espace> |
| Pop-up FaceIN | <https://localhost/popup/> |
| Site partenaire de démonstration (NovaPay) | <https://localhost:8443/demo/> |
| Backoffice | <https://localhost:9443/backoffice/> (jeton `BACKOFFICE_ADMIN_TOKEN`) |
| Statut public de l'API | <https://localhost/api/health> |

> [!TIP]
> Le certificat HTTPS est signé par la CA locale `certs/nginx/ca.crt`. Importez-la dans le magasin de confiance de votre navigateur pour éviter l'avertissement de sécurité.

### 6.5 Production

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up --build -d
```

Cette surcharge :

- exige tous les secrets (`POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `REPLICATION_PASSWORD`, `APP_DB_PASSWORD`, `JWT_SECRET_KEY`, `FACEIN_CHALLENGE_SECRET`, `MONITORING_DB_PASSWORD`, `ETCD_ROOT_PASSWORD`, `ETCD_PATRONI_PASSWORD`, `PATRONI_RESTAPI_PASSWORD`) ainsi que `WEBAUTHN_RP_ID` et `WEBAUTHN_ORIGINS` (HTTPS) ;
- impose `FACEIN_ENV=production`, `JWT_ENV=production` et `MOCK_ZKP_VERIFICATION=false` sur l'API et les nœuds : un mode de simulation actif fait refuser le démarrage ;
- publie 80 et 443 sur toutes les interfaces, garde 9443 sur `127.0.0.1` et ne publie plus le port 8443 de la démo ;
- ajoute obligatoirement les proxies de supervision (`docker-proxy`, `monitoring-readonly-proxy`).

Avant tout déploiement réel, suivez la [section 12](#12-démonstration-et-production--ce-qui-change) : nouvelle CA, cérémonie Groth16 publique, certificat HTTPS public.

---

## 7. Configuration

Toutes les variables sont documentées dans [`.env.example`](.env.example). Les principales :

| Variable | Défaut (`.env.example`) | Rôle |
|---|---|---|
| `POSTGRES_DB`, `POSTGRES_USER` | `facein`, `facein_user` | Base et superutilisateur Patroni (administration) |
| `POSTGRES_PASSWORD`, `REPLICATION_PASSWORD` | à remplacer | Superutilisateur et réplication |
| `APP_DB_USER`, `APP_DB_PASSWORD` | `facein_app`, à remplacer | Rôle applicatif de l'API, limité aux données |
| `OWNER_DB_USER` | `facein_owner` | Propriétaire du schéma (sans connexion) |
| `ETCD_ROOT_PASSWORD`, `ETCD_PATRONI_PASSWORD`, `PATRONI_RESTAPI_PASSWORD` | à remplacer | Authentification etcd et API REST de Patroni (12 caractères minimum) |
| `FACEIN_DB_CERTS_DIR` | `./certs/db` | Certificats TLS internes de la base |
| `FACEIN_BACKUP_INTERVAL_SECONDS` | `21600` | Intervalle des sauvegardes (6 h) |
| `FACEIN_BACKUP_RETENTION_DAYS`, `FACEIN_BACKUP_KEEP_MIN` | `7`, `3` | Rétention des sauvegardes |
| `FACEIN_RETENTION_EVENEMENTS_JOURS` | `90` | Conservation des événements d'authentification |
| `FACEIN_PURGE_INTERVALLE_SECONDES` | `3600` | Intervalle de purge (`0` désactive la boucle) |
| `ENGAGEMENTS_RETENTION_REVOCATION_JOURS` | `90` | Conservation des marques de révocation sur les nœuds |
| `JWT_SECRET_KEY`, `JWT_SECRET_KEY_PREVIOUS` | à remplacer, vide | Clé de signature et clé précédente (rotation) |
| `JWT_ENV`, `JWT_EXPIRATION_SECONDS` | `development`, `3600` | Mode et durée de vie des jetons |
| `BACKOFFICE_ADMIN_TOKEN` | à remplacer | Jeton du backoffice et de `/api/admin/*` (vide : désactivés) |
| `RATE_LIMIT_ENABLED`, `RATE_LIMIT_ADMIN` | `true`, `120` | Limitation de débit |
| `CORS_ALLOWED_ORIGINS` | `https://localhost` | Origines autorisées par CORS |
| `STRICT_SERVICE_AUTH` | `false` | `true` : un site n'est accessible qu'avec une autorisation active de l'utilisateur |
| `TRUST_PROXY_HEADERS`, `TRUSTED_PROXY_IPS` | `false`, vide | Confiance dans `X-Forwarded-For` (Compose l'active pour HAProxy) |
| `FACEIN_RESEAU_API_SUBNET`, `FACEIN_HAPROXY_API_IP` | `172.31.250.0/24`, `172.31.250.10` | Sous-réseau de l'API et adresse fixe de HAProxy |
| `FACEIN_ENV` | `development` | `production` interdit toute simulation |
| `MOCK_ZKP_VERIFICATION` | `false` | Simulation de la vérification ZKP (interdite en production) |
| `FACEIN_PASSKEY_OBLIGATOIRE`, `FACEIN_VIVACITE_INSCRIPTION` | `true`, `true` | Passkey et défis de vie de l'inscription (toujours actifs en production) |
| `FACEIN_ZKP_VERIFICATEUR` | `persistant` | `persistant` (processus Node réutilisé) ou `cli` (un processus snarkjs par preuve) |
| `GRPC_CONNECT_TIMEOUT_SECONDS`, `FACEIN_NODE_COOLDOWN_SECONDS` | `1.0`, `30` | Bascule rapide entre nœuds |
| `FACEIN_CHALLENGE_SECRET` | à remplacer | Secret HMAC des défis de vie et des passkeys (32 caractères minimum) |
| `WEBAUTHN_RP_ID`, `WEBAUTHN_ORIGINS` | `localhost`, `https://localhost` | Domaine et origines WebAuthn |
| `DISTANCE_THRESHOLD` | `16000000` | Seuil de distance, identique pour l'API et les nœuds |
| `TLS_ENABLED`, `TLS_CA_CERT_HOST_PATH` | `true`, `./nodes/infra/tls/ca.crt` | mTLS des nœuds et CA utilisée |
| `NGINX_TLS_CERT_HOST_PATH`, `NGINX_TLS_KEY_HOST_PATH` | `./certs/nginx/…` | Certificat et clé HTTPS de NGINX |
| `MONITORING_DB_PASSWORD` | à remplacer | Rôle de supervision `zabbix_monitor` (obligatoire en production) |

Les paramètres partagés des nœuds (seuil de consensus, délais, synchronisation Merkle, heartbeat) sont dans [`nodes/shared/config/noeuds.yaml`](nodes/shared/config/noeuds.yaml) ; la topologie (`NODE_ID`, `NODE_PORT`, `PEERS`) est définie dans `docker-compose.yml`.

---

## 8. API : endpoints principaux

Toutes les routes sont préfixées par `/api`. La documentation interactive de FastAPI est générée à partir des mêmes routeurs.

### 8.1 Public

| Méthode | Route | Rôle |
|---|---|---|
| `POST` | `/api/inscription/preparer` | Défis de vie et options de passkey pour une inscription |
| `POST` | `/api/register` | Enregistrement d'un utilisateur (engagement, passkey, consentement) |
| `GET` | `/api/nonce/{user_id}` | Nonce anti-rejeu, défis de vie et paramètres WebAuthn |
| `POST` | `/api/authenticate` | Authentification par preuve ZKP et consensus, émission du JWT |
| `GET` | `/api/partenaires/{identifiant}` | Informations publiques d'un site partenaire |
| `POST` | `/api/jetons/verifier` | Vérification d'un jeton par un site partenaire (`{token, service}`) |
| `POST` | `/api/verify-token` | Vérification par le backend d'un partenaire (`{token, service_id}`) |
| `GET` | `/api/merkle/consensus` | Consensus des racines de Merkle entre nœuds |
| `POST` | `/api/contact` | Message à l'équipe FaceIN |
| `GET` | `/api/health` | Via NGINX : statut global seul (`/api/health/statut`) ; détail complet sur le réseau interne |
| `GET` | `/api/health/live` | Sonde de vie (HAProxy, Docker) |

### 8.2 Compte (en-tête `Authorization: Bearer <jeton>`)

| Méthode | Route | Rôle |
|---|---|---|
| `GET` | `/api/compte` | Identifiant et adresse e-mail du titulaire du jeton |
| `GET` | `/api/compte/connexions` | Connexions du compte (espace FaceIN et sites partenaires, acceptées ou refusées), avec leur statut : `active`, `ended`, `expired` ou `refused` |
| `POST` | `/api/compte/connexions/{id}/fin` | Révocation du jeton d'une connexion en cours (404 si inconnue, 409 si déjà terminée) |
| `GET` | `/api/compte/sites` | Sites partenaires liés au compte : date d'autorisation, dernière connexion réussie, statut du lien |
| `POST` | `/api/session/fin` | Déconnexion : révocation du jeton présenté |
| `DELETE` | `/api/compte` | Suppression du compte (droit à l'effacement) |
| `POST` | `/api/revoke` | Révocation de l'engagement biométrique |
| `POST` | `/api/webauthn/register/options`, `/api/webauthn/register/verify` | Ajout d'une passkey |

### 8.3 Administration (port 9443, `Authorization: Bearer <BACKOFFICE_ADMIN_TOKEN>`)

| Méthode | Route | Rôle |
|---|---|---|
| `GET` | `/api/admin/overview` | Données agrégées du backoffice |
| `POST` | `/api/admin/engagements/{user_id}/revoke` | Révocation d'un engagement, avec quorum |
| `DELETE` | `/api/admin/users/{user_id}` | Suppression d'un compte et de ses données (révocation préalable avec quorum, sinon 503) |
| `GET`, `POST` | `/api/admin/partners` | Liste, création ou mise à jour d'un partenaire |
| `DELETE` | `/api/admin/partners/{identifiant}` | Désactivation, ou suppression avec `hard=true` |
| `GET` | `/api/admin/contact` | Messages du formulaire de contact |
| `POST`, `DELETE` | `/api/admin/contact/{id}/lu`, `/api/admin/contact/{id}` | Marquer comme lu, supprimer |
| `POST` | `/api/admin/nonces/purge` | Nettoyage des métadonnées de nonces expirées |
| `POST` | `/api/admin/retention/purge` | Application immédiate des durées de conservation |

---

## 9. Intégration d'un site partenaire

### 9.1 Déclarer le site

Un site partenaire est déclaré dans la table `partenaires`, par l'API d'administration (ou par l'onglet « Sites partenaires » du backoffice). La prise en compte est immédiate, sans redéploiement.

```bash
curl --cacert certs/nginx/ca.crt -X POST https://localhost:9443/api/admin/partners \
  -H "Authorization: Bearer $BACKOFFICE_ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"identifiant": "mon-site", "nom": "Mon site",
       "origines": ["https://mon-site.example"], "actif": true}'
```

- L'**identifiant** (minuscules, chiffres et tirets) devient le paramètre `?service=` et l'audience des jetons. [`.env.example`](.env.example) donne en exemple l'identifiant `maison-macaron`, à créer de cette façon.
- Seules les **origines** déclarées peuvent recevoir le jeton.
- Désactiver un site coupe aussi la vérification des jetons déjà émis pour lui.

Le nonce, les défis de vie, le challenge de passkey et le jeton sont alors liés à ce site : un jeton émis pour un partenaire n'est valable que pour lui.

### 9.2 Bouton « Se connecter avec FaceIN »

Deux modes d'intégration existent dans le dépôt :

**Par pop-up** (SDK `client_api/js/partner-sdk.js`) : le site charge le SDK servi par FaceIN, qui ouvre la pop-up `https://<hôte FaceIN>/popup/?service=<identifiant>`. Après une connexion réussie, la pop-up transmet `{ type: "FACEIN_AUTH_SUCCESS", token, user_id, service }` à la fenêtre d'origine par `postMessage`, uniquement vers les origines déclarées.

```html
<script src="https://<hôte FaceIN>/popup/js/partner-sdk.js"></script>
<script>
  const faceIn = new FaceInPartner({
    popupUrl: "https://<hôte FaceIN>/popup/",
    serviceId: "mon-site",
    verifyUrl: "/api/facein/verify-token", // route du backend du site partenaire
  });
  faceIn.listen(
    (resultat) => { if (resultat.valid) { /* ouvrir la session de resultat.user_id */ } },
    (erreur) => console.error(erreur),
  );
  document.getElementById("connexion-facein").addEventListener("click", () => faceIn.open());
</script>
```

**Par redirection** (utilisé par la démo `partner-demo/`) : le site envoie le visiteur sur `https://<hôte FaceIN>/connexion?service=<identifiant>&retour=<adresse>&etat=<valeur aléatoire>`. FaceIN réalise la connexion, puis revient sur `retour` (seulement si son origine est déclarée) avec le jeton dans le fragment : `#facein_token=…&user_id=…&service=…&etat=…`. Le fragment n'est ni envoyé aux serveurs ni recopié dans le `Referer`.

### 9.3 Vérifier le jeton côté serveur

Dans les deux cas, la session ne s'ouvre qu'après vérification du jeton par FaceIN : `user_id` reçu dans le navigateur n'est qu'une indication.

- `POST /api/verify-token` avec `{ "token": "...", "service_id": "<identifiant>" }` renvoie `{ valid, user_id, email, ... }`. Le SDK Python sans dépendance [`facein_verify.py`](facein_verify.py) l'utilise et échoue de façon sûre : une erreur réseau ou une réponse inattendue donne un résultat invalide.
- `POST /api/jetons/verifier` avec `{ "token": "...", "service": "<identifiant>" }` renvoie `{ valide, user_id, email, expire_le }`.

```python
from facein_verify import verify_token

result = verify_token(token, service_id="mon-site")
if result.valid:
    open_session(result.user_id)
```

L'API vérifie la signature, l'émetteur, l'audience, l'expiration, la révocation et l'autorisation de l'utilisateur pour ce site. L'adresse e-mail renvoyée est celle déclarée à l'inscription : elle n'est pas confirmée par FaceIN.

### 9.4 Site de démonstration

[`partner-demo/`](partner-demo) est un site partenaire fictif, **NovaPay**, servi par NGINX sur <https://localhost:8443/demo/>, une origine distincte du site FaceIN. Hors production, l'API déclare automatiquement le partenaire `novapay-demo` au démarrage ; il n'est jamais inséré par le schéma SQL ni en production. [`partner-demo/server.py`](partner-demo/server.py) montre en complément un backend partenaire qui relaie la vérification du jeton à `POST /api/verify-token`.

Après une première connexion réussie depuis la démo, NovaPay apparaît dans la section « Sites autorisés » de l'espace client, et la connexion correspondante dans le journal d'audit du backoffice avec le site `novapay-demo`.

---

## 10. Tests et intégration continue

### 10.1 Tests par composant

```bash
# Toutes les suites backend (API, nœuds, PostgreSQL réel si TEST_POSTGRES_URL, Groth16 réel)
pip install -r api/requirements.txt -r nodes/node/requirements-dev.txt
python scripts/run_backend_tests.py            # --strict : une suite non exécutable = échec

# API Gateway seule
python -m pytest api/tests

# Nœuds : générer les stubs gRPC, puis lancer les tests
python -m grpc_tools.protoc -I nodes/shared/proto --python_out=nodes/node --grpc_python_out=nodes/node \
  nodes/shared/proto/verification.proto nodes/shared/proto/sync.proto \
  nodes/shared/proto/revocation.proto nodes/shared/proto/consensus.proto
python -m pytest nodes/node/tests

# Circuit : compilation, setup Groth16, preuve valide et rejet de l'imposteur
cd circuits && npm ci && ./build.sh && npm test

# Site React
cd frontend && npm ci && npm run build

# Supervision
cd monitoring/zabbix && make test
```

Les tests de la pop-up (`client_api/tests`) s'exécutent avec `node --test`. Le lanceur global force `MOCK_ZKP_VERIFICATION=false` : aucun test de sécurité ne peut réussir grâce à une simulation positive. Le détail des suites figure dans [api/tests/README.md](api/tests/README.md).

### 10.2 Parcours de bout en bout

[`scripts/e2e_authentication.py`](scripts/e2e_authentication.py) exerce le parcours réel sur une pile démarrée, sans aucune simulation : santé, inscription avec passkey logicielle (vraie attestation ES256), nonce, preuve Groth16 réelle, consensus et JWT, connexion pour un site partenaire et vérification du jeton, puis les refus attendus (rejeu, ancienne preuve, absence de défis, absence de passkey, double inscription).

```bash
(cd circuits && npm ci)
pip install "cryptography>=42" "cbor2>=5.4"
python scripts/e2e_authentication.py \
  --api https://localhost/api \
  --cafile certs/nginx/fullchain.pem \
  --wasm circuits/build/distance_js/distance.wasm \
  --zkey circuits/build/distance.zkey
```

### 10.3 Intégration continue

Le workflow unique [`.github/workflows/ci.yml`](.github/workflows/ci.yml) regroupe les jobs par domaine :

| Domaine | Jobs |
|---|---|
| Commun | lint (flake8, shellcheck), validation des fichiers Compose (aucune simulation en production), audit des dépendances (informatif) |
| Backend | tests de l'API, tests Groth16 réels, compilation du circuit, pile Docker complète avec scan Trivy des images et parcours de bout en bout |
| Base de données | schéma et migrations (idempotence, absence d'instruction destructive), store sur PostgreSQL 16 réel, persistance après redémarrage |
| Pop-up et sites | syntaxe JavaScript, tests unitaires de la pop-up, build du site React, références des pages, pages servies en HTTP |
| Réseau | configuration partagée et `.proto`, tests des nœuds avec couverture, certificats mTLS, trois nœuds réels en mTLS |
| Supervision | collecteur, proxy Docker, template Zabbix, ACL Windows des certificats NGINX |

Aucun job n'active `MOCK_ZKP_VERIFICATION`. Les clés ZKP de la CI proviennent d'une cérémonie jetable à un seul contributeur.

---

## 11. Structure du dépôt

| Dossier ou fichier | Rôle |
|---|---|
| [`api/`](api) | Passerelle FastAPI : routes, services (JWT, vivacité, passkeys, Merkle, partenaires, limitation de débit, rétention, pont gRPC), tests, configuration HAProxy |
| [`nodes/`](nodes) | Nœuds de vérification gRPC : nonces, consensus, vérification Groth16, engagements, Merkle, révocation, configuration partagée et contrats `.proto` |
| [`circuits/`](circuits) | Circuit circom `distance.circom`, script de build Groth16 et tests du circuit |
| [`client_api/`](client_api) | Pop-up FaceIN : capture, vivacité, chiffrement local, preuve ZKP, SDK partenaire |
| [`frontend/`](frontend) | Site public React/Vite : présentation, inscription, connexion, espace client |
| [`backoffice/`](backoffice) | Console d'administration |
| [`partner-demo/`](partner-demo) | Site partenaire de démonstration NovaPay |
| [`database/`](database) | Schéma PostgreSQL, migrations, image Patroni, sauvegardes |
| [`nginx/`](nginx) | Image et configuration du point d'entrée HTTPS |
| [`monitoring/`](monitoring) | Supervision Zabbix : collecteur, proxies, template, documentation |
| [`scripts/`](scripts) | Certificats, tests de bout en bout, passkey logicielle, lanceur des tests backend |
| [`docs/`](docs) | Sécurité de la preuve, audits, spécifications et plans |
| [`lab_ia/`](lab_ia) | Prototypes de calibrage du seuil biométrique |
| [`facein_verify.py`](facein_verify.py) | SDK Python de vérification des jetons pour les partenaires |
| `docker-compose.yml`, `docker-compose.prod.yml`, `docker-compose.monitoring.yml` | Pile de développement, surcharge de production, surcharge de supervision |
| [`.env.example`](.env.example) | Modèle de configuration |

---

## 12. Démonstration et production : ce qui change

> [!CAUTION]
> Plusieurs éléments du dépôt ne conviennent qu'à la démonstration et doivent être remplacés avant toute mise en production.

| Élément | En démonstration | En production |
|---|---|---|
| CA des nœuds | CA de test partagée au sein de l'équipe : toute personne détenant `ca.key` peut émettre un certificat reconnu, y compris « api-gateway » | Nouvelle CA générée hors du dépôt, clé jamais partagée, certificats feuille de 90 à 365 jours (procédure dans [nodes/README.md](nodes/README.md#procédure-de-remplacement-de-la-ca-en-production)) |
| Clés Groth16 | Cérémonie locale à un seul contributeur (`circuits/build.sh`) : quiconque connaît son aléa pourrait forger des preuves | Powers of Tau public et phase 2 à plusieurs contributeurs, empreintes publiées ([docs/SECURITE_PREUVE.md](docs/SECURITE_PREUVE.md#4-mise-en-place-des-clés-trusted-setup-c12)) |
| Certificat HTTPS | CA locale dédiée à NGINX | Certificat émis par une CA publique, `WEBAUTHN_RP_ID` et `WEBAUTHN_ORIGINS` alignés sur le domaine |
| Modes de simulation | `MOCK_ZKP_VERIFICATION` possible hors production (désactivé par défaut) | Interdit : démarrage refusé avec `FACEIN_ENV=production` |
| Passkey et défis d'inscription | Désactivables pour des tests sans authentificateur | Toujours exigés |
| Partenaire `novapay-demo` | Déclaré automatiquement au démarrage | Jamais déclaré ; port 8443 non publié |
| Haute disponibilité | Une seule machine : bascule des conteneurs testable, pas la panne de l'hôte | Membres PostgreSQL et etcd répartis sur des hôtes distincts ; sauvegardes copiées hors de la VM |

Limites connues, documentées dans les README détaillés : le HAProxy de l'API est un point de défaillance unique, le limiteur de débit est en mémoire par instance, les nonces sont perdus au redémarrage du nœud émetteur (l'utilisateur recommence), et la connexion n'est possible que depuis l'appareil où le modèle chiffré a été créé (pas de récupération de compte par e-mail).

---

## 13. Dépannage

### Certificats

| Symptôme | Cause probable et solution |
|---|---|
| `ca.key ou ca.crt introuvable.` | `ca.key` doit être à la racine du dépôt et `ca.crt` dans `nodes/infra/tls/ca.crt` avant `scripts/creation_cert.sh`. |
| Erreur de montage `certs/...` au démarrage | Les certificats n'ont pas été générés : lancez les trois scripts de la [section 6.3](#63-certificats). |
| `PERMISSION_DENIED` sur un appel gRPC | Le CN ou le SAN du certificat client ne figure pas dans la liste autorisée (`GRPC_CLIENTS_*`). Régénérez les certificats avec `scripts/creation_cert.sh`. |
| `creation_cert_nginx.sh` refuse de s'exécuter | Une CA existe déjà. `--force` (ou `-Force`) la remplace, ce qui invalide les certificats signés par l'ancienne. |
| PostgreSQL refuse une clé privée sur une VM | `sudo chown 999:999 certs/db/pg-*.key && sudo chmod 600 certs/db/*.key` |

### Quorum

| Symptôme | Cause probable et solution |
|---|---|
| « Consensus non atteint » ou 503 à l'inscription ou à la suppression de compte | Moins de 2 nœuds joignables. Vérifiez `docker compose ps` et `docker compose logs node-a node-b node-c`. |
| Statut `degrade` sur `/api/health` | Stockage, vérificateur ZKP ou quorum indisponible. Le détail est lisible sur le réseau interne, par la supervision. |
| Connexion refusée après le redémarrage d'un nœud | Les nonces vivent en mémoire du nœud émetteur : recommencez la connexion. |
| Nœud refusé après changement de `NODE_ID` | Les identités sont figées à chaud : `docker compose down` puis `docker compose up --build`. |
| Connexion qui échoue de façon intermittente | `FACEIN_CHALLENGE_SECRET` absent ou différent entre `api` et `api-2`. |

### Migrations (`facein-migrer`)

Si l'API journalise « Schéma PostgreSQL incomplet » (par exemple après la mise à jour vers la migration `013_connexions_par_site`), appliquez les migrations sur un volume existant :

```bash
docker compose build pg-1 pg-2 pg-3
docker compose up -d pg-1 pg-2 pg-3
docker compose exec pg-1 patronictl -c /tmp/patroni.yml list   # repérer le Leader
docker compose exec pg-1 facein-migrer --liste                  # remplacer pg-1 par le Leader
docker compose exec pg-1 facein-migrer
docker compose up -d --force-recreate api api-2
```

- `facein-migrer` s'arrête sur un réplica : exécutez-la sur le Leader indiqué par `patronictl`.
- Ajoutez d'abord à `.env` les variables manquantes (`APP_DB_PASSWORD`, éventuellement `OWNER_DB_USER`).
- Chaque migration est transactionnelle et peut être relancée ; la commande s'arrête à la première erreur.
- Un nouveau volume reçoit directement le schéma complet par `01_schema.sql`.

> [!WARNING]
> La migration `010` supprime des tables jamais utilisées par l'application. Sauvegardez le volume avant de l'appliquer : `docker compose exec pg-backup facein-sauvegarde --une-fois`.

### Autres

- **Comptes créés avec un ancien circuit** : les engagements antérieurs au sel et aux contrôles de plage ne correspondent plus au circuit ; ces comptes doivent être supprimés et recréés.
- **Restauration d'une sauvegarde** : voir [database/README.md](database/README.md#sauvegardes).

---

## 14. Documentation liée

| Document | Contenu |
|---|---|
| [nodes/README.md](nodes/README.md) | Nœuds gRPC, mTLS, autorisation par identité de certificat, quorum, profils Docker, remplacement de la CA |
| [database/README.md](database/README.md) | Patroni, etcd, TLS interne, sauvegardes, rôles PostgreSQL, migrations, bascule |
| [docs/SECURITE_PREUVE.md](docs/SECURITE_PREUVE.md) | Ce que prouve la preuve Groth16, ce qu'elle ne prouve pas, trusted setup, nonces |
| [docs/superpowers/](docs/superpowers) | Spécifications et plans de conception (connexions par site) |
| [nginx/README.md](nginx/README.md) | Routage, certificats HTTPS, port d'administration, segmentation des réseaux |
| [monitoring/README.md](monitoring/README.md) | Supervision Zabbix : architecture, installation, métriques, alertes |
| [client_api/README.md](client_api/README.md) | Pop-up, intégration partenaire, limites du test de vie |
| [backoffice/README.md](backoffice/README.md) | Console d'administration et données exposées |
| [frontend/README.md](frontend/README.md) | Site React : lancement local et pages |
| [api/tests/README.md](api/tests/README.md) | Suites de tests backend |

---

## 15. Licence

Le dépôt ne contient pas de fichier de licence pour le code de FaceIN : en l'absence de licence explicite, tous les droits sont réservés à ses auteurs. Les bibliothèques tierces embarquées (face-api.js, MediaPipe, snarkjs, circomlibjs, polices) conservent leurs propres licences, fournies dans `client_api/vendor/` et `frontend/public/facein/vendor/`.
