/**
 * Lecture commune des chiffres d'une expérience (décision CO-34) — ce que la
 * tâche planifiée (`tick.ts`) et l'admin (`GET /api/admin/upsell/stats`, page
 * de détail) donnent à `decide`, lu une seule fois et de la même façon :
 * mêmes requêtes, même graine de l'heure, même entrée. L'écran et la tâche ne
 * peuvent donc pas diverger (09-experimentation/moteur.md §6-7).
 *
 *   - `readExperimentReadings` : les lectures, dans une transaction bornée par
 *     `statement_timeout` ;
 *   - `buildDecideInput` : l'entrée de `decide` (graine de l'heure) ;
 *   - `loadExperimentEngine` : pour l'admin, la sortie de `decide` rangée par
 *     bras (probabilité, écart au témoin et son intervalle à 95 %, garde-fou),
 *     avec le bras en tête, les blocages, les alertes et la répartition.
 *
 * Ce module LIT seulement : les actions de `decide` n'y sont jamais
 * appliquées (c'est le travail de `tick.ts`). Aucun tirage n'y est rejoué :
 * l'intervalle de l'écart vient des diagnostics de `decide`.
 */
import { and, eq, sql } from 'drizzle-orm';

import { UPSELL_STRATEGY_CONFIG_SCHEMAS, type UpsellAlertCode } from '../contracts';
import { upsellDecisionLogRepo } from '../db/repos/decision-log';
import type { UpsellExperimentWithArms } from '../db/repos/experiments';
import { requireUpsellDb, upsellSettingsRepo, type UpsellExecutor } from '../db/repos/settings';
import { upsellAssignment, type UpsellArmRow, type UpsellDecisionLogRow } from '../db/schema';
import { getUpsellArmAmounts, getUpsellArmStats } from '../stats/queries';

import { ALLOCATE_TOTAL_BP, compareArms } from './allocate';
import { decide as realDecide, type ArmStats, type DecideInput, type DecideOutput } from './decide';
import { mulberry32, seedFrom } from './thompson';

/** Délai maximal d'une requête de lecture, pour la tâche comme pour l'admin. */
export const UPSELL_READINGS_STATEMENT_TIMEOUT_MS = 3000;
/** Marge du garde-fou quand les réglages ne sont pas lisibles (1,5 point, D09). */
export const UPSELL_DEFAULT_GUARDRAIL_DROP_BP = 150;

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

type StrategyConfig = DecideInput['experiment']['config'];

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

/** Ce que `decide` reçoit de la base, plus le journal lu au passage. */
export interface ExperimentReadings {
  arms: ArmStats[];
  /** Fiches mûres, tous bras confondus. */
  nTotal: number;
  recentAssignments: { total: number; byArm: Record<string, number> };
  sinceWinner?: DecideInput['sinceWinner'];
  lastPauseOrRollbackAt: Date | null;
  log: UpsellDecisionLogRow[];
}

/**
 * Toutes les lectures d'une expérience, dans une transaction sous
 * `statement_timeout`. Lève si la base ne répond pas ou dépasse le délai.
 */
