# LGY.fr V8.2 — Redesign public premium

## Objectif

Repenser l'ensemble de l'expérience côté client pour obtenir une interface :
- plus qualitative ;
- plus calme visuellement ;
- plus facile à comprendre ;
- plus rapide à utiliser ;
- cohérente sur ordinateur, tablette et mobile.

La palette LGY crème / brun / doré est conservée.

## Changements principaux

### Accueil
- hero entièrement reconstruit ;
- hiérarchie typographique plus premium ;
- Circuit court et Produits locaux mis en avant sans surcharger ;
- paiement SumUp et fabrication artisanale visibles dès le premier écran ;
- accès immédiat à la boutique et au compte ;
- catégories dynamiques accessibles depuis l'accueil ;
- parcours « Commander en 3 étapes ».

### Boutique
- introduction simplifiée ;
- filtres et recherche plus lisibles ;
- barre de filtres confortable sur desktop/mobile ;
- cartes produit modernisées ;
- accès plus évident aux informations et à l'ajout panier.

### Produit
- grille plus équilibrée ;
- photo mieux mise en valeur ;
- informations alimentaires structurées ;
- bloc d'achat plus lisible.

### Panier / commande
- panier plus clair ;
- récapitulatif mieux hiérarchisé ;
- checkout SumUp simplifié en 3 étapes ;
- résumé de commande conservé à portée de vue.

### Compte
- connexion / inscription plus lisibles ;
- espace personnel modernisé ;
- icône compte corrigée : elle ne se transforme plus en caractère/emoji.

### Mobile
- barre inférieure simplifiée à 4 actions :
  Accueil / Boutique / Compte / Panier.

## Suivi de commande retiré

La page publique de suivi a été supprimée pour le moment :
- retirée du header ;
- retirée du footer ;
- retirée de la navigation mobile ;
- retirée du sitemap ;
- route frontend supprimée ;
- API publique de suivi supprimée ;
- l'ancienne URL `/suivi` redirige temporairement vers `/compte`.

Les clients reçoivent toujours les informations importantes par e-mail.
Les statuts de commande restent disponibles dans l'administration.

## SumUp / Resend

Les intégrations SumUp et Resend sont conservées.
Après paiement SumUp, la confirmation affiche uniquement le numéro de commande et le statut de paiement.
Les e-mails ne contiennent plus de lien vers une page de suivi.
