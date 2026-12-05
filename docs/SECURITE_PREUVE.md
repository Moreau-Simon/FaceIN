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

`circuits/build.sh` produit les clés avec une cérémonie **locale à un seul
contributeur** : `pot15_final.ptau` est généré sur la machine, puis une seule
contribution de phase 2 est faite. Quiconque connaît l'aléa de cette cérémonie
(« toxic waste ») pourrait forger des preuves. C'est acceptable pour la SAE et
pour un environnement de démonstration, **pas pour une production**, qui doit :

1. utiliser un Powers of Tau public à nombreux contributeurs (par exemple
   `powersOfTau28_hez_final_15.ptau` de la cérémonie Hermez/Polygon), placé dans
   `circuits/pot15_final.ptau` avant `build.sh` (le script ne le régénère pas
   s'il existe) ;
2. faire la phase 2 avec plusieurs contributeurs indépendants
   (`snarkjs zkey contribute` successifs, puis `snarkjs zkey verify`) ;
3. publier les empreintes des artefacts : `build.sh` écrit
   `client_api/circuit/SHA256SUMS` (wasm, zkey, clé de vérification), et
   `client_api/tests/circuit-empreintes.test.cjs` vérifie que les fichiers livrés
   à la pop-up, au frontend et aux nœuds sont bien ceux-là (C6).

## 5. Nonces et redémarrages (R11)

Les nonces sont émis par un nœud et gardés **en mémoire** de ce nœud, avec une
durée de vie de 120 secondes (`DUREE_NONCE_SECONDES`). Un redémarrage du nœud émetteur les invalide :
l'utilisateur dont la connexion était en cours la recommence. Ce choix évite de
répliquer un état éphémère ; il est sans effet sur la sécurité (un nonce perdu ne
peut plus être utilisé). Les nœuds redémarrent automatiquement
(`restart: unless-stopped`).
