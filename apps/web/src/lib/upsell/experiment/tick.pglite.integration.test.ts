// @vitest-environment node
/**
 * Tâche planifiée de l'upsell (UPS-034), sur un vrai PostgreSQL en mémoire :
 * réservation atomique, coupé = rien, bascule journalisée et annulable, pause
 * d'un bras, `decide` en erreur, budget de temps, une alerte par jour.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { logger } from '@/lib/logging/logger';
import { loadUpsellExamples } from '@/lib/upsell/__fixtures__';
import { createUpsellTestDb, type UpsellTestDb } from '@/test/upsell/pglite';

const envSwitch = vi.hoisted(() => ({ on: true }));
vi.mock('../config', async (original) => ({
  ...(await original<typeof import('../config')>()),
  isUpsellEnvOn: () => envSwitch.on,
}));

import { UPSELL_LOG } from '../contracts';
import { upsellExperimentsRepo } from '../db/repos/experiments';

import { expectedDrawnByArm, runUpsellTick, tickSeed, type UpsellTickNotice } from './tick';

let bench: UpsellTestDb;

const examples = loadUpsellExamples();
const OFFER = examples.upsell_offer;
const EXPERIMENT = examples.upsell_experiment.id;
const ARM_CONTROL = 'uar_temoin00000000000001';
const ARM_A = 'uar_brasa000000000000001';
const ARM_B = 'uar_brasb000000000000001';
const ARM_C = 'uar_brasc000000000000001';
const NOW = new Date('2026-12-22T09:00:00.000Z');
const DAY = 86_400_000;
const STARTED = new Date(NOW.getTime() - 8 * DAY);
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);

const exec = (sql: string, params: unknown[] = []) => bench.client.query(sql, params);
const rows = async <T>(sql: string, params: unknown[] = []): Promise<T[]> => (await bench.client.query<T>(sql, params)).rows;

interface ArmState {
  key: string;
  status: string;
  weight_bp: number;
}
const armStates = async (): Promise<Record<string, { status: string; weightBp: number }>> => {
  const list = await rows<ArmState>(`SELECT key, status, weight_bp FROM upsell_arm WHERE experiment_id = $1`, [EXPERIMENT]);
  return Object.fromEntries(list.map((arm) => [arm.key, { status: arm.status, weightBp: arm.weight_bp }]));
};
const logLines = async (kind?: string) =>
  rows<{ kind: string; detail: Record<string, unknown>; actor: string }>(
    `SELECT kind, detail, actor FROM upsell_decision_log WHERE experiment_id = $1 ${kind ? `AND kind = '${kind}'` : ''} ORDER BY at, id`,
    [EXPERIMENT],
  );
const experimentRow = async () => {
  const [row] = await rows<Record<string, unknown>>(`SELECT * FROM upsell_experiment WHERE id = $1`, [EXPERIMENT]);
  return row ?? {};
};

async function seedExperiment(options: { autoSwitch?: boolean; strategy?: string } = {}): Promise<void> {
  await exec(`UPDATE upsell_settings SET enabled = true WHERE id = 'default'`);
  await exec(
    `INSERT INTO upsell_offer (id, key, name, type, status, lines, eligibility, crm_label) VALUES ($1, $2, $3, $4, 'active', $5::jsonb, '{}'::jsonb, $6)`,
    [OFFER.id, OFFER.key, OFFER.name, OFFER.type, JSON.stringify(OFFER.lines), OFFER.crm_label],
  );
  for (const p of examples.upsell_presentation) {
    await exec(`INSERT INTO upsell_presentation (id, offer_id, name, template, status, version) VALUES ($1, $2, $3, $4, 'published', 1)`, [
      p.id,
      p.offer_id,
      p.name,
      p.template,
    ]);
  }
  await exec(
    `INSERT INTO upsell_experiment (id, key, name, status, strategy, auto_switch, started_at) VALUES ($1, 'duo-lancement', 'Lancement', 'running', $2, $3, $4)`,
    [EXPERIMENT, options.strategy ?? 'fixed', options.autoSwitch ?? false, STARTED.toISOString()],
  );
  for (const arm of examples.upsell_arm) {
    await exec(
      `INSERT INTO upsell_arm (id, experiment_id, key, label, is_control, presentation_id, base_weight_bp, weight_bp) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [arm.id, arm.experiment_id, arm.key, arm.label, arm.is_control, arm.presentation_id, arm.base_weight_bp, arm.weight_bp],
    );
  }
}

/**
 * `n` fiches du bras, affectées à intervalles réguliers entre le début de
 * l'expérience et deux heures avant `NOW` (toutes mûres), dont les `orders`
 * premières ont commandé pour `netCents` hors livraison.
 */
