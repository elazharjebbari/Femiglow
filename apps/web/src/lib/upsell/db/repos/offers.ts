/**
 * Dépôt des offres de l'upsell (`upsell_offer`) : créer, lire, modifier,
 * changer d'état, supprimer ; refus quand l'offre est en service (UPS-020).
 *
 * « En service » = une présentation de l'offre est le bras d'une expérience
 * `running` ou `paused`, ou d'une expérience `completed` encore servie (bras de
 * poids non nul, AR05).
 *
 * Décision CO-04 : en `compareAtSource = main_net`, le prix de référence n'est
 * pas stocké (il est calculé : prix net du kit payé). Le dépôt range donc
 * `compareAtUnitPriceCents = null` pour ces lignes.
 */
import { and, desc, eq, gt, inArray, or, type SQL } from 'drizzle-orm';

import { orderItems } from '@/lib/db/schema';
import {
  UPSELL_ERROR_CODES,
  UPSELL_ID_PREFIXES,
  upsellEligibilitySchema,
  upsellOfferLinesSchema,
  type UpsellEligibility,
  type UpsellOfferLine,
  type UpsellOfferStatus,
  type UpsellOfferType,
} from '@/lib/upsell/contracts';
import {
  upsellArm,
  upsellExperiment,
  upsellOffer,
  upsellPresentation,
  type UpsellOfferRow,
} from '@/lib/upsell/db/schema';
import { createId } from '@/lib/ids';

import {
  nextVersion,
  repoFail,
  repoOk,
  requireUpsellDb,
  sameVersion,
  type UpsellExecutor,
  type UpsellRepoResult,
  type UpsellWriteContext,
} from './settings';

/** Identifiant préfixé (`uof_…`), comme le reste du projet. */
export function createUpsellId(kind: keyof typeof UPSELL_ID_PREFIXES): string {
  return createId(UPSELL_ID_PREFIXES[kind].replace(/_$/u, ''));
}

/**
 * Condition SQL « ce bras est servi » — à utiliser dans une requête qui joint
 * `upsell_arm` et `upsell_experiment`.
 */
export function servedArmCondition(): SQL | undefined {
  return or(
    inArray(upsellExperiment.status, ['running', 'paused']),
    and(eq(upsellExperiment.status, 'completed'), gt(upsellArm.weightBp, 0)),
  );
}

/**
 * Lignes telles qu'elles sont rangées : validées, sans devis signé (il est posé
 * au rendu de la page), sans prix de référence figé en `main_net` (CO-04).
 * Lève une `ZodError` si la forme est invalide : la route valide avant.
 */
export function normalizeOfferLines(lines: readonly UpsellOfferLine[]): UpsellOfferLine[] {
  return upsellOfferLinesSchema.parse(lines).map((line) => {
    const stored: UpsellOfferLine = {
      sku: line.sku,
      quantity: line.quantity,
      unitPriceCents: line.unitPriceCents,
      unitPriceWithCodeCents: line.unitPriceWithCodeCents,
      compareAtUnitPriceCents: line.compareAtSource === 'main_net' ? null : line.compareAtUnitPriceCents,
      compareAtSource: line.compareAtSource,
    };
    if (line.variantId !== undefined) stored.variantId = line.variantId;
    return stored;
  });
}

export interface UpsellOfferCreateInput {
  key: string;
  name: string;
  type: UpsellOfferType;
  lines: readonly UpsellOfferLine[];
  eligibility?: Partial<UpsellEligibility>;
  crmLabel: string;
  maxPerOrder?: number;
}

export type UpsellOfferPatch = Partial<UpsellOfferCreateInput>;

export interface UpsellVersionedWrite extends UpsellWriteContext {
  /** `updatedAt` lu avant l'écriture ; un écart rend `upsell_stale_version`. */
  expectedUpdatedAt?: Date;
}

async function findOffer(executor: UpsellExecutor, id: string): Promise<UpsellOfferRow | null> {
  const rows = await executor.select().from(upsellOffer).where(eq(upsellOffer.id, id)).limit(1);
  return rows[0] ?? null;
}

