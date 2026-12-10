# Abandon : panier de la fiche et webhooks

Décision D14. Code lu : `checkout/repos/lead-repo.ts` (en entier), `webhooks/outbound/sources/from-cart-abandon.ts`, `sources/from-wizard-step1-abandon.ts`, `cart-abandon-scanner.ts:85-135`, `lead-step1-abandon-scanner.ts:38-91`, `chat/db/schema.ts:601-616`. Exemples : [exemples-webhook.json](exemples-webhook.json).

## 1. Le problème

| Constat | Où |
|---|---|
| Le panier de la fiche (`chat_lead.cart_snapshot`) est écrit à l'étape 1 et plus jamais ensuite. L'étape 2 n'enregistre que la ville, l'adresse et la note | `lead-repo.ts:99-101`, `:296-313` |
| Le webhook `cart.abandoned` lit ce panier | `from-cart-abandon.ts:55-78` |
| Le webhook `lead.step1_abandoned` envoie `quantity: 1` en dur | `from-wizard-step1-abandon.ts:40` |

Sans changement, une cliente qui coche le 2e kit puis s'en va arrive dans Trello avec 1 kit à 99 MAD. L'équipe la rappelle sans savoir qu'elle voulait deux kits.

## 2. Réécriture du panier à chaque coche et décoche

Faite par la route `PATCH /api/checkout/lead/{leadId}/upsell` ([contrat](../07-prix-commande/contrat-api.yaml)), dans une nouvelle méthode `wizardLeadRepo.patchUpsell`.

| Étape | Règle |
|---|---|
| 1 | Lire la fiche. Introuvable ou déjà convertie : rien n'est écrit (`applied: false`) |
| 2 | Partir du panier actuel de la fiche, **sans ses lignes `kind: 'upsell'`** : ce sont les lignes principales |
| 3 | Si la case est cochée : ajouter les lignes de l'offre **relue en base** (nom = `crm_label`, prix de l'offre, `kind: 'upsell'`). Même fonction que le navigateur : `composeCart` |
| 4 | `totalCents` = somme des lignes (total **avant** remise, contrat historique de ce champ). `discountCents` et `couponCode` sont gardés tels quels ; `discountCents` est ramené au total des lignes principales s'il le dépasse |
| 5 | Une seule écriture : `cart_snapshot`, `cart_total_cents`, `upsell_state`, `updated_at`, avec `WHERE id = … AND purchased_at IS NULL` — une fiche qui a commandé est figée, comme pour l'adresse (`lead-repo.ts:282`) |
| 6 | `last_touched_step` n'est pas modifié par cette route |

Le navigateur n'envoie **aucun prix** : seulement le bras et l'état de la case.

Trois états du panier (extrait de `exemples-webhook.json`) :

| Moment | Lignes | `totalCents` | `discountCents` | Net annoncé au CRM |
|---|---|---|---|---|
| Après l'étape 1 | Pack FemiGlow ×1 | 19900 | 10000 | 99 |
| Après la coche | Pack FemiGlow ×1 ; Kit duo ×1 (`kind: 'upsell'`) | 25800 | 10000 | 158 |
| Après la décoche | Pack FemiGlow ×1 | 19900 | 10000 | 99 |

### Deux pièges du code actuel

1. **Le renvoi de l'étape 1 écrase le panier.** `upsertWizardLead` réécrit `cart_snapshot` avec ce que le navigateur envoie (`lead-repo.ts:223-225`) ; `createWizardLead` renvoie la fiche existante sans toucher au panier. Si la cliente revient à l'étape 1 après avoir coché, le panier à deux lignes serait remplacé par un panier à une ligne. Correction (AR09) : le **serveur** recompose le panier de la fiche avec `chat_lead.upsell_state` (lignes principales reçues + ligne d'upsell relue de l'offre) : le choix n'est pas effacé (AR09). Le navigateur envoie en plus le panier composé ([compose-cart.md](../07-prix-commande/compose-cart.md) §3), mais c'est le serveur qui garantit.
2. **Zod retire les champs inconnus.** `cartItemSnapshotSchema` n'est pas strict : sans y déclarer `kind`, la ligne d'upsell perdrait sa marque en passant par la route de l'étape 1. Le champ est donc ajouté au schéma partagé.

Le type TypeScript de la colonne (`chat/db/schema.ts:601-614`) reçoit `kind?: 'main' | 'upsell'` sur les lignes. Aucune migration : la colonne est déjà un `jsonb`.

## 3. Webhook `cart.abandoned`

Le constructeur lit déjà plusieurs lignes. Avec le panier réécrit, **sans toucher au code** :

| Champ | Avant | Après (2e kit coché) | Ligne du code |
|---|---|---|---|
| `quantity` | 1 | 2 | `from-cart-abandon.ts:69` |
| `product_name` | `Pack FemiGlow` | `Pack FemiGlow + Kit duo` | `:57-62` (noms joints par ` + `, sans dédoublonnage) |
| `product_sku` | `FEMI-KIT-100` | `FEMI-KIT-100, FEMI-KIT-100` | `:63-68` — **le SKU est répété** : à dédoublonner comme dans `from-order.ts` |
| `total_price` | 99 | 158 | `:74-77` (total − remise, **sans** livraison : c'est déjà le cas aujourd'hui) |
| `note` | `cart-abandoned \| step:address \| promo:GLOW99 -100 MAD` | `… \| upsell:coché +59 MAD` | à ajouter |

