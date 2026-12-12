// @vitest-environment node
/**
 * Dépôts des expériences, des bras et du journal des décisions sur un vrai
 * PostgreSQL en mémoire (UPS-021) : règles de lancement, unicité par
 * emplacement, transitions, journal, expérience servie (AR05).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { UPSELL_ERROR_CODES, type UpsellDecisionKind } from '@/lib/upsell/contracts';
import { createUpsellTestDb, type UpsellTestDb } from '@/test/upsell/pglite';

import { UPSELL_TICK_ACTOR, upsellDecisionLogRepo } from './decision-log';
import {
  upsellExperimentsRepo,
  type UpsellArmDraft,
  type UpsellExperimentCreateInput,
  type UpsellExperimentWithArms,
  type UpsellTransitionContext,
} from './experiments';
import { upsellOffersRepo } from './offers';
import { upsellPresentationsRepo } from './presentations';
import type { UpsellRepoResult } from './settings';

let bench: UpsellTestDb;

const T0 = new Date('2026-12-14T08:00:00.000Z');
const later = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
const ADMIN = 'adm_exemple';
const at = (minutes: number, extra: Partial<UpsellTransitionContext> = {}): UpsellTransitionContext => ({
  now: later(minutes),
  actor: ADMIN,
  ...extra,
});

let offerId = '';
let presentations: { a: string; b: string; c: string; draft: string } = { a: '', b: '', c: '', draft: '' };

function unwrap<T>(result: UpsellRepoResult<T>): T {
  if (!result.ok) throw new Error(`refus inattendu : ${result.code} ${JSON.stringify(result.details ?? {})}`);
  return result.value;
}

async function makePresentation(name: string, publish: boolean): Promise<string> {
  const draft = unwrap(await upsellPresentationsRepo.createDraft({ offerId, name, template: 'carte_case' }, { now: T0 }));
  if (publish) unwrap(await upsellPresentationsRepo.publish(draft.id, { now: T0 }));
  return draft.id;
}

const fourArms = (): UpsellArmDraft[] => [
  { key: 'temoin', label: 'Témoin', isControl: true, presentationId: null, baseWeightBp: 2500 },
  { key: 'a', label: 'A', isControl: false, presentationId: presentations.a, baseWeightBp: 2500 },
  { key: 'b', label: 'B', isControl: false, presentationId: presentations.b, baseWeightBp: 2500 },
  { key: 'c', label: 'C', isControl: false, presentationId: presentations.c, baseWeightBp: 2500 },
];

const draftInput = (key: string, arms: UpsellArmDraft[] = fourArms()): UpsellExperimentCreateInput => ({ key, name: `Expérience ${key}`, arms });

async function createDraft(key: string, arms?: UpsellArmDraft[], extra: Partial<UpsellExperimentCreateInput> = {}) {
  return unwrap(await upsellExperimentsRepo.createDraft({ ...draftInput(key, arms), ...extra }, { now: T0 }));
}

async function createRunning(key: string, minute = 1): Promise<UpsellExperimentWithArms> {
  const draft = await createDraft(key);
  return unwrap(await upsellExperimentsRepo.start(draft.experiment.id, at(minute)));
}

const armOf = (experiment: UpsellExperimentWithArms, key: string) => {
  const arm = experiment.arms.find((candidate) => candidate.key === key);
  if (!arm) throw new Error(`bras ${key} absent`);
  return arm;
};

const weights = (experiment: UpsellExperimentWithArms) => Object.fromEntries(experiment.arms.map((arm) => [arm.key, arm.weightBp]));
const statuses = (experiment: UpsellExperimentWithArms) => Object.fromEntries(experiment.arms.map((arm) => [arm.key, arm.status]));

/** Types des lignes de journal, de la plus ancienne à la plus récente. */
async function logKinds(experimentId: string): Promise<UpsellDecisionKind[]> {
  const result = await bench.client.query<{ kind: UpsellDecisionKind }>(
    `SELECT kind FROM upsell_decision_log WHERE experiment_id = $1 ORDER BY at, CASE kind WHEN 'manual' THEN 0 ELSE 1 END`,
    [experimentId],
  );
  return result.rows.map((row) => row.kind);
}

const logCount = async (experimentId: string): Promise<number> => (await upsellDecisionLogRepo.list(experimentId)).length;

beforeAll(async () => {
  bench = await createUpsellTestDb({ bind: true });
});

afterAll(async () => {
  await bench.close();
});

