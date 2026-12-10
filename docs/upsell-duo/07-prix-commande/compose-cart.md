# `composeCart` : le panier affiché et envoyé

Décision D05, règle G2. Fichier prévu : `src/lib/upsell/compose-cart.ts`, test `compose-cart.test.ts` à côté.

## 1. Pourquoi on ne modifie pas le panier du store

Constaté dans le code :

| Fait | Où | Conséquence si on ajoutait le 2e kit dans `cartSnapshot` du store |
|---|---|---|
| `WizardShell` compare le panier du store au panier du serveur (`initialCart`) et **réécrit le store** dès qu'ils diffèrent. La signature comparée contient `totalCents`, le nombre de lignes, et par ligne `sku~unitPriceCents~priceQuote` | `WizardShell.tsx:216-230` | Le 2e kit change le total et le nombre de lignes : il serait effacé à l'effet suivant |
| Le récapitulatif affiche `initialCart` avant le panier du store | `WizardShell.tsx:340` | Il ne montrerait jamais le 2e kit |
| Le store est persisté dans `localStorage` (`femiglow.wizard.v1`) | `wizard-store.ts:438`, `:521-536` | Un panier à deux lignes survivrait à une offre retirée, avec un prix périmé |
| Le panier du serveur porte le devis signé du kit, renouvelé à chaque chargement | `KitCommanderSectionBound.tsx:117-125` | Mélanger des lignes du serveur et des lignes du navigateur rend la comparaison de devis inutilisable |

Donc : le panier du store reste **le panier du serveur, intact**. Le choix de la cliente est rangé à part. Le panier montré et envoyé est **calculé** à chaque rendu.

## 2. Contrat

```ts
// src/lib/upsell/contracts.ts
export interface UpsellSelection {
  experimentId: string;
  armId: string;
  offerId: string;          // offre du bras au moment de la coche
  presentationId: string;
  exposed: boolean;
  selected: boolean;
  promoCodeApplied: boolean; // AR28 : vrai quand un code promo valide est appliqué. Posé par l'appelant à chaque
                             // validation ou retrait de code ; un crédit de fidélité le laisse à faux
}

export interface UpsellOfferLine {
  sku: string;
  variantId?: string;
  quantity: number;                         // ≥ 1
  unitPriceCents: number;                   // > 0 — prix SANS code (9900)
  unitPriceWithCodeCents: number | null;    // prix AVEC code promo (5900) ; nul = même prix (AR28)
  compareAtUnitPriceCents: number | null;
  compareAtSource: 'fixed' | 'main_net';
  priceQuote?: string;                      // devis d'offre signé (porte les deux prix), absent sans secret
}

export interface UpsellOfferPublic {
  offerId: string;
  key: string;
  type: 'extra_unit' | 'other_product';
  crmLabel: string;                         // « Kit duo »
  currency: string;                         // « MAD »
  maxPerOrder: number;
  lines: UpsellOfferLine[];
  mainSkus: string[];                       // vide = pas de condition sur le panier
}

export type ComposeReason =
  | 'no_selection' | 'not_selected' | 'no_offer' | 'offer_mismatch'
  | 'empty_cart' | 'currency_mismatch' | 'ineligible_cart';

export interface ComposedCart {
  cart: CartSnapshot;          // lignes principales puis lignes d'upsell (kind: 'upsell')
  mainSubtotalCents: number;   // Σ lignes principales — base du plafond de remise (règle P2)
  upsellCents: number;         // 0 si rien n'est ajouté
  units: number;               // Σ quantités, toutes lignes
  upsellApplied: boolean;
  reason: ComposeReason | null; // pourquoi rien n'a été ajouté ; nul si ajouté
}

// src/lib/upsell/compose-cart.ts
export function composeCart(
  panierServeur: CartSnapshot | null,
  selection: UpsellSelection | null,
  offre: UpsellOfferPublic | null,
): ComposedCart | null;
```

### Garanties

