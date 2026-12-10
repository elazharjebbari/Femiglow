// @vitest-environment node
/**
 * Affectation côté serveur (UPS-032), sur un vrai PostgreSQL en mémoire :
 * appels simultanés, coupe-circuit, bras forcé, recette sur brouillon (ML-1),
 * graine injectée, reprise du bras, fiche non éligible, exposition et coche.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { productStock } from '@/lib/db/schema';
import { logger } from '@/lib/logging/logger';
import { loadUpsellExamples } from '@/lib/upsell/__fixtures__';
import { createUpsellTestDb, type UpsellTestDb } from '@/test/upsell/pglite';

const envSwitch = vi.hoisted(() => ({ on: true }));
vi.mock('./config', async (original) => ({
  ...(await original<typeof import('./config')>()),
  isUpsellEnvOn: () => envSwitch.on,
}));

import { assignLead, recordUpsellState, toStateSkipReason, type AssignInput, type RecordStateInput } from './assignment';
import { UPSELL_LOG, UPSELL_REVIEW_LOG } from './contracts';
import { allocate } from './experiment/allocate';
import { signUpsellForceToken } from './force-token';
import { getUpsellArmStats } from './stats/queries';

let bench: UpsellTestDb;

const examples = loadUpsellExamples();
const OFFER = examples.upsell_offer;
const EXPERIMENT = examples.upsell_experiment.id;
const EXPERIMENT_KEY = 'duo-lancement';
const ARM_CONTROL = 'uar_temoin00000000000001';
const ARM_A = 'uar_brasa000000000000001';
const ARM_B = 'uar_brasb000000000000001';
const SKU = 'FEMI-KIT-100';
const LEAD = 'cl_test00000000000000001';
const LEAD_2 = 'cl_test00000000000000002';
const PHONE = '+212612345678';
const FIRST_NAME = 'Khadija';
const NOW = new Date('2026-12-14T10:00:00.000Z');
const later = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);

const ARMS = examples.upsell_arm.map((arm) => ({ id: arm.id, key: arm.key, isControl: arm.is_control, weightBp: arm.weight_bp }));
/** Bras que donne une graine, d'après le même calcul pur que le service. */
const armOf = (seed: string): string => {
  const drawn = allocate(EXPERIMENT_KEY, seed, ARMS);
  if (!drawn.ok) throw new Error('tirage impossible');
  return drawn.armId;
};
/** Une graine qui tombe sur le bras voulu. */
const seedFor = (armId: string): string => {
  for (let i = 0; i < 500; i += 1) if (armOf(`graine-${i}`) === armId) return `graine-${i}`;
  throw new Error('aucune graine trouvée');
};

const exec = (sql: string, params: unknown[] = []) => bench.client.query(sql, params);
const count = async (where = 'true'): Promise<number> => {
  const result = await bench.client.query<{ n: number }>(`SELECT count(*)::int AS n FROM upsell_assignment WHERE ${where}`);
  return result.rows[0]?.n ?? -1;
};
const rowOf = async (leadId: string) => {
  const result = await bench.client.query<Record<string, unknown>>(`SELECT * FROM upsell_assignment WHERE chat_lead_id = $1`, [leadId]);
  return result.rows[0] ?? null;
};
const leadState = async (leadId: string) => {
  const result = await bench.client.query<{ upsell_state: Record<string, unknown> | null }>(`SELECT upsell_state FROM chat_lead WHERE id = $1`, [leadId]);
  return result.rows[0]?.upsell_state ?? null;
};

async function insertLead(id: string): Promise<void> {
  const cart = { items: [{ sku: SKU, name: 'Pack FemiGlow', quantity: 1, unitPriceCents: 19900 }], totalCents: 19900, currency: 'MAD' };
  await exec(`INSERT INTO chat_lead (id, first_name, phone_e164, phone_raw, cart_snapshot, cart_total_cents) VALUES ($1, $2, $3, $3, $4::jsonb, 19900)`, [
    id,
    FIRST_NAME,
    PHONE,
    JSON.stringify(cart),
  ]);
}

