/**
 * Dépôt des présentations de l'upsell (`upsell_presentation`) : brouillon,
 * publication, version + 1, figée une fois publiée (UPS-020).
 *
 * Référentiel > `versions_de_presentation` : une présentation publiée ne se
 * modifie plus (F8). La « modifier » crée une nouvelle ligne en brouillon,
 * `version + 1`, liée à la précédente par `source_presentation_id`.
 *
 * Les contrôles de conformité du contenu ne sont pas faits ici : c'est la route
 * de publication qui appelle `content-lint` avant `publish`.
 */
import { and, desc, eq } from 'drizzle-orm';

import {
  UPSELL_ERROR_CODES,
  upsellContentSchema,
  upsellStyleSchema,
  type UpsellContent,
  type UpsellPlacement,
  type UpsellPresentationStatus,
  type UpsellStyle,
  type UpsellTemplate,
} from '@/lib/upsell/contracts';
import {
  upsellArm,
  upsellExperiment,
  upsellOffer,
  upsellPresentation,
  type UpsellPresentationRow,
} from '@/lib/upsell/db/schema';

import { createUpsellId, servedArmCondition, type UpsellVersionedWrite } from './offers';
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

export interface UpsellPresentationCreateInput {
  offerId: string;
  name: string;
  template: UpsellTemplate;
  placement?: UpsellPlacement;
  content?: UpsellContent;
  /** `{}` tant que le brouillon n'a pas de style. */
  style?: Partial<UpsellStyle>;
  mediaId?: string | null;
}

export type UpsellPresentationPatch = Partial<UpsellPresentationCreateInput>;

async function findPresentation(executor: UpsellExecutor, id: string): Promise<UpsellPresentationRow | null> {
  const rows = await executor.select().from(upsellPresentation).where(eq(upsellPresentation.id, id)).limit(1);
  return rows[0] ?? null;
}

async function offerExists(executor: UpsellExecutor, offerId: string): Promise<boolean> {
  const rows = await executor.select({ id: upsellOffer.id }).from(upsellOffer).where(eq(upsellOffer.id, offerId)).limit(1);
  return rows.length > 0;
}

async function hasArm(executor: UpsellExecutor, presentationId: string): Promise<boolean> {
  const rows = await executor.select({ id: upsellArm.id }).from(upsellArm).where(eq(upsellArm.presentationId, presentationId)).limit(1);
  return rows.length > 0;
}

async function isPresentationServed(executor: UpsellExecutor, presentationId: string): Promise<boolean> {
  const rows = await executor
    .select({ id: upsellArm.id })
    .from(upsellArm)
    .innerJoin(upsellExperiment, eq(upsellExperiment.id, upsellArm.experimentId))
    .where(and(eq(upsellArm.presentationId, presentationId), servedArmCondition()))
    .limit(1);
  return rows.length > 0;
}

/** Un brouillon peut porter un style incomplet ; ce qui est fourni doit sortir des listes fermées. */
function parseStyle(style: Partial<UpsellStyle>): Partial<UpsellStyle> {
  return upsellStyleSchema.partial().parse(style);
}

async function staleOrMissing(executor: UpsellExecutor, id: string) {
  return (await findPresentation(executor, id))
    ? repoFail(UPSELL_ERROR_CODES.staleVersion)
    : repoFail(UPSELL_ERROR_CODES.notFound);
}

async function insertDraft(
  executor: UpsellExecutor,
  values: {
    offerId: string;
    name: string;
    template: UpsellTemplate;
    placement: UpsellPlacement;
    content: UpsellContent;
    style: Partial<UpsellStyle>;
    mediaId: string | null;
    version: number;
    sourcePresentationId: string | null;
  },
  context: UpsellWriteContext,
): Promise<UpsellPresentationRow> {
  const rows = await executor
    .insert(upsellPresentation)
    .values({
      id: createUpsellId('presentation'),
      ...values,
      status: 'draft',
      publishedAt: null,
      createdAt: context.now,
      updatedAt: context.now,
      createdBy: context.actorId ?? null,
    })
    .returning();
  const [row] = rows;
  if (!row) throw new Error('[upsell] présentation non créée.');
  return row;
}

