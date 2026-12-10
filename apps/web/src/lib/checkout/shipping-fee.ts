/**
 * Frais de livraison payants, au tarif de la ville (`delivery_cities`).
 *
 * Règle unique partagée client / serveur :
 *  - flag admin `freeShipping` actif → 0 ;
 *  - ville reconnue (correspondance exacte nom FR / AR / slug / alias, la même
 *    que `CityAutocomplete.exactMatch`) → `delivery_price_mad` ;
 *  - ville inconnue (frappe libre) → `DEFAULT_DELIVERY_PRICE_MAD`, le tarif le
 *    plus haut du catalogue, pour ne jamais facturer moins que le transporteur.
 *
 * Le serveur reste autoritaire : la commande ajoute SES frais au total produit
 * (`resolveShippingCents`, dans `shipping-fee-server.ts`).
 */
import type { DeliveryCity } from '@/lib/db/queries/delivery-cities';

export const DEFAULT_DELIVERY_PRICE_MAD = 45;

export function shippingCentsFromPrice(
  priceMad: number | null | undefined,
  freeShipping: boolean,
): number {
  if (freeShipping) return 0;
  const mad = typeof priceMad === 'number' && priceMad >= 0 ? priceMad : DEFAULT_DELIVERY_PRICE_MAD;
  return Math.round(mad * 100);
}

/**
 * Base du plafond de la remise. Sans `creditBaseCents` : le total du panier,
 * comme avant l'upsell. Avec : le total des lignes principales (AR06), borné
 * au total du panier — une ligne d'upsell n'est jamais payée par un code.
 */
function creditCapCents(cartTotalCents: number, creditBaseCents: number | undefined): number {
  if (creditBaseCents === undefined) return cartTotalCents;
  return Math.max(0, Math.min(creditBaseCents, cartTotalCents));
}

/**
 * Total payé à la réception : mêmes opérations que le serveur, qui plafonne le
 * crédit au total produit puis ajoute ses frais.
 *
 * `creditBaseCents` (facultatif, upsell « 2e kit ») : total des lignes
 * principales. Absent, le crédit est plafonné à `cartTotalCents`.
 */
export function checkoutTotalCents({
  cartTotalCents,
  creditCents,
  shippingCents,
  creditBaseCents,
}: {
  cartTotalCents: number;
  creditCents: number;
  shippingCents: number;
  creditBaseCents?: number;
}): number {
  const cap = creditCapCents(cartTotalCents, creditBaseCents);
  const credit = Math.max(0, Math.min(creditCents, cap));
  return cartTotalCents - credit + Math.max(0, shippingCents);
}

/**
 * Prix barré du total : ce que la cliente paierait sans la remise, frais
 * compris, pour que l'écart affiché soit exactement la remise annoncée. Sans
 * code, le prix de référence du produit (`compareAtTotalCents`). `null` : rien
 * à barrer.
 *
 * `creditBaseCents` (facultatif) : même plafond que `checkoutTotalCents`. Une
 * remise que le plafond ramène à zéro ne barre rien.
 *
 * `withoutCodeTotalCents` (facultatif, upsell « 2e kit ») : total du panier
 * que la cliente paierait SANS son code promo, hors livraison. Avec un code,
 * le 2e kit lui-même est moins cher (59 au lieu de 99, AR28) : le prix barré
 * est alors ce total-là (199 + 99 + frais), pas seulement « le total sans la
 * remise ». Absent, ou pas plus grand que le panier : comme avant.
 */
export function checkoutReferenceCents({
  cartTotalCents,
  compareAtTotalCents,
  creditCents,
  shippingCents,
  creditBaseCents,
  withoutCodeTotalCents,
}: {
  cartTotalCents: number;
  compareAtTotalCents?: number;
  creditCents: number;
  shippingCents: number;
  creditBaseCents?: number;
  withoutCodeTotalCents?: number;
}): number | null {
  const shipping = Math.max(0, shippingCents);
  const appliedCredit =
    creditBaseCents === undefined
      ? creditCents
      : Math.min(creditCents, creditCapCents(cartTotalCents, creditBaseCents));
  if (appliedCredit > 0) {
    const withoutCode =
      withoutCodeTotalCents !== undefined && withoutCodeTotalCents > cartTotalCents
        ? withoutCodeTotalCents
        : cartTotalCents;
    return withoutCode + shipping;
  }
  if (compareAtTotalCents !== undefined && compareAtTotalCents > cartTotalCents) {
    return compareAtTotalCents + shipping;
  }
  return null;
}

export function matchesCityExactly(
  city: Pick<DeliveryCity, 'nameFr' | 'nameAr' | 'slug' | 'aliases'>,
  input: string,
): boolean {
  const normalized = input.trim().toLocaleLowerCase();
  if (!normalized) return false;
  return [city.nameFr, city.nameAr ?? '', city.slug, ...city.aliases].some(
    (candidate) => candidate.trim().toLocaleLowerCase() === normalized,
  );
}
