// @vitest-environment node
/**
 * Éligibilité de l'offre (UPS-013) — DEVIS-03 (chaque condition, liste vide =
 * pas de condition) et DEVIS-04 (stock épuisé et sell_when_out faux).
 */
import { describe, expect, it } from 'vitest';

import { UPSELL_TEST_SKU } from '@/test/factories/upsell.factory';

import { loadUpsellExamples } from './__fixtures__';
import {
  checkUpsellEligibility,
  type UpsellEligibilityContext,
  type UpsellEligibilityOffer,
  type UpsellStockState,
} from './eligibility';

const stock = (overrides: Partial<UpsellStockState> = {}): UpsellStockState => ({
  available: 500,
  reserved: 0,
  sellWhenOut: true,
  ...overrides,
});

const offre = (eligibility: unknown = {}, overrides: Partial<UpsellEligibilityOffer> = {}): UpsellEligibilityOffer => ({
  type: 'extra_unit',
  lines: [{ sku: UPSELL_TEST_SKU, quantity: 1 }],
  eligibility,
  ...overrides,
});

const fiche = (overrides: Partial<UpsellEligibilityContext> = {}): UpsellEligibilityContext => ({
  locale: 'fr',
  device: 'mobile',
  promoCodeApplied: false,
  citySlug: 'casablanca',
  cartItems: [{ sku: UPSELL_TEST_SKU, quantity: 1 }],
  stock: { [UPSELL_TEST_SKU]: stock() },
  ...overrides,
});

const OUI = { eligible: true, reason: null, condition: null };
const non = (condition: string, reason = 'not_eligible') => ({ eligible: false, reason, condition });

