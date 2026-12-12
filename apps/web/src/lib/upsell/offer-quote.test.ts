// @vitest-environment node
/**
 * Devis signé de la ligne d'upsell (UPS-013) — DEVIS-01, DEVIS-02 ;
 * cas P13 à P16 et P30 de cas-de-prix.csv.
 */
import { createHmac } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PRICE_QUOTE_TTL_MS, signPriceQuote, verifyPriceQuote } from '@/lib/checkout/price-quote';
import { UPSELL_TEST_IDS, UPSELL_TEST_SKU, upsellOfferLineFactory } from '@/test/factories/upsell.factory';

import { upsellUnitPriceCents } from './compose-cart';
import * as offerQuote from './offer-quote';
import {
  UPSELL_QUOTE_TTL_MS,
  signUpsellQuote,
  upsellQuoteMatchesOffer,
  upsellQuotedUnitPriceCents,
  verifyUpsellQuote,
  type UpsellQuoteInput,
} from './offer-quote';

const SECRET = 'x'.repeat(40);
const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);
const ATTENDU = { sku: UPSELL_TEST_SKU, currency: 'MAD' };
const base: UpsellQuoteInput = {
  off: UPSELL_TEST_IDS.offer,
  sku: UPSELL_TEST_SKU,
  unit: 9900,
  unitc: 5900,
  qty: 1,
  cmp: null,
  cur: 'MAD',
};

