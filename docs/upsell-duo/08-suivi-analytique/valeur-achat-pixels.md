# 08 — Valeur d'achat envoyée aux plateformes

Décision D12 : les événements `upsell_*` restent internes. Seul `purchase` porte la valeur augmentée. `num_items` compte les unités.

Les montants ci-dessous sont des **exemples** bâtis sur les prix du référentiel (kit 99 avec GLOW99, 2e kit 59 ; sans code promo : kit 199, 2e kit 99, total 298) et une livraison de 35 MAD prise au hasard.

## 1. D'où vient la valeur (constaté dans le code)

| Maillon | Fichier | Fait |
|---|---|---|
| Émission | `src/lib/checkout/state/use-wizard-mutations.ts:594-614` | `value = res.totalCents / 100` : total **du serveur**, livraison comprise, remise déduite. `items` = lignes du panier du store. |
| Validation | `src/lib/tracking/schemas.ts:52-58` | `purchaseParams` ouvert (`passthrough`) : toute clé passe. |
| Meta, serveur | `src/lib/tracking/providers/meta.ts:48-64` | `custom_data` = **tous** les paramètres de l'événement, plus `order_id`, `contents`, `content_ids`, `content_type`, `num_items = items.length`. |
| Meta, garde | `meta.ts:91-102`, `_enrich-purchase.ts:40-72` | sans valeur valide, relecture de `orders.total_cents` ; sinon l'envoi est sauté. |
| TikTok, serveur | `src/lib/tracking/providers/tiktok.ts:43-55` | `value`, `currency`, `order_id`, `contents` (une entrée par ligne, avec `quantity`). Pas de `num_items`. |
| GA4, serveur | `src/lib/tracking/providers/google.ts:42-45` | rien pour `purchase` : seuls les événements de portée `server` partent ; `purchase` est de portée `both`. |
| Navigateur | `gtm-container-production.json` (export du 03/06/2026) | Meta : `fbq('track','Purchase',{value, currency},{eventID})`, sans contenu. Google Ads : `conversionValue = value`, `orderId = transaction_id`. GA4 : `value`, `currency`, `transaction_id`, sans `items`. TikTok : `ttq.track('Purchase',{event_id})`, **sans valeur**. |

Deux conséquences :

1. La valeur augmentée arrive chez Meta, Google Ads et GA4 **sans rien changer** : elle vient du total du serveur. Le seul travail est de garder `items` cohérent et de corriger `num_items`.
2. Les trois clés `upsell_selected`, `upsell_value`, `upsell_arm` **ne partent pas** dans `custom_data` de Meta (AR20). Aujourd'hui `meta.ts` recopie tous les paramètres : `buildCustomData` passe à une **liste blanche** des clés déjà envoyées, où ces trois clés ne figurent pas. Elles restent dans le `dataLayer` et dans les événements internes.

## 2. Avant et après

| Plateforme | Champ | Aujourd'hui (1 kit) | Après, 2e kit coché | Après, non coché |
|---|---|---|---|---|
| Meta, serveur | `value` | 134 | 193 | 134 |
| | `contents` | 1 entrée, quantité 1 | 1 entrée, quantité 2 | 1 entrée, quantité 1 |
| | `num_items` | 1 (lignes) | 2 (unités) | 1 |
| Meta, navigateur | `value` | 134 | 193 | 134 |
| TikTok, serveur | `value` | 134 | 193 | 134 |
| | `contents` | 1 ligne | 2 lignes, même `content_id` | 1 ligne |
| TikTok, navigateur | `value` | absente | absente | absente |
| Google Ads (GTM) | `conversionValue` | 134 | 193 | 134 |
| GA4 (GTM) | `value` | 134 | 193 | 134 |

Sans correction de `meta.ts`, une commande à 2 kits donnerait `num_items: 2` par hasard (deux lignes), mais avec deux entrées `contents` du même identifiant. D'où la règle du §4.

### Meta, API de conversions — aujourd'hui

