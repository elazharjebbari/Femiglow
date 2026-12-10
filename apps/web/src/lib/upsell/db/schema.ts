/**
 * Tables Drizzle de l'upsell « 2e kit » (UPS-004).
 *
 * Mêmes colonnes que `drizzle/migrations/0089_upsell_init.sql`, qui fait foi :
 * les contraintes CHECK (listes fermées, bornes, paires) ne vivent que dans la
 * migration ; les listes fermées côté code sont celles de `contracts.ts`.
 *
 * Les colonnes ajoutées aux tables existantes (`orders`, `order_items`,
 * `chat_lead`) sont déclarées dans leurs fichiers d'origine.
 *
 * Aucune clé étrangère entre une table existante et une table `upsell_*`,
 * dans aucun sens (revue indépendante, constat I1) : `media_id`,
 * `chat_lead_id`, `order_id`, `created_by` et `updated_by` sont de simples
 * colonnes, comme `orders.upsell_arm_id` et `order_items.upsell_offer_id`.
 * L'intégrité est tenue par le code (image vérifiée à l'écriture et à la
 * publication, offre vendue non supprimable, bras lu sur l'affectation). Un
 * `TRUNCATE … CASCADE` d'un côté ne peut donc pas vider l'autre. Ce fichier
 * n'importe plus aucune table existante.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

import {
  UPSELL_ARM_STATUSES,
  UPSELL_DECISION_KINDS,
  UPSELL_DEVICES,
  UPSELL_EXPERIMENT_STATUSES,
  UPSELL_LOCALES,
  UPSELL_OFFER_STATUSES,
  UPSELL_OFFER_TYPES,
  UPSELL_PLACEMENTS,
  UPSELL_PRESENTATION_STATUSES,
  UPSELL_STRATEGIES,
  UPSELL_TEMPLATES,
  type UpsellContent,
  type UpsellEligibility,
  type UpsellOfferLine,
  type UpsellStyle,
} from '@/lib/upsell/contracts';

const at = (name: string) => timestamp(name, { withTimezone: true });

/** Une seule ligne (`id = 'default'`) : interrupteur de l'admin et réglages par défaut. */
export const upsellSettings = pgTable('upsell_settings', {
  id: text('id').primaryKey().default('default'),
  enabled: boolean('enabled').notNull().default(false),
  holdoutDefaultPct: integer('holdout_default_pct').notNull().default(10),
  guardrailDropBp: integer('guardrail_drop_bp').notNull().default(150),
  updatedAt: at('updated_at').notNull().defaultNow(),
  updatedBy: text('updated_by'),
});

/** « Quoi et combien » : lignes ajoutées, prix, libellé CRM. */
export const upsellOffer = pgTable(
  'upsell_offer',
  {
    id: text('id').primaryKey(), // uof_…
    key: text('key').notNull(),
    name: text('name').notNull(),
    type: text('type', { enum: UPSELL_OFFER_TYPES }).notNull(),
    status: text('status', { enum: UPSELL_OFFER_STATUSES }).notNull().default('draft'),
    /** Lignes rangées : sans `priceQuote` (le devis est posé au rendu de la page). */
    lines: jsonb('lines').$type<UpsellOfferLine[]>().notNull().default([]),
    /** Forme rangée : une clé absente veut dire « pas de condition ». */
    eligibility: jsonb('eligibility').$type<Partial<UpsellEligibility>>().notNull().default({}),
    crmLabel: text('crm_label').notNull(),
    maxPerOrder: integer('max_per_order').notNull().default(1),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
    createdBy: text('created_by'),
  },
  (t) => ({
    keyUniq: uniqueIndex('upsell_offer_key_uniq').on(t.key),
    statusIdx: index('upsell_offer_status_idx').on(t.status, t.updatedAt.desc()),
  }),
);

