# Connexions aux sites partenaires enregistrées côté serveur

## Intention

Aujourd'hui, une connexion faite depuis la pop-up d'un site partenaire (ex. Maison
Macaron) n'est visible nulle part : l'espace client lit un historique local
(`localStorage`) rempli seulement par la page `/connexion` du site FaceIN, et le
journal du backoffice ne garde pas le site demandeur. Le but est de pouvoir montrer
à l'utilisateur et à l'admin où une identité FaceIN a servi.

## Objectifs

- Chaque tentative d'authentification (acceptée ou refusée, FaceIN ou partenaire)
  est enregistrée avec le site demandeur, l'identifiant du jeton émis et son expiration.
- La fin d'une connexion (déconnexion, révocation du jeton) est enregistrée.
- L'espace client lit ses connexions depuis l'API : mêmes données sur tous les appareils,
  connexions refusées incluses.
- L'utilisateur peut révoquer le jeton d'une connexion en cours.
- Le backoffice affiche le site dans le journal et permet de filtrer par site.

## Hors périmètre

- Bouton « Ne plus autoriser ce site » (`autorisations_service`).
- Correction de l'intégration côté Maison Macaron.

## Approches

1. Historique dans le navigateur, écrit aussi par la pop-up : rapide, mais local à
   l'appareil et invisible pour le backoffice. Écartée.
2. **Côté serveur, en enrichissant `evenements_authentification`** (retenue) : la table
   reçoit déjà chaque tentative ; on y ajoute le site, le jeton et sa fin. Une seule
   source pour l'espace client et le backoffice.
3. Nouvelle table dédiée aux connexions : doublonne le journal existant. Écartée.

## Conception

- **Migration 013** : colonnes `service` (identifiant du partenaire, ou `facein` pour
  l'espace FaceIN), `jeton_jti`, `jeton_expire_le`, `jeton_fin_le` ; index sur
  `jeton_jti`. Même définition dans `01_schema.sql`.
- **Authentification** : le décorateur d'audit enregistre le site résolu et, si un jeton
  est émis, son `jti` et son expiration (lus dans le jeton qui vient d'être signé).
- **Révocation d'un jeton** (`save_revoked_jti`) : renseigne `jeton_fin_le` de la
  connexion correspondante, quel que soit le chemin (déconnexion, révocation, etc.).
- **API** :
  - `GET /api/compte/connexions` (jeton de session FaceIN) : connexions de l'utilisateur
    du jeton, avec nom et origine du site, date, expiration, fin, statut
    (`active`, `ended`, `expired`, `refused`) et un drapeau « connexion courante ».
    Le `jti` n'est jamais renvoyé, seul l'identifiant de la ligne.
  - `POST /api/compte/connexions/{id}/fin` : révoque le jeton de cette connexion si elle
    appartient à l'utilisateur et est en cours.
- **Espace client** : remplace la lecture du `localStorage` par l'API. Sur une connexion
  partenaire, le bouton révoque le jeton et une note précise qu'il faut aussi se
  déconnecter du site partenaire (sa propre session n'est pas touchée).
  La connexion courante garde le comportement actuel (déconnexion complète).
- **Backoffice** : colonne « Site » dans le journal et filtre « Site ».

## Laissé au développeur

- Présentation exacte des statuts et des messages d'erreur.
- Nettoyage de `connections.ts` une fois l'API branchée.
