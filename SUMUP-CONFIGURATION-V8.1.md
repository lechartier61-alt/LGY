# LGY.fr V8.1 — Paiement SumUp

Stripe n'est pas utilisé dans cette version. Le paiement en ligne passe par **SumUp Hosted Checkout**.

## Variables Railway

```text
SUMUP_API_KEY=sup_sk_...
SUMUP_MERCHANT_CODE=VOTRE_CODE_MARCHAND
APP_URL=https://lgy.fr
```

Gardez également les variables existantes :

```text
NODE_ENV=production
TRUST_PROXY=1
TOKEN_SECRET=...
RESEND_API_KEY=re_...
RESEND_FROM_EMAIL=LGY Boulangerie <bonjour@lgy.fr>
RESEND_REPLY_TO=contact@lgy.fr
```

## Fonctionnement

- LGY recalcule le montant de la commande côté serveur.
- Le serveur crée un Hosted Checkout SumUp.
- Le client est redirigé vers la page de paiement SumUp.
- Les données de carte ne transitent pas par LGY.fr.
- Le statut final est revérifié avec l'API SumUp.
- Les webhooks provoquent eux aussi une vérification serveur.
- La commande passe à `Payé` uniquement lorsque SumUp renvoie `PAID`.
- L'e-mail de confirmation de commande part après la confirmation du paiement.
- En cas de `FAILED` ou `EXPIRED`, le client peut relancer le paiement.

## Administration

Administration → Paiements affiche l'état de la configuration SumUp sans exposer la clé secrète.

Dans Administration → Commandes, le bouton **Vérifier SumUp** permet de resynchroniser manuellement le statut.
