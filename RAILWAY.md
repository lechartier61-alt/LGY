# Déploiement public Railway — LGY.fr V8.4

## Volume persistant obligatoire
Ajoutez un Railway Volume au service LGY avec le Mount Path `/data`.
LGY.fr détecte automatiquement `RAILWAY_VOLUME_MOUNT_PATH`.

Le Volume stocke :
- `/data/data` : commandes, clients, paramètres, promos et journaux ;
- `/data/uploads` : images ajoutées depuis l'administration.

Ne montez pas le Volume directement sur `/app/data`.

## Variables Railway obligatoires
```text
NODE_ENV=production
TRUST_PROXY=1
APP_URL=https://lgy.fr

ADMIN_EMAIL=admin@lgy.fr
ADMIN_PASSWORD=CHOISIR_UN_MOT_DE_PASSE_FORT_DE_12_CARACTERES_MINIMUM
TOKEN_SECRET=UNE_CLE_ALEATOIRE_D_AU_MOINS_32_CARACTERES

SUMUP_API_KEY=sup_sk_...
SUMUP_MERCHANT_CODE=VOTRE_CODE_MARCHAND

RESEND_API_KEY=re_...
RESEND_FROM_EMAIL=LGY Boulangerie <bonjour@lgy.fr>
RESEND_REPLY_TO=contact@lgy.fr
```

Générer `TOKEN_SECRET` :
```bash
openssl rand -base64 48
```

Alternative : `ADMIN_PASSWORD_HASH` via `npm run hash-password -- "VotreMotDePasseTresFort"`.
En production, `Admin123` n'est plus accepté par défaut.

## Vérifications
- `https://lgy.fr/api/health` → `healthy`
- `https://lgy.fr/api/ready` → `ready`

`/api/ready` contrôle TOKEN_SECRET, admin, Volume, SumUp, Resend et APP_URL HTTPS.

## SumUp
Utilisez une clé API secrète SumUp uniquement dans Railway. Hosted Checkout est utilisé. Le serveur revérifie le checkout avant de marquer la commande `Payé`.

## Resend
Vérifiez le domaine `lgy.fr` et ses DNS dans Resend, puis envoyez un e-mail réel depuis Admin → E-mails.

## Architecture
Utilisez un seul replica Railway tant que les commandes et clients sont stockés en JSON + Volume. Pour plusieurs replicas, migrez vers PostgreSQL.
