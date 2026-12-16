# Purge des photos de visages de l'historique Git

Six captures de visages réels (`lab_ia/capture1-1.png` à `lab_ia/capture3-2.png`)
ont été versionnées le 25/10/2026 (commit `9bfc7b8`). Un visage est une donnée
biométrique, donc une donnée sensible au sens de l'article 9 du RGPD.

La branche `fix/audit-securite` les supprime de l'arborescence et les ignore
(`.gitignore`). **Elles restent cependant dans l'historique** : n'importe qui
ayant accès au dépôt peut les récupérer depuis un ancien commit. Les retirer de
l'historique impose de réécrire celui-ci, puis de forcer la publication. Cette
opération touche toute l'équipe et ne s'annule pas : elle doit être faite par le
propriétaire du dépôt, une fois la branche `fix/audit-securite` fusionnée.

## 0. Avant de commencer

- Prévenir l'équipe : plus aucun push pendant l'opération ; fusionner ou fermer
  les pull requests ouvertes (leurs branches seront réécrites).
- Si le dépôt est ou a été public, considérer les photos comme divulguées :
  prévenir les personnes concernées et évaluer, avec l'enseignant référent, s'il
  s'agit d'une violation de données à documenter (RGPD, articles 33 et 34).

## 1. Sauvegarde de l'état actuel

```bash
git clone --mirror https://github.com/Moreau-Simon/FaceIN.git FaceIN-sauvegarde.git
```

Cette copie contient encore les photos : la garder hors de tout dossier
synchronisé, puis la supprimer à l'étape 6.

## 2. Réécriture

[git-filter-repo](https://github.com/newren/git-filter-repo) est l'outil
recommandé par Git et GitHub :

```bash
python -m pip install git-filter-repo
git clone --mirror https://github.com/Moreau-Simon/FaceIN.git FaceIN-purge.git
cd FaceIN-purge.git
git filter-repo --invert-paths --path-regex '^lab_ia/capture[0-9]+-[0-9]+\.png$'
```

## 3. Contrôle

Les deux commandes ne doivent rien afficher :

```bash
git log --all --oneline -- 'lab_ia/*.png'
git rev-list --all --objects | grep -E 'lab_ia/capture'
```

## 4. Publication forcée

Dans GitHub, *Settings → Branches* (ou *Rules*) : autoriser temporairement le
push forcé sur `main` et `develop`. Puis :

```bash
git remote set-url origin https://github.com/Moreau-Simon/FaceIN.git   # si besoin
git push --force --all
git push --force --tags
```

(`git push --mirror` échouerait sur les références `refs/pull/*`, en lecture
seule chez GitHub.) Rétablir ensuite la protection des branches.

## 5. Ce que la réécriture ne couvre pas

- **Pull requests** : GitHub conserve les commits des pull requests existantes
  (`refs/pull/N/head`) ; les photos restent visibles depuis ces pull requests et
  par l'URL directe du commit `9bfc7b8`. Ouvrir une demande au support GitHub
  (*Remove sensitive data*, https://support.github.com/request) en indiquant le
  dépôt, le commit `9bfc7b8`, les chemins `lab_ia/capture*.png` et les pull
  requests concernées, pour qu'ils suppriment les vues en cache et les
  références restantes.
- **Forks et clones** : chaque fork ou clone garde l'ancien historique.

## 6. Après la publication

Chaque membre de l'équipe :

1. pousse ou sauvegarde son travail non publié (sous forme de patch :
   `git format-patch origin/develop..`) ;
2. **supprime son clone local et reclone** le dépôt. Ne pas faire `git pull` ni
   fusionner une ancienne branche : l'ancien historique, photos comprises,
   serait republié.

Une fois que tous ont recloné, supprimer `FaceIN-sauvegarde.git` et
`FaceIN-purge.git`.
