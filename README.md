# LGY.fr V8.4 — Public Ready

Site e-commerce de **LGY Boulangerie Pâtisserie — Le Horps**.

## Fonctionnalités principales

- accueil et expérience mobile premium ;
- boutique à catégories dynamiques ;
- catalogue administrable ;
- informations alimentaires et allergènes ;
- panier et commande invitée ou avec compte ;
- paiement sécurisé via **SumUp Hosted Checkout** ;
- e-mails transactionnels premium via **Resend** ;
- comptes clients, adresses et historique ;
- promotions et fidélité ;
- factures, bordereaux et lettres de remerciement ;
- pages légales, cookies et rétractation ;
- administration complète.

Le suivi public de commande est actuellement désactivé. Les mises à jour importantes sont envoyées par e-mail et les statuts restent disponibles dans l'administration.

## Déploiement Railway

Consultez d'abord :

- `DEPLOIEMENT-PUBLIC-V8.4.md`
- `RAILWAY.md`
- `.env.example`

Un **Railway Volume monté sur `/data` est obligatoire** avant d'accepter de vraies commandes afin de conserver commandes, comptes clients, paramètres et images entre les redéploiements.

## Démarrage local

Créez un fichier `.env` à partir de `.env.example`, puis :

```bash
npm start
```

Le serveur écoute le `PORT` fourni par l'environnement ou `3000` en local.

## Vérification

```bash
npm run check
```

En production :

```text
/api/health
/api/ready
```

`/api/ready` doit répondre `ready` avant l'ouverture commerciale.

## Administration

L'adresse admin est configurable avec `ADMIN_EMAIL`.
Le mot de passe doit être fourni via `ADMIN_PASSWORD` (12 caractères minimum) ou `ADMIN_PASSWORD_HASH`.
Aucun mot de passe administrateur public n'est intégré au code.

## Stockage

V8.4 utilise encore des fichiers JSON sur Volume persistant. Utilisez **un seul replica Railway**. Pour plusieurs replicas ou une montée en charge importante, migrez commandes et clients vers PostgreSQL.

## GitHub

Le script `push-github-remplacer.sh` est configuré pour :

```text
https://github.com/lechartier61-alt/LGY.git
```
