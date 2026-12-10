// @vitest-environment node
/**
 * PATCH /api/checkout/lead/[leadId]/upsell (UPS-033) — chaque raison de
 * erreurs.csv répond 200 `applied: false` avec son journal ; corps invalide ;
 * débit ; le panier est recomposé avec l'offre lue en base, jamais avec un prix
 * envoyé. Le service et les dépôts sont simulés : le parcours sur une vraie
 * base est dans `lead-upsell.pglite.integration.test.ts`.
 */
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetMemoryStore } from '@/lib/db/client';
import { logger } from '@/lib/logging/logger';
import { UPSELL_LOG, UPSELL_STATE_SKIP_REASONS, upsellStateResultSchema } from '@/lib/upsell/contracts';
import type { UpsellOfferRow } from '@/lib/upsell/db/schema';

const mocks = vi.hoisted(() => ({
  serviceState: vi.fn(),
  assignLead: vi.fn(),
  recordUpsellState: vi.fn(),
  patchUpsell: vi.fn(),
  getLead: vi.fn(),
  recordState: vi.fn(),
  resolveRedeemableCode: vi.fn(),
}));

vi.mock('@/lib/upsell/serve', () => ({ readUpsellServiceState: mocks.serviceState }));
vi.mock('@/lib/upsell/assignment', async (original) => ({
  ...(await original<typeof import('@/lib/upsell/assignment')>()),
  assignLead: mocks.assignLead,
  recordUpsellState: mocks.recordUpsellState,
}));
vi.mock('@/lib/checkout/repos/lead-repo', async (original) => ({
  ...(await original<typeof import('@/lib/checkout/repos/lead-repo')>()),
  wizardLeadRepo: { patchUpsell: mocks.patchUpsell },
}));
vi.mock('@/lib/upsell/db/repos/assignments', () => ({
  upsellAssignmentsRepo: { getLead: mocks.getLead, recordState: mocks.recordState },
}));
vi.mock('@/lib/coupons/promo-code', () => ({ resolveRedeemableCode: mocks.resolveRedeemableCode }));

const { PATCH } = await import('./route');

const LEAD = 'cl_test00000000000000001';
const EXPERIMENT = 'uex_duolancement00000001';
const ARM_A = 'uar_brasa000000000000001';
const ARM_CONTROL = 'uar_temoin00000000000001';
const OFFER_ID = 'uof_duomaman000000000001';
const PRESENTATION = 'upr_cartecasea0000000001';
const SKU = 'FEMI-KIT-100';

const offer = {
  id: OFFER_ID,
  key: 'duo-maman',
  type: 'extra_unit',
  status: 'active',
  crmLabel: 'Kit duo',
  maxPerOrder: 1,
  eligibility: {},
} as unknown as UpsellOfferRow;
const lines = [
  { sku: SKU, quantity: 1, unitPriceCents: 9900, unitPriceWithCodeCents: 5900, compareAtUnitPriceCents: null, compareAtSource: 'main_net' as const },
];
const cart = (extra: Record<string, unknown> = {}) => ({
  items: [{ sku: SKU, name: 'Pack FemiGlow', quantity: 1, unitPriceCents: 19900 }],
  totalCents: 19900,
  currency: 'MAD',
  ...extra,
});
const leadSnapshot = (extra: Record<string, unknown> = {}) => ({
  id: LEAD,
  purchasedAt: null,
  cartSnapshot: cart(),
  cartTotalCents: 19900,
  upsellState: null,
  ...extra,
});
const recorded = (extra: Record<string, unknown> = {}) => ({
  status: 'recorded',
  experimentId: EXPERIMENT,
  armId: ARM_A,
  isControl: false,
  presentationId: PRESENTATION,
  selected: true,
  exposed: true,
  offer,
  lines,
  lead: leadSnapshot(),
  ...extra,
});