beforeEach(async () => {
  await bench.client.exec(
    `TRUNCATE upsell_decision_log, upsell_assignment, upsell_arm, upsell_experiment, upsell_presentation, upsell_offer CASCADE`,
  );
  const offer = await upsellOffersRepo.create(
    {
      key: 'duo-maman',
      name: '2e kit',
      type: 'extra_unit',
      crmLabel: 'Kit duo',
      lines: [{ sku: 'FEMI-KIT-100', quantity: 1, unitPriceCents: 9900, unitPriceWithCodeCents: 5900, compareAtUnitPriceCents: null, compareAtSource: 'main_net' }],
    },
    { now: T0 },
  );
  unwrap(await upsellOffersRepo.setStatus(offer.id, 'active', { now: T0 }));
  offerId = offer.id;
  presentations = {
    a: await makePresentation('A', true),
    b: await makePresentation('B', true),
    c: await makePresentation('C', true),
    draft: await makePresentation('Brouillon', false),
  };
});

describe('brouillon', () => {
  it('crée l\'expérience et ses bras, témoin en tête, poids en service = poids de base', async () => {
    const draft = await createDraft('duo-lancement');
    expect(draft.experiment.id).toMatch(/^uex_[a-z0-9]{16}$/u);
    expect(draft.experiment).toMatchObject({
      key: 'duo-lancement', status: 'draft', placement: 'step2_inline', strategy: 'fixed',
      holdoutPct: 10, autoSwitch: false, minDays: 7, minPerArm: 400, startedAt: null, winnerArmId: null,
    });
    expect(draft.arms.map((arm) => arm.key)).toEqual(['temoin', 'a', 'b', 'c']);
    expect(weights(draft)).toEqual({ temoin: 2500, a: 2500, b: 2500, c: 2500 });
    expect(await upsellExperimentsRepo.getByKey('duo-lancement')).toMatchObject({ experiment: { id: draft.experiment.id } });
    expect(await logCount(draft.experiment.id)).toBe(0);
  });

  it('refuse deux témoins, un témoin avec présentation, un strategy_config illisible', async () => {
    const twoControls = await upsellExperimentsRepo.createDraft(
      draftInput('x1', [...fourArms(), { key: 't2', label: 'T2', isControl: true, presentationId: null, baseWeightBp: 0 }]),
      { now: T0 },
    );
    expect(twoControls).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.experimentInvalid, details: { rules: ['F2-temoin'] } });
    const controlWithCard = await upsellExperimentsRepo.createDraft(
      draftInput('x2', [{ key: 'temoin', label: 'T', isControl: true, presentationId: presentations.a, baseWeightBp: 10000 }]),
      { now: T0 },
    );
    expect(controlWithCard).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.experimentInvalid });
    const badConfig = await upsellExperimentsRepo.createDraft({ ...draftInput('x3'), strategy: 'thompson', strategyConfig: { cle_inconnue: 1 } }, { now: T0 });
    expect(badConfig).toMatchObject({
      ok: false,
      code: UPSELL_ERROR_CODES.experimentInvalid,
      details: { reason: 'invalid_strategy_config' },
    });
    expect(await upsellExperimentsRepo.list()).toHaveLength(0);
  });

  it('se modifie tant qu\'il n\'est pas lancé ; version périmée : upsell_stale_version', async () => {
    const draft = await createDraft('duo-lancement');
    const twoArms = fourArms().slice(0, 2).map((arm) => ({ ...arm, baseWeightBp: 5000 }));
    const updated = unwrap(
      await upsellExperimentsRepo.updateDraft(
        draft.experiment.id,
        { name: 'Renommée', holdoutPct: 20, arms: twoArms },
        { now: later(1), expectedUpdatedAt: draft.experiment.updatedAt },
      ),
    );
    expect(updated.experiment).toMatchObject({ name: 'Renommée', holdoutPct: 20 });
    expect(weights(updated)).toEqual({ temoin: 5000, a: 5000 });
    const stale = await upsellExperimentsRepo.updateDraft(draft.experiment.id, { name: 'Trop tard' }, { now: later(2), expectedUpdatedAt: draft.experiment.updatedAt });
    expect(stale).toEqual({ ok: false, code: UPSELL_ERROR_CODES.staleVersion });
  });

  it('une expérience lancée ne se modifie plus : upsell_bad_transition', async () => {
    const running = await createRunning('duo-lancement');
    const result = await upsellExperimentsRepo.updateDraft(running.experiment.id, { strategy: 'thompson' }, { now: later(5) });
    expect(result).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.badTransition });
    expect(await upsellExperimentsRepo.getById(running.experiment.id)).toMatchObject({ experiment: { strategy: 'fixed' } });
  });
});

