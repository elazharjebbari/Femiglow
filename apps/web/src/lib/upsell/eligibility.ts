/**
 * Éligibilité d'une offre d'upsell pour une fiche (UPS-013).
 *
 * « L'offre est-elle servie à cette fiche ? » — langue, appareil, présence
 * d'un code promo, ville, SKU du panier principal, stock. Fonction PURE : tout
 * lui est passé en argument, y compris l'état du stock (lu par l'appelant avec
 * la même lecture que l'indicateur de stock). Ni base, ni horloge, ni réseau.
 * Ne lève jamais.
 *
 * Conditions (06-donnees/schema.md §3.2) : une clé absente ou une liste vide
 * veut dire « pas de condition ». Pour `extra_unit`, la condition implicite est
 * « le panier contient le SKU de la ligne d'offre ».
 *
 * Stock (07-prix-commande/stock.md §4, AR10) : l'offre n'est pas servie quand
 * la variante de l'offre a `sell_when_out` faux ET `available − reserved`
 * inférieur à la quantité principale du même SKU plus la quantité de l'offre.
 * Une variante sans ligne de stock ne peut pas être réservée : non servie.
 */
import {
  upsellEligibilitySchema,
  type UpsellDevice,
  type UpsellLocale,
  type UpsellOfferType,
  type UpsellUnavailableReason,
} from './contracts';

/** État du stock d'une variante, tel que `product_stock` le porte. */
export interface UpsellStockState {
  available: number;
  reserved: number;
  sellWhenOut: boolean;
}

export interface UpsellEligibilityOffer {
  type: UpsellOfferType;
  lines: ReadonlyArray<{ sku: string; quantity: number }>;
  /** `upsell_offer.eligibility` tel que lu en base (validé ici) ; nul ou absent = aucune condition. */
  eligibility?: unknown;
}

export interface UpsellEligibilityContext {
  locale: UpsellLocale;
  /** Appareil de la fiche ; nul = inconnu (refusé si l'offre pose une condition d'appareil). */
  device: UpsellDevice | null;
  /** Un code promo valide est appliqué (saisi ou venu du lien : AR31). Un crédit de fidélité : faux. */
  promoCodeApplied: boolean;
  /**
   * Ville de la fiche. `undefined` : pas encore connue, la condition de ville
   * n'est pas évaluée (elle le sera quand la ville sera choisie). `null` : ville
   * hors catalogue — refusée par `include`, admise par `exclude`.
   */
  citySlug?: string | null;
  /** Lignes du panier ; les lignes `kind: 'upsell'` sont ignorées. */
  cartItems: ReadonlyArray<{ sku: string; quantity: number; kind?: 'main' | 'upsell' }>;
  /** État du stock par SKU de ligne d'offre. Clé absente ou nulle : pas de ligne de stock. */
  stock: Readonly<Record<string, UpsellStockState | null | undefined>>;
}

/** Condition qui a écarté l'offre. */
export type UpsellEligibilityCondition =
  | 'eligibility_invalid'
  | 'offer_lines'
  | 'locale'
  | 'device'
  | 'coupon'
  | 'city'
  | 'main_sku'
  | 'stock';

export type UpsellEligibilityResult =
  | { eligible: true; reason: null; condition: null }
  | {
      eligible: false;
      /** `details.reason` de 409 `upsell_unavailable` : `stock` ou `not_eligible`. */
      reason: Extract<UpsellUnavailableReason, 'not_eligible' | 'stock'>;
      condition: UpsellEligibilityCondition;
    };

const refuse = (condition: UpsellEligibilityCondition): UpsellEligibilityResult => ({
  eligible: false,
  reason: condition === 'stock' ? 'stock' : 'not_eligible',
  condition,
});

const isPositiveInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0;

function evaluate(offer: UpsellEligibilityOffer, context: UpsellEligibilityContext): UpsellEligibilityResult {
  const parsed = upsellEligibilitySchema.safeParse(offer.eligibility ?? {});
  if (!parsed.success) return refuse('eligibility_invalid');
  const rules = parsed.data;

  if (!Array.isArray(offer.lines) || offer.lines.length === 0) return refuse('offer_lines');
  if (!offer.lines.every((line) => typeof line?.sku === 'string' && line.sku !== '' && isPositiveInt(line.quantity))) {
    return refuse('offer_lines');
  }

  // CO-14 : une fiche affichée en anglais lit les textes français (périmètre v1,
  // comme à l'envoi de la commande) ; pour la condition de langue, `en` vaut `fr`.
  if (rules.locales.length > 0) {
    const localeOk =
      rules.locales.includes(context.locale) || (context.locale === 'en' && rules.locales.includes('fr'));
    if (!localeOk) return refuse('locale');
  }

  if (rules.devices.length > 0 && (context.device === null || !rules.devices.includes(context.device))) {
    return refuse('device');
  }

  if (rules.coupon === 'with' && !context.promoCodeApplied) return refuse('coupon');
  if (rules.coupon === 'without' && context.promoCodeApplied) return refuse('coupon');

  if (rules.cities.mode !== 'all' && rules.cities.slugs.length > 0 && context.citySlug !== undefined) {
    const listed = context.citySlug !== null && rules.cities.slugs.includes(context.citySlug);
    if (rules.cities.mode === 'include' && !listed) return refuse('city');
    if (rules.cities.mode === 'exclude' && listed) return refuse('city');
  }

  const mainQuantityBySku = new Map<string, number>();
  for (const item of context.cartItems) {
    if (item.kind === 'upsell') continue;
    mainQuantityBySku.set(item.sku, (mainQuantityBySku.get(item.sku) ?? 0) + item.quantity);
  }
  if (mainQuantityBySku.size === 0) return refuse('main_sku');
  if (rules.mainSkus.length > 0 && !rules.mainSkus.some((sku) => mainQuantityBySku.has(sku))) return refuse('main_sku');
  if (offer.type === 'extra_unit' && !offer.lines.every((line) => mainQuantityBySku.has(line.sku))) {
    return refuse('main_sku');
  }

  const offerQuantityBySku = new Map<string, number>();
  for (const line of offer.lines) {
    offerQuantityBySku.set(line.sku, (offerQuantityBySku.get(line.sku) ?? 0) + line.quantity);
  }
  for (const [sku, offerQuantity] of offerQuantityBySku) {
    const state = context.stock[sku];
    if (state === null || state === undefined) return refuse('stock');
    if (state.sellWhenOut === true) continue;
    const sellable = state.available - state.reserved;
    const needed = (mainQuantityBySku.get(sku) ?? 0) + offerQuantity;
    if (!Number.isFinite(sellable) || sellable < needed) return refuse('stock');
  }

  return { eligible: true, reason: null, condition: null };
}

/** L'offre est-elle servie à cette fiche ? Dit pourquoi quand elle ne l'est pas. */
export function checkUpsellEligibility(
  offer: UpsellEligibilityOffer,
  context: UpsellEligibilityContext,
): UpsellEligibilityResult {
  try {
    return evaluate(offer, context);
  } catch {
    // Entrée hors contrat : l'offre n'est pas servie, le formulaire reste celui d'aujourd'hui.
    return refuse('eligibility_invalid');
  }
}