async function seedLeads(armId: string, tag: string, n: number, orders: number, netCents = 9900, upsellCents = 0): Promise<void> {
  const spanSeconds = Math.floor((8 * DAY - 2 * 3_600_000) / 1000);
  await exec(`INSERT INTO chat_lead (id) SELECT 'cl_' || $1 || '_' || lpad(i::text, 6, '0') FROM generate_series(1, $2::int) AS i`, [tag, n]);
  await exec(`INSERT INTO orders (id) SELECT 'o_' || $1 || '_' || lpad(i::text, 6, '0') FROM generate_series(1, $2::int) AS i`, [tag, orders]);
  await exec(
    `INSERT INTO upsell_assignment (id, experiment_id, arm_id, chat_lead_id, locale, device, assigned_at, updated_at, order_id, order_net_cents, upsell_cents, selected_final, forced)
     SELECT 'uas_' || $1 || '_' || lpad(i::text, 6, '0'), $2, $3, 'cl_' || $1 || '_' || lpad(i::text, 6, '0'), 'fr', 'mobile',
            $4::timestamptz + make_interval(secs => (i::float8 * $5::float8 / $6::float8)),
            $4::timestamptz,
            CASE WHEN i <= $7::int THEN 'o_' || $1 || '_' || lpad(i::text, 6, '0') END,
            CASE WHEN i <= $7::int THEN $8::int END,
            CASE WHEN i <= $7::int THEN $9::int ELSE 0 END,
            (i <= $7::int AND $9::int > 0), false
     FROM generate_series(1, $6::int) AS i`,
    [tag, EXPERIMENT, armId, STARTED.toISOString(), spanSeconds, n, orders, netCents, upsellCents],
  );
}

/** Quatre bras sains et égaux : rien à décider. */
async function seedQuiet(): Promise<void> {
  await seedLeads(ARM_CONTROL, 't', 450, 250);
  await seedLeads(ARM_A, 'a', 450, 250);
  await seedLeads(ARM_B, 'b', 450, 250);
  await seedLeads(ARM_C, 'c', 450, 250);
}

/** Le bras A rapporte nettement plus : il doit gagner. */
async function seedClearWinner(): Promise<void> {
  await seedLeads(ARM_CONTROL, 't', 450, 250);
  await seedLeads(ARM_A, 'a', 450, 262, 15800, 5900);
  await seedLeads(ARM_B, 'b', 450, 250);
  await seedLeads(ARM_C, 'c', 450, 250);
}

beforeAll(async () => {
  bench = await createUpsellTestDb({ bind: true });
});

afterAll(async () => {
  await bench.close();
});

