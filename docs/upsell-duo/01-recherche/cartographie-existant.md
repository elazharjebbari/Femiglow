# Cartographie de l'existant — upsell « 2e kit » à l'étape 2 de /kit

Date : 10/12/2026. Lecture seule. Référence : commit de production `b51660cb` (branche `feat/kit-etape2-accuse`).
Tous les numéros de ligne sont ceux de `b51660cb` (fichiers lus par `git archive`/`git show`), pas ceux de la branche courante `feat/assistant-vocal`. Chemins relatifs à `apps/web/` sauf mention contraire.

Fichiers qui diffèrent entre la production et la branche courante, hors code vocal (à relire à `b51660cb` avant toute modification) : `src/components/sections/KitCommanderSection.tsx`, `src/components/ui/BottomSheet.tsx`, `src/components/admin/AdminShell.tsx`, `src/components/admin/settings/RbacEditor.tsx`, `src/lib/admin-config/{defaults,schemas,types}.ts`, `src/lib/tracking/{event-catalog,first-party-events,schemas}.ts`, `src/lib/tracking/providers/event-mapping.ts`, `messages/{fr,ar,en}.json`, `src/app/api/cron/tick/route.ts`, `src/lib/env.ts`, `drizzle/migrations/meta/_journal.json`.

Légende : **[lu]** = constaté dans le code ; **[supposé]** = déduction non vérifiée.

---

## 0. Les dix faits qui comptent le plus

1. **[lu]** Rien qui ressemble à un upsell, un lot, un « duo » ou une offre multi-kits n'existe dans le code de production (§10).
2. **[lu]** La quantité existe déjà de bout en bout (schéma Zod, `order_items.quantity`, stock, webhook CRM, récapitulatif), mais le formulaire /kit construit toujours un panier d'une ligne en quantité 1.
3. **[lu]** Une ligne de commande = `quantity × unit_price_cents`, un seul prix par SKU, recalculé par le serveur. Il n'existe aucun moyen de facturer le 2e exemplaire du même SKU à un autre prix, sauf par une remise au niveau de la commande (`orders.discount_cents`, aujourd'hui réservée aux codes).
4. **[lu]** `WizardShell` réécrit le panier du store avec le panier du serveur dès qu'ils diffèrent (total, nombre de lignes, prix, devis). Un 2e kit ajouté dans le store côté navigateur serait effacé au rendu suivant.
5. **[lu]** Le récapitulatif affiche `initialCart` (serveur) avant le panier du store : il ne montrerait pas le 2e kit.
6. **[lu]** Le panier enregistré sur la fiche (`chat_lead.cart_snapshot`) est écrit à l'étape 1 et jamais mis à jour à l'étape 2. Le webhook d'abandon lit ce panier.
7. **[lu]** La charge utile CRM est un objet plat validé en mode strict : tout champ nouveau non déclaré fait partir le webhook en `skipped`. Elle porte une `quantity` totale et un `total_price`, pas de lignes.
8. **[lu]** Aucune table d'expériences n'est utilisée. Les tests A/B actuels sont un pourcentage dans un champ du composant CMS `kit-checkout`, un tirage par hachage de `fg_aid`, deux bras seulement. Les tables `experiments*` existent mais sont vides et sans code.
9. **[lu]** La variante de l'étape 2 n'est enregistrée ni sur la commande ni sur la fiche : elle ne vit que dans les événements, qui sont rejetés sans consentement aux cookies.
10. **[lu]** Il n'y a pas d'écran admin « Commandes ». La commande se voit dans la fiche du lead. La dernière migration en production est `0088` ; la branche courante porte déjà une `0089_voice_init` non déployée.

---

## 1. Formulaire de commande /kit

### 1.1 Chaîne de composants

| Rôle | Fichier:lignes |
|---|---|
| Composant serveur : construit le panier, lit le réglage CMS | `src/components/sections/KitCommanderSectionBound.tsx:74-127` (panier), `:82-88` (réglage `kit-checkout`) |
| Section cliente : mode défilement / panneau, variantes, `formContext` | `src/components/sections/KitCommanderSection.tsx:227-485` |
| Étapes du parcours | `KitCommanderSection.tsx:153` → `['lead', 'address', 'thank_you']` |
| Coquille du formulaire | `src/components/checkout/wizard/WizardShell.tsx` (417 l.) ; routage des étapes `:279-300` |
| Étape 1 | `src/components/checkout/wizard/steps/LeadCaptureStep.tsx` (467 l.) |
| Étape 2, version en production (V2 à 100 %) | `src/components/checkout/wizard/steps/AddressStepV2.tsx` (503 l.) |
| Étape 2, ancienne version (bras `control`) | `src/components/checkout/wizard/steps/AddressStep.tsx` (420 l.) ; formulaire `:258-417`, bouton `:405` |
| Logique commune aux deux étapes 2 | `src/components/checkout/wizard/steps/use-address-form.ts` (299 l.) |
| Remerciement | `src/components/checkout/wizard/steps/ThankYouStep.tsx` (257 l.) |

Choix de la version de l'étape 2 : `WizardShell.tsx:276` (`formContext.step2Variant === 'v2'`) puis `:286`.
`/commander` (mode B, `wizard_commander`) utilise la même coquille mais ne reçoit ni `step2Variant` ni `step2Ack` **[lu dans docs/kit-etape2-accuse/04-developpement.md §5]**.

### 1.2 État du formulaire

