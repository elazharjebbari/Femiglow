/**
 * Dépôt des affectations (`upsell_assignment`) et de l'état de l'upsell sur la
 * fiche (`chat_lead.upsell_state`, `cart_snapshot`) — UPS-022.
 *
 * Une ligne par fiche et par expérience (D06), témoin compris. Règles tenues par
 * les requêtes elles-mêmes, en une seule instruction chacune :
 *   - la première écriture gagne (`ON CONFLICT DO NOTHING`) : deux appels
 *     simultanés donnent la même ligne ;
 *   - `exposed_at` et `selected_at` ne sont jamais écrasées ;
 *   - `unselected_at` suit la dernière décoche ;
 *   - `order_id` et `order_net_cents` s'écrivent ensemble, une seule fois ;
 *     `selected_final` est alors figé sur ce que la commande contient ;
 *   - une fiche qui a commandé est figée (`purchased_at`, `order_id`).
 *
 * Le dépôt ne tire pas le bras et ne compose pas le panier : il range ce que le
 * service (`assignment.ts`) et la route lui donnent.
 */
import { and, desc, eq, isNull, sql } from 'drizzle-orm';

import { chatLead } from '@/lib/chat/db/schema';
import type { UpsellDevice, UpsellLeadState, UpsellLocale } from '@/lib/upsell/contracts';
import { upsellAssignment, type UpsellAssignmentRow } from '@/lib/upsell/db/schema';

import { createUpsellId } from './offers';
import { requireUpsellDb, sqlTimestamp, type UpsellExecutor } from './settings';

/** Panier de la fiche, tel que `chat_lead.cart_snapshot` le range. */
export type UpsellLeadCartSnapshot = NonNullable<(typeof chatLead.$inferInsert)['cartSnapshot']>;

export interface UpsellAssignmentInput {
  experimentId: string;
  armId: string;
  chatLeadId: string;
  /** Graine retenue pour le tirage (`fg_aid`, identifiant anonyme, ou identifiant de la fiche). */
  anonymousId: string | null;
  locale: UpsellLocale;
  device: UpsellDevice | null;
  now: Date;
}

export interface UpsellAssignmentWriteResult {
  assignment: UpsellAssignmentRow;
  /** Vrai si CET appel a créé la ligne ; faux si elle existait (ou qu'un appel simultané a gagné). */
  created: boolean;
}

/** Ce que la route lit de la fiche avant d'écrire. Aucune donnée personnelle. */
export interface UpsellLeadSnapshot {
  id: string;
  purchasedAt: Date | null;
  cartSnapshot: UpsellLeadCartSnapshot | null;
  cartTotalCents: number | null;
  upsellState: UpsellLeadState | null;
}

export interface UpsellLeadStateWrite {
  upsellState: UpsellLeadState;
  /** Panier recomposé (lignes principales + ligne d'upsell si cochée) ; absent = panier inchangé. */
  cart?: { snapshot: UpsellLeadCartSnapshot; totalCents: number };
  now: Date;
}

export interface UpsellOrderLink {
  orderId: string;
  /** Total commandé HORS livraison, remise déduite, 2e kit compris. */
  orderNetCents: number;
  /** Montant de la ligne d'upsell dans la commande ; 0 sinon. */
  upsellCents: number;
  now: Date;
}

async function findByLeadAndExperiment(executor: UpsellExecutor, chatLeadId: string, experimentId: string): Promise<UpsellAssignmentRow | null> {
  const rows = await executor
    .select()
    .from(upsellAssignment)
    .where(and(eq(upsellAssignment.chatLeadId, chatLeadId), eq(upsellAssignment.experimentId, experimentId)))
    .limit(1);
  return rows[0] ?? null;
}

