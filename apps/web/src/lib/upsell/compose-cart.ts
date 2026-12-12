/**
 * `composeCart` — le panier affiché et envoyé (UPS-012, D05).
 *
 * Le panier du store reste le panier du serveur, intact. Le choix de la cliente
 * est rangé à part (`UpsellSelection`) ; le panier montré et envoyé est CALCULÉ
 * ici, à chaque rendu, à partir de trois entrées. Même fonction dans le
 * navigateur (`use-upsell.ts`) et sur le serveur (route `PATCH …/upsell`).
 *
 * Garanties (07-prix-commande/compose-cart.md §2) :
 *   - pure : ni horloge, ni réseau, ni store, ni `window` ;
 *   - ne modifie aucune entrée (les entrées peuvent être gelées) ;
 *   - sans ajout, `cart` EST le panier reçu (même référence) ;
 *   - idempotente : une ligne déjà marquée `kind: 'upsell'` est retirée avant
 *     de composer ;
 *   - ne lève jamais : une offre mal formée vaut « pas d'offre ».
 *
 * Prix à deux valeurs (AR28, AR31, CO-05) : la ligne d'upsell prend
 * `unitPriceWithCodeCents` quand `selection.promoCodeApplied` est vrai et que ce
 * prix n'est pas nul, sinon `unitPriceCents`. Un crédit de fidélité ne pose pas
 * `promoCodeApplied`.
 *
 * Ce fichier n'importe que les types de `contracts.ts` et du schéma de panier.
 */
import type { CartItemSnapshot, CartSnapshot } from '@/lib/checkout/schemas/common';

import type {
  ComposeReason,
  ComposedCart,
  UpsellOfferLine,
  UpsellOfferPublic,
  UpsellSelection,
} from './contracts';

const isPositiveInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0;

const isUpsellItem = (item: CartItemSnapshot): boolean => item.kind === 'upsell';

/**
 * Prix unitaire d'une ligne d'offre pour le cas en cours (AR28) : le prix avec
 * code si un code promo est appliqué et si l'offre en porte un, sinon le prix
 * sans code. Seule règle de choix du prix ; le serveur l'applique d'après le
 * code qu'il a réellement validé.
 */
export function upsellUnitPriceCents(
  line: Pick<UpsellOfferLine, 'unitPriceCents' | 'unitPriceWithCodeCents'>,
  promoCodeApplied: boolean,
): number {
  if (promoCodeApplied && line.unitPriceWithCodeCents !== null && line.unitPriceWithCodeCents !== undefined) {
    return line.unitPriceWithCodeCents;
  }
  return line.unitPriceCents;
}

function isWellFormedLine(line: UpsellOfferLine | null | undefined): line is UpsellOfferLine {
  if (line === null || line === undefined || typeof line !== 'object') return false;
  if (typeof line.sku !== 'string' || line.sku === '') return false;
  if (!isPositiveInt(line.quantity) || !isPositiveInt(line.unitPriceCents)) return false;
  const withCode = line.unitPriceWithCodeCents;
  return withCode === null || withCode === undefined || isPositiveInt(withCode);
}

function isWellFormedOffer(offre: UpsellOfferPublic): boolean {
  if (typeof offre.offerId !== 'string' || offre.offerId === '') return false;
  if (typeof offre.crmLabel !== 'string' || offre.crmLabel === '') return false;
  if (!Array.isArray(offre.lines) || offre.lines.length === 0) return false;
  return offre.lines.every(isWellFormedLine);
}

const lineTotal = (item: CartItemSnapshot): number => item.unitPriceCents * item.quantity;
const lineReferenceTotal = (item: CartItemSnapshot): number =>
  (item.compareAtPriceCents ?? item.unitPriceCents) * item.quantity;

/**
 * Le panier sans ses lignes d'upsell. Sans ligne d'upsell : le panier reçu,
 * par identité. Sinon un nouvel objet, dont le total et le total de référence
 * sont ceux d'avant composition (l'inverse exact de ce que `composeCart` pose).
 */