describe('checkUpsellEligibility — conditions de l\'offre', () => {
  it('aucune condition (objet vide, nul, absent) : servie', () => {
    expect(checkUpsellEligibility(offre({}), fiche())).toEqual(OUI);
    expect(checkUpsellEligibility(offre(null), fiche())).toEqual(OUI);
    expect(checkUpsellEligibility(offre(undefined), fiche())).toEqual(OUI);
  });

  it('listes vides = pas de condition', () => {
    const vide = { locales: [], devices: [], coupon: 'any', cities: { mode: 'include', slugs: [] }, mainSkus: [] };
    expect(checkUpsellEligibility(offre(vide), fiche({ locale: 'en', device: null, citySlug: null }))).toEqual(OUI);
  });

  it('l\'offre du jeu d\'exemple est servie en français, en arabe, et en anglais (CO-14 : en vaut fr)', () => {
    const exemple = loadUpsellExamples().upsell_offer;
    const o: UpsellEligibilityOffer = { type: exemple.type, lines: exemple.lines, eligibility: exemple.eligibility };
    expect(checkUpsellEligibility(o, fiche({ locale: 'fr' }))).toEqual(OUI);
    expect(checkUpsellEligibility(o, fiche({ locale: 'ar' }))).toEqual(OUI);
    expect(checkUpsellEligibility(o, fiche({ locale: 'en' }))).toEqual(OUI);
  });

  it('langue', () => {
    const o = offre({ locales: ['ar'] });
    expect(checkUpsellEligibility(o, fiche({ locale: 'ar' }))).toEqual(OUI);
    expect(checkUpsellEligibility(o, fiche({ locale: 'fr' }))).toEqual(non('locale'));
  });

  it('langue : une fiche en anglais suit la condition du français (CO-14)', () => {
    expect(checkUpsellEligibility(offre({ locales: ['fr'] }), fiche({ locale: 'en' }))).toEqual(OUI);
    expect(checkUpsellEligibility(offre({ locales: ['en'] }), fiche({ locale: 'en' }))).toEqual(OUI);
    // Offre réservée à l'arabe : l'anglais est refusé, comme le français.
    expect(checkUpsellEligibility(offre({ locales: ['ar'] }), fiche({ locale: 'en' }))).toEqual(non('locale'));
    // L'inverse n'est pas vrai : une offre réservée à l'anglais n'est pas servie en français.
    expect(checkUpsellEligibility(offre({ locales: ['en'] }), fiche({ locale: 'fr' }))).toEqual(non('locale'));
  });

  it('appareil ; appareil inconnu refusé seulement si l\'offre pose la condition', () => {
    const o = offre({ devices: ['mobile', 'tablet'] });
    expect(checkUpsellEligibility(o, fiche({ device: 'mobile' }))).toEqual(OUI);
    expect(checkUpsellEligibility(o, fiche({ device: 'desktop' }))).toEqual(non('device'));
    expect(checkUpsellEligibility(o, fiche({ device: null }))).toEqual(non('device'));
    expect(checkUpsellEligibility(offre({}), fiche({ device: null }))).toEqual(OUI);
  });

  it('code promo : any, with, without', () => {
    for (const promoCodeApplied of [true, false]) {
      expect(checkUpsellEligibility(offre({ coupon: 'any' }), fiche({ promoCodeApplied }))).toEqual(OUI);
    }
    expect(checkUpsellEligibility(offre({ coupon: 'with' }), fiche({ promoCodeApplied: true }))).toEqual(OUI);
    expect(checkUpsellEligibility(offre({ coupon: 'with' }), fiche({ promoCodeApplied: false }))).toEqual(non('coupon'));
    expect(checkUpsellEligibility(offre({ coupon: 'without' }), fiche({ promoCodeApplied: false }))).toEqual(OUI);
    expect(checkUpsellEligibility(offre({ coupon: 'without' }), fiche({ promoCodeApplied: true }))).toEqual(non('coupon'));
  });

  it('ville : include, exclude, all', () => {
    const inclure = offre({ cities: { mode: 'include', slugs: ['casablanca', 'rabat'] } });
    expect(checkUpsellEligibility(inclure, fiche({ citySlug: 'rabat' }))).toEqual(OUI);
    expect(checkUpsellEligibility(inclure, fiche({ citySlug: 'agadir' }))).toEqual(non('city'));
    expect(checkUpsellEligibility(inclure, fiche({ citySlug: null }))).toEqual(non('city'));

    const exclure = offre({ cities: { mode: 'exclude', slugs: ['dakhla'] } });
    expect(checkUpsellEligibility(exclure, fiche({ citySlug: 'dakhla' }))).toEqual(non('city'));
    expect(checkUpsellEligibility(exclure, fiche({ citySlug: 'rabat' }))).toEqual(OUI);
    expect(checkUpsellEligibility(exclure, fiche({ citySlug: null }))).toEqual(OUI);

    const toutes = offre({ cities: { mode: 'all', slugs: ['dakhla'] } });
    expect(checkUpsellEligibility(toutes, fiche({ citySlug: 'dakhla' }))).toEqual(OUI);
  });

  it('ville pas encore connue (undefined) : la condition de ville n\'est pas évaluée', () => {
    const inclure = offre({ cities: { mode: 'include', slugs: ['casablanca'] } });
    expect(checkUpsellEligibility(inclure, fiche({ citySlug: undefined }))).toEqual(OUI);
  });

  it('SKU du panier : mainSkus', () => {
    const autre: UpsellEligibilityOffer = {
      type: 'other_product',
      lines: [{ sku: 'FEMI-SERUM-30', quantity: 1 }],
      eligibility: { mainSkus: [UPSELL_TEST_SKU] },
    };
    const contexte = fiche({ stock: { 'FEMI-SERUM-30': stock() } });
    expect(checkUpsellEligibility(autre, contexte)).toEqual(OUI);
    expect(
      checkUpsellEligibility(autre, { ...contexte, cartItems: [{ sku: 'AUTRE-SKU', quantity: 1 }] }),
    ).toEqual(non('main_sku'));
  });

  it('unité supplémentaire : le panier doit contenir le SKU de la ligne d\'offre', () => {
    const contexte = fiche({ cartItems: [{ sku: 'AUTRE-SKU', quantity: 1 }] });
    expect(checkUpsellEligibility(offre({}), contexte)).toEqual(non('main_sku'));
    const autreProduit = offre({}, { type: 'other_product' });
    expect(checkUpsellEligibility(autreProduit, contexte)).toEqual(OUI);
  });

  it('un panier sans ligne principale n\'est jamais éligible ; les lignes d\'upsell sont ignorées', () => {
    expect(checkUpsellEligibility(offre({}), fiche({ cartItems: [] }))).toEqual(non('main_sku'));
    const seul = [{ sku: UPSELL_TEST_SKU, quantity: 1, kind: 'upsell' as const }];
    expect(checkUpsellEligibility(offre({}), fiche({ cartItems: seul }))).toEqual(non('main_sku'));
  });

  it('conditions illisibles ou offre sans ligne : non servie, jamais d\'exception', () => {
    expect(checkUpsellEligibility(offre({ coupon: 'peut-etre' }), fiche())).toEqual(non('eligibility_invalid'));
    expect(checkUpsellEligibility(offre({ inconnue: true }), fiche())).toEqual(non('eligibility_invalid'));
    expect(checkUpsellEligibility(offre('texte'), fiche())).toEqual(non('eligibility_invalid'));
    expect(checkUpsellEligibility(offre({}, { lines: [] }), fiche())).toEqual(non('offer_lines'));
    expect(checkUpsellEligibility(offre({}, { lines: [{ sku: UPSELL_TEST_SKU, quantity: 0 }] }), fiche())).toEqual(
      non('offer_lines'),
    );
    const horsContrat = [
      [null, fiche()],
      [offre({}), null],
      [offre({}), { ...fiche(), cartItems: null }],
      [offre({}), { ...fiche(), stock: null }],
    ] as unknown as Array<[UpsellEligibilityOffer, UpsellEligibilityContext]>;
    for (const [o, c] of horsContrat) {
      expect(() => checkUpsellEligibility(o, c)).not.toThrow();
      expect(checkUpsellEligibility(o, c).eligible).toBe(false);
    }
  });
});

