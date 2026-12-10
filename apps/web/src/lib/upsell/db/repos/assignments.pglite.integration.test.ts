// @vitest-environment node
/**
 * Dépôt des affectations et de l'état de la fiche sur un vrai PostgreSQL en
 * mémoire (UPS-022) : unicité, colonnes jamais écrasées, lien de commande,
 * fiche forcée, fiche figée.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { loadUpsellExamples } from '@/lib/upsell/__fixtures__';
import { createUpsellTestDb, type UpsellTestDb } from '@/test/upsell/pglite';

import { upsellAssignmentsRepo, type UpsellAssignmentInput, type UpsellLeadCartSnapshot } from './assignments';

let bench: UpsellTestDb;

const examples = loadUpsellExamples();
const EXPERIMENT = examples.upsell_experiment.id;
const OTHER_EXPERIMENT = 'uex_autre000000000000001';
const ARM_CONTROL = 'uar_temoin00000000000001';
const ARM_A = 'uar_brasa000000000000001';
const ARM_B = 'uar_brasb000000000000001';
const LEAD = 'cl_test00000000000000001';
const LEAD_2 = 'cl_test00000000000000002';
const ORDER = 'o_test0000000000000001';
const ORDER_2 = 'o_test0000000000000002';

const T0 = new Date('2026-12-14T10:00:00.000Z');
const later = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
const iso = (date: Date | null | undefined) => (date ? date.toISOString() : null);

const input = (overrides: Partial<UpsellAssignmentInput> = {}): UpsellAssignmentInput => ({
  experimentId: EXPERIMENT,
  armId: ARM_A,
  chatLeadId: LEAD,
  anonymousId: 'aid_exemple0001',
  locale: 'fr',
  device: 'mobile',
  now: T0,
  ...overrides,
});

const count = async (where = 'true'): Promise<number> => {
  const result = await bench.client.query<{ n: number }>(`SELECT count(*)::int AS n FROM upsell_assignment WHERE ${where}`);
  return result.rows[0]?.n ?? -1;
};

beforeAll(async () => {
  bench = await createUpsellTestDb({ bind: true });
});

afterAll(async () => {
  await bench.close();
});

beforeEach(async () => {
  await bench.client.exec(
    `TRUNCATE upsell_decision_log, upsell_assignment, upsell_arm, upsell_experiment, upsell_presentation, upsell_offer, order_items, orders, chat_lead CASCADE`,
  );
  const offer = examples.upsell_offer;
  await bench.client.query(
    `INSERT INTO upsell_offer (id, key, name, type, status, lines, eligibility, crm_label) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8)`,
    [offer.id, offer.key, offer.name, offer.type, offer.status, JSON.stringify(offer.lines), JSON.stringify(offer.eligibility), offer.crm_label],
  );
  for (const p of examples.upsell_presentation) {
    await bench.client.query(
      `INSERT INTO upsell_presentation (id, offer_id, name, template, status, version) VALUES ($1, $2, $3, $4, $5, $6)`,
      [p.id, p.offer_id, p.name, p.template, p.status, p.version],
    );
  }
  await bench.client.query(
    `INSERT INTO upsell_experiment (id, key, name, status, started_at) VALUES ($1, 'duo-lancement', 'Lancement', 'running', $3), ($2, 'duo-suivante', 'Suivante', 'draft', NULL)`,
    [EXPERIMENT, OTHER_EXPERIMENT, examples.upsell_experiment.started_at],
  );
  for (const arm of examples.upsell_arm) {
    await bench.client.query(
      `INSERT INTO upsell_arm (id, experiment_id, key, label, is_control, presentation_id, base_weight_bp, weight_bp) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [arm.id, arm.experiment_id, arm.key, arm.label, arm.is_control, arm.presentation_id, arm.base_weight_bp, arm.weight_bp],
    );
  }
  await bench.client.query(
    `INSERT INTO upsell_arm (id, experiment_id, key, label, is_control, presentation_id, base_weight_bp, weight_bp)
       VALUES ('uar_autretemoin000000001', $1, 'temoin', 'Témoin', true, NULL, 10000, 10000)`,
    [OTHER_EXPERIMENT],
  );
  await bench.client.query(
    `INSERT INTO chat_lead (id, cart_snapshot, cart_total_cents, last_touched_step) VALUES
       ($1, $3::jsonb, 19900, 'lead'), ($2, NULL, NULL, 'lead')`,
    [LEAD, LEAD_2, JSON.stringify({ items: [{ sku: 'FEMI-KIT-100', name: 'Pack FemiGlow', quantity: 1, unitPriceCents: 19900 }], totalCents: 19900, discountCents: 10000, couponCode: 'GLOW99', currency: 'MAD' })],
  );
  await bench.client.query(`INSERT INTO orders (id) VALUES ($1), ($2)`, [ORDER, ORDER_2]);
});

describe('affectation', () => {
  it('crée la ligne de la fiche : bras, graine, langue, appareil, rien d\'autre', async () => {
    const { assignment, created } = await upsellAssignmentsRepo.insertIfAbsent(input());
    expect(created).toBe(true);
    expect(assignment.id).toMatch(/^uas_[a-z0-9]{16}$/u);
    expect(assignment).toMatchObject({
      experimentId: EXPERIMENT, armId: ARM_A, chatLeadId: LEAD, anonymousId: 'aid_exemple0001', locale: 'fr', device: 'mobile',
      exposedAt: null, selectedAt: null, unselectedAt: null, selectedFinal: false,
      orderId: null, orderNetCents: null, upsellCents: 0, forced: false,
    });
    expect(iso(assignment.assignedAt)).toBe(iso(T0));
    expect(await upsellAssignmentsRepo.getById(assignment.id)).toEqual(assignment);
  });

  it('deux insertions simultanées pour la même fiche et la même expérience : une seule ligne', async () => {
    const [first, second] = await Promise.all([
      upsellAssignmentsRepo.insertIfAbsent(input({ armId: ARM_A })),
      upsellAssignmentsRepo.insertIfAbsent(input({ armId: ARM_B, now: later(1) })),
    ]);
    expect(await count()).toBe(1);
    expect([first.created, second.created].filter(Boolean)).toHaveLength(1);
    // Les deux appels rendent la MÊME ligne : le bras du premier écrit fait autorité.
    expect(second.assignment.id).toBe(first.assignment.id);
    expect(second.assignment.armId).toBe(first.assignment.armId);
  });

  it('dix appels simultanés : toujours une seule ligne, un seul « created »', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, index) => upsellAssignmentsRepo.insertIfAbsent(input({ armId: index % 2 === 0 ? ARM_A : ARM_B, now: later(index) }))),
    );
    expect(await count()).toBe(1);
    expect(results.filter((result) => result.created)).toHaveLength(1);
    expect(new Set(results.map((result) => result.assignment.armId)).size).toBe(1);
  });

  it('un second appel plus tard garde le bras, la date et la graine du premier', async () => {
    const first = await upsellAssignmentsRepo.insertIfAbsent(input());
    const again = await upsellAssignmentsRepo.insertIfAbsent(input({ armId: ARM_CONTROL, anonymousId: 'aid_autre', locale: 'ar', now: later(600) }));
    expect(again.created).toBe(false);
    expect(again.assignment).toEqual(first.assignment);
  });

  it('une ligne par fiche ET par expérience', async () => {
    await upsellAssignmentsRepo.insertIfAbsent(input());
    const other = await upsellAssignmentsRepo.insertIfAbsent(input({ experimentId: OTHER_EXPERIMENT, armId: 'uar_autretemoin000000001', now: later(60) }));
    const second = await upsellAssignmentsRepo.insertIfAbsent(input({ chatLeadId: LEAD_2, armId: ARM_B, now: later(120) }));
    expect(other.created).toBe(true);
    expect(second.created).toBe(true);
    expect(await count()).toBe(3);
    expect((await upsellAssignmentsRepo.listByLead(LEAD)).map((row) => row.experimentId)).toEqual([OTHER_EXPERIMENT, EXPERIMENT]);
    expect(await upsellAssignmentsRepo.getByLeadAndExperiment(LEAD_2, EXPERIMENT)).toMatchObject({ armId: ARM_B });
    expect(await upsellAssignmentsRepo.getByLeadAndExperiment(LEAD_2, OTHER_EXPERIMENT)).toBeNull();
  });

  it('la même graine sur une nouvelle fiche retrouve sa première affectation non forcée', async () => {
    await upsellAssignmentsRepo.upsertForced(input({ chatLeadId: LEAD_2, armId: ARM_B, now: later(-60) }));
    expect(await upsellAssignmentsRepo.findBySeed(EXPERIMENT, 'aid_exemple0001')).toBeNull();
    const first = await upsellAssignmentsRepo.insertIfAbsent(input({ armId: ARM_A }));
    expect(await upsellAssignmentsRepo.findBySeed(EXPERIMENT, 'aid_exemple0001')).toMatchObject({ id: first.assignment.id, armId: ARM_A });
    expect(await upsellAssignmentsRepo.findBySeed(EXPERIMENT, 'aid_inconnue')).toBeNull();
    expect(await upsellAssignmentsRepo.findBySeed(OTHER_EXPERIMENT, 'aid_exemple0001')).toBeNull();
  });
});

describe('fiche forcée (AR21)', () => {
  it('une fiche forcée porte forced = true', async () => {
    const { assignment, created } = await upsellAssignmentsRepo.upsertForced(input({ armId: ARM_B }));
    expect(created).toBe(true);
    expect(assignment).toMatchObject({ armId: ARM_B, forced: true });
    expect(await count('forced')).toBe(1);
    expect(await count('NOT forced')).toBe(0);
  });

  it('une fiche déjà affectée par tirage n\'est JAMAIS réécrite par un forçage [revue I3]', async () => {
    const first = await upsellAssignmentsRepo.insertIfAbsent(input({ armId: ARM_CONTROL }));
    expect(first.assignment.forced).toBe(false);
    const forced = await upsellAssignmentsRepo.upsertForced(input({ armId: ARM_A, now: later(30) }));
    expect(forced.created).toBe(false);
    expect(forced.assignment).toMatchObject({ id: first.assignment.id, armId: ARM_CONTROL, forced: false });
    expect(iso(forced.assignment.updatedAt)).toBe(iso(first.assignment.updatedAt));
    expect(await count()).toBe(1);
    expect(await count('forced')).toBe(0);
  });

  it('une fiche de recette (déjà forcée) passe au nouveau bras imposé, toujours sur une seule ligne', async () => {
    const first = await upsellAssignmentsRepo.upsertForced(input({ armId: ARM_A }));
    const forced = await upsellAssignmentsRepo.upsertForced(input({ armId: ARM_CONTROL, now: later(30) }));
    expect(forced.created).toBe(false);
    expect(forced.assignment).toMatchObject({ id: first.assignment.id, armId: ARM_CONTROL, forced: true });
    expect(iso(forced.assignment.assignedAt)).toBe(iso(T0));
    expect(await count()).toBe(1);
    // Un tirage normal qui suit ne remet pas forced à faux.
    const again = await upsellAssignmentsRepo.insertIfAbsent(input({ armId: ARM_A, now: later(60) }));
    expect(again.assignment).toMatchObject({ armId: ARM_CONTROL, forced: true });
  });

  it('une fiche dont la commande est liée n\'est plus déplacée', async () => {
    await upsellAssignmentsRepo.insertIfAbsent(input({ armId: ARM_A }));
    await upsellAssignmentsRepo.linkOrder(LEAD, EXPERIMENT, { orderId: ORDER, orderNetCents: 9900, upsellCents: 0, now: later(60) });
    const forced = await upsellAssignmentsRepo.upsertForced(input({ armId: ARM_B, now: later(120) }));
    expect(forced.created).toBe(false);
    expect(forced.assignment).toMatchObject({ armId: ARM_A, forced: false, orderId: ORDER });
  });
});

describe('exposition et coche', () => {
  beforeEach(async () => {
    await upsellAssignmentsRepo.insertIfAbsent(input());
  });

  it('exposed_at est posée une fois et jamais écrasée', async () => {
    const seen = await upsellAssignmentsRepo.recordState(LEAD, EXPERIMENT, { exposed: true, selected: false, now: later(8) });
    expect(iso(seen?.exposedAt)).toBe(iso(later(8)));
    expect(seen).toMatchObject({ selectedAt: null, unselectedAt: null, selectedFinal: false });
    const again = await upsellAssignmentsRepo.recordState(LEAD, EXPERIMENT, { exposed: true, selected: false, now: later(40) });
    expect(iso(again?.exposedAt)).toBe(iso(later(8)));
    // Un appel qui ne redit pas l'exposition ne l'efface pas.
    const silent = await upsellAssignmentsRepo.recordState(LEAD, EXPERIMENT, { exposed: false, selected: false, now: later(50) });
    expect(iso(silent?.exposedAt)).toBe(iso(later(8)));
    expect(iso(silent?.updatedAt)).toBe(iso(later(50)));
  });

  it('selected_at garde la première coche ; unselected_at suit la dernière décoche', async () => {
    const step = (seconds: number, selected: boolean) =>
      upsellAssignmentsRepo.recordState(LEAD, EXPERIMENT, { exposed: true, selected, now: later(seconds) });

    const checked = await step(20, true);
    expect(checked).toMatchObject({ selectedFinal: true, unselectedAt: null });
    expect(iso(checked?.selectedAt)).toBe(iso(later(20)));

    const unchecked = await step(30, false);
    expect(unchecked).toMatchObject({ selectedFinal: false });
    expect(iso(unchecked?.selectedAt)).toBe(iso(later(20)));
    expect(iso(unchecked?.unselectedAt)).toBe(iso(later(30)));

    // Une décoche répétée (rien n'était coché) ne déplace pas la date.
    const repeated = await step(35, false);
    expect(iso(repeated?.unselectedAt)).toBe(iso(later(30)));

    const rechecked = await step(40, true);
    expect(rechecked).toMatchObject({ selectedFinal: true });
    expect(iso(rechecked?.selectedAt)).toBe(iso(later(20)));
    expect(iso(rechecked?.unselectedAt)).toBe(iso(later(30)));

    const last = await step(55, false);
    expect(iso(last?.selectedAt)).toBe(iso(later(20)));
    expect(iso(last?.unselectedAt)).toBe(iso(later(55)));
    expect(iso(last?.exposedAt)).toBe(iso(later(20)));
    expect(last).toMatchObject({ selectedFinal: false, armId: ARM_A, forced: false });
    expect(iso(last?.assignedAt)).toBe(iso(T0));
  });

  it('sans affectation dans l\'expérience : rien n\'est écrit', async () => {
    expect(await upsellAssignmentsRepo.recordState(LEAD_2, EXPERIMENT, { exposed: true, selected: true, now: later(5) })).toBeNull();
    expect(await upsellAssignmentsRepo.recordState(LEAD, OTHER_EXPERIMENT, { exposed: true, selected: true, now: later(5) })).toBeNull();
    expect(await upsellAssignmentsRepo.getByLeadAndExperiment(LEAD, EXPERIMENT)).toMatchObject({ exposedAt: null, selectedAt: null });
  });
});

describe('lien à la commande', () => {
  beforeEach(async () => {
    await upsellAssignmentsRepo.insertIfAbsent(input());
  });

  it('order_id et order_net_cents s\'écrivent ensemble, avec le montant de l\'upsell', async () => {
    await upsellAssignmentsRepo.recordState(LEAD, EXPERIMENT, { exposed: true, selected: true, now: later(20) });
    const linked = await upsellAssignmentsRepo.linkOrder(LEAD, EXPERIMENT, { orderId: ORDER, orderNetCents: 15800, upsellCents: 5900, now: later(60) });
    expect(linked).toMatchObject({ orderId: ORDER, orderNetCents: 15800, upsellCents: 5900, selectedFinal: true });
    expect(iso(linked?.selectedAt)).toBe(iso(later(20)));
    expect(await count('(order_id IS NULL) <> (order_net_cents IS NULL)')).toBe(0);
  });

  it('la base refuse l\'un sans l\'autre', async () => {
    await expect(bench.client.query(`UPDATE upsell_assignment SET order_id = $1`, [ORDER])).rejects.toThrow(/upsell_assignment_order_pair_check/u);
    await expect(bench.client.query(`UPDATE upsell_assignment SET order_net_cents = 9900`)).rejects.toThrow(/upsell_assignment_order_pair_check/u);
  });

  it('selected_final est figé sur la commande : cochée, mais commande sans 2e kit', async () => {
    await upsellAssignmentsRepo.recordState(LEAD, EXPERIMENT, { exposed: true, selected: true, now: later(20) });
    const linked = await upsellAssignmentsRepo.linkOrder(LEAD, EXPERIMENT, { orderId: ORDER, orderNetCents: 9900, upsellCents: 0, now: later(60) });
    expect(linked).toMatchObject({ selectedFinal: false, upsellCents: 0, orderNetCents: 9900 });
    expect(iso(linked?.selectedAt)).toBe(iso(later(20)));
    expect(iso(linked?.unselectedAt)).toBe(iso(later(60)));
  });

  it('selected_final est figé sur la commande : 2e kit commandé sans coche enregistrée', async () => {
    const linked = await upsellAssignmentsRepo.linkOrder(LEAD, EXPERIMENT, { orderId: ORDER, orderNetCents: 29800, upsellCents: 9900, now: later(60) });
    expect(linked).toMatchObject({ selectedFinal: true, upsellCents: 9900, exposedAt: null });
    expect(iso(linked?.selectedAt)).toBe(iso(later(60)));
  });

  it('après la commande, la ligne est figée : ni coche, ni seconde commande', async () => {
    await upsellAssignmentsRepo.recordState(LEAD, EXPERIMENT, { exposed: true, selected: true, now: later(20) });
    const linked = await upsellAssignmentsRepo.linkOrder(LEAD, EXPERIMENT, { orderId: ORDER, orderNetCents: 15800, upsellCents: 5900, now: later(60) });

    expect(await upsellAssignmentsRepo.recordState(LEAD, EXPERIMENT, { exposed: true, selected: false, now: later(90) })).toBeNull();
    expect(await upsellAssignmentsRepo.linkOrder(LEAD, EXPERIMENT, { orderId: ORDER_2, orderNetCents: 9900, upsellCents: 0, now: later(120) })).toBeNull();
    expect(await upsellAssignmentsRepo.getByLeadAndExperiment(LEAD, EXPERIMENT)).toEqual(linked);

    // Rejouer le lien de la même commande est sans effet et rend la ligne.
    const replay = await upsellAssignmentsRepo.linkOrder(LEAD, EXPERIMENT, { orderId: ORDER, orderNetCents: 15800, upsellCents: 5900, now: later(150) });
    expect(replay).toEqual(linked);
  });

  it('fiche sans affectation : rien à lier', async () => {
    expect(await upsellAssignmentsRepo.linkOrder(LEAD_2, EXPERIMENT, { orderId: ORDER, orderNetCents: 9900, upsellCents: 0, now: later(60) })).toBeNull();
    expect(await count('order_id IS NOT NULL')).toBe(0);
  });
});

describe('état de l\'upsell sur la fiche', () => {
  const state = { experimentId: EXPERIMENT, armId: ARM_A, offerId: examples.upsell_offer.id, presentationId: 'upr_cartecasea0000000001', exposed: true, selected: true, upsellCents: 5900 };
  const composed: UpsellLeadCartSnapshot = examples.chat_lead_extrait.cart_snapshot;

  it('lit la fiche : panier, état de commande, upsell_state nul au départ', async () => {
    const lead = await upsellAssignmentsRepo.getLead(LEAD);
    expect(lead).toMatchObject({ id: LEAD, purchasedAt: null, cartTotalCents: 19900, upsellState: null });
    expect(lead?.cartSnapshot?.items).toHaveLength(1);
    expect(await upsellAssignmentsRepo.getLead('cl_inconnu0000000000001')).toBeNull();
  });

  it('écrit upsell_state et le panier recomposé en une fois, sans toucher à l\'étape', async () => {
    const applied = await upsellAssignmentsRepo.writeLeadState(LEAD, { upsellState: state, cart: { snapshot: composed, totalCents: 25800 }, now: later(30) });
    expect(applied).toBe(true);
    const lead = await upsellAssignmentsRepo.getLead(LEAD);
    expect(lead).toMatchObject({ cartTotalCents: 25800, upsellState: state });
    expect(lead?.cartSnapshot).toEqual(composed);
    const raw = await bench.client.query<{ step: string; kind: string | null }>(
      `SELECT last_touched_step AS step, cart_snapshot -> 'items' -> 1 ->> 'kind' AS kind FROM chat_lead WHERE id = $1`,
      [LEAD],
    );
    expect(raw.rows[0]).toEqual({ step: 'lead', kind: 'upsell' });
  });

  it('sans panier fourni, le panier de la fiche ne change pas', async () => {
    const before = await upsellAssignmentsRepo.getLead(LEAD);
    await upsellAssignmentsRepo.writeLeadState(LEAD, { upsellState: { ...state, exposed: false, selected: false, upsellCents: 0 }, now: later(5) });
    const after = await upsellAssignmentsRepo.getLead(LEAD);
    expect(after?.cartSnapshot).toEqual(before?.cartSnapshot);
    expect(after).toMatchObject({ cartTotalCents: 19900, upsellState: { selected: false, upsellCents: 0 } });
  });

  it('une fiche qui a commandé est figée : rien n\'est écrit', async () => {
    await bench.client.query(`UPDATE chat_lead SET purchased_at = $2 WHERE id = $1`, [LEAD, later(10).toISOString()]);
    const applied = await upsellAssignmentsRepo.writeLeadState(LEAD, { upsellState: state, cart: { snapshot: composed, totalCents: 25800 }, now: later(30) });
    expect(applied).toBe(false);
    expect(await upsellAssignmentsRepo.getLead(LEAD)).toMatchObject({ cartTotalCents: 19900, upsellState: null });
    expect(await upsellAssignmentsRepo.writeLeadState('cl_inconnu0000000000001', { upsellState: state, now: later(30) })).toBe(false);
  });

  it('la fiche supprimée laisse sa ligne de mesure : aucune clé vers chat_lead [revue I1]', async () => {
    await upsellAssignmentsRepo.insertIfAbsent(input());
    await bench.client.query(`DELETE FROM chat_lead WHERE id = $1`, [LEAD]);
    expect(await count()).toBe(1);
  });
});
