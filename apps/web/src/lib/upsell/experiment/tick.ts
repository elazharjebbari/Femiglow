/**
 * Tâche planifiée de l'upsell (UPS-034) — `runUpsellTick()` : lit les chiffres,
 * appelle `decide`, écrit ce qu'il décide (09-experimentation/tache-planifiee.md,
 * regle-arret-bascule.md). Appelée par `POST /api/cron/tick`, chaque minute.
 *
 * Règles :
 *   - coupe-circuit d'abord (D16) : `CHECKOUT_UPSELL` coupé, la tâche ne lit rien
 *     et ne journalise rien ; réglage de l'admin coupé, elle ne lit que lui ;
 *   - au plus une fois par heure et par expérience : réservation atomique de
 *     `weights_updated_at` (55 minutes, pour tourner à heure fixe sans dériver).
 *     Deux passages en même temps : un seul travaille. La réservation est prise
 *     AVANT le calcul : un calcul en échec n'est pas réessayé avant une heure ;
 *   - durée bornée : `budgetMs` contrôlé avant chaque expérience, 5 expériences
 *     au plus, lecture des chiffres sous `statement_timeout` ;
 *   - aucune exception ne sort pour une expérience : son erreur est rendue dans
 *     le résumé. La route attrape le reste ;
 *   - une alerte n'est journalisée qu'une fois par jour, par code et par bras
 *     (CO-12) ; `no_conclusion` et `delivery_check_due` une seule fois ;
 *   - journaux `upsell.tick.*` et `upsell.alert.*` : identifiants, comptes et
 *     probabilités ; aucune donnée de cliente.
 *
 * Seul fichier de `experiment/` qui lit la base ; l'horloge et le hasard y
 * entrent par les arguments (`now`, graine dérivée de l'heure).
 */
import { and, eq, sql } from 'drizzle-orm';

import { logger } from '@/lib/logging/logger';

import { isUpsellEnvOn } from '../config';
import { UPSELL_LOG, UPSELL_STRATEGY_CONFIG_SCHEMAS, type UpsellAlertCode } from '../contracts';
import { UPSELL_TICK_ACTOR, upsellDecisionLogRepo } from '../db/repos/decision-log';
import { upsellExperimentsRepo, type UpsellArmChange, type UpsellExperimentWithArms } from '../db/repos/experiments';
import { requireUpsellDb, upsellSettingsRepo, type UpsellExecutor } from '../db/repos/settings';
import { upsellAssignment, type UpsellArmRow, type UpsellDecisionLogRow, type UpsellExperimentRow } from '../db/schema';
import { getUpsellArmAmounts, getUpsellArmStats } from '../stats/queries';

import { ALLOCATE_TOTAL_BP } from './allocate';
import { decide as realDecide, type ArmStats, type DecideAction, type DecideInput, type DecideOutput } from './decide';
import { mulberry32, seedFrom } from './thompson';

/** Réservation horaire : 55 minutes et non 60, pour tourner à heure fixe avec un appel par minute. */
export const UPSELL_TICK_RESERVE_MS = 55 * 60 * 1000;
/** Expériences traitées par passage, au plus. */
export const UPSELL_TICK_MAX_EXPERIMENTS = 5;
/** Délai maximal d'une requête de lecture de la tâche. */
export const UPSELL_TICK_STATEMENT_TIMEOUT_MS = 3000;

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** Alertes envoyées une seule fois par expérience, et non une fois par jour. */
const ONCE_ALERTS: ReadonlySet<UpsellAlertCode> = new Set(['no_conclusion', 'delivery_check_due']);

export interface UpsellTickExperimentSummary {
  id: string;
  claimed: boolean;
  /** 'weights', 'pause_arm:uar_…', 'winner:uar_…', 'pause_experiment', 'alert:srm', … */
  actions: string[];
  tookMs: number;
  error?: string;
}

export interface UpsellTickSummary {
  skipped?: 'env_off' | 'settings_off' | 'no_experiment' | 'not_run';
  experiments?: UpsellTickExperimentSummary[];
  /** Budget de temps dépassé : expériences traitées, expériences laissées pour le passage suivant. */
  budgetExceeded?: { done: number; remaining: number };
  tookMs?: number;
}

