# Écran — Édition d'une offre

Route : `/admin/upsell/offers/[id]` · Composant : `src/components/admin/upsell/OfferForm.tsx` · Droits : `upsell:read` pour voir, `upsell:write` pour enregistrer, `upsell:publish` pour activer.

## But

Définir ce qui est ajouté à la commande, à quel prix, pour qui. Aucun texte destiné à la cliente ici : c'est le rôle de la présentation.

## Données affichées et champs

Source : `GET /api/admin/upsell/offers/[id]`. Enregistrement : `PATCH` du même chemin.

| Champ | Colonne | Règle | Valeur du brief |
|---|---|---|---|
| Nom (interne) | `name` | obligatoire, 60 caractères | Duo maman |
| Clé | `key` | minuscules, chiffres, tirets ; unique ; figée après activation (elle part dans la note CRM, D13) | `duo-maman` |
| Type | `type` | `extra_unit` ou `other_product` | Unité supplémentaire |
| Produit et variante | `lines[].sku` | variante existante et active (`SKU-EXISTE`, bloquant). Pour `extra_unit`, la variante du kit est préremplie et verrouillée | le kit |
| Nom de la ligne | `lines[].name` | affiché dans la fiche du lead et la commande | Kit duo |
| Quantité | `lines[].quantity` | entier ≥ 1 | 1 |
| Prix sans code promo | `lines[].unitPriceCents` | > 0 (`PRIX-COHERENT`, bloquant). Saisi en MAD, rangé en centimes | 99 MAD |
| Prix avec code promo | `lines[].unitPriceWithCodeCents` | vide (= même prix) ou entre 1 et le prix sans code (`PRIX-COHERENT`). S'applique quand un code promo valide est appliqué à la commande ; un crédit de fidélité ne compte pas (AR28) | 59 MAD |
| Prix de référence | `lines[].compareAtSource` + `lines[].compareAtUnitPriceCents` | source par défaut : « prix net du kit payé » (`main_net`, AR19 : 99 MAD avec le code, sinon le prix affiché du kit) ; ou « montant fixe » (`fixed`), alors vide ou strictement supérieur au prix. Avec `main_net`, le montant saisi sert d'exemple à l'aperçu | 99 MAD |
| Libellé CRM | `crm_label` | sert à `product_name` (D13). Refusé s'il est égal au titre du produit principal : le dédoublonnage des noms ferait disparaître le 2e kit de la carte Trello (`10-crm-abandon/`, DC4) | Kit duo |
| Maximum par commande | `max_per_order` | entier ≥ 1 | 1 |
| Conditions | `eligibility` | langues (fr, ar), appareils (mobile, ordinateur), villes (toutes ou liste), code promo (indifférent, avec, sans) | toutes |
| État | `status` | lecture seule ; change par les boutons | brouillon |

Panneau latéral, calculé à la volée :

| Bloc | Contenu | Source |
|---|---|---|
| Ce que la cliente paiera | avec code : kit 99 MAD + offre 59 MAD = 158 MAD hors livraison ; sans code : 199 + 99 = 298 MAD | `prix` du référentiel ; prix de la variante lu en base |
| Économie affichée | 40 MAD avec code, 100 MAD sans | référence − prix, dans chaque cas |
| Contrôles | `PRIX-COHERENT`, `SKU-EXISTE` (bloquants), `B10-seuil` (avertissement : le total franchit une centaine de plus que le kit seul) | `regles.yaml` > `offre` |
| Stock | unités disponibles de la variante ; alerte si 0 | `product_stock` |
| Présentations de cette offre | liste avec état, lien, bouton « Nouvelle présentation » | `upsell_presentation.offer_id` |
| Expériences qui l'utilisent | liste, lien | bras → présentation → offre |

## Actions

| Action | Effet | Droit |
|---|---|---|
| Enregistrer | `PATCH` ; reste en brouillon | write |
| Activer | `PATCH {status:'active'}` après contrôles bloquants | publish |
| Archiver | `PATCH {status:'archived'}` | publish |
| Nouvelle présentation | `POST /presentations {offerId}`, puis éditeur | write |
| Supprimer | `DELETE` (brouillon sans dépendance) | delete |

**Modifier une offre active.** Le prix d'une offre servie par une expérience en cours est verrouillé : changer le prix change ce que mesure chaque bras. Pour tester 59 contre 60, on duplique l'offre (F8 appliqué à l'offre). Nom, libellé CRM et conditions restent modifiables, avec confirmation.

## États vides

Offre neuve : champs préremplis avec les valeurs du type choisi ; blocs « Présentations » et « Expériences » : « Aucune pour l'instant. »

## États d'erreur

| Cas | Affichage |
|---|---|
| Champ invalide | message sous le champ, focus sur le premier champ fautif, bouton « Enregistrer » actif (on corrige et on renvoie) |
| 409 `upsell_stale_version` (modifiée ailleurs entre-temps) | « Cette offre a été modifiée par *quelqu'un* à *heure*. Rechargez pour voir sa version. » Les saisies restent à l'écran |
| 422 `SKU-EXISTE` | « La variante choisie n'existe plus ou n'est plus active. » |
| 409 `upsell_offer_in_use` | « Le prix est verrouillé pendant l'expérience *nom*. Dupliquez l'offre pour tester un autre prix. » |
| Quitter avec des changements non enregistrés | confirmation du navigateur |

## Confirmations

| Action | Texte |
|---|---|
| Activer | « Activer *nom* ? L'offre pourra être servie dès qu'une expérience en cours l'utilise. » |
| Modifier les conditions d'une offre servie | « Cette offre est servie par *expérience*. Le changement s'applique aux prochaines visiteuses et sera noté au journal. » |
| Archiver | voir la liste des offres |

## Mise en page

```
Upsell › Offres › Duo maman                                   ● Active
┌ Offre ───────────────────────────────────┐ ┌ Ce que la cliente paiera ──────┐
│ Nom            [Duo maman            ]   │ │ Kit avec GLOW99      99 MAD    │
│ Clé            [duo-maman] (figée)       │ │ + Kit duo            59 MAD    │
│ Type           (•) Unité supplémentaire  │ │ = 158 MAD hors livraison       │
│                ( ) Autre produit         │ │ Économie affichée    40 MAD    │
├ Ligne ajoutée ───────────────────────────┤ ├ Contrôles ─────────────────────┤
│ Variante       [Kit FemiGlow ▾] (verr.)      │ │ ✓ Prix cohérent                │
│ Nom de ligne   [Kit duo              ]   │ │ ✓ Variante active              │
│ Quantité [1]   Prix sans code [99] MAD   │ │ Sans code : 199 + 99 = 298 MAD │
│                Prix avec code [59] MAD   │ │ ✓ Seuils de 200 et 300 tenus   │
│ Prix de référence [99] MAD               │ ├ Stock ─────────────────────────┤
│ Libellé CRM    [Kit duo              ]   │ │ 500 unités                     │
│ Maximum par commande [1]                 │ ├ Présentations (3) ─────────────┤
├ Conditions ──────────────────────────────┤ │ Maman ou sœur · v2 · publiée   │
│ Langues  [x] français [x] arabe          │ │ …            [Nouvelle]        │
│ Appareils [x] mobile [x] ordinateur      │ ├ Expériences ───────────────────┤
│ Villes   (•) toutes ( ) liste            │ │ Premier test duo · en cours    │
│ Code promo (•) indifférent ( ) avec ( ) sans                                │
└──────────────────────────────────────────┘ └────────────────────────────────┘
[Enregistrer]  [Archiver]                                   (verr. = champ verrouillé)
```