/** « Comment c'est montré » : gabarit, textes par langue, style, image. */
export const upsellPresentation = pgTable(
  'upsell_presentation',
  {
    id: text('id').primaryKey(), // upr_…
    offerId: text('offer_id')
      .notNull()
      .references(() => upsellOffer.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    template: text('template', { enum: UPSELL_TEMPLATES }).notNull(),
    placement: text('placement', { enum: UPSELL_PLACEMENTS }).notNull().default('step2_inline'),
    content: jsonb('content').$type<UpsellContent>().notNull().default({}),
    /** `{}` tant que le brouillon n'a pas de style. */
    style: jsonb('style').$type<Partial<UpsellStyle>>().notNull().default({}),
    mediaId: text('media_id'),
    status: text('status', { enum: UPSELL_PRESENTATION_STATUSES }).notNull().default('draft'),
    version: integer('version').notNull().default(1),
    sourcePresentationId: text('source_presentation_id').references((): AnyPgColumn => upsellPresentation.id, {
      onDelete: 'set null',
    }),
    publishedAt: at('published_at'),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
    createdBy: text('created_by'),
  },
  (t) => ({
    offerIdx: index('upsell_presentation_offer_idx').on(t.offerId, t.status),
    mediaIdx: index('upsell_presentation_media_idx')
      .on(t.mediaId)
      .where(sql`${t.mediaId} IS NOT NULL`),
  }),
);

/** Mise en concurrence de présentations. */
export const upsellExperiment = pgTable(
  'upsell_experiment',
  {
    id: text('id').primaryKey(), // uex_…
    key: text('key').notNull(),
    name: text('name').notNull(),
    status: text('status', { enum: UPSELL_EXPERIMENT_STATUSES }).notNull().default('draft'),
    placement: text('placement', { enum: UPSELL_PLACEMENTS }).notNull().default('step2_inline'),
    strategy: text('strategy', { enum: UPSELL_STRATEGIES }).notNull().default('fixed'),
    /** Brut : à lire par le schéma strict de la stratégie (`UPSELL_STRATEGY_CONFIG_SCHEMAS`). */
    strategyConfig: jsonb('strategy_config').$type<Record<string, unknown>>().notNull().default({}),
    holdoutPct: integer('holdout_pct').notNull().default(10),
    autoSwitch: boolean('auto_switch').notNull().default(false),
    minDays: integer('min_days').notNull().default(7),
    minPerArm: integer('min_per_arm').notNull().default(400),
    startedAt: at('started_at'),
    endedAt: at('ended_at'),
    winnerArmId: text('winner_arm_id').references((): AnyPgColumn => upsellArm.id, { onDelete: 'set null' }),
    weightsUpdatedAt: at('weights_updated_at'),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
    createdBy: text('created_by'),
  },
  (t) => ({
    keyUniq: uniqueIndex('upsell_experiment_key_uniq').on(t.key),
    // Une seule expérience en cours par emplacement (règle UNE-SEULE).
    runningUniq: uniqueIndex('upsell_experiment_running_uniq')
      .on(t.placement)
      .where(sql`${t.status} = 'running'`),
    statusIdx: index('upsell_experiment_status_idx').on(t.status, t.startedAt.desc()),
  }),
);

/** Un bras d'une expérience, témoin compris. */
export const upsellArm = pgTable(
  'upsell_arm',
  {
    id: text('id').primaryKey(), // uar_…
    experimentId: text('experiment_id')
      .notNull()
      .references((): AnyPgColumn => upsellExperiment.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    label: text('label').notNull(),
    isControl: boolean('is_control').notNull().default(false),
    /** Nul pour le témoin, renseigné pour les autres (CHECK de la migration). */
    presentationId: text('presentation_id').references(() => upsellPresentation.id, { onDelete: 'restrict' }),
    baseWeightBp: integer('base_weight_bp').notNull(),
    weightBp: integer('weight_bp').notNull(),
    status: text('status', { enum: UPSELL_ARM_STATUSES }).notNull().default('active'),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    experimentKeyUniq: uniqueIndex('upsell_arm_experiment_key_uniq').on(t.experimentId, t.key),
    // Un seul témoin par expérience.
    controlUniq: uniqueIndex('upsell_arm_control_uniq')
      .on(t.experimentId)
      .where(sql`${t.isControl}`),
    presentationIdx: index('upsell_arm_presentation_idx')
      .on(t.presentationId)
      .where(sql`${t.presentationId} IS NOT NULL`),
  }),
);

/** Une ligne par fiche entrée à l'étape 2 et par expérience : cœur de la mesure (D06). */
export const upsellAssignment = pgTable(
  'upsell_assignment',
  {
    id: text('id').primaryKey(), // uas_…
    experimentId: text('experiment_id')
      .notNull()
      .references(() => upsellExperiment.id, { onDelete: 'restrict' }),
    armId: text('arm_id')
      .notNull()
      .references(() => upsellArm.id, { onDelete: 'restrict' }),
    chatLeadId: text('chat_lead_id').notNull(),
    anonymousId: text('anonymous_id'),
    locale: text('locale', { enum: UPSELL_LOCALES }).notNull(),
    device: text('device', { enum: UPSELL_DEVICES }),
    assignedAt: at('assigned_at').notNull().defaultNow(),
    exposedAt: at('exposed_at'),
    selectedAt: at('selected_at'),
    unselectedAt: at('unselected_at'),
    selectedFinal: boolean('selected_final').notNull().default(false),
    /** `order_id` et `order_net_cents` : nuls ensemble ou remplis ensemble (CHECK). Simple colonne : pas de clé vers `orders` (I1). */
    orderId: text('order_id'),
    orderNetCents: integer('order_net_cents'),
    upsellCents: integer('upsell_cents').notNull().default(0),
    /** Bras imposé pour la recette (AR21) : exclu de toutes les statistiques. */
    forced: boolean('forced').notNull().default(false),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    // Une fiche garde son bras : la première écriture gagne (ON CONFLICT DO NOTHING).
    leadExperimentUniq: uniqueIndex('upsell_assignment_lead_experiment_uniq').on(t.chatLeadId, t.experimentId),
    experimentArmIdx: index('upsell_assignment_experiment_arm_idx').on(t.experimentId, t.armId, t.assignedAt),
    assignedAtIdx: index('upsell_assignment_assigned_at_idx').on(t.assignedAt),
    orderIdx: index('upsell_assignment_order_idx')
      .on(t.orderId)
      .where(sql`${t.orderId} IS NOT NULL`),
    anonymousIdx: index('upsell_assignment_anonymous_idx')
      .on(t.anonymousId)
      .where(sql`${t.anonymousId} IS NOT NULL`),
  }),
);