```json
{
  "event_name": "Purchase",
  "event_id": "0193a7c2-5b1e-7c44-9d2a-3f6b8e1c0a77",
  "action_source": "website",
  "custom_data": {
    "form_id": "wizard_kit",
    "form_mode": "wizard_embed",
    "step_name": "thank_you",
    "variant_key": "B",
    "schema_version": "v1",
    "transaction_id": "ord_k2m8x4c7v1b9n3q5w0ez",
    "currency": "MAD",
    "value": 134,
    "items": [
      { "item_id": "FEMI-KIT-100", "item_name": "Pack FemiGlow", "price": 99, "quantity": 1, "currency": "MAD" }
    ],
    "payment_type": "cod",
    "step2_variant": "v2",
    "order_id": "ord_k2m8x4c7v1b9n3q5w0ez",
    "contents": [{ "id": "FEMI-KIT-100", "quantity": 1, "item_price": 99 }],
    "content_ids": ["FEMI-KIT-100"],
    "content_type": "product",
    "num_items": 1
  }
}
```

### Meta, API de conversions — après, 2e kit coché

```json
{
  "event_name": "Purchase",
  "event_id": "0193a7c2-5b1e-7c44-9d2a-3f6b8e1c0a77",
  "action_source": "website",
  "custom_data": {
    "form_id": "wizard_kit",
    "form_mode": "wizard_embed",
    "step_name": "thank_you",
    "variant_key": "B",
    "schema_version": "v1",
    "transaction_id": "ord_k2m8x4c7v1b9n3q5w0ez",
    "currency": "MAD",
    "value": 193,
    "items": [
      { "item_id": "FEMI-KIT-100", "item_name": "Pack FemiGlow", "price": 99, "quantity": 1, "currency": "MAD" },
      { "item_id": "FEMI-KIT-100", "item_name": "Kit duo", "item_variant": "upsell", "price": 59, "quantity": 1, "currency": "MAD" }
    ],
    "payment_type": "cod",
    "step2_variant": "v2",
    "order_id": "ord_k2m8x4c7v1b9n3q5w0ez",
    "contents": [{ "id": "FEMI-KIT-100", "quantity": 2, "item_price": 79 }],
    "content_ids": ["FEMI-KIT-100"],
    "content_type": "product",
    "num_items": 2
  }
}
```

### TikTok, API d'événements — après, 2e kit coché (code inchangé)

```json
{
  "event": "Purchase",
  "properties": {
    "contents": [
      { "content_id": "FEMI-KIT-100", "content_name": "Pack FemiGlow", "price": 99, "quantity": 1 },
      { "content_id": "FEMI-KIT-100", "content_name": "Kit duo", "price": 59, "quantity": 1 }
    ],
    "currency": "MAD",
    "value": 193,
    "order_id": "ord_k2m8x4c7v1b9n3q5w0ez"
  }
}
```

### Google Ads et GA4 (GTM) — après, 2e kit coché

```json
{
  "google_ads": { "conversionValue": 193, "currencyCode": "MAD", "orderId": "ord_k2m8x4c7v1b9n3q5w0ez" },
  "ga4": { "event": "purchase", "value": 193, "currency": "MAD", "transaction_id": "ord_k2m8x4c7v1b9n3q5w0ez" }
}
```

## 3. Ce qui change dans le code

| Fichier | Changement |
|---|---|
| `use-wizard-mutations.ts` (émission de `purchase`) | `items` construit depuis le panier composé (`composeCart`), pas depuis le panier du store, qui reste celui du serveur sans 2e kit (D05). Sans cela, `value` dirait 193 et `items` un seul kit. |
| `use-wizard-mutations.ts` (`address_completed`, `add_payment_info`) | `value` = total du panier composé. |
| `checkout-events.ts`, `schemas.ts` | trois clés facultatives, voir [schemas-evenements.md](schemas-evenements.md). |
| `providers/meta.ts` | règle du §4. |
| `providers/tiktok.ts`, `google.ts`, `event-mapping.ts`, GTM | rien. |

## 4. `num_items` et `contents` pour Meta

Dans `buildCustomData` (`meta.ts:48-64`) :