async function seed(options: { experimentStatus?: 'running' | 'draft' | 'paused' } = {}): Promise<void> {
  const status = options.experimentStatus ?? 'running';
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
  await exec(`INSERT INTO upsell_experiment (id, key, name, status, started_at) VALUES ($1, $2, 'Lancement', $3, $4)`, [
    EXPERIMENT,
    EXPERIMENT_KEY,
    status,
    status === 'draft' ? null : NOW.toISOString(),
  ]);
  for (const arm of examples.upsell_arm) {
    await exec(
      `INSERT INTO upsell_arm (id, experiment_id, key, label, is_control, presentation_id, base_weight_bp, weight_bp) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [arm.id, arm.experiment_id, arm.key, arm.label, arm.is_control, arm.presentation_id, arm.base_weight_bp, arm.weight_bp],
    );
  }
  await exec(`INSERT INTO product_stock (variant_id, sku, available, reserved, threshold_low, sell_when_out) VALUES ('pvar_0c01jxc1yn4kjp3b', $1, 500, 0, 5, true)`, [SKU]);
  await insertLead(LEAD);
  await insertLead(LEAD_2);
}

const input = (overrides: Partial<AssignInput> = {}): AssignInput => ({
  leadId: LEAD,
  anonymousId: null,
  cookieAid: null,
  locale: 'fr',
  device: 'mobile',
  now: NOW,
  ...overrides,
});

const FORCE_SECRET = 'secret-de-test-pour-les-liens-de-recette-0123';
/** Jeton du lien de recette d'un bras de l'expérience du banc. */
const tokenOf = (armKey: string): string => {
  const token = signUpsellForceToken({ experimentId: EXPERIMENT, armKey });
  if (!token) throw new Error('jeton impossible : secret absent');
  return token;
};
/** Ce que porte un lien de recette `?upsell=<clé>&k=<jeton>`. */
const recipe = (armKey: string): Pick<AssignInput, 'forcedArmKey' | 'forcedArmToken'> => ({ forcedArmKey: armKey, forcedArmToken: tokenOf(armKey) });

const stateInput = (overrides: Partial<RecordStateInput> = {}): RecordStateInput => ({
  leadId: LEAD,
  experimentId: EXPERIMENT,
  exposed: true,
  selected: false,
  locale: 'fr',
  device: 'mobile',
  promoCodeApplied: false,
  now: later(10),
  ...overrides,
});

beforeAll(async () => {
  bench = await createUpsellTestDb({ bind: true, extraTables: [productStock] });
});

afterAll(async () => {
  await bench.close();
});

beforeEach(async () => {
  envSwitch.on = true;
  process.env.PRICE_QUOTE_SECRET = FORCE_SECRET;
  await bench.client.exec(
    `TRUNCATE upsell_decision_log, upsell_assignment, upsell_arm, upsell_experiment, upsell_presentation, upsell_offer, product_stock, order_items, orders, chat_lead CASCADE`,
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('assignLead — tirage', () => {
  it('hasard injecté : le bras est celui que donne la graine, et l\'état de la fiche est écrit', async () => {
    await seed();
    const out = await assignLead(input(), { randomSeed: () => seedFor(ARM_B) });
    expect(out).toMatchObject({
      status: 'assigned',
      experimentId: EXPERIMENT,
      armId: ARM_B,
      isControl: false,
      presentationId: 'upr_cartephotob000000001',
      offerId: OFFER.id,
      selected: false,
    });
    expect(await count()).toBe(1);
    expect(await rowOf(LEAD)).toMatchObject({ arm_id: ARM_B, forced: false, locale: 'fr', device: 'mobile', exposed_at: null, selected_final: false });
    expect(await leadState(LEAD)).toEqual({
      experimentId: EXPERIMENT,
      armId: ARM_B,
      offerId: OFFER.id,
      presentationId: 'upr_cartephotob000000001',
      exposed: false,
      selected: false,
      upsellCents: 0,
    });
  });

  it('sans source injectée : une graine cryptographique est tirée, un bras de l\'expérience est rendu', async () => {
    await seed();
    const out = await assignLead(input());
    expect(out.status).toBe('assigned');
    expect(ARMS.map((arm) => arm.id)).toContain(out.status === 'assigned' ? out.armId : '');
  });

  it('témoin : ni présentation ni offre', async () => {
    await seed();
    const out = await assignLead(input(), { randomSeed: () => seedFor(ARM_CONTROL) });
    expect(out).toMatchObject({ status: 'assigned', armId: ARM_CONTROL, isControl: true, presentationId: null, offerId: null });
    expect(await leadState(LEAD)).toMatchObject({ armId: ARM_CONTROL, offerId: null, presentationId: null });
  });

  it('deux appels simultanés : une seule ligne, le même bras rendu', async () => {
    await seed();
    const [first, second] = await Promise.all([
      assignLead(input(), { randomSeed: () => seedFor(ARM_A) }),
      assignLead(input(), { randomSeed: () => seedFor(ARM_B) }),
    ]);
    expect(await count()).toBe(1);
    const row = await rowOf(LEAD);
    expect(first).toMatchObject({ armId: row?.arm_id });
    expect(second).toMatchObject({ armId: row?.arm_id });
    expect([first.status, second.status].sort()).toEqual(['assigned', 'existing']);
  });

  it('collant par fiche : un second appel rend la ligne existante, même avec une autre graine', async () => {
    await seed();
    await assignLead(input(), { randomSeed: () => seedFor(ARM_A) });
    const again = await assignLead(input({ now: later(60) }), { randomSeed: () => seedFor(ARM_B) });
    expect(again).toMatchObject({ status: 'existing', armId: ARM_A });
    expect(await count()).toBe(1);
  });

  it('même visiteuse, nouvelle fiche : elle reprend son bras', async () => {
    await seed();
    await assignLead(input({ cookieAid: 'aid_visiteuse_1' }), { randomSeed: () => seedFor(ARM_A) });
    const out = await assignLead(input({ leadId: LEAD_2, cookieAid: 'aid_visiteuse_1' }), { randomSeed: () => seedFor(ARM_B) });
    expect(out).toMatchObject({ status: 'reused', armId: ARM_A });
    expect(await count()).toBe(2);
    // Bras arrêté entre-temps : nouveau tirage avec les poids courants.
    await exec(`DELETE FROM upsell_assignment WHERE chat_lead_id = $1`, [LEAD_2]);
    await exec(`UPDATE upsell_arm SET status = 'paused', weight_bp = 0 WHERE id = $1`, [ARM_A]);
    await exec(`UPDATE upsell_arm SET weight_bp = 5000 WHERE id = $1`, [ARM_B]);
    const redrawn = await assignLead(input({ leadId: LEAD_2, cookieAid: 'aid_visiteuse_1' }), { randomSeed: () => 'graine-0' });
    expect(redrawn.status).toBe('assigned');
    expect(redrawn.status === 'assigned' ? redrawn.armId : ARM_A).not.toBe(ARM_A);
  });

  it('fiche affectée dont le navigateur n\'a pas attendu la réponse : comptée dans son bras, sans exposition (AR24)', async () => {
    await seed();
    await assignLead(input(), { randomSeed: () => seedFor(ARM_A) });
    const stats = await getUpsellArmStats({ experimentId: EXPERIMENT, now: later(3600 * 2) });
    const armA = stats.find((arm) => arm.armId === ARM_A);
    expect(armA).toMatchObject({ assigned: 1, exposed: 0 });
    expect((await rowOf(LEAD))?.exposed_at).toBeNull();
  });
});

describe('assignLead — coupé, hors périmètre, fiche', () => {
  it('CHECKOUT_UPSELL coupé : aucune requête, aucune ligne, skipped ; le forçage est ignoré', async () => {
    await seed();
    envSwitch.on = false;
    const query = vi.spyOn(bench.client, 'query');
    expect(await assignLead(input({ forcedArmKey: 'a' }))).toEqual({ status: 'skipped', reason: 'env_off' });
    expect(query).not.toHaveBeenCalled();
    query.mockRestore();
    expect(await count()).toBe(0);
    expect(await leadState(LEAD)).toBeNull();
  });

  it('interrupteur de l\'admin coupé : aucune ligne, skipped ; le forçage est ignoré', async () => {
    await seed();
    await exec(`UPDATE upsell_settings SET enabled = false WHERE id = 'default'`);
    expect(await assignLead(input())).toEqual({ status: 'skipped', reason: 'settings_off' });
    expect(await assignLead(input({ forcedArmKey: 'a' }))).toEqual({ status: 'skipped', reason: 'settings_off' });
    expect(await count()).toBe(0);
  });

  it('ancienne étape 2, expérience en pause, aucune expérience', async () => {
    await seed();
    expect(await assignLead(input({ step2Variant: 'control' }))).toEqual({ status: 'skipped', reason: 'out_of_scope' });
    await exec(`UPDATE upsell_experiment SET status = 'paused'`);
    expect(await assignLead(input())).toEqual({ status: 'skipped', reason: 'experiment_paused' });
    await exec(`DELETE FROM upsell_arm`);
    await exec(`DELETE FROM upsell_experiment`);
    expect(await assignLead(input())).toEqual({ status: 'skipped', reason: 'no_experiment' });
    expect(await count()).toBe(0);
  });

  it('fiche inconnue, fiche qui a déjà commandé', async () => {
    await seed();
    expect(await assignLead(input({ leadId: 'cl_inconnue000000000001' }))).toEqual({ status: 'skipped', reason: 'lead_not_found' });
    await exec(`UPDATE chat_lead SET purchased_at = now() WHERE id = $1`, [LEAD]);
    expect(await assignLead(input())).toEqual({ status: 'skipped', reason: 'lead_already_purchased' });
    expect(await count()).toBe(0);
  });

  it('fiche non éligible (langue, rupture connue) : elle n\'entre pas dans l\'expérience', async () => {
    await seed();
    await exec(`UPDATE upsell_offer SET eligibility = '{"locales":["ar"]}'::jsonb`);
    expect(await assignLead(input({ locale: 'fr' }))).toEqual({ status: 'skipped', reason: 'not_eligible' });
    // CO-14 : l'anglais suit le français.
    await exec(`UPDATE upsell_offer SET eligibility = '{"locales":["fr"]}'::jsonb`);
    expect((await assignLead(input({ leadId: LEAD_2, locale: 'en' }))).status).toBe('assigned');
    await exec(`UPDATE product_stock SET available = 1, sell_when_out = false`);
    expect(await assignLead(input())).toEqual({ status: 'skipped', reason: 'not_eligible' });
    expect(await count()).toBe(1);
  });

  it('poids dont la somme n\'est pas 10 000 : skipped, journal d\'erreur avec la somme', async () => {
    await seed();
    await exec(`UPDATE upsell_arm SET weight_bp = 2000 WHERE id = $1`, [ARM_A]);
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    expect(await assignLead(input())).toEqual({ status: 'skipped', reason: 'weights_invalid' });
    expect(error).toHaveBeenCalledWith(UPSELL_LOG.assignmentWeightsInvalid, expect.objectContaining({ experiment: EXPERIMENT, sum_bp: 9500 }));
    expect(await count()).toBe(0);
  });

  it('panne de la base : skipped storage_error, journal, aucune exception', async () => {
    await seed();
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    vi.spyOn(bench.client, 'query').mockRejectedValue(new Error('base en panne'));
    expect(await assignLead(input())).toEqual({ status: 'skipped', reason: 'storage_error' });
    expect(error).toHaveBeenCalledWith(UPSELL_LOG.assignmentFailed, expect.objectContaining({ code: 'assign' }));
  });

  it('correspondance des raisons vers celles de la route', () => {
    expect(toStateSkipReason('env_off')).toBe('upsell_off');
    expect(toStateSkipReason('settings_off')).toBe('upsell_off');
    expect(toStateSkipReason('forced_off')).toBe('upsell_off');
    expect(toStateSkipReason('no_experiment')).toBe('experiment_not_running');
    expect(toStateSkipReason('experiment_paused')).toBe('experiment_not_running');
    expect(toStateSkipReason('out_of_scope')).toBe('experiment_not_running');
    expect(toStateSkipReason('weights_invalid')).toBe('experiment_not_running');
    expect(toStateSkipReason('lead_already_purchased')).toBe('lead_frozen');
    expect(toStateSkipReason('lead_not_found')).toBe('lead_not_found');
    expect(toStateSkipReason('not_eligible')).toBe('not_eligible');
    expect(toStateSkipReason('storage_error')).toBe('storage_error');
  });
});

describe('assignLead — bras forcé pour la recette (AR21), par lien de recette signé [revue I3]', () => {
  it('lien de recette signé : bras imposé, ligne forced, exclue des statistiques', async () => {
    await seed();
    const out = await assignLead(input(recipe('b')), { randomSeed: () => seedFor(ARM_A) });
    expect(out).toMatchObject({ status: 'forced', armId: ARM_B, isControl: false, offerId: OFFER.id });
    expect(await rowOf(LEAD)).toMatchObject({ arm_id: ARM_B, forced: true });
    const stats = await getUpsellArmStats({ experimentId: EXPERIMENT, now: later(3600 * 2) });
    expect(stats.reduce((sum, arm) => sum + arm.assigned, 0)).toBe(0);
    expect(await leadState(LEAD)).toMatchObject({ armId: ARM_B, selected: false });
  });

  it('?upsell=<clé> SEUL ne force plus rien : tirage normal, ligne non forcée, comptée', async () => {
    await seed();
    const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
    const out = await assignLead(input({ forcedArmKey: 'b' }), { randomSeed: () => seedFor(ARM_A) });
    expect(out).toMatchObject({ status: 'assigned', armId: ARM_A });
    expect(await rowOf(LEAD)).toMatchObject({ arm_id: ARM_A, forced: false });
    expect(await count('forced')).toBe(0);
    expect(info).toHaveBeenCalledWith(UPSELL_REVIEW_LOG.forceRefused, { experiment: EXPERIMENT, leadId: LEAD, token: 'absent' });
  });

  it.each([
    ['jeton inventé', () => 'A'.repeat(43)],
    ['jeton d\'un autre bras', () => tokenOf('a')],
    ['jeton du même bras dans une autre expérience', () => signUpsellForceToken({ experimentId: 'uex_autre000000000000001', armKey: 'b' }) ?? ''],
    ['jeton tronqué', () => tokenOf('b').slice(0, 30)],
    ['jeton trop long', () => 'x'.repeat(65)],
  ])('%s : aucun forçage, tirage normal', async (_label, token) => {
    await seed();
    const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
    const out = await assignLead(input({ forcedArmKey: 'b', forcedArmToken: token() }), { randomSeed: () => seedFor(ARM_A) });
    expect(out).toMatchObject({ status: 'assigned', armId: ARM_A });
    expect(await count('forced')).toBe(0);
    expect(info).toHaveBeenCalledWith(UPSELL_REVIEW_LOG.forceRefused, { experiment: EXPERIMENT, leadId: LEAD, token: 'invalid' });
  });

  it('sans secret sur le serveur : aucun forçage possible, même avec un jeton fait avec le bon secret', async () => {
    await seed();
    const token = tokenOf('b');
    delete process.env.PRICE_QUOTE_SECRET;
    const out = await assignLead(input({ forcedArmKey: 'b', forcedArmToken: token }), { randomSeed: () => seedFor(ARM_A) });
    expect(out).toMatchObject({ status: 'assigned', armId: ARM_A });
    expect(await count('forced')).toBe(0);
  });

  it('une fiche déjà tirée (témoin) n\'est JAMAIS réécrite par un lien de recette, même signé : AR01 tient', async () => {
    await seed();
    await assignLead(input(), { randomSeed: () => seedFor(ARM_CONTROL) });
    const before = await rowOf(LEAD);
    const stateBefore = await leadState(LEAD);
    const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
    const out = await assignLead(input({ ...recipe('a'), now: later(30) }));
    expect(out).toMatchObject({ status: 'existing', armId: ARM_CONTROL, isControl: true, offerId: null });
    expect(await rowOf(LEAD)).toEqual(before);
    expect(await leadState(LEAD)).toEqual(stateBefore);
    expect(await count()).toBe(1);
    expect(await count('forced')).toBe(0);
    expect(info).toHaveBeenCalledWith(UPSELL_REVIEW_LOG.forceKept, { experiment: EXPERIMENT, arm: ARM_CONTROL, leadId: LEAD });
    // Elle reste comptée dans son bras.
    const stats = await getUpsellArmStats({ experimentId: EXPERIMENT, now: later(3600 * 2) });
    expect(stats.find((arm) => arm.armId === ARM_CONTROL)?.assigned).toBe(1);
  });

  it('une fiche de recette (déjà forcée) peut changer de bras par un autre lien signé ; une fois commandée, plus rien ne bouge', async () => {
    await seed();
    await assignLead(input(recipe('a')));
    const out = await assignLead(input({ ...recipe('b'), now: later(30) }));
    expect(out).toMatchObject({ status: 'forced', armId: ARM_B });
    expect(await count()).toBe(1);
    expect(await rowOf(LEAD)).toMatchObject({ arm_id: ARM_B, forced: true });
    await exec(`UPDATE upsell_assignment SET order_id = 'o_1', order_net_cents = 15800 WHERE chat_lead_id = $1`, [LEAD]);
    await assignLead(input({ ...recipe('a'), now: later(60) }));
    expect(await rowOf(LEAD)).toMatchObject({ arm_id: ARM_B, forced: true });
  });

  it('?upsell=off : rien d\'écrit, sans jeton ; clé inconnue, même « signée » : tirage normal, non forcé', async () => {
    await seed();
    expect(await assignLead(input({ forcedArmKey: 'off' }))).toEqual({ status: 'skipped', reason: 'forced_off' });
    expect(await count()).toBe(0);
    const out = await assignLead(input(recipe('zz')), { randomSeed: () => seedFor(ARM_A) });
    expect(out).toMatchObject({ status: 'assigned', armId: ARM_A });
    expect(await count('forced')).toBe(0);
  });

  it('ML-1 — aucune expérience servie : seul un lien signé désigne un bras du brouillon le plus récent ; la clé seule, rien', async () => {
    await seed({ experimentStatus: 'draft' });
    expect(await assignLead(input())).toEqual({ status: 'skipped', reason: 'no_experiment' });
    expect(await assignLead(input({ forcedArmKey: 'a' }))).toEqual({ status: 'skipped', reason: 'no_experiment' });
    expect(await assignLead(input({ forcedArmKey: 'a', forcedArmToken: tokenOf('b') }))).toEqual({ status: 'skipped', reason: 'no_experiment' });
    expect(await count()).toBe(0);
    const out = await assignLead(input(recipe('a')));
    expect(out).toMatchObject({ status: 'forced', experimentId: EXPERIMENT, armId: ARM_A });
    expect(await rowOf(LEAD)).toMatchObject({ forced: true, arm_id: ARM_A });
  });

  it('ML-1 — brouillon dont la présentation du bras n\'est pas publiée, ou l\'offre pas active : rien', async () => {
    await seed({ experimentStatus: 'draft' });
    await exec(`UPDATE upsell_presentation SET status = 'draft' WHERE id = 'upr_cartecasea0000000001'`);
    expect(await assignLead(input(recipe('a')))).toEqual({ status: 'skipped', reason: 'not_eligible' });
    await exec(`UPDATE upsell_offer SET status = 'draft'`);
    expect(await assignLead(input(recipe('b')))).toEqual({ status: 'skipped', reason: 'not_eligible' });
    expect(await count()).toBe(0);
  });
});

describe('journaux upsell.assignment.*', () => {
  it('aucun téléphone ni prénom, quel que soit le chemin', async () => {
    await seed();
    const calls: unknown[][] = [];
    for (const level of ['debug', 'info', 'warn', 'error'] as const) {
      vi.spyOn(logger, level).mockImplementation((...args: unknown[]) => {
        calls.push(args);
      });
    }
    await assignLead(input(), { randomSeed: () => seedFor(ARM_A) });
    await assignLead(input({ leadId: LEAD_2, ...recipe('b') }));
    await assignLead(input({ leadId: LEAD_2, forcedArmKey: 'b' }));
    await assignLead(input({ leadId: 'cl_inconnue000000000001' }));
    await recordUpsellState(stateInput({ selected: true }));
    await exec(`UPDATE upsell_arm SET weight_bp = 1 WHERE id = $1`, [ARM_A]);
    await exec(`INSERT INTO chat_lead (id, first_name, phone_e164) VALUES ('cl_test00000000000000003', $1, $2)`, [FIRST_NAME, PHONE]);
    await assignLead(input({ leadId: 'cl_test00000000000000003' }));
    expect(calls.length).toBeGreaterThanOrEqual(4);
    const text = JSON.stringify(calls);
    expect(text).toContain(UPSELL_LOG.assignmentCreated);
    expect(text).not.toContain(PHONE);
    expect(text).not.toContain(PHONE.replace('+212', '0'));
    expect(text).not.toContain(FIRST_NAME);
  });
});

describe('recordUpsellState — exposition et coche', () => {
  it('exposition une seule fois, coche, décoche ; l\'offre est relue en base', async () => {
    await seed();
    await assignLead(input(), { randomSeed: () => seedFor(ARM_A) });
    const seen = await recordUpsellState(stateInput({ armId: ARM_A }));
    expect(seen).toMatchObject({ status: 'recorded', armId: ARM_A, isControl: false, selected: false, exposed: true });
    const checked = await recordUpsellState(stateInput({ armId: ARM_A, selected: true, now: later(20) }));
    expect(checked).toMatchObject({ status: 'recorded', selected: true });
    expect(checked.status === 'recorded' ? checked.offer?.id : null).toBe(OFFER.id);
    expect(checked.status === 'recorded' ? checked.lines[0]?.unitPriceCents : null).toBe(9900);
    await recordUpsellState(stateInput({ armId: ARM_A, selected: false, now: later(30) }));
    const row = await rowOf(LEAD);
    expect(row).toMatchObject({ selected_final: false });
    expect((row?.exposed_at as Date).toISOString()).toBe(later(10).toISOString());
    expect((row?.selected_at as Date).toISOString()).toBe(later(20).toISOString());
    expect((row?.unselected_at as Date).toISOString()).toBe(later(30).toISOString());
  });

  it('le bras de la fiche fait autorité : un autre bras en écho est ignoré ; un bras étranger est refusé', async () => {
    await seed();
    await assignLead(input(), { randomSeed: () => seedFor(ARM_A) });
    expect(await recordUpsellState(stateInput({ armId: ARM_B, selected: true }))).toMatchObject({ status: 'recorded', armId: ARM_A });
    expect(await recordUpsellState(stateInput({ armId: 'uar_etranger000000000001', selected: true }))).toMatchObject({
      status: 'skipped',
      reason: 'unknown_arm',
    });
  });

  it('une fiche du témoin ne coche jamais ; son exposition fictive est enregistrée', async () => {
    await seed();
    await assignLead(input(), { randomSeed: () => seedFor(ARM_CONTROL) });
    const out = await recordUpsellState(stateInput({ selected: true }));
    expect(out).toMatchObject({ status: 'recorded', isControl: true, selected: false, offer: null, lines: [] });
    const row = await rowOf(LEAD);
    expect(row).toMatchObject({ selected_final: false, selected_at: null });
    expect(row?.exposed_at).not.toBeNull();
  });

  it('raisons : coupé, fiche inconnue, fiche figée, expérience plus servie, fiche hors expérience, offre archivée, non éligible', async () => {
    await seed();
    expect(await recordUpsellState(stateInput())).toMatchObject({ status: 'skipped', reason: 'not_eligible' });
    await assignLead(input(), { randomSeed: () => seedFor(ARM_A) });
    expect(await recordUpsellState(stateInput({ leadId: 'cl_inconnue000000000001' }))).toMatchObject({ status: 'skipped', reason: 'lead_not_found' });
    expect(await recordUpsellState(stateInput({ experimentId: 'uex_inconnue000000000001' }))).toMatchObject({
      status: 'skipped',
      reason: 'experiment_not_running',
    });

    await exec(`UPDATE product_stock SET available = 1, sell_when_out = false`);
    expect(await recordUpsellState(stateInput({ selected: true }))).toMatchObject({ status: 'skipped', reason: 'not_eligible', offerId: OFFER.id });
    // Décocher reste possible en rupture.
    expect(await recordUpsellState(stateInput({ selected: false }))).toMatchObject({ status: 'recorded' });
    await exec(`UPDATE product_stock SET available = 500, sell_when_out = true`);

    await exec(`UPDATE upsell_offer SET status = 'archived'`);
    expect(await recordUpsellState(stateInput({ selected: true }))).toMatchObject({ status: 'skipped', reason: 'offer_unavailable' });
    await exec(`UPDATE upsell_offer SET status = 'active'`);

    await exec(`UPDATE upsell_experiment SET status = 'paused'`);
    expect(await recordUpsellState(stateInput())).toMatchObject({ status: 'skipped', reason: 'experiment_not_running' });
    await exec(`UPDATE upsell_experiment SET status = 'running'`);

    await exec(`UPDATE chat_lead SET purchased_at = now() WHERE id = $1`, [LEAD]);
    expect(await recordUpsellState(stateInput())).toMatchObject({ status: 'skipped', reason: 'lead_frozen' });

    await exec(`UPDATE upsell_settings SET enabled = false WHERE id = 'default'`);
    expect(await recordUpsellState(stateInput())).toEqual({ status: 'skipped', reason: 'upsell_off' });
    envSwitch.on = false;
    const query = vi.spyOn(bench.client, 'query');
    expect(await recordUpsellState(stateInput())).toEqual({ status: 'skipped', reason: 'upsell_off' });
    expect(query).not.toHaveBeenCalled();
  });

  it('sans écho d\'expérience : celle de l\'état de la fiche ; fiche forcée sur un brouillon : servie', async () => {
    await seed({ experimentStatus: 'draft' });
    await assignLead(input(recipe('a')));
    const out = await recordUpsellState(stateInput({ experimentId: null, selected: true }));
    expect(out).toMatchObject({ status: 'recorded', experimentId: EXPERIMENT, armId: ARM_A, selected: true });
  });

  it('panne de la base : storage_error, aucune exception', async () => {
    await seed();
    vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    vi.spyOn(bench.client, 'query').mockRejectedValue(new Error('base en panne'));
    expect(await recordUpsellState(stateInput())).toEqual({ status: 'skipped', reason: 'storage_error' });
  });
});