describe('lancement', () => {
  const controlOnly: UpsellArmDraft[] = [{ key: 'temoin', label: 'Témoin', isControl: true, presentationId: null, baseWeightBp: 10000 }];

  it.each([
    ['sans témoin', () => fourArms().slice(1).map((arm, index) => ({ ...arm, baseWeightBp: index === 0 ? 3400 : 3300 })), 'F2-temoin'],
    ['sans encadré (témoin seul)', () => controlOnly, 'F2-temoin'],
    ['somme des poids à 9 000', () => fourArms().map((arm) => (arm.key === 'c' ? { ...arm, baseWeightBp: 1500 } : arm)), 'weights_sum'],
    ['somme des poids à 11 000', () => fourArms().map((arm) => (arm.key === 'c' ? { ...arm, baseWeightBp: 3500 } : arm)), 'weights_sum'],
    ['témoin sous la part témoin', () => fourArms().map((arm) => (arm.key === 'temoin' ? { ...arm, baseWeightBp: 500 } : arm.key === 'a' ? { ...arm, baseWeightBp: 4500 } : arm)), 'F2-temoin'],
  ])('refusé %s : upsell_experiment_invalid', async (_label, arms, rule) => {
    const draft = await createDraft('duo-lancement', arms());
    const result = await upsellExperimentsRepo.start(draft.experiment.id, at(1));
    expect(result).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.experimentInvalid });
    if (result.ok) throw new Error('lancement accepté');
    expect(result.details?.rules).toContain(rule);
    expect(await upsellExperimentsRepo.getById(draft.experiment.id)).toMatchObject({ experiment: { status: 'draft', startedAt: null } });
    expect(await logCount(draft.experiment.id)).toBe(0);
  });

  it('refusé si un bras vise une présentation non publiée (F8-fige) ou une offre non active', async () => {
    const arms = fourArms().map((arm) => (arm.key === 'c' ? { ...arm, presentationId: presentations.draft } : arm));
    const draft = await createDraft('duo-lancement', arms);
    const result = await upsellExperimentsRepo.start(draft.experiment.id, at(1));
    expect(result).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.experimentInvalid, details: { rules: ['F8-fige'] } });

    await bench.client.query(`UPDATE upsell_offer SET status = 'archived' WHERE id = $1`, [offerId]);
    const other = await createDraft('duo-offre-archivee');
    const refused = await upsellExperimentsRepo.start(other.experiment.id, at(2));
    expect(refused).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.experimentInvalid, details: { rules: ['offer_inactive'] } });
  });

  it('accepté : running, started_at, poids de base, deux lignes de journal', async () => {
    const running = await createRunning('duo-lancement', 3);
    expect(running.experiment).toMatchObject({ status: 'running', endedAt: null, winnerArmId: null });
    expect(running.experiment.startedAt?.toISOString()).toBe(later(3).toISOString());
    expect(weights(running)).toEqual({ temoin: 2500, a: 2500, b: 2500, c: 2500 });
    expect(await logKinds(running.experiment.id)).toEqual(['manual', 'weights']);
    const manual = await upsellDecisionLogRepo.latest(running.experiment.id, 'manual');
    expect(manual).toMatchObject({
      actor: ADMIN,
      detail: { action: 'start', before: 'draft', after: 'running', weights_bp: { temoin: 2500, a: 2500, b: 2500, c: 2500 } },
    });
    expect(manual?.at.toISOString()).toBe(later(3).toISOString());
  });
});

describe('une seule expérience en cours par emplacement', () => {
  it('lancer une seconde expérience running sur le même emplacement : upsell_experiment_conflict', async () => {
    const first = await createRunning('duo-un');
    const second = await createDraft('duo-deux');
    const result = await upsellExperimentsRepo.start(second.experiment.id, at(5));
    expect(result).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.experimentConflict, details: { experimentId: first.experiment.id } });
    expect(await upsellExperimentsRepo.getById(second.experiment.id)).toMatchObject({ experiment: { status: 'draft' } });
    expect(await logCount(second.experiment.id)).toBe(0);
    expect(await upsellExperimentsRepo.list({ status: 'running' })).toHaveLength(1);
  });

  it('la base elle-même refuse la seconde (index unique partiel)', async () => {
    await createRunning('duo-un');
    const second = await createDraft('duo-deux');
    await expect(
      bench.client.query(`UPDATE upsell_experiment SET status = 'running' WHERE id = $1`, [second.experiment.id]),
    ).rejects.toThrow(/upsell_experiment_running_uniq/u);
  });

  it('un autre emplacement n\'est pas en conflit', async () => {
    await createRunning('duo-un');
    const other = await createDraft('duo-merci', undefined, { placement: 'thank_you' });
    expect(await upsellExperimentsRepo.start(other.experiment.id, at(5))).toMatchObject({ ok: true });
  });

  it('reprendre une expérience en pause quand une autre a démarré : upsell_experiment_conflict', async () => {
    const first = await createRunning('duo-un');
    unwrap(await upsellExperimentsRepo.pause(first.experiment.id, at(2)));
    await createRunning('duo-deux', 3);
    const result = await upsellExperimentsRepo.resume(first.experiment.id, at(4));
    expect(result).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.experimentConflict });
    expect(await upsellExperimentsRepo.getById(first.experiment.id)).toMatchObject({ experiment: { status: 'paused' } });
  });
});