- Store Zustand persistant : `src/lib/checkout/state/wizard-store.ts` (677 l.). Clé `femiglow.wizard.v1`, version de schéma `3` (`:438-452`). Toute nouvelle donnée persistée impose une version 4 et un cas dans `migrateWizardState` (`:454-510`).
- Champs persistés (`partialize`, `:521-536`) : `cartSnapshot`, `couponCode`, `creditCents`, `couponKind`, brouillons, `leadId`, etc.
- `WizardFormContext` (`:47-66`) : `formId`, `formMode`, `variantKey`, `source`, `language`, `step2Variant`, `step2Ack`.
- Synchronisation du contexte : `src/lib/checkout/state/form-context-sync.ts:15-28`. La comparaison énumère les champs un par un : un nouveau champ (variante d'upsell) doit y être ajouté, sinon une valeur persistée d'une visite précédente masque la nouvelle.
- **Écrasement du panier** : `WizardShell.tsx:215-230`. Signature comparée : `totalCents`, nombre de lignes, puis par ligne `sku~unitPriceCents~priceQuote`. La quantité n'entre pas dans la signature, mais le total oui.
- Formulaire de l'étape 2 : `react-hook-form` + Zod, champs `city`, `addressLine1`, `notes` (`use-address-form.ts:80-88`). Aucun champ quantité.

### 1.3 Récapitulatif et total affichés

| Élément | Fichier:lignes | Source du montant |
|---|---|---|
| Récapitulatif en tête (épinglé dans le panneau) | `WizardCartRecap.tsx` (271 l.) ; calcul `:100-117` | `cart.totalCents − crédit + frais` |
| Panier passé au récapitulatif | `WizardShell.tsx:340` | `initialCart ?? storedCart` |
| Libellé « N × Pack FemiGlow » | `WizardCartRecap.tsx:36`, `:86`, `:102` | somme des quantités : déjà prévu pour N > 1 |
| Récapitulatif masqué en mobile à l'étape 2 V2 | `WizardShell.tsx:277`, `:361` (`max-sm:hidden`) | — |
| Total de la barre d'action | `ActionBarTotal.tsx:23-63` | `totalCents`, `referenceCents` (prix barré), `promoLine` |
| Calcul du total à l'étape 2 | `AddressStepV2.tsx:236-255` | `checkoutTotalCents` / `checkoutReferenceCents` |
| Règles de calcul partagées | `src/lib/checkout/shipping-fee.ts:31-67` | panier − crédit plafonné + frais |
| Bouton dans le formulaire (mobile) avec montant | `InlineConfirmButton.tsx` ; libellé `AddressStepV2.tsx:421` | `inlineCtaSub(total)` |
| Annonce pour lecteur d'écran | `AddressStepV2.tsx:412-416` | idem |
| Prix rouge si remise ≥ 30 % | `ActionBarTotal.tsx:7`, `:28-29` | — |

Le total apparaît donc à quatre endroits au moins : récapitulatif, barre d'action, bouton en ligne, annonce `aria-live`. Tous lisent `cart.totalCents` du store (étape 2) ou `initialCart` (récapitulatif).

### 1.4 Où insérer l'encadré

Structure de `AddressStepV2.tsx` :

- `:323` ouverture du `<form>`
- `:324-364` champ ville
- `:366-381` ligne livraison (délai + frais), `role="status"`
- `:384-408` champ adresse (révélé progressivement, toujours monté)
- **point d'insertion naturel : entre `:408` et `:410`** (après l'adresse, avant le bouton en ligne)
- `:412-427` bouton de confirmation dans le formulaire, mobile seulement (`lg:hidden`), affiché si l'adresse est valide (`:272-273`)
- `:429-454` note de livraison + saisie d'un code (`AddressCouponDisclosure`, masquée si un code de campagne est appliqué, `:452`)
- `:456-464` bandeau d'erreur réseau
- `:467-500` `StepActionBar` : total + bouton + réassurance

Contraintes à connaître **[lu]** :
- Le bouton en ligne n'apparaît que lorsque l'adresse est valide ; avant, seul le bouton de la barre fixe existe. Un encadré placé à `:408` est donc au-dessus du bouton en ligne, mais la barre fixe reste visible tant que ce bouton n'est pas à l'écran (`:469`, `StepActionBar.tsx:56-58`).
- L'adresse est facultative (`addressOptional: true`, `:169`) : la cliente peut confirmer avec la ville seule, sans jamais faire apparaître le bloc adresse. Un encadré conditionné à `revealed` ne serait pas vu par ces clientes.
- L'écran est conçu pour tenir sans défilement (`PROGRESS_BY_PHASE`, en-tête réduit, `useKeyboardFieldSpace` `:184`). Tout ajout de hauteur touche ce réglage.
- Les erreurs passent en bleu, le grenat est réservé au bouton (`:77-78`).
- L'ancienne étape 2 (`AddressStep.tsx`) a une structure différente : si le bras `control` reste possible (`step2V2SharePct < 100` ou `?step2=control`), il faut décider si l'upsell y existe.

### 1.5 Mobile et bureau

- Deux modes d'ouverture : défilement dans la page ou panneau (`BottomSheet`). Réglage `ctaMode` du composant CMS `kit-checkout` (`scroll` | `sheet` | `ab`), `KitCommanderSection.tsx:293-297`, `:464-482`.
- `BottomSheet` : `src/components/ui/BottomSheet.tsx` (Radix Dialog). Panneau bas en mobile, fenêtre centrée à partir de `md` (`:292`). `dir` transmis (`KitCommanderSection.tsx:472`).
- Une seule instance du formulaire est montée à la fois (`KitCommanderSection.tsx:299-307`).
- `StepActionBar.tsx:89-91` : dans le panneau, `sticky bottom-0` ; dans la page, `fixed` en bas en mobile et `lg:static` sur bureau. Le bouton en ligne est `lg:hidden`.
- Détection « dans le panneau » : `useIsWizardInPanel` (`wizard-scroll-container.tsx`).

### 1.6 Langues

Deux systèmes de textes distincts **[lu]** :

| Système | Fichiers | Usage |
|---|---|---|
| Dictionnaire du formulaire (TypeScript, fonctions) | `src/lib/checkout/i18n/dictionary.ts` (type, `addressV2` `:93-133`, `cartRecap` `:214-262`), `locales/fr.ts` (`addressV2` `:66`), `locales/ar.ts` (`:68`), `locales/en.ts` (`:65`) | Tous les libellés des étapes ; `useWizardTranslation()` |
| `messages/{fr,ar,en}.json` (next-intl) | `marketing.kit.commander` : `fr.json:435-446` | Titre de la section, textes du panneau |

- Les textes d'un encadré dans l'étape 2 vont dans le dictionnaire TypeScript, pas dans `messages/*.json`.
- Langue persistée : `fr|ar` seulement (`schemas/common.ts:56`) ; `en` est une langue d'affichage ramenée à `fr` à l'envoi (`use-wizard-mutations.ts:552-554`).
- RTL : `dir` posé sur la coquille (`WizardShell.tsx:351`) ; montants en `dir="ltr"` (`ActionBarTotal.tsx:41`, `AddressStepV2.tsx:377`) ; devise localisée `t.cartRecap.currency` ; chiffres latins.
- En FR seulement, `KitCommanderSection.tsx:365-376` surcharge quatre libellés (`title`, `ctaLead`, `ctaAddress`, `thankYouTitle`).
- Test existant sur les langues : `steps/AddressStep.i18n.test.tsx`, `src/lib/checkout/i18n/dictionary.test.ts`.

---

## 2. Modèle de commande

### 2.1 Tables (Drizzle)

Schéma principal : `src/lib/db/schema.ts`. Fiche du formulaire : `src/lib/chat/db/schema.ts`.

**`orders`** — `schema.ts:78-115`

| Colonne | Ligne | Remarque |
|---|---|---|
| `id`, `lead_id` (FK `leads`), `chat_lead_id` | 81-87 | |
| `total_cents` | 88 | net produit + frais de livraison |
| `currency` | 89 | |
| `coupon_code`, `discount_cents` | 95-96 | code appliqué et remise ; 0 sans code |
| `shipping_cents` | 99 | déjà inclus dans `total_cents` |
| `shipping_mode`, `payment_method` | 100-101 | |
| `form_id`, `form_mode`, `variant_key` | 103-107 | `variant_key` ∈ `A`,`B`,`control` = défilement / panneau, **pas** la variante de l'étape 2 |