export async function readExperimentReadings(
  found: UpsellExperimentWithArms,
  config: StrategyConfig,
  now: Date,
  opts: { statementTimeoutMs?: number } = {},
): Promise<ExperimentReadings> {
  const { experiment, arms } = found;
  const timeoutMs = Math.max(1, Math.floor(opts.statementTimeoutMs ?? UPSELL_READINGS_STATEMENT_TIMEOUT_MS));
  return requireUpsellDb().transaction(async (tx) => {
    const executor: UpsellExecutor = tx;
    await tx.execute(sql.raw(`SET LOCAL statement_timeout = ${timeoutMs}`));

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

/**
 * L'entrée de `decide` pour une expérience lancée : graine de l'heure,
 * générateur neuf. `status` est donné par l'appelant : la tâche ne traite que
 * `running` et `completed` ; l'admin calcule une expérience en pause comme une
 * expérience en cours (rien n'étant appliqué, seul l'affichage en dépend).
 */
export function buildDecideInput(
  found: UpsellExperimentWithArms,
  config: StrategyConfig,
  readings: ExperimentReadings,
  opts: { now: Date; startedAt: Date; status: 'running' | 'completed'; guardrailDropBp: number },
): DecideInput {
  const { experiment } = found;
  const seed = tickSeed(experiment.id, opts.now);
  return {
    experiment: {
      id: experiment.id,
      key: experiment.key,
      status: opts.status,
      strategy: experiment.strategy,
      config,
      holdoutPct: experiment.holdoutPct,
      autoSwitch: experiment.autoSwitch,
      minDays: experiment.minDays,
      minPerArm: experiment.minPerArm,
      startedAt: opts.startedAt,
      winnerArmId: experiment.winnerArmId,
      winnerAt: experiment.winnerArmId ? experiment.endedAt : null,
    },
    settings: { guardrailDropBp: opts.guardrailDropBp },
    arms: readings.arms,
    now: opts.now,
    rng: mulberry32(seed),
    seed,
    lastPauseOrRollbackAt: readings.lastPauseOrRollbackAt,
    recentAssignments: readings.recentAssignments,
    ...(readings.sinceWinner ? { sinceWinner: readings.sinceWinner } : {}),
  };
}

// ─── Ce que l'admin lit du moteur ────────────────────────────────────────────

export type UpsellEngineGuardrailState = 'reference' | 'not_judged' | 'ok' | 'warning' | 'breached';

/** Chiffres du moteur pour un bras. Nul : non calculé (bras hors comparaison, pas de fiche mûre). */
export interface UpsellExperimentEngineArm {
  /** Fiches mûres du bras (affectées depuis 60 minutes au moins). */
  matureLeads: number;
  probBest: number | null;
  expectedLossMad: number | null;
  /** Perte attendue en % du revenu par fiche du témoin. */
  expectedLossPct: number | null;
  meanMad: number | null;
  /** Écart de revenu par fiche au témoin, en MAD, et son intervalle à 95 % (diagnostics de `decide`). */
  gapMad: number | null;
  gapInterval95Mad: [number, number] | null;
  guardrail: UpsellEngineGuardrailState;
  orderRateDropProbability: number | null;
  /** Taux de commande du bras moins celui du témoin, en points (fiches mûres). */
  orderRateDeltaPoints: number | null;
}

/** La sortie de `decide` telle que l'admin l'affiche. Rien n'y est appliqué. */
export interface UpsellExperimentEngine {
  generatedAt: string;
  seed: number;
  draws: number;
  daysElapsed: number;
  /** 7 jours pleins ET l'effectif minimum dans le plus petit bras comparé. */
  thresholdsMet: boolean;
  earliestDecisionAt: string | null;
  smallestArmLeads: number;
  /** Ce qui manque pour basculer (`decide`). Vide : la règle est remplie. */
  blockers: string[];
  /** Bras en tête (fixed, thompson) ou bras conseillé (test_and_roll). */
  leaderArmId: string | null;
  /** Le bras qui remplit les conditions de bascule ; nul avant les seuils. */
  readyArmId: string | null;
  guardrailBlocksLeader: boolean;
  guardrailDropBp: number;
  guardrailMinPerArm: number;
  probBestMin: number;
  srm: {
    failing: boolean;
    pValue: number;
    byArm: Array<{ armId: string; key: string; expectedPct: number; observedPct: number }>;
  } | null;
  /** Alertes dont la condition tient en ce moment (CO-12), qu'elles soient ou non déjà journalisées. */
  alerts: Array<{ code: UpsellAlertCode; armId: string | null; value: number | null }>;
  arms: Record<string, UpsellExperimentEngineArm>;
}

/** Range la sortie de `decide` par bras, pour l'écran. Calcul pur, sans tirage. */
export function experimentEngineView(
  found: UpsellExperimentWithArms,
  config: StrategyConfig,
  readings: ExperimentReadings,
  out: DecideOutput,
  opts: { now: Date; startedAt: Date; guardrailDropBp: number },
): UpsellExperimentEngine {
  const { experiment } = found;
  const { now, startedAt, guardrailDropBp } = opts;
  const { diagnostics } = out;
  const armStats = readings.arms;
  const sorted = [...armStats].sort(compareArms);
  const control = sorted.find((arm) => arm.isControl) ?? null;

  const orderRate = (arm: ArmStats | null): number | null => (arm && arm.n > 0 ? arm.orders / arm.n : null);
  const controlRate = orderRate(control);
  const controlMean = control ? diagnostics.meanMad[control.armId] : undefined;
  const controlCompared = control !== null && diagnostics.probBest[control.armId] !== undefined;
  const paused = new Set(out.actions.flatMap((action) => (action.kind === 'pause_arm' ? [action.armId] : [])));

  const arms: Record<string, UpsellExperimentEngineArm> = {};
  for (const arm of armStats) {
    const rate = orderRate(arm);
    const dropProbability = diagnostics.orderRateDropProb[arm.armId] ?? null;
    let guardrail: UpsellEngineGuardrailState;
    if (arm.isControl) guardrail = 'reference';
    else if (dropProbability === null) guardrail = 'not_judged';
    else if (paused.has(arm.armId) || dropProbability > config.guardrail.pause_prob) guardrail = 'breached';
    else if (dropProbability > config.guardrail.alert_prob) guardrail = 'warning';
    else guardrail = 'ok';

    const meanMad = diagnostics.meanMad[arm.armId];
    const loss = diagnostics.expectedLossMad[arm.armId];
    // L'écart n'existe que pour un encadré comparé au témoin dans les tirages de `decide`.
    const interval = arm.isControl ? undefined : diagnostics.gapInterval95Mad[arm.armId];
    const compared = interval !== undefined && controlCompared && meanMad !== undefined && controlMean !== undefined;
    arms[arm.armId] = {
      matureLeads: arm.n,
      probBest: diagnostics.probBest[arm.armId] ?? null,
      expectedLossMad: loss ?? null,
      expectedLossPct: loss !== undefined && controlMean !== undefined && controlMean > 0 ? (loss / controlMean) * 100 : null,
      meanMad: meanMad ?? null,
      gapMad: compared ? meanMad - controlMean : null,
      gapInterval95Mad: compared ? [interval[0], interval[1]] : null,
      guardrail,
      orderRateDropProbability: dropProbability,
      orderRateDeltaPoints: !arm.isControl && rate !== null && controlRate !== null ? (rate - controlRate) * 100 : null,
    };
  }

  const { blockers } = diagnostics;
  const judged = sorted.filter((arm) => arm.isControl || arm.status === 'active' || arm.status === 'winner');
  const smallestArm = judged.length > 0 ? Math.min(...judged.map((arm) => arm.n)) : 0;
  const completed = experiment.status === 'completed';
  // Seuils (AR02) : jours pleins ET effectif mûr du plus petit bras comparé — la règle des blocages
  // `min_days` et `min_per_arm` de `decide`, et celle de la route `declare-winner`.
  const thresholdsMet = judged.some((arm) => !arm.isControl) && diagnostics.daysElapsed >= experiment.minDays && smallestArm >= experiment.minPerArm;

  // Date au plus tôt : lancement + jours minimum, ou la date estimée de l'effectif au rythme observé.
  const startMs = startedAt.getTime();
  const byDays = startMs + experiment.minDays * DAY_MS;
  const elapsedMs = now.getTime() - startMs;
  const byLeads = smallestArm >= experiment.minPerArm || smallestArm <= 0 || elapsedMs <= 0 ? null : startMs + (elapsedMs * experiment.minPerArm) / smallestArm;
  const earliest = Math.max(byDays, byLeads ?? byDays);

  const srmFailing = out.actions.some((action) => action.kind === 'alert' && action.code === 'srm');
  const totalDrawn = armStats.reduce((sum, arm) => sum + arm.drawn, 0);
  const totalExpected = armStats.reduce((sum, arm) => sum + arm.expectedDrawn, 0);
  const winnerAction = out.actions.find((action) => action.kind === 'winner');
  const onlyAutoSwitchMissing = blockers.length > 0 && blockers.every((blocker) => blocker === 'auto_switch_off');

  return {
    generatedAt: now.toISOString(),
    seed: diagnostics.seed,
    draws: diagnostics.draws,
    daysElapsed: diagnostics.daysElapsed,
    thresholdsMet,
    earliestDecisionAt: thresholdsMet ? null : new Date(earliest).toISOString(),
    smallestArmLeads: smallestArm,
    blockers: [...blockers],
    leaderArmId: diagnostics.leaderArmId,
    // « Remplit les conditions » : `decide` basculerait, ou seule la bascule automatique manque.
    readyArmId: !completed && diagnostics.leaderArmId && (winnerAction !== undefined || onlyAutoSwitchMissing) ? diagnostics.leaderArmId : null,
    guardrailBlocksLeader: blockers.some((blocker) => blocker.startsWith('guardrail:')),
    guardrailDropBp,
    guardrailMinPerArm: config.guardrail.min_per_arm,
    probBestMin: config.decision.prob_best_min,
    srm:
      diagnostics.srm === null
        ? null
        : {
            failing: srmFailing,
            pValue: diagnostics.srm.pValue,
            byArm: sorted.map((arm) => ({
              armId: arm.armId,
              key: arm.key,
              expectedPct: totalExpected > 0 ? (arm.expectedDrawn / totalExpected) * 100 : 0,
              observedPct: totalDrawn > 0 ? (arm.drawn / totalDrawn) * 100 : 0,
            })),
          },
    alerts: out.actions.flatMap((action) => (action.kind === 'alert' ? [{ code: action.code, armId: action.armId ?? null, value: action.value ?? null }] : [])),
    arms,
  };
}

/**
 * Pour l'admin : lit les chiffres comme la tâche planifiée, appelle `decide`
 * et rend sa sortie rangée par bras. Rien n'est écrit.
 *
 * Rend `null` quand il n'y a rien à calculer : brouillon, expérience jamais
 * lancée, configuration de stratégie invalide. LÈVE quand la lecture échoue :
 * l'appelant journalise (`upsell.admin.stats_failed`) et affiche sans le moteur.
 */
export async function loadExperimentEngine(
  found: UpsellExperimentWithArms,
  now: Date,
  deps: { decide?: (input: DecideInput) => DecideOutput } = {},
): Promise<UpsellExperimentEngine | null> {
  const { experiment } = found;
  const startedAt = experiment.startedAt;
  if (experiment.status === 'draft' || !startedAt) return null;
  const parsed = UPSELL_STRATEGY_CONFIG_SCHEMAS[experiment.strategy].safeParse(experiment.strategyConfig);
  if (!parsed.success) return null;
  const config = parsed.data;
  const settings = await upsellSettingsRepo.get();
  const guardrailDropBp = settings?.guardrailDropBp ?? UPSELL_DEFAULT_GUARDRAIL_DROP_BP;

  const readings = await readExperimentReadings(found, config, now);
  const input = buildDecideInput(found, config, readings, {
    now,
    startedAt,
    status: experiment.status === 'completed' ? 'completed' : 'running',
    guardrailDropBp,
  });
  const out = (deps.decide ?? realDecide)(input);
  return experimentEngineView(found, config, readings, out, { now, startedAt, guardrailDropBp });
}
