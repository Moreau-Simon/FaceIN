# Rapport d'analyse : vérification lors de la connexion (ZKP, nonce)

- **Branche analysée** : `develop` (commit `6c6ef18`, 3 décembre 2026)
- **Branche de correction** : `fix/vérification-connexion`, créée depuis `develop`
- **Périmètre** : connexion au site FaceIN (`frontend/`) et connexion à un site client via la popup FaceIN (`client_api/`, `partner-demo/`), de l'API Gateway jusqu'à la décision des nœuds.

Les références `fichier:ligne` renvoient à `develop`, sauf mention contraire.

La branche de correction reprend aussi les modifications du commit `121f9f8` de l'ancienne branche `fix/verification-connexion`, supprimée depuis sans avoir été fusionnée : quorum strict, registre des sites partenaires, vérification du jeton par le site, popup et démo partenaire branchées sur la vraie API. Elles ont été fusionnées avec les corrections de ce rapport (section 5).

---

## 1. Les deux parcours de connexion

| | Site FaceIN | Site client |
|---|---|---|
| Code client | `frontend/src/lib/facein/flows.ts` (`authenticateFlow`) | `client_api/js/facein-core.js` (`authenticate`), ouverte en popup par le site partenaire |
| Appels API | `GET /api/nonce/{id}` puis `POST /api/authenticate` | identiques |
| Remise du jeton | session `localStorage` (`session.ts`) | `window.opener.postMessage` vers chaque origine de `ORIGINES_PARTENAIRES` |
| Service cible transmis | aucun | aucun |

Côté serveur, les deux parcours sont **strictement identiques** sur `develop` : l'API ne sait pas pour quel site la connexion a lieu. C'est l'origine du constat principal (C1).

`partner-demo/` ne fait aucun appel à l'API : `serverValidation()` simule la réussite et émet `facein:authenticated` avec un `user_id` codé en dur (`partner-demo/js/app.js:36`). C'est une maquette visuelle, pas une intégration.

**Après correction**, le site client ouvre la popup avec son identifiant (`?service=novapay-demo`). La popup lit le nom et les origines déclarées du site (`GET /api/partenaires/{id}`), demande un nonce lié à ce site, envoie `service_cible` à `/authenticate` et ne transmet le jeton qu'aux origines déclarées. Le site vérifie ensuite le jeton auprès de FaceIN (`POST /api/jetons/verifier`).

---

## 2. Diagramme de flux : de l'API à la décision

Le diagramme décrit l'état **après correction** (branche `fix/vérification-connexion`). Les étapes en pointillés orange sont celles que la correction ajoute ou modifie.

Tous les refus de `/authenticate` sont renvoyés en HTTP 200 avec `authenticated: false` et une `raison_refus`, sauf les erreurs de validation Pydantic (422) et le dépassement de débit (429).