async function isOfferServed(executor: UpsellExecutor, offerId: string): Promise<boolean> {
  const rows = await executor
    .select({ id: upsellArm.id })
    .from(upsellPresentation)
    .innerJoin(upsellArm, eq(upsellArm.presentationId, upsellPresentation.id))
    .innerJoin(upsellExperiment, eq(upsellExperiment.id, upsellArm.experimentId))
    .where(and(eq(upsellPresentation.offerId, offerId), servedArmCondition()))
    .limit(1);
  return rows.length > 0;
}

async function hasPresentation(executor: UpsellExecutor, offerId: string): Promise<boolean> {
  const rows = await executor
    .select({ id: upsellPresentation.id })
    .from(upsellPresentation)
    .where(eq(upsellPresentation.offerId, offerId))
    .limit(1);
  return rows.length > 0;
}

async function hasOrderLine(executor: UpsellExecutor, offerId: string): Promise<boolean> {
  const rows = await executor
    .select({ id: orderItems.id })
    .from(orderItems)
    .where(eq(orderItems.upsellOfferId, offerId))
    .limit(1);
  return rows.length > 0;
}

/** Le refus de version : la ligne existe-t-elle encore ? */
async function staleOrMissing(executor: UpsellExecutor, id: string) {
  return (await findOffer(executor, id)) ? repoFail(UPSELL_ERROR_CODES.staleVersion) : repoFail(UPSELL_ERROR_CODES.notFound);
}

