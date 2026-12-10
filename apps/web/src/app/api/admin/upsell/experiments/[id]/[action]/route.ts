/**
 * POST /api/admin/upsell/experiments/[id]/{start,pause,resume,stop,declare-winner,rollback}   droit publish
 *
 * Liste FERMÉE d'actions : toute autre valeur rend 404. Une action impossible
 * dans l'état de l'expérience rend 409 `upsell_bad_transition`. Chaque action
 * écrit `audit_events` (ici) ET `upsell_decision_log` (dans la transaction du
 * dépôt, avec la transition).
 *
 * `declare-winner` :
 *   - `armId` requis ;
 *   - avant les seuils (jours pleins, fiches mûres du plus petit bras actif) :
 *     `beforeThresholds: true` et un motif, notés au journal ;
 *   - répartition anormale (parts fixes) : réservé à qui a aussi le droit
 *     `delete` (superadmin par défaut), motif obligatoire (matrice-droits.csv).
 * `rollback` : motif obligatoire ; `auto_switch` passe à faux (AR05).
 */
import { NextResponse } from 'next/server';

import { requireUpsell } from '@/lib/upsell/admin/guard';
import {
  auditUpsell,
  guardUpsellRoute,
  isUpsellExperimentRouteAction,
  parseInput,
  readOptionalJsonBody,
  toExpectedDate,
  upsellExperimentActionSchema,
  upsellFail,
  upsellRepoFailure,
  upsellRouteError,
  upsellValidationFail,
  type UpsellExperimentRouteAction,
} from '@/lib/upsell/admin/respond';
import { UPSELL_BOUNDS, UPSELL_ERROR_CODES, UPSELL_STRATEGY_CONFIG_SCHEMAS } from '@/lib/upsell/contracts';
import { upsellExperimentsRepo, type UpsellExperimentWithArms, type UpsellTransitionContext } from '@/lib/upsell/db/repos/experiments';
import { upsellDecisionLogRepo } from '@/lib/upsell/db/repos/decision-log';
import type { UpsellRepoResult } from '@/lib/upsell/db/repos/settings';
import { srmCheck } from '@/lib/upsell/experiment/guardrail';
import { getUpsellArmStats } from '@/lib/upsell/stats/queries';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROUTE = '/api/admin/upsell/experiments/[id]/[action]';
const DAY_MS = 24 * 60 * 60 * 1000;

type Ctx = { params: Promise<{ id: string; action: string }> | { id: string; action: string } };

const AUDIT_ACTIONS: Readonly<Record<UpsellExperimentRouteAction, string>> = {
  start: 'upsell.experiment.start',
  pause: 'upsell.experiment.pause',
  resume: 'upsell.experiment.resume',
  stop: 'upsell.experiment.stop',
  'declare-winner': 'upsell.experiment.declare_winner',
  rollback: 'upsell.experiment.rollback',
};

