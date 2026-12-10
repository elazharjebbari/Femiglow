import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('@/lib/checkout/shipping-config', () => ({
  getShippingConfig: vi.fn(),
}));
vi.mock('@/lib/db/queries/delivery-cities', () => ({
  searchDeliveryCities: vi.fn(),
}));

import { getShippingConfig } from '@/lib/checkout/shipping-config';
import { searchDeliveryCities } from '@/lib/db/queries/delivery-cities';
import {
  DEFAULT_DELIVERY_PRICE_MAD,
  checkoutReferenceCents,
  checkoutTotalCents,
  matchesCityExactly,
  shippingCentsFromPrice,
} from './shipping-fee';
import { resolveShippingCents } from './shipping-fee-server';

const casablanca = {
  nameFr: 'Casablanca',
  nameAr: 'الدار البيضاء',
  slug: 'casablanca',
  aliases: ['casa'],
  deliveryPriceMad: 19,
};
const casablancaAnfa = { ...casablanca, nameFr: 'Casablanca Anfa', slug: 'casablanca-anfa', aliases: [], deliveryPriceMad: 29 };

describe('shippingCentsFromPrice', () => {
  it('convertit le tarif de la ville en centimes', () => {
    expect(shippingCentsFromPrice(35, false)).toBe(3500);
  });
  it('ville inconnue → tarif par défaut (le plus haut)', () => {
    expect(shippingCentsFromPrice(null, false)).toBe(DEFAULT_DELIVERY_PRICE_MAD * 100);
  });
  it('flag freeShipping → 0', () => {
    expect(shippingCentsFromPrice(35, true)).toBe(0);
  });
});

describe('matchesCityExactly', () => {
  it('accepte nom FR, AR, slug et alias, sans casse', () => {
    expect(matchesCityExactly(casablanca, ' casablanca ')).toBe(true);
    expect(matchesCityExactly(casablanca, 'الدار البيضاء')).toBe(true);
    expect(matchesCityExactly(casablanca, 'CASA')).toBe(true);
    expect(matchesCityExactly(casablanca, 'casab')).toBe(false);
  });
});

describe('resolveShippingCents', () => {
  beforeEach(() => {
    vi.mocked(getShippingConfig).mockResolvedValue({ freeShipping: false });
  });

  it('prend le tarif de la ville qui correspond exactement, pas du 1er préfixe', async () => {
    vi.mocked(searchDeliveryCities).mockResolvedValue([casablancaAnfa, casablanca] as never);
    await expect(resolveShippingCents('Casablanca')).resolves.toBe(1900);
  });

  it('ville saisie en frappe libre non reconnue → tarif par défaut', async () => {
    vi.mocked(searchDeliveryCities).mockResolvedValue([casablancaAnfa] as never);
    await expect(resolveShippingCents('Casab')).resolves.toBe(DEFAULT_DELIVERY_PRICE_MAD * 100);
  });

  it('livraison offerte (flag admin) → 0 sans lookup', async () => {
    vi.mocked(getShippingConfig).mockResolvedValue({ freeShipping: true });
    vi.mocked(searchDeliveryCities).mockClear();
    await expect(resolveShippingCents('Rabat')).resolves.toBe(0);
    expect(searchDeliveryCities).not.toHaveBeenCalled();
  });
});

