/**
 * GET  /api/admin/upsell/presentations  → liste (filtres `offer`, `status`)              droit read
 * POST /api/admin/upsell/presentations  → brouillon ; `duplicateFrom` : variante,
 *                                          ou version suivante avec `asNewVersion`       droit write
 *
 * Une présentation publiée est figée : la « modifier » passe par
 * `{ duplicateFrom, asNewVersion: true }`, qui crée la ligne `version + 1` liée
 * par `source_presentation_id` (référentiel > versions_de_presentation).
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { logger } from '@/lib/logging/logger';
import {
  auditUpsell,
  guardUpsellRoute,
  mediaExists,
  parseInput,
  readJsonBody,
  upsellPresentationCreateSchema,
  upsellPresentationDuplicateSchema,
  upsellRepoFailure,
  upsellRouteError,
  upsellValidationFail,
} from '@/lib/upsell/admin/respond';
import { UPSELL_LOG, UPSELL_PRESENTATION_STATUSES } from '@/lib/upsell/contracts';
import { upsellPresentationsRepo } from '@/lib/upsell/db/repos/presentations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROUTE = '/api/admin/upsell/presentations';

const listQuerySchema = z
  .object({ offer: z.string().min(8).max(60).optional(), status: z.enum(UPSELL_PRESENTATION_STATUSES).optional() })
  .strict();

export async function GET(request: Request): Promise<Response> {
  try {
    await guardUpsellRoute(request, 'read', ROUTE);
    const query = parseInput(listQuerySchema, Object.fromEntries(new URL(request.url).searchParams));
    const items = await upsellPresentationsRepo.list({ offerId: query.offer, status: query.status });
    return NextResponse.json({ items, total: items.length });
  } catch (error) {
    return upsellRouteError(error, ROUTE);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const session = await guardUpsellRoute(request, 'write', ROUTE);
    const raw = await readJsonBody(request);
    const context = { now: new Date(), actorId: session.adminId };
    const failure = { route: ROUTE, actorId: session.adminId };

    if (typeof raw === 'object' && raw !== null && 'duplicateFrom' in raw) {
      const input = parseInput(upsellPresentationDuplicateSchema, raw);
      const source = await upsellPresentationsRepo.getById(input.duplicateFrom);
      const result =
        input.asNewVersion === true
          ? await upsellPresentationsRepo.createNextVersion(input.duplicateFrom, context)
          : await upsellPresentationsRepo.duplicate(
              input.duplicateFrom,
              { name: input.name ?? `${source?.name ?? ''} (copie)`.trim(), offerId: input.offerId },
              context,
            );
      if (!result.ok) return upsellRepoFailure(result, { ...failure, resourceId: input.duplicateFrom });
      const presentation = result.value;
      const action = input.asNewVersion === true ? 'upsell.presentation.new_version' : 'upsell.presentation.duplicate';
      await auditUpsell(session, action, 'upsell_presentation', presentation.id, {
        source: input.duplicateFrom,
        version: presentation.version,
        offerId: presentation.offerId,
      });
      logger.info(UPSELL_LOG.adminPresentationDuplicate, { presentation_id: presentation.id, source_id: input.duplicateFrom, version: presentation.version });
      return NextResponse.json({ presentation }, { status: 201 });
    }

    const input = parseInput(upsellPresentationCreateSchema, raw);
    if (input.mediaId && !(await mediaExists(input.mediaId))) {
      return upsellValidationFail({ rules: ['D9-image'], field: 'mediaId' }, 'Image introuvable.');
    }
    const result = await upsellPresentationsRepo.createDraft(input, context);
    if (!result.ok) return upsellRepoFailure(result, { ...failure, resourceId: input.offerId });
    const presentation = result.value;
    await auditUpsell(session, 'upsell.presentation.create', 'upsell_presentation', presentation.id, {
      offerId: presentation.offerId,
      template: presentation.template,
    });
    logger.info(UPSELL_LOG.adminPresentationSave, { presentation_id: presentation.id, created: true });
    return NextResponse.json({ presentation }, { status: 201 });
  } catch (error) {
    return upsellRouteError(error, ROUTE);
  }
}
