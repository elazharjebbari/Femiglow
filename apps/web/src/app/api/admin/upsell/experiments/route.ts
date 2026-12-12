/**
 * GET  /api/admin/upsell/experiments  → liste (filtre `status`)   droit read
 * POST /api/admin/upsell/experiments  → brouillon et ses bras     droit write
 *
 * Le corps de `09-experimentation/premier-test.yaml` (section `experience`) est
 * accepté tel quel : clés en `snake_case`, présentations désignées par leur nom.
 * Stratégie par défaut : `test_and_roll` (AR04). Part témoin par défaut : celle
 * des réglages. Il n'existe pas de route de suppression (BO-08).
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';

import {
  auditUpsell,
  guardUpsellRoute,
  normalizeExperimentBody,
  parseInput,
  readJsonBody,
  resolveArmPresentations,
  upsellExperimentCreateSchema,
  upsellFail,
  upsellKeyTakenResponse,
  upsellRepoFailure,
  upsellRouteError,
} from '@/lib/upsell/admin/respond';
import { UPSELL_ERROR_CODES, UPSELL_EXPERIMENT_STATUSES } from '@/lib/upsell/contracts';
import { upsellDecisionLogRepo } from '@/lib/upsell/db/repos/decision-log';
import { upsellExperimentsRepo } from '@/lib/upsell/db/repos/experiments';
import { upsellSettingsRepo } from '@/lib/upsell/db/repos/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROUTE = '/api/admin/upsell/experiments';
const EXPERIMENT_KEY_INDEX = 'upsell_experiment_key_uniq';

const listQuerySchema = z.object({ status: z.enum(UPSELL_EXPERIMENT_STATUSES).optional() }).strict();

export async function GET(request: Request): Promise<Response> {
  try {
    await guardUpsellRoute(request, 'read', ROUTE);
    const query = parseInput(listQuerySchema, Object.fromEntries(new URL(request.url).searchParams));
    const items = await upsellExperimentsRepo.list(query);
    return NextResponse.json({ items, total: items.length });
  } catch (error) {
    return upsellRouteError(error, ROUTE);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const session = await guardUpsellRoute(request, 'write', ROUTE);
    const input = parseInput(upsellExperimentCreateSchema, normalizeExperimentBody(await readJsonBody(request)));

    const { arms, unknown } = await resolveArmPresentations(input.arms);
    if (unknown.length > 0) {
      return upsellFail(UPSELL_ERROR_CODES.experimentInvalid, { rules: ['F8-fige'], unknownPresentations: unknown });
    }
    const settings = input.holdoutPct === undefined ? await upsellSettingsRepo.get() : null;

    let result;
    try {
      result = await upsellExperimentsRepo.createDraft(
        {
          ...input,
          strategy: input.strategy ?? 'test_and_roll',
          holdoutPct: input.holdoutPct ?? settings?.holdoutDefaultPct,
          arms,
        },
        { now: new Date(), actorId: session.adminId },
      );
    } catch (error) {
      const taken = upsellKeyTakenResponse(error, EXPERIMENT_KEY_INDEX, input.key);
      if (taken) return taken;
      throw error;
    }
    if (!result.ok) return upsellRepoFailure(result, { route: ROUTE, actorId: session.adminId });

    const { experiment } = result.value;
    await auditUpsell(session, 'upsell.experiment.create', 'upsell_experiment', experiment.id, {
      key: experiment.key,
      strategy: experiment.strategy,
      arms: result.value.arms.map((arm) => ({ key: arm.key, isControl: arm.isControl, presentationId: arm.presentationId, baseWeightBp: arm.baseWeightBp })),
    });
    return NextResponse.json({ ...result.value, log: await upsellDecisionLogRepo.list(experiment.id) }, { status: 201 });
  } catch (error) {
    return upsellRouteError(error, ROUTE);
  }
}