describe('transitions', () => {
  it('chaque transition écrit une ligne de journal, avec son auteur et son instant', async () => {
    const running = await createRunning('duo-lancement', 1);
    const id = running.experiment.id;
    expect(await logKinds(id)).toEqual(['manual', 'weights']);

    unwrap(await upsellExperimentsRepo.pause(id, at(2, { reason: 'texte à corriger' })));
    expect(await logKinds(id)).toEqual(['manual', 'weights', 'manual']);
    expect(await upsellDecisionLogRepo.latest(id, 'manual')).toMatchObject({
      detail: { action: 'pause', before: 'running', after: 'paused', reason: 'texte à corriger' },
    });

    unwrap(await upsellExperimentsRepo.resume(id, at(3)));
    expect(await logKinds(id)).toEqual(['manual', 'weights', 'manual', 'manual']);

    unwrap(await upsellExperimentsRepo.declareWinner(id, armOf(running, 'a').id, { ...at(4, { actor: UPSELL_TICK_ACTOR }), detail: { criterion: 'expected_loss' } }));
    expect(await logKinds(id)).toEqual(['manual', 'weights', 'manual', 'manual', 'winner']);
    expect(await upsellDecisionLogRepo.latest(id, 'winner')).toMatchObject({ actor: 'system:tick', detail: { criterion: 'expected_loss' } });

    unwrap(await upsellExperimentsRepo.rollback(id, at(5, { reason: 'livraison' })));
    expect(await logKinds(id)).toEqual(['manual', 'weights', 'manual', 'manual', 'winner', 'rollback']);

    unwrap(await upsellExperimentsRepo.stop(id, at(6)));
    expect(await logKinds(id)).toEqual(['manual', 'weights', 'manual', 'manual', 'winner', 'rollback', 'manual', 'weights']);
    const lines = await upsellDecisionLogRepo.list(id);
    expect(lines).toHaveLength(8);
    expect(lines.every((line) => line.id.startsWith('udl_') && line.actor.length > 0)).toBe(true);
    expect(await upsellDecisionLogRepo.list(id, { kinds: ['winner', 'rollback'] })).toHaveLength(2);
  });

  it('transition impossible : upsell_bad_transition, rien n\'est écrit', async () => {
    const draft = await createDraft('duo-brouillon');
    const draftId = draft.experiment.id;
    for (const refused of [
      await upsellExperimentsRepo.pause(draftId, at(1)),
      await upsellExperimentsRepo.resume(draftId, at(1)),
      await upsellExperimentsRepo.stop(draftId, at(1)),
      await upsellExperimentsRepo.rollback(draftId, at(1)),
      await upsellExperimentsRepo.declareWinner(draftId, armOf(draft, 'a').id, at(1)),
      await upsellExperimentsRepo.applyArmChanges(draftId, [], { kind: 'manual', detail: {} }, at(1)),
    ]) {
      expect(refused).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.badTransition, details: { from: 'draft' } });
    }
    expect(await logCount(draftId)).toBe(0);
    expect(await upsellExperimentsRepo.getById(draftId)).toMatchObject({ experiment: { status: 'draft' } });

    const running = unwrap(await upsellExperimentsRepo.start(draftId, at(2)));
    const before = await logCount(draftId);
    for (const refused of [
      await upsellExperimentsRepo.start(draftId, at(3)),
      await upsellExperimentsRepo.resume(draftId, at(3)),
      await upsellExperimentsRepo.rollback(draftId, at(3)),
    ]) {
      expect(refused).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.badTransition, details: { from: 'running' } });
    }

    unwrap(await upsellExperimentsRepo.pause(draftId, at(4)));
    expect(await upsellExperimentsRepo.declareWinner(draftId, armOf(running, 'a').id, at(5))).toMatchObject({
      ok: false,
      code: UPSELL_ERROR_CODES.badTransition,
      details: { from: 'paused' },
    });
    expect(await upsellExperimentsRepo.pause(draftId, at(5))).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.badTransition });

    unwrap(await upsellExperimentsRepo.stop(draftId, at(6)));
    for (const refused of [
      await upsellExperimentsRepo.stop(draftId, at(7)),
      await upsellExperimentsRepo.start(draftId, at(7)),
      await upsellExperimentsRepo.resume(draftId, at(7)),
      await upsellExperimentsRepo.rollback(draftId, at(7)),
    ]) {
      expect(refused).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.badTransition, details: { from: 'completed' } });
    }
    // pause (1 ligne) et arrêt (2 lignes) seulement : aucun refus n'a écrit.
    expect(await logCount(draftId)).toBe(before + 3);
  });

  it('identifiant inconnu : upsell_not_found ; version périmée : upsell_stale_version', async () => {
    expect(await upsellExperimentsRepo.start('uex_inconnu0000000000001', at(1))).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.notFound });
    const running = await createRunning('duo-lancement');
    unwrap(await upsellExperimentsRepo.pause(running.experiment.id, at(2, { expectedUpdatedAt: running.experiment.updatedAt })));
    const stale = await upsellExperimentsRepo.resume(running.experiment.id, at(3, { expectedUpdatedAt: running.experiment.updatedAt }));
    expect(stale).toEqual({ ok: false, code: UPSELL_ERROR_CODES.staleVersion });
    expect(await upsellExperimentsRepo.getById(running.experiment.id)).toMatchObject({ experiment: { status: 'paused' } });
  });

  it('arrêt : completed, ended_at, tous les poids à 0', async () => {
    const running = await createRunning('duo-lancement');
    const stopped = unwrap(await upsellExperimentsRepo.stop(running.experiment.id, at(9)));
    expect(stopped.experiment).toMatchObject({ status: 'completed', winnerArmId: null });
    expect(stopped.experiment.endedAt?.toISOString()).toBe(later(9).toISOString());
    expect(weights(stopped)).toEqual({ temoin: 0, a: 0, b: 0, c: 0 });
  });
});

