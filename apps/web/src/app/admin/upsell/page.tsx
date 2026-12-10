/**
 * /admin/upsell — vue d'ensemble de l'atelier (UPS-048).
 *
 * Garde côté serveur : session, puis `upsell: read` (sinon /admin). La page ne
 * modifie rien. Le stock des offres actives est lu ici (il n'a pas de route
 * dans l'atelier) et passé à l'écran pour les alertes de rupture ; s'il ne
 * peut pas être lu, l'écran s'affiche sans ces alertes.
 */
import { redirect } from 'next/navigation';

import { Overview, parseUpsellOverviewPeriod } from '@/components/admin/upsell/Overview';
import type { RbacAction } from '@/lib/admin-config/types';
import { requireAdmin } from '@/lib/auth/require-admin';
import { requireUpsell } from '@/lib/upsell/admin/guard';
import { upsellOffersRepo } from '@/lib/upsell/db/repos/offers';
import type { UpsellStockState } from '@/lib/upsell/eligibility';
import { readUpsellStock } from '@/lib/upsell/serve';

export const dynamic = 'force-dynamic';

const ROUTE = '/admin/upsell';

async function can(action: RbacAction): Promise<boolean> {
  try {
    await requireUpsell(action, ROUTE);
    return true;
  } catch {
    return false;
  }
}

async function readActiveOffersStock(): Promise<Record<string, UpsellStockState | null> | null> {
  try {
    const offers = await upsellOffersRepo.list({ status: 'active' });
    const skus = [...new Set(offers.flatMap((offer) => offer.lines.map((line) => line.sku)))];
    return skus.length === 0 ? {} : await readUpsellStock(skus);
  } catch {
    return null;
  }
}

export default async function AdminUpsellPage({ searchParams }: { searchParams?: Record<string, string | string[] | undefined> }) {
  await requireAdmin(ROUTE);
  if (!(await can('read'))) redirect('/admin');
  const [canWrite, canPublish, stock] = await Promise.all([can('write'), can('publish'), readActiveOffersStock()]);

  return <Overview period={parseUpsellOverviewPeriod(searchParams?.period)} canWrite={canWrite} canPublish={canPublish} stock={stock} />;
}
