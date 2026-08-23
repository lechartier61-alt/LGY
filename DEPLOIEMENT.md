# Déploiement LGY.fr V8.4

Le guide de référence est `RAILWAY.md`.

Ordre recommandé :

1. pousser le projet sur GitHub ;
2. créer le service Railway ;
3. attacher un **Volume à `/data`** ;
4. ajouter les variables de `.env.example` ;
5. connecter `lgy.fr` ;
6. vérifier SumUp et Resend ;
7. ouvrir `/api/health` puis `/api/ready` ;
8. compléter les derniers paramètres légaux dans l'administration ;
9. faire une commande de test réelle de faible montant avant l'ouverture.

Ne publiez jamais `.env`, les clés SumUp/Resend, `TOKEN_SECRET` ou le mot de passe administrateur.