const call = (body: unknown, options: { leadId?: string; ip?: string; cookie?: string } = {}) => {
  const leadId = options.leadId ?? LEAD;
  const headers: Record<string, string> = {};
  if (options.ip) headers['x-forwarded-for'] = options.ip;
  if (options.cookie) headers.cookie = options.cookie;
  return PATCH(
    new NextRequest(`http://t.local/api/checkout/lead/${leadId}/upsell`, {
      method: 'PATCH',
      headers,
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    { params: { leadId } },
  );
};

const ASSIGN = { action: 'assign', locale: 'fr', device: 'mobile' };
const STATE = { action: 'state', experimentId: EXPERIMENT, armId: ARM_A, exposed: true, selected: true, locale: 'fr', device: 'mobile' };

let info: ReturnType<typeof vi.spyOn>;
let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetMemoryStore();
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.serviceState.mockResolvedValue('on');
  mocks.patchUpsell.mockResolvedValue({ id: LEAD });
  mocks.getLead.mockResolvedValue(leadSnapshot());
  mocks.recordState.mockResolvedValue(null);
  mocks.resolveRedeemableCode.mockResolvedValue({ valid: false, reason: 'not_found' });
  info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
  warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function expectSkip(res: Response, reason: string): Promise<void> {
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(upsellStateResultSchema.safeParse(body).success).toBe(true);
  expect(body).toEqual({
    applied: false,
    reason,
    experimentId: null,
    armId: null,
    isControl: false,
    selected: false,
    upsellCents: 0,
    cartTotalCents: null,
  });
}

describe('PATCH …/upsell — chaque raison répond 200, applied false, avec son journal', () => {
  it('upsell_off : service coupé, rien d\'autre n\'est appelé', async () => {
    for (const state of ['env_off', 'settings_off']) {
      mocks.serviceState.mockResolvedValue(state);
      await expectSkip(await call(ASSIGN), 'upsell_off');
      await expectSkip(await call({ ...STATE, couponCode: 'GLOW99' }), 'upsell_off');
    }
    expect(mocks.assignLead).not.toHaveBeenCalled();
    expect(mocks.recordUpsellState).not.toHaveBeenCalled();
    expect(mocks.resolveRedeemableCode).not.toHaveBeenCalled();
    expect(mocks.patchUpsell).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith(UPSELL_LOG.stateSkipped, expect.objectContaining({ leadId: LEAD, reason: 'upsell_off' }));
  });

  it('assign — correspondance des raisons de l\'affectation', async () => {
    const cases: Array<[string, string]> = [
      ['lead_not_found', 'lead_not_found'],
      ['lead_already_purchased', 'lead_frozen'],
      ['no_experiment', 'experiment_not_running'],
      ['experiment_paused', 'experiment_not_running'],
      ['not_eligible', 'not_eligible'],
      ['forced_off', 'upsell_off'],
    ];
    for (const [from, to] of cases) {
      mocks.assignLead.mockResolvedValue({ status: 'skipped', reason: from });
      await expectSkip(await call(ASSIGN), to);
      expect(info).toHaveBeenCalledWith(UPSELL_LOG.stateSkipped, expect.objectContaining({ action: 'assign', reason: to }));
    }
    expect(mocks.patchUpsell).not.toHaveBeenCalled();
  });

  it('state — lead_not_found, lead_frozen, experiment_not_running (information)', async () => {
    for (const reason of ['lead_not_found', 'lead_frozen', 'experiment_not_running'] as const) {
      mocks.recordUpsellState.mockResolvedValue({ status: 'skipped', reason, experimentId: EXPERIMENT });
      await expectSkip(await call(STATE), reason);
      expect(info).toHaveBeenCalledWith(UPSELL_LOG.stateSkipped, expect.objectContaining({ action: 'state', reason }));
    }
    expect(mocks.patchUpsell).not.toHaveBeenCalled();
  });

  it('state — unknown_arm et offer_unavailable (avertissement, avec le bras et l\'offre)', async () => {
    mocks.recordUpsellState.mockResolvedValue({ status: 'skipped', reason: 'unknown_arm', armId: 'uar_etranger000000000001' });
    await expectSkip(await call(STATE), 'unknown_arm');
    expect(warn).toHaveBeenCalledWith(UPSELL_LOG.stateSkipped, expect.objectContaining({ reason: 'unknown_arm', armId: 'uar_etranger000000000001' }));
    mocks.recordUpsellState.mockResolvedValue({ status: 'skipped', reason: 'offer_unavailable', offerId: OFFER_ID });
    await expectSkip(await call(STATE), 'offer_unavailable');
    expect(warn).toHaveBeenCalledWith(UPSELL_LOG.stateSkipped, expect.objectContaining({ reason: 'offer_unavailable', offerId: OFFER_ID }));
  });

  it('state — not_eligible ; une case restée cochée sur la fiche est retirée du panier', async () => {
    const selectedLead = leadSnapshot({
      cartSnapshot: cart({
        items: [...cart().items, { sku: SKU, name: 'Kit duo', quantity: 1, unitPriceCents: 9900, kind: 'upsell' }],
        totalCents: 29800,
      }),
      upsellState: { experimentId: EXPERIMENT, armId: ARM_A, offerId: OFFER_ID, presentationId: PRESENTATION, exposed: true, selected: true, upsellCents: 9900 },
    });
    mocks.recordUpsellState.mockResolvedValue({ status: 'skipped', reason: 'not_eligible', lead: selectedLead, experimentId: EXPERIMENT, armId: ARM_A });
    await expectSkip(await call(STATE), 'not_eligible');
    expect(mocks.patchUpsell).toHaveBeenCalledTimes(1);
    const [, patch] = mocks.patchUpsell.mock.calls[0] ?? [];
    expect(patch.upsellState).toMatchObject({ selected: false, upsellCents: 0 });
    expect(patch.cartSnapshot.items).toHaveLength(1);
    expect(patch.cartSnapshot.totalCents).toBe(19900);
    expect(mocks.recordState).toHaveBeenCalledWith(LEAD, EXPERIMENT, expect.objectContaining({ selected: false }));
  });

  it('storage_error — service en panne ou exception : 200, journal upsell.state.failed (erreur)', async () => {
    mocks.assignLead.mockResolvedValue({ status: 'skipped', reason: 'storage_error' });
    await expectSkip(await call(ASSIGN), 'storage_error');
    mocks.assignLead.mockRejectedValue(new Error('base en panne'));
    await expectSkip(await call(ASSIGN), 'storage_error');
    mocks.recordUpsellState.mockResolvedValue(recorded());
    mocks.patchUpsell.mockRejectedValue(new Error('écriture refusée'));
    await expectSkip(await call(STATE), 'storage_error');
    mocks.serviceState.mockRejectedValue(new Error('réglage illisible'));
    await expectSkip(await call(STATE), 'storage_error');
    expect(error).toHaveBeenCalledTimes(4);
    expect(error).toHaveBeenCalledWith(UPSELL_LOG.stateFailed, expect.objectContaining({ leadId: LEAD, reason: 'storage_error', error: 'écriture refusée' }));
  });

  it('state — fiche figée au moment de l\'écriture : lead_frozen', async () => {
    mocks.recordUpsellState.mockResolvedValue(recorded());
    mocks.patchUpsell.mockResolvedValue(null);
    await expectSkip(await call(STATE), 'lead_frozen');
  });

  it('les huit raisons du contrat sont couvertes par ce fichier', () => {
    expect([...UPSELL_STATE_SKIP_REASONS].sort()).toEqual(
      ['experiment_not_running', 'lead_frozen', 'lead_not_found', 'not_eligible', 'offer_unavailable', 'storage_error', 'unknown_arm', 'upsell_off'].sort(),
    );
  });
});

describe('PATCH …/upsell — action assign', () => {
  it('rend le bras tiré par le serveur ; le cookie fg_aid et le forçage sont transmis', async () => {
    mocks.assignLead.mockResolvedValue({
      status: 'assigned',
      assignmentId: 'uas_x',
      experimentId: EXPERIMENT,
      armId: ARM_A,
      isControl: false,
      presentationId: PRESENTATION,
      offerId: OFFER_ID,
      selected: false,
    });
    const res = await call({ ...ASSIGN, anonymousId: 'aid_corps', forcedArmKey: 'a' }, { cookie: 'fg_aid=aid_cookie' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      applied: true,
      experimentId: EXPERIMENT,
      armId: ARM_A,
      isControl: false,
      selected: false,
      upsellCents: 0,
      cartTotalCents: 19900,
    });
    expect(mocks.assignLead).toHaveBeenCalledWith(
      expect.objectContaining({ leadId: LEAD, cookieAid: 'aid_cookie', anonymousId: 'aid_corps', forcedArmKey: 'a', locale: 'fr', device: 'mobile' }),
    );
    expect(info).toHaveBeenCalledWith(UPSELL_LOG.stateSaved, expect.objectContaining({ action: 'assign', armId: ARM_A }));
  });

  it('[revue I3] le jeton du lien de recette est passé au tirage, qui le vérifie ; sans lui, nul ; un jeton démesuré est refusé (400)', async () => {
    mocks.assignLead.mockResolvedValue({ status: 'skipped', reason: 'no_experiment' });
    await call({ ...ASSIGN, forcedArmKey: 'a', forcedArmToken: 'jeton-du-lien' });
    expect(mocks.assignLead).toHaveBeenLastCalledWith(expect.objectContaining({ forcedArmKey: 'a', forcedArmToken: 'jeton-du-lien' }));
    await call({ ...ASSIGN, forcedArmKey: 'a' });
    expect(mocks.assignLead).toHaveBeenLastCalledWith(expect.objectContaining({ forcedArmKey: 'a', forcedArmToken: null }));
    mocks.assignLead.mockClear();
    const res = await call({ ...ASSIGN, forcedArmKey: 'a', forcedArmToken: 'x'.repeat(65) });
    expect(res.status).toBe(400);
    expect(mocks.assignLead).not.toHaveBeenCalled();
  });

  it('fiche déjà affectée et cochée : la réponse reprend l\'état de la fiche ; le témoin n\'est jamais coché', async () => {
    const assigned = { status: 'existing', assignmentId: 'uas_x', experimentId: EXPERIMENT, armId: ARM_A, isControl: false, presentationId: PRESENTATION, offerId: OFFER_ID, selected: true };
    mocks.assignLead.mockResolvedValue(assigned);
    mocks.getLead.mockResolvedValue(
      leadSnapshot({
        cartTotalCents: 25800,
        upsellState: { experimentId: EXPERIMENT, armId: ARM_A, offerId: OFFER_ID, presentationId: PRESENTATION, exposed: true, selected: true, upsellCents: 5900 },
      }),
    );
    expect(await (await call(ASSIGN)).json()).toMatchObject({ applied: true, selected: true, upsellCents: 5900, cartTotalCents: 25800 });
    mocks.assignLead.mockResolvedValue({ ...assigned, armId: ARM_CONTROL, isControl: true, presentationId: null, offerId: null });
    expect(await (await call(ASSIGN)).json()).toMatchObject({ applied: true, isControl: true, selected: false, upsellCents: 0 });
  });
});

describe('PATCH …/upsell — action state', () => {
  it('coche sans code : ligne d\'upsell au prix sans code de l\'offre lue en base', async () => {
    mocks.recordUpsellState.mockResolvedValue(recorded());
    const res = await call(STATE);
    expect(await res.json()).toEqual({ applied: true, experimentId: EXPERIMENT, armId: ARM_A, isControl: false, selected: true, upsellCents: 9900, cartTotalCents: 29800 });
    const [id, patch] = mocks.patchUpsell.mock.calls[0] ?? [];
    expect(id).toBe(LEAD);
    expect(patch.cartSnapshot.items).toEqual([
      { sku: SKU, name: 'Pack FemiGlow', quantity: 1, unitPriceCents: 19900 },
      { sku: SKU, name: 'Kit duo', quantity: 1, unitPriceCents: 9900, kind: 'upsell' },
    ]);
    expect(patch.upsellState).toEqual({ experimentId: EXPERIMENT, armId: ARM_A, offerId: OFFER_ID, presentationId: PRESENTATION, exposed: true, selected: true, upsellCents: 9900 });
    expect(mocks.resolveRedeemableCode).not.toHaveBeenCalled();
  });

  it('coche avec un code promo revalidé : prix avec code ; crédit de fidélité ou code refusé : prix sans code', async () => {
    mocks.recordUpsellState.mockResolvedValue(recorded({ lead: leadSnapshot({ cartSnapshot: cart({ discountCents: 10000, couponCode: 'GLOW99' }) }) }));
    mocks.resolveRedeemableCode.mockResolvedValue({ valid: true, kind: 'promo', code: 'GLOW99', valueCents: 10000, coupon: {} });
    expect(await (await call({ ...STATE, couponCode: 'GLOW99' })).json()).toMatchObject({ applied: true, upsellCents: 5900, cartTotalCents: 25800 });
    expect(mocks.recordUpsellState).toHaveBeenLastCalledWith(expect.objectContaining({ promoCodeApplied: true }));
    expect(mocks.patchUpsell.mock.calls[0]?.[1].cartSnapshot).toMatchObject({ discountCents: 10000, couponCode: 'GLOW99', totalCents: 25800 });

    mocks.resolveRedeemableCode.mockResolvedValue({ valid: true, kind: 'credit', code: 'FG-ABC', valueCents: 5000, grantCode: 'FG-ABC' });
    expect(await (await call({ ...STATE, couponCode: 'FG-ABC' })).json()).toMatchObject({ upsellCents: 9900 });
    mocks.resolveRedeemableCode.mockResolvedValue({ valid: false, reason: 'expired' });
    expect(await (await call({ ...STATE, couponCode: 'VIEUX' })).json()).toMatchObject({ upsellCents: 9900 });
    mocks.resolveRedeemableCode.mockRejectedValue(new Error('coupons illisibles'));
    expect(await (await call({ ...STATE, couponCode: 'GLOW99' })).json()).toMatchObject({ applied: true, upsellCents: 9900 });
  });

  it('décoche : le panier rangé n\'a plus de ligne d\'upsell', async () => {
    const withLine = cart({ items: [...cart().items, { sku: SKU, name: 'Kit duo', quantity: 1, unitPriceCents: 9900, kind: 'upsell' }], totalCents: 29800 });
    mocks.recordUpsellState.mockResolvedValue(recorded({ selected: false, lead: leadSnapshot({ cartSnapshot: withLine, cartTotalCents: 29800 }) }));
    expect(await (await call({ ...STATE, selected: false })).json()).toMatchObject({ applied: true, selected: false, upsellCents: 0, cartTotalCents: 19900 });
    const patch = mocks.patchUpsell.mock.calls[0]?.[1];
    expect(patch.cartSnapshot.items).toEqual([{ sku: SKU, name: 'Pack FemiGlow', quantity: 1, unitPriceCents: 19900 }]);
    expect(patch.upsellState).toMatchObject({ selected: false, upsellCents: 0 });
  });

  it('témoin : exposition enregistrée, jamais de ligne', async () => {
    mocks.recordUpsellState.mockResolvedValue(recorded({ armId: ARM_CONTROL, isControl: true, presentationId: null, selected: false, offer: null, lines: [] }));
    expect(await (await call(STATE)).json()).toMatchObject({ applied: true, isControl: true, selected: false, upsellCents: 0, cartTotalCents: 19900 });
    expect(mocks.patchUpsell.mock.calls[0]?.[1].cartSnapshot.items).toHaveLength(1);
  });

  it('le panier de la fiche ne peut pas porter la ligne (autre SKU) : not_eligible, coche retirée', async () => {
    const other = cart({ items: [{ sku: 'AUTRE-SKU', name: 'Autre', quantity: 1, unitPriceCents: 19900 }] });
    mocks.recordUpsellState.mockResolvedValue(recorded({ lead: leadSnapshot({ cartSnapshot: other }) }));
    await expectSkip(await call(STATE), 'not_eligible');
    expect(mocks.recordState).toHaveBeenCalledWith(LEAD, EXPERIMENT, expect.objectContaining({ selected: false }));
  });
});

describe('PATCH …/upsell — entrées refusées', () => {
  it('JSON illisible, corps invalide, leadId trop court : 400, rien n\'est appelé', async () => {
    expect((await call('pas du json')).status).toBe(400);
    expect((await call({ action: 'state', locale: 'fr' })).status).toBe(400);
    expect((await call({ action: 'autre', locale: 'fr' })).status).toBe(400);
    expect((await call(ASSIGN, { leadId: 'cl_1' })).status).toBe(400);
    expect(mocks.serviceState).not.toHaveBeenCalled();
  });

  it('un prix envoyé par le navigateur est refusé (schéma strict), jamais utilisé', async () => {
    const res = await call({ ...STATE, unitPriceCents: 100 });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('invalid_input');
    expect(mocks.recordUpsellState).not.toHaveBeenCalled();
  });

  it('aucune clé d\'idempotence : le même état renvoyé deux fois donne deux réponses identiques', async () => {
    mocks.recordUpsellState.mockResolvedValue(recorded());
    const first = await (await call(STATE)).json();
    const second = await (await call(STATE)).json();
    expect(second).toEqual(first);
    expect(mocks.patchUpsell).toHaveBeenCalledTimes(2);
  });

  it('débit : portée upsell_state, 429 au-delà de la limite', async () => {
    mocks.assignLead.mockResolvedValue({ status: 'skipped', reason: 'no_experiment' });
    const { CHECKOUT_RATE_LIMITS } = await import('@/lib/checkout/api/rate-limit-guard');
    for (let i = 0; i < CHECKOUT_RATE_LIMITS.upsell_state; i += 1) {
      expect((await call(ASSIGN, { ip: '41.9.9.9' })).status).toBe(200);
    }
    const res = await call(ASSIGN, { ip: '41.9.9.9' });
    expect(res.status).toBe(429);
    expect((await res.json()).error.code).toBe('rate_limited');
  });
});