describe('bascule et annulation', () => {
  it('gagnant : 10 000 − part témoin pour lui, part témoin au témoin, autres bras arrêtés', async () => {
    const running = await createRunning('duo-lancement');
    const done = unwrap(await upsellExperimentsRepo.declareWinner(running.experiment.id, armOf(running, 'a').id, at(10)));
    expect(done.experiment).toMatchObject({ status: 'completed', winnerArmId: armOf(running, 'a').id });
    expect(done.experiment.endedAt?.toISOString()).toBe(later(10).toISOString());
    expect(weights(done)).toEqual({ temoin: 1000, a: 9000, b: 0, c: 0 });
    expect(statuses(done)).toEqual({ temoin: 'active', a: 'winner', b: 'stopped', c: 'stopped' });
    expect(await upsellDecisionLogRepo.latest(running.experiment.id, 'winner')).toMatchObject({
      detail: {
        arm: armOf(running, 'a').id,
        arm_key: 'a',
        is_control: false,
        holdout_pct: 10,
        previous_weights_bp: { temoin: 2500, a: 2500, b: 2500, c: 2500 },
        weights_bp: { temoin: 1000, a: 9000, b: 0, c: 0 },
        previous_statuses: { temoin: 'active', a: 'active', b: 'active', c: 'active' },
      },
    });
  });

  it('le témoin en tête : témoin gagnant à 10 000, plus aucun encadré', async () => {
    const running = await createRunning('duo-lancement');
    const done = unwrap(await upsellExperimentsRepo.declareWinner(running.experiment.id, armOf(running, 'temoin').id, at(10)));
    expect(weights(done)).toEqual({ temoin: 10000, a: 0, b: 0, c: 0 });
    expect(statuses(done)).toEqual({ temoin: 'winner', a: 'stopped', b: 'stopped', c: 'stopped' });
  });

  it('un bras en pause ou d\'une autre expérience ne peut pas être déclaré gagnant', async () => {
    const running = await createRunning('duo-lancement');
    const id = running.experiment.id;
    unwrap(
      await upsellExperimentsRepo.applyArmChanges(
        id,
        [
          { armId: armOf(running, 'b').id, status: 'paused', weightBp: 0 },
          { armId: armOf(running, 'a').id, weightBp: 3750 },
          { armId: armOf(running, 'c').id, weightBp: 3750 },
        ],
        { kind: 'pause_arm', detail: { arm: armOf(running, 'b').id } },
        at(2),
      ),
    );
    expect(await upsellExperimentsRepo.declareWinner(id, armOf(running, 'b').id, at(3))).toMatchObject({
      ok: false,
      code: UPSELL_ERROR_CODES.badTransition,
      details: { from: 'paused', object: 'arm' },
    });
    expect(await upsellExperimentsRepo.declareWinner(id, 'uar_inconnu0000000000001', at(3))).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.notFound });
  });

  it('annulation : poids et statuts d\'avant, running, auto_switch coupé', async () => {
    const draft = await createDraft('duo-lancement', undefined, { autoSwitch: true });
    const running = unwrap(await upsellExperimentsRepo.start(draft.experiment.id, at(1)));
    const id = running.experiment.id;
    unwrap(
      await upsellExperimentsRepo.applyArmChanges(
        id,
        [
          { armId: armOf(running, 'c').id, status: 'paused', weightBp: 0 },
          { armId: armOf(running, 'a').id, weightBp: 3750 },
          { armId: armOf(running, 'b').id, weightBp: 3750 },
        ],
        { kind: 'pause_arm', detail: { arm: armOf(running, 'c').id } },
        at(2, { actor: UPSELL_TICK_ACTOR }),
      ),
    );
    unwrap(await upsellExperimentsRepo.declareWinner(id, armOf(running, 'a').id, at(3)));
    const back = unwrap(await upsellExperimentsRepo.rollback(id, at(4, { reason: 'livraison' })));
    expect(back.experiment).toMatchObject({ status: 'running', winnerArmId: null, endedAt: null, autoSwitch: false });
    expect(weights(back)).toEqual({ temoin: 2500, a: 3750, b: 3750, c: 0 });
    // Le bras en pause avant la bascule reste en pause.
    expect(statuses(back)).toEqual({ temoin: 'active', a: 'active', b: 'active', c: 'paused' });
    expect(await upsellDecisionLogRepo.latest(id, 'rollback')).toMatchObject({
      actor: ADMIN,
      detail: { restored_weights_bp: { temoin: 2500, a: 3750, b: 3750, c: 0 }, reason: 'livraison' },
    });
  });

  it('annulation refusée si une autre expérience a démarré depuis : experiment_superseded', async () => {
    const first = await createRunning('duo-un');
    unwrap(await upsellExperimentsRepo.declareWinner(first.experiment.id, armOf(first, 'a').id, at(2)));
    await createRunning('duo-deux', 3);
    const result = await upsellExperimentsRepo.rollback(first.experiment.id, at(4));
    expect(result).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.experimentConflict, details: { reason: 'experiment_superseded' } });
    expect(await upsellExperimentsRepo.getById(first.experiment.id)).toMatchObject({ experiment: { status: 'completed' } });
  });
});

