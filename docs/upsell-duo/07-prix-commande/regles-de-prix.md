# Règles de prix

Décisions : D02, D04, D15 et arbitrages AR06, AR19, AR27, AR28, AR30 du [référentiel](../00-cadrage/referentiel.yaml). AR28 remplace D03 : le prix de la ligne d'upsell dépend de la présence d'un code promo valide. Cas chiffrés à reprendre en tests : [cas-de-prix.csv](cas-de-prix.csv).

Tous les montants sont en centimes de MAD. Les frais de livraison des exemples (35 MAD) sont des **exemples** ; 45 MAD est le tarif par défaut constaté pour une ville non reconnue (`shipping-fee.ts:16`). 199 MAD est le prix du script de données, 100 MAD la valeur de GLOW99 dans le script de création : ni l'un ni l'autre n'a été lu en production.

## 1. La formule

```
principal      = Σ (prix unitaire × quantité) des lignes principales     (devis signé ou moteur de coupons, comme aujourd'hui)
remise         = min(valeur du code, principal)                          (code promo ou crédit de fidélité ; 0 sans code)
avec code      = un code promo (couponKind promo) valide est appliqué à la commande ; un crédit de fidélité ne compte pas
prix d'offre   = unitPriceWithCodeCents si « avec code » et s'il n'est pas nul (5900) ; sinon unitPriceCents (9900)
upsell         = Σ (prix d'offre × quantité de l'offre)                  (0 si la case n'est pas cochée)
attendu        = principal − remise + upsell                             = expectedTotalCents, HORS livraison
livraison      = tarif de la ville, ou 0 si la livraison est offerte     (inchangé, ne dépend ni du montant ni de la quantité)
total commande = attendu + livraison                                     = orders.total_cents
```

Écritures : `orders.discount_cents = remise`, `orders.upsell_cents = upsell`, `orders.shipping_cents = livraison`.

## Quand un code promo est-il « appliqué » ? (AR31, décision du propriétaire)

| Situation | Code appliqué | Prix du 2e kit |
|---|---|---|
| La cliente a saisi un code valide dans le formulaire | Oui | 59 MAD |
| Le code est arrivé par le paramètre du lien d'accès (code de campagne) | Oui | 59 MAD |
| Code appliqué, plus un crédit de fidélité | Oui | 59 MAD |
| Crédit de fidélité seul | Non | 99 MAD |
| Ni code saisi, ni code de lien | Non | 99 MAD |

Il n'y a pas de coupon d'accueil automatique en service. Le cas P25 reste dans la liste comme test de garde : si ce mécanisme était activé un jour, il ne donnerait pas le prix de 59 MAD sans nouvelle décision.

## 2. Les huit règles

| N° | Règle | Aujourd'hui dans le code | Ce qui change |
|---|---|---|---|
| P1 | Le prix d'une ligne d'upsell vient de l'offre, jamais du navigateur ni du moteur de coupons | Toute ligne passe par le devis du kit ou `resolveProductPricing` (`order-repo.ts:335-377`) | Les lignes `kind: 'upsell'` prennent une autre branche : devis d'offre, sinon offre active ([devis-offre.md](devis-offre.md)) |
| P2 | Le code ne s'applique qu'aux lignes principales (AR06) | Remise plafonnée au total de **toutes** les lignes : `Math.min(check.valueCents, computedTotal)` (`order-repo.ts:397-405`) | Plafond = `principal`. Sans cette correction, un crédit supérieur au prix du kit mordrait sur le 2e kit (cas P09) |
| P3 | Le contrôle d'égalité reste strict : `attendu` calculé = `expectedTotalCents` reçu, sinon 422 `price_mismatch` (D04) | `order-repo.ts:411-413` | Inchangé ; `details` gagne `upsellCents` calculé |
| P4 | La livraison ne bouge pas | `resolveShippingCents(ville)` (`shipping-fee-server.ts`) | Rien |
| P5 | Le nom de la ligne d'upsell est `upsell_offer.crm_label` (« Kit duo »), jamais un texte envoyé par le navigateur | Le nom vient du produit en base (`order-repo.ts:375`) | Branche upsell : `crm_label` |
| P6 | La quantité d'une ligne d'upsell est celle de l'offre (1). Une seule ligne d'upsell par ligne d'offre, `max_per_order` exemplaires au plus | Quantité libre de 1 à 99 (`schemas/common.ts:113`) | Contrôle de structure avant tout calcul : 400 `invalid_input` |
| P8 | Le prix d'une ligne d'upsell dépend du code promo réellement validé par le serveur (AR28) : 5900 avec un code promo, 9900 sans. Un crédit de fidélité, un code refusé ou un code mémorisé mais non revalidé = sans code. Le navigateur affiche le prix du cas en cours mais n'en décide pas | Aucun prix ne dépend aujourd'hui de la nature du code | `order-repo.ts` lit la nature du code validé (`check`) avant de chiffrer la ligne d'upsell ; cas P04, P08, P29, P31 à P36 |
| P7 | Un 2e kit qui ne peut pas être vendu ne bloque jamais la commande du premier (R1, G6) | — | 409 `upsell_unavailable` ; le navigateur retire la ligne et renvoie une fois (§5) |

