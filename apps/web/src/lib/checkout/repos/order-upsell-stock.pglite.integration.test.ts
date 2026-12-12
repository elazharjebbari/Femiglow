// @vitest-environment node
/**
 * 2e kit invendable et stock, sur le vrai SQL (UPS-029, AR10) : les lignes
 * principales sont réservées d'abord ; un manque sur la seule ligne d'upsell
 * libère tout et donne `upsell_unavailable` — la commande d'un kit n'est jamais
 * perdue. Tableau de `07-prix-commande/stock.md` §2, cas P11, P12, P23 et P28.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { couponEvents, couponGrants, coupons, leads, productStock } from '@/lib/db/schema';
import { loadUpsellPriceCases } from '@/lib/upsell/__fixtures__';
import type { UpsellOfferLine } from '@/lib/upsell/contracts';
import { upsellAssignmentsRepo } from '@/lib/upsell/db/repos/assignments';
import { createUpsellTestDb, type UpsellTestDb } from '@/test/upsell/pglite';

const switches = vi.hoisted(() => ({ envOn: true }));

vi.mock('@/lib/upsell/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/upsell/config')>();
  return { ...actual, isUpsellEnvOn: () => switches.envOn };
});
vi.mock('@/lib/checkout/shipping-fee-server', () => ({ resolveShippingCents: async () => 3500 }));

import { StockInsufficientError, UpsellUnavailableError, orderRepo, type CreateOrderInput } from './order-repo';

const KIT = 'FEMI-KIT-100';
const KIT_VARIANT = 'pvar_kit0000000000001';
const SERUM = 'FEMI-SERUM-30';
const SERUM_VARIANT = 'pvar_serum000000000001';
const OFFER = 'uof_duomaman000000000001';
const PRESENTATION = 'upr_cartecase00000000001';
const EXPERIMENT = 'uex_duolancement00000001';
const ARM_CONTROL = 'uar_temoin00000000000001';
const ARM_A = 'uar_brasa000000000000001';
const LEAD = 'cl_test00000000000000001';
const PHONE = '+212600000101';

let bench: UpsellTestDb;

const q = <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => bench.client.query<T>(sql, params);

const line = (over: Partial<UpsellOfferLine> = {}): UpsellOfferLine => ({
  sku: KIT,
  quantity: 1,
  unitPriceCents: 9900,
  unitPriceWithCodeCents: 5900,
  compareAtUnitPriceCents: null,
  compareAtSource: 'main_net',
  ...over,
});

type Item = CreateOrderInput['items'][number];
const kit = (over: Partial<Item> = {}): Item => ({ sku: KIT, name: 'Pack FemiGlow', quantity: 1, unitPriceCents: 19900, ...over });
const duo = (over: Partial<Item> = {}): Item => ({ sku: KIT, name: 'Kit duo', quantity: 1, unitPriceCents: 5900, kind: 'upsell', ...over });

function input(items: Item[], expectedTotalCents: number, couponCode: string | null = 'GLOW99'): CreateOrderInput {
  return {
    chatLeadId: LEAD,
    contact: { phoneE164: PHONE, firstName: 'Test' },
    items,
    expectedTotalCents,
    currency: 'MAD',
    paymentMethod: 'cod',
    shippingMode: 'standard',
    shippingCity: 'Casablanca',
    formContext: { formId: 'wizard_kit', formMode: 'wizard_embed', variantKey: 'A' },
    couponCode,
    upsell: { experimentId: EXPERIMENT, armId: ARM_A },
  };
}

const DEUX_KITS = () => input([kit(), duo()], 15800);
const UN_KIT = () => input([kit()], 9900);

async function setStock(available: number, sellWhenOut: boolean, variantId = KIT_VARIANT) {
  await q(`UPDATE product_stock SET available = $2, reserved = 0, sell_when_out = $3 WHERE variant_id = $1`, [variantId, available, sellWhenOut]);
}
const stock = async (variantId = KIT_VARIANT) =>
  (await q<{ available: number; reserved: number }>(`SELECT available, reserved FROM product_stock WHERE variant_id = $1`, [variantId])).rows[0];
const orderCount = async () => (await q<{ n: number }>(`SELECT count(*)::int AS n FROM orders`)).rows[0]?.n;

async function caught(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error('une erreur était attendue');
}

const cas = (id: string) => {
  const found = loadUpsellPriceCases().find((c) => c.id === id);
  if (!found) throw new Error(`cas ${id} absent`);
  return found;
};

beforeAll(async () => {
  bench = await createUpsellTestDb({ bind: true, extraTables: [leads, productStock, coupons, couponGrants, couponEvents] });
});

afterAll(async () => {
  await bench.close();
});

beforeEach(async () => {
  switches.envOn = true;
  await bench.client.exec(
    `TRUNCATE upsell_decision_log, upsell_assignment, upsell_arm, upsell_experiment, upsell_presentation, upsell_offer,
       order_items, orders, chat_lead, leads, product_stock, product_variants, products, coupons, coupon_grants, coupon_events CASCADE`,
  );
  await q(`UPDATE upsell_settings SET enabled = true WHERE id = 'default'`);
  await q(`INSERT INTO products (id, slug, title) VALUES ('p_kit', 'kit', 'Pack FemiGlow'), ('p_serum', 'serum', 'Sérum FemiGlow')`);
  await q(`INSERT INTO product_variants (id, product_id, sku, label, price_cents, currency) VALUES ($1, 'p_kit', $2, 'Kit', 19900, 'MAD')`, [KIT_VARIANT, KIT]);
  await q(`INSERT INTO product_stock (variant_id, sku, available, reserved, threshold_low, sell_when_out) VALUES ($1, $2, 500, 0, 5, true)`, [KIT_VARIANT, KIT]);
  await q(
    `INSERT INTO upsell_offer (id, key, name, type, status, lines, eligibility, crm_label) VALUES ($1, 'duo-maman', 'Duo', 'extra_unit', 'active', $2::jsonb, '{}'::jsonb, 'Kit duo')`,
    [OFFER, JSON.stringify([line()])],
  );
  await q(`INSERT INTO upsell_presentation (id, offer_id, name, template, status, version) VALUES ($1, $2, 'Carte', 'carte_case', 'published', 1)`, [PRESENTATION, OFFER]);
  await q(`INSERT INTO upsell_experiment (id, key, name, status, started_at) VALUES ($1, 'duo-lancement', 'Lancement', 'running', now())`, [EXPERIMENT]);
  await q(
    `INSERT INTO upsell_arm (id, experiment_id, key, label, is_control, presentation_id, base_weight_bp, weight_bp) VALUES
       ($1, $3, 'temoin', 'Témoin', true, NULL, 5000, 5000), ($2, $3, 'a', 'Carte', false, $4, 5000, 5000)`,
    [ARM_CONTROL, ARM_A, EXPERIMENT, PRESENTATION],
  );
  await q(`INSERT INTO chat_lead (id, phone_e164, first_name) VALUES ($1, $2, 'Test')`, [LEAD, PHONE]);
  await upsellAssignmentsRepo.insertIfAbsent({ experimentId: EXPERIMENT, armId: ARM_A, chatLeadId: LEAD, anonymousId: null, locale: 'fr', device: 'mobile', now: new Date() });
  await q(
    `INSERT INTO coupons (id, label, code, type, mode, status, value_kind, value_amount, target, currency, eligibility, stackable, usage_scope, usage_count, holdout_pct, priority, created_at)
     VALUES ('cpn_glow99', 'GLOW99', 'GLOW99', 'campaign', 'code', 'active', 'fixed_amount', 10000, 'product_price', 'MAD', '{}'::jsonb, false, 'unlimited', 0, 0, 0, now())`,
  );
});

describe('stock.md §2 — deux unités du même SKU', () => {
  it.each([
    [500, true, 498],
    [1, true, -1],
    [0, true, -2],
    [2, false, 0],
  ] as const)('compteur %i, vente hors stock %s : acceptée, compteur à %i', async (available, sellWhenOut, after) => {
    await setStock(available, sellWhenOut);
    const order = await orderRepo.createOrder(DEUX_KITS());
    expect(order.totalCents).toBe(19300);
    expect(order.items.map((item) => item.lineKind).sort()).toEqual(['main', 'upsell']);
    expect(await stock()).toEqual({ available: after, reserved: 0 });
  });

  it('P28 — 1 seule unité, vente hors stock fermée : 409 upsell_unavailable (stock), tout est libéré, puis commande d\'un kit', async () => {
    await setStock(1, false);
    const error = await caught(() => orderRepo.createOrder(DEUX_KITS()));
    expect(error).toBeInstanceOf(UpsellUnavailableError);
    expect((error as UpsellUnavailableError).details).toEqual({ reason: 'stock', expectedTotalWithoutUpsellCents: 9900 });
    expect(cas('P28').remarque).toContain('stock');
    expect(await orderCount()).toBe(0);
    expect(await stock()).toEqual({ available: 1, reserved: 0 });

    const order = await orderRepo.createOrder(UN_KIT());
    expect(order.totalCents).toBe(cas('P28').totalApresRenvoiSansUpsellCents);
    expect(order.upsellCents).toBe(0);
    expect(await stock()).toEqual({ available: 0, reserved: 0 });
  });

  it('compteur 0, vente hors stock fermée : rupture du kit lui-même, stock_insufficient comme avant', async () => {
    await setStock(0, false);
    const error = await caught(() => orderRepo.createOrder(DEUX_KITS()));
    expect(error).toBeInstanceOf(StockInsufficientError);
    expect(await stock()).toEqual({ available: 0, reserved: 0 });
    expect(await caught(() => orderRepo.createOrder(UN_KIT()))).toBeInstanceOf(StockInsufficientError);
  });

  it('la ligne d\'upsell est réservée après la principale, même envoyée en premier', async () => {
    await setStock(1, false);
    const error = await caught(() => orderRepo.createOrder(input([duo(), kit()], 15800)));
    expect(error).toBeInstanceOf(UpsellUnavailableError);
    expect((error as UpsellUnavailableError).details.reason).toBe('stock');
    expect(await stock()).toEqual({ available: 1, reserved: 0 });
  });
});

describe('offre d\'un autre produit (stock.md §5)', () => {
  beforeEach(async () => {
    await q(`INSERT INTO product_variants (id, product_id, sku, label, price_cents, currency) VALUES ($1, 'p_serum', $2, 'Sérum', 12900, 'MAD')`, [SERUM_VARIANT, SERUM]);
    await q(`UPDATE upsell_offer SET type = 'other_product', lines = $2::jsonb WHERE id = $1`, [
      OFFER,
      JSON.stringify([line({ sku: SERUM, unitPriceCents: 8900, unitPriceWithCodeCents: null })]),
    ]);
  });
  const AVEC_SERUM = () => input([kit(), duo({ sku: SERUM, unitPriceCents: 8900 })], 18800);

  it('variante sans compteur de stock : upsell_unavailable (stock), le kit n\'est pas réservé', async () => {
    const error = await caught(() => orderRepo.createOrder(AVEC_SERUM()));
    expect((error as UpsellUnavailableError).details).toEqual({ reason: 'stock', expectedTotalWithoutUpsellCents: 9900 });
    expect(await stock()).toEqual({ available: 500, reserved: 0 });
  });

  it('compteur propre à la variante de l\'offre : épuisé et fermé → stock ; ouvert → les deux compteurs baissent', async () => {
    await q(`INSERT INTO product_stock (variant_id, sku, available, reserved, threshold_low, sell_when_out) VALUES ($1, $2, 0, 0, 5, false)`, [SERUM_VARIANT, SERUM]);
    const error = await caught(() => orderRepo.createOrder(AVEC_SERUM()));
    expect((error as UpsellUnavailableError).details.reason).toBe('stock');
    expect(await stock()).toEqual({ available: 500, reserved: 0 });

    await setStock(3, false, SERUM_VARIANT);
    const order = await orderRepo.createOrder(AVEC_SERUM());
    expect(order.totalCents).toBe(22300);
    expect(await stock()).toEqual({ available: 499, reserved: 0 });
    expect(await stock(SERUM_VARIANT)).toEqual({ available: 2, reserved: 0 });
  });

  it('P23 — SKU de l\'offre disparu du catalogue : sku_unknown, rien de réservé, puis commande d\'un kit', async () => {
    await q(`DELETE FROM product_variants WHERE id = $1`, [SERUM_VARIANT]);
    const error = await caught(() => orderRepo.createOrder(AVEC_SERUM()));
    expect((error as UpsellUnavailableError).details).toEqual({ reason: 'sku_unknown', expectedTotalWithoutUpsellCents: 9900 });
    expect(await stock()).toEqual({ available: 500, reserved: 0 });
    expect((await orderRepo.createOrder(UN_KIT())).totalCents).toBe(cas('P23').totalApresRenvoiSansUpsellCents);
  });
});

describe('2e kit retiré du service pendant la session', () => {
  it.each([
    ['P11 — offre archivée', 'offer_inactive', async (): Promise<void> => {
      await q(`UPDATE upsell_offer SET status = 'archived' WHERE id = $1`, [OFFER]);
    }],
    ['P11 — offre repassée en brouillon', 'offer_inactive', async (): Promise<void> => {
      await q(`UPDATE upsell_offer SET status = 'draft' WHERE id = $1`, [OFFER]);
    }],
    ['P11 — interrupteur de l\'admin coupé', 'off', async (): Promise<void> => {
      await q(`UPDATE upsell_settings SET enabled = false WHERE id = 'default'`);
    }],
    ['P12 — CHECKOUT_UPSELL=off', 'off', async (): Promise<void> => {
      switches.envOn = false;
    }],
  ] as const)('%s : 409 upsell_unavailable (%s), rien d\'écrit ni de réservé, puis commande d\'un kit à 13400', async (_label, reason, cut) => {
    await cut();
    const error = await caught(() => orderRepo.createOrder(DEUX_KITS()));
    expect(error).toBeInstanceOf(UpsellUnavailableError);
    expect((error as UpsellUnavailableError).details).toEqual({ reason, expectedTotalWithoutUpsellCents: 9900 });
    expect(await orderCount()).toBe(0);
    expect(await stock()).toEqual({ available: 500, reserved: 0 });

    const order = await orderRepo.createOrder(UN_KIT());
    expect(order.totalCents).toBe(cas('P11').totalApresRenvoiSansUpsellCents);
    expect(order.items.map((item) => item.lineKind)).toEqual(['main']);
  });

  it('expérience arrêtée après l\'affectation : la fiche qui a vu la carte commande encore son 2e kit', async () => {
    await q(`UPDATE upsell_experiment SET status = 'completed', ended_at = now() WHERE id = $1`, [EXPERIMENT]);
    await q(`UPDATE upsell_arm SET weight_bp = 0, status = 'stopped' WHERE experiment_id = $1`, [EXPERIMENT]);
    const order = await orderRepo.createOrder(DEUX_KITS());
    expect(order.upsellCents).toBe(5900);
  });
});
