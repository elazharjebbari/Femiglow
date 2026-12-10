// @vitest-environment node
/**
 * Panier de la fiche et upsell (UPS-033), sur un vrai PostgreSQL en mémoire :
 *   - `wizardLeadRepo.patchUpsell` : une seule écriture, fiche figée après achat ;
 *   - la vraie route `PATCH …/upsell` : coche → `cart_snapshot` porte la ligne
 *     `kind: 'upsell'`, décoche → elle disparaît (D14) ; prix lu dans l'offre ;
 *   - `upsertWizardLead` : un retour à l'étape 1 n'efface pas le choix (AR09),
 *     et une ligne d'upsell envoyée par le navigateur n'est jamais rangée.
 */
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { productStock } from '@/lib/db/schema';
import { logger } from '@/lib/logging/logger';
import { loadUpsellExamples } from '@/lib/upsell/__fixtures__';
import { signUpsellForceToken } from '@/lib/upsell/force-token';
import { allocate } from '@/lib/upsell/experiment/allocate';
import { createUpsellTestDb, type UpsellTestDb } from '@/test/upsell/pglite';

const shared = vi.hoisted(() => ({ envOn: true, db: null as unknown }));
vi.mock('@/lib/upsell/config', async (original) => ({
  ...(await original<typeof import('@/lib/upsell/config')>()),
  isUpsellEnvOn: () => shared.envOn,
}));
vi.mock('@/lib/chat/db/client', async (original) => ({
  ...(await original<typeof import('@/lib/chat/db/client')>()),
  requireChatDb: () => shared.db,
}));
const resolveRedeemableCode = vi.hoisted(() => vi.fn());
vi.mock('@/lib/coupons/promo-code', () => ({ resolveRedeemableCode }));

import { PATCH } from '@/app/api/checkout/lead/[leadId]/upsell/route';
import { assignLead } from '@/lib/upsell/assignment';

import {
  composeLeadUpsellCart,
  stripLeadUpsellLines,
  wizardLeadRepo,
  type CreateWizardLeadInput,
  type LeadCartSnapshot,
} from './lead-repo';

let bench: UpsellTestDb;

const examples = loadUpsellExamples();
const OFFER = examples.upsell_offer;
const EXPERIMENT = examples.upsell_experiment.id;
const ARM_CONTROL = 'uar_temoin00000000000001';
const ARM_A = 'uar_brasa000000000000001';
const SKU = 'FEMI-KIT-100';
const LEAD = 'cl_test00000000000000001';
const NOW = new Date('2026-12-14T10:00:00.000Z');

const ARMS = examples.upsell_arm.map((arm) => ({ id: arm.id, key: arm.key, isControl: arm.is_control, weightBp: arm.weight_bp }));
const seedFor = (armId: string): string => {
  for (let i = 0; i < 500; i += 1) {
    const drawn = allocate('duo-lancement', `graine-${i}`, ARMS);
    if (drawn.ok && drawn.armId === armId) return `graine-${i}`;
  }
  throw new Error('aucune graine trouvée');
};

const MAIN_ITEM = { sku: SKU, name: 'Pack FemiGlow', quantity: 1, unitPriceCents: 19900 };
const plainCart = (extra: Partial<LeadCartSnapshot> = {}): LeadCartSnapshot => ({ items: [MAIN_ITEM], totalCents: 19900, currency: 'MAD', ...extra });
const codeCart = () => plainCart({ discountCents: 10000, couponCode: 'GLOW99' });

const exec = (sql: string, params: unknown[] = []) => bench.client.query(sql, params);
interface LeadRow {
  cart_snapshot: { items: Array<Record<string, unknown>>; totalCents: number; discountCents?: number; couponCode?: string } | null;
  cart_total_cents: number | null;
  upsell_state: Record<string, unknown> | null;
  last_touched_step: string | null;
  shipping_city: string | null;
}
const leadRow = async (): Promise<LeadRow> => {
  const result = await bench.client.query<LeadRow>(
    `SELECT cart_snapshot, cart_total_cents, upsell_state, last_touched_step, shipping_city FROM chat_lead WHERE id = $1`,
    [LEAD],
  );
  const [row] = result.rows;
  if (!row) throw new Error('fiche absente');
  return row;
};
const assignmentRow = async () => {
  const result = await bench.client.query<Record<string, unknown>>(`SELECT * FROM upsell_assignment WHERE chat_lead_id = $1`, [LEAD]);
  return result.rows[0] ?? null;
};

