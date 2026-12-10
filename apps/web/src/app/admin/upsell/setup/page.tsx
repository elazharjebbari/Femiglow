/**
 * /admin/upsell/setup — mise en place guidée en cinq étapes (UPS-052).
 *
 * Garde côté serveur : session, `upsell: read` (sinon /admin), puis `write`
 * (sinon retour à la vue d'ensemble : l'assistant crée des brouillons).
 * L'assistant n'a pas d'état propre : l'URL porte `step`, `offer`,
 * `presentation`, `experiment`, lus ici et passés tels quels.
 */
import { asc, eq } from 'drizzle-orm';
import { redirect } from 'next/navigation';

import type { OfferVariantOption } from '@/components/admin/upsell/OfferForm';
import { SetupWizard, type UpsellSetupStep } from '@/components/admin/upsell/SetupWizard';
import type { RbacAction } from '@/lib/admin-config/types';
import { requireAdmin } from '@/lib/auth/require-admin';
import { products, productVariants } from '@/lib/db/schema';
import { canUpsell, requireUpsell } from '@/lib/upsell/admin/guard';
import { requireUpsellDb } from '@/lib/upsell/db/repos/settings';
import { readUpsellStock } from '@/lib/upsell/serve';

export const dynamic = 'force-dynamic';

const ROUTE = '/admin/upsell/setup';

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

/** Variantes des produits publiés, avec leur prix affiché et leur stock (même lecture que la page d'une offre). */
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

type Query = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined): string | null => {
  const text = Array.isArray(value) ? value[0] : value;
  return text !== undefined && /^[a-z]{3}_[A-Za-z0-9_-]{4,56}$/u.test(text) ? text : null;
};

function readStep(value: string | string[] | undefined): UpsellSetupStep {
  const text = Array.isArray(value) ? value[0] : value;
  return text === '2' ? 2 : text === '3' ? 3 : text === '4' ? 4 : text === '5' ? 5 : 1;
}

export default async function AdminUpsellSetupPage({ searchParams }: { searchParams?: Query }) {
  await requireAdmin(ROUTE);
  if (!(await mayEnter('read'))) redirect('/admin');
  if (!(await mayEnter('write'))) redirect('/admin/upsell');
  const [canPublish, variants] = await Promise.all([canUpsell('publish'), readVariants()]);

  return (
    <SetupWizard
      step={readStep(searchParams?.step)}
      offerId={first(searchParams?.offer)}
      presentationId={first(searchParams?.presentation)}
      experimentId={first(searchParams?.experiment)}
      rights={{ write: true, publish: canPublish }}
      variants={variants}
    />
  );
}