**`order_items`** — `schema.ts:117-132` : `id`, `order_id`, `sku`, `name`, `quantity`, `unit_price_cents`. Aucune contrainte d'unicité sur (`order_id`, `sku`) : deux lignes du même SKU sont possibles en base. Aucune colonne remise, prix d'origine ou marqueur « upsell ».

**`chat_lead`** (fiche de l'étape 1) — `src/lib/chat/db/schema.ts:494-661`
- Adresse : `:570-575`. Contexte : `source`, `form_id`, `form_mode`, `variant_key` `:584-593`.
- `cart_snapshot` (jsonb) `:601-614` : `items[{sku,name,quantity,unitPriceCents}]`, `totalCents`, `discountCents?`, `couponCode?`, `currency`. Plus `cart_total_cents`, `cart_currency` `:615-616`.
- Étapes : `last_touched_step`, `lead_captured_at`, `address_completed_at`, `payment_selected_at`, `purchased_at` `:619-625`.
- Webhooks : `abandon_webhook_at`, `step2_webhook_at`, `step1_abandon_webhook_at` `:630-636`.
- Il n'existe pas de table `checkout_lead`.

**`leads`** (ancienne table) — `schema.ts:58-76` : une ligne synthétique par commande, e-mail fictif `<téléphone>@phone.femiglow.local` sans e-mail (`order-repo.ts:135-172`).

**Autres** : `products` `:1532`, `product_variants` `:1560-1589` (`price_cents`, `promo_price_cents`, unicité `product_id+sku`), `product_stock` `:2039-2062`, `product_stock_movements` `:2065-2083`, `checkout_idempotency` `:2104-2135`, `form_variant_assignment` `:2085-2102`, `coupons` `:2561`, `coupon_events` `:2605`, `coupon_grants` `:2659`, `lead_event_outbox` (`src/lib/leads/db/schema-lead-outbox.ts:38`).

### 2.2 Migrations

- Dossier : `drizzle/migrations/`. Dernière en production : **`0088_stock_negatif_historique`** (journal `idx 88`). Précédentes : `0085_promo_order_discount`, `0086_order_shipping_cents`, `0087_component_media_sets`.
- La branche courante ajoute `0089_voice_init.sql` et modifie `meta/_journal.json`, non déployés. Une migration d'upsell créée depuis `b51660cb` prendrait aussi le numéro 0089.
- Scripts : `db:generate`, `db:migrate-safe`, `db:validate` (`package.json:21-26`).
- Les trois derniers déploiements du tunnel étaient sans migration ; seul `bin/deployer-stock.sh` en gère une (sauvegarde, migration, puis installation).

### 2.3 Quantité aujourd'hui

- Schéma d'une ligne de panier : `src/lib/checkout/schemas/common.ts:110-138` → `quantity` entier, 1 à 99 ; `unitPriceCents` ; `variantId?` ; `priceQuote?` (devis signé).
- Schéma du panier : `:140-162` → 1 à 20 lignes, `totalCents`, `compareAtTotalCents?`, `discountCents?`, `couponCode?`, `currency`.
- Construction du panier /kit : `src/lib/checkout/helpers/cart-snapshot-builder.ts:57-84`. Accepte `quantity` en option (défaut 1) ; `KitCommanderSectionBound.tsx:107-116` ne la passe pas.
- Aucun sélecteur de quantité dans le formulaire /kit. `src/lib/stores/cart-store.ts` (`updateQuantity` `:69`) sert l'ancien panier de `/commander`, pas /kit.
- Serveur : `order-repo.ts:365-376` multiplie par la quantité ; `:462-470` écrit `quantity` sur la ligne.

### 2.4 Produits et variantes

- `scripts/seed-products.ts:90-104` : un produit `le-kit` (« Pack FemiGlow »), une variante `FEMI-KIT-100`, `priceCents 28900`, `promoPriceCents 19900`, devise MAD. Valeurs du script, pas forcément celles de la base de production **[supposé pour la prod]**.
- Repli si la base est vide : SKU `FEMI-KIT-100`, variante `pvar_0c01jxc1yn4kjp3b` (`KitCommanderSectionBound.tsx:33-34`).
- Résolution d'un SKU inconnu par slug produit : `order-repo.ts:175-215`.

### 2.5 Stock

- `src/lib/checkout/repos/stock-repo.ts` : `reserve` `:180-198` (accepte si `sell_when_out` ou `available − reserved ≥ quantité`), `release` `:200`, `commit` `:218-237` (`available −= quantité`, `reserved −= quantité`).
- Enchaînement à la commande : `order-repo.ts:420-439` (réserve, annulation partielle), `:471-476` (libère si l'écriture échoue), `:483-485` (consomme).
- Le stock peut devenir négatif (`sell_when_out` vrai par défaut, migration 0088).
- Ventes sur 7 jours de l'écran de stock : `stock-repo.ts:357-373`, somme de `order_items.quantity` par SKU. Une 2e unité sur la même ligne ou sur une 2e ligne du même SKU y est comptée.
- Affichage du stock à l'étape 2 : `StockIndicator` sur la première ligne du panier (`AddressStepV2.tsx:281`, `:321`).

---

## 3. Calcul du prix côté serveur

### 3.1 Routes

| Étape | Route | Fichier | Idempotence (portée) |
|---|---|---|---|
| 1 — fiche | `POST /api/checkout/lead` | `src/app/api/checkout/lead/route.ts:27-78` | `lead_create` |
| 1 — file de fond | `POST /api/checkout/lead/sync` | `src/app/api/checkout/lead/sync/route.ts` | par enveloppe |
| 2 — brouillon d'adresse | `PATCH /api/checkout/lead/[leadId]/address/draft` | `…/address/draft/route.ts` | aucune (champ par champ) |
| 2 — adresse | `PATCH /api/checkout/lead/[leadId]/address` | `…/address/route.ts:19-100` | `address_update` |
| 2 — paiement (COD automatique) | `PATCH /api/checkout/lead/[leadId]/payment` | `…/payment/route.ts` | `payment_select` |
| 2 — commande | `POST /api/checkout/order` | `src/app/api/checkout/order/route.ts:50-476` | `order_create` |
| Frais (lecture) | `GET /api/checkout/shipping-config` | `…/shipping-config/route.ts` | — |
| Stock (lecture) | `GET /api/checkout/stock/[variantId]` | | — |

Un clic sur « Confirmer » enchaîne trois appels depuis le navigateur : adresse, paiement, commande (`src/lib/checkout/state/use-wizard-mutations.ts:441-457`, `:502-506`, `:543-572`).

### 3.2 Corps de la commande

`src/lib/checkout/schemas/order.ts:22-33` : `leadId`, `formContext`, `items[]` (1 à 20), `expectedTotalCents`, `currency`, `paymentMethod`, `shippingMode`, `couponCode?`.
`formContext` (`schemas/common.ts:177-187`) : `formId`, `formMode`, `variantKey`, `source`, `language`. Objet Zod non strict : les clés inconnues sont retirées en silence, donc `step2Variant` n'arrive jamais au serveur.

Envoi côté navigateur : `use-wizard-mutations.ts:545-572`. `items: cartSnapshot.items` ; `expectedTotalCents = cartSnapshot.totalCents − min(creditCents, totalCents)` (`:560-561`), **hors frais de livraison** ; `couponCode` envoyé seulement si `creditCents > 0` (`:571`).

### 3.3 Recalcul serveur — `orderRepo.createOrder`, `src/lib/checkout/repos/order-repo.ts:303-560`

1. Variante par SKU (`:310`).
2. Par ligne (`:335-377`) : devis signé s'il est valide (`:341-344`), sinon moteur de coupons `resolveProductPricing` (`:351-359`). `computedTotal += prix × quantité` (`:369`). Le nom de la ligne vient de la base, pas du navigateur (`:375`).
3. Code saisi (`:394-408`) : crédit de fidélité ou code promo ; montant **fixe** plafonné au total (`Math.min(check.valueCents, computedTotal)`), une seule fois par commande, quelle que soit la quantité.
4. Contrôle : `computedTotal !== expectedTotalCents` → `PriceMismatchError` (`:411-413`) → HTTP 422 `price_mismatch` (`order/route.ts:223-235`).
5. Frais : `resolveShippingCents(shippingCity)` (`:417-418`), ajoutés après le contrôle. Fonction : `src/lib/checkout/shipping-fee-server.ts:10-18` (livraison offerte → 0 ; ville reconnue → tarif de `delivery_cities` ; sinon 45 MAD, `shipping-fee.ts:16`). **Les frais ne dépendent ni de la quantité ni du montant.**
6. Écriture (`:446-470`) : `total_cents = expectedTotalCents + shippingCents`, `coupon_code`, `discount_cents`, `shipping_cents`, lignes.
7. Stock consommé (`:483-485`), puis journalisation des coupons (`:492-547`).

### 3.4 Devis signé

- `src/lib/checkout/price-quote.ts` : jeton HMAC, validité 6 h (`:32`), champs `sku`, `unit`, `cur`, `save`, `cpn`, `base`, `promo`, `exp` (`:34-50`). Secret `PRICE_QUOTE_SECRET` ; sans secret, pas de devis (`:56-60`).
- Le devis porte un **prix unitaire** pour un SKU, sans quantité. Il s'applique tel quel à toutes les unités de la ligne.
- Invalidé si le prix ou la promo de la variante a changé, ou si le coupon signé n'est plus actif (`order-repo.ts:222-238`).
- Signé au rendu de /kit : `src/lib/products/kit-display-pricing.server.ts:65`, attaché à la ligne dans `KitCommanderSectionBound.tsx:117-125`.

### 3.5 Code GLOW99

- Coupon en mode `code`, montant fixe : créé par `scripts/upsert-promo-coupon.ts` (`--code GLOW99 --amount 10000`, 199 → 99). Sa présence et sa valeur en base de production n'ont pas été vérifiées **[supposé]**.
- Validation : `src/lib/coupons/promo-code.ts:39-72` (`validatePromoCode`, `checkPromoCoupon`), `resolveRedeemableCode` `:101-127`.
- Côté navigateur : `couponCode`, `creditCents`, `couponKind` dans le store ; lecture par `useAppliedCoupon` (`src/lib/checkout/state/use-applied-coupon.ts`). Code de campagne par URL : `src/app/(marketing)/kit/layout.tsx:45`.
- Avec deux kits, GLOW99 retire toujours 100 MAD au total, pas 100 MAD par kit.

### 3.6 Idempotence et doublons

- Clé par portée et par ressource en `sessionStorage` : `src/lib/checkout/client/idempotency-key.ts:34-69`.
- Serveur : `src/lib/checkout/api/idempotency-middleware.ts:95-130`. Même clé et même corps → réponse rejouée ; même clé et corps différent → 409 `idempotency_conflict` ; les erreurs 409 stock et 422 prix ne sont pas mémorisées (`:25`).
- Sur conflit, le navigateur jette la clé et réessaie une fois (`client/wizard-client.ts:112-130`). Cocher ou décocher l'upsell entre deux essais change le corps : ce chemin sera emprunté.
- Doublon métier : même téléphone, mêmes SKU **et mêmes quantités**, moins de 30 minutes → la première commande est renvoyée (`order/route.ts:48`, `:92-119` ; empreinte `order-repo.ts:254-259`, recherche `:267-301`). Une commande à 2 kits passée après une commande à 1 kit n'est pas un doublon : elle est créée.
- Fiche déjà convertie → 409 `lead_already_purchased` (`order/route.ts:163-175`).
- Limiteur de débit : `checkoutRateLimit` (`src/lib/checkout/api/rate-limit-guard.ts`).

---

## 4. Abandon

### 4.1 Ce qui est enregistré

- Étape 1 : la fiche `chat_lead` est créée avec le panier (`src/lib/checkout/repos/lead-repo.ts:71-101` création, `:150-224` création ou mise à jour par identifiant). Le panier envoyé porte la remise si un code est appliqué (`use-wizard-mutations.ts:232-240`).
- Étape 2, pendant la saisie : ville, adresse, note enregistrées champ par champ (`use-address-form.ts:112-144` → `enqueueAddressDraft` → route `address/draft` → `lead-repo.ts:294-313`). **Le panier n'est pas touché.**
- Service : `src/lib/checkout/services/lead-service.ts:106` (`applyLeadCreate`), `:143` (`applyBatch`).
- Mode « optimiste » (fiche envoyée en tâche de fond) : drapeaux `CHECKOUT_OPTIMISTIC_WIZARD_ENABLED` et `NEXT_PUBLIC_…` (`src/lib/env.ts:89-90`), file `src/lib/checkout/state/lead-sync-queue.ts`. Valeur en production non vérifiée **[supposé : non lu, fichiers `.env` interdits]**.

### 4.2 Envoi

Déclencheur : `src/app/api/cron/tick/route.ts:33-34`.

| Webhook | Balayage | Conditions | Charge utile |
|---|---|---|---|
| `lead.step1_abandoned` | `src/lib/webhooks/outbound/lead-step1-abandon-scanner.ts:38-91` | activé dans les réglages ; délai réglable 1 à 60 min, défaut 5 (`settings.ts:44`) ; pas d'adresse validée, pas d'achat, pas déjà envoyé ; moins de 7 jours | `sources/from-wizard-step1-abandon.ts:24-45` : nom, téléphone, e-mail, adresse et ville saisies, devise, **`quantity: 1` en dur (`:40`)**, note ; **aucun montant, aucun produit** |
| `cart.abandoned` | `src/lib/webhooks/outbound/cart-abandon-scanner.ts:95-170` | panier présent, téléphone, pas d'achat, pas déjà envoyé, pas d'achat récent du même numéro, créé depuis plus de 15 min (`:48`) et moins de 7 jours | `sources/from-cart-abandon.ts:55-123` : lit `lead.cartSnapshot` ; `total_price = totalCents − discountCents` ; `quantity` = somme des lignes ; `product_name`, `product_sku` ; note `cart-abandoned | step:… | promo:…` ; `lead_status: 'abandoned'` |

- Marqueurs anti-doublon : `abandon_webhook_at`, `step1_abandon_webhook_at`.
- File durable : `lead_event_outbox` (`src/lib/leads/outbox/lead-outbox-repo.ts`), aujourd'hui pour `order_webhook` seulement **[lu : seul gestionnaire dans `outbox/handlers/`]**. Écran : `/admin/leads/outbox`.
- Conséquence pour l'upsell : un 2e kit coché à l'étape 2 puis abandonné n'apparaît dans aucun des deux webhooks, sauf à réécrire `cart_snapshot` à ce moment.

---

## 5. Webhook CRM (Baiti → Trello)

- Constructeur : `src/lib/webhooks/outbound/sources/from-order.ts:129-219`. Événement `order.created`, clé d'idempotence `order:<id>`.
- Appelé depuis `order/route.ts:356-422` : par la file durable si le mode optimiste est actif (`:375-396`), sinon directement sans attendre (`:409-421`). Gestionnaire de file : `src/lib/leads/outbox/handlers/order-webhook.ts:17-50`.
- Lignes transmises au constructeur : `order/route.ts:369-374` → `{sku, name, quantity, variantKey}` à partir des lignes écrites en base.

Charge utile exacte (`from-order.ts:179-198`), objet plat :

| Champ | Valeur |
|---|---|
| `id` | identifiant de commande |
| `full_name`, `phone`, `email` | fiche |
| `address`, `city`, `country` | fiche (`country` en toutes lettres) |
| `total_price` | `total_cents / 100`, **frais de livraison inclus**, net de remise |
| `discount_amount`, `coupon_code` | si remise |
| `currency` | MAD |
| `quantity` | **somme des quantités de toutes les lignes** (`:145`, `:191`) |
| `product_name` | noms **dédoublonnés** joints par ` + ` (`:142`, `joinUnique` `:67-77`) |
| `product_variant` | `variantKey` si une seule ligne (`:144`) |
| `product_sku` | SKU dédoublonnés joints par `, ` |
| `note` | `Google Ads… | note de livraison | shipping:standard | payment:cod | promo:CODE -100 MAD` |
| champs de provenance | `trafficWebhookFields(lead)` (`sources/traffic-fields.ts`) |
| `ip` | |

- Schéma : `src/lib/webhooks/outbound/payload.ts:33-77`, `.strict()`. Un champ non déclaré fait échouer la validation et le webhook part en `skipped` (`:55-56`, `:119-135`).
- Pas de prix unitaire, pas de détail par ligne, pas de frais de livraison séparés. Deux kits du même SKU donnent `quantity: 2`, `product_name: "Pack FemiGlow"` une seule fois.
- La note est recopiée telle quelle sur la carte par les intégrations existantes (`from-order.ts:159-160`) : c'est le seul canal qui passe sans toucher au schéma ni au côté Baiti.
- Ce que Baiti fait de `quantity` pour créer la carte Trello n'est pas dans ce dépôt **[non vérifié]**.
- Après envoi, le statut du webhook est reporté sur la fiche (`from-order.ts:103-122`).

---

## 6. Pixels et suivi

### 6.1 Valeur d'achat

- Émise par le navigateur après la réponse de la commande : `use-wizard-mutations.ts:594-614`. `value = res.totalCents / 100` (**total serveur, livraison incluse**), `transaction_id = orderId`, `items[]` = lignes du panier du store (`item_id` = SKU, `price` unitaire, `quantity`), `step2_variant`.
- Constructeur : `src/lib/tracking/checkout-events.ts:472` (`buildPurchaseEvent`), noms `:491-500`.
- Les autres événements du tunnel portent `value = cartSnapshot.totalCents / 100`, sans livraison ni remise : `address_completed` `:476-477`, `add_payment_info` `:522-523`, `generate_lead` à l'étape 1 `:279-306`.
- Navigateur → `dataLayer` : `src/lib/tracking/client.ts:203` ; `src/lib/tracking/datalayer.ts`. Conteneur GTM versionné à la racine du dépôt : `gtm-container-production.json`.
- Navigateur → serveur : `POST /api/track` (`src/app/api/track/route.ts`), puis `dispatchToProviders` (`src/lib/tracking/server/dispatcher.ts`).
- Correspondance des noms par plateforme : `src/lib/tracking/providers/event-mapping.ts` (`purchase` `:184-200`, `checkout_intent` `:137-150`, `generate_lead` `:219`, `address_completed` `:329`).
- Meta (API de conversions) : `providers/meta.ts:53-61` (`contents`, `content_ids`, `num_items` = **nombre de lignes**, pas d'unités), garde valeur/devise `:87-101`. Si la valeur manque, reprise de `orders.total_cents` : `providers/_enrich-purchase.ts:40-72`.
- TikTok : `providers/tiktok.ts:44-53`. Google : `providers/google.ts`, `providers/google-ads.ts`.
- **Lead compté comme achat Meta** : `src/lib/tracking/server/lead-as-purchase.ts`. Si `META_LEAD_AS_PURCHASE_ENABLED` est actif, le `generate_lead` de l'étape 1 est envoyé à Meta comme `Purchase` avec la valeur du panier d'alors, et l'achat réel qui suit est **supprimé** pour Meta (`:139-149`). Le drapeau est annoncé « défaut OFF » (`:19`) ; sa valeur en production n'a pas été lue **[inconnu]**. S'il est actif, Meta ne verrait jamais la valeur augmentée par le 2e kit.

### 6.2 Catalogue et schémas

| Fichier | Rôle |
|---|---|
| `src/lib/tracking/schemas.ts` (687 l.) | Schéma Zod par événement : `eventSchemas` `:71`. `itemSchema` strict `:31-42`, `ecommerceParams` ouvert `:44-50`, `purchaseParams` `:52-58`. Événements de l'étape 2 `:543-590` environ. Table des catégories `:598+`. |
| `src/lib/tracking/server/validator.ts:7-18` | Renvoie le schéma, ou rien |
| `src/app/api/track/route.ts:207-221` | Événement sans schéma → rejeté (`unknown_event`) ; paramètres invalides → rejeté |
| `src/app/api/track/route.ts:231-237` | **Consentement refusé (analyse et publicité) → événement rejeté** |
| `src/lib/tracking/first-party-events.ts:21-25` | Liste des événements internes seulement : `web_vitals`, `kit_checkout_exposure`, tous les `address_*` |
| `src/lib/tracking/address-step-events.ts:13-23` | Noms des événements de l'étape 2 |
| `src/lib/tracking/event-catalog.ts` (1162 l.) | Catalogue des événements relayés aux plateformes (`purchase` `:322-331`). Les événements internes n'y figurent pas. |
| `src/lib/tracking/checkout-events.ts` | Constructeurs typés du tunnel |
| `src/lib/checkout/address/use-address-step-tracking.ts` | Émission des `address_*` (porte `step2_variant`, `step2_ack` `:108`, `:133`) |

### 6.3 Ajouter un événement interne (modèle : `kit_checkout_exposure` et `address_*`)

Fichiers touchés par ces deux précédents **[lu par recherche dans `b51660cb`]** :
1. un fichier de constantes et de construction (`src/lib/checkout/kit-checkout-exposure.ts` ou `src/lib/tracking/address-step-events.ts`) ;
2. `src/lib/tracking/schemas.ts` : schéma strict + catégorie ;
3. `src/lib/tracking/first-party-events.ts` : ajout à la liste, ce qui l'écarte du `dataLayer` (`client.ts:203`) et des plateformes (`server/dispatcher.ts:43`) ;
4. le composant ou le hook qui émet (`useTracking().emit`) ;
5. tests : `first-party-events.test.ts`, `address-step-events.test.ts`, `client.test.ts`.

Aucune migration, aucune entrée dans `event-catalog.ts` ni `event-mapping.ts`.

Compatibilité à la bascule **[lu, docs/kit-etape2-accuse/04-developpement.md §6]** : un paramètre nouveau ajouté à un schéma strict est refusé par un serveur ancien ; en cas de retour arrière, les événements des onglets restés ouverts sont perdus (pas la commande).

### 6.4 Table `tracking_events_log`

`src/lib/db/schema.ts:894-950`. Colonnes utiles : `event_name`, `payload` (jsonb), `anonymous_id`, `session_id`, `page_route`, `device`, `locale`, `is_conversion`, `received_at`, `traffic_source`, `experiment_id`, `experiment_variant` (`:923-924`, index partiel `:938-940`). Aucun code de production n'écrit `experiment_id` ni `experiment_variant` **[lu : aucune occurrence hors schéma]**.

---

## 7. Tests A/B existants

### 7.1 Mécanique

- Tirage : `assignVariant(experimentKey, visitorId, variants)` — `src/lib/chat/services/ab-engine.ts:90-105`. Hachage FNV-1a de `clé|visiteur` ramené à [0, 1), poids cumulés. **Accepte déjà N variantes pondérées** ; ce qui tombe hors de la somme des poids vaut `'default'`.
- Identifiant visiteur : `getAnonymousId()` (`src/lib/tracking/identity.ts`), cookie `fg_aid`.
- Trois tests sur /kit, tous à deux bras :

| Test | Clé | Fichier | Réglage | Forçage par URL |
|---|---|---|---|---|
| Défilement / panneau | (dans `commander-mode.ts`) | `src/lib/checkout/commander-mode.ts`, `use-commander-mode.ts`, `commander-launcher.ts` | `ctaMode` + `sheetSharePct` | `?cta=sheet|scroll` |
| Étape 2 V2 | `kit-step2-v2` | `src/lib/checkout/step2-variant.ts:14-62` | `step2V2SharePct` (défaut 100) | `?step2=v2|control` |
| Accusé « C'est noté » | `kit-step2-ack` | `src/lib/checkout/step2-ack.ts:17-52` | `step2AckSharePct` (défaut 100) | `?ack=on|off` |

- Résolution dans le navigateur : `KitCommanderSection.tsx:255-274`, injectée dans `formContext` `:276-285`.
- Changer la part en cours de test réattribue une partie des visiteurs (texte d'aide `registry.ts:1160`). Ne jamais changer la clé après lancement (`step2-variant.ts:13`).
- Les tirages sont indépendants entre eux (clés différentes).

### 7.2 Configuration

- Pas de table d'expériences en service. La configuration est le composant CMS `kit-checkout` : déclaration `src/lib/components/registry.ts:1122-1190` environ (champs `ctaMode` enum, `sheetSharePct`, `step2V2SharePct`, `step2AckSharePct`, type `number` 0–100).
- Lecture : `src/lib/checkout/kit-checkout-config.server.ts:25-37` (`resolveComponentFields('kit-checkout', 'fr')`), analyse `kit-checkout-config.ts:51-65`, type `:34-42`.
- Coupe-circuits serveur : `CHECKOUT_STEP2_V2=off`, `CHECKOUT_STEP2_ACK=off` (`kit-checkout-config.server.ts:31-32`).
- Un champ ajouté au registre n'apparaît dans l'admin qu'après synchronisation (`POST /api/admin/components/sync-registry`) ; avant, la valeur par défaut s'applique **[lu, 04-developpement.md §3]**.
- Types de champs disponibles vus dans cette déclaration : `enum`, `number`. Les autres types du CMS de champs n'ont pas été inventoriés.

### 7.3 Tables présentes mais inutilisées

- `experiments`, `experiment_variants` (avec `weight` et `config` jsonb), `experiment_assignments` : `schema.ts:1625-1689`. Commentaire `:1611-1615` : « Tables vides en V1 ; alimentées par UI dédiée en V2 ». Seules références : la purge (`src/lib/reset/planner.ts:34`).
- `form_variant_assignment` (`schema.ts:2085-2102`) et son dépôt `src/lib/checkout/repos/variant-assignment-repo.ts` : aucun appelant en production **[lu : aucune importation hors tests]**. Limité à `A|B|control`.

### 7.4 Trace de l'exposition

- Défilement / panneau : événement `kit_checkout_exposure`, une fois par page vue, après chargement du consentement (`KitCommanderSection.tsx:182-201` ; `kit-checkout-exposure.ts:49-82`). De plus, `variantKey` A/B est écrit sur `chat_lead.variant_key` et `orders.variant_key`.
- Étape 2 V2 et accusé : pas d'événement d'exposition dédié. Paramètres `step2_variant` et `step2_ack` sur `address_step_view`, `address_step_abandon`, et `step2_variant` sur `address_completed`, `add_payment_info`, `purchase`. **Rien en base sur la fiche ni sur la commande.**
- Mesure faite jusqu'ici : requête SQL sur `tracking_events_log` par session (`bin/deployer-accuse.sh`, sous-commande `mesurer`, lignes 82-89 du script distant).
- Limite : ces événements sont rejetés sans consentement (§6.2). Le dossier de l'accusé le note : « la part de commandes, elle, se lit en base sans cette limite » — vrai pour le nombre de commandes, mais sans le bras.

### 7.5 Écran admin d'expériences

Aucun. Pas de page `/admin/experiments`. Les parts se règlent dans `/admin/components/kit-checkout`.

---

## 8. Admin

### 8.1 Leads et commandes

| Écran | Fichier | Contenu |
|---|---|---|
| Liste des leads | `src/app/admin/leads/page.tsx` (339 l.) | Colonnes `:142-149` : Identité, Source, Contact, Ville, Parcours, Webhook, Statut, Créé. **Ni montant, ni quantité, ni produit.** |
| Fiche d'un lead | `src/app/admin/leads/[id]/page.tsx` (236 l.) | Bloc « Commande » `:112-138` : total, puis par ligne `nom ×quantité` et `prix × quantité`. Pas de code, pas de remise, pas de frais. |
| Requêtes | `src/lib/db/queries/leads.ts` | `listLeads` `:199`, `getLeadById` `:298-372` (commande et lignes par `orders.chat_lead_id`) |
| Parcours | `src/lib/admin/leads/journey.ts` | étapes affichées dans la colonne « Parcours » |
| Leads du chat | `src/app/admin/chat/leads/page.tsx` (390 l.) | |
| File d'envoi | `src/app/admin/leads/outbox/page.tsx` | supervision de `lead_event_outbox` |
| Stock | `src/lib/products/admin-stock.ts:37` | ventes 7 jours par SKU |

**Il n'existe pas d'écran « Commandes »** : aucune route `/admin/orders`. La table `orders` n'est lue que par `leads.ts`, `order-repo.ts`, `stock-repo.ts`, `_enrich-purchase.ts`, `mail/templates/custom/context-resolver.ts` et la route d'e-mail de confirmation.

### 8.2 Analytique et entonnoirs

| Tableau | Page | Étapes définies dans |
|---|---|---|
| Entonnoir global | `src/app/admin/analytics/funnel/page.tsx` | `src/lib/analytics/queries/funnel.ts:27-33` : `view`, `engage`, `cta`, `checkout`, `purchase` ; classement des événements `:121-165` |
| Entonnoir du formulaire | `src/app/admin/analytics/checkout/page.tsx` ; API `src/app/api/admin/analytics/checkout/route.ts` | `src/lib/analytics/queries/checkout.ts:27-34` : `view_cart`, `begin_checkout`, `add_shipping`, `add_payment`, `submit`, `purchase` ; correspondance événement → étape `:337-355` |
| Composants | `src/components/admin/analytics/checkout/` | `CheckoutFunnelStepper`, `CheckoutKpiGrid`, `CheckoutAbandonedFields`, `CheckoutFormErrors`, `CheckoutTimeToSubmit`, `CheckoutDashboard` |
| Agrégats quotidiens | `src/lib/analytics/insights/aggregate.ts:35-40` | tables `insights_*_daily` (`schema.ts:1707-1830`) |
| Autres | `/admin/analytics/{cta,insights,live}`, `/admin/tracking/logs` | |

Ces tableaux lisent `tracking_events_log`. Aucun ne découpe par variante de test. Aucun n'affiche un panier moyen ou un nombre d'unités **[lu pour l'entonnoir du formulaire ; les autres n'ont pas été lus en détail]**.

### 8.3 Briques réutilisables pour un écran « Upsell »

- **Coquille** : `src/components/admin/AdminShell.tsx`. Menu en dur `:29-48` (19 entrées), prop `active`. Une nouvelle entrée demande aussi `AdminShell.nav.test.tsx` et la configuration de navigation (`src/lib/admin-config/defaults.ts`, `nav-config.test.ts`). Fichier modifié sur la branche courante.
- **Garde de page** : `requireAdmin(redirectTo)` — `src/lib/auth/require-admin.ts:10-17`. **Garde d'API** : `getAdminSession()` puis `HttpError('unauthorized')` (modèle `src/app/api/admin/kit/pack/route.ts:31-35`).
- **Droits par rôle** : matrice `rôle → ressource → actions` (`read|write|publish|delete`), `src/lib/admin-config/types.ts:27-43`, schéma `schemas.ts:79-97`. Ressources existantes : `components`, `seo`, `products`, `media`, `users`, `app-config`, `legal`, `content-studio`, `coupons`. Modèle de contrôle : `src/lib/coupons/permissions.ts:11-22` (via `lib/legal/permissions.ts`). Éditeur : `src/components/admin/settings/RbacEditor.tsx`. Une ressource nouvelle touche `types.ts`, `schemas.ts`, `defaults.ts`, `RbacEditor.tsx` (tous modifiés sur la branche courante).
- **Configuration générale** : `app_config` + `app_config_snapshots` (`schema.ts:1403-1425`), sections `nav|flags|rbac|branding` (`types.ts:6-8`), résolution `src/lib/admin-config/resolve.ts`. Drapeaux : `/admin/settings/flags`.
- **CMS de champs par composant** : registre `src/lib/components/registry.ts`, valeurs dans `component_field_bindings` avec historique (`schema.ts:1216-1280`), écran générique `/admin/components/[key]`, lecture `resolveComponentFields` (`src/lib/components/field-resolver.ts`). C'est la voie des trois tests actuels : aucun écran à écrire, aucune migration.
- **Écrans dédiés existants** : `/admin/kit/pack` (`src/app/admin/kit/pack/page.tsx`, `src/components/admin/kit-pack/KitPackEditor.tsx`, API `src/app/api/admin/kit/pack/{route,publish/route,reset/route}.ts`) avec brouillon, publication, audit (`logAuditEvent`) et revalidation par étiquette. **Attention** : son stockage est `memoryStore()` « en attendant migration Drizzle » (`src/lib/kit/pack/store.ts:1-25`), donc pas un modèle de persistance. Meilleur modèle persistant : `/admin/coupons` (`src/components/admin/coupons/CouponsManager.tsx`, `src/app/api/admin/coupons/`, dépôts `src/lib/db/queries/coupon-*.ts`, statistiques `src/lib/coupons/stats.ts`).
- **Configuration de formulaire versionnée** : `form_config` + `form_config_history` (`schema.ts:1988-2037`), écran `/admin/settings/form-config/[key]`, route publique `GET /api/checkout/form-config/[key]`. Si /kit lit réellement cette configuration n'a pas été vérifié **[non vérifié]**.
- **Audit** : table `audit_events` (`schema.ts:283`), `src/lib/audit/log-event.ts`, écran `/admin/audit`.

---

## 9. Conventions

### 9.1 Tests

- Vitest : `vitest.config.ts` — environnement `jsdom`, motif `src/**/*.test.{ts,tsx}` et `scripts/**/*.test.{ts,tsx}` (`:23`). Tests posés à côté du fichier testé. Suffixes vus : `.pglite.integration.test.ts` (base PGlite), `.live-db.test.ts`, `.msw.test.ts`, `.contract.test.ts`, `.audit.test.ts`.
- Tests ciblés existants autour du sujet : `steps/AddressStepV2.{test,ack.test,draft.test}.tsx`, `steps/AddressStep.{test,coupon.test,i18n.test,tracking.test}.tsx`, `WizardCartRecap.{test,coupon,credit,shipping,welcome}.test.tsx`, `StepActionBar.test.tsx`, `src/lib/checkout/{step2-variant,step2-ack,kit-checkout-config,kit-checkout-exposure,shipping-fee,price-quote}.test.ts`, `repos/order-duplicate.pglite.integration.test.ts`, `repos/stock-repo.pglite.integration.test.ts`, `src/app/api/checkout/__tests__/tunnel-bugs-graves.live-db.test.ts`, `state/use-wizard-mutations*.test.tsx`, `webhooks/outbound/sources/*.test.ts`, `helpers/cart-snapshot-builder.test.ts`.
- Playwright : `playwright.config.ts` — dossier `./e2e` (`:94`), projets `chromium`, `chromium-mobile`, `chromium-tablet`, `chromium-desktop-large`, `firefox`, `webkit` (`:105-166`). Objet de page : `e2e/pom/kit-page.pom.ts`. Scénarios proches : `e2e/kit-etape2-accuse.spec.ts`, `checkout-step2-v2.spec.ts`, `kit-commander-sheet.spec.ts`, `kit-coupon-credit.spec.ts`, `coupon-checkout.spec.ts`, `kit-bugs-graves.spec.ts`, `checkout-wizard-kit.spec.ts`.
- Commandes : `pnpm test`, `pnpm typecheck`, `pnpm lint` (`package.json:10-14`). Usage du projet : lancer les fichiers ciblés, pas la suite entière **[supposé d'après la consigne et les messages de commit]**.
- Messages de commit : français, préfixe conventionnel et périmètre, ex. `feat(voix): …`, `fix(ui): …`.

### 9.2 Dossiers de conception

- Petit format, `docs/kit-etape2-accuse/` (racine du dépôt) : `README.md` (en bref, table de lecture, décisions à prendre, limites), `01-audit.md`, `02-propositions.md`, `03-proposition-retenue.md`, `04-developpement.md`, `05-textes.md`, `06-tests.md`, `07-plan-action.md`, `08-runbook-agent.md`, `maquettes/index.html`, `captures/`.
- Grand format, `docs/assistant-vocal/` (branche courante) : `README.md` + 16 sous-dossiers numérotés `00-cadrage` … `15-execution-agentique`, `prototypes/`.
- Autre dossier cité par le code : `docs/checkout-etape2-conversion/03-conception-ux.md`.
- Style : français, phrases courtes, tableaux, une section « Limites » qui dit ce qui n'a pas été vérifié.

### 9.3 Déploiement (dossier `bin/` à la racine)

- `bin/compiler-mac.sh` (24 l.) : compilation sur le Mac avec les variables `NEXT_PUBLIC_*` lues sur le serveur ; Node 22 obligatoire ; refuse de compiler si des fichiers d'environnement locaux sont présents.
- `bin/deployer-accuse.sh` (221 l.) : `verifier`, `preparer`, `installer`, `mesurer`, `annuler`. Branche en tête de script. Envoi de `.next` par `rsync`, essai sur le port 8019, bascule, retour automatique, version précédente gardée dans `.next-prev`. Sans migration.
- `bin/deployer-kit.sh` (175 l.) : même schéma, avec sauvegarde de la base et secret du devis.
- `bin/deployer-stock.sh` (161 l.) : seul modèle **avec migration** (`verifier`, `go`, `reprendre`, `installer`).
- Autres : `bin/deploy-prod.sh`, `bin/deploy.sh`, `bin/importer-contenu-prod.sh`.
- Chaque script vérifie que le déploiement n'ajoute ni migration ni dépendance inattendue (`deployer-accuse.sh:56-59`).
- Une variable `NEXT_PUBLIC_*` nouvelle doit exister sur le serveur avant la compilation sur le Mac.

---

## 10. Ce qui ressemble déjà à un upsell

Recherche dans `b51660cb` (`src`, `messages`, `scripts`, `content`) des termes `upsell`, `cross-sell`, `bundle`, `duo`, `2e kit`, `deuxième kit`, `second kit`, `multi-kit`, `lot de 2`, `x2`.

- **Aucune fonctionnalité.** Les seules occurrences métier sont des textes d'aide du plan de suivi (`src/components/admin/tracking/plans/wizard/audience-strategy-data.ts:394-402`, audiences « cross-sell + upsell ») et un libellé anglais (`messages/en.json:490`, « Unbundled price »). Le reste concerne les paquets JavaScript et l'identifiant de conteneur GTM.
- **Briques déjà compatibles avec une quantité 2** :
  - schéma du panier et de la commande (`schemas/common.ts:113`) ;
  - `projectCartSnapshotFromVariant(…, { quantity })` (`cart-snapshot-builder.ts:57-68`) ;
  - recalcul serveur, stock, lignes (`order-repo.ts:365-376`, `:424-425`, `:462-470`) ;
  - récapitulatif « N × Pack FemiGlow » (`WizardCartRecap.tsx:86`, `:102`) ;
  - fiche admin `×quantité` (`admin/leads/[id]/page.tsx:126`) ;
  - webhooks commande et abandon (somme des quantités) ;
  - e-mail de confirmation (`itemsCount`, `order/route.ts:429`) ;
  - ventes 7 jours de l'écran de stock.
- **Ce qui n'existe pas** : prix dégressif ou prix par palier ; remise de commande autre qu'un code ; marqueur d'origine d'une ligne ; champ de variante d'expérience sur la commande ; mise à jour du panier de la fiche après l'étape 1 ; frais de livraison dépendant du panier.
- Voisins fonctionnels à ne pas confondre : `lib/kit/pack/` (contenu de la section « pack » de la page, dont `savings.ts`, `per-usage.ts`), le « geste d'accueil » (coupon automatique), le crédit de fidélité après achat (`coupon_grants`).

---

## 11. Points non vérifiés

- Aucune lecture de la base de production ni d'un fichier d'environnement. Sont donc inconnus : prix réels de la variante, existence et montant de GLOW99, valeur de `step2V2SharePct` et `step2AckSharePct`, état de `CHECKOUT_OPTIMISTIC_WIZARD_ENABLED`, `META_LEAD_AS_PURCHASE_ENABLED`, `PRICE_QUOTE_SECRET`, activation du webhook d'abandon de l'étape 1.
- Le traitement de `quantity` et de `total_price` par Baiti puis Trello est hors dépôt.
- La configuration GTM (`gtm-container-production.json`) n'a pas été lue : la façon dont les balises Meta, Google et TikTok du navigateur lisent `value` et `items` n'est pas confirmée.
- Les tableaux `/admin/analytics/{cta,insights,live}` et le CMS de champs (types disponibles) n'ont été lus qu'en surface.
- `LeadCaptureStep.tsx`, `ThankYouStep.tsx` et `AddressStep.tsx` n'ont été parcourus que par recherche ciblée.
- Aucun test ni serveur n'a été lancé.
