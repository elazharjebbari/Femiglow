/**
 * Schemas Zod transverses au wizard checkout (CHA-230).
 *
 * Source de vérité unique des contraintes — partagée entre l'UI et les
 * route handlers. Toutes les chaînes énumérées sont alignées avec :
 *   - les CHECK constraints SQL (cf. drizzle/migrations/0016+0017)
 *   - la taxonomie tracking (cf. lib/tracking/checkout-events.ts)
 */
import { parsePhoneInput } from '@/lib/checkout/helpers/phone-mask';
import { z } from 'zod';

// ─────────────────────────────────────────────────────────────────────────────
// Énumérations partagées
// ─────────────────────────────────────────────────────────────────────────────

export const formModeSchema = z.enum(['wizard_embed', 'wizard_cart', 'legacy_cart']);
export type FormMode = z.infer<typeof formModeSchema>;

export const variantKeySchema = z.enum(['A', 'B', 'control']);
export type VariantKey = z.infer<typeof variantKeySchema>;

export const stepNameSchema = z.enum([
  'cart_review',
  'lead',
  'address',
  'payment',
  'thank_you',
]);
export type StepName = z.infer<typeof stepNameSchema>;

export const paymentMethodSchema = z.enum(['cod', 'bank_transfer', 'card']);
export type PaymentMethod = z.infer<typeof paymentMethodSchema>;

export const shippingModeSchema = z.enum(['standard', 'express', 'pickup']);
export type ShippingMode = z.infer<typeof shippingModeSchema>;

export const sourceSchema = z.enum([
  'chat_widget',
  'wizard_kit',
  'wizard_commander',
  'newsletter',
  'admin',
  'inline',
]);
export type Source = z.infer<typeof sourceSchema>;

/**
 * Langue de saisie / d'interface du wizard (CHA-231).
 *
 * Utilisée pour :
 *   - tracking : segmentation funnel FR vs AR
 *   - serveur : choix de la langue des emails de confirmation
 *   - client : application du dir RTL et du dictionnaire de copy
 *
 * Reste optionnel côté schéma de form_context pour rétro-compat.
 */
export const languageSchema = z.enum(['fr', 'ar']);
export type Language = z.infer<typeof languageSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Téléphone Maroc (E.164)
// ─────────────────────────────────────────────────────────────────────────────
// Format attendu : 9 chiffres après le préfixe +212, commençant par 5/6/7
// (mobile MA). Le format E.164 résultant est `+2125XXXXXXXX` (12 caractères).
// On accepte aussi un format raw plus permissif (formaté +212 6 12 34 56 78
// par l'UI), mais on normalise toujours côté serveur.

export const phoneMaroc9DigitsSchema = z
  .string()
  .regex(/^[5-7]\d{8}$/u, 'Numéro à 9 chiffres après le préfixe +212.');

export const phoneE164MarocSchema = z
  .string()
  .regex(/^\+212[5-7]\d{8}$/u, 'Format E.164 attendu (+212XXXXXXXXX).');

/**
 * Normalise un input téléphone en E.164 marocain, `null` si ce n'est pas un numéro marocain complet.
 * Même lecture que le champ du formulaire (`parsePhoneInput`) : `+212…`, `00212…`, `212…`,
 * `+212 (0)6…`, `06…`, `6…` (9 chiffres), espaces, points, tirets, chiffres arabes.
 */
