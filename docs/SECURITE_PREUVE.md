# Sécurité de la preuve FaceIN : ce qui est garanti, ce qui ne l'est pas

Ce document accompagne `circuits/distance.circom`, la pop-up `client_api/` et
l'API. Il complète l'audit `docs/AUDIT_DEVELOP_2026-12-05.md` (lot de corrections
du 2026-12-05) et répond à ses points C1, C2, C9, C10, C12, I3 et R11.

## 1. Ce que prouve la preuve Groth16

Signaux publics : `[engagementAttendu, seuilMax, nonceHi, nonceLo]`.
Entrées privées : `vecteurOriginal`, `vecteurDuJour` (128 composantes chacun) et `sel`.

Le circuit garantit que celui qui a produit la preuve connaît :

1. un vecteur de référence et un **sel** dont l'arbre Poseidon
   (8×Poseidon(16) → 2×Poseidon(4) → Poseidon(h2a, h2b, sel)) vaut l'engagement
   enregistré à l'inscription ;
2. un vecteur du jour dont la distance euclidienne au carré au vecteur de
   référence est inférieure ou égale à `seuilMax` (16 000 000, soit 0,40 avant
   mise à l'échelle ×10 000), seuil imposé par le serveur et vérifié par l'API et
   par chaque nœud ;
3. chaque composante des deux vecteurs est dans `[-16384, 16383]`
   (`Num2Bits(15)`), et `seuilMax` tient sur 64 bits : aucune somme ne peut
   déborder modulo p pour faire passer un vecteur éloigné pour proche (C2) ;
4. la preuve est liée au nonce de la session (`nonceHi`, `nonceLo`) : elle ne
   peut pas être rejouée sur une autre session.

Le sel (248 bits aléatoires, jamais envoyé) empêche de tester un visage candidat
contre un engagement publié : sans le sel, connaître le visage ne suffit ni à
recalculer l'engagement ni à produire une preuve (C10).

## 2. Ce que la preuve ne prouve pas

- **Que le vecteur du jour vient d'une caméra.** Le circuit prouve une relation
  entre des nombres. Quiconque détient le modèle de référence (vecteur et sel)
  peut produire une preuve valide sans montrer son visage.
- **Que le vecteur de référence est un visage.** Il est fourni par le client
  lors de l'inscription.
- **Que les défis de vie ont réellement été exécutés.** Le rapport de défis est
  produit par le navigateur ; le serveur vérifie son lien au nonce, l'ordre et la
  chronologie des gestes, pas leur exécution.

La sécurité repose donc aussi sur la protection du modèle de référence et sur la
présence de l'appareil :

| Mesure | Rôle |
|---|---|
| Passkey obligatoire (C1) | Créée à l'inscription (`/api/inscription/preparer`, `/api/register`), exigée à chaque connexion : voler le modèle ne suffit pas, il faut aussi l'authentificateur de l'appareil et la vérification de l'utilisateur. `FACEIN_PASSKEY_OBLIGATOIRE` peut être coupé en développement seulement. |
| Modèle chiffré (C9) | Vecteur et sel chiffrés en AES-GCM dans IndexedDB. Avec l'extension PRF, la clé provient de la passkey et n'est stockée nulle part ; sans PRF, clé AES non extractible. |
| Défis d'inscription vérifiés (I5) | Les défis de l'inscription sont tirés par le serveur comme à la connexion (`FACEIN_VIVACITE_INSCRIPTION`). |
| Capture multi-images (C3) | 5 descripteurs cohérents, un seul visage, même personne qu'au début des défis. |
| Quorum à l'inscription (I4) | Sans propagation à 2 nœuds sur 3, le compte est annulé : il n'existe jamais de compte que les nœuds ne connaissent pas. |

**Conséquence pour les comptes existants** : le circuit a changé (sel, contrôles
de plage) et la passkey est obligatoire. Les engagements créés avant ce lot ne
correspondent plus au circuit : ces comptes doivent être supprimés et recréés.
La pop-up et le frontend signalent un enregistrement local de l'ancien format.

## 3. Énumération des comptes (I3) : décision

`POST /api/register` répond `409` lorsqu'un identifiant, un e-mail ou une passkey
est déjà utilisé. Cela révèle l'existence d'un compte. **Ce comportement est
conservé volontairement** : l'identifiant est un pseudo public, montré aux sites
partenaires, et l'utilisateur doit savoir immédiatement qu'il doit en choisir un
autre. Le masquer exigerait une confirmation par e-mail, absente de FaceIN.
Limites mises en place : `/api/inscription/preparer` ne dit rien de la
disponibilité, les deux routes sont limitées en débit (rate limit par IP), et
`/api/nonce` répond de la même façon que le compte existe ou non.

## 4. Mise en place des clés (trusted setup, C12)

Une preuve Groth16 n'est sûre que si personne ne connaît l'aléa de la cérémonie
qui a produit les clés (« toxic waste ») : sinon, il pourrait forger des preuves.
La cérémonie a deux phases, chacune sûre dès qu'**un seul** de ses contributeurs
a détruit son aléa.

1. **Phase 1 (Powers of Tau) : publique.** `circuits/ptau.sh` télécharge
   `powersOfTau28_hez_final_15.ptau` (cérémonie Hermez/Polygon, 54 contributions
   et une balise finale) et le refuse si son empreinte BLAKE2b-512 diffère de
   celle publiée dans le README de snarkjs. Le fichier n'est plus versionné ni
   généré localement. `./ptau.sh --complet` revérifie toutes ses contributions.
2. **Phase 2 (propre au circuit) : plusieurs contributeurs.** `circuits/build.sh`
   fait le setup sur ce Powers of Tau et une première contribution. Chaque
   membre de l'équipe ajoute ensuite la sienne, l'un après l'autre :

   ```bash
   cd circuits && npm ci
   ./ceremonie.sh contribuer "Prénom Nom"   # aléa tiré en mémoire, jamais écrit
   # committer client_api/circuit/*, frontend/public/facein/circuit/distance.zkey
   # et nodes/shared/verification_key.json, puis le suivant repart de là
   ```

   Enfin, `./ceremonie.sh finaliser <balise>` applique une balise aléatoire
   publique, choisie à l'avance et imprévisible (par exemple la valeur d'un
   tour drand annoncé, https://drand.love). Plus aucune contribution n'est
   possible ensuite.
3. **Vérification.** `./ceremonie.sh verifier` recompile le circuit (circom
   **2.2.3**, la version des artefacts livrés : une autre version produit un
   autre `distance.r1cs`), puis vérifie toute la chaîne (Powers of Tau public →
   circuit → chaque contribution → clé livrée) et que la clé de vérification
   des nœuds est bien celle de la clé livrée. La CI l'exécute (job « Circuit
   ZKP »).
4. **Empreintes.** `client_api/circuit/SHA256SUMS` (wasm, zkey, clé de
   vérification) est réécrit à chaque contribution ;
   `client_api/tests/circuit-empreintes.test.cjs` vérifie que les fichiers
   livrés à la pop-up, au frontend et aux nœuds sont bien ceux-là (C6).

**Ne pas relancer `build.sh` pour contribuer** : il refait le setup et efface
les contributions déjà présentes. Après chaque changement de clé, reconstruire
les images (`docker compose build api api-2 node-a node-b node-c nginx`) : l'API
et les nœuds embarquent la clé de vérification.

État au 09/12/2026 : Powers of Tau public Hermez, une contribution
(« Contribution 1 »), pas encore de balise finale.

## 5. Nonces et redémarrages (R11)

Les nonces sont émis par un nœud et gardés **en mémoire** de ce nœud, avec une
durée de vie de 120 secondes (`DUREE_NONCE_SECONDES`). Un redémarrage du nœud émetteur les invalide :
l'utilisateur dont la connexion était en cours la recommence. Ce choix évite de
répliquer un état éphémère ; il est sans effet sur la sécurité (un nonce perdu ne
peut plus être utilisé). Les nœuds redémarrent automatiquement
(`restart: unless-stopped`).
