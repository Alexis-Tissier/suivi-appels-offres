# Suivi AO — version 7 Archives

- Les branches `_Archives`, `Archives`, `_Archive` et `Archive` sont analysées.
- Les AO archivés sont enregistrés et inclus dans tous les indicateurs et graphiques.
- Le statut est hérité du dossier parent : archives sous Gagné = gagnées ; archives sous Perdu = perdues ; archives sous En attente = en attente.
- Les structures Archives/année/AO et Archives/sous-dossier/année/AO sont reconnues.
- Un AO reconnu n’est pas parcouru plus profondément : DCE, Étude et Échanges ne deviennent pas de faux AO.
- Le tableau indique `— Archive` dans le statut et l’export Excel contient Archive Oui/Non.
- En cas de doublon, l’emplacement courant est prioritaire sur l’archive pour éviter le double comptage.
- Les dossiers absents restent conservés dans SQLite.

Lancement : `py -m pip install -r requirements.txt` puis `py application_ao.py`.

## Configuration locale et confidentialite

1. Copier `config_ao.example.json` sous le nom `config_ao.json`.
2. Modifier uniquement `config_ao.json` avec le chemin reel des dossiers.
3. Ne jamais publier `AO_data.db`, `config_ao.json`, le dossier `Sauvegardes` ou les exports Excel.
4. Le fichier `.gitignore` exclut automatiquement ces donnees.

La base SQLite et les sauvegardes restent locales. Le depot GitHub contient uniquement le code et la documentation.