/** Les chiffres qui accompagnent une déclaration à la main : seuils, effectifs, contrôle de répartition. */
async function winnerEvidence(current: UpsellExperimentWithArms, now: Date) {
  const { experiment, arms } = current;
  const [mature, drawn] = await Promise.all([
    getUpsellArmStats({ experimentId: experiment.id, now, mature: true }),
    getUpsellArmStats({ experimentId: experiment.id, now, mature: false }),
  ]);
  const daysElapsed = experiment.startedAt ? (now.getTime() - experiment.startedAt.getTime()) / DAY_MS : 0;
  const activeIds = new Set(arms.filter((arm) => arm.status === 'active').map((arm) => arm.id));
  const activeCounts = mature.filter((row) => activeIds.has(row.armId)).map((row) => row.assigned);
  const smallestArm = activeCounts.length > 0 ? Math.min(...activeCounts) : 0;
  const thresholdsMet = daysElapsed >= experiment.minDays && smallestArm >= experiment.minPerArm;

  // Contrôle de répartition : seulement à parts constantes (parts fixes ou essai, tous les bras actifs à leur part de base).
  let srm: { chi2: number; df: number; p_value: number } | null = null;
  let srmFailing = false;
  const config = UPSELL_STRATEGY_CONFIG_SCHEMAS[experiment.strategy].safeParse(experiment.strategyConfig);
  const constantShares = experiment.strategy !== 'thompson' && arms.every((arm) => arm.status === 'active' && arm.weightBp === arm.baseWeightBp);
  if (config.success && constantShares) {
    const total = drawn.reduce((sum, row) => sum + row.assigned, 0);
    const expected = drawn.map((row) => (total * row.baseWeightBp) / UPSELL_BOUNDS.weightBp.total);
    const counted = expected.filter((value) => value > 0);
    if (total >= config.data.srm.min_total && counted.length >= 2 && counted.every((value) => value >= config.data.srm.min_expected_per_arm)) {
      const result = srmCheck(drawn.map((row) => row.assigned), expected);
      srm = { chi2: result.chi2, df: result.df, p_value: result.pValue };
      srmFailing = result.pValue < config.data.srm.p_threshold;
    }
  }

  return {
    thresholdsMet,
    srmFailing,
    detail: {
      criterion: 'manual',
      manual: true,
      days_elapsed: Math.round(daysElapsed * 10) / 10,
      smallest_arm: smallestArm,
      thresholds: { min_days: experiment.minDays, min_per_arm: experiment.minPerArm },
      stats: Object.fromEntries(mature.map((row) => [row.key, { n: row.assigned, orders: row.orders, revenue_net_cents: row.revenueNetCents }])),
      srm,
    },
  };
}

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  try {
    // La garde d'abord : `publish` pour toute action de pilotage.
    const session = await guardUpsellRoute(request, 'publish', ROUTE);
    const { id, action } = await Promise.resolve(ctx.params);
    if (!isUpsellExperimentRouteAction(action)) return upsellFail(UPSELL_ERROR_CODES.notFound, { object: 'action' });

    const input = parseInput(upsellExperimentActionSchema, await readOptionalJsonBody(request));
    const before = await upsellExperimentsRepo.getById(id);
    if (!before) return upsellFail(UPSELL_ERROR_CODES.notFound);

    const now = new Date();
    const context: UpsellTransitionContext = {
      now,
      actor: session.adminId,
      expectedUpdatedAt: toExpectedDate(input.expectedUpdatedAt),
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
    };

    let result: UpsellRepoResult<UpsellExperimentWithArms>;
    let auditMeta: Record<string, unknown> = {};
    switch (action) {
      case 'start':
        result = await upsellExperimentsRepo.start(id, context);
        break;
      case 'pause':
        result = await upsellExperimentsRepo.pause(id, context);
        break;
      case 'resume':
        result = await upsellExperimentsRepo.resume(id, context);
        break;
      case 'stop':
        result = await upsellExperimentsRepo.stop(id, context);
        break;
      case 'rollback':
        if (input.reason === undefined) return upsellValidationFail({ field: 'reason' }, 'Le motif est obligatoire pour revenir en arrière.');
        result = await upsellExperimentsRepo.rollback(id, context);
        break;
      case 'declare-winner': {
        if (input.armId === undefined) return upsellValidationFail({ field: 'armId' }, 'Le bras gagnant est requis.');
        if (before.experiment.status !== 'running') {
          return upsellFail(UPSELL_ERROR_CODES.badTransition, { from: before.experiment.status, action });
        }
        const evidence = await winnerEvidence(before, now);
        if (evidence.srmFailing) {
          // Répartition anormale : `publish` + `delete`, motif obligatoire.
          await requireUpsell('delete', ROUTE);
          if (input.reason === undefined) return upsellValidationFail({ field: 'reason', srm: evidence.detail.srm }, 'Répartition anormale : le motif est obligatoire.');
        }
        if (!evidence.thresholdsMet && (input.beforeThresholds !== true || input.reason === undefined)) {
          return upsellFail(UPSELL_ERROR_CODES.experimentInvalid, {
            reason: 'before_thresholds',
            daysElapsed: evidence.detail.days_elapsed,
            minDays: before.experiment.minDays,
            smallestArm: evidence.detail.smallest_arm,
            minPerArm: before.experiment.minPerArm,
          });
        }
        const detail = { ...evidence.detail, before_thresholds: !evidence.thresholdsMet, srm_override: evidence.srmFailing };
        result = await upsellExperimentsRepo.declareWinner(id, input.armId, { ...context, detail });
        auditMeta = { arm: input.armId, beforeThresholds: !evidence.thresholdsMet, srmOverride: evidence.srmFailing };
        break;
      }
    }

    if (!result.ok) {
      if (result.code === UPSELL_ERROR_CODES.experimentConflict && typeof result.details?.experimentId === 'string') {
        const other = await upsellExperimentsRepo.getById(result.details.experimentId);
        return upsellRepoFailure({ ...result, details: { ...result.details, name: other?.experiment.name ?? null } }, { route: ROUTE, resourceId: id, actorId: session.adminId });
      }
      return upsellRepoFailure(result, { route: ROUTE, resourceId: id, actorId: session.adminId });
    }

    const { experiment, arms } = result.value;
    await auditUpsell(session, AUDIT_ACTIONS[action], 'upsell_experiment', id, {
      ...auditMeta,
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
      changes: {
        status: { before: before.experiment.status, after: experiment.status },
        ...(before.experiment.autoSwitch !== experiment.autoSwitch ? { autoSwitch: { before: before.experiment.autoSwitch, after: experiment.autoSwitch } } : {}),
      },
      weightsBp: Object.fromEntries(arms.map((arm) => [arm.key, arm.weightBp])),
    });
    return NextResponse.json({ ...result.value, log: await upsellDecisionLogRepo.list(id) });
  } catch (error) {
    return upsellRouteError(error, ROUTE);
  }
}