export const upsellAssignmentsRepo = {
  async getById(id: string, executor: UpsellExecutor = requireUpsellDb()): Promise<UpsellAssignmentRow | null> {
    const rows = await executor.select().from(upsellAssignment).where(eq(upsellAssignment.id, id)).limit(1);
    return rows[0] ?? null;
  },

  async getByLeadAndExperiment(
    chatLeadId: string,
    experimentId: string,
    executor: UpsellExecutor = requireUpsellDb(),
  ): Promise<UpsellAssignmentRow | null> {
    return findByLeadAndExperiment(executor, chatLeadId, experimentId);
  },

  /** Toutes les affectations d'une fiche, la plus récente d'abord. */
  async listByLead(chatLeadId: string, executor: UpsellExecutor = requireUpsellDb()): Promise<UpsellAssignmentRow[]> {
    return executor
      .select()
      .from(upsellAssignment)
      .where(eq(upsellAssignment.chatLeadId, chatLeadId))
      .orderBy(desc(upsellAssignment.assignedAt), upsellAssignment.id);
  },

  /**
   * La plus ancienne affectation NON forcée de cette graine dans l'expérience
   * (moteur.md §3, étape 8 : la même visiteuse avec une nouvelle fiche reprend
   * son bras). Nul si la graine n'a jamais été vue.
   */
  async findBySeed(experimentId: string, anonymousId: string, executor: UpsellExecutor = requireUpsellDb()): Promise<UpsellAssignmentRow | null> {
    const rows = await executor
      .select()
      .from(upsellAssignment)
      .where(
        and(eq(upsellAssignment.experimentId, experimentId), eq(upsellAssignment.anonymousId, anonymousId), eq(upsellAssignment.forced, false)),
      )
      .orderBy(upsellAssignment.assignedAt, upsellAssignment.id)
      .limit(1);
    return rows[0] ?? null;
  },

  /**
   * Affecte la fiche au bras, sauf si elle l'est déjà : la première écriture
   * gagne et la ligne existante est rendue telle quelle (bras compris).
   */
  async insertIfAbsent(input: UpsellAssignmentInput): Promise<UpsellAssignmentWriteResult> {
    const conn = requireUpsellDb();
    const inserted = await conn
      .insert(upsellAssignment)
      .values({
        id: createUpsellId('assignment'),
        experimentId: input.experimentId,
        armId: input.armId,
        chatLeadId: input.chatLeadId,
        anonymousId: input.anonymousId,
        locale: input.locale,
        device: input.device,
        assignedAt: input.now,
        updatedAt: input.now,
        forced: false,
      })
      .onConflictDoNothing({ target: [upsellAssignment.chatLeadId, upsellAssignment.experimentId] })
      .returning();
    const [created] = inserted;
    if (created) return { assignment: created, created: true };
    const existing = await findByLeadAndExperiment(conn, input.chatLeadId, input.experimentId);
    if (!existing) throw new Error('[upsell] affectation introuvable après un conflit d\'insertion.');
    return { assignment: existing, created: false };
  },

  /**
   * Bras imposé pour la recette (AR21, lien de recette signé : revue I3) : écrit
   * la ligne de la fiche avec ce bras et `forced = true`. Une ligne forcée est
   * exclue de toutes les statistiques.
   *
   * Un forçage ne réécrit JAMAIS le bras d'une fiche déjà affectée par tirage
   * (`forced = false`) : la ligne existante est rendue telle quelle. Seule une
   * ligne déjà forcée (une fiche de recette) peut changer de bras, tant qu'elle
   * n'a pas commandé.
   */
  async upsertForced(input: UpsellAssignmentInput): Promise<UpsellAssignmentWriteResult> {
    const conn = requireUpsellDb();
    const id = createUpsellId('assignment');
    const written = await conn
      .insert(upsellAssignment)
      .values({
        id,
        experimentId: input.experimentId,
        armId: input.armId,
        chatLeadId: input.chatLeadId,
        anonymousId: input.anonymousId,
        locale: input.locale,
        device: input.device,
        assignedAt: input.now,
        updatedAt: input.now,
        forced: true,
      })
      .onConflictDoUpdate({
        target: [upsellAssignment.chatLeadId, upsellAssignment.experimentId],
        set: { armId: input.armId, forced: true, updatedAt: input.now },
        setWhere: and(isNull(upsellAssignment.orderId), eq(upsellAssignment.forced, true)),
      })
      .returning();
    const [row] = written;
    if (row) return { assignment: row, created: row.id === id };
    const existing = await findByLeadAndExperiment(conn, input.chatLeadId, input.experimentId);
    if (!existing) throw new Error('[upsell] affectation forcée introuvable après un conflit d\'insertion.');
    return { assignment: existing, created: false };
  },

  /**
   * Enregistre l'exposition et l'état de la case (action `state` de la route).
   *   - `exposed_at`  : posée à la première exposition, jamais écrasée ;
   *   - `selected_at` : posée à la première coche, jamais écrasée ;
   *   - `unselected_at` : à chaque passage de cochée à décochée ;
   *   - `selected_final` : état courant de la case.
   * Rend nul si la fiche n'a pas d'affectation dans l'expérience ou si sa
   * commande est déjà liée (ligne figée).
   */
  async recordState(
    chatLeadId: string,
    experimentId: string,
    state: { exposed: boolean; selected: boolean; now: Date },
  ): Promise<UpsellAssignmentRow | null> {
    const conn = requireUpsellDb();
    const now = sqlTimestamp(state.now);
    const rows = await conn
      .update(upsellAssignment)
      .set({
        ...(state.exposed ? { exposedAt: sql`COALESCE(${upsellAssignment.exposedAt}, ${now})` } : {}),
        ...(state.selected
          ? { selectedAt: sql`COALESCE(${upsellAssignment.selectedAt}, ${now})` }
          : { unselectedAt: sql`CASE WHEN ${upsellAssignment.selectedFinal} THEN ${now} ELSE ${upsellAssignment.unselectedAt} END` }),
        selectedFinal: state.selected,
        updatedAt: state.now,
      })
      .where(
        and(eq(upsellAssignment.chatLeadId, chatLeadId), eq(upsellAssignment.experimentId, experimentId), isNull(upsellAssignment.orderId)),
      )
      .returning();
    return rows[0] ?? null;
  },

  /**
   * Lie la commande à l'affectation de la fiche (route de commande, après la
   * commande ; non bloquant). `order_id` et `order_net_cents` sont écrits
   * ensemble ; `selected_final` est figé sur ce que la commande contient
   * (`upsellCents > 0`) ; si la commande porte un 2e kit que le navigateur n'a
   * jamais réussi à signaler, `selected_at` est posée.
   * La première commande gagne : une ligne déjà liée n'est pas réécrite. Rend
   * la ligne liée à CETTE commande, ou nul (pas d'affectation, ou autre commande).
   */
  async linkOrder(chatLeadId: string, experimentId: string, link: UpsellOrderLink): Promise<UpsellAssignmentRow | null> {
    const conn = requireUpsellDb();
    const now = sqlTimestamp(link.now);
    const hasUpsell = link.upsellCents > 0;
    const rows = await conn
      .update(upsellAssignment)
      .set({
        orderId: link.orderId,
        orderNetCents: link.orderNetCents,
        upsellCents: link.upsellCents,
        selectedFinal: hasUpsell,
        ...(hasUpsell
          ? { selectedAt: sql`COALESCE(${upsellAssignment.selectedAt}, ${now})` }
          : { unselectedAt: sql`CASE WHEN ${upsellAssignment.selectedFinal} THEN ${now} ELSE ${upsellAssignment.unselectedAt} END` }),
        updatedAt: link.now,
      })
      .where(
        and(eq(upsellAssignment.chatLeadId, chatLeadId), eq(upsellAssignment.experimentId, experimentId), isNull(upsellAssignment.orderId)),
      )
      .returning();
    const [linked] = rows;
    if (linked) return linked;
    const existing = await findByLeadAndExperiment(conn, chatLeadId, experimentId);
    return existing && existing.orderId === link.orderId ? existing : null;
  },

  /** Ce que la route lit de la fiche : état de commande, panier, état de l'upsell. */
  async getLead(chatLeadId: string, executor: UpsellExecutor = requireUpsellDb()): Promise<UpsellLeadSnapshot | null> {
    const rows = await executor
      .select({
        id: chatLead.id,
        purchasedAt: chatLead.purchasedAt,
        cartSnapshot: chatLead.cartSnapshot,
        cartTotalCents: chatLead.cartTotalCents,
        upsellState: chatLead.upsellState,
      })
      .from(chatLead)
      .where(eq(chatLead.id, chatLeadId))
      .limit(1);
    return rows[0] ?? null;
  },

  /**
   * Une seule écriture sur la fiche (10-crm-abandon/abandon.md §2, étape 5) :
   * `upsell_state`, et le panier recomposé s'il est fourni (`cart_snapshot`,
   * `cart_total_cents`). `last_touched_step` n'est pas modifié. Une fiche qui a
   * commandé est figée : rend faux, rien n'est écrit.
   */
  async writeLeadState(chatLeadId: string, write: UpsellLeadStateWrite): Promise<boolean> {
    const conn = requireUpsellDb();
    const rows = await conn
      .update(chatLead)
      .set({
        upsellState: write.upsellState,
        ...(write.cart ? { cartSnapshot: write.cart.snapshot, cartTotalCents: write.cart.totalCents } : {}),
        updatedAt: write.now,
      })
      .where(and(eq(chatLead.id, chatLeadId), isNull(chatLead.purchasedAt)))
      .returning();
    return rows.length > 0;
  },
};