function stripUpsellLines(cart: CartSnapshot): CartSnapshot {
  if (!cart.items.some(isUpsellItem)) return cart;
  const mainItems = cart.items.filter((item) => !isUpsellItem(item));
  const upsellItems = cart.items.filter(isUpsellItem);
  const totalCents = Math.max(0, cart.totalCents - upsellItems.reduce((sum, item) => sum + lineTotal(item), 0));
  const { compareAtTotalCents, ...rest } = cart;
  const stripped: CartSnapshot = { ...rest, items: mainItems, totalCents };
  if (compareAtTotalCents !== undefined) {
    const reference = compareAtTotalCents - upsellItems.reduce((sum, item) => sum + lineReferenceTotal(item), 0);
    if (reference > totalCents) stripped.compareAtTotalCents = reference;
  }
  return stripped;
}

function passthrough(cart: CartSnapshot, reason: ComposeReason): ComposedCart {
  return {
    cart,
    mainSubtotalCents: cart.items.reduce((sum, item) => sum + lineTotal(item), 0),
    upsellCents: 0,
    units: cart.items.reduce((sum, item) => sum + item.quantity, 0),
    upsellApplied: false,
    reason,
  };
}

function whyNothing(
  cart: CartSnapshot,
  selection: UpsellSelection | null,
  offre: UpsellOfferPublic | null,
): ComposeReason | null {
  if (selection === null || selection === undefined) return 'no_selection';
  if (selection.selected !== true) return 'not_selected';
  if (offre === null || offre === undefined || !isWellFormedOffer(offre)) return 'no_offer';
  if (selection.offerId !== offre.offerId) return 'offer_mismatch';
  if (cart.items.length === 0) return 'empty_cart';
  if (String(cart.currency).toUpperCase() !== String(offre.currency).toUpperCase()) return 'currency_mismatch';
  const mainSkus = new Set(cart.items.map((item) => item.sku));
  const required = Array.isArray(offre.mainSkus) ? offre.mainSkus : [];
  if (required.length > 0 && !required.some((sku) => mainSkus.has(sku))) return 'ineligible_cart';
  if (offre.type === 'extra_unit' && !offre.lines.every((line) => mainSkus.has(line.sku))) return 'ineligible_cart';
  return null;
}

/** Prix net payé par kit principal : (principal − remise plafonnée) / quantité, au centime inférieur. */
function mainNetUnitCents(mainSubtotalCents: number, mainUnits: number, creditCents: number): number | null {
  if (mainUnits <= 0) return null;
  const credit = Number.isFinite(creditCents) ? Math.max(0, creditCents) : 0;
  const net = mainSubtotalCents - Math.min(credit, mainSubtotalCents);
  return Math.floor(net / mainUnits);
}

function referenceFor(
  line: UpsellOfferLine,
  priceCents: number,
  mainSubtotalCents: number,
  mainUnits: number,
  creditCents: number,
): number | null {
  const reference =
    line.compareAtSource === 'main_net'
      ? mainNetUnitCents(mainSubtotalCents, mainUnits, creditCents)
      : line.compareAtUnitPriceCents;
  if (reference === null || reference === undefined || !isPositiveInt(reference)) return null;
  return reference > priceCents ? reference : null;
}

