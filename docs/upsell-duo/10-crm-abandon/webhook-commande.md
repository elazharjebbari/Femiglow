# Webhook de commande (`order.created`)

Décision D13, question Q5. Code lu : `webhooks/outbound/sources/from-order.ts` (en entier), `webhooks/outbound/payload.ts:33-77`, `app/api/checkout/order/route.ts:356-422`, `leads/outbox/handlers/order-webhook.ts`. Exemples complets : [exemples-webhook.json](exemples-webhook.json).

## 1. Principe

**Aucun champ n'est ajouté à la charge utile.** Quatre valeurs changent quand la commande porte un 2e kit ; sans 2e kit, la charge utile est identique à celle d'aujourd'hui, à l'octet près.

| Champ | Aujourd'hui (1 kit, GLOW99) | Avec le 2e kit | D'où vient la valeur |
|---|---|---|---|
| `quantity` | `1` | `2` | Somme des quantités de toutes les lignes (`from-order.ts:145`) — **déjà en place** |
| `product_name` | `"Pack FemiGlow"` | `"Pack FemiGlow + Kit duo"` | Noms des lignes, dédoublonnés, joints par ` + ` (`:142`, `joinUnique`) — **déjà en place**, à condition que la ligne d'upsell s'appelle autrement que le kit |
| `total_price` | `134` | `193` | `orders.total_cents / 100`, livraison comprise, remise déduite (`:146`) — **déjà en place** |
| `note` | `… \| promo:GLOW99 -100 MAD` | `… \| promo:GLOW99 -100 MAD \| upsell:duo-maman +59 MAD` | **À ajouter** : une entrée de plus dans `noteParts` |
| `product_sku` | `"FEMI-KIT-100"` | `"FEMI-KIT-100"` | SKU dédoublonnés (`:143`) : le même SKU n'apparaît qu'une fois — inchangé |
| `product_variant` | `"A"` | `"A"` | Voir §4 : **à corriger**, sinon le champ disparaît avec deux lignes |
| `discount_amount`, `coupon_code` | `100`, `"GLOW99"` | `100`, `"GLOW99"` | Inchangés : la remise ne porte que sur le kit principal |

(35 MAD de livraison dans cet exemple.)

## 2. Avant et après

Avant — 1 kit avec GLOW99 :

```json
{
  "id": "o_exemple0000000000001",
  "full_name": "Fatima",
  "phone": "0612345678",
  "address": "12 rue des Orangers, Maârif",
  "city": "Casablanca",
  "country": "Maroc",
  "total_price": 134,
  "discount_amount": 100,
  "coupon_code": "GLOW99",
  "currency": "MAD",
  "quantity": 1,
  "product_name": "Pack FemiGlow",
  "product_variant": "A",
  "product_sku": "FEMI-KIT-100",
  "note": "Sonnette en panne, appeler | shipping:standard | payment:cod | promo:GLOW99 -100 MAD",
  "source": "Facebook",
  "source_channel": "Facebook · Payant · top-lal",
  "ip": "203.0.113.24"
}
```

Après — même commande avec le 2e kit :

```json
{
  "id": "o_exemple0000000000002",
  "full_name": "Fatima",
  "phone": "0612345678",
  "address": "12 rue des Orangers, Maârif",
  "city": "Casablanca",
  "country": "Maroc",
  "total_price": 193,
  "discount_amount": 100,
  "coupon_code": "GLOW99",
  "currency": "MAD",
  "quantity": 2,
  "product_name": "Pack FemiGlow + Kit duo",
  "product_variant": "A",
  "product_sku": "FEMI-KIT-100",
  "note": "Sonnette en panne, appeler | shipping:standard | payment:cod | promo:GLOW99 -100 MAD | upsell:duo-maman +59 MAD",
  "source": "Facebook",
  "source_channel": "Facebook · Payant · top-lal",
  "ip": "203.0.113.24"
}
```

## 3. Le nom de ligne « Kit duo »

- La ligne d'upsell est écrite en base avec `name = upsell_offer.crm_label` ([regles-de-prix.md](../07-prix-commande/regles-de-prix.md), règle P5). Le webhook lit les lignes **écrites en base**, pas le texte du navigateur (`route.ts:369-374`).
- Le nom doit différer de celui du kit. `joinUnique` dédoublonne : si la ligne d'upsell s'appelait aussi « Pack FemiGlow », la carte dirait « Pack FemiGlow » une seule fois, et seule la quantité trahirait le 2e kit.
- L'éditeur d'offre refuse donc un `crm_label` égal au titre du produit principal. Limite de `product_name` : 300 caractères (`payload.ts:67`) ; `crm_label` est limité à 60.
- Pour une offre d'un autre produit : même mécanique, `product_name: "Pack FemiGlow + <libellé>"`, `product_sku: "FEMI-KIT-100, <autre SKU>"`. Limite de `product_sku` : 100 caractères.

## 4. `product_variant` : une régression à éviter

Constat : `product_variant` n'est envoyé que si la commande a **une seule ligne** (`from-order.ts:144`). Il porte `variantKey` (`A` = défilement, `B` = panneau, `KitCommanderSection.tsx:279`). Avec deux lignes, le champ disparaîtrait de la charge utile.

