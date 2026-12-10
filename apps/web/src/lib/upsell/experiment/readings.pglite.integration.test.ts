// @vitest-environment node
/**
 * Lecture commune des chiffres d'une expérience (décision CO-34), sur un vrai
 * PostgreSQL en mémoire : ce que l'admin lit du moteur est ce que la tâche
 * planifiée donne à `decide` ; l'intervalle de l'écart au témoin est à 95 % ;
 * la lecture n'écrit rien.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { logger } from '@/lib/logging/logger';
import { loadUpsellExamples } from '@/lib/upsell/__fixtures__';
import { createUpsellTestDb, type UpsellTestDb } from '@/test/upsell/pglite';

vi.mock('../config', async (original) => ({
  ...(await original<typeof import('../config')>()),
  isUpsellEnvOn: () => true,
}));

import { upsellFixedConfigSchema } from '../contracts';
import { upsellExperimentsRepo, type UpsellExperimentWithArms } from '../db/repos/experiments';

import { decide, type DecideInput, type DecideOutput } from './decide';
import { buildDecideInput, loadExperimentEngine, readExperimentReadings, tickSeed, UPSELL_READINGS_STATEMENT_TIMEOUT_MS } from './readings';
import { mulberry32, posteriorMeanDraws } from './thompson';
import { runUpsellTick, tickSeed as tickSeedFromTick, UPSELL_TICK_STATEMENT_TIMEOUT_MS } from './tick';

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

const exec = (sql: string, params: unknown[] = []) => bench.client.query(sql, params);
const count = async (table: string): Promise<number> => (await bench.client.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]?.n ?? 0;

async function seedExperiment(options: { autoSwitch?: boolean; status?: string; started?: boolean } = {}): Promise<void> {
  await exec(`UPDATE upsell_settings SET enabled = true WHERE id = 'default'`);
  await exec(
    `INSERT INTO upsell_offer (id, key, name, type, status, lines, eligibility, crm_label) VALUES ($1, $2, $3, $4, 'active', $5::jsonb, '{}'::jsonb, $6)`,
    [OFFER.id, OFFER.key, OFFER.name, OFFER.type, JSON.stringify(OFFER.lines), OFFER.crm_label],
  );
  for (const p of examples.upsell_presentation) {
    await exec(`INSERT INTO upsell_presentation (id, offer_id, name, template, status, version) VALUES ($1, $2, $3, $4, 'published', 1)`, [p.id, p.offer_id, p.name, p.template]);
  }
  await exec(
    `INSERT INTO upsell_experiment (id, key, name, status, strategy, auto_switch, started_at) VALUES ($1, 'duo-lancement', 'Lancement', $2, 'fixed', $3, $4)`,
    [EXPERIMENT, options.status ?? 'running', options.autoSwitch ?? false, options.started === false ? null : STARTED.toISOString()],
  );
  for (const arm of examples.upsell_arm) {
    await exec(
      `INSERT INTO upsell_arm (id, experiment_id, key, label, is_control, presentation_id, base_weight_bp, weight_bp) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [arm.id, arm.experiment_id, arm.key, arm.label, arm.is_control, arm.presentation_id, arm.base_weight_bp, arm.weight_bp],
    );
  }
}

/** `n` fiches mûres du bras, dont les `orders` premières ont commandé pour `netCents` hors livraison. */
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

/** Le bras A rapporte nettement plus : `decide` le retient. */
async function seedClearWinner(): Promise<void> {
  await seedLeads(ARM_CONTROL, 't', 450, 250);
  await seedLeads(ARM_A, 'a', 450, 262, 15800, 5900);
  await seedLeads(ARM_B, 'b', 450, 250);
  await seedLeads(ARM_C, 'c', 450, 250);
}