## 3. Prix de référence affiché (« au lieu de … »)

Affichage seulement : il n'entre dans aucun contrôle. Il est recopié dans `order_items.compare_at_unit_price_cents` pour garder la trace de ce que la cliente a vu.

Offre de départ : `compareAtSource = "main_net"` (AR19, AR30) — le prix de référence est ce que la cliente paie pour son premier kit : `(principal − remise) / quantité principale`, arrondi au centime inférieur. S'il n'est pas strictement supérieur au prix de l'offre, rien n'est barré et aucune économie n'est annoncée.

| Situation | Kit payé | « au lieu de » | « +… » | Économie annoncée | Total hors livraison |
|---|---|---|---|---|---|
| Avec GLOW99 (code promo) | 99 MAD | 99 MAD | +59 MAD | 40 MAD | 158 MAD |
| Sans code | 199 MAD | 199 MAD | +99 MAD | 100 MAD | 298 MAD |
| Crédit de fidélité de 20 MAD (exemple) : pas un code promo | 179 MAD | 179 MAD | +99 MAD | 80 MAD | 278 MAD |
| Crédit de 250 MAD (exemple), supérieur au kit | 0 MAD | rien de barré | +99 MAD | aucune | 99 MAD |
| GLOW99 + crédit de 20 MAD (si le cumul est admis) | 79 MAD | 79 MAD | +59 MAD | 20 MAD | 138 MAD |

Avec `compareAtSource = "fixed"`, la colonne « au lieu de » vaut toujours `compareAtUnitPriceCents` de l'offre (9900).

Q1 et Q2 sont tranchées (AR27, AR28) : 59 MAD avec un code promo, 99 MAD sans. La règle `B10-seuil` est respectée dans les deux cas : 158 reste sous 200, 298 sous 300.

### Code saisi ou retiré à l'étape 2

| Geste | Navigateur | Serveur |
|---|---|---|
| Code promo validé | La carte, le total et le panier composé passent au prix avec code, aussitôt ; la case garde son état | `PATCH …/upsell` (état courant, `couponCode`) : revalide le code et réécrit `cart_snapshot` au prix du cas |
| Code retiré | Retour au prix sans code ; **la case reste cochée** ; annonce `annonce.prix_change` | idem, sans `couponCode` |
| Commande | `expectedTotalCents` calculé au prix affiché | Choisit le prix d'après le code réellement validé ; écart = 422 `price_mismatch` (cas P33, P34), puis commande d'un kit |

## 4. Tableau des cas

Colonnes en centimes. « Attendu » = `expectedTotalCents`. Livraison : 3500 = ville reconnue (exemple), 4500 = ville non reconnue, 0 = livraison offerte.