async function seed(cart: LeadCartSnapshot = plainCart()): Promise<void> {
  await exec(`UPDATE upsell_settings SET enabled = true WHERE id = 'default'`);
  await exec(
    `INSERT INTO upsell_offer (id, key, name, type, status, lines, eligibility, crm_label) VALUES ($1, $2, $3, $4, 'active', $5::jsonb, $6::jsonb, $7)`,
    [OFFER.id, OFFER.key, OFFER.name, OFFER.type, JSON.stringify(OFFER.lines), JSON.stringify(OFFER.eligibility), OFFER.crm_label],
  );
  for (const p of examples.upsell_presentation) {
    await exec(
      `INSERT INTO upsell_presentation (id, offer_id, name, template, status, version, content, style) VALUES ($1, $2, $3, $4, 'published', 1, $5::jsonb, $6::jsonb)`,
      [p.id, p.offer_id, p.name, p.template, JSON.stringify(p.content), JSON.stringify(p.style)],
    );
  }
  await exec(`INSERT INTO upsell_experiment (id, key, name, status, started_at) VALUES ($1, 'duo-lancement', 'Lancement', 'running', $2)`, [
    EXPERIMENT,
    NOW.toISOString(),
  ]);
  for (const arm of examples.upsell_arm) {
    await exec(
      `INSERT INTO upsell_arm (id, experiment_id, key, label, is_control, presentation_id, base_weight_bp, weight_bp) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [arm.id, arm.experiment_id, arm.key, arm.label, arm.is_control, arm.presentation_id, arm.base_weight_bp, arm.weight_bp],
    );
  }
  await exec(`INSERT INTO product_stock (variant_id, sku, available, reserved, threshold_low, sell_when_out) VALUES ('pvar_0c01jxc1yn4kjp3b', $1, 500, 0, 5, true)`, [SKU]);
  await exec(
    `INSERT INTO chat_lead (id, session_id, visitor_id, first_name, phone_e164, cart_snapshot, cart_total_cents, cart_currency, last_touched_step, shipping_city)
     VALUES ($1, 'ses_test_0001', 'vis_test_0001', 'Khadija', '+212612345678', $2::jsonb, $3, 'MAD', 'address', 'Casablanca')`,
    [LEAD, JSON.stringify(cart), cart.totalCents],
  );
}

const patch = async (body: Record<string, unknown>) => {
  const res = await PATCH(
    new NextRequest(`http://t.local/api/checkout/lead/${LEAD}/upsell`, { method: 'PATCH', body: JSON.stringify(body) }),
    { params: { leadId: LEAD } },
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
const state = (selected: boolean, extra: Record<string, unknown> = {}) =>
  patch({ action: 'state', experimentId: EXPERIMENT, exposed: true, selected, locale: 'fr', device: 'mobile', ...extra });

const resend = (cart: LeadCartSnapshot): CreateWizardLeadInput => ({
  phone: '0612345678',
  firstName: 'Khadija',
  consentVersion: 'v1',
  language: 'fr',
  visitorId: 'vis_test_0001',
  sessionId: 'ses_test_0001',
  formId: 'wizard_kit',
  formMode: 'wizard_embed',
  source: 'wizard_kit',
  cartSnapshot: cart,
});

beforeAll(async () => {
  bench = await createUpsellTestDb({ bind: true, extraTables: [productStock] });
  shared.db = bench.db;
});

afterAll(async () => {
  await bench.close();
});

beforeEach(async () => {
  shared.envOn = true;
  resolveRedeemableCode.mockReset();
  resolveRedeemableCode.mockImplementation(async (code: string) =>
    code.trim().toUpperCase() === 'GLOW99'
      ? { valid: true, kind: 'promo', code: 'GLOW99', valueCents: 10000, coupon: {} }
      : { valid: false, reason: 'not_found' },
  );
  await bench.client.exec(
    `TRUNCATE upsell_decision_log, upsell_assignment, upsell_arm, upsell_experiment, upsell_presentation, upsell_offer, product_stock, order_items, orders, chat_lead CASCADE`,
  );
  vi.spyOn(logger, 'info').mockImplementation(() => undefined);
  vi.spyOn(logger, 'debug').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('wizardLeadRepo.patchUpsell', () => {
  const upsellState = { experimentId: EXPERIMENT, armId: ARM_A, offerId: OFFER.id, presentationId: 'upr_cartecasea0000000001', exposed: true, selected: true, upsellCents: 9900 };
  const twoLines: LeadCartSnapshot = {
    items: [MAIN_ITEM, { sku: SKU, name: 'Kit duo', quantity: 1, unitPriceCents: 9900 }],
    totalCents: 29800,
    currency: 'MAD',
  };

  it('une seule écriture : panier, total et état ; l\'étape et l\'adresse ne bougent pas', async () => {
    await seed();
    const row = await wizardLeadRepo.patchUpsell(LEAD, { upsellState, cartSnapshot: twoLines, now: NOW });
    expect(row?.cartTotalCents).toBe(29800);
    const lead = await leadRow();
    expect(lead).toMatchObject({ cart_total_cents: 29800, upsell_state: upsellState, last_touched_step: 'address', shipping_city: 'Casablanca' });
    expect(lead.cart_snapshot?.items).toHaveLength(2);
  });

  it('sans panier : seul l\'état est écrit', async () => {
    await seed();
    await wizardLeadRepo.patchUpsell(LEAD, { upsellState: { ...upsellState, selected: false, upsellCents: 0 } });
    const lead = await leadRow();
    expect(lead.cart_total_cents).toBe(19900);
    expect(lead.cart_snapshot?.items).toHaveLength(1);
    expect(lead.upsell_state).toMatchObject({ selected: false });
  });

  it('fiche qui a commandé : figée, null, rien d\'écrit ; fiche inconnue : null', async () => {
    await seed();
    await exec(`UPDATE chat_lead SET purchased_at = now() WHERE id = $1`, [LEAD]);
    expect(await wizardLeadRepo.patchUpsell(LEAD, { upsellState, cartSnapshot: twoLines })).toBeNull();
    expect(await leadRow()).toMatchObject({ cart_total_cents: 19900, upsell_state: null });
    expect(await wizardLeadRepo.patchUpsell('cl_inconnue000000000001', { upsellState })).toBeNull();
  });
});

describe('composeLeadUpsellCart', () => {
  const base = {
    experimentId: EXPERIMENT,
    armId: ARM_A,
    presentationId: 'upr_cartecasea0000000001',
    exposed: true,
    offer: { id: OFFER.id, key: OFFER.key, type: OFFER.type, crmLabel: OFFER.crm_label, maxPerOrder: 1, eligibility: {} },
    lines: OFFER.lines,
  };

  it('les trois états du panier de abandon.md §2 : étape 1, coche, décoche', () => {
    const checked = composeLeadUpsellCart(codeCart(), { ...base, selected: true, promoCodeApplied: true });
    expect(checked.cartSnapshot).toMatchObject({ totalCents: 25800, discountCents: 10000, couponCode: 'GLOW99' });
    expect(checked.cartSnapshot.items[1]).toMatchObject({ name: 'Kit duo', unitPriceCents: 5900, kind: 'upsell' });
    expect(checked.upsellState).toMatchObject({ selected: true, upsellCents: 5900 });
    const unchecked = composeLeadUpsellCart(checked.cartSnapshot, { ...base, selected: false, promoCodeApplied: true });
    expect(unchecked.cartSnapshot.items).toEqual([MAIN_ITEM]);
    expect(unchecked).toMatchObject({ cartTotalCents: 19900, upsellState: { selected: false, upsellCents: 0 } });
  });

  it('idempotente, et la remise est ramenée au total des lignes principales', () => {
    const once = composeLeadUpsellCart(plainCart(), { ...base, selected: true, promoCodeApplied: false });
    const twice = composeLeadUpsellCart(once.cartSnapshot, { ...base, selected: true, promoCodeApplied: false });
    expect(twice.cartSnapshot).toEqual(once.cartSnapshot);
    expect(once.cartTotalCents).toBe(29800);
    const capped = composeLeadUpsellCart(plainCart({ discountCents: 25000 }), { ...base, selected: true, promoCodeApplied: false });
    expect(capped.cartSnapshot.discountCents).toBe(19900);
  });

  it('stripLeadUpsellLines : un panier sans ligne d\'upsell ressort par identité', () => {
    const cart = plainCart();
    expect(stripLeadUpsellLines(cart)).toBe(cart);
  });
});

describe('route PATCH …/upsell sur la base — coche et décoche (D14)', () => {
  it('coche sans code : ligne kind upsell à 9900 ; décoche : elle disparaît', async () => {
    await seed();
    await assignLead({ leadId: LEAD, anonymousId: null, cookieAid: null, locale: 'fr', device: 'mobile', now: NOW }, { randomSeed: () => seedFor(ARM_A) });

    const checked = await state(true, { armId: ARM_A });
    expect(checked).toEqual({
      status: 200,
      body: { applied: true, experimentId: EXPERIMENT, armId: ARM_A, isControl: false, selected: true, upsellCents: 9900, cartTotalCents: 29800 },
    });
    let lead = await leadRow();
    expect(lead.cart_total_cents).toBe(29800);
    expect(lead.cart_snapshot?.items).toHaveLength(2);
    expect(lead.cart_snapshot?.items[1]).toMatchObject({ sku: SKU, name: 'Kit duo', quantity: 1, unitPriceCents: 9900, kind: 'upsell' });
    expect(lead.upsell_state).toEqual({
      experimentId: EXPERIMENT,
      armId: ARM_A,
      offerId: OFFER.id,
      presentationId: 'upr_cartecasea0000000001',
      exposed: true,
      selected: true,
      upsellCents: 9900,
    });
    expect(lead.last_touched_step).toBe('address');
    expect(await assignmentRow()).toMatchObject({ selected_final: true });

    const unchecked = await state(false, { armId: ARM_A });
    expect(unchecked.body).toMatchObject({ applied: true, selected: false, upsellCents: 0, cartTotalCents: 19900 });
    lead = await leadRow();
    expect(lead.cart_snapshot?.items).toEqual([MAIN_ITEM]);
    expect(lead.cart_total_cents).toBe(19900);
    expect(lead.upsell_state).toMatchObject({ selected: false, upsellCents: 0, exposed: true });
    const row = await assignmentRow();
    expect(row).toMatchObject({ selected_final: false });
    expect(row?.selected_at).not.toBeNull();
    expect(row?.unselected_at).not.toBeNull();
  });

  it('coche avec GLOW99 revalidé : 5900, remise et code gardés ; code inconnu : 9900', async () => {
    await seed(codeCart());
    await assignLead({ leadId: LEAD, anonymousId: null, cookieAid: null, locale: 'ar', device: 'mobile', now: NOW }, { randomSeed: () => seedFor(ARM_A) });
    expect((await state(true, { couponCode: 'GLOW99' })).body).toMatchObject({ applied: true, upsellCents: 5900, cartTotalCents: 25800 });
    const lead = await leadRow();
    expect(lead.cart_snapshot).toMatchObject({ totalCents: 25800, discountCents: 10000, couponCode: 'GLOW99' });
    expect(lead.cart_snapshot?.items[1]).toMatchObject({ unitPriceCents: 5900, kind: 'upsell' });
    // Renvoyer le même état ne change rien (état, pas événement).
    expect((await state(true, { couponCode: 'GLOW99' })).body).toMatchObject({ upsellCents: 5900, cartTotalCents: 25800 });
    expect((await leadRow()).cart_snapshot?.items).toHaveLength(2);
    // Code retiré ou inconnu : prix sans code.
    expect((await state(true, { couponCode: 'FAUX99' })).body).toMatchObject({ upsellCents: 9900, cartTotalCents: 29800 });
  });

  it('le prix suit l\'offre en base au moment de la coche', async () => {
    await seed();
    await assignLead({ leadId: LEAD, anonymousId: null, cookieAid: null, locale: 'fr', device: 'mobile', now: NOW }, { randomSeed: () => seedFor(ARM_A) });
    await exec(`UPDATE upsell_offer SET lines = $1::jsonb`, [JSON.stringify([{ ...OFFER.lines[0], unitPriceCents: 10900 }])]);
    expect((await state(true)).body).toMatchObject({ upsellCents: 10900, cartTotalCents: 30800 });
  });

  it('fiche du témoin : la coche est ignorée, le panier ne change pas', async () => {
    await seed();
    await assignLead({ leadId: LEAD, anonymousId: null, cookieAid: null, locale: 'fr', device: 'mobile', now: NOW }, { randomSeed: () => seedFor(ARM_CONTROL) });
    expect((await state(true)).body).toMatchObject({ applied: true, isControl: true, selected: false, upsellCents: 0, cartTotalCents: 19900 });
    expect((await leadRow()).cart_snapshot?.items).toEqual([MAIN_ITEM]);
  });

  it('assign par la route, puis offre archivée après la coche : la ligne quitte le panier', async () => {
    await seed();
    // Le bras se force par un lien de recette signé (revue I3) : clé de bras + jeton.
    process.env.PRICE_QUOTE_SECRET = 'secret-de-test-pour-les-liens-de-recette-0123';
    const recipe = { forcedArmKey: 'a', forcedArmToken: signUpsellForceToken({ experimentId: EXPERIMENT, armKey: 'a' }) ?? '' };
    const assigned = await patch({ action: 'assign', locale: 'fr', device: 'mobile', ...recipe });
    expect(assigned.body).toMatchObject({ applied: true, armId: ARM_A, isControl: false, selected: false, cartTotalCents: 19900 });
    await state(true);
    expect((await leadRow()).cart_snapshot?.items).toHaveLength(2);
    // Retour sur la fiche : la réponse du tirage reprend la coche.
    expect((await patch({ action: 'assign', locale: 'fr', device: 'mobile', ...recipe })).body).toMatchObject({
      selected: true,
      upsellCents: 9900,
      cartTotalCents: 29800,
    });
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    await exec(`UPDATE upsell_offer SET status = 'archived'`);
    expect((await state(true)).body).toMatchObject({ applied: false, reason: 'offer_unavailable' });
    const lead = await leadRow();
    expect(lead.cart_snapshot?.items).toEqual([MAIN_ITEM]);
    expect(lead.upsell_state).toMatchObject({ selected: false, upsellCents: 0 });
    expect(await assignmentRow()).toMatchObject({ selected_final: false });
  });

  it('service coupé : 200 upsell_off, la fiche n\'est pas touchée', async () => {
    await seed();
    await exec(`UPDATE upsell_settings SET enabled = false WHERE id = 'default'`);
    expect((await state(true)).body).toMatchObject({ applied: false, reason: 'upsell_off' });
    shared.envOn = false;
    const query = vi.spyOn(bench.client, 'query');
    expect((await patch({ action: 'assign', locale: 'fr' })).body).toMatchObject({ applied: false, reason: 'upsell_off' });
    expect(query).not.toHaveBeenCalled();
    query.mockRestore();
    expect(await leadRow()).toMatchObject({ cart_total_cents: 19900, upsell_state: null });
    expect(await assignmentRow()).toBeNull();
  });
});

describe('upsertWizardLead — retour à l\'étape 1 (AR09)', () => {
  const checkLead = async (cart: LeadCartSnapshot = plainCart()) => {
    await seed(cart);
    await assignLead({ leadId: LEAD, anonymousId: null, cookieAid: null, locale: 'fr', device: 'mobile', now: NOW }, { randomSeed: () => seedFor(ARM_A) });
    await state(true, cart.couponCode ? { couponCode: cart.couponCode } : {});
  };

  it('case cochée, le navigateur renvoie le panier d\'un kit : le choix n\'est pas effacé', async () => {
    await checkLead();
    const row = await wizardLeadRepo.upsertWizardLead(LEAD, resend(plainCart()));
    expect(row.cartTotalCents).toBe(29800);
    const lead = await leadRow();
    expect(lead.cart_snapshot?.items).toHaveLength(2);
    expect(lead.cart_snapshot?.items[1]).toMatchObject({ name: 'Kit duo', unitPriceCents: 9900, kind: 'upsell' });
    expect(lead.upsell_state).toMatchObject({ selected: true, upsellCents: 9900 });
  });

  it('le navigateur renvoie un panier composé au prix faux : le serveur range le prix de l\'offre', async () => {
    await checkLead();
    const forged: LeadCartSnapshot = {
      items: [MAIN_ITEM, { sku: SKU, name: 'Kit duo', quantity: 1, unitPriceCents: 100, kind: 'upsell' } as LeadCartSnapshot['items'][number]],
      totalCents: 20000,
      currency: 'MAD',
    };
    await wizardLeadRepo.upsertWizardLead(LEAD, resend(forged));
    const lead = await leadRow();
    expect(lead.cart_total_cents).toBe(29800);
    expect(lead.cart_snapshot?.items[1]).toMatchObject({ unitPriceCents: 9900, kind: 'upsell' });
  });

  it('un code promo saisi au retour à l\'étape 1 met la ligne au prix avec code', async () => {
    await checkLead();
    await wizardLeadRepo.upsertWizardLead(LEAD, resend(codeCart()));
    const lead = await leadRow();
    expect(lead.cart_snapshot).toMatchObject({ totalCents: 25800, discountCents: 10000, couponCode: 'GLOW99' });
    expect(lead.upsell_state).toMatchObject({ selected: true, upsellCents: 5900 });
  });

  it('case non cochée : une ligne d\'upsell envoyée par le navigateur n\'est pas rangée', async () => {
    await seed();
    await assignLead({ leadId: LEAD, anonymousId: null, cookieAid: null, locale: 'fr', device: 'mobile', now: NOW }, { randomSeed: () => seedFor(ARM_A) });
    const forged: LeadCartSnapshot = {
      items: [MAIN_ITEM, { sku: SKU, name: 'Kit duo', quantity: 1, unitPriceCents: 100, kind: 'upsell' } as LeadCartSnapshot['items'][number]],
      totalCents: 20000,
      currency: 'MAD',
    };
    await wizardLeadRepo.upsertWizardLead(LEAD, resend(forged));
    const lead = await leadRow();
    expect(lead.cart_snapshot?.items).toEqual([MAIN_ITEM]);
    expect(lead.cart_total_cents).toBe(19900);
  });

  it('offre archivée entre-temps : le choix tombe, l\'état de la fiche le dit', async () => {
    await checkLead();
    await exec(`UPDATE upsell_offer SET status = 'archived'`);
    await wizardLeadRepo.upsertWizardLead(LEAD, resend(plainCart()));
    const lead = await leadRow();
    expect(lead.cart_snapshot?.items).toEqual([MAIN_ITEM]);
    expect(lead.upsell_state).toMatchObject({ selected: false, upsellCents: 0 });
  });

  it('service coupé : aucune lecture de l\'upsell, le panier reçu est rangé tel quel', async () => {
    await checkLead();
    shared.envOn = false;
    const query = vi.spyOn(bench.client, 'query');
    await wizardLeadRepo.upsertWizardLead(LEAD, resend(plainCart()));
    const sql = query.mock.calls.map((call) => String(call[0])).join('\n');
    query.mockRestore();
    expect(sql).not.toContain('upsell_settings');
    expect(sql).not.toContain('upsell_offer');
    const lead = await leadRow();
    expect(lead.cart_snapshot?.items).toEqual([MAIN_ITEM]);
    expect(lead.cart_total_cents).toBe(19900);

    // Interrupteur de l'admin coupé : une seule lecture, celle du réglage.
    shared.envOn = true;
    await exec(`UPDATE upsell_settings SET enabled = false WHERE id = 'default'`);
    const second = vi.spyOn(bench.client, 'query');
    await wizardLeadRepo.upsertWizardLead(LEAD, resend(plainCart()));
    const secondSql = second.mock.calls.map((call) => String(call[0])).join('\n');
    second.mockRestore();
    expect(secondSql).toContain('upsell_settings');
    expect(secondSql).not.toContain('upsell_offer');
    expect((await leadRow()).cart_snapshot?.items).toEqual([MAIN_ITEM]);
  });

  it('fiche sans upsell : le panier rangé est exactement le panier reçu (comme aujourd\'hui)', async () => {
    await seed();
    const received = codeCart();
    const row = await wizardLeadRepo.upsertWizardLead(LEAD, resend(received));
    expect(row.cartSnapshot).toEqual(received);
    expect(row.cartTotalCents).toBe(19900);
    expect(row.upsellState).toBeNull();
  });

  it('panne à la lecture de l\'upsell : l\'étape 1 passe quand même, lignes principales rangées', async () => {
    await checkLead();
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    await exec(`ALTER TABLE upsell_offer RENAME TO upsell_offer_absente`);
    try {
      const row = await wizardLeadRepo.upsertWizardLead(LEAD, resend(plainCart()));
      expect(row.cartTotalCents).toBe(19900);
      expect(warn).toHaveBeenCalledWith('upsell.state.failed', expect.objectContaining({ leadId: LEAD, step: 'recompose' }));
    } finally {
      await exec(`ALTER TABLE upsell_offer_absente RENAME TO upsell_offer`);
    }
  });
});
