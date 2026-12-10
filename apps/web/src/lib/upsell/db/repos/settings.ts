/**
 * Dépôt des réglages de l'upsell : la seule ligne de `upsell_settings`
 * (`id = 'default'`), et les outils communs aux dépôts de l'upsell (UPS-020).
 *
 * Règles (qualite-code.md §2, D3 et D4) :
 *   - un dépôt lit et écrit, il ne décide rien ;
 *   - il ne lit pas l'horloge : `now` arrive en argument ;
 *   - un refus métier (objet figé, version périmée, objet en service) est un
 *     RÉSULTAT (`{ ok: false, code }`, code de `contracts.ts`), pas une
 *     exception. Une exception ne sort d'un dépôt que pour une panne (base
 *     absente, contrainte de la migration violée par une entrée non validée).
 *
 * `upsell_settings.enabled` est le second interrupteur (D16) : il se lit APRÈS
 * la variable `CHECKOUT_UPSELL` (`config.ts`), jamais avant.
 */
import { eq, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

import { db } from '@/lib/db/client';
import { UPSELL_ERROR_CODES, UPSELL_SETTINGS_ID, type UpsellErrorCode } from '@/lib/upsell/contracts';
import { upsellSettings, type UpsellSettingsRow } from '@/lib/upsell/db/schema';

// ─────────────────────────────────────────────────────────────────────────────
// Outils communs aux dépôts de l'upsell
// ─────────────────────────────────────────────────────────────────────────────

/** La base n'est pas configurée : l'upsell n'a pas de repli en mémoire. */
export class UpsellDbUnavailableError extends Error {
  constructor() {
    super('DATABASE_URL requis pour les dépôts de l\'upsell.');
    this.name = 'UpsellDbUnavailableError';
  }
}

export type UpsellDb = NonNullable<ReturnType<typeof db>>;
/** Connexion d'une transaction ouverte par `UpsellDb.transaction`. */
export type UpsellTx = Parameters<Parameters<UpsellDb['transaction']>[0]>[0];
/** Ce qu'un dépôt accepte pour lire et écrire : la base, ou une transaction en cours. */
export type UpsellExecutor = UpsellDb | UpsellTx;

export function requireUpsellDb(): UpsellDb {
  const conn = db();
  if (!conn) throw new UpsellDbUnavailableError();
  return conn;
}

/** Résultat d'une opération de dépôt qui peut être refusée pour une raison métier. */
export type UpsellRepoResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: UpsellErrorCode; details?: Record<string, unknown> };

export function repoOk<T>(value: T): UpsellRepoResult<T> {
  return { ok: true, value };
}

export function repoFail(code: UpsellErrorCode, details?: Record<string, unknown>): { ok: false; code: UpsellErrorCode; details?: Record<string, unknown> } {
  return details === undefined ? { ok: false, code } : { ok: false, code, details };
}

/** Auteur et instant d'une écriture. `actorId` : identifiant d'admin, ou nul. */
export interface UpsellWriteContext {
  now: Date;
  actorId?: string | null;
}

/** Une date passée en paramètre SQL, sans dépendre de la façon dont le pilote sérialise un `Date`. */
export function sqlTimestamp(date: Date): SQL {
  return sql`${date.toISOString()}::timestamptz`;
}

/**
 * Condition « la ligne n'a pas changé depuis sa lecture ». PostgreSQL garde les
 * microsecondes, un `Date` de JavaScript non : on compare à la milliseconde.
 */
export function sameVersion(column: AnyPgColumn, expected: Date): SQL {
  return sql`date_trunc('milliseconds', ${column}) = ${sqlTimestamp(expected)}`;
}

/**
 * Nouvelle valeur de `updated_at` : `now`, ou une milliseconde après l'ancienne
 * si `now` ne la dépasse pas — deux écritures dans la même milliseconde
 * donnent tout de même deux versions distinctes.
 */
export function nextVersion(column: AnyPgColumn, now: Date): SQL {
  return sql`GREATEST(${sqlTimestamp(now)}, date_trunc('milliseconds', ${column}) + interval '1 millisecond')`;
}

/** Vrai si l'erreur est une violation de l'index unique nommé (code PostgreSQL 23505). */
export function isUniqueViolation(error: unknown, indexName: string): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && typeof current === 'object' && current !== null; depth += 1) {
    const candidate = current as { code?: unknown; message?: unknown; constraint?: unknown; constraint_name?: unknown; cause?: unknown };
    if (candidate.code === '23505') {
      const named = candidate.constraint ?? candidate.constraint_name;
      if (named === indexName) return true;
      if (typeof candidate.message === 'string' && candidate.message.includes(indexName)) return true;
    }
    current = candidate.cause;
  }
  return false;
}

// ─────────────────────────────────────────────────────────────────────────────
// upsell_settings
// ─────────────────────────────────────────────────────────────────────────────

export interface UpsellSettingsPatch {
  enabled?: boolean;
  /** 5 à 50 (CHECK de la migration). */
  holdoutDefaultPct?: number;
  /** 0 à 10000 (CHECK de la migration). */
  guardrailDropBp?: number;
}

export interface UpsellSettingsUpdateOptions extends UpsellWriteContext {
  /** `updatedAt` lu avant l'écriture ; un écart rend `upsell_stale_version`. */
  expectedUpdatedAt?: Date;
}

export const upsellSettingsRepo = {
  /**
   * La ligne `default`, ou nul si elle manque (migration non jouée). Ne l'écrit
   * jamais : une lecture ne crée rien.
   */
  async get(executor: UpsellExecutor = requireUpsellDb()): Promise<UpsellSettingsRow | null> {
    const rows = await executor.select().from(upsellSettings).where(eq(upsellSettings.id, UPSELL_SETTINGS_ID)).limit(1);
    return rows[0] ?? null;
  },

  /**
   * Interrupteur de l'admin. Ligne absente = coupé. Une panne de la base
   * remonte : c'est à l'appelant (service) de la journaliser et de la lire
   * comme « coupé ».
   */
  async isEnabled(executor: UpsellExecutor = requireUpsellDb()): Promise<boolean> {
    const row = await upsellSettingsRepo.get(executor);
    return row?.enabled === true;
  },

  async update(patch: UpsellSettingsPatch, options: UpsellSettingsUpdateOptions): Promise<UpsellRepoResult<UpsellSettingsRow>> {
    const conn = requireUpsellDb();
    const versionGuard = options.expectedUpdatedAt ? sameVersion(upsellSettings.updatedAt, options.expectedUpdatedAt) : sql`true`;
    const rows = await conn
      .update(upsellSettings)
      .set({
        ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
        ...(patch.holdoutDefaultPct !== undefined ? { holdoutDefaultPct: patch.holdoutDefaultPct } : {}),
        ...(patch.guardrailDropBp !== undefined ? { guardrailDropBp: patch.guardrailDropBp } : {}),
        updatedAt: nextVersion(upsellSettings.updatedAt, options.now),
        updatedBy: options.actorId ?? null,
      })
      .where(sql`${upsellSettings.id} = ${UPSELL_SETTINGS_ID} AND ${versionGuard}`)
      .returning();
    const [row] = rows;
    if (row) return repoOk(row);
    const current = await upsellSettingsRepo.get(conn);
    return current ? repoFail(UPSELL_ERROR_CODES.staleVersion) : repoFail(UPSELL_ERROR_CODES.notFound);
  },
};
