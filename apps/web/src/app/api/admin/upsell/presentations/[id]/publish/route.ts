/**
 * POST /api/admin/upsell/presentations/[id]/publish   droit publish
 *
 * Le contrôle de conformité est REFAIT par le serveur (`content-lint`), quoi
 * qu'ait affiché l'éditeur. Une règle bloquante en échec : 422
 * `upsell_content_lint_failed`, liste jointe, rien n'est publié. Sinon la
 * présentation est publiée et figée.
 * Règles de forme mesurées (D3, D4, A3, D9) : hors de `content-lint` (CO-15).
 *
 * Exception (décision CO-35) : une `carte_photo` sans image que la page
 * pourrait servir — aucune image choisie, ou image supprimée, en cours de
 * traitement ou sans adresse — est refusée ici, avec le même 422
 * `upsell_content_lint_failed` et la règle `D9-image` dans la liste. Les
 * dimensions et le poids de l'image restent contrôlés par l'éditeur.
 */
import { NextResponse } from 'next/server';

import { logger } from '@/lib/logging/logger';
import {
  auditUpsell,
  guardUpsellRoute,
  parseInput,
  readOptionalJsonBody,
  toExpectedDate,
  upsellFail,
  upsellRepoFailure,
  upsellRouteError,
  upsellVersionedBodySchema,
} from '@/lib/upsell/admin/respond';
import { hasBlockingLintIssue, lintPresentation, type UpsellLintIssue } from '@/lib/upsell/content-lint';
import { UPSELL_ERROR_CODES, UPSELL_LOG } from '@/lib/upsell/contracts';
import { upsellOffersRepo } from '@/lib/upsell/db/repos/offers';
import { upsellPresentationsRepo } from '@/lib/upsell/db/repos/presentations';
import { readUpsellMedia } from '@/lib/upsell/serve';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROUTE = '/api/admin/upsell/presentations/[id]/publish';

type Ctx = { params: Promise<{ id: string }> | { id: string } };

/** Identifiant de la règle d'image, celui que l'éditeur affiche déjà (hors `content-lint`, CO-15). */
const IMAGE_RULE = 'D9-image';
/** Une règle en échec telle que la route la rend : celles de `content-lint`, plus la règle d'image. */
type PublishIssue = Omit<UpsellLintIssue, 'id'> & { id: UpsellLintIssue['id'] | typeof IMAGE_RULE };

/** CO-35 : `carte_photo` sans image servable. Rend la règle en échec, ou nul. */
async function imageIssue(draft: { template: string; mediaId: string | null }): Promise<PublishIssue | null> {
  if (draft.template !== 'carte_photo') return null;
  const reason = draft.mediaId === null ? 'missing' : (await readUpsellMedia([draft.mediaId])).has(draft.mediaId) ? null : 'unusable';
  if (reason === null) return null;
  return {
    id: IMAGE_RULE,
    niveau: 'bloquant',
    bloc: 'image',
    langue: null,
    message:
      reason === 'missing'
        ? 'Le gabarit « carte avec photo » demande une image : choisissez-en une dans la médiathèque.'
        : 'L\'image choisie n\'est plus utilisable (supprimée, ou pas encore prête) : choisissez-en une autre.',
  };
}

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  try {
    const session = await guardUpsellRoute(request, 'publish', ROUTE);
    const { id } = await Promise.resolve(ctx.params);
    const { expectedUpdatedAt } = parseInput(upsellVersionedBodySchema, await readOptionalJsonBody(request));

    const draft = await upsellPresentationsRepo.getById(id);
    if (!draft) return upsellFail(UPSELL_ERROR_CODES.notFound);

    let lint: UpsellLintIssue[] = [];
    if (draft.status === 'draft') {
      const offer = await upsellOffersRepo.getById(draft.offerId);
      const offerHasReference = offer?.lines.some((line) => line.compareAtSource === 'main_net' || line.compareAtUnitPriceCents !== null) ?? true;
      lint = lintPresentation({ template: draft.template, content: draft.content, style: draft.style }, { offerHasReference });
      const image = await imageIssue(draft);
      if (image !== null || hasBlockingLintIssue(lint)) {
        const issues: PublishIssue[] = image === null ? lint : [...lint, image];
        const blocking = issues.filter((issue) => issue.niveau === 'bloquant');
        logger.warn(UPSELL_LOG.adminPresentationLintFailed, {
          presentation_id: id,
          actor_id: session.adminId,
          rules: [...new Set(blocking.map((issue) => issue.id))],
        });
        return upsellFail(UPSELL_ERROR_CODES.contentLintFailed, { issues, blocking: blocking.length });
      }
    }

    // Déjà publiée (figée) ou archivée : c'est le dépôt qui nomme le refus.
    const result = await upsellPresentationsRepo.publish(id, { now: new Date(), actorId: session.adminId, expectedUpdatedAt: toExpectedDate(expectedUpdatedAt) });
    if (!result.ok) return upsellRepoFailure(result, { route: ROUTE, resourceId: id, actorId: session.adminId });
    const presentation = result.value;
    await auditUpsell(session, 'upsell.presentation.publish', 'upsell_presentation', id, {
      version: presentation.version,
      offerId: presentation.offerId,
      warnings: lint.map((issue) => issue.id),
      changes: { status: { before: 'draft', after: 'published' } },
    });
    logger.info(UPSELL_LOG.adminPresentationPublish, { presentation_id: id, version: presentation.version });
    return NextResponse.json({ presentation, lint });
  } catch (error) {
    return upsellRouteError(error, ROUTE);
  }
}
