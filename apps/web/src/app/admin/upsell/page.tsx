/**
 * /admin/upsell — vue d'ensemble de l'atelier (UPS-048).
 *
 * Garde côté serveur : session, puis `upsell: read` (sinon /admin). La page ne
 * modifie rien. Le stock des offres actives est lu ici (il n'a pas de route
 * dans l'atelier) et passé à l'écran pour les alertes de rupture ; s'il ne
 * peut pas être lu, l'écran s'affiche sans ces alertes.
 */
import { redirect } from 'next/navigation';

import { Overview, type UpsellOverviewPeriod } from '@/components/admin/upsell/Overview';
import type { RbacAction } from '@/lib/admin-config/types';
import { requireAdmin } from '@/lib/auth/require-admin';
import { canUpsell, requireUpsell } from '@/lib/upsell/admin/guard';
import { upsellOffersRepo } from '@/lib/upsell/db/repos/offers';
import type { UpsellStockState } from '@/lib/upsell/eligibility';
import { readUpsellStock } from '@/lib/upsell/serve';

export const dynamic = 'force-dynamic';

const ROUTE = '/admin/upsell';

/**
 * Période lue dans l'URL ; valeur inconnue : 14 jours. Écrite ici : une
 * fonction d'un module client ne s'appelle pas depuis un composant serveur.
 */
function readPeriod(raw: string | string[] | undefined): UpsellOverviewPeriod {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value === '7' || value === '14' || value === '30' || value === 'all' ? value : '14';
}

/**
 * Garde d'entrée de la page : `requireUpsell` journalise le refus. Ce que la
 * page affiche ou grise se lit par `canUpsell`, sans journal (CO-33).
 */
async function mayEnter(action: RbacAction): Promise<boolean> {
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
  if (!(await mayEnter('read'))) redirect('/admin');
  const [canWrite, canPublish, stock] = await Promise.all([canUpsell('write'), canUpsell('publish'), readActiveOffersStock()]);

  return <Overview period={readPeriod(searchParams?.period)} canWrite={canWrite} canPublish={canPublish} stock={stock} />;
}