export function normalizePhoneToE164Maroc(raw: string): string | null {
  const parsed = parsePhoneInput(raw);
  if (parsed.kind !== 'morocco' || !/^0[5-7]\d{8}$/u.test(parsed.value)) return null;
  return `+212${parsed.value.slice(1)}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Email (RFC 5322 simplifié)
// ─────────────────────────────────────────────────────────────────────────────

export const emailSchema = z
  .string()
  .trim()
  .min(3, 'Email trop court.')
  .max(254, 'Email trop long.')
  .email('Adresse email invalide.');

// ─────────────────────────────────────────────────────────────────────────────
// Idempotency key (UUID/ulid lib côté client)
// ─────────────────────────────────────────────────────────────────────────────

export const idempotencyKeySchema = z
  .string()
  .min(8, 'Clé d\'idempotence trop courte.')
  .max(128, 'Clé d\'idempotence trop longue.')
  .regex(/^[a-zA-Z0-9_-]+$/u, 'Clé d\'idempotence invalide.');

// ─────────────────────────────────────────────────────────────────────────────
// Cart item snapshot (côté serveur on revalide les prix)
// ─────────────────────────────────────────────────────────────────────────────

export const cartItemSnapshotSchema = z.object({
  sku: z.string().min(1).max(80),
  name: z.string().min(1).max(200),
  quantity: z.number().int().positive().max(99),
  unitPriceCents: z.number().int().nonnegative(),
  /**
   * Prix régulier avant promotion (centimes). Présent UNIQUEMENT si une
   * promo est active sur l'item (i.e. `unitPriceCents < compareAtPriceCents`).
   * Permet d'afficher le strike-through dans le récap wizard sans hardcoder
   * une valeur côté UI. Source : `product_variants.price_cents` quand
   * `promo_price_cents` est utilisé pour `unitPriceCents`.
   */
  compareAtPriceCents: z.number().int().positive().optional(),
  /**
   * Identifiant du `product_variant` (ex. `pvar_...`). Optionnel pour
   * rétrocompatibilité (les anciennes routes `/api/cart` ne le projetaient
   * pas), mais REQUIS pour brancher le StockIndicator et la réservation
   * atomique à la création de l'order. À terme la projection serveur
   * doit toujours l'inclure.
   */
  variantId: z.string().min(8).max(120).optional(),
  /**
   * Devis signé par le serveur au rendu de /kit (`lib/checkout/price-quote.ts`).
   * La commande facture ce prix s'il est valide ; sinon elle reprice. Opaque
   * pour le client, qui ne peut pas le forger.
   */
  priceQuote: z.string().min(10).max(1000).optional(),
  /**
   * Nature de la ligne (upsell « 2e kit », docs/upsell-duo) : `main` ou
   * `upsell`. Absent = `main` — les paniers d'aujourd'hui ne le portent pas et
   * leur objet analysé ne change pas. Déclaré ici parce que cet objet n'est
   * pas strict : sans cela Zod retirerait le champ en silence et le serveur ne
   * distinguerait plus la ligne d'upsell. Même liste que `UPSELL_LINE_KINDS`
   * (`lib/upsell/contracts.ts`), vérifié par `order.upsell.test.ts`.
   */
  kind: z.enum(['main', 'upsell']).optional(),
});
export type CartItemSnapshot = z.infer<typeof cartItemSnapshotSchema>;

export const cartSnapshotSchema = z.object({
  items: z.array(cartItemSnapshotSchema).min(1, 'Panier vide.').max(20),
  totalCents: z.number().int().nonnegative(),
  /**
   * Somme des `compareAtPriceCents × quantity` (centimes). Undefined si
   * aucun item n'a de promo active. Le wizard cart recap l'utilise pour
   * afficher le prix barré au niveau total sans recalcul côté client.
   * Garantie : `compareAtTotalCents > totalCents` quand défini.
   */
  compareAtTotalCents: z.number().int().positive().optional(),
  /**
   * Remise d'un code promo / crédit appliquée au panier (centimes).
   * `totalCents` reste le total AVANT remise (contrat historique : le récap
   * wizard, l'invariant anti-422 et l'analytics panier s'appuient dessus).
   * Les consommateurs qui doivent annoncer un montant à payer — au premier
   * chef le webhook `cart.abandoned` qui alimente le CRM/Trello — soustraient
   * ce champ. Sans lui, un panier remisé à 99 MAD partait au CRM à 199.
   */
  discountCents: z.number().int().nonnegative().optional(),
  /** Code appliqué, pour que l'opérateur CRM sache d'où vient la remise. */
  couponCode: z.string().trim().max(64).optional(),
  currency: z.string().length(3, 'Devise sur 3 caractères (ex. MAD).'),
});

/** Total réellement dû par la cliente : total panier − remise, plancher 0. */
export function netCartTotalCents(snapshot: {
  totalCents: number;
  discountCents?: number | null;
}): number {
  return Math.max(0, snapshot.totalCents - Math.max(0, snapshot.discountCents ?? 0));
}
export type CartSnapshot = z.infer<typeof cartSnapshotSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Form context (transverse à tous les events / patches)
// ─────────────────────────────────────────────────────────────────────────────

export const formContextSchema = z.object({
  formId: z.string().min(1).max(80),
  formMode: formModeSchema,
  variantKey: variantKeySchema.nullable().optional(),
  source: sourceSchema.optional(),
  /**
   * CHA-231 — Langue de saisie courante du wizard. Optionnel pour rétro-compat
   * (les payloads existants par défaut sont considérés `fr`).
   */
  language: languageSchema.optional(),
});
export type FormContext = z.infer<typeof formContextSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Helpers de réponse erreur (cohérents sur tous les endpoints)
// ─────────────────────────────────────────────────────────────────────────────

export const apiErrorSchema = z.object({
  error: z.string(),
  message: z.string().optional(),
  field: z.string().optional(),
  issues: z
    .array(
      z.object({
        path: z.string(),
        message: z.string(),
      }),
    )
    .optional(),
});
export type ApiError = z.infer<typeof apiErrorSchema>;
