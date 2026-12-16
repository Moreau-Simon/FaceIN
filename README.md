# FaceIN

**Se connecter avec son visage, sans jamais l'envoyer.**

FaceIN est un service de connexion sans mot de passe. L'utilisateur prouve qu'il est bien lui grâce à son visage et au déverrouillage de son appareil, sur le site FaceIN comme sur les sites partenaires qui l'intègrent. Son visage ne quitte jamais son appareil.

---

## Sommaire

1. [Présentation](#présentation)
2. [Comment ça marche](#comment-ça-marche)
3. [Vie privée et sécurité](#vie-privée-et-sécurité)
4. [Pour qui ?](#pour-qui-)
5. [Fonctionnalités](#fonctionnalités)
6. [Limites connues](#limites-connues)
7. [Le projet](#le-projet)
8. [Licence](#licence)

---

## Présentation

Les mots de passe s'oublient, se réutilisent et fuient. Les solutions biométriques classiques posent un autre problème : elles gardent des images ou des empreintes de visages sur leurs serveurs, et une base de visages qui fuit ne se répare pas.

FaceIN repose sur trois idées :

- **Le visage reste sur l'appareil.** Il est analysé dans le navigateur, et le modèle du visage est conservé chiffré sur l'appareil. Aucune image n'est envoyée.
- **Le serveur ne garde qu'une empreinte mathématique.** À l'inscription, seul un engagement cryptographique est enregistré : il ne permet pas de retrouver le visage.
- **Chaque connexion est une preuve, pas une photo.** L'appareil prouve que le visage présenté correspond au visage enregistré, sans le révéler, grâce à une preuve à divulgation nulle de connaissance. Plusieurs vérificateurs indépendants contrôlent cette preuve avant d'accepter la connexion.

---

## Comment ça marche

### Inscription

1. L'utilisateur choisit un pseudo, indique son adresse e-mail et accepte que son visage soit analysé sur son appareil.
2. Il réalise quelques gestes simples devant la caméra (cligner des yeux, tourner la tête, sourire) pour montrer qu'il est bien présent.
3. Il confirme avec le déverrouillage de son appareil (Windows Hello, Face ID, Touch ID ou une clé de sécurité). Cela crée une passkey liée à son compte.
4. Son modèle de visage est chiffré et gardé sur l'appareil. FaceIN n'en reçoit que l'empreinte mathématique.

### Connexion

1. L'utilisateur saisit son adresse e-mail.
2. Il confirme avec le déverrouillage de son appareil, puis réalise les gestes demandés devant la caméra.
3. L'appareil calcule une preuve que c'est bien le même visage qu'à l'inscription.
4. Les vérificateurs FaceIN contrôlent la preuve. Si la majorité l'accepte, l'utilisateur est connecté.

### Sur un site partenaire

Le site partenaire affiche un bouton « Se connecter avec FaceIN ». La connexion se fait dans une fenêtre FaceIN, puis le site reçoit seulement la confirmation que l'utilisateur est authentifié, avec son pseudo et son adresse e-mail. Le site ne voit jamais le visage.

---

## Vie privée et sécurité

| Information | Où elle se trouve |
|---|---|
| Images du visage | Nulle part : elles sont analysées en direct puis oubliées |
| Modèle du visage | Uniquement sur l'appareil de l'utilisateur, chiffré |
| Empreinte mathématique du visage | Chez FaceIN, elle ne permet pas de reconstituer le visage |
| Pseudo, adresse e-mail, date du consentement | Chez FaceIN |
| Preuve de connexion | Vérifiée puis abandonnée, jamais conservée |

Les garanties principales :

- **Pas de biométrie sur les serveurs.** Ni FaceIN ni les sites partenaires ne reçoivent d'image ou de modèle du visage.
- **Présence réelle.** Le déverrouillage de l'appareil et les gestes demandés rendent inutile une simple photo.
- **Décision partagée.** Une connexion n'est acceptée que si la majorité des vérificateurs indépendants est d'accord.
- **Pas de rejeu.** Chaque connexion utilise un défi à usage unique, valable deux minutes.
- **Consentement et effacement.** Aucune analyse sans accord explicite. L'utilisateur peut supprimer son compte et ses données à tout moment.

---

## Pour qui ?

- **Les utilisateurs**, qui veulent se connecter sans mot de passe et sans confier leur visage à un serveur. Le compte FaceIN est gratuit.
- **Les sites partenaires**, qui veulent proposer une connexion simple et sûre sans gérer de mots de passe ni de données biométriques.
- **Les administrateurs FaceIN**, qui suivent l'état du service, les comptes et les sites partenaires depuis une console dédiée.

---

## Fonctionnalités

**Pour l'utilisateur**

- Inscription et connexion par le visage et le déverrouillage de l'appareil.
- Un espace personnel qui liste ses connexions, sur FaceIN et sur les sites partenaires.
- La possibilité de mettre fin à une connexion en cours et de retirer l'accès d'un site partenaire.
- La suppression de son compte et de ses données, sur le serveur comme sur l'appareil.

**Pour les sites partenaires**

- Un bouton « Se connecter avec FaceIN » à ajouter à leur site.
- Une vérification de la connexion par leur propre serveur, avant d'ouvrir la session.
- Une connexion valable uniquement pour le site qui l'a demandée.

**Pour l'administration**

- Une vue d'ensemble de l'état du service et des vérificateurs.
- La gestion des comptes : consultation, révocation, suppression.
- La gestion des sites partenaires.
- Un journal des tentatives de connexion et des messages reçus.

---

## Limites connues

- **Un appareil, un modèle.** Le modèle du visage est gardé sur l'appareil où l'utilisateur s'est inscrit. Sur un autre appareil, il faut s'inscrire à nouveau.
- **Caméra et lumière.** Une caméra de mauvaise qualité ou un endroit sombre peuvent empêcher la détection du visage.
- **Premier chargement.** La première connexion sur un appareil télécharge les outils d'analyse, ce qui peut prendre quelques secondes.
- **Sessions des sites partenaires.** Retirer l'accès d'un site depuis son espace FaceIN empêche toute nouvelle vérification, mais le site doit lui-même fermer la session qu'il a déjà ouverte.
- **Gestes devant la caméra.** Ils compliquent la fraude par photo, mais ne remplacent pas le déverrouillage de l'appareil, qui reste la garantie principale de présence.

---

## Le projet

FaceIN est réalisé dans le cadre d'une SAÉ du BUT Informatique (3e année). Le projet explore une question : peut-on proposer une connexion par le visage sans que personne, ni le service ni les sites partenaires, ne garde le visage de l'utilisateur ?

---

## Licence

Tous droits réservés à leurs auteurs, en l'absence de licence explicite. Les bibliothèques tierces utilisées par le projet conservent leurs propres licences.
