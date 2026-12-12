// @vitest-environment node
/**
 * Doublons de commande et relances après achat, sur le vrai SQL : une commande
 * du même numéro pour le même panier, et le `NOT EXISTS` des scanners d'abandon.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';

import { chatLead } from '@/lib/chat/db/schema';
import { __resetTestDb, __setTestDb } from '@/lib/db/client';
import { orderItems, orders, productVariants, products } from '@/lib/db/schema';
import { noRecentPurchaseForPhone } from '@/lib/webhooks/outbound/recent-purchase';
import { orderRepo } from './order-repo';

const NOW = new Date('2026-11-01T12:15:00Z');
const PHONE = '+212653537181';
const OTHER = '+212600000001';
const since = new Date(NOW.getTime() - 30 * 60 * 1000);
const KIT = [{ sku: 'KIT-A', quantity: 1 }];

let client: PGlite;
let db: ReturnType<typeof drizzlePglite>;

/** Colonnes seules : ces tests ne portent pas sur les contraintes. */
async function createTable(table: PgTable) {
  const { name, columns } = getTableConfig(table);
  const list = columns
    .map((c) => `"${c.name}" ${c.columnType === 'PgEnumColumn' ? 'text' : c.getSQLType()}`)
    .join(', ');
  await client.exec(`CREATE TABLE "${name}" (${list})`);
}

async function lead(id: string, phone: string, purchasedAt: string | null = null) {
  await client.query('INSERT INTO chat_lead (id, phone_e164, purchased_at) VALUES ($1, $2, $3)', [
    id,
    phone,
    purchasedAt,
  ]);
}

async function order(id: string, leadId: string, at: string, sku = 'KIT-A', quantity = 1) {
  await client.query(
    `INSERT INTO orders (id, chat_lead_id, total_cents, currency, created_at) VALUES ($1, $2, 13400, 'MAD', $3)`,
    [id, leadId, at],
  );
  await client.query('INSERT INTO order_items (id, order_id, sku, quantity) VALUES ($1, $2, $3, $4)', [
    `oi_${id}`,
    id,
    sku,
    quantity,
  ]);
}

beforeAll(async () => {
  client = new PGlite();
  db = drizzlePglite(client);
  __setTestDb(db as unknown as Parameters<typeof __setTestDb>[0]);
  for (const table of [chatLead, orders, orderItems, products, productVariants]) {
    await createTable(table);
  }
});

afterAll(() => {
  __resetTestDb();
});

beforeEach(async () => {
  await client.exec('TRUNCATE chat_lead, orders, order_items, products, product_variants');
});

describe('orderRepo.findRecentDuplicate', () => {
  const find = (items = KIT, phoneE164 = PHONE) =>
    orderRepo.findRecentDuplicate({ phoneE164, items, since });

  it('même numéro, même panier, 2 minutes après : la première commande', async () => {
    await lead('l1', PHONE);
    await order('o_first', 'l1', '2026-11-01T12:12:13Z');
    expect((await find())?.id).toBe('o_first');
  });

  it('reconnaît le numéro sur un autre lead', async () => {
    await lead('l1', PHONE);
    await lead('l2', PHONE);
    await order('o_first', 'l1', '2026-11-01T12:12:13Z');
    expect((await find())?.id).toBe('o_first');
  });

  it('après le délai : nouvelle commande', async () => {
    await lead('l1', PHONE);
    await order('o_old', 'l1', '2026-11-01T11:00:00Z');
    expect(await find()).toBeNull();
  });

  it('autre numéro : nouvelle commande', async () => {
    await lead('l1', OTHER);
    await order('o_first', 'l1', '2026-11-01T12:12:13Z');
    expect(await find()).toBeNull();
  });

  it('autre panier ou autre quantité : nouvelle commande', async () => {
    await lead('l1', PHONE);
    await order('o_first', 'l1', '2026-11-01T12:12:13Z');
    expect(await find([{ sku: 'KIT-B', quantity: 1 }])).toBeNull();
    expect(await find([{ sku: 'KIT-A', quantity: 2 }])).toBeNull();
  });

  it('un slug produit est comparé à sa variante', async () => {
    await client.query(`INSERT INTO products (id, slug) VALUES ('p1', 'kit')`);
    await client.query(`INSERT INTO product_variants (id, product_id, sku) VALUES ('v1', 'p1', 'KIT-A')`);
    await lead('l1', PHONE);
    await order('o_first', 'l1', '2026-11-01T12:12:13Z');
    expect((await find([{ sku: 'kit', quantity: 1 }]))?.id).toBe('o_first');
  });
});

/**
 * Upsell « 2e kit » (UPS-029, AR07, D15) : l'empreinte se calcule sur les lignes
 * principales seulement. Tableau de 07-prix-commande/idempotence-doublons.md §2.
 */
