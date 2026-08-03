#!/usr/bin/env bash
set -Eeuo pipefail

REPOSITORY="Alexis-Tissier/suivi-appels-offres"
BRANCH="main"
TAG="v1.1.0"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ZIP_FILE="${1:-}"

fail() {
  printf '\nErreur : %s\n' "$*" >&2
  exit 1
}

for command in git gh unzip; do
  command -v "$command" >/dev/null 2>&1 || fail "Commande manquante : $command. Installe-la avec : sudo dnf install -y git gh unzip"
done

APP_DIR=""
WORK_DIR=""

if [[ -f "$SCRIPT_DIR/package.json" && -d "$SCRIPT_DIR/src" && -d "$SCRIPT_DIR/.github" ]]; then
  APP_DIR="$SCRIPT_DIR"
else
  if [[ -z "$ZIP_FILE" ]]; then
    for candidate in       "$SCRIPT_DIR/suivi-ao-react-windows-source.zip"       "$SCRIPT_DIR/suivi-ao-react-windows-fedora.zip"; do
      if [[ -f "$candidate" ]]; then
        ZIP_FILE="$candidate"
        break
      fi
    done
  fi
  [[ -f "$ZIP_FILE" ]] || fail "Exécute ce script depuis le dossier extrait, ou place l'archive ZIP à côté du script."
fi

echo "Vérification de la connexion GitHub…"
if ! gh auth status --hostname github.com >/dev/null 2>&1; then
  echo "Connexion à GitHub requise. Une page web va s'ouvrir."
  gh auth login --hostname github.com --git-protocol https --web
fi

gh auth setup-git >/dev/null

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT
REPO_DIR="$WORK_DIR/repository"

if [[ -z "$APP_DIR" ]]; then
  SOURCE_DIR="$WORK_DIR/source"
  mkdir -p "$SOURCE_DIR"
  unzip -q "$ZIP_FILE" -d "$SOURCE_DIR"
  APP_DIR="$SOURCE_DIR/suivi-ao-react-windows"
  [[ -d "$APP_DIR" ]] || fail "Le dossier suivi-ao-react-windows est absent de l'archive."
fi

echo "Récupération du dépôt $REPOSITORY…"
gh repo clone "$REPOSITORY" "$REPO_DIR" -- --branch "$BRANCH"

# Remplace l'ancienne application tout en conservant l'historique Git.
find "$REPO_DIR" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf -- {} +
cp -a "$APP_DIR"/. "$REPO_DIR"/
rm -f "$REPO_DIR/publier-sur-github.ps1"

cd "$REPO_DIR"

if ! git config user.name >/dev/null; then
  GITHUB_LOGIN="$(gh api user --jq '.login')"
  GITHUB_NAME="$(gh api user --jq '.name // .login')"
  GITHUB_ID="$(gh api user --jq '.id')"
  git config user.name "$GITHUB_NAME"
  git config user.email "${GITHUB_ID}+${GITHUB_LOGIN}@users.noreply.github.com"
fi

git add -A
if git diff --cached --quiet; then
  echo "Aucune modification à publier."
else
  git commit -m "Remplace l'interface Python par l'application React Windows"
  git push origin "$BRANCH"
fi

if git ls-remote --exit-code --tags origin "refs/tags/$TAG" >/dev/null 2>&1; then
  echo "Le tag $TAG existe déjà : aucun nouveau tag créé."
else
  git tag -a "$TAG" -m "Suivi AO React Windows $TAG"
  git push origin "$TAG"
fi

printf '\nPublication terminée.\n'
printf 'Dépôt : https://github.com/%s\n' "$REPOSITORY"
printf 'Actions : https://github.com/%s/actions\n' "$REPOSITORY"
printf 'Exécutables : https://github.com/%s/releases\n' "$REPOSITORY"
printf '\nLa construction Windows est réalisée par GitHub Actions.\n'
