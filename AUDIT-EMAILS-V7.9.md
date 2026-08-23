# Audit Resend / e-mails V7.9

- ✅ Healthcheck
- ✅ Page mot de passe oublié
- ✅ Création compte
- ✅ E-mail de bienvenue
- ✅ Demande mot de passe oublié
- ✅ E-mail de réinitialisation
- ✅ Lien signé de réinitialisation
- ✅ Réinitialisation mot de passe
- ✅ Connexion avec le nouveau mot de passe
- ✅ Lien reset à usage unique
- ✅ Création commande pour test e-mail — {"id":"LGY-2026-3E329C61","status":"Commande reçue","total":8.5,"createdAt":"2026-08-19T20:42:28.817Z","trackingToken":"
- ✅ E-mail confirmation de commande
- ✅ Connexion admin
- ✅ État Resend dans l'admin
- ✅ E-mail de test depuis l'admin
- ✅ Mise à jour statut commande
- ✅ E-mail changement de statut
- ✅ Endpoint Resend /emails
- ✅ Authentification Bearer Resend

Requêtes e-mail interceptées pendant le test : 6.
Aucun e-mail réel n'a été envoyé pendant l'audit : les tests utilisent un serveur Resend local factice.

## Sécurité
- La clé Resend reste uniquement dans Railway.
- Le mot de passe du client n'est jamais envoyé par e-mail.
- Les liens de réinitialisation expirent après 30 minutes.
- Une réinitialisation réussie invalide le lien et les anciennes sessions du compte.
