/**
 * /admin/upsell/experiments/[id] — détail d'une expérience (UPS-051).
 *
 * Garde côté serveur : session, puis `upsell: read` (sinon /admin).
 *
 * Les chiffres du MOTEUR sont calculés ici, côté serveur, par `decide` — la
 * fonction même que la tâche planifiée appelle, avec la graine de l'heure
 * (`tickSeed`) : l'écran et la tâche ne peuvent pas diverger (moteur.md §6-7).
 * Le composant ne recalcule rien : il reçoit `engine` et l'affiche, à côté des
 * comptes de `GET /api/admin/upsell/stats`. Rien n'est écrit par cette page :
 * les actions de `decide` sont lues, jamais appliquées.
 *
 * Si le calcul échoue, la page s'affiche sans lui (`engine = null`).
 */
import { and, eq } from 'drizzle-orm';
import { redirect } from 'next/navigation';

import { ExperimentDetail, type ExperimentEngineArm, type ExperimentEngineView } from '@/components/admin/upsell/ExperimentDetail';
import type { RbacAction } from '@/lib/admin-config/types';
import { requireAdmin } from '@/lib/auth/require-admin';
import { logger } from '@/lib/logging/logger';
import { requireUpsell } from '@/lib/upsell/admin/guard';
import { UPSELL_LOG, UPSELL_STRATEGY_CONFIG_SCHEMAS } from '@/lib/upsell/contracts';
import { upsellDecisionLogRepo } from '@/lib/upsell/db/repos/decision-log';
import { upsellExperimentsRepo } from '@/lib/upsell/db/repos/experiments';
import { requireUpsellDb, upsellSettingsRepo } from '@/lib/upsell/db/repos/settings';
import { upsellAssignment, type UpsellDecisionLogRow } from '@/lib/upsell/db/schema';
import { compareArms } from '@/lib/upsell/experiment/allocate';
import { decide, type ArmStats, type DecideInput } from '@/lib/upsell/experiment/decide';
import { mulberry32, posteriorMeanDraws } from '@/lib/upsell/experiment/thompson';
import { expectedDrawnByArm, tickSeed } from '@/lib/upsell/experiment/tick';
import { getUpsellArmAmounts, getUpsellArmStats } from '@/lib/upsell/stats/queries';

export const dynamic = 'force-dynamic';

const ROUTE = '/admin/upsell/experiments/[id]';
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const DEFAULT_GUARDRAIL_DROP_BP = 150;