describe('bascule automatique d\'une expérience lancée (CO-29)', () => {
  it('running puis paused : valeur changée, ligne manual auto_switch ; part témoin, poids et état intacts', async () => {
    const running = await createRunning('duo-bascule');
    const id = running.experiment.id;
    expect(running.experiment.autoSwitch).toBe(false);
    const before = await logCount(id);
    const on = unwrap(await upsellExperimentsRepo.setAutoSwitch(id, true, at(2)));
    expect(on.experiment).toMatchObject({ status: 'running', autoSwitch: true, holdoutPct: running.experiment.holdoutPct });
    expect(weights(on)).toEqual(weights(running));
    expect(on.experiment.updatedAt.getTime()).toBeGreaterThan(running.experiment.updatedAt.getTime());
    expect(await logCount(id)).toBe(before + 1);
    expect(await upsellDecisionLogRepo.latest(id, 'manual')).toMatchObject({
      actor: ADMIN,
      detail: { action: 'auto_switch', before: 'running', after: 'running', auto_switch: { before: false, after: true } },
    });

    unwrap(await upsellExperimentsRepo.pause(id, at(3)));
    const off = unwrap(await upsellExperimentsRepo.setAutoSwitch(id, false, at(4)));
    expect(off.experiment).toMatchObject({ status: 'paused', autoSwitch: false });
  });

  it('même valeur : rien n\'est écrit ni journalisé', async () => {
    const running = await createRunning('duo-bascule');
    const id = running.experiment.id;
    const before = await logCount(id);
    const same = unwrap(await upsellExperimentsRepo.setAutoSwitch(id, false, at(2)));
    expect(same.experiment.updatedAt.getTime()).toBe(running.experiment.updatedAt.getTime());
    expect(await logCount(id)).toBe(before);
  });

  it('brouillon, terminée, inconnue, version périmée : refus, rien n\'est écrit', async () => {
    const draft = await createDraft('duo-brouillon');
    expect(await upsellExperimentsRepo.setAutoSwitch(draft.experiment.id, true, at(1))).toMatchObject({
      ok: false,
      code: UPSELL_ERROR_CODES.badTransition,
      details: { from: 'draft', action: 'auto_switch' },
    });
    const running = await createRunning('duo-fin');
    const id = running.experiment.id;
    expect(await upsellExperimentsRepo.setAutoSwitch(id, true, at(2, { expectedUpdatedAt: T0 }))).toMatchObject({
      ok: false,
      code: UPSELL_ERROR_CODES.staleVersion,
    });
    unwrap(await upsellExperimentsRepo.declareWinner(id, armOf(running, 'a').id, at(3)));
    expect(await upsellExperimentsRepo.setAutoSwitch(id, true, at(4))).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.badTransition });
    expect(await upsellExperimentsRepo.getById(id)).toMatchObject({ experiment: { autoSwitch: false } });
    expect(await upsellExperimentsRepo.setAutoSwitch('uex_inconnue', true, at(5))).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.notFound });
  });
});