| N° | Garantie |
|---|---|
| G-1 | **Pure** : ni horloge, ni réseau, ni store, ni `window`. Mêmes entrées, même sortie |
| G-2 | **Ne modifie aucune entrée.** Les lignes principales du résultat sont les objets du panier du serveur, non copiés : même `priceQuote`, même `variantId` |
| G-3 | `panierServeur` nul → renvoie `null` |
| G-4 | Sans ajout, `cart` **est** `panierServeur` (même référence) : coupé ou décoché, tout le code en aval reçoit exactement l'objet d'aujourd'hui (G1) |
| G-5 | Rien n'est ajouté, avec `reason`, si : pas de sélection ; `selected` faux ; pas d'offre ; `selection.offerId ≠ offre.offerId` ; panier vide ; devise différente ; `mainSkus` non vide et aucun SKU principal dedans ; type `extra_unit` et SKU de l'offre absent du panier |
| G-6 | Si ajout : une ligne par ligne d'offre, après les lignes principales, avec `kind: 'upsell'`, `name = offre.crmLabel`, `quantity`, `unitPriceCents` = `unitPriceWithCodeCents` si `selection.promoCodeApplied` et s'il n'est pas nul, sinon `unitPriceCents` de l'offre (AR28), `variantId`, `priceQuote` de l'offre, et `compareAtPriceCents` = prix de référence résolu si strictement supérieur au prix |
| G-7 | `cart.totalCents = panierServeur.totalCents + upsellCents`. `cart.compareAtTotalCents` = référence du panier + Σ références des lignes d'upsell, seulement si le résultat dépasse `totalCents` |
| G-8 | `cart.discountCents` et `cart.couponCode` ne sont pas posés par `composeCart` : la remise reste l'affaire des appelants, plafonnée à `mainSubtotalCents` |
| G-9 | Une ligne déjà marquée `kind: 'upsell'` dans `panierServeur` est ignorée et retirée : la fonction est idempotente (`composeCart(composeCart(x).cart, s, o)` = `composeCart(x, s, o)`) |
| G-10 | Ne lève jamais. Une offre mal formée (prix ≤ 0, quantité < 1, aucune ligne) = `no_offer` |

Le prix de référence d'une ligne `main_net` dépend de la remise en cours ; il est calculé par une seconde fonction pure, à part, pour garder `composeCart` à trois arguments :

```ts
export function resolveUpsellReference(
  composed: ComposedCart,
  line: UpsellOfferLine,
  creditCents: number,
): number | null;   // centimes, ou null si rien à barrer
```

### Champ ajouté au schéma partagé

`cartItemSnapshotSchema` (`src/lib/checkout/schemas/common.ts:110-138`) gagne `kind: z.enum(['main', 'upsell']).optional()`. Absent = `main`. Sans cet ajout, Zod retire le champ en silence (objet non strict) et le serveur ne distingue plus les lignes.

## 3. Où elle est appelée

Un seul calcul par rendu, dans le hook `use-upsell.ts`, puis le résultat descend. Personne d'autre ne recompose.

| Appelant | Aujourd'hui | Avec `composeCart` |
|---|---|---|
| `WizardShell.tsx:340` — panier du récapitulatif | `initialCart ?? storedCart` | `composeCart(initialCart ?? storedCart, selection, offre)?.cart` |
| `AddressStepV2.tsx:236-255` — total de la barre, du bouton, annonce `aria-live` | `cart.totalCents` du store | `composed.cart.totalCents`, crédit plafonné à `composed.mainSubtotalCents` |
| `shipping-fee.ts:31-67` — `checkoutTotalCents`, `checkoutReferenceCents` | Crédit plafonné à `cartTotalCents` | Paramètre facultatif `creditBaseCents` (défaut : `cartTotalCents`, donc aucun changement pour les appelants actuels) |
| `use-wizard-mutations.ts:545-572` — envoi de la commande | `items: cartSnapshot.items` ; `expectedTotalCents = totalCents − min(crédit, totalCents)` | `items: composed.cart.items` ; `expectedTotalCents = mainSubtotalCents − min(crédit, mainSubtotalCents) + upsellCents` ; plus le champ `upsell { experimentId, armId }` |
| `use-wizard-mutations.ts:232-240` — panier envoyé avec la fiche (étape 1, et renvoi si la cliente revient à l'étape 1) | `cartSnapshot` du store | `composed.cart` : sinon un renvoi de l'étape 1 écrase sur la fiche le panier à deux lignes écrit par la route `…/upsell` (`lead-repo.ts:223-225` réécrit `cart_snapshot`). Garantie côté serveur (AR09) : au renvoi de l'étape 1, le serveur recompose le panier de la fiche avec `upsell_state` |
| `use-wizard-mutations.ts:594-614` — événement `purchase` | `cartSnapshot.items` | `composed.cart.items` (détail dans `08-suivi-analytique/`) |
| Serveur — route `PATCH …/upsell` | — | Même fonction : `composeCart(panier de la fiche sans ses lignes d'upsell, sélection, offre chargée en base)` pour réécrire `cart_snapshot` |
| Serveur — `order-repo.ts` | — | **N'appelle pas** `composeCart` : il recalcule ligne par ligne depuis la base. Un test de contrat vérifie que les deux donnent le même total sur [cas-de-prix.csv](cas-de-prix.csv) |

Ce qui ne change pas : `setCartSnapshot`, la comparaison de `WizardShell.tsx:216-230`, le contenu de `cartSnapshot` dans le store.

## 4. Store en version 4

Fichier : `src/lib/checkout/state/wizard-store.ts`. `PERSIST_VERSION` passe de 3 à 4. La clé `femiglow.wizard.v1` ne change pas.

| Élément | Changement |
|---|---|
| État | Nouveau champ `upsell: UpsellSelection \| null`, `null` au départ |
| Actions | `setUpsellAssignment(a)` (pose bras et offre, `selected: false`), `setUpsellSelected(bool)`, `markUpsellExposed()`, `setUpsellPromoCodeApplied(bool)` (appelée quand un code promo est validé ou retiré ; ne touche pas `selected`), `clearUpsell()` |
| `partialize` (`:521-536`) | Ajouter `upsell` à la liste |
| `migrateWizardState` (`:454-510`) | Cas `fromVersion < 4` : `s.upsell = null` si absent ; si présent, le garder seulement s'il a la bonne forme (quatre identifiants en chaînes non vides, deux booléens), sinon `null` |
| `restartAfterPurchase` et remise à zéro après commande | Remettent `upsell` à `null` |

Règles de migration :

- **v3 → v4 est purement additive.** Un état v3 (aucune clé `upsell`) donne un état v4 avec `upsell: null`. Rien d'autre n'est touché.
- **Aucun prix n'est persisté.** La sélection ne garde que des identifiants et deux booléens : le prix vient toujours de l'offre servie par la page.
- **Retour arrière.** Un navigateur repassé sur l'ancien code lit un état de version 4 avec un code de version 3 : Zustand appelle `migrate` avec `fromVersion = 4`, aucun cas ne s'applique, l'état est rendu tel quel et la clé `upsell` est ignorée **[supposé d'après le code de `migrateWizardState` ; comportement de Zustand sur une version persistée supérieure non vérifié par un test]**.

