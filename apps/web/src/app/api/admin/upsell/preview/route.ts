/**
 * POST /api/admin/upsell/preview   droit read — ne range rien, n'écrit aucune ligne d'audit
 *
 * Rend une présentation (rangée, ou en cours de saisie) avec des VALEURS
 * D'EXEMPLE : blocs résolus par le même code que la carte de la cliente
 * (`content.ts`) et résultat de conformité (`content-lint`). L'éditeur compare
 * ce rendu au sien avant de publier.
 *
 * Valeurs d'exemple : prix de l'offre pour le cas demandé (avec ou sans code
 * promo, AR28) ; prix de référence selon `compareAtSource` (AR19) — en
 * `main_net`, le prix net d'un kit : 99 MAD avec le code, sinon le prix de la
 * variante lu en base (à défaut 199 MAD, valeurs du référentiel > prix).
 */
import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';

import { productVariants } from '@/lib/db/schema';
import { guardUpsellRoute, parseInput, readJsonBody, upsellFail, upsellPreviewSchema, upsellRouteError } from '@/lib/upsell/admin/respond';
import { resolveContent, upsellContentLocale } from '@/lib/upsell/content';
import { hasBlockingLintIssue, lintPresentation } from '@/lib/upsell/content-lint';
import {
  UPSELL_ERROR_CODES,
  type UpsellContent,
  type UpsellOfferLine,
  type UpsellPriceCase,
  type UpsellTemplate,
  type UpsellVariables,
} from '@/lib/upsell/contracts';
import { upsellOffersRepo } from '@/lib/upsell/db/repos/offers';
import { upsellPresentationsRepo } from '@/lib/upsell/db/repos/presentations';
import { requireUpsellDb } from '@/lib/upsell/db/repos/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROUTE = '/api/admin/upsell/preview';

/** Référentiel > prix : kit à 199 MAD, 99 MAD avec le code ; 2e kit à 99 MAD, 59 MAD avec le code. */
const EXAMPLE = { kitCents: 19900, kitWithCodeCents: 9900, offerCents: 9900, offerWithCodeCents: 5900 } as const;

async function kitPriceCents(sku: string | undefined): Promise<number> {
  if (sku === undefined) return EXAMPLE.kitCents;
  const rows = await requireUpsellDb()
    .select({ priceCents: productVariants.priceCents, promoPriceCents: productVariants.promoPriceCents })
    .from(productVariants)
    .where(eq(productVariants.sku, sku))
    .limit(1);
  const [row] = rows;
  return row ? (row.promoPriceCents ?? row.priceCents) : EXAMPLE.kitCents;
}

async function exampleVariables(line: UpsellOfferLine | undefined, priceCase: UpsellPriceCase): Promise<UpsellVariables> {
  const withCode = priceCase === 'with_code';
  const quantity = line?.quantity ?? 1;
  const unit = line ? (withCode ? (line.unitPriceWithCodeCents ?? line.unitPriceCents) : line.unitPriceCents) : withCode ? EXAMPLE.offerWithCodeCents : EXAMPLE.offerCents;
  const mainNet = withCode ? EXAMPLE.kitWithCodeCents : await kitPriceCents(line?.sku);
  const candidate = line && line.compareAtSource === 'fixed' ? line.compareAtUnitPriceCents : mainNet;
  const reference = candidate !== null && candidate > unit ? candidate : null;
  const prix = unit * quantity;
  const total = mainNet + prix;
  const kits = 1 + quantity;
  return {
    prix,
    prix_reference: reference === null ? null : reference * quantity,
    economie: reference === null ? null : (reference - unit) * quantity,
    total,
    prix_par_kit: total % kits === 0 ? total / kits : Math.floor(total / kits),
    nb_kits: kits,
    ville: 'Casablanca',
    prenom: 'Salma',
    taux_prise: null,
  };
}

export async function POST(request: Request): Promise<Response> {
  try {
    await guardUpsellRoute(request, 'read', ROUTE);
    const input = parseInput(upsellPreviewSchema, await readJsonBody(request));

    let template: UpsellTemplate | undefined = input.template;
    let content: UpsellContent | undefined = input.content;
    let style: unknown = input.style;
    let offerId = input.offerId;
    if (input.presentationId !== undefined) {
      const stored = await upsellPresentationsRepo.getById(input.presentationId);
      if (!stored) return upsellFail(UPSELL_ERROR_CODES.notFound);
      // Le contenu en cours de saisie, s'il est joint, l'emporte sur le contenu rangé.
      template = template ?? stored.template;
      content = content ?? stored.content;
      style = style ?? stored.style;
      offerId = offerId ?? stored.offerId;
    }
    if (template === undefined) return upsellFail(UPSELL_ERROR_CODES.notFound);

    const offer = offerId === undefined ? null : await upsellOffersRepo.getById(offerId);
    if (offerId !== undefined && !offer) return upsellFail(UPSELL_ERROR_CODES.notFound, { object: 'offer' });

    const priceCase: UpsellPriceCase = input.priceCase ?? 'with_code';
    const locale = upsellContentLocale(input.locale ?? 'fr');
    const [line] = offer?.lines ?? [];
    const variables = await exampleVariables(line, priceCase);
    const offerHasReference = offer ? offer.lines.some((entry) => entry.compareAtSource === 'main_net' || entry.compareAtUnitPriceCents !== null) : true;
    const lint = lintPresentation({ template, content: content ?? {}, style: style ?? {} }, { offerHasReference });

    return NextResponse.json({
      template,
      locale,
      priceCase,
      variables,
      resolved: resolveContent(content ?? {}, locale, variables, template),
      lint,
      blocking: hasBlockingLintIssue(lint),
    });
  } catch (error) {
    return upsellRouteError(error, ROUTE);
  }
}