| Cas | Situation | Principal | Remise | Upsell | Attendu | Livraison | Total commande | Réponse |
|---|---|---|---|---|---|---|---|---|
| P01 | 1 kit sans code, case non cochée | 19900 | 0 | 0 | 19900 | 3500 | **23400** | 201 |
| P02 | 1 kit avec GLOW99, case non cochée | 19900 | 10000 | 0 | 9900 | 3500 | **13400** | 201 |
| P03 | 1 kit avec GLOW99, 2e kit coché à 59 MAD (cas du brief : 99 + 59 = 158) | 19900 | 10000 | 5900 | 15800 | 3500 | **19300** | 201 |
| P04 | 1 kit sans code, 2e kit coché à 99 MAD (199 + 99 = 298) | 19900 | 0 | 9900 | 29800 | 3500 | **33300** | 201 |
| P05 | P03 avec livraison offerte | 19900 | 10000 | 5900 | 15800 | 0 | **15800** | 201 |
| P06 | P03 avec ville non reconnue (tarif par défaut) | 19900 | 10000 | 5900 | 15800 | 4500 | **20300** | 201 |
| P07 | Crédit de fidélité 20 MAD (exemple), case non cochée | 19900 | 2000 | 0 | 17900 | 3500 | **21400** | 201 |
| P08 | Crédit de fidélité seul, 20 MAD (exemple), 2e kit coché : un crédit n'est pas un code promo, 2e kit à 99 MAD | 19900 | 2000 | 9900 | 27800 | 3500 | **31300** | 201 |
| P09 | Crédit 250 MAD (exemple) supérieur au kit, 2e kit coché : plafonné au kit, 2e kit à 99 MAD | 19900 | 19900 | 9900 | 9900 | 3500 | **13400** | 201 |
| P10 | Crédit 250 MAD (exemple), case non cochée | 19900 | 19900 | 0 | 0 | 3500 | **3500** | 201 |
| P11 | P03, offre archivée ou interrupteur admin coupé pendant la session | — | — | — | — | — | — | 409 `upsell_unavailable`, puis commande d'un kit : **13400** |
| P12 | P03, CHECKOUT_UPSELL=off posé pendant la session | — | — | — | — | — | — | 409 `upsell_unavailable`, puis commande d'un kit : **13400** |
| P13 | P03, devis d'offre expiré, offre toujours active aux mêmes prix | 19900 | 10000 | 5900 | 15800 | 3500 | **19300** | 201 |
| P14 | P03, devis expiré, prix avec code passé de 59 à 55 MAD entre-temps | 19900 | 10000 | 5500 | 15400 ≠ 15800 | — | — | 422 `price_mismatch`, puis commande d'un kit : **13400** |
| P15 | P03, devis valable mais prix avec code passé à 55 MAD : le devis fixe le prix montré (D04, revue I6) | 19900 | 10000 | 5900 (devis ; offre en base : 5500) | 15800 | 3500 | **19300** | 201 |
| P16 | P03 sans secret serveur : pas de devis, recalcul depuis l'offre | 19900 | 10000 | 5900 | 15800 | 3500 | **19300** | 201 |
| P17 | 2 kits principaux, GLOW99, 2e kit coché | 39800 | 10000 | 5900 | 35700 | 3500 | **39200** | 201 |
| P18 | Ligne d'upsell en quantité 2 alors que l'offre dit 1 | — | — | — | — | — | — | 400 `invalid_input` |
| P19 | Deux lignes d'upsell pour la même ligne d'offre | — | — | — | — | — | — | 400 `invalid_input` |
| P20 | Ligne d'upsell seule, sans ligne principale | — | — | — | — | — | — | 400 `invalid_input` |
| P21 | Prix d'upsell forgé à 1 MAD | 19900 | 10000 | 5900 | 15800 ≠ 10000 | — | — | 422 `price_mismatch`, puis commande d'un kit : **13400** |
| P22 | Offre d'un autre produit à 89 MAD (exemple FEMI-SERUM-30), sans prix avec code, GLOW99 | 19900 | 10000 | 8900 | 18800 | 3500 | **22300** | 201 |
| P23 | Offre d'un autre produit dont le SKU n'existe plus | — | — | — | — | — | — | 409 `upsell_unavailable`, puis commande d'un kit : **13400** |
| P24 | Variante de test à 60 MAD avec code, GLOW99 | 19900 | 10000 | 6000 | 15900 | 3500 | **19400** | 201 |
| P25 | Coupon automatique d'accueil : kit signé à 179 MAD (exemple), aucun code envoyé, 2e kit coché à 99 MAD | 17900 | 0 | 9900 | 27800 | 3500 | **31300** | 201 |
| P26 | Doublon : commande d'un kit de moins de 30 min, nouvelle demande avec 2e kit | — | — | — | — | — | **13400** (commande existante) | 200, `upsellCents: 0` |
| P27 | Doublon inverse : commande avec 2e kit de moins de 30 min, nouvelle demande sans | — | — | — | — | — | **19300** (commande existante) | 200, `upsellCents: 5900` |
| P28 | P03, vente hors stock fermée, 1 seule unité vendable | — | — | — | — | — | — | 409 `upsell_unavailable`, puis commande d'un kit : **13400** |
| P29 | GLOW99 mémorisé mais non revalidé (creditCents = 0) : code non envoyé, 2e kit à 99 MAD | 19900 | 0 | 9900 | 29800 | 3500 | **33300** | 201 |
| P30 | Ligne d'upsell portant le devis du kit principal : devis refusé, recalcul depuis l'offre | 19900 | 10000 | 5900 | 15800 | 3500 | **19300** | 201 |
| P31 | Code GLOW99 saisi à l'étape 2, case déjà cochée : le 2e kit passe de 99 à 59 MAD (298 → 158) | 19900 | 10000 | 5900 | 15800 | 3500 | **19300** | 201 |
| P32 | Code GLOW99 retiré à l'étape 2, case cochée : le 2e kit repasse à 99 MAD (158 → 298) | 19900 | 0 | 9900 | 29800 | 3500 | **33300** | 201 |
| P33 | Code retiré, mais la demande porte encore le total avec code (15800) | 19900 | 0 | 9900 | 29800 ≠ 15800 | — | — | 422 `price_mismatch`, puis commande d'un kit : **23400** |
| P34 | Code GLOW99 non validé par le serveur (expiré), demande au prix avec code | 19900 | 0 | 9900 | 29800 ≠ 15800 | — | — | 422 `price_mismatch`, puis commande d'un kit : **23400** |
| P35 | Code promo GLOW99 + crédit de fidélité 20 MAD (exemple), 2e kit coché : un code promo est appliqué, 2e kit à 59 MAD | 19900 | 12000 | 5900 | 13800 | 3500 | **17300** | 201 |
| P36 | Offre sans prix avec code (unitPriceWithCodeCents nul), GLOW99, 2e kit coché | 19900 | 10000 | 9900 | 19800 | 3500 | **23300** | 201 |

