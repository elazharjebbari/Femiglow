# Non-régression : ce qui protège le tunnel existant

L'upsell modifie **55 fichiers existants** ([arborescence.txt](arborescence.txt), lignes `M`). La suite complète ne tourne qu'une fois, à la fin ([strategie-tests.md](strategie-tests.md)). Entre-temps, la protection est celle-ci : **quand une tâche touche un fichier partagé, elle relance les tests existants de ce fichier**. Ils sont déjà dans sa commande `test_cible`.

Tous les chemins ci-dessous ont été **constatés dans l'arbre de travail** (`apps/web`, commit `b51660cb`). Ils sont relatifs à `apps/web/`.

## 1. Fichier touché → tests existants à relancer

### Formulaire de commande

| Fichier modifié | Tâche | Tests existants à relancer |
|---|---|---|
| `src/components/checkout/wizard/steps/AddressStepV2.tsx` | UPS-046 | `src/components/checkout/wizard/steps/AddressStepV2.test.tsx` (49 blocs `it` ou `describe`), `AddressStepV2.ack.test.tsx`, `AddressStepV2.draft.test.tsx`, `src/components/checkout/wizard/StepActionBar.test.tsx` |
| `src/components/checkout/wizard/steps/ThankYouStep.tsx` | UPS-046 | `src/components/checkout/wizard/steps/ThankYouStep.test.tsx`, `ThankYouStep.loyalty.test.tsx` |
| `src/components/checkout/wizard/WizardShell.tsx` | UPS-045 | `src/components/checkout/wizard/WizardCartRecap.test.tsx`, `WizardCartRecap.coupon.test.tsx`, `WizardCartRecap.welcome.test.tsx`, `src/components/sections/KitCommanderSection.sheet.test.tsx` |
| `src/components/sections/KitCommanderSectionBound.tsx`, `KitCommanderSection.tsx` | UPS-047 | `src/components/sections/KitCommanderSection.sheet.test.tsx`, `src/lib/checkout/kit-checkout-config.test.ts`, `src/lib/checkout/kit-checkout-exposure.test.ts` |
| `src/lib/checkout/state/wizard-store.ts` | UPS-009 | `src/lib/checkout/state/wizard-store.test.ts`, `wizard-store.coupon.test.ts`, `wizard-store.loyalty.test.ts`, `wizard-store.purge.test.ts` |
| `src/lib/checkout/state/form-context-sync.ts` | UPS-027 | `src/lib/checkout/state/form-context-sync.test.ts` |
| `src/lib/checkout/state/use-wizard-mutations.ts` | UPS-038 | `src/lib/checkout/state/use-wizard-mutations.test.tsx`, `use-wizard-mutations.tracking-jpid.test.tsx`, `use-applied-coupon.test.tsx`, `src/lib/checkout/client/wizard-client.idempotency.test.ts` |
| `src/lib/checkout/shipping-fee.ts` | UPS-027 | `src/lib/checkout/shipping-fee.test.ts`, `src/components/checkout/wizard/WizardCartRecap.shipping.test.tsx`, `WizardCartRecap.credit.test.tsx` |
| `src/lib/checkout/i18n/dictionary.ts`, `locales/{fr,ar,en}.ts` | UPS-010 | `src/lib/checkout/i18n/dictionary.test.ts` |

`WizardCartRecap.tsx` et `ActionBarTotal.tsx` ne sont **pas** modifiés : ils lisent déjà le total du panier qu'on leur passe (`04-experience-cliente/integration-etape2.md` §2). S'ils devaient l'être, c'est un écart à signaler.

### Commande côté serveur

| Fichier modifié | Tâche | Tests existants à relancer |
|---|---|---|
| `src/lib/checkout/schemas/common.ts`, `order.ts` | UPS-007 | `src/lib/checkout/schemas/lead.draft.test.ts`, `lead.owbs.test.ts`, `src/lib/checkout/repos/__tests__/pure.test.ts` |
| `src/lib/checkout/repos/order-repo.ts` | UPS-028, UPS-029 | `src/lib/checkout/repos/order-duplicate.pglite.integration.test.ts`, `stock-repo.pglite.integration.test.ts`, `src/lib/checkout/repos/__tests__/pure.test.ts`, `src/lib/coupons/pricing-integration.test.ts` |
| `src/app/api/checkout/order/route.ts` | UPS-030 | `src/app/api/checkout/order/__tests__/order-confirmation-volet.unit.test.ts`, `order-confirmation-email.integration.test.ts`, `src/lib/checkout/api/idempotency-middleware.errors.test.ts` |
| `src/lib/checkout/repos/lead-repo.ts` | UPS-033 | `src/app/api/checkout/lead/[leadId]/address/draft/route.test.ts`, `src/app/api/checkout/lead/sync/__tests__/route.test.ts` |
| `src/lib/checkout/api/rate-limit-guard.ts` | UPS-033 | `src/lib/checkout/api/rate-limit-guard.test.ts` |
| `src/lib/checkout/price-quote.ts` (non modifié, mais `offer-quote.ts` suit son modèle) | UPS-013 | `src/lib/checkout/price-quote.test.ts` |