Correction retenue (AR08) : `product_variant` reste celui de la ligne principale quand les autres lignes sont des lignes d'upsell (`line_kind = 'upsell'`). La route pose de toute façon la même `variantKey` sur chaque ligne (`route.ts:373`). La charge utile d'une commande à deux kits garde ainsi les mêmes champs que celle d'une commande à un kit.

Ce que Baiti fait de ce champ n'est pas connu : à regarder pendant l'essai (§7).

## 5. La note

Format : `upsell:<clé de l'offre> +<montant> <devise>`, ajouté **en dernier**, après `promo:`.

| Élément | Règle |
|---|---|
| `<clé>` | `upsell_offer.key` (`duo-maman`) : stable, lisible, sans espace |
| `<montant>` | `orders.upsell_cents / 100`, sans décimales inutiles (`59`, pas `59.00`) : 59 avec un code promo, 99 sans, comme `promo:` |
| Pas d'upsell | Rien n'est ajouté |
| Limite | `note` : 2000 caractères (`payload.ts:70`) ; la mention en prend moins de 40 |

Pourquoi la note : les intégrations existantes la recopient déjà sur la carte (`from-order.ts:159-160`). C'est le seul canal qui arrive sur Trello sans toucher au schéma ni à Baiti. La mention `promo:` a été ajoutée de la même façon.

## 6. Pourquoi aucun champ n'est ajouté

1. **Le schéma est strict** (`payload.ts:77`, `.strict()`). Un champ non déclaré fait échouer la validation : le webhook part en `skipped` et la commande n'arrive pas dans Trello. Déclarer un champ est possible, mais…
2. **Le récepteur est hors dépôt.** Ce que Baiti fait d'un champ inconnu n'est pas vérifiable ici. Les trois champs utiles (`quantity`, `product_name`, `total_price`) existent déjà et sont déjà lus.
3. **Retour arrière propre.** L'ancien code, sur une commande à deux lignes, produit déjà `quantity: 2`, le bon total et les deux noms : seule la mention `upsell:` manquerait.
4. **Une seule carte.** Pas de second webhook, pas de second événement : `order.created`, clé `order:<id>`, une fois.

## 7. Ce qui change dans le code

| Fichier | Changement |
|---|---|
| `sources/from-order.ts` | `OrderWebhookContext` gagne `upsell?: { offerKey: string; cents: number } \| null` (contexte interne, **pas** la charge utile). Une entrée de plus dans `noteParts`. `product_variant` : règle du §4 |
| `app/api/checkout/order/route.ts` | Passe `upsell` au webhook, d'après les lignes écrites en base (`line_kind = 'upsell'`) et la clé de l'offre |
| `leads/outbox/handlers/order-webhook.ts` | `OrderWebhookEffectPayload` gagne `upsell?` et le transmet. Un message déjà en file sans ce champ reste valide |
| `webhooks/outbound/payload.ts` | **Aucun changement** |
| Tests | `sources/from-order.test.ts` (existant) : deux lignes → `quantity 2`, nom joint, note, `product_variant` gardé ; une ligne → charge utile strictement identique à l'instantané actuel |

La file durable (`lead_event_outbox`) et l'envoi direct passent par la même fonction : les deux chemins sont couverts.

## 8. Essai à faire côté Baiti (question Q5)

À faire **avant** la mise en ligne, sur une commande de test.

| N° | Geste | À constater sur la carte Trello |
|---|---|---|
| 1 | Passer une commande de test à 1 kit (référence) | Carte habituelle |
| 2 | Passer une commande de test avec le 2e kit (interrupteur ouvert le temps de l'essai, de préférence sur l'environnement de test ; la procédure exacte relève du plan de mise en ligne) | La carte est créée (pas de `skipped` dans `/admin/leads/outbox` ni dans le journal des webhooks) |
| 3 | Lire le titre et les champs | La quantité affiche 2 ; le nom du produit affiche « Pack FemiGlow + Kit duo » en entier, non tronqué ; le montant affiche le total (193 dans l'exemple) |
| 4 | Lire la description ou le champ de note | La mention `upsell:duo-maman +59 MAD` est visible |
| 5 | Vérifier les listes à options | Aucun champ Trello à liste fermée ne reçoit « Pack FemiGlow + Kit duo » comme une option inconnue (piège connu des options de liste) |
| 6 | Vérifier le montant | Baiti ne multiplie pas `total_price` par `quantity` : le montant doit rester 193, pas 388 |
| 7 | Passer une commande à 2 kits **sans** code | Même lecture, 333 dans l'exemple (199 + 99 + 35) ; note `upsell:duo-maman +99 MAD` |

Si le point 5 ou le point 6 échoue : ne pas mettre en ligne ; corriger le scénario Baiti (côté Baiti), ou garder `product_name` à « Pack FemiGlow » et ne s'appuyer que sur `quantity` et la note — c'est un réglage d'une ligne dans `from-order.ts`, à décider au vu de l'essai.

## 9. Non vérifié

- Tout ce qui se passe après l'envoi : Baiti, Trello. Rien de ce dépôt ne le décrit.
- Le libellé exact de `source_channel` dépend de la campagne ; ceux des exemples sont fabriqués.
- Que le journal des webhooks sortants de l'admin affiche la note en entier.