```mermaid
flowchart TD
    %% ---------- Phase 1 : défi ----------
    subgraph P1["1 · Demande du défi — GET /api/nonce/{user_id}?service=…"]
        N0([Client : site FaceIN ou popup site client]) --> N1{"user_id et service<br/>au bon format ?"}
        N1 -- non --> X422[["422"]]
        N1 -- oui --> N1b{"Site partenaire déclaré et actif ?<br/>(absent = espace FaceIN)"}
        N1b -- non --> X404[["404 site inconnu"]]
        N1b -- oui --> N2{"Rate limit nonce<br/>30 req / identifiant"}
        N2 -- dépassé --> X429[["429"]]
        N2 -- ok --> N3["gRPC DemanderNonce(user, service)<br/>failover node-a → b → c"]
        N3 --> N4["Nœud émetteur : secrets.token_hex(32)<br/>stocke (user, service, expiration +60 s)<br/>en mémoire, sur CE nœud uniquement"]
        N4 --> N5{"Nonce reçu ?"}
        N5 -- non --> X503[["503 réseau indisponible"]]
        N5 -- oui --> N6["API : défis de vie dérivés du nonce (HMAC)<br/>+ jeton HMAC (user, service, nonce, exp, défis)<br/>+ challenge WebAuthn = f(user, nonce, service)"]
    end

    %% ---------- Phase 2 : navigateur ----------
    subgraph P2["2 · Navigateur"]
        C1["Exécution des défis de vie devant la caméra"] --> C2["Descripteur facial 128D (face-api.js)"]
        C2 --> C3["Engagement Poseidon du vecteur de référence (IndexedDB)<br/>Preuve Groth16 : distance² ≤ seuil<br/>signaux publics = [engagement, seuil, nonceHi, nonceLo]"]
        C3 --> C4["Assertion passkey si le compte en possède une"]
    end

    N6 --> C1
    C4 --> A0

    %% ---------- Phase 3 : API ----------
    subgraph P3["3 · API Gateway — POST /api/authenticate"]
        A0{"Pydantic : user_id, nonce hex,<br/>pi_a / pi_b / pi_c, signaux BN254,<br/>service_cible"} -- non --> Y422[["422"]]
        A0 -- oui --> A1{"Rate limit auth<br/>15 req / identifiant"}
        A1 -- dépassé --> Y429[["429"]]
        A1 -- ok --> A2{"Nonce = 64 hex ?"}
        A2 -- non --> R1(["Refus : nonce malformé"])
        A2 -- oui --> A3{"Site partenaire déclaré, actif<br/>et autorisé pour cet utilisateur ?"}
        A3 -- non --> R2(["Refus : site inconnu ou accès refusé<br/>nonce NON consommé"])
        A3 -- oui / site FaceIN --> A4{"Engagement enregistré<br/>pour l'utilisateur ?"}
        A4 -- non --> R3(["Refus : engagement introuvable"])
        A4 -- oui --> A5{"Signaux publics :<br/>4 valeurs canoniques BN254<br/>[0] = engagement enregistré<br/>[1] = seuil imposé par le serveur<br/>[2],[3] = décomposition du nonce"}
        A5 -- non --> R4(["Refus : signaux non conformes"])
        A5 -- oui --> A6{"Rapport de défis de vie :<br/>jeton HMAC lié au service,<br/>non expiré, ordre et durées plausibles"}
        A6 -- non --> R5(["Refus : test de vie non conforme"])
        A6 -- oui --> A7{"Passkey enregistrée ?"}
        A7 -- oui --> A8{"Assertion WebAuthn valide<br/>(challenge lié au service)<br/>+ compteur de signature"}
        A8 -- non --> R6(["Refus : appareil refusé"])
        A7 -- non --> A9
        A8 -- oui --> A9{"snarkjs groth16 verify<br/>pré-filtre local"}
        A9 -- non --> R7(["Refus : preuve ZKP invalide"])
        A9 -- oui --> A10["gRPC VerifierPreuve(user, preuve, nonce, signaux, service)<br/>timeout 6 s, failover sur nœud injoignable"]
    end

    %% ---------- Phase 4 : nœuds ----------
    subgraph P4["4 · Réseau de nœuds"]
        E1{"Coordinateur : consommer(user, nonce, service)<br/>retrait atomique PUIS contrôle<br/>propriétaire · service identique · expiration"}
        E1 -- non --> E1b{"Autre nœud<br/>à essayer ?"}
        E1 -- oui --> E2["Vote local VerificateurZKP :<br/>engagement du nœud = signal[0]<br/>seuil · nonce ↔ signaux · snarkjs"]
        E2 --> E3["DemanderVote aux pairs en parallèle<br/>(même vérification, délai 1,5 s)"]
        E3 --> E4{"Votes POUR ≥ 2<br/>(majorité des 3 nœuds configurés,<br/>jamais abaissée si des pairs sont hors ligne)"}
    end

    A10 --> E1
    E1b -- oui --> E1
    E1b -- non --> R8(["Refus : nonce invalide ou expiré"])
    E4 -- non --> R9(["Refus : consensus non atteint<br/>(décision définitive, pas de failover)"])
    E4 -- oui --> OK["API : JWT HS256<br/>aud = service partenaire ou facein-web<br/>exp 1 h · jti révocable"]
    OK --> FIN([authenticated = true])

    %% ---------- Phase 5 : remise du jeton ----------
    subgraph P5["5 · Remise du jeton"]
        S1{"Connexion pour<br/>un site partenaire ?"}
        S1 -- non --> S2["Espace FaceIN : session<br/>(passkey, suppression du compte)"]
        S1 -- oui --> S3["Popup : postMessage uniquement<br/>vers les origines déclarées du site"]
        S3 --> S4{"Site : POST /api/jetons/verifier<br/>authentique · non expiré · non révoqué<br/>· audience = identifiant du site ?"}
        S4 -- non --> R10(["Site : connexion refusée"])
        S4 -- oui --> S5([Site : session ouverte pour user_id])
    end
    FIN --> S1

    classDef refus fill:#fde8e8,stroke:#c0392b,color:#7b1d1d
    classDef ok fill:#e6f4ea,stroke:#1e8449,color:#145a32
    classDef corrige stroke:#e67e22,stroke-width:2px,stroke-dasharray:5 3
    class X422,X404,X429,X503,Y422,Y429,R1,R2,R3,R4,R5,R6,R7,R8,R9,R10 refus
    class OK,FIN,S5 ok
    class N1,N1b,N3,N4,N6,A3,A6,A8,A10,E1,E1b,E4,S3,S4 corrige
```