`order-duplicate.pglite.integration.test.ts` est le seul fichier de test existant du tunnel que le plan **modifie** en y ajoutant des cas (P26, P27). Ses cas actuels restent tels quels.

### Webhooks

| Fichier modifié | Tâche | Tests existants à relancer |
|---|---|---|
| `src/lib/webhooks/outbound/sources/from-order.ts` | UPS-043 | `src/lib/webhooks/outbound/__tests__/payload.test.ts`, `dispatcher.test.ts` — **il n'existe aucun test de `from-order.ts` aujourd'hui** : `from-order.upsell.test.ts` doit donc fixer aussi la charge utile sans upsell |
| `src/lib/webhooks/outbound/sources/from-cart-abandon.ts` | UPS-043 | `src/lib/webhooks/outbound/cart-abandon-scanner.test.ts` — pas de test propre non plus |
| `src/lib/webhooks/outbound/sources/from-wizard-step1-abandon.ts` | UPS-043 | `src/lib/webhooks/outbound/sources/from-wizard-step1-abandon.test.ts`, `from-wizard-step1-abandon.city.test.ts`, `src/lib/webhooks/outbound/lead-step1-abandon-scanner.test.ts`, `sources/from-wizard-step2.test.ts` |

### Mesure

| Fichier modifié | Tâche | Tests existants à relancer |
|---|---|---|
| `src/lib/tracking/schemas.ts`, `first-party-events.ts`, `checkout-events.ts` | UPS-008 | `src/lib/tracking/first-party-events.test.ts`, `event-catalog.google-ads.test.ts`, `src/app/api/track/route.analytics-taxonomy.test.ts` |
| `src/lib/tracking/providers/meta.ts` | UPS-044 | `src/lib/tracking/providers/meta.test.ts`, `src/lib/tracking/event-mapper.test.ts` |

### Admin et socle

| Fichier modifié | Tâche | Tests existants à relancer |
|---|---|---|
| `src/components/admin/AdminShell.tsx` | UPS-048 | `src/components/admin/AdminShell.nav.test.tsx`, `AdminShell.test.tsx` |
| `src/lib/admin-config/types.ts`, `schemas.ts`, `defaults.ts` | UPS-011, UPS-048 | `src/lib/admin-config/nav-config.test.ts`, `resolve.nav.test.ts`, `defaults-legal.test.ts` |
| `src/lib/db/queries/leads.ts`, pages `/admin/leads` | UPS-053 | `src/lib/db/queries/leads.test.ts`, `leads.union.test.ts`, `src/lib/admin/leads/journey.test.ts` |
| `src/lib/analytics/queries/checkout.ts`, `CheckoutDashboard.tsx` | UPS-053 | `src/lib/analytics/queries/checkout.test.ts`, `checkout.audit.test.ts`, `src/components/admin/analytics/checkout/CheckoutDashboard.refetch.test.tsx`, `CheckoutFunnelStepper.test.tsx`, `CheckoutKpiGrid.test.tsx` |
| `src/lib/reset/planner.ts` | UPS-027 | `src/lib/reset/planner.test.ts`, `config-schema.test.ts` |
| `src/app/api/cron/tick/route.ts` | UPS-034 | aucun test existant : `route.test.ts` est créé |
| `src/lib/env.ts` | UPS-005 | aucun test propre : `pnpm typecheck` |
| `src/lib/db/schema.ts`, `src/lib/chat/db/schema.ts`, `meta/_journal.json` | UPS-004 | `node scripts/_validate-migrations.mjs` ; `src/lib/checkout/repos/order-duplicate.pglite.integration.test.ts` (crée ses tables depuis le schéma Drizzle) |

## 2. Tests nouveaux qui fixent le comportement d'aujourd'hui

Huit tests `COUPE-*` de [matrice-tests.csv](matrice-tests.csv) comparent « avec le code de l'upsell, service coupé » à « aujourd'hui » :