describe('changements de bras', () => {
  it('somme des poids ≠ 10 000 : upsell_experiment_invalid, rien n\'est écrit', async () => {
    const running = await createRunning('duo-lancement');
    const id = running.experiment.id;
    const before = await logCount(id);
    const result = await upsellExperimentsRepo.applyArmChanges(
      id,
      [{ armId: armOf(running, 'b').id, status: 'paused', weightBp: 0 }],
      { kind: 'pause_arm', detail: {} },
      at(2),
    );
    expect(result).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.experimentInvalid, details: { rules: ['weights_sum'], sum_bp: 7500 } });
    const after = await upsellExperimentsRepo.getById(id);
    expect(after && weights(after)).toEqual({ temoin: 2500, a: 2500, b: 2500, c: 2500 });
    expect(after && statuses(after)).toMatchObject({ b: 'active' });
    expect(await logCount(id)).toBe(before);
  });

  it('nouveaux poids du bandit : écrits, datés, journalisés avec les poids d\'avant', async () => {
    const running = await createRunning('duo-lancement');
    const id = running.experiment.id;
    const next = unwrap(
      await upsellExperimentsRepo.applyArmChanges(
        id,
        [
          { armId: armOf(running, 'a').id, weightBp: 4100 },
          { armId: armOf(running, 'b').id, weightBp: 1000 },
          { armId: armOf(running, 'c').id, weightBp: 2400 },
        ],
        { kind: 'weights', detail: { reason: 'thompson', seed: 2771400931, draws: 10000 } },
        at(60, { actor: UPSELL_TICK_ACTOR }),
      ),
    );
    expect(weights(next)).toEqual({ temoin: 2500, a: 4100, b: 1000, c: 2400 });
    expect(next.experiment.weightsUpdatedAt?.toISOString()).toBe(later(60).toISOString());
    expect(next.arms.every((arm) => arm.baseWeightBp === 2500)).toBe(true);
    expect(await upsellDecisionLogRepo.latest(id, 'weights')).toMatchObject({
      actor: 'system:tick',
      detail: {
        reason: 'thompson', seed: 2771400931,
        previous_weights_bp: { temoin: 2500, a: 2500, b: 2500, c: 2500 },
        weights_bp: { temoin: 2500, a: 4100, b: 1000, c: 2400 },
      },
    });
  });

  it('bras d\'une autre expérience : upsell_not_found', async () => {
    const running = await createRunning('duo-lancement');
    const result = await upsellExperimentsRepo.applyArmChanges(
      running.experiment.id,
      [{ armId: 'uar_inconnu0000000000001', weightBp: 0 }],
      { kind: 'manual', detail: {} },
      at(2),
    );
    expect(result).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.notFound });
  });
});