/** Jeton signé avec la clé du devis d'offre, pour fabriquer des charges hors contrat. */
function forge(payload: unknown, secret = SECRET, context = 'femiglow:upsell-quote:v1'): string {
  const key = createHmac('sha256', secret).update(context).digest();
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${createHmac('sha256', key).update(body).digest().toString('base64url')}`;
}

function sign(input: UpsellQuoteInput = base, now = NOW): string {
  const token = signUpsellQuote(input, now);
  if (token === null) throw new Error('devis attendu');
  return token;
}

describe('devis signé d\'offre', () => {
  beforeEach(() => {
    vi.stubEnv('PRICE_QUOTE_SECRET', SECRET);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('aller-retour : le devis porte les deux prix, sans dire lequel s\'applique', () => {
    const token = sign();
    expect(token).toMatch(/^[\w-]+\.[\w-]+$/u);
    expect(token.length).toBeLessThanOrEqual(1000);
    expect(verifyUpsellQuote(token, ATTENDU, NOW + 1000)).toEqual({
      v: 1,
      k: 'upsell',
      ...base,
      exp: NOW + UPSELL_QUOTE_TTL_MS,
    });
  });

  it('aller-retour avec prix avec code nul (même prix) et prix de référence fixe', () => {
    const quote = verifyUpsellQuote(sign({ ...base, unitc: null, cmp: 12000 }), ATTENDU, NOW);
    expect(quote).toMatchObject({ unit: 9900, unitc: null, cmp: 12000 });
  });

  it('expire à exp exact : 6 h, la durée du devis du kit', () => {
    expect(UPSELL_QUOTE_TTL_MS).toBe(PRICE_QUOTE_TTL_MS);
    expect(UPSELL_QUOTE_TTL_MS).toBe(6 * 60 * 60 * 1000);
    const token = sign();
    expect(verifyUpsellQuote(token, ATTENDU, NOW + UPSELL_QUOTE_TTL_MS - 1)).not.toBeNull();
    expect(verifyUpsellQuote(token, ATTENDU, NOW + UPSELL_QUOTE_TTL_MS)).toBeNull();
  });

  it('refusé pour un autre SKU ou une autre devise', () => {
    const token = sign();
    expect(verifyUpsellQuote(token, { sku: 'FEMI-SERUM-30', currency: 'MAD' }, NOW)).toBeNull();
    expect(verifyUpsellQuote(token, { sku: UPSELL_TEST_SKU, currency: 'EUR' }, NOW)).toBeNull();
  });

  it('jeton altéré : prix forgé à 1 MAD refusé (P21), signature tronquée refusée', () => {
    const token = sign();
    const [payload, signature] = token.split('.') as [string, string];
    const forged = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
    forged.unitc = 100;
    const altered = `${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${signature}`;
    expect(verifyUpsellQuote(altered, ATTENDU, NOW)).toBeNull();
    expect(verifyUpsellQuote(`${payload}.${signature.slice(0, -2)}`, ATTENDU, NOW)).toBeNull();
    expect(verifyUpsellQuote(`${payload}.`, ATTENDU, NOW)).toBeNull();
  });

  it('jeton mal formé : null, jamais d\'exception', () => {
    const horsForme = [null, undefined, '', 'abc', '.abc', 'a.b.c', 'é.è', 'x'.repeat(1001), 42, {}];
    for (const token of horsForme) {
      expect(() => verifyUpsellQuote(token as string, ATTENDU, NOW)).not.toThrow();
      expect(verifyUpsellQuote(token as string, ATTENDU, NOW)).toBeNull();
    }
  });

  it('charge signée mais hors contrat : refusée', () => {
    const valide = { v: 1, k: 'upsell', ...base, exp: NOW + 1000 };
    expect(verifyUpsellQuote(forge(valide), ATTENDU, NOW)).not.toBeNull();
    const horsContrat = [
      { ...valide, v: 2 },
      { ...valide, k: 'main' },
      { ...valide, unit: 0 },
      { ...valide, unit: 99.5 },
      { ...valide, unitc: -1 },
      { ...valide, qty: 0 },
      { ...valide, exp: 'demain' },
      { ...valide, enPlus: true },
      'pas un objet',
      null,
    ];
    for (const payload of horsContrat) expect(verifyUpsellQuote(forge(payload), ATTENDU, NOW)).toBeNull();
    const illisible = Buffer.from('{pas du json').toString('base64url');
    const key = createHmac('sha256', SECRET).update('femiglow:upsell-quote:v1').digest();
    const signe = `${illisible}.${createHmac('sha256', key).update(illisible).digest().toString('base64url')}`;
    expect(verifyUpsellQuote(signe, ATTENDU, NOW)).toBeNull();
  });

  it('P30 — le devis du kit principal présenté sur une ligne d\'upsell est refusé, et l\'inverse', () => {
    const duKit = signPriceQuote(
      { sku: UPSELL_TEST_SKU, unit: 5900, cur: 'MAD', save: 0, cpn: null, base: 19900, promo: null },
      NOW,
    );
    expect(duKit).not.toBeNull();
    expect(verifyPriceQuote(duKit, ATTENDU, NOW)).not.toBeNull();
    expect(verifyUpsellQuote(duKit, ATTENDU, NOW)).toBeNull();

    const dOffre = sign();
    expect(verifyUpsellQuote(dOffre, ATTENDU, NOW)).not.toBeNull();
    expect(verifyPriceQuote(dOffre, ATTENDU, NOW)).toBeNull();
  });

  it('une charge de devis d\'offre signée avec la clé du kit ne vérifie pas', () => {
    const payload = { v: 1, k: 'upsell', ...base, exp: NOW + 1000 };
    expect(verifyUpsellQuote(forge(payload, SECRET, 'femiglow:price-quote:v1'), ATTENDU, NOW)).toBeNull();
    expect(verifyUpsellQuote(forge(payload, 'y'.repeat(40)), ATTENDU, NOW)).toBeNull();
  });

  it('entrée de signature hors contrat : null, jamais d\'exception', () => {
    const horsContrat = [
      { ...base, unit: 0 },
      { ...base, unitc: 0 },
      { ...base, qty: 0 },
      { ...base, cur: 'DIRHAM' },
      { ...base, off: 'x' },
      { ...base, sku: '' },
    ];
    for (const input of horsContrat) {
      expect(() => signUpsellQuote(input, NOW)).not.toThrow();
      expect(signUpsellQuote(input, NOW)).toBeNull();
    }
  });
});

describe('sans secret (P16)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['absent', undefined],
    ['vide', ''],
    ['31 caractères', 'x'.repeat(31)],
  ])('secret %s : pas de devis émis, aucun devis accepté, aucune exception', (_nom, secret) => {
    vi.stubEnv('PRICE_QUOTE_SECRET', SECRET);
    const emisAvant = sign();
    vi.stubEnv('PRICE_QUOTE_SECRET', secret as string);
    expect(() => signUpsellQuote(base, NOW)).not.toThrow();
    expect(signUpsellQuote(base, NOW)).toBeNull();
    expect(() => verifyUpsellQuote(emisAvant, ATTENDU, NOW)).not.toThrow();
    expect(verifyUpsellQuote(emisAvant, ATTENDU, NOW)).toBeNull();
  });

  it('32 caractères suffisent', () => {
    vi.stubEnv('PRICE_QUOTE_SECRET', 'x'.repeat(32));
    expect(signUpsellQuote(base, NOW)).not.toBeNull();
  });
});

describe('D04 (revue I6) — un devis valide fixe le prix ; sans devis valide, l\'offre en base', () => {
  beforeEach(() => {
    vi.stubEnv('PRICE_QUOTE_SECRET', SECRET);
  });
  afterEach(() => vi.unstubAllEnvs());

  const ligne = upsellOfferLineFactory.build();
  const offre = (overrides = {}) => ({ offerId: UPSELL_TEST_IDS.offer, line: { ...ligne, ...overrides } });
  const devis = () => {
    const quote = verifyUpsellQuote(sign(), ATTENDU, NOW);
    if (quote === null) throw new Error('devis attendu');
    return quote;
  };

  it('devis conforme à l\'offre en base : il concorde', () => {
    expect(upsellQuoteMatchesOffer(devis(), offre())).toBe(true);
  });

  it('P15 — devis valable mais prix avec code passé à 55 MAD : le devis fixe le prix montré (59 MAD), le journal dit que l\'offre a changé', () => {
    const enBase = offre({ unitPriceWithCodeCents: 5500 });
    const quote = devis();
    expect(quote.unitc).toBe(5900);
    expect(upsellQuoteMatchesOffer(quote, enBase)).toBe(false);
    expect(upsellQuotedUnitPriceCents(quote, enBase, true)).toBe(5900);
    expect(upsellQuotedUnitPriceCents(quote, enBase, false)).toBe(9900);
    // Prix sans code augmenté depuis : le devis tient aussi.
    expect(upsellQuotedUnitPriceCents(quote, offre({ unitPriceCents: 10900 }), false)).toBe(9900);
  });

  it('devis sans prix avec code (même prix) : avec un code, son prix sans code', () => {
    const quote = verifyUpsellQuote(sign({ ...base, unitc: null }), ATTENDU, NOW);
    if (quote === null) throw new Error('devis attendu');
    expect(upsellQuotedUnitPriceCents(quote, offre(), true)).toBe(9900);
  });

  it.each([
    ['autre offre', { offerId: 'uof_autre000000000000001', line: ligne }],
    ['autre SKU', { offerId: UPSELL_TEST_IDS.offer, line: { ...ligne, sku: 'FEMI-SERUM-30' } }],
    ['autre quantité', { offerId: UPSELL_TEST_IDS.offer, line: { ...ligne, quantity: 2 } }],
  ])('%s : le devis ne fixe rien (null), l\'offre en base chiffre', (_nom, cible) => {
    expect(upsellQuotedUnitPriceCents(devis(), cible, true)).toBeNull();
  });

  it.each([
    ['prix sans code changé', { unitPriceCents: 10900 }],
    ['prix avec code retiré', { unitPriceWithCodeCents: null }],
    ['quantité changée', { quantity: 2 }],
    ['autre SKU', { sku: 'FEMI-SERUM-30' }],
  ])('%s : le devis ne concorde plus', (_nom, overrides) => {
    expect(upsellQuoteMatchesOffer(devis(), offre(overrides))).toBe(false);
  });

  it('devis d\'une autre offre : il ne concorde pas', () => {
    expect(upsellQuoteMatchesOffer(devis(), { ...offre(), offerId: 'uof_autre000000000000001' })).toBe(false);
  });

  it('P13, P14 — devis expiré : null ; l\'offre se retrouve autrement, au prix du moment', () => {
    const token = sign();
    expect(verifyUpsellQuote(token, ATTENDU, NOW + UPSELL_QUOTE_TTL_MS + 1)).toBeNull();
    expect(upsellUnitPriceCents(offre().line, true)).toBe(5900);
    expect(upsellUnitPriceCents(offre({ unitPriceWithCodeCents: 5500 }).line, true)).toBe(5500);
  });

  it('une seule fonction rend un prix à facturer, et seulement depuis un devis vérifié', () => {
    expect(Object.keys(offerQuote).sort()).toEqual([
      'UPSELL_QUOTE_TTL_MS',
      'signUpsellQuote',
      'upsellQuoteMatchesOffer',
      'upsellQuotedUnitPriceCents',
      'verifyUpsellQuote',
    ]);
  });
});
