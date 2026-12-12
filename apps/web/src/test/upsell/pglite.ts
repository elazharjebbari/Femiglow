/**
 * Banc PGlite de l'upsell (UPS-004) — une base PostgreSQL en mémoire, sans
 * réseau ni fichier `.env`.
 *
 * Il crée d'abord les tables existantes dont la migration a besoin, TELLES
 * QU'ELLES SONT AVANT l'upsell (colonnes et clé primaire seulement, sans les
 * colonnes ajoutées par la migration), puis joue le vrai fichier
 * `drizzle/migrations/00xx_upsell_init.sql`, instruction par instruction, dans
 * une transaction — comme le fait l'outil de migration.
 *
 * Usage :
 *   const bench = await createUpsellTestDb({ bind: true });
 *   … bench.db (Drizzle), bench.client (PGlite) …
 *   await bench.close();
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PGlite } from '@electric-sql/pglite';
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';

import { chatLead } from '@/lib/chat/db/schema';
import { __resetTestDb, __setTestDb } from '@/lib/db/client';
import { adminUsers, media, mediaVariants, orderItems, orders, productVariants, products } from '@/lib/db/schema';

const MIGRATIONS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../drizzle/migrations');
const STATEMENT_BREAKPOINT = '--> statement-breakpoint';

/** Colonnes que la migration ajoute aux tables existantes : absentes des tables de départ. */
export const UPSELL_ADDED_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  order_items: ['line_kind', 'upsell_offer_id', 'compare_at_unit_price_cents'],
  orders: ['upsell_cents', 'upsell_arm_id'],
  chat_lead: ['upsell_state'],
};

/** Tables existantes que la migration modifie ou que l'upsell lit (aucune clé étrangère ne les relie aux tables upsell_* : revue I1), plus le catalogue. */
export const UPSELL_BASE_TABLES: readonly PgTable[] = [
  adminUsers,
  media,
  mediaVariants,
  chatLead,
  orders,
  orderItems,
  products,
  productVariants,
];

export type UpsellTestDrizzle = ReturnType<typeof drizzlePglite>;

export interface UpsellTestDb {
  client: PGlite;
  db: UpsellTestDrizzle;
  /** Rejoue la migration (elle est rejouable : la seconde passe ne change rien). */
  applyMigration(): Promise<void>;
  /** Ferme la base et, si elle était branchée sur `db()`, la débranche. */
  close(): Promise<void>;
}

export interface UpsellTestDbOptions {
  /** Tables existantes en plus de `UPSELL_BASE_TABLES` (créées avant la migration). */
  extraTables?: readonly PgTable[];
  /** Jouer la migration à la création (défaut : oui). */
  migrate?: boolean;
  /** Brancher la base sur `db()` de `@/lib/db/client` (défaut : non). */
  bind?: boolean;
}

/** Nom du fichier de migration de l'upsell (0089, ou 0090 si la branche vocale a fusionné avant). */
export function findUpsellMigrationFile(): string {
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => /^\d{4}_upsell_init\.sql$/u.test(f));
  const [file] = files;
  if (file === undefined || files.length !== 1) {
    throw new Error(`[banc upsell] une migration *_upsell_init.sql attendue, ${files.length} trouvée(s).`);
  }
  return resolve(MIGRATIONS_DIR, file);
}

/** Les instructions de la migration, dans l'ordre du fichier. */
export function readUpsellMigrationStatements(): string[] {
  return readFileSync(findUpsellMigrationFile(), 'utf8')
    .split(STATEMENT_BREAKPOINT)
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
}

/**
 * Crée une table existante dans son état d'avant l'upsell : types des colonnes
 * et clé primaire, rien d'autre. Aucune clé étrangère : la migration n'en pose
 * aucune vers ces tables (revue I1), et le banc rejoue le vrai fichier.
 */
export async function createBaseTable(client: PGlite, table: PgTable): Promise<void> {
  const { name, columns } = getTableConfig(table);
  const added = UPSELL_ADDED_COLUMNS[name] ?? [];
  const list = columns
    .filter((column) => !added.includes(column.name))
    .map((column) => {
      const type = column.columnType === 'PgEnumColumn' ? 'text' : column.getSQLType();
      return `"${column.name}" ${type}${column.primary ? ' PRIMARY KEY' : ''}`;
    })
    .join(', ');
  await client.exec(`CREATE TABLE IF NOT EXISTS "${name}" (${list})`);
}

/** Joue la migration de l'upsell dans une transaction ; tout est annulé à la première erreur. */
export async function applyUpsellMigration(client: PGlite): Promise<void> {
  const statements = readUpsellMigrationStatements();
  await client.exec('BEGIN');
  try {
    for (const statement of statements) {
      await client.exec(statement);
    }
    await client.exec('COMMIT');
  } catch (error) {
    await client.exec('ROLLBACK');
    throw error;
  }
}

export async function createUpsellTestDb(options: UpsellTestDbOptions = {}): Promise<UpsellTestDb> {
  const { extraTables = [], migrate = true, bind = false } = options;
  const client = new PGlite();
  const db = drizzlePglite(client);

  for (const table of [...UPSELL_BASE_TABLES, ...extraTables]) {
    await createBaseTable(client, table);
  }
  if (migrate) {
    await applyUpsellMigration(client);
  }
  if (bind) {
    __setTestDb(db as unknown as Parameters<typeof __setTestDb>[0]);
  }

  return {
    client,
    db,
    applyMigration: () => applyUpsellMigration(client),
    close: async () => {
      if (bind) __resetTestDb();
      await client.close();
    },
  };
}