---

## 3. Ce qui est solide

- **Nonce** : 256 bits issus de `secrets.token_hex(32)`, valable 60 s, émis et consommé uniquement par un nœud (l'API ne le stocke pas). La consommation retire l'entrée sous verrou avant tout contrôle : une seule tentative par nonce, même en cas de refus.
- **Liaison preuve ↔ session** : le nonce est découpé en `nonceHi` / `nonceLo` et fait partie des signaux publics du circuit. L'API (`api/services/zkp_verifier.py:155`) et chaque nœud (`nodes/node/consensus/validation.py:509`) vérifient cette décomposition ; une preuve ne peut donc pas être réutilisée avec un autre nonce.
- **Signaux publics** : contrôle strict (4 valeurs, forme canonique, valeur inférieure à l'ordre BN254), engagement comparé à la valeur enregistrée, seuil imposé par le serveur et non par le client.
- **Engagement** : chaque nœud compare `signal[0]` à **sa propre** copie de l'engagement (propagée à l'inscription avec quorum) et refuse d'apprendre un engagement depuis une preuve.
- **Mode simulation** : `MOCK_ZKP_VERIFICATION` est bloqué au démarrage et ignoré à l'exécution quand `FACEIN_ENV=production`, côté API et côté nœud.
- **Présence** : défis de vie dérivés du nonce et signés HMAC (rien n'est stocké côté API), passkey obligatoire dès qu'elle existe, compteur de signature contrôlé de façon atomique.
- **Transport** : mTLS entre API et nœuds ; `postMessage` avec une origine cible explicite, jamais `"*"`.
- **Consensus** : un refus calculé par le coordinateur n'est pas relancé sur un autre nœud.

---

## 4. Constats

| # | Gravité | Constat | État |
|---|---|---|---|
| C0 | **Critique** | Un coordinateur isolé valide seul une connexion | Corrigé |
| C1 | **Élevée** | Le service cible n'est lié ni au nonce, ni aux défis, ni au jeton | Corrigé (API, nœuds, popup) |
| C2 | Moyenne | Failover incompatible avec un nonce stocké sur un seul nœud | Corrigé |
| C3 | Moyenne | Délai gRPC de 3 s trop court pour `VerifierPreuve` | Corrigé (configurable), non mesuré |
| C4 | Moyenne | Les pairs ne peuvent pas vérifier la fraîcheur du nonce | Recommandation |
| C5 | Moyenne | Le site client ne peut pas valider le jeton reçu | Corrigé |
| C6 | Moyenne | Le rapport de défis de vie est déclaratif | Connu, documenté dans le code |
| C7 | Faible | Quatre vérifications snarkjs par connexion | Recommandation |
| C8 | Faible | Incohérences mineures (validateur nonce, docstrings, horodatage) | Docstrings corrigées |

### C0 — Un coordinateur isolé décide seul (critique)

Le nœud coordinateur ne passe à `decider()` que les pairs **non hors ligne** (`registre.get_non_offline_peers()`, `nodes/node/main.py`). Or `decider()` ramenait le seuil au nombre de nœuds restants (`elif seuil > total_noeuds: seuil = total_noeuds`, `nodes/node/consensus/validation.py`). Si les deux pairs sont marqués hors ligne, la liste est vide, le seuil de 2 tombe à 1 et le coordinateur **accepte seul** la preuve. Le consensus 2/3 ne protège alors plus contre un nœud compromis ou désynchronisé (engagement révoqué non propagé, par exemple).

**Correction** : le seuil reste la majorité des nœuds configurés. Avec trop peu de pairs joignables, la demande est refusée (tests `test_coordinateur_isole_ne_decide_jamais_seul` et `test_un_seul_pair_joignable_suffit_pour_la_majorite`).

### C1 — Service cible jamais lié (élevée)

Sur `develop` :

1. `AuthenticateRequest` (`api/models.py:169`) n'a **pas** de champ `service_cible`. Pydantic ignore le champ s'il est envoyé, donc `getattr(payload, "service_cible", None)` (`api/routes/authenticate.py:253`) vaut toujours `None` : le contrôle `is_service_authorized` ne s'exécute jamais (**code mort**) et révoquer l'accès d'un utilisateur à un service n'a aucun effet sur la connexion.
2. L'API demande le nonce **sans** service (`api/services/grpc_bridge.py:400`) puis le présente avec `"FaceIn-Gateway"` codé en dur (`grpc_bridge.py:193`). Le nœud enregistre un service vide, et `consommer()` ignorait le contrôle dès qu'un des deux côtés était vide (`nodes/node/verification/nonces.py:79`). La liaison nonce ↔ service documentée dans le `.proto` n'est donc jamais appliquée.
3. Tous les jetons sont émis avec l'audience par défaut `facein-web`. Un jeton remis à un site client par la popup est **le même** que celui de l'espace FaceIN. Or `DELETE /api/compte` (`api/routes/account.py:75`) et l'enregistrement de passkey (`api/routes/webauthn.py:65`) acceptent cette audience : un site partenaire qui reçoit le jeton peut supprimer le compte de l'utilisateur ou lui ajouter une passkey.

**Correction** :
- Registre des sites partenaires : table `partenaires` (identifiant, nom, origines, actif), migration `003_partenaires`, site de démonstration `novapay-demo`. L'identifiant suit le format `^[a-z0-9][a-z0-9-]{1,62}$`.
- `GET /api/nonce/{id}?service=…` (optionnel) et champ `service_cible` dans `/authenticate`. Un site non déclaré ou désactivé est refusé (404 pour le nonce, refus pour l'authentification).
- Le service est transmis à `DemanderNonce` **et** à `VerifierPreuve`, il entre dans la dérivation des défis de vie et dans le challenge WebAuthn.
- `NonceStore.consommer()` exige l'égalité stricte du service (une valeur vide n'est plus un joker).
- L'autorisation du service est contrôlée **avant** toute vérification coûteuse : le nonce n'est pas consommé et le compteur de passkey n'est pas modifié.
- Le jeton porte le service en audience : il n'ouvre plus l'espace FaceIN.
- Sans service, le comportement de l'espace FaceIN est inchangé.
- Popup `client_api` : lit `?service=`, affiche le site demandeur, transmet le service au nonce et à `/authenticate`, et n'envoie le jeton qu'aux origines déclarées par ce site (la liste fixe `ORIGINES_PARTENAIRES` est supprimée). Le jeton n'est plus écrit dans le journal, et l'ajout de passkey ou la suppression du compte ne sont proposés que dans l'espace FaceIN.
- Site React (`ConnectionPage.tsx`) : plus de repli `postMessage` vers `"*"` quand l'origine du partenaire n'est pas une URL http(s).

### C2 — Failover et nonce mono-nœud (moyenne)

Le nonce n'existe que dans la mémoire du nœud qui l'a émis. Or `request_nonce_from_node` et `verify_on_nodes` parcourent chacun la liste `node-a → b → c` de leur côté. Si `node-a` est injoignable au moment du nonce (émis par `node-b`) puis de nouveau joignable au moment de la preuve, `node-a` répond « nonce invalide ou expiré ». Cette réponse était traitée comme une décision définitive : la connexion échouait alors que `node-b` détenait le nonce.

**Correction** : ce refus précède tout consensus. L'API essaie donc le nœud suivant (`RAISON_NONCE_INVALIDE`, partagée entre `nodes/node/network/server.py` et `api/services/grpc_bridge.py`). Aucun rejeu n'est possible, puisque chaque nœud retire le nonce dès sa présentation. Un refus de consensus reste définitif (test `test_refus_de_consensus_reste_definitif`).

### C3 — Délai de 3 s sur `VerifierPreuve` (moyenne)

Le coordinateur exécute d'abord sa propre vérification snarkjs (`validation.py:570`), **puis** attend les votes des pairs pendant au plus 1,5 s (`nodes/shared/config/noeuds.yaml`). Un appel snarkjs CLI prend souvent près d'une seconde (démarrage de Node.js compris). Avec 3 s côté API (`grpc_bridge.py:65`), un dépassement est plausible. Il est coûteux : le coordinateur a déjà consommé le nonce, donc l'utilisateur doit tout recommencer.

**Correction** : délai propre à `VerifierPreuve`, `GRPC_VERIFY_TIMEOUT_SECONDS` (6 s par défaut). Les autres appels gardent 3 s. **Valeur non mesurée** : à ajuster après un relevé des temps réels en Docker.

### C4 — Les pairs ne vérifient pas la fraîcheur (moyenne, non corrigé)

Seul le coordinateur connaît le nonce. Un pair qui reçoit `DemanderVote` vérifie la preuve et sa liaison au nonce indiqué, mais pas que ce nonce a été émis, qu'il est récent ou qu'il n'a pas déjà servi. Le champ `timestamp` n'est pas contrôlé (et son unité diffère : secondes dans `grpc_bridge.py:192`, millisecondes dans `client_verification.py:86`).

Conséquence : un coordinateur compromis peut rejouer une ancienne preuve et obtenir le vote d'un pair honnête, donc atteindre 2/3. Le consensus ne protège pas contre le rejeu par un nœud malveillant.

**Recommandation** : nonce signé par le nœud émetteur (HMAC avec une clé commune aux nœuds, ou signature Ed25519) contenant utilisateur, service et expiration, vérifiable par chaque pair. À défaut, répliquer le nonce sur les trois nœuds.

### C5 — Le site client ne peut pas valider le jeton (moyenne, corrigé)

Le jeton est signé en HS256 (`api/services/jwt_manager.py:37`) : seul le détenteur du secret peut le vérifier, et aucun endpoint d'introspection n'est exposé. Un site partenaire reçoit le jeton par `postMessage` sans moyen de contrôler sa signature, son audience ou sa révocation ; `partner-demo` ne fait d'ailleurs aucun appel. Par ailleurs, `ORIGINES_PARTENAIRES` vaut `http://localhost:8000`, qui est l'origine de l'API elle-même (`client_api/js/config.js:26`).

**Correction** :
- `POST /api/jetons/verifier` avec `{"token", "service"}` : le jeton n'est déclaré valide que s'il est authentique, non expiré, non révoqué **et** émis pour ce site. Un jeton de l'espace FaceIN ou d'un autre site est refusé.
- `GET /api/partenaires/{id}` : nom et origines autorisées, lus par la popup.
- `partner-demo` ouvre la vraie popup (`js/facein-connect.js`), n'accepte que les messages venant de l'origine de la popup, puis fait vérifier le jeton par l'API. La démo est copiée dans l'image Docker de l'API, qui la sert déjà.
- Page « Intégrer » du site React : exemple de code avec la vraie route.

Dans la démo, la vérification part du navigateur parce que la page est servie par l'API elle-même. Un vrai partenaire doit l'appeler depuis son serveur. Une signature asymétrique (RS256/EdDSA, clé publique publiée) permettrait plus tard aux sites de vérifier le jeton sans appeler FaceIN.

### C6 — Rapport de défis déclaratif (moyenne, connu)

Le HMAC garantit que le rapport correspond bien à la session, mais c'est le navigateur qui déclare les défis exécutés. Un client modifié peut produire un rapport conforme sans les avoir réalisés. Le code le documente (`api/routes/authenticate.py:15`). La vraie barrière reste la preuve ZKP, qui exige un descripteur proche de la référence.

### C7 — Quatre exécutions de snarkjs par connexion (faible)

Une connexion lance la même vérification Groth16 quatre fois : pré-filtre API, coordinateur, deux pairs. Le pré-filtre API évite un appel réseau pour une preuve invalide, mais coûte environ une seconde à chaque connexion valide. Pistes : vérification en mémoire (bibliothèque plutôt que CLI), ou vote local du coordinateur lancé en parallèle des pairs.

### C8 — Incohérences mineures (faible)

- Le validateur Pydantic acceptait un nonce de 32 à 64 caractères hexadécimaux, alors que la route exige exactement 64. Sans effet sur la sécurité (refus à l'étape suivante), mais trompeur : **corrigé**, le modèle exige désormais 64 caractères (réponse 422) et la route garde son propre contrôle.
- Les docstrings de `nonces.py` et `server.py` affirmaient qu'un nonce invalide « n'est PAS supprimé », alors que le code le retire : **corrigé** pour décrire le comportement réel.
- Le compteur de passkey est incrémenté avant la vérification ZKP et le consensus. Sans conséquence de sécurité, à garder en tête pour les journaux.
- Un refus survenu avant l'étape gRPC ne consomme pas le nonce : la même session peut être retentée pendant 60 s, dans la limite de 15 requêtes par identifiant.

---

## 5. Corrections apportées sur `fix/vérification-connexion`

| Fichier | Modification |
|---|---|
| `nodes/node/consensus/validation.py` | seuil de quorum jamais abaissé au nombre de pairs joignables (C0) |
| `api/models.py` | `validate_partenaire_id`, champ `service_cible` dans `AuthenticateRequest`, modèles des routes partenaires |
| `api/routes/nonce.py` | paramètre `service` (site déclaré, sinon 404), transmis au nœud, aux défis de vie et au challenge WebAuthn |
| `api/routes/authenticate.py` | site déclaré et autorisé contrôlé avant toute vérification, service propagé à toutes les étapes, audience du JWT |
| `api/routes/partenaires.py`, `api/services/partenaires.py` | `GET /api/partenaires/{id}`, `POST /api/jetons/verifier`, résolution du service d'une session |
| `api/services/store.py`, `database/01_schema.sql` | registre des partenaires (mémoire et PostgreSQL), migration `003_partenaires` |
| `api/main.py`, `api/Dockerfile` | montage des routes partenaires, démo copiée dans l'image |
| `api/services/liveness.py` | `preparer_defis(..., service)` |
| `api/services/grpc_bridge.py` | service transmis à `DemanderNonce` et `VerifierPreuve`, basculement sur nonce inconnu, `GRPC_VERIFY_TIMEOUT_SECONDS` |
| `nodes/node/verification/nonces.py` | égalité stricte du service, docstring corrigée |
| `nodes/node/network/server.py` | constante `RAISON_NONCE_INVALIDE`, docstring corrigée |
| `nodes/node/client_verification.py` | le client de démonstration envoie le service dès la demande de nonce |
| `client_api/` | popup liée au site partenaire, jeton transmis aux seules origines déclarées |
| `partner-demo/` | vraie popup, filtrage de l'origine des messages, vérification du jeton par l'API |
| `frontend/` | plus de `postMessage` vers `"*"`, page « Intégrer » à jour |
| `scripts/e2e_authentication.py` | parcours de bout en bout d'un site partenaire |

### Tests

- Nouveau fichier `api/tests/test_verification_connexion.py` (12 tests) et 3 tests ajoutés dans `nodes/node/tests/test_nonces.py`. Les 13 tests qui portent sur le nouveau comportement **échouent sur `develop`** et passent sur la branche.
- Quatre fichiers de tests des nœuds émettaient un nonce sans service puis le consommaient pour un service. Ils reposaient sur le défaut C1 et ont été alignés.
- Portés depuis `121f9f8` : `api/tests/test_partenaires.py` (registre, liaison au site, vérification du jeton), tests de quorum dans `nodes/node/tests/test_consensus.py`, registre PostgreSQL dans `test_store_postgres.py`.
- Résultat : API 250 réussis, nœuds 203 réussis. Un échec qui existe aussi sur `develop` : `api/tests/test_merkle.py::TestRoutesMerkle::test_routes_enregistrees_dans_l_application`. Il vient de l'environnement de test local : les versions fixées des dépendances ne s'installent pas sous Python 3.13 / 3.14 sur Windows, et la version récente de FastAPI installée à la place range les routes autrement. Les routes partenaires ont été vérifiées par de vraies requêtes HTTP sur l'application.
- Non exécutés localement : preuves Groth16 réelles (snarkjs absent), intégration PostgreSQL (`TEST_POSTGRES_URL` non défini), script de bout en bout (réseau Docker), vérification TypeScript du site React (dépendances `frontend/` non installées). La syntaxe des fichiers JavaScript modifiés a été contrôlée.

---

## 6. Priorités recommandées

1. **Nonce signé vérifiable par les pairs** (C4) : dernier point qui permet à un nœud compromis de rejouer une preuve.
2. **Lancer le script de bout en bout** (`scripts/e2e_authentication.py`) dans l'environnement Docker, pour valider le parcours site partenaire avec de vraies preuves.
3. **Mesure des temps de `VerifierPreuve`** en environnement Docker, pour ajuster `GRPC_VERIFY_TIMEOUT_SECONDS` (C3), puis réduction des vérifications redondantes (C7).
4. **Retirer le site `novapay-demo`** du schéma en production.