async function can(action: RbacAction): Promise<boolean> {
  try {
    await requireUpsell(action, ROUTE);
    return true;
  } catch {
    return false;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Poids par clé de bras portés par une ligne du journal (même lecture que la tâche planifiée). */
function weightsOf(line: UpsellDecisionLogRow): Record<string, number> | null {
  const raw = line.kind === 'rollback' ? line.detail.restored_weights_bp : line.detail.weights_bp;
  if (!isRecord(raw)) return null;
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** Centiles 5 et 95 d'une série (même règle que `drawsInterval` du moteur). */
function interval90(values: number[]): [number, number] {
  if (values.length === 0) return [0, 0];
  values.sort((a, b) => a - b);
  const at = (q: number) => values[Math.min(values.length - 1, Math.max(0, Math.floor(q * values.length)))] ?? 0;
  return [at(0.05), at(0.95)];
}

/**
 * Lit les chiffres d'une expérience lancée comme la tâche planifiée
 * (`tick.ts`), appelle `decide`, et range sa sortie par bras pour l'écran.
 * Une expérience en pause est calculée comme une expérience en cours : rien
 * n'étant appliqué, seul l'affichage en dépend.
 */
async function loadEngine(id: string, now: Date): Promise<ExperimentEngineView | null> {
  try {
    const found = await upsellExperimentsRepo.getById(id);
    if (!found || found.experiment.status === 'draft' || !found.experiment.startedAt) return null;
    const { experiment, arms } = found;
    const startedAt = found.experiment.startedAt;
    const parsed = UPSELL_STRATEGY_CONFIG_SCHEMAS[experiment.strategy].safeParse(experiment.strategyConfig);
    if (!parsed.success) return null;
    const config = parsed.data;
    const settings = await upsellSettingsRepo.get();
    const guardrailDropBp = settings?.guardrailDropBp ?? DEFAULT_GUARDRAIL_DROP_BP;

    const filter = { experimentId: id, now, maturityMinutes: config.maturity_minutes };
    const mature = await getUpsellArmStats(filter);
    const amounts = await getUpsellArmAmounts(filter);
    // CO-17 : le contrôle de répartition porte sur toutes les fiches affectées non forcées.
    const all = await getUpsellArmStats({ ...filter, mature: false });
    const recent = await getUpsellArmStats({ ...filter, mature: false, from: new Date(now.getTime() - config.starved_hours * HOUR_MS) });
    const log = await upsellDecisionLogRepo.list(id, { limit: 2000 });
    const assigned = await requireUpsellDb()
      .select({ assignedAt: upsellAssignment.assignedAt })
      .from(upsellAssignment)
      .where(and(eq(upsellAssignment.experimentId, id), eq(upsellAssignment.forced, false)));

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
      const since = await getUpsellArmStats({ ...filter, from: experiment.endedAt });
      const winner = since.find((row) => row.armId === experiment.winnerArmId);
      const control = since.find((row) => row.isControl);
      if (winner && control && !winner.isControl) {
        sinceWinner = { winner: { n: winner.assigned, orders: winner.orders }, control: { n: control.assigned, orders: control.orders } };
      }
    }
    const lastHeavy = log.find((line) => line.kind === 'pause_arm' || line.kind === 'rollback');

    const seed = tickSeed(id, now);
    const input: DecideInput = {
      experiment: {
        id,
        key: experiment.key,
        status: experiment.status === 'completed' ? 'completed' : 'running',
        strategy: experiment.strategy,
        config,
        holdoutPct: experiment.holdoutPct,
        autoSwitch: experiment.autoSwitch,
        minDays: experiment.minDays,
        minPerArm: experiment.minPerArm,
        startedAt,
        winnerArmId: experiment.winnerArmId,
        winnerAt: experiment.winnerArmId ? experiment.endedAt : null,
      },
      settings: { guardrailDropBp },
      arms: armStats,
      now,
      rng: mulberry32(seed),
      seed,
      lastPauseOrRollbackAt: lastHeavy ? lastHeavy.at : null,
      recentAssignments: {
        total: recent.reduce((sum, row) => sum + row.assigned, 0),
        byArm: Object.fromEntries(recent.map((row) => [row.armId, row.assigned])),
      },
      ...(sinceWinner ? { sinceWinner } : {}),
    };
    const out = decide(input);
    const { diagnostics } = out;

    // Écart au témoin et son intervalle à 90 % : `decide` rend l'intervalle du
    // revenu de chaque bras, pas celui de l'écart. On rejoue donc ses tirages
    // de revenu — même graine, mêmes bras, même ordre : ce sont les premiers
    // appels au générateur dans `decide` — et on lit l'écart tirage par tirage.
    const sorted = [...armStats].sort(compareArms);
    const control = sorted.find((arm) => arm.isControl) ?? null;
    const compared = sorted.filter((arm) => !arm.isControl && diagnostics.probBest[arm.armId] !== undefined);
    const gaps: Record<string, { gapMad: number; interval: [number, number] }> = {};
    if (control && compared.length > 0 && diagnostics.probBest[control.armId] !== undefined) {
      const draws = posteriorMeanDraws(
        [control, ...compared],
        { draws: config.posterior.draws, priorPseudoCount: config.posterior.prior_pseudo_count, maxDistinctAmounts: config.posterior.max_distinct_amounts },
        mulberry32(seed),
      );
      compared.forEach((arm, index) => {
        const column = index + 1;
        gaps[arm.armId] = {
          gapMad: (diagnostics.meanMad[arm.armId] ?? 0) - (diagnostics.meanMad[control.armId] ?? 0),
          interval: interval90(draws.map((row) => (row[column] ?? 0) - (row[0] ?? 0))),
        };
      });
    }

    const orderRate = (arm: ArmStats | null): number | null => (arm && arm.n > 0 ? arm.orders / arm.n : null);
    const controlRate = orderRate(control);
    const paused = new Map(out.actions.flatMap((action) => (action.kind === 'pause_arm' ? [[action.armId, action.probability] as const] : [])));
    const engineArms: Record<string, ExperimentEngineArm> = {};
    for (const arm of armStats) {
      const rate = orderRate(arm);
      const dropProbability = diagnostics.orderRateDropProb[arm.armId] ?? null;
      let guardrail: ExperimentEngineArm['guardrail'];
      if (arm.isControl) guardrail = 'reference';
      else if (dropProbability === null) guardrail = 'not_judged';
      else if (paused.has(arm.armId) || dropProbability > config.guardrail.pause_prob) guardrail = 'breached';
      else if (dropProbability > config.guardrail.alert_prob) guardrail = 'warning';
      else guardrail = 'ok';
      const meanMad = diagnostics.meanMad[arm.armId];
      const controlMean = control ? diagnostics.meanMad[control.armId] : undefined;
      const loss = diagnostics.expectedLossMad[arm.armId];
      engineArms[arm.armId] = {
        matureLeads: arm.n,
        probBest: diagnostics.probBest[arm.armId] ?? null,
        expectedLossMad: loss ?? null,
        expectedLossPct: loss !== undefined && controlMean !== undefined && controlMean > 0 ? (loss / controlMean) * 100 : null,
        meanMad: meanMad ?? null,
        gapMad: gaps[arm.armId]?.gapMad ?? null,
        gapInterval90Mad: gaps[arm.armId]?.interval ?? null,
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
      arms: engineArms,
    };
  } catch (error) {
    logger.error(UPSELL_LOG.adminStatsFailed, { screen: 'experiment_detail', experiment_id: id, message: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

export default async function AdminUpsellExperimentPage({ params }: { params: { id: string } }) {
  await requireAdmin(ROUTE);
  if (!(await can('read'))) redirect('/admin');
  const [canWrite, canPublish, canDelete, engine] = await Promise.all([can('write'), can('publish'), can('delete'), loadEngine(params.id, new Date())]);

  return (
    <ExperimentDetail
      experimentId={params.id}
      canWrite={canWrite}
      canPublish={canPublish}
      // Répartition anormale : déclarer un gagnant est réservé à qui a aussi `delete` (matrice-droits.csv).
      canOverrideSrm={canDelete}
      engine={engine}
    />
  );
}
