/**
 * Variantes qu'une offre d'upsell peut viser, lues en base pour l'éditeur
 * d'offre et pour la mise en place guidée (décision CO-39).
 *
 * « Le kit » d'une offre de départ n'est jamais un SKU écrit en dur : c'est la
 * première variante du produit `le-kit` (`KIT_PRODUCT_SLUG`), celle que `/kit`
 * met au panier (`KitCommanderSectionBound` : `variants[0]`, triées par
 * `position`). Elle est marquée `isKit` ; le formulaire la propose d'office.
 * Produit absent ou non publié : aucune variante marquée, rien n'est proposé
 * d'office — on ne devine pas.
 */
import { asc, eq } from 'drizzle-orm';

import type { OfferVariantOption } from '@/components/admin/upsell/OfferForm';
import { products, productVariants } from '@/lib/db/schema';
import { KIT_PRODUCT_SLUG } from '@/lib/products/public';
import { requireUpsellDb } from '@/lib/upsell/db/repos/settings';
import type { UpsellStockState } from '@/lib/upsell/eligibility';
import { readUpsellStock } from '@/lib/upsell/serve';

export interface OfferVariantRow {
  sku: string;
  label: string;
  title: string;
  slug: string;
  priceCents: number;
  promoPriceCents: number | null;
}

/**
 * Lignes de la base → options du formulaire. Pur. `rows` arrive trié (produit,
 * puis position de la variante) : la première variante de `le-kit` est le kit.
 * `stock` nul : stock non lu (le champ est omis).
 */
export function toOfferVariantOptions(
  rows: readonly OfferVariantRow[],
  stock: Readonly<Record<string, UpsellStockState | null>> | null,
): OfferVariantOption[] {
  const kitSku = rows.find((row) => row.slug === KIT_PRODUCT_SLUG)?.sku ?? null;
  return rows.map((row) => ({
    sku: row.sku,
    label: `${row.title} — ${row.label}`,
    priceCents: row.promoPriceCents ?? row.priceCents,
    ...(stock ? { stock: stock[row.sku] ?? null } : {}),
    ...(kitSku !== null && row.sku === kitSku ? { isKit: true } : {}),
  }));
}

/** Variantes des produits publiés, avec leur prix affiché et leur stock. Lecture impossible : liste vide. */
export async function readOfferVariants(): Promise<OfferVariantOption[]> {
  try {
    const rows = await requireUpsellDb()
      .select({
        sku: productVariants.sku,
        label: productVariants.label,
        title: products.title,
        slug: products.slug,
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
    return toOfferVariantOptions(rows, stock);
  } catch {
    return [];
  }
}
