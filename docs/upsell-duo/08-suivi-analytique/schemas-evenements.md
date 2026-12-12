# 08 — Schémas des événements

Liste complète des événements et de leurs paramètres : [evenements.csv](evenements.csv). Ce fichier donne le code à écrire et la compatibilité.

Constaté dans le code (`b51660cb`) :

- `/api/track` rejette un événement sans schéma (`tracking.ingest.unknown_event`) et un événement dont les paramètres ne passent pas (`tracking.ingest.invalid_params`) — `src/app/api/track/route.ts:207-221`. Le rejet se fait événement par événement : le reste du lot passe.
- Les schémas internes sont en `.strict()` : une clé en trop fait perdre tout l'événement.
- `purchase` et `add_payment_info` reposent sur `ecommerceParams`, qui est en `.passthrough()` (`schemas.ts:44-50`) : une clé nouvelle y est acceptée, même par un serveur ancien.
- `address_completed` est en `.strict()` (`schemas.ts:383-398`).
- Un événement de `FIRST_PARTY_ONLY_EVENTS` n'entre ni dans le `dataLayer` (`client.ts:203`) ni chez les plateformes (`server/dispatcher.ts:43`).
- Le client ne dédoublonne que les événements listés dans `DEFAULT_REDUNDANCY` (`client.ts:99-113`). Les `upsell_*` n'y sont pas : plusieurs coches successives partent toutes.

## 1. Nouveau fichier : `src/lib/upsell/tracking-events.ts`

Sans dépendance serveur : il est importé par le navigateur (via `first-party-events.ts`).

```ts
// Noms : referentiel.yaml > evenements. Ne jamais renommer après la mise en ligne.
export const UPSELL_EVENTS = {
  view: 'upsell_view',
  select: 'upsell_select',
  unselect: 'upsell_unselect',
  detailsOpen: 'upsell_details_open',
} as const;
export type UpsellEventName = (typeof UPSELL_EVENTS)[keyof typeof UPSELL_EVENTS];

export const UPSELL_PLACEMENTS = ['step2_inline', 'after_confirm', 'thank_you'] as const;
export const UPSELL_EVENT_LOCALES = ['fr', 'ar', 'en'] as const;

/** Préfixe + identifiant de createId() (20 caractères a-z0-9). Tolérance 8 à 32. */
export const UPSELL_ID_PATTERNS = {
  experiment: /^uex_[a-z0-9]{8,32}$/,
  arm: /^uar_[a-z0-9]{8,32}$/,
  offer: /^uof_[a-z0-9]{8,32}$/,
  presentation: /^upr_[a-z0-9]{8,32}$/,
} as const;

export interface UpsellEventContext {
  experimentId: string;
  armId: string;
  offerId: string;
  presentationId: string;
  placement: (typeof UPSELL_PLACEMENTS)[number];
  priceCents: number;
  locale: (typeof UPSELL_EVENT_LOCALES)[number];
}

/** Paramètres communs. MAD, pas centimes, comme `value` partout ailleurs. */
export function buildUpsellCommonParams(ctx: UpsellEventContext) {
  return {
    upsell_experiment: ctx.experimentId,
    upsell_arm: ctx.armId,
    upsell_offer: ctx.offerId,
    upsell_presentation: ctx.presentationId,
    upsell_placement: ctx.placement,
    upsell_price: ctx.priceCents / 100,
    locale: ctx.locale,
  };
}

const MAX_MS = 3_600_000;
const clampMs = (ms: number | undefined) =>
  typeof ms === 'number' && Number.isFinite(ms) ? Math.min(MAX_MS, Math.max(0, Math.round(ms))) : undefined;

export function buildUpsellViewParams(ctx: UpsellEventContext, msSinceStepView?: number) {
  const ms = clampMs(msSinceStepView);
  return { ...buildUpsellCommonParams(ctx), ...(ms === undefined ? {} : { ms_since_step_view: ms }) };
}
export function buildUpsellSelectParams(ctx: UpsellEventContext, toggleCount: number, msSinceView?: number) {
  const ms = clampMs(msSinceView);
  return {
    ...buildUpsellCommonParams(ctx),
    toggle_count: Math.min(50, Math.max(1, Math.round(toggleCount))),
    ...(ms === undefined ? {} : { ms_since_view: ms }),
  };
}
export function buildUpsellUnselectParams(ctx: UpsellEventContext, toggleCount: number, msSinceSelect?: number) {
  const ms = clampMs(msSinceSelect);
  return {
    ...buildUpsellCommonParams(ctx),
    toggle_count: Math.min(50, Math.max(1, Math.round(toggleCount))),
    ...(ms === undefined ? {} : { ms_since_select: ms }),
  };
}
export const buildUpsellDetailsOpenParams = buildUpsellCommonParams;
```