describe('orderRepo.findRecentDuplicate — lignes principales seulement', () => {
  const KIT_DUO = [
    { sku: 'KIT-A', quantity: 1 },
    { sku: 'KIT-A', quantity: 1, kind: 'upsell' as const },
  ];
  const find = (items: Array<{ sku: string; quantity: number; kind?: 'main' | 'upsell' }>) =>
    orderRepo.findRecentDuplicate({ phoneE164: PHONE, items, since });

  /** Commande à deux lignes : le kit, et le 2e kit en ligne d'upsell. */
  async function orderWithUpsell(id: string, leadId: string, at: string, upsellCents = 5900) {
    await client.query(
      `INSERT INTO orders (id, chat_lead_id, total_cents, currency, upsell_cents, created_at) VALUES ($1, $2, 19300, 'MAD', $4, $3)`,
      [id, leadId, at, upsellCents],
    );
    await client.query(
      `INSERT INTO order_items (id, order_id, sku, quantity, line_kind) VALUES ($1, $3, 'KIT-A', 1, 'main'), ($2, $3, 'KIT-A', 1, 'upsell')`,
      [`oi_${id}_1`, `oi_${id}_2`, id],
    );
  }

  it('P26 — commande d’un kit, nouvelle demande avec 2e kit : la commande existante, sans 2e kit', async () => {
    await lead('l1', PHONE);
    await order('o_first', 'l1', '2026-11-01T12:12:13Z');
    const found = await find(KIT_DUO);
    expect(found).toMatchObject({ id: 'o_first', totalCents: 13400, upsellCents: 0, itemsCount: 1 });
  });

  it('P27 — commande avec 2e kit, nouvelle demande sans : la commande existante, avec son 2e kit', async () => {
    await lead('l1', PHONE);
    await orderWithUpsell('o_duo', 'l1', '2026-11-01T12:12:13Z');
    const found = await find(KIT);
    expect(found).toMatchObject({ id: 'o_duo', totalCents: 19300, upsellCents: 5900, itemsCount: 2 });
  });

  it('commande avec 2e kit, même demande : doublon', async () => {
    await lead('l1', PHONE);
    await orderWithUpsell('o_duo', 'l1', '2026-11-01T12:12:13Z');
    expect(await find(KIT_DUO)).toMatchObject({ id: 'o_duo', upsellCents: 5900, itemsCount: 2 });
  });

  it('commande d’un kit, même demande : doublon, unités et montant d’upsell de la commande', async () => {
    await lead('l1', PHONE);
    await order('o_first', 'l1', '2026-11-01T12:12:13Z');
    expect(await find(KIT)).toMatchObject({ id: 'o_first', upsellCents: 0, itemsCount: 1 });
  });

  it('2 kits en quantité principale : pas un doublon d’une commande à 1 kit + 2e kit, ni l’inverse', async () => {
    await lead('l1', PHONE);
    await orderWithUpsell('o_duo', 'l1', '2026-11-01T12:12:13Z');
    expect(await find([{ sku: 'KIT-A', quantity: 2 }])).toBeNull();
    await client.exec('TRUNCATE orders, order_items');
    await order('o_two', 'l1', '2026-11-01T12:12:13Z', 'KIT-A', 2);
    expect(await find(KIT_DUO)).toBeNull();
  });

  it('commande d’un kit de plus de 30 minutes, demande avec 2e kit : nouvelle commande', async () => {
    await lead('l1', PHONE);
    await order('o_old', 'l1', '2026-11-01T11:00:00Z');
    expect(await find(KIT_DUO)).toBeNull();
  });

  it('demande sans ligne principale : jamais un doublon', async () => {
    await lead('l1', PHONE);
    await orderWithUpsell('o_duo', 'l1', '2026-11-01T12:12:13Z');
    expect(await find([{ sku: 'KIT-A', quantity: 1, kind: 'upsell' }])).toBeNull();
  });
});

describe('noRecentPurchaseForPhone', () => {
  const eligible = async () => {
    const rows = await db
      .select({ id: chatLead.id })
      .from(chatLead)
      .where(noRecentPurchaseForPhone(NOW));
    return rows.map((row) => row.id).sort();
  };

  it('écarte le nouveau lead d’un numéro qui vient d’acheter, pas les autres', async () => {
    await lead('bought', PHONE, '2026-11-01T12:00:00Z');
    await lead('same_phone', PHONE);
    await lead('other_phone', OTHER);
    expect(await eligible()).toEqual(['other_phone']);
  });

  it('un achat vieux de plus de 24 h n’empêche plus la relance', async () => {
    await lead('old', PHONE, '2026-10-30T12:00:00Z');
    await lead('same_phone', PHONE);
    expect(await eligible()).toEqual(['old', 'same_phone']);
  });
});