describe('checkUpsellEligibility — stock (stock.md §2 et §4)', () => {
  const avec = (state: UpsellStockState | null | undefined, quantity = 1) =>
    checkUpsellEligibility(
      offre({}),
      fiche({ cartItems: [{ sku: UPSELL_TEST_SKU, quantity }], stock: { [UPSELL_TEST_SKU]: state } }),
    );
  const REFUS = non('stock', 'stock');

  // Tableau de stock.md §2 : 1 kit + 2e kit.
  it.each([
    [500, true, true],
    [1, true, true],
    [0, true, true],
    [2, false, true],
    [1, false, false],
    [0, false, false],
  ])('compteur %i, sell_when_out %s : servie = %s', (available, sellWhenOut, servie) => {
    expect(avec(stock({ available, sellWhenOut }))).toEqual(servie ? OUI : REFUS);
  });

  it('les unités déjà réservées ne sont pas vendables', () => {
    expect(avec(stock({ available: 5, reserved: 3, sellWhenOut: false }))).toEqual(OUI);
    expect(avec(stock({ available: 5, reserved: 4, sellWhenOut: false }))).toEqual(REFUS);
  });

  it('la quantité principale du même SKU compte : 2 kits + 2e kit demandent 3 unités', () => {
    expect(avec(stock({ available: 3, sellWhenOut: false }), 2)).toEqual(OUI);
    expect(avec(stock({ available: 2, sellWhenOut: false }), 2)).toEqual(REFUS);
  });

  it('variante sans ligne de stock : non servie', () => {
    expect(avec(null)).toEqual(REFUS);
    expect(avec(undefined)).toEqual(REFUS);
    expect(checkUpsellEligibility(offre({}), fiche({ stock: {} }))).toEqual(REFUS);
  });

  it('autre produit : son propre compteur, sans la quantité du kit', () => {
    const autre: UpsellEligibilityOffer = { type: 'other_product', lines: [{ sku: 'FEMI-SERUM-30', quantity: 1 }] };
    const contexte = (state: UpsellStockState) =>
      fiche({ cartItems: [{ sku: UPSELL_TEST_SKU, quantity: 3 }], stock: { 'FEMI-SERUM-30': state } });
    expect(checkUpsellEligibility(autre, contexte(stock({ available: 1, sellWhenOut: false })))).toEqual(OUI);
    expect(checkUpsellEligibility(autre, contexte(stock({ available: 0, sellWhenOut: false })))).toEqual(REFUS);
  });

  it('pure : l\'état du stock vient de l\'argument, mêmes entrées, même sortie, entrées gelées intactes', () => {
    const o = Object.freeze(offre(Object.freeze({ locales: Object.freeze(['fr']) })));
    const c = Object.freeze(fiche({ stock: Object.freeze({ [UPSELL_TEST_SKU]: Object.freeze(stock()) }) }));
    const avant = JSON.stringify([o, c]);
    expect(checkUpsellEligibility(o, c)).toEqual(checkUpsellEligibility(o, c));
    expect(JSON.stringify([o, c])).toBe(avant);
  });
});
