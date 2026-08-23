# Correctif Railway / GitHub — V8.4.1

## Pourquoi Railway a échoué

Le journal indiquait :

```text
The app contents that Railpack analyzed contains:
./
└── push-github-remplacer.sh
```

Donc Railway n'avait pas reçu l'application LGY complète.
Il ne voyait ni `package.json`, ni `server.js`, ni `public/app.js`.

Le problème n'était pas la commande de démarrage Node : le ZIP complet possède déjà :

```json
"scripts": {
  "start": "node server.js"
}
```

et `railway.json` demande déjà :

```text
npm start
```

## Correction apportée

Le nouveau `push-github-remplacer.sh` :

1. vérifie AVANT tout push que les fichiers suivants existent :
   - `package.json`
   - `server.js`
   - `railway.json`
   - `public/index.html`
   - `public/app.js`
   - `public/styles.css`
2. refuse de pousser si le dossier est incomplet ;
3. clone automatiquement `https://github.com/lechartier61-alt/LGY.git` dans un dossier temporaire ;
4. remplace le dépôt par TOUT le contenu du ZIP extrait ;
5. revérifie les fichiers ;
6. effectue le push sur `main`.

## À faire maintenant

1. Supprimez votre ancien dossier extrait s'il est incomplet.
2. Extrayez **ce ZIP V8.4.1 en entier**.
3. Ouvrez le dossier extrait.
4. Clic droit → **Open Git Bash here**.
5. Lancez :

```bash
./push-github-remplacer.sh
```

6. Tapez :

```text
OUI
```

## Vérification sur GitHub

Après le push, la racine du dépôt doit afficher au minimum :

```text
package.json
server.js
railway.json
public/
data/
push-github-remplacer.sh
```

Si GitHub n'affiche que `push-github-remplacer.sh`, ne relancez pas Railway : le dépôt est encore incomplet.

## Railway

Une fois GitHub corrigé, Railway doit détecter **Node** et lancer :

```text
npm start
```

Le message `Script start.sh not found` ne doit plus apparaître.

Après le déploiement :

```text
https://lgy.fr/api/health
https://lgy.fr/api/ready
```

doivent être vérifiés.