describe('expérience servie (AR05)', () => {
  it('aucune expérience, ou un brouillon : rien n\'est servi', async () => {
    expect(await upsellExperimentsRepo.getServed('step2_inline')).toBeNull();
    await createDraft('duo-brouillon');
    expect(await upsellExperimentsRepo.getServed('step2_inline')).toBeNull();
  });

  it('running est servie ; en pause, plus rien ; reprise, de nouveau', async () => {
    const running = await createRunning('duo-lancement');
    const id = running.experiment.id;
    expect(await upsellExperimentsRepo.getServed('step2_inline')).toMatchObject({ experiment: { id, status: 'running' } });
    expect(await upsellExperimentsRepo.getServed('thank_you')).toBeNull();
    unwrap(await upsellExperimentsRepo.pause(id, at(2)));
    expect(await upsellExperimentsRepo.getServed('step2_inline')).toBeNull();
    unwrap(await upsellExperimentsRepo.resume(id, at(3)));
    expect(await upsellExperimentsRepo.getServed('step2_inline')).toMatchObject({ experiment: { id } });
  });

  it('après bascule : la completed reste servie, avec son gagnant de poids non nul', async () => {
    const running = await createRunning('duo-lancement');
    unwrap(await upsellExperimentsRepo.declareWinner(running.experiment.id, armOf(running, 'a').id, at(2)));
    const served = await upsellExperimentsRepo.getServed('step2_inline');
    expect(served).toMatchObject({ experiment: { id: running.experiment.id, status: 'completed' } });
    expect(served && weights(served)).toEqual({ temoin: 1000, a: 9000, b: 0, c: 0 });
  });

  it('une running passe avant une completed ; arrêtée, la completed gagnante reprend', async () => {
    const first = await createRunning('duo-un');
    unwrap(await upsellExperimentsRepo.declareWinner(first.experiment.id, armOf(first, 'a').id, at(2)));
    const second = await createRunning('duo-deux', 3);
    expect(await upsellExperimentsRepo.getServed('step2_inline')).toMatchObject({ experiment: { id: second.experiment.id } });
    unwrap(await upsellExperimentsRepo.stop(second.experiment.id, at(4)));
    // La seconde est completed sans gagnant (poids à 0) : elle n'est pas servie.
    expect(await upsellExperimentsRepo.getServed('step2_inline')).toMatchObject({ experiment: { id: first.experiment.id } });
  });

  it('entre deux completed gagnantes, la plus récente', async () => {
    const first = await createRunning('duo-un');
    unwrap(await upsellExperimentsRepo.declareWinner(first.experiment.id, armOf(first, 'a').id, at(2)));
    const second = await createRunning('duo-deux', 3);
    unwrap(await upsellExperimentsRepo.declareWinner(second.experiment.id, armOf(second, 'b').id, at(4)));
    expect(await upsellExperimentsRepo.getServed('step2_inline')).toMatchObject({ experiment: { id: second.experiment.id } });
  });

  it('une completed arrêtée (gagnant à poids nul) n\'est plus servie', async () => {
    const running = await createRunning('duo-lancement');
    unwrap(await upsellExperimentsRepo.declareWinner(running.experiment.id, armOf(running, 'a').id, at(2)));
    const stopped = unwrap(await upsellExperimentsRepo.stop(running.experiment.id, at(3)));
    expect(statuses(stopped)).toMatchObject({ a: 'winner' });
    expect(weights(stopped)).toEqual({ temoin: 0, a: 0, b: 0, c: 0 });
    // ended_at reste celui de la bascule (le rappel à 14 jours en dépend).
    expect(stopped.experiment.endedAt?.toISOString()).toBe(later(2).toISOString());
    expect(await upsellExperimentsRepo.getServed('step2_inline')).toBeNull();
  });
});

describe('tâche planifiée', () => {
  it('réservation horaire : un seul passage a la main, sans toucher updated_at', async () => {
    const running = await createRunning('duo-lancement', 0);
    const id = running.experiment.id;
    const interval = 55 * 60_000;
    const [first, second] = await Promise.all([
      upsellExperimentsRepo.reserveTick(id, later(1), interval),
      upsellExperimentsRepo.reserveTick(id, later(1), interval),
    ]);
    expect([first, second].filter(Boolean)).toHaveLength(1);
    expect(await upsellExperimentsRepo.reserveTick(id, later(30), interval)).toBe(false);
    expect(await upsellExperimentsRepo.reserveTick(id, later(57), interval)).toBe(true);
    const after = await upsellExperimentsRepo.getById(id);
    expect(after?.experiment.updatedAt.toISOString()).toBe(running.experiment.updatedAt.toISOString());
    expect(await upsellExperimentsRepo.reserveTick('uex_inconnu0000000000001', later(1), interval)).toBe(false);
  });

  it('expériences regardées : running et completed encore servies', async () => {
    const first = await createRunning('duo-un');
    unwrap(await upsellExperimentsRepo.declareWinner(first.experiment.id, armOf(first, 'a').id, at(2)));
    const second = await createRunning('duo-deux', 3);
    const third = await createDraft('duo-trois');
    const fourth = await createRunning('duo-merci-brouillon', 4).catch(() => null);
    expect(fourth).toBeNull();
    const keys = (await upsellExperimentsRepo.listTickable()).map((experiment) => experiment.key);
    expect(keys).toEqual(['duo-un', 'duo-deux']);
    unwrap(await upsellExperimentsRepo.stop(first.experiment.id, at(5)));
    unwrap(await upsellExperimentsRepo.pause(second.experiment.id, at(5)));
    expect(await upsellExperimentsRepo.listTickable()).toHaveLength(0);
    expect(third.experiment.status).toBe('draft');
  });
});