describe('checkoutTotalCents', () => {
  it.each([19, 29, 35, 39, 45])('panier 199 MAD, frais %i MAD', (mad) => {
    expect(
      checkoutTotalCents({
        cartTotalCents: 19900,
        creditCents: 0,
        shippingCents: shippingCentsFromPrice(mad, false),
      }),
    ).toBe(19900 + mad * 100);
  });

  it('ville hors catalogue : 45 MAD, comme le serveur', () => {
    expect(
      checkoutTotalCents({
        cartTotalCents: 9900,
        creditCents: 0,
        shippingCents: shippingCentsFromPrice(null, false),
      }),
    ).toBe(9900 + DEFAULT_DELIVERY_PRICE_MAD * 100);
  });

  it('livraison offerte : aucun frais', () => {
    expect(
      checkoutTotalCents({
        cartTotalCents: 19900,
        creditCents: 0,
        shippingCents: shippingCentsFromPrice(35, true),
      }),
    ).toBe(19900);
  });

  it('remise GLOW99 : déduite du produit, pas des frais', () => {
    expect(
      checkoutTotalCents({
        cartTotalCents: 19900,
        creditCents: 9000,
        shippingCents: shippingCentsFromPrice(35, false),
      }),
    ).toBe(10900 + 3500);
  });

  it('crédit supérieur au panier : plafonné, les frais restent dus', () => {
    expect(
      checkoutTotalCents({ cartTotalCents: 9900, creditCents: 50000, shippingCents: 3500 }),
    ).toBe(3500);
  });
});

describe('checkoutReferenceCents', () => {
  const base = { cartTotalCents: 19900, compareAtTotalCents: 28900, shippingCents: 3500 };

  it('avec un code : l’écart barré égale exactement la remise', () => {
    const reference = checkoutReferenceCents({ ...base, creditCents: 10000 });
    const total = checkoutTotalCents({
      cartTotalCents: 19900,
      creditCents: 10000,
      shippingCents: 3500,
    });
    expect(reference).toBe(23400);
    expect(reference! - total).toBe(10000);
  });

  it('sans code : prix de référence du produit, frais compris', () => {
    expect(checkoutReferenceCents({ ...base, creditCents: 0 })).toBe(32400);
  });

  it('sans code ni prix de référence : rien à barrer', () => {
    expect(
      checkoutReferenceCents({ cartTotalCents: 19900, creditCents: 0, shippingCents: 3500 }),
    ).toBeNull();
    expect(
      checkoutReferenceCents({
        cartTotalCents: 19900,
        compareAtTotalCents: 19900,
        creditCents: 0,
        shippingCents: 0,
      }),
    ).toBeNull();
  });
});

// Upsell « 2e kit » (UPS-027, AR06) : la remise est plafonnée aux lignes principales.
describe('creditBaseCents — plafond de la remise aux lignes principales', () => {
  const appels = [
    { cartTotalCents: 19900, creditCents: 0, shippingCents: 3500 },
    { cartTotalCents: 19900, creditCents: 10000, shippingCents: 3500 },
    { cartTotalCents: 9900, creditCents: 50000, shippingCents: 3500 },
    { cartTotalCents: 19900, creditCents: 9000, shippingCents: 0 },
    { cartTotalCents: 0, creditCents: 5000, shippingCents: 4500 },
  ];

  it.each(appels)('absent : même résultat qu’avec le total du panier pour base (%o)', (appel) => {
    const explicite = { ...appel, creditBaseCents: appel.cartTotalCents };
    expect(checkoutTotalCents(appel)).toBe(checkoutTotalCents(explicite));
    // Panier vide : sans le paramètre, le prix barré garde son comportement d'avant
    // (il ne regarde que `creditCents`) ; avec, une remise nulle ne barre rien.
    if (appel.cartTotalCents > 0) {
      expect(checkoutReferenceCents(appel)).toBe(checkoutReferenceCents(explicite));
    }
    // Formule d'avant l'upsell, recopiée : le résultat d'aujourd'hui ne bouge pas.
    const credit = Math.max(0, Math.min(appel.creditCents, appel.cartTotalCents));
    expect(checkoutTotalCents(appel)).toBe(appel.cartTotalCents - credit + appel.shippingCents);
  });

  it('cas P09 : crédit 250 MAD, kit 199 + 2e kit 99 → plafonné au kit, 134 MAD à payer', () => {
    const appel = { cartTotalCents: 29800, creditCents: 25000, shippingCents: 3500 };
    expect(checkoutTotalCents({ ...appel, creditBaseCents: 19900 })).toBe(13400);
    // Sans le paramètre, le plafond d'aujourd'hui (toutes les lignes) donnerait 48 + 35.
    expect(checkoutTotalCents(appel)).toBe(4800 + 3500);
  });

  it('GLOW99 et 2e kit à 59 MAD : 99 + 59 + frais', () => {
    expect(
      checkoutTotalCents({
        cartTotalCents: 19900 + 5900,
        creditCents: 10000,
        shippingCents: 3500,
        creditBaseCents: 19900,
      }),
    ).toBe(15800 + 3500);
  });

  it('base supérieure au panier ou négative : bornée, jamais de total négatif', () => {
    expect(
      checkoutTotalCents({ cartTotalCents: 9900, creditCents: 50000, shippingCents: 3500, creditBaseCents: 99999 }),
    ).toBe(3500);
    expect(
      checkoutTotalCents({ cartTotalCents: 9900, creditCents: 5000, shippingCents: 3500, creditBaseCents: -1 }),
    ).toBe(9900 + 3500);
  });

  it('prix barré : l’écart égale la remise réellement appliquée', () => {
    const appel = { cartTotalCents: 29800, creditCents: 25000, shippingCents: 3500, creditBaseCents: 19900 };
    const reference = checkoutReferenceCents(appel);
    expect(reference).toBe(29800 + 3500);
    expect(reference! - checkoutTotalCents(appel)).toBe(19900);
  });

  it('prix barré : une remise ramenée à zéro par le plafond ne barre rien', () => {
    expect(
      checkoutReferenceCents({ cartTotalCents: 9900, creditCents: 5000, shippingCents: 3500, creditBaseCents: 0 }),
    ).toBeNull();
    expect(
      checkoutReferenceCents({
        cartTotalCents: 9900,
        compareAtTotalCents: 19900,
        creditCents: 5000,
        shippingCents: 3500,
        creditBaseCents: 0,
      }),
    ).toBe(19900 + 3500);
  });
});

