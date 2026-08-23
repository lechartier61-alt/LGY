#!/usr/bin/env bash
set -euo pipefail

REPO_URL="https://github.com/lechartier61-alt/LGY.git"
BRANCH="main"
COMMIT_MESSAGE="LGY.fr V8.4.1 - correctif déploiement Railway"

SOURCE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "======================================================"
echo " LGY.fr - PUSH GITHUB COMPLET ET SECURISE"
echo " Depot   : $REPO_URL"
echo " Branche : $BRANCH"
echo "======================================================"
echo

# Sécurité : refuse catégoriquement d'envoyer un dossier incomplet.
REQUIRED_FILES=(
  "package.json"
  "server.js"
  "railway.json"
  "public/index.html"
  "public/app.js"
  "public/styles.css"
)

MISSING=0
for file in "${REQUIRED_FILES[@]}"; do
  if [[ ! -f "$SOURCE_DIR/$file" ]]; then
    echo "ERREUR : fichier obligatoire absent : $file"
    MISSING=1
  fi
done

if [[ "$MISSING" -ne 0 ]]; then
  echo
  echo "Le push est BLOQUE pour éviter de remplacer GitHub par un dossier incomplet."
  echo "Extrayez d'abord LE ZIP COMPLET, puis lancez ce script depuis ce dossier."
  exit 1
fi

echo "Application Node detectee :"
echo "  ✓ package.json"
echo "  ✓ server.js"
echo "  ✓ railway.json"
echo "  ✓ public/app.js"
echo
echo "Railway pourra donc detecter l'application Node et lancer : npm start"
echo

read -r -p "Remplacer completement GitHub ? Tapez OUI : " CONFIRM
if [[ "$CONFIRM" != "OUI" ]]; then
  echo "Annule."
  exit 0
fi

if ! command -v git >/dev/null 2>&1; then
  echo "ERREUR : Git n'est pas disponible."
  exit 1
fi

TMP_ROOT="$(mktemp -d)"
trap 'rm -rf "$TMP_ROOT"' EXIT
TARGET="$TMP_ROOT/LGY"

echo
echo "[1/5] Clonage du depot GitHub..."
git clone "$REPO_URL" "$TARGET"

echo
echo "[2/5] Remplacement par TOUS les fichiers du site..."
find "$TARGET" -mindepth 1 -maxdepth 1 ! -name ".git" -exec rm -rf {} +

# Copie tout le contenu extrait, sauf un éventuel .git local.
shopt -s dotglob nullglob
for item in "$SOURCE_DIR"/*; do
  name="$(basename "$item")"
  [[ "$name" == ".git" ]] && continue
  cp -R "$item" "$TARGET/"
done
shopt -u dotglob nullglob

cd "$TARGET"

# Double vérification après copie.
for file in "${REQUIRED_FILES[@]}"; do
  if [[ ! -f "$file" ]]; then
    echo "ERREUR APRES COPIE : $file absent. Push annule."
    exit 1
  fi
done

echo
echo "[3/5] Verification Node..."
if command -v node >/dev/null 2>&1; then
  node --check server.js
  node --check public/app.js
  echo "  ✓ Syntaxe Node OK"
else
  echo "  Information : Node n'est pas installe localement, verification syntaxique ignoree."
fi

git checkout -B "$BRANCH"
git add -A

if git diff --cached --quiet; then
  echo
  echo "Aucun changement a envoyer."
  exit 0
fi

if ! git config user.name >/dev/null 2>&1; then
  read -r -p "Nom Git a utiliser : " GIT_NAME
  git config user.name "$GIT_NAME"
fi

if ! git config user.email >/dev/null 2>&1; then
  read -r -p "E-mail Git a utiliser : " GIT_EMAIL
  git config user.email "$GIT_EMAIL"
fi

echo
echo "[4/5] Commit..."
git commit -m "$COMMIT_MESSAGE"

echo
echo "[5/5] Push complet vers GitHub..."
git push -u origin "$BRANCH" --force-with-lease

echo
echo "======================================================"
echo " TERMINE"
echo " GitHub contient maintenant l'application Node complete."
echo " Railway doit voir package.json + server.js et utiliser npm start."
echo "======================================================"