export const upsellPresentationsRepo = {
  async getById(id: string, executor: UpsellExecutor = requireUpsellDb()): Promise<UpsellPresentationRow | null> {
    return findPresentation(executor, id);
  },

  async list(
    filter: { offerId?: string; status?: UpsellPresentationStatus } = {},
    executor: UpsellExecutor = requireUpsellDb(),
  ): Promise<UpsellPresentationRow[]> {
    return executor
      .select()
      .from(upsellPresentation)
      .where(
        and(
          filter.offerId ? eq(upsellPresentation.offerId, filter.offerId) : undefined,
          filter.status ? eq(upsellPresentation.status, filter.status) : undefined,
        ),
      )
      .orderBy(desc(upsellPresentation.updatedAt), upsellPresentation.id);
  },

  /** Les versions issues de celle-ci (lignée lue par `source_presentation_id`). */
  async listDerived(id: string, executor: UpsellExecutor = requireUpsellDb()): Promise<UpsellPresentationRow[]> {
    return executor
      .select()
      .from(upsellPresentation)
      .where(eq(upsellPresentation.sourcePresentationId, id))
      .orderBy(upsellPresentation.version, upsellPresentation.createdAt);
  },

  /** Vrai si un bras d'une expérience servie vise la présentation. */
  async isServed(id: string, executor: UpsellExecutor = requireUpsellDb()): Promise<boolean> {
    return isPresentationServed(executor, id);
  },

  /** Crée un brouillon, version 1. Offre inconnue : `upsell_not_found`. */
  async createDraft(input: UpsellPresentationCreateInput, context: UpsellWriteContext): Promise<UpsellRepoResult<UpsellPresentationRow>> {
    const conn = requireUpsellDb();
    if (!(await offerExists(conn, input.offerId))) return repoFail(UPSELL_ERROR_CODES.notFound, { object: 'offer' });
    const row = await insertDraft(
      conn,
      {
        offerId: input.offerId,
        name: input.name,
        template: input.template,
        placement: input.placement ?? 'step2_inline',
        content: upsellContentSchema.parse(input.content ?? {}),
        style: parseStyle(input.style ?? {}),
        mediaId: input.mediaId ?? null,
        version: 1,
        sourcePresentationId: null,
      },
      context,
    );
    return repoOk(row);
  },

  /**
   * Modifie un brouillon. Publiée ou archivée : `upsell_presentation_frozen`
   * (passer par `createNextVersion`). Version périmée : `upsell_stale_version`.
   */
  async updateDraft(id: string, patch: UpsellPresentationPatch, options: UpsellVersionedWrite): Promise<UpsellRepoResult<UpsellPresentationRow>> {
    const conn = requireUpsellDb();
    return conn.transaction(async (tx) => {
      const current = await findPresentation(tx, id);
      if (!current) return repoFail(UPSELL_ERROR_CODES.notFound);
      if (current.status !== 'draft') return repoFail(UPSELL_ERROR_CODES.presentationFrozen, { status: current.status });
      if (patch.offerId !== undefined && patch.offerId !== current.offerId && !(await offerExists(tx, patch.offerId))) {
        return repoFail(UPSELL_ERROR_CODES.notFound, { object: 'offer' });
      }
      const rows = await tx
        .update(upsellPresentation)
        .set({
          ...(patch.offerId !== undefined ? { offerId: patch.offerId } : {}),
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.template !== undefined ? { template: patch.template } : {}),
          ...(patch.placement !== undefined ? { placement: patch.placement } : {}),
          ...(patch.content !== undefined ? { content: upsellContentSchema.parse(patch.content) } : {}),
          ...(patch.style !== undefined ? { style: parseStyle(patch.style) } : {}),
          ...(patch.mediaId !== undefined ? { mediaId: patch.mediaId } : {}),
          updatedAt: nextVersion(upsellPresentation.updatedAt, options.now),
        })
        .where(
          and(
            eq(upsellPresentation.id, id),
            eq(upsellPresentation.status, 'draft'),
            options.expectedUpdatedAt ? sameVersion(upsellPresentation.updatedAt, options.expectedUpdatedAt) : undefined,
          ),
        )
        .returning();
      const [row] = rows;
      return row ? repoOk(row) : staleOrMissing(tx, id);
    });
  },

  /**
   * Publie un brouillon : `status = 'published'`, `published_at`. Déjà publiée :
   * `upsell_presentation_frozen` ; archivée : `upsell_bad_transition`.
   */
  async publish(id: string, options: UpsellVersionedWrite): Promise<UpsellRepoResult<UpsellPresentationRow>> {
    const conn = requireUpsellDb();
    return conn.transaction(async (tx) => {
      const current = await findPresentation(tx, id);
      if (!current) return repoFail(UPSELL_ERROR_CODES.notFound);
      if (current.status === 'published') return repoFail(UPSELL_ERROR_CODES.presentationFrozen, { status: current.status });
      if (current.status !== 'draft') return repoFail(UPSELL_ERROR_CODES.badTransition, { from: current.status, action: 'publish' });
      const rows = await tx
        .update(upsellPresentation)
        .set({ status: 'published', publishedAt: options.now, updatedAt: nextVersion(upsellPresentation.updatedAt, options.now) })
        .where(
          and(
            eq(upsellPresentation.id, id),
            eq(upsellPresentation.status, 'draft'),
            options.expectedUpdatedAt ? sameVersion(upsellPresentation.updatedAt, options.expectedUpdatedAt) : undefined,
          ),
        )
        .returning();
      const [row] = rows;
      return row ? repoOk(row) : staleOrMissing(tx, id);
    });
  },

  /**
   * « Modifier » une présentation publiée : nouvelle ligne en brouillon, mêmes
   * offre, nom, gabarit, contenu, style et média, `version + 1`,
   * `source_presentation_id` = la version d'origine. L'ancienne reste publiée et
   * continue de servir ses bras. Un brouillon se modifie sur place :
   * `upsell_bad_transition`.
   */
  async createNextVersion(id: string, context: UpsellWriteContext): Promise<UpsellRepoResult<UpsellPresentationRow>> {
    const conn = requireUpsellDb();
    return conn.transaction(async (tx) => {
      const source = await findPresentation(tx, id);
      if (!source) return repoFail(UPSELL_ERROR_CODES.notFound);
      if (source.status === 'draft') return repoFail(UPSELL_ERROR_CODES.badTransition, { from: source.status, action: 'new_version' });
      const row = await insertDraft(
        tx,
        {
          offerId: source.offerId,
          name: source.name,
          template: source.template,
          placement: source.placement,
          content: source.content,
          style: source.style,
          mediaId: source.mediaId,
          version: source.version + 1,
          sourcePresentationId: source.id,
        },
        context,
      );
      return repoOk(row);
    });
  },

  /**
   * « Dupliquer en variante » : brouillon indépendant, version 1, qui garde sa
   * source dans `source_presentation_id`. Une autre offre peut être choisie.
   */
  async duplicate(
    id: string,
    input: { name: string; offerId?: string },
    context: UpsellWriteContext,
  ): Promise<UpsellRepoResult<UpsellPresentationRow>> {
    const conn = requireUpsellDb();
    return conn.transaction(async (tx) => {
      const source = await findPresentation(tx, id);
      if (!source) return repoFail(UPSELL_ERROR_CODES.notFound);
      const offerId = input.offerId ?? source.offerId;
      if (offerId !== source.offerId && !(await offerExists(tx, offerId))) {
        return repoFail(UPSELL_ERROR_CODES.notFound, { object: 'offer' });
      }
      const row = await insertDraft(
        tx,
        {
          offerId,
          name: input.name,
          template: source.template,
          placement: source.placement,
          content: source.content,
          style: source.style,
          mediaId: source.mediaId,
          version: 1,
          sourcePresentationId: source.id,
        },
        context,
      );
      return repoOk(row);
    });
  },

  /** Archive. Visée par un bras d'une expérience servie : `upsell_presentation_in_use`. */
  async archive(id: string, options: UpsellVersionedWrite): Promise<UpsellRepoResult<UpsellPresentationRow>> {
    const conn = requireUpsellDb();
    return conn.transaction(async (tx) => {
      const current = await findPresentation(tx, id);
      if (!current) return repoFail(UPSELL_ERROR_CODES.notFound);
      if (await isPresentationServed(tx, id)) return repoFail(UPSELL_ERROR_CODES.presentationInUse, { reason: 'served' });
      const rows = await tx
        .update(upsellPresentation)
        .set({ status: 'archived', updatedAt: nextVersion(upsellPresentation.updatedAt, options.now) })
        .where(
          and(
            eq(upsellPresentation.id, id),
            options.expectedUpdatedAt ? sameVersion(upsellPresentation.updatedAt, options.expectedUpdatedAt) : undefined,
          ),
        )
        .returning();
      const [row] = rows;
      return row ? repoOk(row) : staleOrMissing(tx, id);
    });
  },

  /** Supprime une présentation qu'aucun bras ne vise ; sinon `upsell_presentation_in_use`. */
  async delete(id: string): Promise<UpsellRepoResult<{ id: string }>> {
    const conn = requireUpsellDb();
    return conn.transaction(async (tx) => {
      const current = await findPresentation(tx, id);
      if (!current) return repoFail(UPSELL_ERROR_CODES.notFound);
      if (await hasArm(tx, id)) return repoFail(UPSELL_ERROR_CODES.presentationInUse, { reason: 'arm' });
      await tx.delete(upsellPresentation).where(eq(upsellPresentation.id, id));
      return repoOk({ id });
    });
  },
};
