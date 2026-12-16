<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/logo-sombre.svg">
  <img src=".github/assets/logo-clair.svg" alt="Logo FaceIN" width="140">
</picture>

# FaceIN

***L'authentification par reconnaissance faciale, sans transmission du visage.***

[![CI](https://github.com/Moreau-Simon/FaceIN/actions/workflows/ci.yml/badge.svg?branch=develop)](https://github.com/Moreau-Simon/FaceIN/actions/workflows/ci.yml) [![Dernier commit](https://img.shields.io/github/last-commit/Moreau-Simon/FaceIN/develop?label=dernier%20commit)](https://github.com/Moreau-Simon/FaceIN/commits/develop) [![Stars](https://img.shields.io/github/stars/Moreau-Simon/FaceIN?style=flat&logo=github&label=Stars)](https://github.com/Moreau-Simon/FaceIN/stargazers) ![Projet](https://img.shields.io/badge/projet-SA%C3%89%20BUT%20Informatique-3369F6) ![Licence](https://img.shields.io/badge/licence-tous%20droits%20r%C3%A9serv%C3%A9s-lightgrey)

</div>

---

FaceIN est un service d'authentification sans mot de passe. L'utilisateur prouve son identité à l'aide de son visage et du déverrouillage de son appareil, sur la plateforme FaceIN comme sur les sites partenaires qui l'intègrent. Aucune donnée faciale ne quitte son appareil.

---

## Sommaire

1. [Présentation](#présentation)
2. [Fonctionnement](#fonctionnement)
3. [Confidentialité et sécurité](#confidentialité-et-sécurité)
4. [Publics concernés](#publics-concernés)
5. [Fonctionnalités](#fonctionnalités)
6. [Limites connues](#limites-connues)
7. [Contexte du projet](#contexte-du-projet)
8. [Licence](#licence)

---

## Présentation

Les mots de passe sont oubliés, réutilisés et régulièrement exposés lors de fuites de données. Les solutions biométriques traditionnelles soulèvent une difficulté d'une autre nature : elles conservent des images ou des empreintes faciales sur leurs serveurs. Or, contrairement à un mot de passe, un visage compromis ne peut pas être remplacé.

FaceIN repose sur trois principes :

- **Le traitement du visage reste local.** L'analyse est effectuée dans le navigateur, et le modèle facial est conservé, chiffré, sur l'appareil de l'utilisateur. Aucune image n'est transmise.
- **Le serveur ne conserve qu'une empreinte mathématique.** À l'inscription, seul un engagement cryptographique est enregistré. Il ne permet en aucun cas de reconstituer le visage.
- **Chaque connexion repose sur une preuve, et non sur une image.** L'appareil démontre que le visage présenté correspond au visage enregistré, sans le révéler, au moyen d'une preuve à divulgation nulle de connaissance. Plusieurs vérificateurs indépendants contrôlent cette preuve avant d'autoriser la connexion.

---

## Fonctionnement

### Inscription

1. L'utilisateur choisit un identifiant, renseigne son adresse e-mail et consent à l'analyse de son visage sur son appareil.
2. Il effectue une série de gestes simples devant la caméra (clignement des yeux, rotation de la tête, sourire) afin d'attester de sa présence réelle.
3. Il confirme son inscription par le déverrouillage de son appareil (Windows Hello, Face ID, Touch ID ou clé de sécurité). Cette étape crée une passkey associée à son compte.
4. Son modèle facial est chiffré et conservé sur l'appareil. FaceIN n'en reçoit que l'empreinte mathématique.

### Connexion

1. L'utilisateur saisit son adresse e-mail.
2. Il confirme son identité par le déverrouillage de son appareil, puis effectue les gestes demandés devant la caméra.
3. L'appareil génère une preuve attestant qu'il s'agit du même visage qu'à l'inscription.
4. Les vérificateurs FaceIN contrôlent cette preuve. La connexion est accordée lorsque la majorité d'entre eux la valide.

### Connexion sur un site partenaire

Le site partenaire propose un bouton « Se connecter avec FaceIN ». L'authentification se déroule dans une fenêtre FaceIN, à l'issue de laquelle le site reçoit uniquement la confirmation de l'authentification, accompagnée de l'identifiant et de l'adresse e-mail de l'utilisateur. Le site n'a jamais accès au visage.

---

## Confidentialité et sécurité

| Donnée | Lieu de conservation |
|---|---|
| Images du visage | Aucun : elles sont analysées en temps réel puis supprimées |
| Modèle facial | Uniquement sur l'appareil de l'utilisateur, sous forme chiffrée |
| Empreinte mathématique du visage | Chez FaceIN, sans possibilité de reconstituer le visage |
| Identifiant, adresse e-mail, date du consentement | Chez FaceIN |
| Preuve de connexion | Vérifiée puis supprimée, jamais conservée |

Les garanties offertes par le service :

- **Aucune donnée biométrique sur les serveurs.** Ni FaceIN ni les sites partenaires ne reçoivent d'image ou de modèle du visage.
- **Vérification de la présence réelle.** Le déverrouillage de l'appareil et les gestes demandés empêchent l'utilisation d'une simple photographie.
- **Décision collégiale.** Une connexion n'est acceptée que si la majorité des vérificateurs indépendants la valide.
- **Protection contre le rejeu.** Chaque connexion s'appuie sur un défi à usage unique, valable deux minutes.
- **Consentement et droit à l'effacement.** Aucune analyse n'est réalisée sans accord explicite. L'utilisateur peut supprimer son compte et ses données à tout moment.

---

## Publics concernés

- **Les utilisateurs**, qui souhaitent se connecter sans mot de passe et sans confier leur visage à un serveur. Le compte FaceIN est gratuit.
- **Les sites partenaires**, qui souhaitent proposer une authentification simple et sécurisée, sans avoir à gérer de mots de passe ni de données biométriques.
- **Les administrateurs FaceIN**, qui supervisent l'état du service, les comptes et les sites partenaires depuis une console dédiée.

---

## Fonctionnalités

**Pour les utilisateurs**

- Inscription et connexion par reconnaissance faciale et déverrouillage de l'appareil.
- Un espace personnel recensant l'ensemble des connexions, sur FaceIN comme sur les sites partenaires.
- La possibilité de mettre fin à une session active et de révoquer l'accès d'un site partenaire.
- La suppression du compte et des données associées, sur le serveur comme sur l'appareil.

**Pour les sites partenaires**

- Un bouton « Se connecter avec FaceIN » à intégrer à leur site.
- La vérification de chaque connexion par leur propre serveur, préalablement à l'ouverture de la session.
- Une authentification valable exclusivement pour le site qui l'a sollicitée.

**Pour l'administration**

- Une vue d'ensemble de l'état du service et des vérificateurs.
- La gestion des comptes : consultation, révocation et suppression.
- La gestion des sites partenaires.
- Un journal des tentatives de connexion et des messages reçus.

---

## Limites connues

- **Un modèle par appareil.** Le modèle facial est conservé sur l'appareil utilisé lors de l'inscription. L'utilisation d'un autre appareil nécessite une nouvelle inscription.
- **Conditions de capture.** Une caméra de qualité insuffisante ou un éclairage faible peuvent empêcher la détection du visage.
- **Premier chargement.** La première connexion sur un appareil nécessite le téléchargement des outils d'analyse, ce qui peut prendre quelques secondes.
- **Sessions des sites partenaires.** La révocation de l'accès d'un site depuis l'espace FaceIN empêche toute nouvelle vérification, mais il appartient au site de clore la session qu'il a déjà ouverte.
- **Portée des gestes de vérification.** Ils rendent la fraude par photographie plus difficile, sans se substituer au déverrouillage de l'appareil, qui demeure la principale garantie de présence.

---

## Contexte du projet

FaceIN a été réalisé dans le cadre d'une SAÉ (situation d'apprentissage et d'évaluation) de troisième année du BUT Informatique. Le projet répond à une problématique précise : est-il possible de proposer une authentification par reconnaissance faciale sans que quiconque, ni le service ni les sites partenaires, ne conserve le visage de l'utilisateur ?

---

## Licence

En l'absence de licence explicite, tous les droits sont réservés à leurs auteurs. Les bibliothèques tierces utilisées par le projet restent soumises à leurs licences respectives.
