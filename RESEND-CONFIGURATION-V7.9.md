# LGY.fr V7.9 — Configuration Resend

## Variables Railway

```text
RESEND_API_KEY=re_...
RESEND_FROM_EMAIL=LGY Boulangerie <bonjour@lgy.fr>
RESEND_REPLY_TO=contact@lgy.fr
APP_URL=https://lgy.fr
```

Gardez aussi les variables existantes :

```text
NODE_ENV=production
TRUST_PROXY=1
TOKEN_SECRET=une_tres_longue_cle_aleatoire
```

## À faire dans Resend

1. Créer votre compte Resend.
2. Ajouter le domaine `lgy.fr`.
3. Ajouter dans la zone DNS de votre nom de domaine les enregistrements demandés par Resend.
4. Attendre que le domaine apparaisse comme vérifié.
5. Créer une clé API et la placer uniquement dans `RESEND_API_KEY` sur Railway.
6. Définir un expéditeur du domaine vérifié, par exemple :
   `LGY Boulangerie <bonjour@lgy.fr>`.
7. Redéployer Railway.
8. Ouvrir Administration → E-mails et envoyer un e-mail de test.

## E-mails automatiques ajoutés

- Bienvenue après création de compte.
- Confirmation de commande.
- Changement du statut d'une commande.
- Demande de réinitialisation de mot de passe.
- Confirmation après modification du mot de passe.
- E-mail de test depuis l'administration.

## Sécurité mot de passe

Le mot de passe du client n'est jamais envoyé par e-mail.
Le système utilise un lien temporaire signé, valable 30 minutes.
Après une réinitialisation réussie, ce lien ne peut plus être réutilisé et les anciennes sessions du compte sont invalidées.

## Important

La clé `RESEND_API_KEY` n'est jamais stockée dans les paramètres publics ou dans le navigateur.
Elle reste uniquement dans les variables privées de Railway.
