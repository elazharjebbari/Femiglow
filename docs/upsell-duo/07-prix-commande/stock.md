# Stock

Code lu : `repos/stock-repo.ts:180-237`, `repos/order-repo.ts:420-485`, `db/schema.ts:2039-2062`, migration `0088`.

## 1. Ce qui existe

| Fait | Où |
|---|---|
| Un compteur par variante : `available`, `reserved`, `sell_when_out` (vrai par défaut depuis la migration 0088) | `product_stock` |
| Réserver : accepté si `sell_when_out` est vrai, ou si `available − reserved ≥ quantité` | `stock-repo.ts:180-198` |
| Consommer : `available −= quantité`, `reserved −= quantité` ; le compteur peut passer sous zéro | `stock-repo.ts:218-237` |
| La commande réserve **ligne par ligne**, dans l'ordre des lignes, puis consomme ligne par ligne | `order-repo.ts:422-439`, `:483-485` |
| Ventes sur 7 jours : somme de `order_items.quantity` par SKU | `stock-repo.ts:357-373` (d'après la cartographie §2.5) |

## 2. Deux unités du même SKU

Le 2e kit est une seconde ligne du même SKU, donc de la même variante. La mécanique actuelle fait deux réservations d'une unité et deux consommations d'une unité : le compteur baisse de 2. **Aucun changement de calcul.**

| Compteur avant | `sell_when_out` | Commande 1 kit + 2e kit | Compteur après |
|---|---|---|---|
| 500 | vrai | Acceptée | 498 |
| 1 | vrai | Acceptée | −1 |
| 0 | vrai | Acceptée | −2 |
| 2 | faux | Acceptée | 0 |
| 1 | faux | 2e kit refusé, voir §3 | 0 après la relance à 1 kit |
| 0 | faux | Refusée : `stock_insufficient` (rupture du kit lui-même, comportement actuel) | 0 |

Ventes sur 7 jours, fiche du lead (`×quantité`), requête R10 : les deux unités sont comptées sans rien changer.

## 3. Rupture : le 2e kit ne doit pas bloquer le premier

Seul cas délicat : `sell_when_out` faux et une seule unité vendable. Aujourd'hui la seconde réservation échouerait, tout serait libéré, et la cliente recevrait `stock_insufficient` pour une commande dont le premier kit était disponible.

Règle retenue :

1. **Ordre de réservation** : toutes les lignes principales, puis les lignes d'upsell.
2. Une réservation **principale** qui échoue : `StockInsufficientError` → 409 `stock_insufficient` (inchangé).
3. Une réservation **d'upsell** qui échoue : tout ce qui a été réservé est libéré, puis 409 `upsell_unavailable` avec `reason: 'stock'`. Le navigateur retire le 2e kit et renvoie : commande d'un kit ([regles-de-prix.md](regles-de-prix.md) §5).
4. La libération en cas d'échec parcourt les réservations réussies, comme aujourd'hui (`order-repo.ts:431-438`) : deux lignes de la même variante libèrent bien deux fois une unité.

## 4. Ne pas proposer ce qu'on ne peut pas vendre

En amont, pour éviter le refus : l'offre n'est pas servie (aucun bras tiré, formulaire identique à aujourd'hui) quand la variante de l'offre a `sell_when_out` faux **et** `available − reserved` inférieur à la quantité principale plus la quantité de l'offre. Contrôle fait au rendu de la page dans `src/lib/upsell/eligibility.ts`, avec la même lecture que l'indicateur de stock.

Tant que `sell_when_out` est vrai — réglage en service depuis le 06/11 d'après la migration 0088 et sa note ; valeur de production non relue — ce contrôle ne masque jamais l'offre.

## 5. Offre d'un autre produit

Même règle, sur la variante de l'offre : sa propre ligne de `product_stock`, sa propre réservation. Une variante sans ligne de stock : la réservation ne trouve rien et échoue (`reserve` renvoie `null`) → `upsell_unavailable`, `stock`. La règle `SKU-EXISTE` de l'éditeur d'offre vérifie donc aussi que le compteur existe.

## 6. Indicateur de stock à l'étape 2

`StockIndicator` lit la première ligne du panier (`AddressStepV2.tsx:281`, `:321`). Avec `composeCart`, la première ligne reste la ligne principale (les lignes d'upsell viennent après) : rien ne change.

## 7. À surveiller

- Le compteur baisse plus vite. À 10 % de prise, 110 unités sortent pour 100 commandes : le seuil d'alerte de stock bas arrive plus tôt.
- Le compteur ne connaît pas le retrait d'un 2e kit à l'appel de confirmation : comme pour une commande annulée aujourd'hui, la correction se fait par un comptage dans l'écran de stock.

## 8. Tests

Dans `repos/stock-repo.pglite.integration.test.ts` et les tests de `order-repo` : les six lignes du tableau du §2 ; libération complète après un échec d'upsell (`reserved` revient à sa valeur de départ).
