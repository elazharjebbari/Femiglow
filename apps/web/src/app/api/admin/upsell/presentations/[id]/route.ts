/**
 * GET    /api/admin/upsell/presentations/[id]  → la présentation, ses versions, qui la sert, sa conformité   droit read
 * PATCH  /api/admin/upsell/presentations/[id]  → modifier un brouillon ; `status: 'archived'`                droit write, ou publish
 * DELETE /api/admin/upsell/presentations/[id]  → supprimer une présentation qu'aucun bras ne vise             droit delete
 *
 * Une présentation publiée est figée : PATCH de son contenu = 409
 * `upsell_presentation_frozen`. Archiver une publiée change ce que peut voir
 * une cliente : `publish`.
 */
import { NextResponse } from 'next/server';

import { logger } from '@/lib/logging/logger';
import { requireUpsell } from '@/lib/upsell/admin/guard';
import {
  auditUpsell,
  changedFields,
  findServingExperiments,
  guardUpsellRoute,
  mediaExists,
  parseInput,
  readJsonBody,
  toExpectedDate,
  upsellFail,
  upsellPresentationPatchSchema,
  upsellRepoFailure,
  upsellRouteError,
  upsellValidationFail,
} from '@/lib/upsell/admin/respond';
import { lintPresentation } from '@/lib/upsell/content-lint';
import { UPSELL_ERROR_CODES, UPSELL_LOG } from '@/lib/upsell/contracts';
import { upsellPresentationsRepo } from '@/lib/upsell/db/repos/presentations';
import type { UpsellPresentationRow } from '@/lib/upsell/db/schema';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROUTE = '/api/admin/upsell/presentations/[id]';
const AUDITED_FIELDS = ['offerId', 'name', 'template', 'placement', 'content', 'style', 'mediaId'] as const;

type Ctx = { params: Promise<{ id: string }> | { id: string } };

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  try {
    await guardUpsellRoute(request, 'read', ROUTE);
    const { id } = await Promise.resolve(ctx.params);
    const presentation = await upsellPresentationsRepo.getById(id);
    if (!presentation) return upsellFail(UPSELL_ERROR_CODES.notFound);
    const [servedBy, derived] = await Promise.all([findServingExperiments({ presentationId: id }), upsellPresentationsRepo.listDerived(id)]);
    const lint = lintPresentation({ template: presentation.template, content: presentation.content, style: presentation.style });
    return NextResponse.json({ presentation, served: servedBy.length > 0, servedBy, derived, lint });
  } catch (error) {
    return upsellRouteError(error, ROUTE);
  }
}

export async function PATCH(request: Request, ctx: Ctx): Promise<Response> {
  try {
    const session = await guardUpsellRoute(request, 'write', ROUTE);
    const { id } = await Promise.resolve(ctx.params);
    const { status, expectedUpdatedAt, ...fields } = parseInput(upsellPresentationPatchSchema, await readJsonBody(request));

    const before = await upsellPresentationsRepo.getById(id);
    if (!before) return upsellFail(UPSELL_ERROR_CODES.notFound);
    // Archiver une présentation publiée demande `publish`.
    if (status === 'archived' && before.status === 'published') await requireUpsell('publish', ROUTE);

    const context = { route: ROUTE, resourceId: id, actorId: session.adminId };
    const now = new Date();
    let presentation: UpsellPresentationRow = before;
    let expected = toExpectedDate(expectedUpdatedAt);

    if (Object.keys(fields).length > 0) {
      if (fields.mediaId && !(await mediaExists(fields.mediaId))) {
        return upsellValidationFail({ rules: ['D9-image'], field: 'mediaId' }, 'Image introuvable.');
      }
      const result = await upsellPresentationsRepo.updateDraft(id, fields, { now, actorId: session.adminId, expectedUpdatedAt: expected });
      if (!result.ok) return upsellRepoFailure(result, context);
      presentation = result.value;
      expected = presentation.updatedAt;
      await auditUpsell(session, 'upsell.presentation.update', 'upsell_presentation', id, { changes: changedFields(before, presentation, AUDITED_FIELDS) });
      logger.info(UPSELL_LOG.adminPresentationSave, { presentation_id: id, created: false });
    }

    if (status === 'archived' && presentation.status !== 'archived') {
      const result = await upsellPresentationsRepo.archive(id, { now, actorId: session.adminId, expectedUpdatedAt: expected });
      if (!result.ok) {
        if (result.code === UPSELL_ERROR_CODES.presentationInUse) {
          return upsellFail(result.code, { ...result.details, servedBy: await findServingExperiments({ presentationId: id }) });
        }
        return upsellRepoFailure(result, context);
      }
      presentation = result.value;
      await auditUpsell(session, 'upsell.presentation.archive', 'upsell_presentation', id, {
        changes: { status: { before: before.status, after: presentation.status } },
      });
      logger.info(UPSELL_LOG.adminPresentationArchive, { presentation_id: id });
    }

    return NextResponse.json({ presentation });
  } catch (error) {
    return upsellRouteError(error, ROUTE);
  }
}

export async function DELETE(request: Request, ctx: Ctx): Promise<Response> {
  try {
    const session = await guardUpsellRoute(request, 'delete', ROUTE);
    const { id } = await Promise.resolve(ctx.params);
    const before = await upsellPresentationsRepo.getById(id);
    const result = await upsellPresentationsRepo.delete(id);
    if (!result.ok) return upsellRepoFailure(result, { route: ROUTE, resourceId: id, actorId: session.adminId });
    await auditUpsell(session, 'upsell.presentation.delete', 'upsell_presentation', id, {
      offerId: before?.offerId ?? null,
      status: before?.status ?? null,
      version: before?.version ?? null,
    });
    logger.info(UPSELL_LOG.adminPresentationDelete, { presentation_id: id });
    return NextResponse.json({ deleted: result.value });
  } catch (error) {
    return upsellRouteError(error, ROUTE);
  }
}