## 5. Quand le 2e kit ne peut pas être vendu

Règle P7. Trois refus peuvent venir du 2e kit seul : 409 `upsell_unavailable`, 422 `price_mismatch`, et 409 `idempotency_conflict` (voir [idempotence-doublons.md](idempotence-doublons.md)).

| Étape | Qui | Quoi |
|---|---|---|
| 1 | Serveur | Réserve d'abord les lignes principales ; si le 2e kit n'est pas vendable, libère tout et refuse (AR10). Rien ne reste réservé, rien n'est facturé. Journal `checkout.order.upsell_unavailable` avec la raison |
| 2 | Navigateur | Si la demande portait une ligne d'upsell et que le refus est `upsell_unavailable` ou `price_mismatch` : il décoche, masque l'encadré, recalcule le total, et **renvoie une fois** la commande sans le 2e kit |
| 3 | Serveur | Commande d'un kit, comme aujourd'hui |
| 4 | Navigateur | Le remerciement porte une seule ligne de plus : « 1 kit. Le 2e n'était plus disponible. » (`merci.indisponible`, AR10) |
| 5 | Si le second envoi échoue aussi | Traitement d'erreur actuel, inchangé |

Pourquoi renvoyer sans demander : la cliente paie **moins** que le montant qu'elle a vu, jamais plus ; l'appel de confirmation rattrape le reste ; et une commande perdue coûte plus qu'un 2e kit perdu. Décision confirmée par l'arbitrage AR10 : la commande d'un kit n'est jamais perdue (R1). L'extension de la même relance au 422 `price_mismatch`, quand la demande portait un 2e kit, est une décision de ce volet.

Raisons de `upsell_unavailable` (`details.reason`) : `off` (interrupteur ou variable), `offer_inactive`, `offer_not_found`, `not_eligible`, `sku_unknown`, `stock`.

## 6. Ordre des contrôles sur le serveur

1. Limiteur de débit, JSON, schéma Zod (400).
2. Fiche : existe, adresse validée (404, 409 `invalid_state`).
3. Doublon sur les lignes principales (200, commande existante) — [idempotence-doublons.md](idempotence-doublons.md).
4. Idempotence (rejeu, 409 `idempotency_conflict`).
5. Fiche déjà convertie (409 `lead_already_purchased`).
6. **Structure de l'upsell** : au moins une ligne principale ; pas deux lignes pour la même ligne d'offre ; quantité = celle de l'offre (400 `invalid_input`).
7. **Disponibilité de l'upsell** : interrupteurs, offre active, éligibilité, SKU (409 `upsell_unavailable`).
8. Prix des lignes principales et validation du code (inchangé) ; **puis** prix des lignes d'upsell, choisi d'après la nature du code validé (P8) ; remise plafonnée à `principal`.
9. Égalité avec `expectedTotalCents` (422 `price_mismatch`).
10. Livraison, stock (principal d'abord, voir [stock.md](stock.md)), écriture, consommation du stock.
11. Après la commande, sans jamais la bloquer : lien avec `upsell_assignment`, coupons, crédit de fidélité, webhook, e-mail.

## 7. Écarts relevés avec le code

| Sujet | Constat | Conséquence |
|---|---|---|
| Plafond de la remise | Le serveur plafonne au total de toutes les lignes ; le navigateur aussi (`use-wizard-mutations.ts:560-561`, `shipping-fee.ts:31-43`) | Les deux doivent plafonner à `principal`. Égal dans tous les cas tant que la valeur du code ne dépasse pas le prix du kit ; différent au cas P09 |
| `expectedTotalCents` | Hors livraison (`use-wizard-mutations.ts:560`) ; `total_cents` = attendu + livraison (`order-repo.ts:451`) | Le « 158 » du brief est l'attendu, pas `total_cents` |
| Prix unitaire de la ligne principale | `order_items.unit_price_cents` reste 19900 avec GLOW99 ; la remise vit sur la commande | La somme des lignes ne donne pas le total : toujours soustraire `discount_cents` |
| Référentiel `kit_avec_GLOW99_centimes: 9900` | Vrai comme net de commande, faux comme prix de ligne | Les requêtes et l'admin lisent `orders`, pas la ligne |
