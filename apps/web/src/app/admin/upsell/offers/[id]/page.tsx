/**
 * /admin/upsell/offers/[id] — édition d'une offre (UPS-049).
 * /admin/upsell/offers/new  — création : le brouillon est écrit au premier enregistrement.
 *
 * Garde côté serveur : session, puis `upsell: read` (sinon /admin) ; créer
 * demande `write` (sinon retour à la liste). Les variantes que l'offre peut
 * viser (produits publiés, prix, stock) sont lues ici : elles n'ont pas de
 * route dans l'atelier.
 */
import { asc, eq } from 'drizzle-orm';
import { redirect } from 'next/navigation';

import { OfferForm, type OfferVariantOption } from '@/components/admin/upsell/OfferForm';
import { UpsellBreadcrumb } from '@/components/admin/upsell/UpsellTabs';
import { upsellExtraText, upsellText } from '@/components/admin/upsell/texts';
import type { RbacAction } from '@/lib/admin-config/types';
import { requireAdmin } from '@/lib/auth/require-admin';
import { products, productVariants } from '@/lib/db/schema';
import { canUpsell, requireUpsell } from '@/lib/upsell/admin/guard';
import { upsellOffersRepo } from '@/lib/upsell/db/repos/offers';
import { requireUpsellDb } from '@/lib/upsell/db/repos/settings';
import { readUpsellStock } from '@/lib/upsell/serve';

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

/** Variantes des produits publiés, avec leur prix affiché et leur stock. Lecture impossible : liste vide. */
async function readVariants(): Promise<OfferVariantOption[]> {
  try {
    const rows = await requireUpsellDb()
      .select({
        sku: productVariants.sku,
        label: productVariants.label,
        title: products.title,
        priceCents: productVariants.priceCents,
        promoPriceCents: productVariants.promoPriceCents,
      })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(eq(products.status, 'published'))
      .orderBy(asc(products.position), asc(productVariants.position));
    let stock: Awaited<ReturnType<typeof readUpsellStock>> | null = null;
    try {
      stock = await readUpsellStock(rows.map((row) => row.sku));
    } catch {
      stock = null;
    }
    return rows.map((row) => ({
      sku: row.sku,
      label: `${row.title} — ${row.label}`,
      priceCents: row.promoPriceCents ?? row.priceCents,
      ...(stock ? { stock: stock[row.sku] ?? null } : {}),
    }));
  } catch {
    return [];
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
    readVariants(),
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
