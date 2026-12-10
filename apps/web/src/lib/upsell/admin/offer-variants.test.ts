/**
 * CO-39 — « le kit » d'une offre de départ : la variante du produit `le-kit`
 * lue en base, celle que `/kit` vend. Jamais un SKU en dur.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  rows: [] as unknown[],
  dbFails: false,
  stock: {} as Record<string, unknown> | null,
  calls: [] as string[],
}));

vi.mock('@/lib/upsell/db/repos/settings', () => ({
  requireUpsellDb: () => {
    if (fake.dbFails) throw new Error('sans base');
    const chain = {
      from: () => chain,
      innerJoin: () => chain,
      where: () => (fake.calls.push('where'), chain),
      orderBy: () => Promise.resolve(fake.rows),
    };
    return { select: () => chain };
  },
}));
vi.mock('@/lib/upsell/serve', () => ({
  readUpsellStock: async (skus: string[]) => {
    fake.calls.push(`stock:${skus.join(',')}`);
    if (fake.stock === null) throw new Error('stock illisible');
    return fake.stock;
  },
}));

import { KIT_PRODUCT_SLUG } from '@/lib/products/public';

import { readOfferVariants, toOfferVariantOptions, type OfferVariantRow } from './offer-variants';

const row = (over: Partial<OfferVariantRow>): OfferVariantRow => ({ sku: 'X', label: '100 ml', title: 'Produit', slug: 'autre', priceCents: 10000, promoPriceCents: null, ...over });

const SERUM = row({ sku: 'SERUM-30', title: 'Sérum', label: '30 ml', slug: 'serum', priceCents: 14900 });
const KIT = row({ sku: 'KIT-EN-BASE-100', title: 'Kit FemiGlow', label: '100 ml', slug: KIT_PRODUCT_SLUG, priceCents: 29900, promoPriceCents: 19900 });
const KIT_SECOND = row({ sku: 'KIT-EN-BASE-200', title: 'Kit FemiGlow', label: '200 ml', slug: KIT_PRODUCT_SLUG, priceCents: 39900 });

beforeEach(() => {
  Object.assign(fake, { rows: [], dbFails: false, stock: {}, calls: [] });
});

describe('toOfferVariantOptions', () => {
  it('marque la PREMIÈRE variante du produit le-kit, où qu\'il soit dans la liste ; prix affiché = promotion comprise', () => {
    const options = toOfferVariantOptions([SERUM, KIT, KIT_SECOND], null);
    expect(options).toEqual([
      { sku: 'SERUM-30', label: 'Sérum — 30 ml', priceCents: 14900 },
      { sku: 'KIT-EN-BASE-100', label: 'Kit FemiGlow — 100 ml', priceCents: 19900, isKit: true },
      { sku: 'KIT-EN-BASE-200', label: 'Kit FemiGlow — 200 ml', priceCents: 39900 },
    ]);
  });

  it('produit le-kit absent : aucune variante marquée', () => {
    expect(toOfferVariantOptions([SERUM], null).some((option) => option.isKit)).toBe(false);
    expect(toOfferVariantOptions([], null)).toEqual([]);
  });

  it('stock lu : rangé par SKU, nul sans compteur ; stock non lu : champ absent', () => {
    const stock = { 'KIT-EN-BASE-100': { available: 500, reserved: 2, sellWhenOut: false } };
    const [serum, kit] = toOfferVariantOptions([SERUM, KIT], stock);
    expect(kit?.stock).toEqual(stock['KIT-EN-BASE-100']);
    expect(serum?.stock).toBeNull();
    expect(toOfferVariantOptions([KIT], null)[0]).not.toHaveProperty('stock');
  });
});

describe('readOfferVariants', () => {
  it('lit les variantes en base et marque le kit ; le SKU vient de la base', async () => {
    fake.rows = [SERUM, KIT];
    const options = await readOfferVariants();
    expect(options.find((option) => option.isKit)?.sku).toBe('KIT-EN-BASE-100');
    expect(fake.calls).toEqual(['where', 'stock:SERUM-30,KIT-EN-BASE-100']);
  });

  it('stock illisible : les variantes sont rendues sans stock ; base illisible : liste vide', async () => {
    fake.rows = [KIT];
    fake.stock = null;
    expect(await readOfferVariants()).toEqual([{ sku: 'KIT-EN-BASE-100', label: 'Kit FemiGlow — 100 ml', priceCents: 19900, isKit: true }]);
    fake.dbFails = true;
    expect(await readOfferVariants()).toEqual([]);
  });
});
