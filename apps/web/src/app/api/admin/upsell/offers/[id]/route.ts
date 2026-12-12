/**
 * GET    /api/admin/upsell/offers/[id]  → l'offre, ses présentations, qui la sert   droit read
 * PATCH  /api/admin/upsell/offers/[id]  → modifier, activer, archiver               droit write, ou publish
 * DELETE /api/admin/upsell/offers/[id]  → supprimer un brouillon jamais utilisé     droit delete
 *
 * `publish` est demandé dès que le geste change ce que voit une cliente
 * (roles.md §3) : activer, modifier ou archiver une offre active.
 * Le prix d'une offre servie est verrouillé : 409 `upsell_offer_in_use`.
 */
import { NextResponse } from 'next/server';

import { requireUpsell } from '@/lib/upsell/admin/guard';
import {
  auditUpsell,
  changedFields,
  checkOfferEditorRules,
  findServingExperiments,
  guardUpsellRoute,
  logManualOnExperiments,
  parseInput,
  readJsonBody,
  toExpectedDate,
  upsellFail,
  upsellKeyTakenResponse,
  upsellOfferPatchSchema,
  upsellRepoFailure,
  upsellRouteError,
  upsellValidationFail,
} from '@/lib/upsell/admin/respond';
import { UPSELL_ERROR_CODES } from '@/lib/upsell/contracts';
import { upsellOffersRepo, type UpsellOfferPatch } from '@/lib/upsell/db/repos/offers';
import { upsellPresentationsRepo } from '@/lib/upsell/db/repos/presentations';
import type { UpsellOfferRow } from '@/lib/upsell/db/schema';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROUTE = '/api/admin/upsell/offers/[id]';
const OFFER_KEY_INDEX = 'upsell_offer_key_uniq';
const AUDITED_FIELDS = ['key', 'name', 'type', 'lines', 'eligibility', 'crmLabel', 'maxPerOrder'] as const;

type Ctx = { params: Promise<{ id: string }> | { id: string } };

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  try {
    await guardUpsellRoute(request, 'read', ROUTE);
    const { id } = await Promise.resolve(ctx.params);
    const offer = await upsellOffersRepo.getById(id);
    if (!offer) return upsellFail(UPSELL_ERROR_CODES.notFound);
    const [servedBy, presentations] = await Promise.all([
      findServingExperiments({ offerId: id }),
      upsellPresentationsRepo.list({ offerId: id }),
    ]);
    return NextResponse.json({ offer, served: servedBy.length > 0, servedBy, presentations });
  } catch (error) {
    return upsellRouteError(error, ROUTE);
  }
}

export async function PATCH(request: Request, ctx: Ctx): Promise<Response> {
  try {
    const session = await guardUpsellRoute(request, 'write', ROUTE);
    const { id } = await Promise.resolve(ctx.params);
    const { status, expectedUpdatedAt, ...fields } = parseInput(upsellOfferPatchSchema, await readJsonBody(request));

    const before = await upsellOffersRepo.getById(id);
    if (!before) return upsellFail(UPSELL_ERROR_CODES.notFound);

    const statusChange = status !== undefined && status !== before.status ? status : undefined;
    // Ce qui change l'affichage côté cliente demande `publish`.
    if (before.status === 'active' || statusChange === 'active') await requireUpsell('publish', ROUTE);

    const hasFields = Object.keys(fields).length > 0;
    const context = { route: ROUTE, resourceId: id, actorId: session.adminId };
    const servedBy = await findServingExperiments({ offerId: id });
    const inUse = (failure: Parameters<typeof upsellRepoFailure>[0]) =>
      failure.code === UPSELL_ERROR_CODES.offerInUse
        ? upsellFail(failure.code, { ...failure.details, servedBy })
        : upsellRepoFailure(failure, context);

    // La clé part dans la note du CRM : figée dès que l'offre a quitté le brouillon.
    if (fields.key !== undefined && fields.key !== before.key && before.status !== 'draft') {
      return upsellFail(UPSELL_ERROR_CODES.offerInUse, { reason: 'key_frozen', servedBy });
    }

    const next = { ...before, ...fields };
    const issues = await checkOfferEditorRules(
      { crmLabel: next.crmLabel, lines: next.lines, mainSkus: next.eligibility.mainSkus ?? [] },
      { requireSkus: statusChange === 'active' },
    );
    if (issues.length > 0) return upsellValidationFail({ rules: issues.map((issue) => issue.rule), issues }, issues[0]?.message);

    const now = new Date();
    let offer: UpsellOfferRow = before;
    let expected = toExpectedDate(expectedUpdatedAt);

    if (hasFields) {
      const patch: UpsellOfferPatch = fields;
      let result;
      try {
        result = await upsellOffersRepo.update(id, patch, { now, actorId: session.adminId, expectedUpdatedAt: expected });
      } catch (error) {
        const taken = upsellKeyTakenResponse(error, OFFER_KEY_INDEX, fields.key);
        if (taken) return taken;
        throw error;
      }
      if (!result.ok) return inUse(result);
      offer = result.value;
      expected = offer.updatedAt;
      const changes = changedFields(before, offer, AUDITED_FIELDS);
      await auditUpsell(session, 'upsell.offer.update', 'upsell_offer', id, { changes });
      if (servedBy.length > 0 && Object.keys(changes).length > 0) {
        await logManualOnExperiments(
          servedBy.filter((entry) => entry.status !== 'completed').map((entry) => entry.experimentId),
          { type: 'offer', action: 'offer_update', offer_id: id, fields: Object.keys(changes) },
          session.adminId,
          now,
        );
      }
    }

    if (statusChange !== undefined) {
      const result = await upsellOffersRepo.setStatus(id, statusChange, { now, actorId: session.adminId, expectedUpdatedAt: expected });
      if (!result.ok) return inUse(result);
      offer = result.value;
      const action = statusChange === 'active' ? 'upsell.offer.activate' : statusChange === 'archived' ? 'upsell.offer.archive' : 'upsell.offer.unpublish';
      await auditUpsell(session, action, 'upsell_offer', id, { changes: { status: { before: before.status, after: offer.status } } });
    }

    return NextResponse.json({ offer });
  } catch (error) {
    return upsellRouteError(error, ROUTE);
  }
}

export async function DELETE(request: Request, ctx: Ctx): Promise<Response> {
  try {
    const session = await guardUpsellRoute(request, 'delete', ROUTE);
    const { id } = await Promise.resolve(ctx.params);
    const before = await upsellOffersRepo.getById(id);
    const result = await upsellOffersRepo.delete(id);
    if (!result.ok) return upsellRepoFailure(result, { route: ROUTE, resourceId: id, actorId: session.adminId });
    await auditUpsell(session, 'upsell.offer.delete', 'upsell_offer', id, { key: before?.key ?? null, status: before?.status ?? null });
    return NextResponse.json({ deleted: result.value });
  } catch (error) {
    return upsellRouteError(error, ROUTE);
  }
}