Deux changements dans `from-cart-abandon.ts` :

- dédoublonner `product_sku` (sinon `FEMI-KIT-100, FEMI-KIT-100`) ;
- ajouter à la note `upsell:coché +<montant> <devise>` quand `upsell_state.selected` est vrai, montant lu dans `upsell_state.upsellCents`. Le mot « coché » dit à l'équipe que c'est une intention, pas une commande ; il évite aussi une lecture de l'offre en base dans le balayage.

Charge utile après :

```json
{
  "id": "cart-abandon:cl_exemple0000000000004",
  "full_name": "Nadia",
  "phone": "0623456789",
  "city": "Tanger",
  "country": "Maroc",
  "total_price": 158,
  "discount_amount": 100,
  "coupon_code": "GLOW99",
  "currency": "MAD",
  "quantity": 2,
  "product_name": "Pack FemiGlow + Kit duo",
  "product_sku": "FEMI-KIT-100",
  "note": "cart-abandoned | step:address | promo:GLOW99 -100 MAD | upsell:coché +59 MAD",
  "source": "TikTok",
  "source_channel": "TikTok · Payant · abandon",
  "lead_status": "abandoned"
}
```

## 4. Webhook `lead.step1_abandoned` : la quantité en dur

Aujourd'hui : `quantity: 1` (`from-wizard-step1-abandon.ts:40`). Ce webhook part pour une fiche qui n'a pas validé son adresse — donc aussi pour une cliente arrivée à l'étape 2, qui a coché, puis est partie.

Correction :

```ts
quantity: Math.max(1, (lead.cartSnapshot?.items ?? []).reduce((n, it) => n + (it.quantity ?? 0), 0)),
```

Même formule que `from-cart-abandon.ts:69`. Sans panier sur la fiche : 1, comme aujourd'hui. La note reçoit la même mention `upsell:coché +59 MAD` quand la case est cochée. Cette charge utile ne porte ni produit ni montant aujourd'hui : ce n'est pas changé.

| | Avant | Après (2e kit coché) |
|---|---|---|
| `quantity` | 1 | 2 |
| `note` | `step1-abandoned \| form:wizard_kit` | `step1-abandoned \| form:wizard_kit \| upsell:coché +59 MAD` |

## 5. Limite : chaque webhook d'abandon ne part qu'une fois

| Webhook | Part quand | Marqueur |
|---|---|---|
| `lead.step1_abandoned` | 5 minutes (réglable de 1 à 60) après la **validation de l'étape 1**, si l'adresse n'est pas validée | `step1_abandon_webhook_at` |
| `cart.abandoned` | 15 minutes après la **création de la fiche**, si pas d'achat | `abandon_webhook_at` |

Les deux délais comptent depuis le début, pas depuis le dernier geste (`lead-step1-abandon-scanner.ts:68-88`, `cart-abandon-scanner.ts:85-93`). Conséquences :

- une cliente qui coche **après** l'envoi du webhook n'est pas renvoyée : la carte garde 1 kit. La fiche de l'admin, elle, est à jour ;
- une cliente lente (plus de 5 minutes à l'étape 2) peut recevoir une carte « étape 1 abandonnée » à 1 kit, puis commander 2 kits : la carte de commande fait foi. C'est déjà vrai aujourd'hui pour l'adresse.

Ce comportement n'est pas modifié en version 1 : limite acceptée (AR09). Il est à connaître pour lire K07.

## 6. Ce qui change dans le code

| Fichier | Changement |
|---|---|
| `checkout/repos/lead-repo.ts` | Nouvelle méthode `patchUpsell(id, { cartSnapshot, upsellState })`, figée après achat |
| `checkout/schemas/common.ts` | `kind` facultatif sur `cartItemSnapshotSchema` |
| `chat/db/schema.ts` | Type de `cartSnapshot` : `kind?` ; colonne `upsellState` |
| `webhooks/outbound/sources/from-cart-abandon.ts` | SKU dédoublonnés ; mention dans la note |
| `webhooks/outbound/sources/from-wizard-step1-abandon.ts` | Quantité lue dans le panier ; mention dans la note |
| `checkout/repos/lead-repo.ts` (`upsertWizardLead`) | Au renvoi de l'étape 1, le panier de la fiche est recomposé par le serveur avec `upsell_state` (AR09) |
| `checkout/state/use-wizard-mutations.ts` | L'étape 1 envoie le panier composé |
| Tests | `sources/*.test.ts` existants : panier à deux lignes ; panier absent ; fiche sans `upsell_state` → charge utile identique à l'instantané actuel |

## 7. Dans l'admin

Sur un abandon, la fiche du lead affiche « 2e kit coché » (lu dans `upsell_state`) et le panier à 158 MAD. Liste : requête R5 de [requetes.sql](../06-donnees/requetes.sql). Écrans : `05-back-office/`.

## 8. Non vérifié

- Que le webhook `lead.step1_abandoned` est activé en production (réglage non lu).
- Ce que Baiti fait de `quantity: 2` sur une carte d'abandon : à regarder pendant l'essai de la question Q5.
- L'envoi de la fiche en tâche de fond (`CHECKOUT_OPTIMISTIC_WIZARD_ENABLED`) : si la fiche n'existe pas encore quand la cliente coche, la route répond `lead_not_found` et le navigateur renvoie l'état plus tard. L'enchaînement exact avec `lead-sync-queue.ts` est à écrire au développement.