const found = async (): Promise<UpsellExperimentWithArms> => {
  const value = await upsellExperimentsRepo.getById(EXPERIMENT);
  if (!value) throw new Error('expérience absente du banc');
  return value;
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
  vi.spyOn(logger, 'info').mockImplementation(() => undefined);
  vi.spyOn(logger, 'debug').mockImplementation(() => undefined);
  vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('lecture commune — même entrée pour la tâche et pour l\'admin [CO-34]', () => {
  it('la tâche donne à decide exactement ce que la lecture commune construit (chiffres, graine, premier tirage)', async () => {
    await seedExperiment();
    await seedClearWinner();
    const experiment = await found();
    const config = upsellFixedConfigSchema.parse(experiment.experiment.strategyConfig);

    const readings = await readExperimentReadings(experiment, config, NOW);
    const expected = buildDecideInput(experiment, config, readings, { now: NOW, startedAt: STARTED, status: 'running', guardrailDropBp: 150 });

    let seen: DecideInput | null = null;
    const spy = (input: DecideInput): DecideOutput => {
      seen = input;
      return decide(input);
    };
    await runUpsellTick({ now: NOW, budgetMs: 8000, deps: { decide: spy } });
    const got = seen as DecideInput | null;
    if (!got) throw new Error('decide non appelé par la tâche');

    const { rng: gotRng, ...gotRest } = got;
    const { rng: expectedRng, ...expectedRest } = expected;
    expect(gotRest).toEqual(expectedRest);
    expect(got.seed).toBe(tickSeed(EXPERIMENT, NOW));
    // Générateurs neufs de la même graine : même premier tirage (celui de la tâche a déjà servi à `decide`).
    expect(expectedRng.next()).toBe(mulberry32(tickSeed(EXPERIMENT, NOW)).next());
    expect(typeof gotRng.next).toBe('function');

    expect(readings.nTotal).toBe(1800);
    expect(readings.arms.map((arm) => [arm.key, arm.n, arm.orders, arm.drawn])).toEqual([
      ['temoin', 450, 250, 450],
      ['a', 450, 262, 450],
      ['b', 450, 250, 450],
      ['c', 450, 250, 450],
    ]);
    expect(readings.arms.every((arm) => Math.abs(arm.expectedDrawn - 450) < 1e-6)).toBe(true);
  });

  it('les noms gardés par tick.ts désignent la lecture commune', () => {
    expect(tickSeedFromTick).toBe(tickSeed);
    expect(UPSELL_TICK_STATEMENT_TIMEOUT_MS).toBe(UPSELL_READINGS_STATEMENT_TIMEOUT_MS);
  });
});

describe('loadExperimentEngine — ce que l\'admin lit du moteur [CO-34]', () => {
  it('bras en tête, probabilités, blocages, écart au témoin et son intervalle à 95 % — sans rien écrire', async () => {
    await seedExperiment({ autoSwitch: false });
    await seedClearWinner();
    const experiment = await found();
    const before = { log: await count('upsell_decision_log'), row: (await bench.client.query(`SELECT * FROM upsell_experiment`)).rows, arms: (await bench.client.query(`SELECT * FROM upsell_arm ORDER BY id`)).rows };

    const engine = await loadExperimentEngine(experiment, NOW);
    if (!engine) throw new Error('moteur attendu');

    expect(engine.seed).toBe(tickSeed(EXPERIMENT, NOW));
    expect(engine.draws).toBe(10_000);
    expect(engine.generatedAt).toBe(NOW.toISOString());
    expect(engine.leaderArmId).toBe(ARM_A);
    expect(engine.blockers).toEqual(['auto_switch_off']);
    expect(engine.readyArmId).toBe(ARM_A);
    expect(engine.thresholdsMet).toBe(true);
    expect(engine.smallestArmLeads).toBe(450);
    expect(Object.keys(engine.arms).sort()).toEqual([ARM_A, ARM_B, ARM_C, ARM_CONTROL].sort());
    const probabilities = Object.values(engine.arms).map((arm) => arm.probBest ?? 0);
    expect(probabilities.reduce((sum, value) => sum + value, 0)).toBeCloseTo(1, 5);
    expect(engine.arms[ARM_A]?.probBest).toBeGreaterThanOrEqual(0.95);

    // Témoin : référence, pas d'écart. Encadrés : écart = différence des moyennes, dans son intervalle.
    expect(engine.arms[ARM_CONTROL]).toMatchObject({ guardrail: 'reference', gapMad: null, gapInterval95Mad: null, matureLeads: 450 });
    for (const armId of [ARM_A, ARM_B, ARM_C]) {
      const figures = engine.arms[armId];
      if (!figures || figures.gapMad === null || figures.gapInterval95Mad === null) throw new Error(`écart attendu pour ${armId}`);
      expect(figures.gapMad).toBeCloseTo((figures.meanMad ?? 0) - (engine.arms[ARM_CONTROL]?.meanMad ?? 0), 10);
      expect(figures.gapInterval95Mad[0]).toBeLessThan(figures.gapMad);
      expect(figures.gapInterval95Mad[1]).toBeGreaterThan(figures.gapMad);
    }
    // A rapporte nettement plus : son intervalle à 95 % ne contient pas zéro.
    expect(engine.arms[ARM_A]?.gapInterval95Mad?.[0]).toBeGreaterThan(0);

    // Contrôle indépendant de l'intervalle : mêmes tirages rejoués ICI (graine de l'heure), centiles 2,5 et 97,5.
    const config = upsellFixedConfigSchema.parse(experiment.experiment.strategyConfig);
    const readings = await readExperimentReadings(experiment, config, NOW);
    const sorted = [...readings.arms].sort((a, b) => Number(b.isControl) - Number(a.isControl) || a.key.localeCompare(b.key));
    const draws = posteriorMeanDraws(
      sorted,
      { draws: config.posterior.draws, priorPseudoCount: config.posterior.prior_pseudo_count, maxDistinctAmounts: config.posterior.max_distinct_amounts },
      mulberry32(tickSeed(EXPERIMENT, NOW)),
    );
    const column = sorted.findIndex((arm) => arm.armId === ARM_A);
    const gaps = draws.map((row) => (row[column] ?? 0) - (row[0] ?? 0)).sort((a, b) => a - b);
    const centile = (q: number) => gaps[Math.min(gaps.length - 1, Math.floor(q * gaps.length))] ?? 0;
    expect(engine.arms[ARM_A]?.gapInterval95Mad).toEqual([centile(0.025), centile(0.975)]);
    // 95 % est plus large que 90 %.
    expect(centile(0.025)).toBeLessThan(centile(0.05));
    expect(centile(0.975)).toBeGreaterThan(centile(0.95));

    // Rien n'a été écrit : ni journal, ni expérience, ni bras.
    expect(await count('upsell_decision_log')).toBe(before.log);
    expect((await bench.client.query(`SELECT * FROM upsell_experiment`)).rows).toEqual(before.row);
    expect((await bench.client.query(`SELECT * FROM upsell_arm ORDER BY id`)).rows).toEqual(before.arms);
  });

  it('bascule automatique en marche : le moteur annonce le gagnant sans l\'appliquer ; la tâche, elle, bascule sur ce bras', async () => {
    await seedExperiment({ autoSwitch: true });
    await seedClearWinner();
    const engine = await loadExperimentEngine(await found(), NOW);
    expect(engine?.blockers).toEqual([]);
    expect(engine?.readyArmId).toBe(ARM_A);
    expect((await found()).experiment.status).toBe('running');
    expect(await count('upsell_decision_log')).toBe(0);

    await runUpsellTick({ now: NOW, budgetMs: 8000 });
    const after = await found();
    expect(after.experiment.status).toBe('completed');
    expect(after.experiment.winnerArmId).toBe(engine?.readyArmId);

    // Terminée, encore servie : le moteur se lit toujours, sans bras « prêt ».
    const later = await loadExperimentEngine(after, new Date(NOW.getTime() + 3_600_000));
    expect(later?.blockers).toEqual(['completed']);
    expect(later?.leaderArmId).toBe(ARM_A);
    expect(later?.readyArmId).toBeNull();
  });

  it('même heure : mêmes chiffres ; heure suivante : autre graine', async () => {
    await seedExperiment();
    await seedClearWinner();
    const experiment = await found();
    const first = await loadExperimentEngine(experiment, NOW);
    const second = await loadExperimentEngine(experiment, new Date(NOW.getTime() + 60_000));
    expect(second?.seed).toBe(first?.seed);
    expect(second?.arms).toEqual(first?.arms);
    const next = await loadExperimentEngine(experiment, new Date(NOW.getTime() + 61 * 60_000));
    expect(next?.seed).not.toBe(first?.seed);
  });

  it('en pause : calculée comme une expérience en cours ; aucune fiche : blocage no_mature_leads, aucun écart', async () => {
    await seedExperiment({ status: 'paused' });
    const engine = await loadExperimentEngine(await found(), NOW);
    expect(engine?.blockers).toEqual(['no_mature_leads']);
    expect(engine?.leaderArmId).toBeNull();
    expect(engine?.thresholdsMet).toBe(false);
    expect(engine?.arms[ARM_A]).toMatchObject({ probBest: null, gapMad: null, gapInterval95Mad: null, guardrail: 'not_judged', matureLeads: 0 });
  });

  it('brouillon, jamais lancée, configuration invalide : null, sans lire les chiffres', async () => {
    await seedExperiment({ status: 'draft', started: false });
    const query = vi.spyOn(bench.client, 'query');
    const draft = await found();
    query.mockClear();
    expect(await loadExperimentEngine(draft, NOW)).toBeNull();
    expect(await loadExperimentEngine({ ...draft, experiment: { ...draft.experiment, status: 'running', startedAt: null } }, NOW)).toBeNull();
    expect(
      await loadExperimentEngine({ ...draft, experiment: { ...draft.experiment, status: 'running', startedAt: STARTED, strategyConfig: { inconnu: 1 } } }, NOW),
    ).toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

  it('decide en erreur : la lecture lève, l\'appelant décide quoi afficher', async () => {
    await seedExperiment();
    await seedClearWinner();
    await expect(
      loadExperimentEngine(await found(), NOW, {
        decide: () => {
          throw new Error('calcul impossible');
        },
      }),
    ).rejects.toThrow('calcul impossible');
  });
});
