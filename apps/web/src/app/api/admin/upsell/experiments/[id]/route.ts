/**
 * GET   /api/admin/upsell/experiments/[id]  → l'expérience, ses bras, son journal (`?log=csv` : export)   droit read
 * PATCH /api/admin/upsell/experiments/[id]  → régler un brouillon                                          droit write
 *                                             mettre un bras en pause ou le reprendre (`armStatus`),
 *                                             clore le rappel livraison (`deliveryCheck`),
 *                                             changer la bascule automatique d'une expérience en cours
 *                                             ou en pause (`autoSwitch` seul — CO-29)                      droit publish
 *
 * Une expérience lancée est verrouillée (stratégie, bras, clé, part témoin) : le
 * PATCH d'un autre champ de réglage rend 409 `upsell_bad_transition`. Les gestes faits sur une
 * expérience lancée écrivent `audit_events` ET `upsell_decision_log`.
 */
import { NextResponse } from 'next/server';

import { requireUpsell } from '@/lib/upsell/admin/guard';
import {
  auditUpsell,
  changedFields,
  guardUpsellRoute,
  normalizeExperimentBody,
  parseInput,
  readJsonBody,
  resolveArmPresentations,
  toExpectedDate,
  upsellExperimentPatchSchema,
  upsellFail,
  upsellKeyTakenResponse,
  upsellRepoFailure,
  upsellRouteError,
} from '@/lib/upsell/admin/respond';
import { UPSELL_BOUNDS, UPSELL_ERROR_CODES } from '@/lib/upsell/contracts';
import { upsellDecisionLogRepo } from '@/lib/upsell/db/repos/decision-log';
import { upsellExperimentsRepo, type UpsellArmChange, type UpsellExperimentWithArms } from '@/lib/upsell/db/repos/experiments';
import type { UpsellArmRow, UpsellDecisionLogRow } from '@/lib/upsell/db/schema';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROUTE = '/api/admin/upsell/experiments/[id]';
const EXPERIMENT_KEY_INDEX = 'upsell_experiment_key_uniq';
const AUDITED_FIELDS = ['key', 'name', 'placement', 'strategy', 'strategyConfig', 'holdoutPct', 'autoSwitch', 'minDays', 'minPerArm'] as const;

type Ctx = { params: Promise<{ id: string }> | { id: string } };

const csvCell = (value: string): string => `"${value.replace(/"/gu, '""')}"`;

function logToCsv(rows: readonly UpsellDecisionLogRow[]): string {
  const lines = rows.map((row) => [row.at.toISOString(), row.kind, row.actor, JSON.stringify(row.detail)].map(csvCell).join(','));
  return ['at,kind,actor,detail', ...lines].join('\n');
}

/** Répartit `total` selon des parts entières : arrondi inférieur, reste donné aux premiers. */
function share(total: number, parts: readonly number[]): number[] {
  const sum = parts.reduce((a, b) => a + b, 0);
  const basis = sum > 0 ? parts : parts.map(() => 1);
  const basisSum = sum > 0 ? sum : parts.length;
  const out = basis.map((part) => Math.floor((total * part) / basisSum));
  let rest = total - out.reduce((a, b) => a + b, 0);
  for (let i = 0; rest > 0 && out.length > 0; i = (i + 1) % out.length, rest -= 1) out[i] = (out[i] ?? 0) + 1;
  return out;
}

/**
 * Poids après la pause ou la reprise d'un bras d'encadré (experience-pilotage.md §6) :
 * le témoin garde sa part ; en pause, la part du bras va aux autres bras
 * d'encadré actifs, au prorata de leurs parts ; à la reprise, la part des
 * encadrés est répartie de nouveau selon les parts de base.
 */