/** Journal des décisions, humaines et automatiques. */
export const upsellDecisionLog = pgTable(
  'upsell_decision_log',
  {
    id: text('id').primaryKey(), // udl_…
    experimentId: text('experiment_id')
      .notNull()
      .references(() => upsellExperiment.id, { onDelete: 'cascade' }),
    at: at('at').notNull().defaultNow(),
    kind: text('kind', { enum: UPSELL_DECISION_KINDS }).notNull(),
    detail: jsonb('detail').$type<Record<string, unknown>>().notNull().default({}),
    /** Identifiant d'admin ou `system`. Pas de clé étrangère : le journal survit au compte. */
    actor: text('actor').notNull().default('system'),
  },
  (t) => ({
    experimentIdx: index('upsell_decision_log_experiment_idx').on(t.experimentId, t.at.desc()),
  }),
);

export type UpsellSettingsRow = typeof upsellSettings.$inferSelect;
export type UpsellOfferRow = typeof upsellOffer.$inferSelect;
export type UpsellOfferInsert = typeof upsellOffer.$inferInsert;
export type UpsellPresentationRow = typeof upsellPresentation.$inferSelect;
export type UpsellPresentationInsert = typeof upsellPresentation.$inferInsert;
export type UpsellExperimentRow = typeof upsellExperiment.$inferSelect;
export type UpsellExperimentInsert = typeof upsellExperiment.$inferInsert;
export type UpsellArmRow = typeof upsellArm.$inferSelect;
export type UpsellArmInsert = typeof upsellArm.$inferInsert;
export type UpsellAssignmentRow = typeof upsellAssignment.$inferSelect;
export type UpsellAssignmentInsert = typeof upsellAssignment.$inferInsert;
export type UpsellDecisionLogRow = typeof upsellDecisionLog.$inferSelect;
export type UpsellDecisionLogInsert = typeof upsellDecisionLog.$inferInsert;

/** Les sept tables, dans l'ordre de création (pour les bancs de test et les purges). */
export const UPSELL_TABLES = [
  upsellSettings,
  upsellOffer,
  upsellPresentation,
  upsellExperiment,
  upsellArm,
  upsellAssignment,
  upsellDecisionLog,
] as const;