```ts
// Une entrée par produit : deux lignes du même SKU (kit + kit duo) sont réunies.
const byId = new Map<string, { quantity: number; amount: number }>();
for (const item of items) {
  const id = String(item.item_id);
  const quantity = typeof item.quantity === 'number' && item.quantity > 0 ? item.quantity : 1;
  const price = typeof item.price === 'number' ? item.price : 0;
  const acc = byId.get(id) ?? { quantity: 0, amount: 0 };
  acc.quantity += quantity;
  acc.amount += price * quantity;
  byId.set(id, acc);
}
out.contents = [...byId].map(([id, v]) => ({
  id,
  quantity: v.quantity,
  item_price: Math.round((v.amount / v.quantity) * 100) / 100,
}));
out.content_ids = [...byId.keys()];
out.content_type = 'product';
out.num_items = [...byId.values()].reduce((n, v) => n + v.quantity, 0);   // unités (D12)
```

Liste blanche (AR20) : `buildCustomData` ne recopie plus `{ ...params }`. Il recopie les seules clés d'une liste fermée, `META_CUSTOM_DATA_KEYS`, qui contient les clés envoyées aujourd'hui (celles de l'exemple du §3) et pas `upsell_selected`, `upsell_value`, `upsell_arm`. Une clé nouvelle n'atteint donc Meta que si on l'ajoute à la liste.

Tests à ajouter à `meta.test.ts` : `upsell_selected`, `upsell_value`, `upsell_arm` absents de `custom_data` ; une commande sans upsell donne le même `custom_data` qu'aujourd'hui ; une ligne quantité 1 → `num_items` 1 (inchangé) ; deux lignes du même SKU → une entrée, quantité 2, `num_items` 2 ; deux SKU différents (offre `other_product`) → deux entrées ; ligne sans `quantity` → 1.

Le regroupement par identifiant est une décision de ce dossier, au-delà de D12. Raison : la documentation de Meta décrit `contents` comme une liste de produits, pas de lignes ; deux entrées du même identifiant sont un cas non documenté.

Écart déjà présent, non corrigé ici : la somme `item_price × quantity` ne vaut pas `value` (livraison, remise de commande). Meta ne l'exige pas.

## 5. Question Q4 : le lead compté comme achat

### Ce que fait le code, précisément

Trois interrupteurs existent, pas un.

| Interrupteur | Où | Effet quand il est actif |
|---|---|---|
| `META_LEAD_AS_PURCHASE_ENABLED` (serveur, défaut `false`) | `src/lib/env.ts:82`, `src/lib/tracking/server/lead-as-purchase.ts:36-38` | Dans `dispatchToProviders` (`server/dispatcher.ts:83-125`), un `generate_lead` dont `method` vaut `chat` ou `abandoned_cart` part à l'API de conversions de Meta sous le nom `Purchase`, avec la valeur portée par l'événement. Le visiteur est noté dans un registre en mémoire pendant `META_LEAD_PURCHASE_DEDUP_WINDOW_HOURS` (24 h par défaut). Le `purchase` suivant du même visiteur est **sauté** pour Meta : résultat `skipped`, erreur `lead_as_purchase_suppress:lead_already_counted`. |
| `NEXT_PUBLIC_META_LEAD_AS_PURCHASE_ENABLED` (navigateur, figé à la compilation, défaut `false`) | `src/lib/tracking/lead-purchase-cookie.ts:23-25`, `:38-47` | À l'étape 1, création du cookie `fg_meta_lead_purchase` (identifiant de parcours, 24 h). Cet identifiant voyage dans `meta_purchase_eid` sur `lead_capture`, `generate_lead` et `purchase`. |
| Balises GTM | `gtm-container-production.json` (export du 03/06/2026) | « Meta Evt — generate_lead→Purchase » et « Meta Evt — lead_capture→Purchase » envoient un `Purchase` du pixel avec la valeur du lead. « Ads Conv — generate_lead→Achat » et « lead_capture→Achat » envoient une **conversion d'achat Google Ads** avec la même valeur. Le déclencheur « BLK — lead-purchase déjà compté » bloque le `Purchase` Meta **et** la conversion d'achat Google Ads du vrai achat dès que le cookie existe. |

Le formulaire `/kit` est concerné : l'étape 1 émet `generate_lead` avec `method: 'abandoned_cart'` (`use-wizard-mutations.ts:318-330`), source éligible, et `lead_capture` avec `method: 'wizard'`, que les balises GTM filtrent.

Valeur portée par le lead : `cartSnapshot.totalCents / 100` à l'étape 1 (`use-wizard-mutations.ts:279-281`), donc le panier d'un kit, sans livraison, **avant** que l'encadré existe.

### Conséquence si le dispositif est actif

- Meta reçoit un achat par **fiche**, à la valeur d'un kit, au moment de l'étape 1. Le vrai achat ne lui parvient ni par le serveur (sauté) ni par le pixel (bloqué). Meta ne voit donc jamais le 2e kit : ni la valeur, ni `num_items`, ni `upsell_selected`.
- D'après l'export GTM, **Google Ads est dans le même cas** : la conversion d'achat part au lead, et celle du vrai achat est bloquée par le même déclencheur. La question Q4 parle de Meta ; elle vaut aussi pour Google Ads.
- TikTok n'est pas concerné par ce dispositif.
- Si le registre en mémoire est perdu (redémarrage), le vrai achat part quand même au serveur de Meta, mais avec le même identifiant d'événement que le lead (`dispatcher.ts:131-137`) : Meta dédoublonne et garde le premier reçu, celui du lead. Le résultat est le même.

### Point d'attention relevé dans l'export GTM

Les balises « lead→Purchase » se déclenchent sur le seul paramètre `method`, sans lire le drapeau. Si le conteneur en ligne est celui de l'export et que le drapeau du navigateur est à `false`, alors le pixel envoie un achat au lead **sans identifiant d'événement** et le vrai achat n'est pas bloqué (pas de cookie) : deux achats par commande côté pixel. Le conteneur en ligne n'a pas été lu ; ce point est à contrôler en même temps que Q4.

### Ce qu'il faut lire pour répondre à Q4

| N° | À lire | Où |
|---|---|---|
| 1 | `META_LEAD_AS_PURCHASE_ENABLED` | environnement du serveur |
| 2 | `NEXT_PUBLIC_META_LEAD_AS_PURCHASE_ENABLED` | environnement utilisé à la compilation |
| 3 | Balises « lead→Purchase », « lead→Achat » et déclencheur « BLK » : présents et actifs ? | version publiée du conteneur GTM |
| 4 | Dans `tracking_events_log`, sur les `purchase` des 7 derniers jours : part des lignes dont `providers_results->'meta'->>'error'` commence par `lead_as_purchase_suppress` | base, lecture seule |

Requête pour le point 4 :

```sql
SELECT (providers_results -> 'meta' ->> 'status')              AS statut_meta,
       left(providers_results -> 'meta' ->> 'error', 40)       AS erreur,
       count(*)                                                AS achats
FROM tracking_events_log
WHERE event_name = 'purchase'
  AND received_at >= now() - interval '7 days'
GROUP BY 1, 2
ORDER BY 3 DESC;
```

### Solution si le dispositif est actif

Rien n'est activé par ce dossier. Trois voies, chiffrées sur un exemple : 1 000 fiches, 57 % de commandes, 10 % de prise, kit à 99, 2e kit à 59 (toutes les commandes avec GLOW99), hors livraison.

| Voie | Ce que Meta reçoit | Achats comptés | Valeur comptée | Revenu commandé réel |
|---|---|---|---|---|
| 0. Ne rien faire | 1 achat par fiche à 99 | 1 000 | 99 000 | 59 793 (570 × 99 + 57 × 59) |
| A. Événement complémentaire **personnalisé** | idem, plus 57 événements `UpsellAdded` à 59 | 1 000 | 99 000 (+ 3 363 lisibles à part) | 59 793 |
| B. Événement complémentaire **`Purchase`** | idem, plus 57 `Purchase` à 59 | 1 057 (+5,7 %) | 102 363 (+3,4 %) | 59 793 |
| C. Couper le dispositif lead-achat | 570 achats réels, 2e kit compris | 570 | 59 793 + livraison | 59 793 |

Lecture :

- Le dispositif lead-achat gonfle déjà la valeur vue par Meta de 66 % dans cet exemple (99 000 contre 59 793). Le 2e kit pèse 3,4 %. L'apprentissage de Meta ne dépend donc pas de lui : il dépend du choix lead-achat, qui n'est pas l'objet de ce dossier.
- **Voie retenue par défaut si Q4 = oui : A.** Elle ne change ni le nombre d'achats ni le coût par achat lus dans le gestionnaire de publicités, et elle rend le 2e kit visible chez Meta (conversion personnalisée, audience des acheteuses de 2 kits).
- Voie B seulement si une campagne est optimisée à la valeur. Elle fausse le coût par achat de 5,4 % à la baisse (1 000 / 1 057).
- Voie C : décision publicitaire, hors périmètre.

Conception de la voie A (à ne construire que si Q4 = oui) :

| Élément | Choix |
|---|---|
| Événement canonique | `purchase_upsell` — volontairement hors préfixe `upsell_` : il est relayé, les `upsell_*` ne le sont pas (D12) |
| Émission | navigateur, juste après `purchase`, seulement si `isLeadAsPurchaseClientEnabled()` et si `upsell_value > 0` |
| Paramètres | `transaction_id`, `value` (= `upsell_value`), `currency`, `upsell_arm`, `items` (la ligne d'upsell seule) ; schéma strict |
| Correspondance | `event-mapping.ts` : Meta seulement, nom `UpsellAdded`, `isStandard: false` (pour la voie B : `Purchase`) |
| Identifiant d'événement | celui du client (uuid) : il ne doit **pas** être l'identifiant de parcours, sinon Meta le dédoublonne avec le lead |
| GTM | aucune balise : l'envoi passe par le serveur seul |
| Coupe-circuit | l'événement n'existe pas tant que le drapeau lead-achat du navigateur est à `false` |
| Fichiers | `schemas.ts`, `event-mapping.ts`, `use-wizard-mutations.ts` ; aucun dans `server/` |

Pour Google Ads, aucune voie équivalente n'est proposée : une conversion d'achat de plus par commande fausserait les enchères. Si le dispositif est actif côté Google, la valeur du 2e kit reste invisible pour Google Ads ; elle se lit dans `/admin/upsell`.

### Si le dispositif est inactif

Rien à faire : Meta, Google Ads et GA4 reçoivent la valeur augmentée par le chemin normal, décrit au §2.

## 6. Contrôles à faire à la mise en ligne

| Contrôle | Moyen |
|---|---|
| Une commande de test à 2 kits donne `value` = total affiché sur le remerciement | `/admin/tracking/logs`, ligne `purchase` |
| Meta reçoit `num_items: 2` et une seule entrée `contents` | outil de test des événements de Meta, avec le code de test du fournisseur (`testEventCode`) |
| Aucun `upsell_*` dans le `dataLayer` | console du navigateur : `dataLayer.filter(e => String(e.event).startsWith('upsell_'))` vide |
| Aucun `upsell_*` chez les plateformes | `tracking_events_log.providers_dispatched` vide pour ces événements |

## Non vérifié

- Les valeurs de production des trois interrupteurs (fichiers d'environnement interdits, conteneur GTM en ligne non lu). L'export versionné date du 03/06/2026.
- Le prix unitaire porté par `items` quand GLOW99 est appliqué (99 dans le prix de la ligne, ou 199 avec un crédit de commande) : deux mécanismes existent (cartographie §3.3 et §3.5). Les exemples prennent 99.
- Le comportement de Meta face à deux entrées `contents` du même identifiant : non documenté, d'où le regroupement.
- Le nom `UpsellAdded` et l'événement `purchase_upsell` sont des propositions de ce dossier ; ils ne figurent pas au référentiel.
