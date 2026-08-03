# Architecture

## Interface

- React ;
- Vite pour le développement et la compilation ;
- interface mono-page sans dépendance graphique externe.

## Métier

`server.mjs` fournit l’API locale et porte la logique métier :

- lecture et analyse de l’arborescence ;
- reconnaissance des années, archives et appels d’offres ;
- gestion des doublons et anomalies ;
- synchronisation, relances, historique et export ;
- sauvegardes atomiques au format JSON.

## Bureau Windows

Electron ouvre l’interface dans une fenêtre native et embarque le serveur local. Aucune adresse locale n’est affichée à l’utilisateur.

Les données sont stockées hors de l’exécutable, dans le répertoire utilisateur Windows. Cette séparation permet de mettre à jour l’application sans écraser la configuration ni l’historique.

## Déploiement réseau

Le partage réseau contient uniquement l’exécutable portable et le petit lanceur Windows. Le lanceur maintient une copie à jour dans `%LOCALAPPDATA%\SuiviAO`, ce qui évite de charger Electron directement depuis le serveur lent.