beforeEach(async () => {
  envSwitch.on = true;
  await bench.client.exec(
    `TRUNCATE upsell_decision_log, upsell_assignment, upsell_arm, upsell_experiment, upsell_presentation, upsell_offer, order_items, orders, chat_lead CASCADE`,
  );
  vi.spyOn(logger, 'info').mockImplementation(() => undefined);
  vi.spyOn(logger, 'debug').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('runUpsellTick — coupe-circuit', () => {
  it('CHECKOUT_UPSELL coupé : aucune requête, aucun journal', async () => {
    await seedExperiment();
    envSwitch.on = false;
    const query = vi.spyOn(bench.client, 'query');
    const spies = (['debug', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(logger, level).mockImplementation(() => undefined));
    expect(await runUpsellTick({ now: NOW, budgetMs: 8000 })).toEqual({ skipped: 'env_off' });
    expect(query).not.toHaveBeenCalled();
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it('interrupteur de l\'admin coupé : seule la lecture du réglage, aucune sur upsell_experiment, aucun journal', async () => {
    await seedExperiment();
    await exec(`UPDATE upsell_settings SET enabled = false WHERE id = 'default'`);
    const query = vi.spyOn(bench.client, 'query');
    const spies = (['debug', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(logger, level).mockImplementation(() => undefined));
    expect(await runUpsellTick({ now: NOW, budgetMs: 8000 })).toEqual({ skipped: 'settings_off' });
    const sql = query.mock.calls.map((call) => String(call[0])).join('\n');
    query.mockRestore();
    expect(sql).toContain('upsell_settings');
    expect(sql).not.toContain('upsell_experiment');
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    expect((await experimentRow()).weights_updated_at).toBeNull();
  });

  it('aucune expérience à regarder (brouillon, en pause) : skipped no_experiment', async () => {
    await seedExperiment();
    await exec(`UPDATE upsell_experiment SET status = 'paused'`);
    expect(await runUpsellTick({ now: NOW, budgetMs: 8000 })).toEqual({ skipped: 'no_experiment' });
  });
});

describe('runUpsellTick — réservation horaire', () => {
  it('deux appels à la suite : le second saute ; 56 minutes plus tard : il passe', async () => {
    await seedExperiment();
    await seedQuiet();
    const first = await runUpsellTick({ now: NOW, budgetMs: 8000 });
    expect(first.experiments).toEqual([expect.objectContaining({ id: EXPERIMENT, claimed: true, actions: [] })]);
    expect(first.experiments?.[0]?.error).toBeUndefined();
    const second = await runUpsellTick({ now: minutes(1), budgetMs: 8000 });
    expect(second.experiments).toEqual([expect.objectContaining({ id: EXPERIMENT, claimed: false, actions: [] })]);
    const at54 = await runUpsellTick({ now: minutes(54), budgetMs: 8000 });
    expect(at54.experiments?.[0]?.claimed).toBe(false);
    const third = await runUpsellTick({ now: minutes(56), budgetMs: 8000 });
    expect(third.experiments?.[0]?.claimed).toBe(true);
  });

  it('deux passages en même temps : un seul travaille', async () => {
    await seedExperiment();
    await seedQuiet();
    const decide = vi.fn(() => {
      throw new Error('compté');
    });
    vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const [one, two] = await Promise.all([
      runUpsellTick({ now: NOW, budgetMs: 8000, deps: { decide } }),
      runUpsellTick({ now: NOW, budgetMs: 8000, deps: { decide } }),
    ]);
    const claimed = [one, two].map((summary) => summary.experiments?.[0]?.claimed);
    expect(claimed.sort()).toEqual([false, true]);
    expect(decide).toHaveBeenCalledTimes(1);
  });

  it('un passage sans changement n\'écrit rien d\'autre que weights_updated_at', async () => {
    await seedExperiment();
    await seedQuiet();
    const before = await experimentRow();
    await runUpsellTick({ now: NOW, budgetMs: 8000 });
    const after = await experimentRow();
    expect((after.weights_updated_at as Date).toISOString()).toBe(NOW.toISOString());
    expect(after.updated_at).toEqual(before.updated_at);
    expect(after.status).toBe('running');
    expect(await logLines()).toEqual([]);
    expect(Object.values(await armStates()).map((arm) => arm.weightBp)).toEqual([2500, 2500, 2500, 2500]);
  });
});

describe('runUpsellTick — bascule (AR02, AR05)', () => {
  it('gagnant : expérience completed, bras winner, part témoin gardée, ligne winner, une seule alerte, annulable', async () => {
    await seedExperiment({ autoSwitch: true });
    await seedClearWinner();
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const notices: UpsellTickNotice[] = [];
    const summary = await runUpsellTick({ now: NOW, budgetMs: 8000, deps: { notify: async (notice) => void notices.push(notice) } });
    expect(summary.experiments?.[0]).toMatchObject({ id: EXPERIMENT, claimed: true, actions: [`winner:${ARM_A}`] });

    const experiment = await experimentRow();
    expect(experiment).toMatchObject({ status: 'completed', winner_arm_id: ARM_A });
    expect((experiment.ended_at as Date).toISOString()).toBe(NOW.toISOString());
    expect(await armStates()).toEqual({
      temoin: { status: 'active', weightBp: 1000 },
      a: { status: 'winner', weightBp: 9000 },
      b: { status: 'stopped', weightBp: 0 },
      c: { status: 'stopped', weightBp: 0 },
    });

    const winnerLines = await logLines('winner');
    expect(winnerLines).toHaveLength(1);
    expect(winnerLines[0]).toMatchObject({ actor: 'system:tick' });
    expect(winnerLines[0]?.detail).toMatchObject({
      arm: ARM_A,
      arm_key: 'a',
      is_control: false,
      holdout_pct: 10,
      previous_weights_bp: { temoin: 2500, a: 2500, b: 2500, c: 2500 },
      weights_bp: { temoin: 1000, a: 9000, b: 0, c: 0 },
      seed: tickSeed(EXPERIMENT, NOW),
      draws: 10000,
    });
    expect(['prob_best', 'expected_loss']).toContain(winnerLines[0]?.detail.criterion);
    expect(notices).toEqual([{ type: 'winner', experimentId: EXPERIMENT, armId: ARM_A }]);
    expect(logger.warn).toHaveBeenCalledWith(UPSELL_LOG.tickWinner, expect.objectContaining({ experiment: EXPERIMENT, arm: ARM_A }));

    // Encore servie (AR05), et regardée au passage suivant sans rebasculer.
    expect((await upsellExperimentsRepo.getServed('step2_inline'))?.experiment.id).toBe(EXPERIMENT);
    const next = await runUpsellTick({ now: minutes(60), budgetMs: 8000 });
    expect(next.experiments?.[0]).toMatchObject({ claimed: true });
    expect(next.experiments?.[0]?.actions.some((action) => action.startsWith('winner'))).toBe(false);
    expect(await logLines('winner')).toHaveLength(1);

    // Annulable : poids et statuts d'avant, auto_switch coupé.
    const rollback = await upsellExperimentsRepo.rollback(EXPERIMENT, { now: minutes(90), actor: 'adm_test' });
    expect(rollback.ok).toBe(true);
    expect(await experimentRow()).toMatchObject({ status: 'running', winner_arm_id: null, auto_switch: false });
    expect(Object.values(await armStates())).toEqual(Array.from({ length: 4 }, () => ({ status: 'active', weightBp: 2500 })));
  });

  it('auto_switch faux : mêmes chiffres, aucune bascule', async () => {
    await seedExperiment({ autoSwitch: false });
    await seedClearWinner();
    const summary = await runUpsellTick({ now: NOW, budgetMs: 8000 });
    expect(summary.experiments?.[0]).toMatchObject({ claimed: true, actions: [] });
    expect(await experimentRow()).toMatchObject({ status: 'running', winner_arm_id: null });
    expect(await logLines()).toEqual([]);
  });
});

describe('runUpsellTick — garde-fou', () => {
  it('pause d\'un bras : sa part est redistribuée, la somme reste 10 000, ligne pause_arm', async () => {
    await seedExperiment();
    await seedLeads(ARM_CONTROL, 't', 450, 300);
    await seedLeads(ARM_A, 'a', 450, 300);
    await seedLeads(ARM_B, 'b', 450, 150);
    await seedLeads(ARM_C, 'c', 450, 300);
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const notices: UpsellTickNotice[] = [];
    const summary = await runUpsellTick({ now: NOW, budgetMs: 8000, deps: { notify: async (notice) => void notices.push(notice) } });
    // L'alerte d'ensemble (encadrés cumulés contre le témoin) peut s'ajouter : elle ne déclenche aucune action.
    expect(summary.experiments?.[0]?.actions.slice(0, 2)).toEqual([`pause_arm:${ARM_B}`, 'weights']);
    expect(summary.experiments?.[0]?.actions.some((action) => action.startsWith('winner') || action === 'pause_experiment')).toBe(false);

    const arms = await armStates();
    expect(arms.b).toEqual({ status: 'paused', weightBp: 0 });
    expect(arms.temoin).toEqual({ status: 'active', weightBp: 2500 });
    expect(arms.a?.weightBp).toBe(3750);
    expect(arms.c?.weightBp).toBe(3750);
    expect(Object.values(arms).reduce((sum, arm) => sum + arm.weightBp, 0)).toBe(10_000);
    expect(await experimentRow()).toMatchObject({ status: 'running' });

    const [line] = await logLines('pause_arm');
    expect(line).toMatchObject({ actor: 'system:tick' });
    expect(line?.detail).toMatchObject({ arm: ARM_B, threshold: 0.975, weights_bp: { temoin: 2500, a: 3750, b: 0, c: 3750 } });
    expect(notices.filter((notice) => notice.type === 'pause_arm')).toEqual([expect.objectContaining({ type: 'pause_arm', armId: ARM_B })]);
    expect(logger.warn).toHaveBeenCalledWith(UPSELL_LOG.tickArmPaused, expect.objectContaining({ arm: ARM_B, n: 450, orders: 150 }));
  });

  it('dernier encadré mis en pause : le témoin seul est servi, l\'expérience passe en pause (CO-10)', async () => {
    await seedExperiment();
    await exec(`UPDATE upsell_arm SET status = 'stopped', weight_bp = 0, base_weight_bp = 0 WHERE key IN ('b', 'c')`);
    await exec(`UPDATE upsell_arm SET weight_bp = 5000, base_weight_bp = 5000 WHERE key IN ('temoin', 'a')`);
    await seedLeads(ARM_CONTROL, 't', 450, 300);
    await seedLeads(ARM_A, 'a', 450, 150);
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const summary = await runUpsellTick({ now: NOW, budgetMs: 8000 });
    expect(summary.experiments?.[0]?.error).toBeUndefined();
    expect(summary.experiments?.[0]?.actions).toEqual([`pause_arm:${ARM_A}`, 'weights', 'pause_experiment', 'alert:all_arms_paused']);
    expect(await experimentRow()).toMatchObject({ status: 'paused' });
    const arms = await armStates();
    expect(arms.temoin).toEqual({ status: 'active', weightBp: 10_000 });
    expect(arms.a).toEqual({ status: 'paused', weightBp: 0 });
    expect(await upsellExperimentsRepo.getServed('step2_inline')).toBeNull();
  });
});

describe('runUpsellTick — erreurs et budget', () => {
  it('decide qui lève : aucune écriture, erreur dans le résumé, pas de nouvel essai avant une heure', async () => {
    await seedExperiment({ autoSwitch: true });
    await seedClearWinner();
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const summary = await runUpsellTick({
      now: NOW,
      budgetMs: 8000,
      deps: {
        decide: () => {
          throw new Error('calcul impossible');
        },
      },
    });
    expect(summary.experiments).toEqual([expect.objectContaining({ id: EXPERIMENT, claimed: true, actions: [], error: 'calcul impossible' })]);
    expect(error).toHaveBeenCalledWith(UPSELL_LOG.tickFailed, expect.objectContaining({ experiment: EXPERIMENT, error: 'calcul impossible' }));
    expect(await experimentRow()).toMatchObject({ status: 'running', winner_arm_id: null });
    expect(await logLines()).toEqual([]);
    expect(Object.values(await armStates())).toEqual(Array.from({ length: 4 }, () => ({ status: 'active', weightBp: 2500 })));
    // La réservation est validée avant le calcul : la minute suivante ne réessaie pas.
    expect((await runUpsellTick({ now: minutes(1), budgetMs: 8000 })).experiments?.[0]?.claimed).toBe(false);
  });

  it('strategy_config illisible : erreur dans le résumé, rien d\'écrit', async () => {
    await seedExperiment();
    await seedQuiet();
    await exec(`UPDATE upsell_experiment SET strategy_config = '{"inconnu": 1}'::jsonb`);
    vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const summary = await runUpsellTick({ now: NOW, budgetMs: 8000 });
    expect(summary.experiments?.[0]?.error).toBeTruthy();
    expect(await logLines()).toEqual([]);
  });

  it('budget à 0 ms : rien n\'est fait, résumé budget_exceeded, réservation laissée libre', async () => {
    await seedExperiment({ autoSwitch: true });
    await seedClearWinner();
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const summary = await runUpsellTick({ now: NOW, budgetMs: 0 });
    expect(summary.experiments).toEqual([]);
    expect(summary.budgetExceeded).toEqual({ done: 0, remaining: 1 });
    expect(warn).toHaveBeenCalledWith(UPSELL_LOG.tickBudgetExceeded, { done: 0, remaining: 1 });
    expect(await experimentRow()).toMatchObject({ status: 'running', weights_updated_at: null });
    // Le passage suivant a la main.
    expect((await runUpsellTick({ now: minutes(1), budgetMs: 8000 })).experiments?.[0]?.claimed).toBe(true);
  });

  it('un envoi d\'alerte en échec ne défait pas la décision', async () => {
    await seedExperiment({ autoSwitch: true });
    await seedClearWinner();
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const summary = await runUpsellTick({
      now: NOW,
      budgetMs: 8000,
      deps: {
        notify: async () => {
          throw new Error('canal fermé');
        },
      },
    });
    expect(summary.experiments?.[0]?.error).toBeUndefined();
    expect(await experimentRow()).toMatchObject({ status: 'completed', winner_arm_id: ARM_A });
    expect(error).toHaveBeenCalledWith(UPSELL_LOG.alertFailed, expect.objectContaining({ experiment: EXPERIMENT, error: 'canal fermé' }));
  });
});

describe('runUpsellTick — alertes (CO-12)', () => {
  it('répartition anormale : une ligne alert par jour et par code, pas une par passage', async () => {
    await seedExperiment();
    await seedLeads(ARM_CONTROL, 't', 750, 0);
    await seedLeads(ARM_A, 'a', 710, 0);
    await seedLeads(ARM_B, 'b', 590, 0);
    await seedLeads(ARM_C, 'c', 750, 0);
    const notices: UpsellTickNotice[] = [];
    const notify = async (notice: UpsellTickNotice) => void notices.push(notice);

    const first = await runUpsellTick({ now: NOW, budgetMs: 8000, deps: { notify } });
    expect(first.experiments?.[0]?.actions).toEqual(['alert:srm']);
    const second = await runUpsellTick({ now: minutes(60), budgetMs: 8000, deps: { notify } });
    expect(second.experiments?.[0]).toMatchObject({ claimed: true, actions: [] });
    const third = await runUpsellTick({ now: minutes(120), budgetMs: 8000, deps: { notify } });
    expect(third.experiments?.[0]?.actions).toEqual([]);

    let alerts = await logLines('alert');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ actor: 'system:tick', detail: { code: 'srm', arm: null, day: '2026-12-22' } });
    expect(notices).toHaveLength(1);

    // Le lendemain, la condition tient toujours : une nouvelle ligne.
    const nextDay = await runUpsellTick({ now: minutes(24 * 60), budgetMs: 8000, deps: { notify } });
    expect(nextDay.experiments?.[0]?.actions).toEqual(['alert:srm']);
    alerts = await logLines('alert');
    expect(alerts.map((line) => line.detail.day)).toEqual(['2026-12-22', '2026-12-23']);
  });

  it('rappel de livraison 14 jours après la bascule : une seule fois', async () => {
    await seedExperiment();
    await seedQuiet();
    const ended = new Date(NOW.getTime() - 15 * DAY);
    await exec(`UPDATE upsell_experiment SET status = 'completed', started_at = $1, ended_at = $2, winner_arm_id = $3`, [
      new Date(ended.getTime() - 10 * DAY).toISOString(),
      ended.toISOString(),
      ARM_A,
    ]);
    await exec(`UPDATE upsell_arm SET status = 'winner', weight_bp = 9000 WHERE key = 'a'`);
    await exec(`UPDATE upsell_arm SET weight_bp = 1000 WHERE key = 'temoin'`);
    await exec(`UPDATE upsell_arm SET status = 'stopped', weight_bp = 0 WHERE key IN ('b', 'c')`);

    const first = await runUpsellTick({ now: NOW, budgetMs: 8000 });
    expect(first.experiments?.[0]?.error).toBeUndefined();
    expect(first.experiments?.[0]?.actions).toContain('alert:delivery_check_due');
    const nextDay = await runUpsellTick({ now: minutes(24 * 60), budgetMs: 8000 });
    expect(nextDay.experiments?.[0]?.claimed).toBe(true);
    expect(nextDay.experiments?.[0]?.actions).not.toContain('alert:delivery_check_due');
    const alerts = (await logLines('alert')).filter((line) => line.detail.code === 'delivery_check_due');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.detail).toMatchObject({ arm: ARM_A });
  });
});

describe('expectedDrawnByArm', () => {
  const arms = [
    { id: 'uar_t', key: 'temoin', baseWeightBp: 5000 },
    { id: 'uar_a', key: 'a', baseWeightBp: 5000 },
  ];
  const at = (hour: number) => new Date(Date.UTC(2026, 11, 14, hour));

  it('avant toute ligne : parts de départ ; ensuite, la part du bras au moment de chaque fiche', () => {
    expect(expectedDrawnByArm(arms, [], [at(1), at(2)])).toEqual({ uar_t: 1, uar_a: 1 });
    const lines = [
      { at: at(10), weightsBp: { temoin: 1000, a: 9000 } },
      { at: at(5), weightsBp: { temoin: 2000, a: 8000 } },
    ];
    const expected = expectedDrawnByArm(arms, lines, [at(1), at(5), at(7), at(12)]);
    expect(expected.uar_t).toBeCloseTo(0.5 + 0.2 + 0.2 + 0.1, 10);
    expect(expected.uar_a).toBeCloseTo(0.5 + 0.8 + 0.8 + 0.9, 10);
  });
});