| Test | Compare |
|---|---|
| `COUPE-01` | `CHECKOUT_UPSELL=off` coupe sans lire la base |
| `COUPE-02` | Corps de commande analysé : même objet |
| `COUPE-03` | Commande en base : mêmes lignes, même total |
| `COUPE-04` | Corps envoyé et événement `purchase` : mêmes objets |
| `COUPE-05` | Arbre rendu de l'étape 2 : identique |
| `COUPE-06` | Coquille et récapitulatif : identiques |
| `COUPE-07` | Remerciement : identique |
| `COUPE-08` | Parcours réel `/kit` et `/ar/kit` : pas de carte, commande d'un kit |

Comment on fixe « aujourd'hui » : le test rend le composant (ou appelle la fonction) sans aucune donnée d'upsell et compare à une valeur de référence **écrite dans le test** (objet attendu, ou liste des rôles et libellés). Pas d'instantané automatique : un instantané se régénère trop facilement.

## 3. Passe ciblée avant la revue (UPS-057)

Une seule commande, sur les dossiers du tunnel. Ce n'est pas la suite complète.

```
pnpm exec vitest run src/components/checkout/wizard src/lib/checkout src/app/api/checkout \
  src/lib/webhooks/outbound src/lib/tracking src/lib/admin-config src/lib/reset src/lib/db/queries \
  src/lib/analytics/queries/checkout.test.ts src/components/admin/AdminShell.test.tsx \
  src/components/admin/AdminShell.nav.test.tsx src/components/sections/KitCommanderSection.sheet.test.tsx
```

## 4. Parcours existants relancés une fois (UPS-059)

| Fichier | Ce qu'il protège |
|---|---|
| `e2e/checkout-step2-v2.spec.ts` | L'étape 2 version V2 |
| `e2e/kit-etape2-accuse.spec.ts` | L'accusé « C'est noté, on vous appelle » |
| `e2e/checkout-wizard-kit.spec.ts` | Le formulaire de `/kit` de bout en bout |

Existent aussi, non relancés par défaut : `e2e/kit-commander-sheet.spec.ts`, `e2e/kit-coupon-credit.spec.ts`, `e2e/kit-bugs-graves.spec.ts`, `e2e/kit-ma-ville.spec.ts`, `e2e/wizard-kit.spec.ts`, `e2e/coupon-checkout.spec.ts`, `e2e/mobile-focus-guard.spec.ts`. À ajouter à UPS-059 si la revue relève un doute sur le panneau, le code promo ou le focus mobile.

## 5. Échecs déjà connus

Relevés le 19/11/2026 par le dossier de l'assistant vocal, sur la même base `b51660cb` ; **non relancés pour ce dossier** : 21 tests en échec dans 5 fichiers (analyses d'audience, `kit-page-locale`, `rituel-locale`, `event-catalog.checkout`), et 4 erreurs non rattrapées de `src/components/checkout/wizard/steps/AddressStep.tracking.test.tsx`.

- Ce dernier fichier est dans le dossier `steps/` : la passe du §3 le rencontrera. Ses erreurs ne sont pas une régression de l'upsell.
- Règle : **aucun nouvel échec**. Tout échec hors de cette liste, à UPS-059, se rejoue seul sur `b51660cb` avant d'être attribué.

## 6. Ce qui n'est protégé par aucun test existant

| Zone | Constat | Parade |
|---|---|---|
| `from-order.ts`, `from-cart-abandon.ts` | Aucun test propre | Les tests créés par UPS-043 fixent d'abord la charge utile actuelle |
| `src/app/api/checkout/order/route.ts` | Deux tests, sur l'e-mail de confirmation seulement | `order-upsell.unit.test.ts` (UPS-030) inclut un cas sans upsell |
| `src/app/api/cron/tick/route.ts` | Aucun test | `route.test.ts` (UPS-034) |
| `KitCommanderSectionBound.tsx` | Composant serveur, non testé par Vitest | Parcours Playwright ; test de la prop dans `KitCommanderSection.upsell.test.tsx` |
| `src/lib/checkout/repos/lead-repo.ts` | Pas de test propre trouvé | `lead-upsell.pglite.integration.test.ts` (UPS-033) inclut un renvoi de l'étape 1 sans upsell |

## 7. Non vérifié

- Aucun de ces tests n'a été lancé : `apps/web/node_modules` n'existe pas dans cet arbre. Leur existence est constatée, pas leur état.
- Le nombre de cas de `AddressStepV2.test.tsx` (49) est un comptage des lignes `it(` et `describe(`, pas un résultat d'exécution.