function compose(
  panierServeur: CartSnapshot,
  selection: UpsellSelection | null,
  offre: UpsellOfferPublic | null,
): ComposedCart {
  const main = stripUpsellLines(panierServeur);
  const reason = whyNothing(main, selection, offre);
  if (reason !== null || selection === null || offre === null) return passthrough(main, reason ?? 'no_offer');

  const mainSubtotalCents = main.items.reduce((sum, item) => sum + lineTotal(item), 0);
  const mainUnits = main.items.reduce((sum, item) => sum + item.quantity, 0);
  // Remise connue du panier seulement (le serveur la pose sur le panier de la
  // fiche). Absente, la remise en cours est inconnue ici : une ligne `main_net`
  // ne porte alors aucun prix barré, plutôt qu'un prix barré trop haut ; la
  // carte, elle, passe par `resolveUpsellReference` avec le crédit réel.
  const knownDiscount = typeof main.discountCents === 'number' ? main.discountCents : null;

  const upsellItems: CartItemSnapshot[] = offre.lines.map((line) => {
    const unitPriceCents = upsellUnitPriceCents(line, selection.promoCodeApplied === true);
    const item: CartItemSnapshot = {
      sku: line.sku,
      name: offre.crmLabel,
      quantity: line.quantity,
      unitPriceCents,
      kind: 'upsell',
    };
    if (line.variantId !== undefined) item.variantId = line.variantId;
    if (line.priceQuote !== undefined) item.priceQuote = line.priceQuote;
    const reference =
      line.compareAtSource === 'main_net' && knownDiscount === null
        ? null
        : referenceFor(line, unitPriceCents, mainSubtotalCents, mainUnits, knownDiscount ?? 0);
    if (reference !== null) item.compareAtPriceCents = reference;
    return item;
  });

  const upsellCents = upsellItems.reduce((sum, item) => sum + lineTotal(item), 0);
  const totalCents = main.totalCents + upsellCents;
  const { compareAtTotalCents: mainReference, ...rest } = main;
  const cart: CartSnapshot = { ...rest, items: [...main.items, ...upsellItems], totalCents };
  const reference =
    (mainReference ?? main.totalCents) + upsellItems.reduce((sum, item) => sum + lineReferenceTotal(item), 0);
  if (reference > totalCents) cart.compareAtTotalCents = reference;

  return {
    cart,
    mainSubtotalCents,
    upsellCents,
    units: mainUnits + upsellItems.reduce((sum, item) => sum + item.quantity, 0),
    upsellApplied: true,
    reason: null,
  };
}

/**
 * Panier composé : lignes principales du serveur, puis lignes d'upsell si la
 * case est cochée et que l'offre concorde. `panierServeur` nul → `null`.
 * `discountCents` et `couponCode` ne sont jamais posés ici : la remise reste
 * l'affaire des appelants, plafonnée à `mainSubtotalCents` (AR06).
 */
export function composeCart(
  panierServeur: CartSnapshot | null,
  selection: UpsellSelection | null,
  offre: UpsellOfferPublic | null,
): ComposedCart | null {
  if (panierServeur === null || panierServeur === undefined) return null;
  try {
    return compose(panierServeur, selection, offre);
  } catch {
    // Entrée hors contrat (panier ou offre sans la forme attendue) : rien n'est
    // ajouté, le panier reçu ressort tel quel. Ne lève jamais (G-10).
    return {
      cart: panierServeur,
      mainSubtotalCents: 0,
      upsellCents: 0,
      units: 0,
      upsellApplied: false,
      reason: 'no_offer',
    };
  }
}

/**
 * Prix de référence à barrer pour une ligne d'offre (« au lieu de … »), en
 * centimes, ou `null` s'il n'y a rien à barrer (affichage seulement, AR19, AR30).
 *   - `fixed`    : `compareAtUnitPriceCents` de l'offre ;
 *   - `main_net` : prix net que la cliente paie pour un kit principal,
 *     (principal − min(crédit, principal)) / quantité principale, arrondi au
 *     centime inférieur (99 avec le code, 199 sans : CO-04).
 * Rendu seulement s'il est strictement supérieur au prix de l'offre du cas en
 * cours. `creditCents` : remise réellement appliquée (code promo, crédit de
 * fidélité, ou les deux), 0 sans remise.
 *
 * `promoCodeApplied` dit quel prix d'offre comparer. Omis : le prix de la ligne
 * d'upsell de `composed` si elle y est, sinon le prix sans code. La carte non
 * cochée doit donc le passer (`selection.promoCodeApplied`).
 */
export function resolveUpsellReference(
  composed: ComposedCart,
  line: UpsellOfferLine,
  creditCents: number,
  promoCodeApplied?: boolean,
): number | null {
  try {
    if (!isWellFormedLine(line)) return null;
    const mainItems = composed.cart.items.filter((item) => !isUpsellItem(item));
    const mainUnits = mainItems.reduce((sum, item) => sum + item.quantity, 0);
    const composedLine = composed.cart.items.find((item) => isUpsellItem(item) && item.sku === line.sku);
    const priceCents =
      promoCodeApplied !== undefined
        ? upsellUnitPriceCents(line, promoCodeApplied)
        : (composedLine?.unitPriceCents ?? line.unitPriceCents);
    return referenceFor(line, priceCents, composed.mainSubtotalCents, mainUnits, creditCents);
  } catch {
    return null;
  }
}
