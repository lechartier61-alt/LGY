@echo off
cd /d "%~dp0"
where bash >nul 2>nul
if errorlevel 1 (
  echo ERREUR : Git Bash / bash n'est pas disponible.
  echo Ouvrez ce dossier dans Git Bash et lancez :
  echo ./push-github-remplacer.sh
  pause
  exit /b 1
)
bash "./push-github-remplacer.sh"
pause