function armStatusChanges(arms: readonly UpsellArmRow[], arm: UpsellArmRow, status: 'active' | 'paused'): UpsellArmChange[] | null {
  const others = arms.filter((entry) => !entry.isControl && entry.status === 'active' && entry.id !== arm.id);
  if (status === 'paused') {
    if (others.length === 0) return null;
    const added = share(arm.weightBp, others.map((entry) => entry.weightBp));
    return [
      { armId: arm.id, status: 'paused', weightBp: 0 },
      ...others.map((entry, index) => ({ armId: entry.id, weightBp: entry.weightBp + (added[index] ?? 0) })),
    ];
  }
  const control = arms.find((entry) => entry.isControl);
  const active = [...others, arm].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const weights = share(UPSELL_BOUNDS.weightBp.total - (control?.weightBp ?? 0), active.map((entry) => entry.baseWeightBp));
  return active.map((entry, index) => ({
    armId: entry.id,
    weightBp: weights[index] ?? 0,
    ...(entry.id === arm.id ? { status: 'active' as const } : {}),
  }));
}

async function withLog(value: UpsellExperimentWithArms) {
  return { ...value, log: await upsellDecisionLogRepo.list(value.experiment.id) };
}

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  try {
    await guardUpsellRoute(request, 'read', ROUTE);
    const { id } = await Promise.resolve(ctx.params);
    const found = await upsellExperimentsRepo.getById(id);
    if (!found) return upsellFail(UPSELL_ERROR_CODES.notFound);
    if (new URL(request.url).searchParams.get('log') === 'csv') {
      const rows = await upsellDecisionLogRepo.list(id, { limit: 5000 });
      return new NextResponse(logToCsv(rows), {
        status: 200,
        headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="journal-${found.experiment.key}.csv"` },
      });
    }
    return NextResponse.json(await withLog(found));
  } catch (error) {
    return upsellRouteError(error, ROUTE);
  }
}

export async function PATCH(request: Request, ctx: Ctx): Promise<Response> {
  try {
    const session = await guardUpsellRoute(request, 'write', ROUTE);
    const { id } = await Promise.resolve(ctx.params);
    const { armStatus, deliveryCheck, expectedUpdatedAt, ...fields } = parseInput(
      upsellExperimentPatchSchema,
      normalizeExperimentBody(await readJsonBody(request)),
    );

    const before = await upsellExperimentsRepo.getById(id);
    if (!before) return upsellFail(UPSELL_ERROR_CODES.notFound);
    const failure = { route: ROUTE, resourceId: id, actorId: session.adminId };
    const now = new Date();
    const expected = toExpectedDate(expectedUpdatedAt);

    // ── Pilotage d'une expérience lancée : `publish` ─────────────────────────
    if (armStatus) {
      await requireUpsell('publish', ROUTE);
      const arm = before.arms.find((entry) => entry.id === armStatus.armId);
      if (!arm) return upsellFail(UPSELL_ERROR_CODES.notFound, { object: 'arm' });
      const allowed = armStatus.status === 'paused' ? arm.status === 'active' : arm.status === 'paused';
      if (arm.isControl || !allowed) {
        return upsellFail(UPSELL_ERROR_CODES.badTransition, { object: 'arm', from: arm.status, action: armStatus.status === 'paused' ? 'pause_arm' : 'resume_arm' });
      }
      const changes = armStatusChanges(before.arms, arm, armStatus.status);
      if (!changes) {
        // Dernier encadré actif : c'est l'expérience qui se met en pause, pas le bras.
        return upsellFail(UPSELL_ERROR_CODES.badTransition, { object: 'arm', from: arm.status, action: 'pause_arm', reason: 'last_arm' });
      }
      const paused = armStatus.status === 'paused';
      const result = await upsellExperimentsRepo.applyArmChanges(
        id,
        changes,
        {
          kind: paused ? 'pause_arm' : 'manual',
          detail: { action: paused ? 'pause_arm' : 'resume_arm', arm: arm.id, arm_key: arm.key, manual: true, before: arm.status, after: armStatus.status },
        },
        { now, actor: session.adminId, expectedUpdatedAt: expected, reason: armStatus.reason },
      );
      if (!result.ok) return upsellRepoFailure(result, failure);
      await auditUpsell(session, paused ? 'upsell.experiment.arm_pause' : 'upsell.experiment.arm_resume', 'upsell_experiment', id, {
        arm: arm.id,
        armKey: arm.key,
        changes: { status: { before: arm.status, after: armStatus.status } },
        weightsBp: Object.fromEntries(result.value.arms.map((entry) => [entry.key, entry.weightBp])),
      });
      return NextResponse.json(await withLog(result.value));
    }

    if (deliveryCheck) {
      await requireUpsell('publish', ROUTE);
      if (before.experiment.winnerArmId === null) {
        return upsellFail(UPSELL_ERROR_CODES.badTransition, { from: before.experiment.status, action: 'delivery_check' });
      }
      await upsellDecisionLogRepo.append({
        experimentId: id,
        kind: 'manual',
        detail: {
          type: 'delivery_check',
          action: 'delivery_check',
          delivered_two_kits_pct: deliveryCheck.deliveredTwoKitsPct,
          delivered_one_kit_pct: deliveryCheck.deliveredOneKitPct,
          removed_at_call: deliveryCheck.removedAtCall,
          verdict: deliveryCheck.verdict,
          ...(deliveryCheck.note ? { note: deliveryCheck.note } : {}),
        },
        actor: session.adminId,
        at: now,
      });
      await auditUpsell(session, 'upsell.experiment.delivery_check', 'upsell_experiment', id, { verdict: deliveryCheck.verdict });
      return NextResponse.json(await withLog(before));
    }

    // ── Bascule automatique d'une expérience lancée : `publish` (CO-29) ──────
    // Envoyée seule. Avec un autre champ (part témoin, stratégie…), le corps
    // retombe sur le réglage d'un brouillon, donc 409 : rien n'est écrit à moitié.
    const fieldKeys = Object.keys(fields);
    if (before.experiment.status !== 'draft' && fields.autoSwitch !== undefined && fieldKeys.length === 1) {
      await requireUpsell('publish', ROUTE);
      const result = await upsellExperimentsRepo.setAutoSwitch(id, fields.autoSwitch, { now, actor: session.adminId, expectedUpdatedAt: expected });
      if (!result.ok) return upsellRepoFailure(result, failure);
      const changes = changedFields(before.experiment, result.value.experiment, ['autoSwitch'] as const);
      if (Object.keys(changes).length > 0) await auditUpsell(session, 'upsell.experiment.update', 'upsell_experiment', id, { changes });
      return NextResponse.json(await withLog(result.value));
    }

    // ── Réglage d'un brouillon : `write` ─────────────────────────────────────
    const { arms: armInputs, ...settings } = fields;
    let arms;
    if (armInputs) {
      const resolved = await resolveArmPresentations(armInputs);
      if (resolved.unknown.length > 0) {
        return upsellFail(UPSELL_ERROR_CODES.experimentInvalid, { rules: ['F8-fige'], unknownPresentations: resolved.unknown });
      }
      arms = resolved.arms;
    }
    let result;
    try {
      result = await upsellExperimentsRepo.updateDraft(id, { ...settings, ...(arms ? { arms } : {}) }, { now, actorId: session.adminId, expectedUpdatedAt: expected });
    } catch (error) {
      const taken = upsellKeyTakenResponse(error, EXPERIMENT_KEY_INDEX, settings.key);
      if (taken) return taken;
      throw error;
    }
    if (!result.ok) return upsellRepoFailure(result, failure);
    await auditUpsell(session, 'upsell.experiment.update', 'upsell_experiment', id, {
      changes: changedFields(before.experiment, result.value.experiment, AUDITED_FIELDS),
      ...(arms ? { arms: arms.map((arm) => ({ key: arm.key, isControl: arm.isControl, presentationId: arm.presentationId, baseWeightBp: arm.baseWeightBp })) } : {}),
    });
    return NextResponse.json(await withLog(result.value));
  } catch (error) {
    return upsellRouteError(error, ROUTE);
  }
}
