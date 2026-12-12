/**
 * /admin/upsell/offers — liste des offres (UPS-049).
 *
 * Garde côté serveur : session, puis `upsell: read` (sinon /admin). Le filtre
 * d'état vit dans l'URL. Le stock des variantes visées est lu ici pour la
 * pastille de rupture ; non lu : pas de pastille.
 */
import { redirect } from 'next/navigation';

import { OffersList } from '@/components/admin/upsell/OffersList';
import type { RbacAction } from '@/lib/admin-config/types';
import { requireAdmin } from '@/lib/auth/require-admin';
import { canUpsell, requireUpsell } from '@/lib/upsell/admin/guard';
import { UPSELL_OFFER_STATUSES, type UpsellOfferStatus } from '@/lib/upsell/contracts';
import { upsellOffersRepo } from '@/lib/upsell/db/repos/offers';
import type { UpsellStockState } from '@/lib/upsell/eligibility';
import { readUpsellStock } from '@/lib/upsell/serve';

export const dynamic = 'force-dynamic';

const ROUTE = '/admin/upsell/offers';

/**
 * Filtre lu dans l'URL ; valeur inconnue : pas de filtre. Écrit ici : une
 * fonction d'un module client ne s'appelle pas depuis un composant serveur.
 */
function readStatus(raw: string | string[] | undefined): UpsellOfferStatus | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return UPSELL_OFFER_STATUSES.find((status) => status === value) ?? null;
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

async function readOffersStock(): Promise<Record<string, UpsellStockState | null> | null> {
  try {
    const offers = await upsellOffersRepo.list();
    const skus = [...new Set(offers.flatMap((offer) => offer.lines.map((line) => line.sku)))];
    return skus.length === 0 ? {} : await readUpsellStock(skus);
  } catch {
    return null;
  }
}

export default async function AdminUpsellOffersPage({ searchParams }: { searchParams?: Record<string, string | string[] | undefined> }) {
  await requireAdmin(ROUTE);
  if (!(await mayEnter('read'))) redirect('/admin');
  const [canWrite, canPublish, canDelete, stock] = await Promise.all([canUpsell('write'), canUpsell('publish'), canUpsell('delete'), readOffersStock()]);

  return <OffersList status={readStatus(searchParams?.status)} canWrite={canWrite} canPublish={canPublish} canDelete={canDelete} stock={stock} />;
}
