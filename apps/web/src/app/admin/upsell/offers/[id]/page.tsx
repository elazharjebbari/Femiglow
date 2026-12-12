/**
 * /admin/upsell/offers/[id] — édition d'une offre (UPS-049).
 * /admin/upsell/offers/new  — création : le brouillon est écrit au premier enregistrement.
 *
 * Garde côté serveur : session, puis `upsell: read` (sinon /admin) ; créer
 * demande `write` (sinon retour à la liste). Les variantes que l'offre peut
 * viser (produits publiés, prix, stock) sont lues ici : elles n'ont pas de
 * route dans l'atelier.
 */
import { redirect } from 'next/navigation';

import { OfferForm } from '@/components/admin/upsell/OfferForm';
import { UpsellBreadcrumb } from '@/components/admin/upsell/UpsellTabs';
import { upsellExtraText, upsellText } from '@/components/admin/upsell/texts';
import type { RbacAction } from '@/lib/admin-config/types';
import { requireAdmin } from '@/lib/auth/require-admin';
import { canUpsell, requireUpsell } from '@/lib/upsell/admin/guard';
import { readOfferVariants } from '@/lib/upsell/admin/offer-variants';
import { upsellOffersRepo } from '@/lib/upsell/db/repos/offers';

export const dynamic = 'force-dynamic';

const ROUTE = '/admin/upsell/offers/[id]';
/** Segment d'URL de la création. */
const NEW_SEGMENT = 'new';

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

async function readOfferName(id: string): Promise<string | null> {
  try {
    return (await upsellOffersRepo.getById(id))?.name ?? null;
  } catch {
    return null;
  }
}

export default async function AdminUpsellOfferPage({ params }: { params: { id: string } }) {
  await requireAdmin('/admin/upsell/offers');
  if (!(await mayEnter('read'))) redirect('/admin');
  const creating = params.id === NEW_SEGMENT;
  const [canWrite, canPublish, canDelete, variants, name] = await Promise.all([
    canUpsell('write'),
    canUpsell('publish'),
    canUpsell('delete'),
    readOfferVariants(),
    creating ? Promise.resolve(null) : readOfferName(params.id),
  ]);
  if (creating && !canWrite) redirect('/admin/upsell/offers');

  return (
    <div className="space-y-4">
      <UpsellBreadcrumb
        items={[
          { label: upsellText('upsell.offres.titre'), href: '/admin/upsell/offers' },
          { label: creating ? upsellExtraText('upsell.plus.offre.nouvelle') : (name ?? params.id) },
        ]}
      />
      <OfferForm offerId={creating ? undefined : params.id} canWrite={canWrite} canPublish={canPublish} canDelete={canDelete} variants={variants} />
    </div>
  );
}
