/**
 * GET  /api/admin/upsell/offers   → liste (filtre `status`)            droit read
 * POST /api/admin/upsell/offers   → brouillon, ou copie (`duplicateFrom`) droit write
 *
 * Ordre : garde `requireUpsell` → même origine → schéma → dépôt → audit.
 * docs/upsell-duo/05-back-office/{roles.md,matrice-droits.csv,ecrans/offre-edition.md}.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';

import {
  auditUpsell,
  checkOfferEditorRules,
  guardUpsellRoute,
  parseInput,
  readJsonBody,
  upsellFail,
  upsellKeyTakenResponse,
  upsellOfferCreateSchema,
  upsellOfferDuplicateSchema,
  upsellRouteError,
  upsellValidationFail,
} from '@/lib/upsell/admin/respond';
import { UPSELL_ERROR_CODES, UPSELL_OFFER_STATUSES } from '@/lib/upsell/contracts';
import { upsellOffersRepo, type UpsellOfferCreateInput } from '@/lib/upsell/db/repos/offers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROUTE = '/api/admin/upsell/offers';
const OFFER_KEY_INDEX = 'upsell_offer_key_uniq';

const listQuerySchema = z.object({ status: z.enum(UPSELL_OFFER_STATUSES).optional() }).strict();

export async function GET(request: Request): Promise<Response> {
  try {
    await guardUpsellRoute(request, 'read', ROUTE);
    const query = parseInput(listQuerySchema, Object.fromEntries(new URL(request.url).searchParams));
    const items = await upsellOffersRepo.list(query);
    return NextResponse.json({ items, total: items.length });
  } catch (error) {
    return upsellRouteError(error, ROUTE);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const session = await guardUpsellRoute(request, 'write', ROUTE);
    const raw = await readJsonBody(request);

    let input: UpsellOfferCreateInput;
    let duplicatedFrom: string | null = null;
    if (typeof raw === 'object' && raw !== null && 'duplicateFrom' in raw) {
      const copy = parseInput(upsellOfferDuplicateSchema, raw);
      const source = await upsellOffersRepo.getById(copy.duplicateFrom);
      if (!source) return upsellFail(UPSELL_ERROR_CODES.notFound);
      duplicatedFrom = source.id;
      input = {
        key: copy.key,
        name: copy.name ?? source.name,
        type: source.type,
        lines: source.lines,
        eligibility: source.eligibility,
        crmLabel: source.crmLabel,
        maxPerOrder: source.maxPerOrder,
      };
    } else {
      input = parseInput(upsellOfferCreateSchema, raw);
    }

    const issues = await checkOfferEditorRules(
      { crmLabel: input.crmLabel, lines: input.lines, mainSkus: input.eligibility?.mainSkus ?? [] },
      { requireSkus: false },
    );
    if (issues.length > 0) return upsellValidationFail({ rules: issues.map((issue) => issue.rule), issues }, issues[0]?.message);

    let offer;
    try {
      offer = await upsellOffersRepo.create(input, { now: new Date(), actorId: session.adminId });
    } catch (error) {
      const taken = upsellKeyTakenResponse(error, OFFER_KEY_INDEX, input.key);
      if (taken) return taken;
      throw error;
    }
    await auditUpsell(session, duplicatedFrom ? 'upsell.offer.duplicate' : 'upsell.offer.create', 'upsell_offer', offer.id, {
      key: offer.key,
      type: offer.type,
      ...(duplicatedFrom ? { duplicatedFrom } : {}),
    });
    return NextResponse.json({ offer }, { status: 201 });
  } catch (error) {
    return upsellRouteError(error, ROUTE);
  }
}
