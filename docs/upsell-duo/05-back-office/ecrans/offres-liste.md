# Écran — Liste des offres

Route : `/admin/upsell/offers` · Composant : `src/components/admin/upsell/OffersList.tsx` · Droit : `upsell:read`.

## But

Voir « quoi et combien » : toutes les offres, leur état, ce qui en dépend.

## Données affichées

Source : `GET /api/admin/upsell/offers` (table `upsell_offer`).

| Colonne | Donnée | Colonne de la base |
|---|---|---|
| Offre | nom, clé en petit | `name`, `key` |
| Type | « Unité supplémentaire » / « Autre produit » | `type` (`extra_unit`, `other_product`) |
| Contenu | « 1 × Kit duo » | `lines[].name`, `lines[].quantity` |
| Prix | « 59 MAD avec code · 99 MAD sans » | `lines[].unitPriceWithCodeCents`, `lines[].unitPriceCents` |
| Conditions | « Toutes » ou résumé (« arabe, mobile ») | `eligibility` |
| Présentations | nombre, lien | compte de `upsell_presentation.offer_id` |
| En service dans | nom de l'expérience en cours, ou « — » | bras actifs dont la présentation vise l'offre |
| État | pastille Brouillon / Active / Archivée | `status` |
| Alerte | « Produit en rupture » (A-UPS-05) | `product_stock` de la variante visée |

Tri par défaut : actives, puis brouillons, puis archivées ; à état égal, la plus récente d'abord.

## Actions

| Action | Route | Droit |
|---|---|---|
| Nouvelle offre | `POST /api/admin/upsell/offers` (brouillon), puis `/offers/[id]` | write |
| Ouvrir | `/admin/upsell/offers/[id]` | read |
| Dupliquer | `POST` avec les champs copiés, clé suffixée `-copie` | write |
| Activer | `PATCH … {status:'active'}` | publish |
| Archiver | `PATCH … {status:'archived'}` | publish si active, write si brouillon |
| Supprimer (brouillon jamais utilisé) | `DELETE /api/admin/upsell/offers/[id]` | delete |
| Filtrer par état | `?status=` | read |

## États vides

| Cas | Affichage |
|---|---|
| Aucune offre | « Aucune offre. Une offre dit ce qui est ajouté à la commande et à quel prix. » + « Nouvelle offre » et « Mise en place guidée » |
| Filtre sans résultat | « Aucune offre dans cet état. » + « Effacer le filtre » |

## États d'erreur

| Code | Message |
|---|---|
| chargement échoué | « La liste n'a pas pu être chargée. » + « Réessayer » |
| 409 `upsell_offer_in_use` (archiver ou supprimer une offre servie) | « Cette offre est utilisée par l'expérience *nom*. Arrêtez l'expérience d'abord. » avec lien |
| 403 `upsell_forbidden` | « Votre rôle ne permet pas cette action. » ; le bouton est déjà masqué, le message couvre l'appel direct |

## Confirmations

| Action | Texte |
|---|---|
| Archiver une offre active | « Archiver *nom* ? Elle ne pourra plus être choisie dans une nouvelle expérience. Ses commandes passées restent lisibles. » |
| Supprimer | « Supprimer définitivement le brouillon *nom* ? » Refusé si une présentation ou une commande s'y rattache : dans ce cas, proposer « Archiver ». |

## Mise en page

```
Upsell › Offres
Vue d'ensemble [Offres] Présentations Expériences Réglages
État [Tous ▾]                                                        [Nouvelle offre]
┌────────────────┬─────────────────────┬────────────┬─────────┬───────┬─────────────┬──────────┬──────┐
│ Offre          │ Type                │ Prix       │ Condit. │ Prés. │ En service  │ État     │      │
├────────────────┼─────────────────────┼────────────┼─────────┼───────┼─────────────┼──────────┼──────┤
│ Duo maman      │ Unité supplémentaire│ 59 MAD ̶9̶9̶  │ Toutes  │ 3     │ Premier test│ ● Active │ ⋯    │
│ duo-maman      │ 1 × Kit duo         │            │         │       │             │          │      │
│ Duo 60         │ Unité supplémentaire│ 60 MAD ̶9̶9̶  │ Toutes  │ 1     │ —           │ Brouillon│ ⋯    │
└────────────────┴─────────────────────┴────────────┴─────────┴───────┴─────────────┴──────────┴──────┘
```
