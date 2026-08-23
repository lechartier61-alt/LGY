# LGY.fr V8.0 — E-mails premium

Tous les e-mails transactionnels utilisent maintenant une vraie identité visuelle LGY :

- logo LGY en haut du message ;
- palette crème, brun et doré ;
- en-tête premium ;
- boutons d'action cohérents avec le site ;
- blocs d'information élégants ;
- rappel « Circuit court » et « Produits locaux » ;
- pied de page avec adresse, téléphone, e-mail, mentions légales et confidentialité ;
- responsive mobile.

## Modèles améliorés

- Bienvenue / création de compte.
- Réinitialisation du mot de passe.
- Confirmation du changement de mot de passe.
- Confirmation de commande avec récapitulatif des articles, total et retrait/livraison.
- Changement de statut de commande avec progression visuelle.
- E-mail de test Resend.

## Aperçus dans l'administration

Administration → E-mails permet désormais de visualiser les vrais modèles HTML :
- Bienvenue ;
- Confirmation commande ;
- Mise à jour de commande ;
- Mot de passe.

L'aperçu utilise exactement la même enveloppe graphique que les e-mails envoyés.

## Important pour le logo

Le logo est chargé depuis :
`APP_URL/assets/logo-lgy.png`

En production `APP_URL` doit donc être :
`https://lgy.fr`

Le site doit être publiquement accessible pour que les logiciels de messagerie puissent charger le logo.