export const upsellOffersRepo = {
  async getById(id: string, executor: UpsellExecutor = requireUpsellDb()): Promise<UpsellOfferRow | null> {
    return findOffer(executor, id);
  },

  async getByKey(key: string, executor: UpsellExecutor = requireUpsellDb()): Promise<UpsellOfferRow | null> {
    const rows = await executor.select().from(upsellOffer).where(eq(upsellOffer.key, key)).limit(1);
    return rows[0] ?? null;
  },

  async list(filter: { status?: UpsellOfferStatus } = {}, executor: UpsellExecutor = requireUpsellDb()): Promise<UpsellOfferRow[]> {
    return executor
      .select()
      .from(upsellOffer)
      .where(filter.status ? eq(upsellOffer.status, filter.status) : undefined)
      .orderBy(desc(upsellOffer.updatedAt), upsellOffer.id);
  },

  /** Vrai si une présentation de l'offre est le bras d'une expérience servie. */
  async isServed(id: string, executor: UpsellExecutor = requireUpsellDb()): Promise<boolean> {
    return isOfferServed(executor, id);
  },

  /** Crée un brouillon. Une clé déjà prise viole l'index unique : l'erreur remonte. */
  async create(input: UpsellOfferCreateInput, context: UpsellWriteContext): Promise<UpsellOfferRow> {
    const conn = requireUpsellDb();
    const rows = await conn
      .insert(upsellOffer)
      .values({
        id: createUpsellId('offer'),
        key: input.key,
        name: input.name,
        type: input.type,
        status: 'draft',
        lines: normalizeOfferLines(input.lines),
        eligibility: upsellEligibilitySchema.parse(input.eligibility ?? {}),
        crmLabel: input.crmLabel,
        maxPerOrder: input.maxPerOrder ?? 1,
        createdAt: context.now,
        updatedAt: context.now,
        createdBy: context.actorId ?? null,
      })
      .returning();
    const [row] = rows;
    if (!row) throw new Error('[upsell] offre non créée.');
    return row;
  },

  /**
   * Modifie une offre. Refus `upsell_offer_in_use` : changement des lignes (donc
   * du prix) ou du type d'une offre servie ; changement de clé d'une offre déjà
   * vendue (la clé part dans la note du CRM).
   */
  async update(id: string, patch: UpsellOfferPatch, options: UpsellVersionedWrite): Promise<UpsellRepoResult<UpsellOfferRow>> {
    const conn = requireUpsellDb();
    return conn.transaction(async (tx) => {
      const current = await findOffer(tx, id);
      if (!current) return repoFail(UPSELL_ERROR_CODES.notFound);

      const lines = patch.lines ? normalizeOfferLines(patch.lines) : undefined;
      const linesChange = lines !== undefined && JSON.stringify(lines) !== JSON.stringify(normalizeOfferLines(current.lines));
      const typeChange = patch.type !== undefined && patch.type !== current.type;
      if ((linesChange || typeChange) && (await isOfferServed(tx, id))) {
        return repoFail(UPSELL_ERROR_CODES.offerInUse, { reason: 'served' });
      }
      if (patch.key !== undefined && patch.key !== current.key && (await hasOrderLine(tx, id))) {
        return repoFail(UPSELL_ERROR_CODES.offerInUse, { reason: 'sold' });
      }

      const rows = await tx
        .update(upsellOffer)
        .set({
          ...(patch.key !== undefined ? { key: patch.key } : {}),
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.type !== undefined ? { type: patch.type } : {}),
          ...(lines !== undefined ? { lines } : {}),
          ...(patch.eligibility !== undefined ? { eligibility: upsellEligibilitySchema.parse(patch.eligibility) } : {}),
          ...(patch.crmLabel !== undefined ? { crmLabel: patch.crmLabel } : {}),
          ...(patch.maxPerOrder !== undefined ? { maxPerOrder: patch.maxPerOrder } : {}),
          updatedAt: nextVersion(upsellOffer.updatedAt, options.now),
        })
        .where(
          and(eq(upsellOffer.id, id), options.expectedUpdatedAt ? sameVersion(upsellOffer.updatedAt, options.expectedUpdatedAt) : undefined),
        )
        .returning();
      const [row] = rows;
      return row ? repoOk(row) : staleOrMissing(tx, id);
    });
  },

  /**
   * Change l'état (`draft`, `active`, `archived`). Retirer du service une offre
   * servie (l'archiver ou la repasser en brouillon) : `upsell_offer_in_use`.
   */
  async setStatus(id: string, status: UpsellOfferStatus, options: UpsellVersionedWrite): Promise<UpsellRepoResult<UpsellOfferRow>> {
    const conn = requireUpsellDb();
    return conn.transaction(async (tx) => {
      const current = await findOffer(tx, id);
      if (!current) return repoFail(UPSELL_ERROR_CODES.notFound);
      if (status !== 'active' && current.status === 'active' && (await isOfferServed(tx, id))) {
        return repoFail(UPSELL_ERROR_CODES.offerInUse, { reason: 'served' });
      }
      const rows = await tx
        .update(upsellOffer)
        .set({ status, updatedAt: nextVersion(upsellOffer.updatedAt, options.now) })
        .where(
          and(eq(upsellOffer.id, id), options.expectedUpdatedAt ? sameVersion(upsellOffer.updatedAt, options.expectedUpdatedAt) : undefined),
        )
        .returning();
      const [row] = rows;
      return row ? repoOk(row) : staleOrMissing(tx, id);
    });
  },

  /**
   * Supprime une offre jamais utilisée. Visée par une présentation, ou déjà
   * vendue : `upsell_offer_in_use` (elle s'archive, elle ne se supprime pas).
   */
  async delete(id: string): Promise<UpsellRepoResult<{ id: string }>> {
    const conn = requireUpsellDb();
    return conn.transaction(async (tx) => {
      const current = await findOffer(tx, id);
      if (!current) return repoFail(UPSELL_ERROR_CODES.notFound);
      if (await hasPresentation(tx, id)) return repoFail(UPSELL_ERROR_CODES.offerInUse, { reason: 'presentation' });
      if (await hasOrderLine(tx, id)) return repoFail(UPSELL_ERROR_CODES.offerInUse, { reason: 'sold' });
      await tx.delete(upsellOffer).where(eq(upsellOffer.id, id));
      return repoOk({ id });
    });
  },
};
