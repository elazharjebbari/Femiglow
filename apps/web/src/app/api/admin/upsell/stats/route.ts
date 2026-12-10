/**
 * GET /api/admin/upsell/stats?experiment=uex_…[&from=&to=&locale=&device=&maturity=]   droit read
 *
 * Chiffres par bras d'une expérience (`stats/queries.ts`) : intention de
 * traiter, fiches mûres par défaut, fiches forcées exclues. Les découpes
 * (langue, appareil) sont une lecture indicative.
 * Une lecture ne range rien : pas de ligne d'audit.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { guardUpsellRoute, parseInput, upsellFail, upsellRouteError } from '@/lib/upsell/admin/respond';
import { UPSELL_DEVICES, UPSELL_ERROR_CODES, UPSELL_LOCALES, UPSELL_LOG } from '@/lib/upsell/contracts';
import { upsellExperimentsRepo } from '@/lib/upsell/db/repos/experiments';
import { getUpsellArmStats, getUpsellStatsExclusions, sumUpsellCounts, type UpsellStatsFilter } from '@/lib/upsell/stats/queries';
import { logger } from '@/lib/logging/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROUTE = '/api/admin/upsell/stats';

const isoDate = z.string().datetime({ offset: true });
const querySchema = z
  .object({
    experiment: z.string().min(8).max(60),
    from: isoDate.optional(),
    to: isoDate.optional(),
    locale: z.enum(UPSELL_LOCALES).optional(),
    device: z.enum(UPSELL_DEVICES).optional(),
    maturity: z.enum(['mature', 'all']).optional(),
  })
  .strict()
  .refine((query) => query.from === undefined || query.to === undefined || new Date(query.from) < new Date(query.to), {
    path: ['to'],
    message: 'La fin de la période doit suivre son début.',
  });

export async function GET(request: Request): Promise<Response> {
  try {
    await guardUpsellRoute(request, 'read', ROUTE);
    const query = parseInput(querySchema, Object.fromEntries(new URL(request.url).searchParams));

    const found = await upsellExperimentsRepo.getById(query.experiment);
    if (!found) return upsellFail(UPSELL_ERROR_CODES.notFound);

    const now = new Date();
    const mature = query.maturity !== 'all';
    const filter: UpsellStatsFilter = {
      experimentId: query.experiment,
      now,
      mature,
      ...(query.from ? { from: new Date(query.from) } : {}),
      ...(query.to ? { to: new Date(query.to) } : {}),
      ...(query.locale ? { locale: query.locale } : {}),
      ...(query.device ? { device: query.device } : {}),
    };
    let arms;
    let exclusions;
    try {
      [arms, exclusions] = await Promise.all([getUpsellArmStats(filter), getUpsellStatsExclusions(filter)]);
    } catch (error) {
      logger.error(UPSELL_LOG.adminStatsFailed, {
        experiment_id: query.experiment,
        message: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
    return NextResponse.json({
      experimentId: query.experiment,
      generatedAt: now.toISOString(),
      mature,
      arms,
      total: sumUpsellCounts(arms),
      exclusions,
    });
  } catch (error) {
    return upsellRouteError(error, ROUTE);
  }
}
