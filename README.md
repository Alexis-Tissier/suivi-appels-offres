# Suivi AO

Application React professionnelle de suivi des appels d’offres.

## Fonctions

- scan d’un dossier local ou d’un partage réseau ;
- suivi des offres en attente, gagnées et perdues ;
- reconnaissance des archives et détection des doublons ;
- relances, historique des statuts et anomalies ;
- ajout et modification manuels ;
- ouverture native des dossiers ;
- tableau de bord, filtres, analyses et export CSV ;
- sauvegardes locales automatiques.

## Essai local

Prérequis : Node.js 20.19 ou plus récent.

```bash
npm install
npm run dev
```

L’interface de développement s’ouvre sur `http://127.0.0.1:5173`.

## Application Windows

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows\Construire-Suivi-AO.ps1
```

Les fichiers sont générés dans `release/` :

- un installateur Windows ;
- un exécutable portable.

L’application de bureau conserve sa configuration et sa base dans le profil Windows de l’utilisateur. Le dossier d’appels d’offres peut rester sur le serveur.

## Lancement rapide depuis un serveur lent

Ne lancez pas l’exécutable Electron directement depuis le partage réseau. Placez dans le même dossier serveur :

- l’exécutable `Suivi-AO-*-portable.exe` ;
- `windows/Lancer-Suivi-AO.cmd` ;
- `windows/lancer-depuis-serveur.ps1`.

Le fichier `Lancer-Suivi-AO.cmd` copie automatiquement la version portable dans `%LOCALAPPDATA%\SuiviAO` seulement lorsqu’elle change, puis démarre la copie locale. Le chargement reste donc rapide, tandis que les mises à jour continuent d’être distribuées depuis le serveur.

## Publication sur GitHub depuis Fedora

Après extraction de l’archive :

```bash
chmod +x publier-sur-github-fedora.sh
./publier-sur-github-fedora.sh
```

Le script utilise votre connexion GitHub, remplace l’ancienne interface Python sur `main`, crée le tag `v1.1.0` et déclenche la construction des exécutables Windows.

La publication PowerShell reste également disponible dans `publier-sur-github.ps1`.

## Construction automatique

Le workflow GitHub Actions `.github/workflows/windows-build.yml` construit les deux exécutables Windows :

- manuellement depuis l’onglet **Actions** ;
- à chaque modification de la branche `main` ;
- lors de la création d’un tag `v*`, avec publication dans une release GitHub.

## Données

Les données métier, chemins réseau, sauvegardes et exports ne sont pas versionnés. Ne publiez jamais les dossiers `data/`, `backups/`, `exports/` ni les exécutables contenant des données réelles.