Règle des constructeurs : jamais de clé à `undefined`, jamais de clé hors liste. C'est ce qui garantit que le schéma strict accepte la sortie.

## 2. Ajout à `src/lib/tracking/schemas.ts`

```ts
import {
  UPSELL_EVENT_LOCALES,
  UPSELL_ID_PATTERNS,
  UPSELL_PLACEMENTS,
} from '@/lib/upsell/tracking-events';

// Upsell (docs/upsell-duo). Schémas stricts : identifiants et nombres seulement,
// aucun texte saisi, aucun texte de présentation. First-party uniquement.
const upsellCommonShape = {
  upsell_experiment: z.string().regex(UPSELL_ID_PATTERNS.experiment),
  upsell_arm: z.string().regex(UPSELL_ID_PATTERNS.arm),
  upsell_offer: z.string().regex(UPSELL_ID_PATTERNS.offer),
  upsell_presentation: z.string().regex(UPSELL_ID_PATTERNS.presentation),
  upsell_placement: z.enum(UPSELL_PLACEMENTS),
  upsell_price: z.number().finite().nonnegative().max(100_000),
  locale: z.enum(UPSELL_EVENT_LOCALES),
};
const upsellMs = z.number().int().nonnegative().max(3_600_000);
const upsellToggleCount = z.number().int().min(1).max(50);

// dans eventSchemas :
  upsell_view: z.object({ ...upsellCommonShape, ms_since_step_view: upsellMs.optional() }).strict(),
  upsell_select: z
    .object({ ...upsellCommonShape, toggle_count: upsellToggleCount, ms_since_view: upsellMs.optional() })
    .strict(),
  upsell_unselect: z
    .object({ ...upsellCommonShape, toggle_count: upsellToggleCount, ms_since_select: upsellMs.optional() })
    .strict(),
  upsell_details_open: z.object(upsellCommonShape).strict(),

// dans eventCategoryByName :
  // Upsell — événements internes de l'encadré.
  upsell_view: 'engagement',
  upsell_select: 'engagement',
  upsell_unselect: 'engagement',
  upsell_details_open: 'engagement',
```

`purchaseParams` reçoit trois clés facultatives. Elles passeraient déjà grâce au `passthrough` ; les déclarer sert à contrôler leur type :

```ts
const purchaseParams = ecommerceParams.extend({
  transaction_id: z.string().min(1),
  tax: z.number().nonnegative().optional(),
  shipping: z.number().nonnegative().optional(),
  meta_purchase_eid: z.string().optional(),
  // Upsell : présents seulement si la fiche est dans une expérience.
  upsell_selected: z.boolean().optional(),
  upsell_value: z.number().finite().nonnegative().max(100_000).optional(),
  upsell_arm: z.string().regex(UPSELL_ID_PATTERNS.arm).optional(),
});
```

`address_completed` et `add_payment_info` : schémas inchangés. Seule la valeur envoyée change (total du panier composé).

## 3. Ajout à `src/lib/tracking/first-party-events.ts`

```ts
import { UPSELL_EVENTS } from '@/lib/upsell/tracking-events';

export const FIRST_PARTY_ONLY_EVENTS: ReadonlySet<string> = new Set([
  'web_vitals',
  'kit_checkout_exposure',
  ...Object.values(ADDRESS_STEP_EVENTS),
  ...Object.values(UPSELL_EVENTS),   // D12 : jamais relayés à Meta, Google, TikTok
]);
```

Aucune entrée dans `event-catalog.ts` ni dans `event-mapping.ts` : ces deux fichiers décrivent ce qui part aux plateformes.

## 4. Ajout à `src/lib/tracking/checkout-events.ts`

```ts
export interface PurchaseInput {
  // … champs existants …
  step2_variant?: Step2Variant;
  /** Upsell : absents si la fiche n'est dans aucune expérience (upsell coupé). */
  upsell_selected?: boolean;
  upsell_value?: number;
  upsell_arm?: string;
}
// PurchaseEvent : mêmes trois champs. buildPurchaseEvent : les recopie.
```