describe('withoutCodeTotalCents — prix barré avec le 2e kit et un code promo', () => {
  // GLOW99 : kit 199 − 100, 2e kit à 59 (99 sans code), 20 MAD de frais.
  const withCode = { cartTotalCents: 25800, creditCents: 10000, shippingCents: 2000, creditBaseCents: 19900 };

  it('barré = ce qu’elle paierait sans code : 199 + 99 + 20 = 318 MAD, pour 178 MAD à payer', () => {
    expect(checkoutTotalCents(withCode)).toBe(17800);
    expect(checkoutReferenceCents({ ...withCode, withoutCodeTotalCents: 29800 })).toBe(31800);
  });

  it('sans ce total : comme avant, le total sans la remise', () => {
    expect(checkoutReferenceCents(withCode)).toBe(27800);
  });

  it('sans 2e kit : rien ne change, avec ou sans le paramètre', () => {
    const oneKit = { cartTotalCents: 19900, creditCents: 10000, shippingCents: 2000 };
    expect(checkoutReferenceCents(oneKit)).toBe(21900);
    expect(checkoutReferenceCents({ ...oneKit, withoutCodeTotalCents: 19900 })).toBe(21900);
  });

  it('un total « sans code » plus petit que le panier est ignoré', () => {
    expect(checkoutReferenceCents({ ...withCode, withoutCodeTotalCents: 100 })).toBe(27800);
  });

  it('sans remise appliquée : le paramètre ne barre rien à lui seul', () => {
    expect(
      checkoutReferenceCents({ cartTotalCents: 29800, creditCents: 0, shippingCents: 2000, withoutCodeTotalCents: 29800 }),
    ).toBeNull();
  });

  it('crédit de fidélité et 2e kit à 99 : le total sans code est le panier, barré inchangé', () => {
    expect(
      checkoutReferenceCents({
        cartTotalCents: 29800,
        creditCents: 2000,
        shippingCents: 2000,
        creditBaseCents: 19900,
        withoutCodeTotalCents: 29800,
      }),
    ).toBe(31800);
  });
});