/** Ce que la tâche fait savoir hors du journal des décisions. */
export interface UpsellTickNotice {
  type: 'winner' | 'pause_arm' | 'alert';
  experimentId: string;
  armId: string | null;
  code?: UpsellAlertCode;
  value?: number;
}

export interface TickDeps {
  /** Calcul de la décision ; remplaçable dans les tests. */
  decide: (input: DecideInput) => DecideOutput;
  /** Horloge du budget de temps, en millisecondes. */
  clock: () => number;
  /** Envoi hors admin d'une alerte déjà journalisée. Défaut : aucun canal, le journal seul. */
  notify: (notice: UpsellTickNotice) => Promise<void>;
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const isTimeout = (error: unknown): boolean => /statement timeout|canceling statement/iu.test(errorText(error));

/** Jour du Maroc, `AAAA-MM-JJ` : la journée d'une alerte. */
function moroccoDay(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/** Graine de l'heure : la même pour la tâche et pour l'écran de l'admin (moteur.md §7). */
export function tickSeed(experimentId: string, now: Date): number {
  return seedFrom(`${experimentId}|${now.toISOString().slice(0, 13)}`);
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Poids par clé de bras portés par une ligne du journal, s'il y en a. */
function weightsOf(line: UpsellDecisionLogRow): Record<string, number> | null {
  const raw = line.kind === 'rollback' ? line.detail.restored_weights_bp : line.detail.weights_bp;
  if (!isRecord(raw)) return null;
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Fiches attendues par bras d'après les poids journalisés (regle-arret-bascule.md
 * §4) : chaque fiche compte, pour chaque bras, la part que ce bras avait au
 * moment de son affectation. Avant la première ligne : les parts de départ.
 */
export function expectedDrawnByArm(
  arms: readonly Pick<UpsellArmRow, 'id' | 'key' | 'baseWeightBp'>[],
  weightLines: readonly { at: Date; weightsBp: Record<string, number> }[],
  assignedAt: readonly Date[],
): Record<string, number> {
  const lines = [...weightLines].sort((a, b) => a.at.getTime() - b.at.getTime());
  const times = assignedAt.map((date) => date.getTime()).sort((a, b) => a - b);
  const expected: Record<string, number> = Object.fromEntries(arms.map((arm) => [arm.id, 0]));
  const base: Record<string, number> = Object.fromEntries(arms.map((arm) => [arm.key, arm.baseWeightBp]));
  let cursor = -1;
  let current = base;
  for (const time of times) {
    while (cursor + 1 < lines.length && (lines[cursor + 1]?.at.getTime() ?? Infinity) <= time) {
      cursor += 1;
      current = lines[cursor]?.weightsBp ?? current;
    }
    for (const arm of arms) expected[arm.id] = (expected[arm.id] ?? 0) + (current[arm.key] ?? 0) / ALLOCATE_TOTAL_BP;
  }
  return expected;
}

interface TickReadings {
  arms: ArmStats[];
  nTotal: number;
  recentAssignments: { total: number; byArm: Record<string, number> };
  sinceWinner?: DecideInput['sinceWinner'];
  lastPauseOrRollbackAt: Date | null;
  log: UpsellDecisionLogRow[];
}

/** Toutes les lectures d'une expérience, dans une transaction sous `statement_timeout`. */
async function readExperiment(found: UpsellExperimentWithArms, config: DecideInput['experiment']['config'], now: Date): Promise<TickReadings> {
  const { experiment, arms } = found;
  return requireUpsellDb().transaction(async (tx) => {
    const executor: UpsellExecutor = tx;
    await tx.execute(sql.raw(`SET LOCAL statement_timeout = ${UPSELL_TICK_STATEMENT_TIMEOUT_MS}`));

    const filter = { experimentId: experiment.id, now, maturityMinutes: config.maturity_minutes };
    const mature = await getUpsellArmStats(filter, executor);
    const amounts = await getUpsellArmAmounts(filter, executor);
    // CO-17 : le contrôle de répartition porte sur toutes les fiches affectées non forcées.
    const all = await getUpsellArmStats({ ...filter, mature: false }, executor);
    const recent = await getUpsellArmStats({ ...filter, mature: false, from: new Date(now.getTime() - config.starved_hours * HOUR_MS) }, executor);
    const log = await upsellDecisionLogRepo.list(experiment.id, { limit: 2000 }, executor);
    const assigned = await tx
      .select({ assignedAt: upsellAssignment.assignedAt })
      .from(upsellAssignment)
      .where(and(eq(upsellAssignment.experimentId, experiment.id), eq(upsellAssignment.forced, false)));

    const weightLines = log.flatMap((line) => {
      const weightsBp = weightsOf(line);
      return weightsBp ? [{ at: line.at, weightsBp }] : [];
    });
    const expected = expectedDrawnByArm(arms, weightLines, assigned.map((row) => row.assignedAt));

    const armStats: ArmStats[] = arms.map((arm) => {
      const counted = mature.find((row) => row.armId === arm.id);
      return {
        armId: arm.id,
        key: arm.key,
        isControl: arm.isControl,
        status: arm.status,
        baseWeightBp: arm.baseWeightBp,
        weightBp: arm.weightBp,
        n: counted?.assigned ?? 0,
        orders: counted?.orders ?? 0,
        amounts: amounts.find((row) => row.armId === arm.id)?.amounts ?? new Map<number, number>(),
        drawn: all.find((row) => row.armId === arm.id)?.assigned ?? 0,
        expectedDrawn: expected[arm.id] ?? 0,
      };
    });

    let sinceWinner: DecideInput['sinceWinner'];
    if (experiment.status === 'completed' && experiment.winnerArmId && experiment.endedAt) {
      const since = await getUpsellArmStats({ ...filter, from: experiment.endedAt }, executor);
      const winner = since.find((row) => row.armId === experiment.winnerArmId);
      const control = since.find((row) => row.isControl);
      if (winner && control && !winner.isControl) {
        sinceWinner = { winner: { n: winner.assigned, orders: winner.orders }, control: { n: control.assigned, orders: control.orders } };
      }
    }

    const lastHeavy = log.find((line) => line.kind === 'pause_arm' || line.kind === 'rollback');
    return {
      arms: armStats,
      nTotal: armStats.reduce((sum, arm) => sum + arm.n, 0),
      recentAssignments: {
        total: recent.reduce((sum, row) => sum + row.assigned, 0),
        byArm: Object.fromEntries(recent.map((row) => [row.armId, row.assigned])),
      },
      ...(sinceWinner ? { sinceWinner } : {}),
      lastPauseOrRollbackAt: lastHeavy ? lastHeavy.at : null,
      log,
    };
  });
}

function assertOk<T>(result: { ok: true; value: T } | { ok: false; code: string; details?: Record<string, unknown> }, step: string): T {
  if (result.ok) return result.value;
  throw new Error(`${step}: ${result.code}${result.details ? ` ${JSON.stringify(result.details)}` : ''}`);
}

const byKey = (arms: readonly ArmStats[], values: Readonly<Record<string, number>>): Record<string, number> =>
  Object.fromEntries(arms.flatMap((arm) => (values[arm.armId] === undefined ? [] : [[arm.key, values[arm.armId] as number]])));

/** Applique les actions de `decide` ; rend leurs noms pour le résumé. */
async function applyActions(
  found: UpsellExperimentWithArms,
  input: DecideInput,
  out: DecideOutput,
  readings: TickReadings,
  deps: TickDeps,
): Promise<string[]> {
  const { experiment, arms } = found;
  const { now } = input;
  const done: string[] = [];
  const context = { now, actor: UPSELL_TICK_ACTOR };
  const armById = new Map(arms.map((arm) => [arm.id, arm]));
  const statsById = new Map(readings.arms.map((arm) => [arm.armId, arm]));
  const control = readings.arms.find((arm) => arm.isControl);
  const { diagnostics } = out;
  const notices: UpsellTickNotice[] = [];

  const winner = out.actions.find((action): action is Extract<DecideAction, { kind: 'winner' }> => action.kind === 'winner');
  const pauses = out.actions.filter((action): action is Extract<DecideAction, { kind: 'pause_arm' }> => action.kind === 'pause_arm');
  const weights = out.actions.find((action): action is Extract<DecideAction, { kind: 'weights' }> => action.kind === 'weights');
  const pauseExperiment = out.actions.some((action) => action.kind === 'pause_experiment');

  if (winner) {
    // Bascule (AR05) : `completed`, bras `winner`, part témoin gardée, ligne `winner` ; annulable.
    assertOk(
      await upsellExperimentsRepo.declareWinner(experiment.id, winner.armId, {
        ...context,
        detail: {
          criterion: winner.criterion,
          days_elapsed: diagnostics.daysElapsed,
          thresholds: {
            min_days: experiment.minDays,
            min_per_arm: experiment.minPerArm,
            prob_best_min: input.experiment.config.decision.prob_best_min,
            max_expected_loss_pct: input.experiment.config.decision.max_expected_loss_pct,
            guardrail_drop_bp: input.settings.guardrailDropBp,
          },
          stats: Object.fromEntries(
            readings.arms.map((arm) => [arm.key, { n: arm.n, orders: arm.orders, mean_mad: diagnostics.meanMad[arm.armId] ?? null }]),
          ),
          prob_best: byKey(readings.arms, diagnostics.probBest),
          expected_loss_mad: byKey(readings.arms, diagnostics.expectedLossMad),
          order_rate_drop_prob: byKey(readings.arms, diagnostics.orderRateDropProb),
          srm: diagnostics.srm ? { chi2: diagnostics.srm.chi2, df: diagnostics.srm.df, p_value: diagnostics.srm.pValue } : null,
          seed: diagnostics.seed,
          draws: diagnostics.draws,
        },
      }),
      'winner',
    );
    done.push(`winner:${winner.armId}`);
    logger.warn(UPSELL_LOG.tickWinner, {
      experiment: experiment.id,
      arm: winner.armId,
      criterion: winner.criterion,
      prob_best: diagnostics.probBest[winner.armId] ?? null,
      expected_loss_mad: diagnostics.expectedLossMad[winner.armId] ?? null,
    });
    notices.push({ type: 'winner', experimentId: experiment.id, armId: winner.armId });
  } else if (pauses.length > 0) {
    // Pause par le garde-fou : part redistribuée ; plus aucun encadré : le témoin seul, expérience en pause (CO-10).
    const pausedIds = new Set(pauses.map((pause) => pause.armId));
    const target: Record<string, number> = {};
    for (const arm of arms) {
      if (pauseExperiment) target[arm.id] = arm.isControl ? ALLOCATE_TOTAL_BP : 0;
      else target[arm.id] = weights?.weightsBp[arm.id] ?? (pausedIds.has(arm.id) ? 0 : arm.weightBp);
    }
    const changes: UpsellArmChange[] = arms.map((arm) => ({
      armId: arm.id,
      weightBp: target[arm.id] ?? 0,
      ...(pausedIds.has(arm.id) ? { status: 'paused' as const } : {}),
    }));
    assertOk(
      await upsellExperimentsRepo.applyArmChanges(
        experiment.id,
        changes,
        {
          kind: 'pause_arm',
          detail: {
            arms: pauses.map((pause) => {
              const stats = statsById.get(pause.armId);
              return { arm: pause.armId, arm_key: armById.get(pause.armId)?.key ?? null, order_rate_drop_prob: pause.probability, n: stats?.n ?? 0, orders: stats?.orders ?? 0 };
            }),
            arm: pauses[0]?.armId ?? null,
            control: control ? { n: control.n, orders: control.orders } : null,
            threshold: input.experiment.config.guardrail.pause_prob,
            seed: diagnostics.seed,
            draws: diagnostics.draws,
          },
        },
        context,
      ),
      'pause_arm',
    );
    for (const pause of pauses) {
      const stats = statsById.get(pause.armId);
      done.push(`pause_arm:${pause.armId}`);
      logger.warn(UPSELL_LOG.tickArmPaused, { experiment: experiment.id, arm: pause.armId, probability: pause.probability, n: stats?.n ?? 0, orders: stats?.orders ?? 0 });
      notices.push({ type: 'pause_arm', experimentId: experiment.id, armId: pause.armId, value: pause.probability });
    }
    done.push('weights');
    if (pauseExperiment && experiment.status === 'running') {
      assertOk(await upsellExperimentsRepo.pause(experiment.id, { ...context, reason: 'all_arms_paused' }), 'pause_experiment');
      done.push('pause_experiment');
    }
  } else if (weights) {
    // Poids du bandit.
    const changes: UpsellArmChange[] = arms.flatMap((arm) => {
      const weightBp = weights.weightsBp[arm.id];
      return weightBp === undefined ? [] : [{ armId: arm.id, weightBp }];
    });
    assertOk(
      await upsellExperimentsRepo.applyArmChanges(
        experiment.id,
        changes,
        { kind: 'weights', detail: { reason: weights.reason, prob_best: byKey(readings.arms, diagnostics.probBest), seed: diagnostics.seed, draws: diagnostics.draws } },
        context,
      ),
      'weights',
    );
    done.push('weights');
    logger.info(UPSELL_LOG.tickWeightsChanged, {
      experiment: experiment.id,
      previous_weights_bp: Object.fromEntries(arms.map((arm) => [arm.key, arm.weightBp])),
      weights_bp: Object.fromEntries(arms.map((arm) => [arm.key, weights.weightsBp[arm.id] ?? arm.weightBp])),
    });
  }

  // Alertes : une ligne de journal par jour, par code et par bras (CO-12).
  const day = moroccoDay(now);
  const alreadySent = (code: UpsellAlertCode, armId: string | null): boolean =>
    readings.log.some((line) => {
      if (line.kind !== 'alert' || line.detail.code !== code) return false;
      if ((line.detail.arm ?? null) !== armId) return false;
      if (ONCE_ALERTS.has(code)) {
        // `delivery_check_due` : une fois par bascule ; `no_conclusion` : une fois par expérience.
        return code !== 'delivery_check_due' || !experiment.endedAt || line.at.getTime() >= experiment.endedAt.getTime();
      }
      return line.detail.day === day;
    });
  const written = new Set<string>();
  for (const action of out.actions) {
    if (action.kind !== 'alert') continue;
    const armId = action.armId ?? null;
    const key = `${action.code}|${armId ?? ''}`;
    if (written.has(key) || alreadySent(action.code, armId)) continue;
    written.add(key);
    await upsellDecisionLogRepo.append({
      experimentId: experiment.id,
      kind: 'alert',
      detail: { code: action.code, arm: armId, value: action.value ?? null, day },
      actor: UPSELL_TICK_ACTOR,
      at: now,
    });
    done.push(`alert:${action.code}`);
    notices.push({ type: 'alert', experimentId: experiment.id, armId, code: action.code, ...(action.value !== undefined ? { value: action.value } : {}) });
  }

  // Envois hors admin, après les écritures : un échec ne défait rien (le bandeau lit le journal).
  for (const notice of notices) {
    const fields = { code: notice.code ?? notice.type, experiment: notice.experimentId, arm: notice.armId };
    try {
      await deps.notify(notice);
      logger.info(UPSELL_LOG.alertSent, fields);
    } catch (error) {
      logger.error(UPSELL_LOG.alertFailed, { ...fields, error: errorText(error) });
    }
  }
  return done;
}

async function processExperiment(row: UpsellExperimentRow, now: Date, deps: TickDeps): Promise<{ actions: string[]; nTotal: number; seed: number; draws: number }> {
  const found = await upsellExperimentsRepo.getById(row.id);
  if (!found) throw new Error('experiment_not_found');
  const { experiment } = found;
  if (experiment.status !== 'running' && experiment.status !== 'completed') throw new Error(`experiment_status:${experiment.status}`);
  if (!experiment.startedAt) throw new Error('experiment_not_started');
  const config = UPSELL_STRATEGY_CONFIG_SCHEMAS[experiment.strategy].parse(experiment.strategyConfig);
  const settings = await upsellSettingsRepo.get();

  let readings: TickReadings;
  const readStartedAt = deps.clock();
  try {
    readings = await readExperiment(found, config, now);
  } catch (error) {
    if (isTimeout(error)) logger.warn(UPSELL_LOG.tickTimeout, { experiment: experiment.id, step: 'stats', took_ms: deps.clock() - readStartedAt });
    throw error;
  }

  const seed = tickSeed(experiment.id, now);
  const input: DecideInput = {
    experiment: {
      id: experiment.id,
      key: experiment.key,
      status: experiment.status,
      strategy: experiment.strategy,
      config,
      holdoutPct: experiment.holdoutPct,
      autoSwitch: experiment.autoSwitch,
      minDays: experiment.minDays,
      minPerArm: experiment.minPerArm,
      startedAt: experiment.startedAt,
      winnerArmId: experiment.winnerArmId,
      winnerAt: experiment.winnerArmId ? experiment.endedAt : null,
    },
    settings: { guardrailDropBp: settings?.guardrailDropBp ?? 150 },
    arms: readings.arms,
    now,
    rng: mulberry32(seed),
    seed,
    lastPauseOrRollbackAt: readings.lastPauseOrRollbackAt,
    recentAssignments: readings.recentAssignments,
    ...(readings.sinceWinner ? { sinceWinner: readings.sinceWinner } : {}),
  };
  // Calcul pur : s'il lève, rien n'a encore été écrit.
  const out = deps.decide(input);

  const applyStartedAt = deps.clock();
  let actions: string[];
  try {
    actions = await applyActions(found, input, out, readings, deps);
  } catch (error) {
    if (isTimeout(error)) logger.warn(UPSELL_LOG.tickTimeout, { experiment: experiment.id, step: 'apply', took_ms: deps.clock() - applyStartedAt });
    throw error;
  }
  return { actions, nTotal: readings.nTotal, seed: out.diagnostics.seed, draws: out.diagnostics.draws };
}

/**
 * Un passage de la tâche. Rend un résumé, y compris quand rien n'est fait.
 * Une panne avant la première expérience (réglages ou liste illisibles) remonte
 * à la route, qui l'attrape et la journalise (`upsell.tick.failed`).
 */
export async function runUpsellTick(opts: { now: Date; budgetMs: number; deps?: Partial<TickDeps> }): Promise<UpsellTickSummary> {
  // 1. Coupe-circuit : coupé, la tâche ne lit rien d'autre et ne journalise rien.
  if (!isUpsellEnvOn()) return { skipped: 'env_off' };
  if (!(await upsellSettingsRepo.isEnabled())) return { skipped: 'settings_off' };

  const deps: TickDeps = {
    decide: opts.deps?.decide ?? realDecide,
    clock: opts.deps?.clock ?? Date.now,
    notify: opts.deps?.notify ?? (async () => undefined),
  };
  const startedAt = deps.clock();

  // 2. Expériences concernées : `running`, et `completed` encore servies.
  const tickable = (await upsellExperimentsRepo.listTickable()).slice(0, UPSELL_TICK_MAX_EXPERIMENTS);
  if (tickable.length === 0) return { skipped: 'no_experiment' };

  const experiments: UpsellTickExperimentSummary[] = [];
  let budgetExceeded: UpsellTickSummary['budgetExceeded'];
  for (const [index, row] of tickable.entries()) {
    if (deps.clock() - startedAt >= opts.budgetMs) {
      // Les expériences non traitées gardent leur réservation libre : elles passeront à la minute suivante.
      budgetExceeded = { done: index, remaining: tickable.length - index };
      logger.warn(UPSELL_LOG.tickBudgetExceeded, budgetExceeded);
      break;
    }
    const began = deps.clock();
    let claimed = false;
    try {
      // 3. Réservation atomique, validée avant le calcul.
      claimed = await upsellExperimentsRepo.reserveTick(row.id, opts.now, UPSELL_TICK_RESERVE_MS);
      if (!claimed) {
        experiments.push({ id: row.id, claimed: false, actions: [], tookMs: deps.clock() - began });
        continue;
      }
      const result = await processExperiment(row, opts.now, deps);
      const tookMs = deps.clock() - began;
      experiments.push({ id: row.id, claimed: true, actions: result.actions, tookMs });
      logger.info(UPSELL_LOG.tickDone, { experiment: row.id, actions: result.actions, took_ms: tookMs, n_total: result.nTotal, seed: result.seed, draws: result.draws });
    } catch (error) {
      const message = errorText(error);
      experiments.push({ id: row.id, claimed, actions: [], tookMs: deps.clock() - began, error: message });
      logger.error(UPSELL_LOG.tickFailed, { experiment: row.id, error: message });
    }
  }

  return { experiments, ...(budgetExceeded ? { budgetExceeded } : {}), tookMs: deps.clock() - startedAt };
}