`withWizardContext` retire-t-il les clés `undefined` ? Non vérifié. Le constructeur doit donc écrire `...(input.upsell_arm ? { upsell_arm: input.upsell_arm } : {})` pour les trois clés : `z.string().regex().optional()` accepte `undefined`, mais une clé absente garantit un `dataLayer` identique à aujourd'hui quand l'upsell est coupé (règle G1).

## 5. Émission (dans `use-upsell.ts` et `use-wizard-mutations.ts`)

| Événement | Où | Condition |
|---|---|---|
| `upsell_view` | `use-upsell.ts`, observateur posé sur l'encadré | bras non témoin ; 50 % visible pendant 1 s ; une fois par fiche |
| `upsell_select`, `upsell_unselect` | `use-upsell.ts`, sur `change` de la case | à chaque changement ; `toggle_count` compte coches et décoches ensemble |
| `upsell_details_open` | gabarit | première ouverture |
| `purchase` | `use-wizard-mutations.ts:594-614` | `items` vient de `composeCart()` ; `upsell_value` vient de la réponse du serveur, pas du navigateur |

L'émission d'un événement ne remplace jamais l'appel `PATCH /api/checkout/lead/[leadId]/upsell` : la base fait foi (D06), l'événement est un double, soumis au consentement.

Ordre : l'appel `PATCH` part d'abord, l'événement ensuite. Si l'un échoue, l'autre part quand même. Aucun des deux ne retarde la case ni le bouton.

## 6. Compatibilité à la bascule et au retour arrière

| Situation | `upsell_*` | `purchase` avec les 3 clés | `address_completed` |
|---|---|---|---|
| Nouveau serveur, onglet ouvert avant la mise en ligne (ancien code navigateur) | rien n'est émis | clés absentes : accepté | inchangé |
| Nouveau serveur, nouveau navigateur | acceptés, stockés, non relayés | accepté | accepté (aucune clé nouvelle) |
| Retour arrière : ancien serveur, onglet resté sur le nouveau code | rejetés un par un (`unknown_event`), perdus ; le reste du lot passe | accepté (`passthrough`) ; l'ancien `meta.ts` envoie `num_items` = nombre de lignes | accepté |
| `CHECKOUT_UPSELL=off` ou interrupteur de l'admin coupé | rien n'est émis | clés absentes | valeur d'aujourd'hui |

Conséquences :

- Aucune migration, aucun ordre de déploiement imposé pour le suivi.
- Pendant un retour arrière, la mesure par événements a un trou. La mesure en base (`upsell_assignment`) n'en a pas, tant que la route `PATCH` répond ; si elle ne répond plus (ancien serveur : 404), le navigateur abandonne l'appel en silence (G6) et la commande passe. Ce que fait l'ancien serveur d'une ligne `kind: 'upsell'` relève de `07-prix-commande/`.
- Ne jamais ajouter de clé d'upsell à un schéma strict existant (`address_completed`, `address_step_view`, `address_step_abandon`) : un serveur ancien rejetterait l'événement entier. Leçon déjà écrite dans `docs/kit-etape2-accuse/04-developpement.md` §6.
- Renommer un paramètre après la mise en ligne casse les requêtes de mesure : on ajoute, on ne renomme pas.

## 7. Tests ciblés à écrire

| Fichier | Vérifie |
|---|---|
| `src/lib/upsell/tracking-events.test.ts` | chaque constructeur produit un objet accepté par son schéma strict ; bornes (`toggle_count` 0 → 1, durée négative → 0, durée absente → clé absente) |
| `src/lib/tracking/first-party-events.test.ts` (existant, à compléter) | les 4 noms sont dans la liste |
| `src/lib/tracking/client.test.ts` (existant, à compléter) | un `upsell_select` n'entre pas dans le `dataLayer` ; deux coches de suite partent toutes les deux |
| `src/lib/tracking/schemas.test.ts` ou équivalent | une clé en trop sur `upsell_view` est refusée ; `purchase` sans clé d'upsell passe ; `upsell_arm` mal formé sur `purchase` est refusé |
| `src/lib/tracking/providers/meta.test.ts` (existant, à compléter) | voir [valeur-achat-pixels.md](valeur-achat-pixels.md) §4 |

## Non vérifié

- Le comportement exact de `withWizardContext` sur les clés `undefined`.
- L'existence d'un fichier `schemas.test.ts` : le nom du fichier de test est à prendre dans le dépôt.
- `first-party-events.ts`, `schemas.ts` et `event-mapping.ts` diffèrent entre la production et la branche `feat/assistant-vocal` (cartographie, en-tête) : conflit de fusion probable, simple (ajouts de lignes).