Tests à écrire dans `wizard-store.test.ts` : état v3 → `upsell: null` ; état v4 valide conservé ; état v4 avec `upsell` mal formé → `null` ; état v1 → traverse les quatre cas sans erreur.

## 5. `form-context-sync`

Fichier : `src/lib/checkout/state/form-context-sync.ts`. Aujourd'hui `shouldSyncFormContext` compare six champs un par un ; un champ oublié laisse une valeur d'une visite précédente masquer celle de la page.

Deux ajouts :

1. `WizardFormContext` gagne `upsellArmId?: string` (bras tiré par le serveur pour la fiche et reçu de `PATCH …/upsell`, témoin compris ; absent quand l'upsell est coupé ou sans réponse en 1,5 s). `shouldSyncFormContext` compare aussi `stored.upsellArmId !== incoming.upsellArmId`.
2. Nouvelle fonction pure, dans le même fichier :

```ts
export function shouldResetUpsellSelection(
  stored: UpsellSelection | null,
  incoming: { experimentId: string; armId: string; offerId: string | null } | null,
): boolean;
```

| Sélection persistée | Ce que la page apporte | Résultat |
|---|---|---|
| `null` | peu importe | `false` |
| présente | `null` (upsell coupé, ou cliente non éligible) | `true` : la sélection est effacée |
| présente | autre expérience, autre bras ou autre offre | `true` |
| présente | même expérience, même bras, même offre | `false` : la coche d'une visite précédente est gardée, le prix est celui de l'offre du jour |

Appel : dans `WizardShell`, à côté de l'effet existant (`:209-214`), après hydratation. Si `true` : `clearUpsell()`, puis `setUpsellAssignment` avec le bras reçu du serveur (action `assign`, AR01).

`formContextSchema` côté serveur (`schemas/common.ts:177-187`) n'est **pas** modifié : `upsellArmId` ne part pas dans `formContext` (Zod le retirerait). Le bras voyage dans le champ `upsell` de la commande et dans la route `…/upsell`.

## 6. Tests de `composeCart`

| Cas | Attendu |
|---|---|
| Panier nul | `null` |
| Pas de sélection, pas d'offre, `selected: false` | `cart === panierServeur` ; `upsellApplied: false` ; `reason` renseignée |
| Sélection et offre concordantes, `promoCodeApplied` vrai | 2 lignes ; total +5900 ; `units: 2` ; `mainSubtotalCents: 19900` |
| Les mêmes, `promoCodeApplied` faux | 2 lignes ; total +9900 |
| `promoCodeApplied` vrai, `unitPriceWithCodeCents` nul | 2 lignes ; total +9900 |
| `promoCodeApplied` bascule, `selected` vrai | la ligne d'upsell reste ; seul son prix change |
| `selection.offerId` différent | `offer_mismatch`, panier inchangé |
| Offre `other_product`, `mainSkus` ne contient pas le SKU du panier | `ineligible_cart` |
| Devise différente | `currency_mismatch` |
| Panier déjà composé repassé en entrée | Même résultat (idempotence) |
| Entrées gelées (`Object.freeze`) | Aucune exception : rien n'est modifié |
| Chaque ligne « 201 » de `cas-de-prix.csv` | `mainSubtotalCents − min(code, mainSubtotalCents) + upsellCents` = `expected_envoye_cents` |
