/**
 * Outils communs aux routes `/api/admin/upsell/*` (lot 2, voie D).
 *
 * Une route d'admin de l'upsell fait toujours, dans cet ordre :
 *   1. `guardUpsellRoute(request, action, route)` : la garde `requireUpsell`
 *      D'ABORD (401 sans session, 403 `upsell_forbidden` sans le droit), puis le
 *      contrôle de même origine des routes d'admin du projet (`requireSameOrigin`) ;
 *   2. lecture du corps (`readJsonBody`) et validation par schéma (`parseInput`) ;
 *   3. appel du dépôt ; un refus métier devient une réponse nommée
 *      (`upsellRepoFailure`) ;
 *   4. ligne d'audit sur toute écriture (`auditUpsell`) ;
 *   5. `upsellRouteError` dans le `catch` : jamais de message interne ni de
 *      secret dans une réponse.
 *
 * Forme d'une erreur : `{ error: { code, message, details? } }`, comme le reste
 * du projet, avec en `code` le code `upsell_*` de `contracts.ts`.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z, ZodError, type ZodTypeAny } from 'zod';

import type { RbacAction } from '@/lib/admin-config/types';
import { logAuditEvent } from '@/lib/audit/log-event';
import type { AdminSession } from '@/lib/auth/session';
import { HttpError } from '@/lib/errors/http-error';
import { requireSameOrigin } from '@/lib/legal/csrf';
import { media, productVariants, products } from '@/lib/db/schema';
import { logger } from '@/lib/logging/logger';
import { requireUpsell } from '@/lib/upsell/admin/guard';
import {
  UPSELL_ADMIN_ERROR_CODES,
  UPSELL_ADMIN_ERROR_HTTP_STATUS,
  UPSELL_ADMIN_ROUTE_LOG,
  UPSELL_ERROR_CODES,
  UPSELL_ERROR_HTTP_STATUS,
  UPSELL_LOG,
  UPSELL_LOCALES,
  UPSELL_OFFER_STATUSES,
  UPSELL_OFFER_TYPES,
  UPSELL_PLACEMENTS,
  UPSELL_PRICE_CASES,
  UPSELL_STRATEGIES,
  UPSELL_TEMPLATES,
  upsellArmKeySchema,
  upsellContentSchema,
  upsellEligibilitySchema,
  upsellKeySchema,
  upsellOfferLinesSchema,
  upsellStyleSchema,
  type UpsellAdminErrorCode,
  type UpsellErrorCode,
  type UpsellExperimentStatus,
} from '@/lib/upsell/contracts';
import { upsellDecisionLogRepo } from '@/lib/upsell/db/repos/decision-log';
import { servedArmCondition } from '@/lib/upsell/db/repos/offers';
import { upsellPresentationsRepo } from '@/lib/upsell/db/repos/presentations';
import { upsellArm, upsellExperiment, upsellPresentation } from '@/lib/upsell/db/schema';
import {
  isUniqueViolation,
  requireUpsellDb,
  UpsellDbUnavailableError,
  type UpsellExecutor,
  type UpsellRepoResult,
} from '@/lib/upsell/db/repos/settings';

/** Codes des routes d'admin qui ne sont pas des codes `upsell_*` : ceux du projet. */
export const UPSELL_ROUTE_GENERIC_CODES = {
  invalidJson: 'invalid_input',
  validationFailed: 'validation_failed',
  unavailable: 'service_unavailable',
  internal: 'internal_error',
} as const;

type AnyUpsellCode = UpsellErrorCode | UpsellAdminErrorCode;

const DEFAULT_MESSAGES: Readonly<Record<AnyUpsellCode, string>> = {
  upsell_unavailable: 'Le 2e kit n\'est plus disponible.',
  upsell_forbidden: 'Votre rôle ne permet pas cette action.',
  upsell_not_found: 'Objet introuvable.',
  upsell_stale_version: 'L\'objet a changé depuis sa lecture.',
  upsell_presentation_frozen: 'Une présentation publiée ne se modifie plus.',
  upsell_offer_in_use: 'L\'offre est en service.',
  upsell_presentation_in_use: 'La présentation est visée par un bras.',
  upsell_experiment_conflict: 'Une autre expérience est en cours sur l\'emplacement.',
  upsell_bad_transition: 'Action impossible dans l\'état actuel.',
  upsell_content_lint_failed: 'Des règles bloquantes sont en échec.',
  upsell_experiment_invalid: 'L\'expérience ne respecte pas les règles de lancement.',
  upsell_key_taken: 'Cette clé est déjà prise.',
};

function statusOf(code: AnyUpsellCode): number {
  if (code === UPSELL_ADMIN_ERROR_CODES.keyTaken) return UPSELL_ADMIN_ERROR_HTTP_STATUS[code];
  return UPSELL_ERROR_HTTP_STATUS[code];
}

function errorBody(code: string, message: string, details?: unknown) {
  return details === undefined ? { error: { code, message } } : { error: { code, message, details } };
}

/** Réponse d'erreur avec un code `upsell_*` ; le code HTTP vient de `contracts.ts`. */
export function upsellFail(code: AnyUpsellCode, details?: unknown, message?: string): NextResponse {
  return NextResponse.json(errorBody(code, message ?? DEFAULT_MESSAGES[code], details), { status: statusOf(code) });
}

/** 422 `validation_failed` : corps refusé par le schéma, ou règle d'éditeur en échec. */
export function upsellValidationFail(details: unknown, message = 'Corps invalide.'): NextResponse {
  return NextResponse.json(errorBody(UPSELL_ROUTE_GENERIC_CODES.validationFailed, message, details), { status: 422 });
}

/** Contexte d'un refus, pour les journaux : jamais de donnée personnelle. */
export interface UpsellRouteContext {
  route: string;
  resourceId?: string | null;
  actorId?: string | null;
}

/**
 * Réponse d'un refus métier rendu par un dépôt, avec le journal prévu par
 * roles.md §4 (`upsell.admin.stale`, `…experiment.conflict`, `…experiment.invalid`).
 */
export function upsellRepoFailure(failure: Extract<UpsellRepoResult<never>, { ok: false }>, context: UpsellRouteContext): NextResponse {
  const fields = { route: context.route, resource_id: context.resourceId ?? null, actor_id: context.actorId ?? null };
  if (failure.code === UPSELL_ERROR_CODES.staleVersion) logger.warn(UPSELL_LOG.adminStale, fields);
  if (failure.code === UPSELL_ERROR_CODES.experimentConflict) logger.warn(UPSELL_LOG.adminExperimentConflict, { ...fields, details: failure.details ?? null });
  if (failure.code === UPSELL_ERROR_CODES.experimentInvalid) logger.warn(UPSELL_LOG.adminExperimentInvalid, { ...fields, details: failure.details ?? null });
  return upsellFail(failure.code, failure.details);
}

/** 409 `upsell_key_taken` si l'erreur est la violation de l'index unique de clé nommé ; nul sinon (CO-16). */
export function upsellKeyTakenResponse(error: unknown, indexName: string, key: string | undefined): NextResponse | null {
  if (!isUniqueViolation(error, indexName)) return null;
  return upsellFail(UPSELL_ADMIN_ERROR_CODES.keyTaken, key === undefined ? undefined : { key });
}

/** Erreur de validation levée par `parseInput`. */
export class UpsellInputError extends Error {
  readonly issues: unknown;
  constructor(issues: unknown) {
    super('Corps invalide.');
    this.name = 'UpsellInputError';
    this.issues = issues;
  }
}

/** Corps JSON de la requête. Illisible : `HttpError('invalid_input')` (400). */
export async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new HttpError('invalid_input', 'JSON invalide.');
  }
}

/** Corps JSON facultatif : un corps vide vaut `{}` (actions sans paramètre). */
export async function readOptionalJsonBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.trim() === '') return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError('invalid_input', 'JSON invalide.');
  }
}

/** Valide par schéma. Refus : `UpsellInputError`, rendue en 422 `validation_failed` par `upsellRouteError`. */
export function parseInput<S extends ZodTypeAny>(schema: S, raw: unknown): z.infer<S> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new UpsellInputError(parsed.error.issues);
  return parsed.data as z.infer<S>;
}

/**
 * Garde d'une route : `requireUpsell(action)` EN PREMIER, puis le contrôle de
 * même origine (sans effet sur GET). Rend la session.
 */
export async function guardUpsellRoute(request: Request, action: RbacAction, route: string): Promise<AdminSession> {
  const session = await requireUpsell(action, route);
  requireSameOrigin(request);
  return session;
}

/** Ligne de `audit_events` d'une écriture de l'atelier (roles.md §6). */
export async function auditUpsell(
  session: AdminSession,
  action: string,
  resourceType: 'upsell_offer' | 'upsell_presentation' | 'upsell_experiment' | 'upsell_settings',
  resourceId: string,
  meta: Record<string, unknown> = {},
): Promise<void> {
  await logAuditEvent({ action, actorId: session.adminId, resourceType, resourceId, meta });
}

/** Champs changés entre deux états d'un objet : `{ champ: { before, after } }`. */
export function changedFields<T extends Record<string, unknown>>(
  before: T,
  after: T,
  fields: readonly (keyof T & string)[],
): Record<string, { before: unknown; after: unknown }> {
  const out: Record<string, { before: unknown; after: unknown }> = {};
  for (const field of fields) {
    if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) out[field] = { before: before[field], after: after[field] };
  }
  return out;
}

/** `expectedUpdatedAt` du corps (chaîne ISO) en date ; absent : `undefined`. */
export function toExpectedDate(value: string | undefined): Date | undefined {
  return value === undefined ? undefined : new Date(value);
}

/**
 * Réponse du `catch` d'une route. Ne rend jamais le message d'une erreur
 * inattendue : il part au journal, la réponse dit « Erreur interne ».
 */
export function upsellRouteError(error: unknown, route: string): NextResponse {
  if (error instanceof HttpError) {
    const details: unknown = error.details;
    const named =
      typeof details === 'object' && details !== null && typeof (details as { code?: unknown }).code === 'string'
        ? (details as { code: string }).code
        : null;
    if (named === UPSELL_ERROR_CODES.forbidden) return upsellFail(UPSELL_ERROR_CODES.forbidden, details);
    return NextResponse.json(errorBody(error.code, error.message), { status: error.status });
  }
  if (error instanceof UpsellInputError) return upsellValidationFail(error.issues);
  if (error instanceof ZodError) return upsellValidationFail(error.issues);
  if (error instanceof UpsellDbUnavailableError) {
    return NextResponse.json(errorBody(UPSELL_ROUTE_GENERIC_CODES.unavailable, 'Base de données indisponible.'), { status: 503 });
  }
  logger.error(UPSELL_ADMIN_ROUTE_LOG.failed, { route, message: error instanceof Error ? error.message : String(error) });
  return NextResponse.json(errorBody(UPSELL_ROUTE_GENERIC_CODES.internal, 'Erreur interne'), { status: 500 });
}

// ─────────────────────────────────────────────────────────────────────────────
// Lectures communes : qui sert quoi, règles d'éditeur de l'offre
// ─────────────────────────────────────────────────────────────────────────────

/** Bras d'une expérience servie (`running`, `paused`, ou `completed` de poids non nul) qui vise l'objet. */
export interface UpsellServingExperiment {
  experimentId: string;
  key: string;
  name: string;
  status: UpsellExperimentStatus;
  armKey: string;
}

/** Les expériences servies qui utilisent une offre (par ses présentations) ou une présentation. */
export async function findServingExperiments(
  target: { offerId: string } | { presentationId: string },
  executor: UpsellExecutor = requireUpsellDb(),
): Promise<UpsellServingExperiment[]> {
  const scope = 'offerId' in target ? eq(upsellPresentation.offerId, target.offerId) : eq(upsellPresentation.id, target.presentationId);
  return executor
    .select({
      experimentId: upsellExperiment.id,
      key: upsellExperiment.key,
      name: upsellExperiment.name,
      status: upsellExperiment.status,
      armKey: upsellArm.key,
    })
    .from(upsellPresentation)
    .innerJoin(upsellArm, eq(upsellArm.presentationId, upsellPresentation.id))
    .innerJoin(upsellExperiment, eq(upsellExperiment.id, upsellArm.experimentId))
    .where(and(scope, servedArmCondition()))
    .orderBy(upsellExperiment.id, upsellArm.key);
}

/**
 * Ligne `manual` au journal des décisions de chaque expérience lancée touchée
 * par une écriture d'admin faite hors de l'expérience (offre servie modifiée,
 * réglages changés) — roles.md §6.
 */
export async function logManualOnExperiments(
  experimentIds: readonly string[],
  detail: Record<string, unknown>,
  actor: string,
  now: Date,
): Promise<void> {
  for (const experimentId of new Set(experimentIds)) {
    await upsellDecisionLogRepo.append({ experimentId, kind: 'manual', detail, actor, at: now });
  }
}

const normalizeLabel = (value: string): string => value.trim().replace(/\s+/gu, ' ').toLocaleLowerCase('fr');

/** Identifiants des règles d'éditeur de l'offre (regles.yaml > offre, 10-crm-abandon DC4). */
export const UPSELL_OFFER_EDITOR_RULES = { crmLabel: 'DC4', skuExists: 'SKU-EXISTE' } as const;

/**
 * Règles d'éditeur d'une offre lues en base :
 *   - `DC4` : le libellé CRM ne peut pas être le titre du produit principal (le
 *     dédoublonnage des noms ferait disparaître le 2e kit de la carte Trello) ;
 *   - `SKU-EXISTE` (à l'activation seulement) : chaque ligne vise une variante
 *     existante d'un produit publié.
 */
export async function checkOfferEditorRules(
  offer: { crmLabel: string; lines: readonly { sku: string }[]; mainSkus: readonly string[] },
  options: { requireSkus: boolean },
  executor: UpsellExecutor = requireUpsellDb(),
): Promise<Array<{ rule: string; message: string; sku?: string }>> {
  const lineSkus = [...new Set(offer.lines.map((line) => line.sku))];
  const skus = [...new Set([...lineSkus, ...offer.mainSkus])];
  if (skus.length === 0) return [];
  const rows = await executor
    .select({ sku: productVariants.sku, title: products.title, status: products.status })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(inArray(productVariants.sku, skus));

  const issues: Array<{ rule: string; message: string; sku?: string }> = [];
  const label = normalizeLabel(offer.crmLabel);
  if (rows.some((row) => normalizeLabel(row.title) === label)) {
    issues.push({ rule: UPSELL_OFFER_EDITOR_RULES.crmLabel, message: 'Le libellé CRM ne peut pas être le titre du produit principal.' });
  }
  if (options.requireSkus) {
    for (const sku of lineSkus) {
      if (!rows.some((row) => row.sku === sku && row.status === 'published')) {
        issues.push({ rule: UPSELL_OFFER_EDITOR_RULES.skuExists, message: 'La variante choisie n\'existe plus ou n\'est plus active.', sku });
      }
    }
  }
  return issues;
}

// ─────────────────────────────────────────────────────────────────────────────
// Schémas d'entrée des routes (stricts : une clé inconnue est refusée)
// ─────────────────────────────────────────────────────────────────────────────

const upsellObjectId = z.string().min(8).max(60);
/** `updatedAt` lu avant l'écriture, en ISO. */
const expectedUpdatedAt = z.string().datetime({ offset: true });

const offerShape = {
  key: upsellKeySchema,
  name: z.string().trim().min(1).max(60),
  type: z.enum(UPSELL_OFFER_TYPES),
  lines: upsellOfferLinesSchema,
  eligibility: upsellEligibilitySchema,
  crmLabel: z.string().trim().min(1).max(60),
  maxPerOrder: z.number().int().min(1).max(5),
};

export const upsellOfferCreateSchema = z
  .object({ ...offerShape, eligibility: offerShape.eligibility.optional(), maxPerOrder: offerShape.maxPerOrder.optional() })
  .strict();

/** « Dupliquer » une offre : un brouillon neuf, sous une autre clé. */
export const upsellOfferDuplicateSchema = z
  .object({ duplicateFrom: upsellObjectId, key: upsellKeySchema, name: offerShape.name.optional() })
  .strict();

export const upsellOfferPatchSchema = z
  .object({
    ...offerShape,
    status: z.enum(UPSELL_OFFER_STATUSES),
    expectedUpdatedAt,
  })
  .partial()
  .strict()
  .refine((patch) => Object.keys(patch).some((key) => key !== 'expectedUpdatedAt'), { message: 'Aucun champ à modifier.' });

export const upsellSettingsPatchSchema = z
  .object({
    enabled: z.boolean(),
    holdoutDefaultPct: z.number().int().min(5).max(50),
    guardrailDropBp: z.number().int().min(50).max(500),
    expectedUpdatedAt,
  })
  .partial()
  .strict()
  .refine((patch) => Object.keys(patch).some((key) => key !== 'expectedUpdatedAt'), { message: 'Aucun champ à modifier.' });

/** Vrai si l'image existe dans la médiathèque (table `media`, AR18). */
export async function mediaExists(mediaId: string, executor: UpsellExecutor = requireUpsellDb()): Promise<boolean> {
  const rows = await executor.select({ id: media.id }).from(media).where(eq(media.id, mediaId)).limit(1);
  return rows.length > 0;
}

const presentationShape = {
  offerId: upsellObjectId,
  name: z.string().trim().min(1).max(80),
  template: z.enum(UPSELL_TEMPLATES),
  placement: z.enum(UPSELL_PLACEMENTS),
  content: upsellContentSchema,
  /** Un brouillon peut porter un style incomplet ; la publication contrôle (`D1-style`). */
  style: upsellStyleSchema.partial().strict(),
  mediaId: z.string().min(1).max(120).nullable(),
};

export const upsellPresentationCreateSchema = z
  .object({
    offerId: presentationShape.offerId,
    name: presentationShape.name,
    template: presentationShape.template,
    placement: presentationShape.placement.optional(),
    content: presentationShape.content.optional(),
    style: presentationShape.style.optional(),
    mediaId: presentationShape.mediaId.optional(),
  })
  .strict();

/** Dupliquer en variante ; avec `asNewVersion`, version suivante d'une présentation publiée. */
export const upsellPresentationDuplicateSchema = z
  .object({
    duplicateFrom: upsellObjectId,
    asNewVersion: z.boolean().optional(),
    name: presentationShape.name.optional(),
    offerId: presentationShape.offerId.optional(),
  })
  .strict()
  .refine((input) => input.asNewVersion !== true || (input.name === undefined && input.offerId === undefined), {
    message: 'Une nouvelle version garde le nom et l\'offre de sa source.',
  });

export const upsellPresentationPatchSchema = z
  .object({ ...presentationShape, status: z.literal('archived'), expectedUpdatedAt })
  .partial()
  .strict()
  .refine((patch) => Object.keys(patch).some((key) => key !== 'expectedUpdatedAt'), { message: 'Aucun champ à modifier.' });

export const upsellVersionedBodySchema = z.object({ expectedUpdatedAt: expectedUpdatedAt.optional() }).strict();

/** Aperçu : une présentation rangée (`presentationId`), ou un contenu en cours de saisie (`template` requis). */
export const upsellPreviewSchema = z
  .object({
    presentationId: upsellObjectId.optional(),
    template: presentationShape.template.optional(),
    content: presentationShape.content.optional(),
    style: presentationShape.style.optional(),
    offerId: upsellObjectId.optional(),
    locale: z.enum(UPSELL_LOCALES).optional(),
    priceCase: z.enum(UPSELL_PRICE_CASES).optional(),
  })
  .strict()
  .refine((input) => input.presentationId !== undefined || input.template !== undefined, {
    message: 'presentationId ou template requis.',
  });

// ─────────────────────────────────────────────────────────────────────────────
// Expériences
// ─────────────────────────────────────────────────────────────────────────────

/** Liste fermée des actions de pilotage (`POST …/experiments/[id]/{action}`). */
export const UPSELL_EXPERIMENT_ROUTE_ACTIONS = ['start', 'pause', 'resume', 'stop', 'declare-winner', 'rollback'] as const;
export type UpsellExperimentRouteAction = (typeof UPSELL_EXPERIMENT_ROUTE_ACTIONS)[number];

export function isUpsellExperimentRouteAction(value: string): value is UpsellExperimentRouteAction {
  return (UPSELL_EXPERIMENT_ROUTE_ACTIONS as readonly string[]).includes(value);
}

const EXPERIMENT_KEY_ALIASES: Readonly<Record<string, string>> = {
  auto_switch: 'autoSwitch',
  holdout_pct: 'holdoutPct',
  min_days: 'minDays',
  min_per_arm: 'minPerArm',
  strategy_config: 'strategyConfig',
};
const ARM_KEY_ALIASES: Readonly<Record<string, string>> = {
  is_control: 'isControl',
  base_weight_bp: 'baseWeightBp',
  presentation_id: 'presentationId',
};

function renameKeys(value: unknown, aliases: Readonly<Record<string, string>>): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    const alias = aliases[key];
    // Les deux écritures d'un même champ dans un même corps : laissées telles quelles, le schéma strict refuse.
    out[alias !== undefined && !(alias in value) ? alias : key] = entry;
  }
  return out;
}

/**
 * Accepte le corps d'une expérience écrit comme `09-experimentation/premier-test.yaml`
 * (`auto_switch`, `holdout_pct`, `arms[].is_control`, `arms[].base_weight_bp`…) :
 * les clés connues sont ramenées à l'écriture du code. Rien d'autre n'est touché.
 */
export function normalizeExperimentBody(raw: unknown): unknown {
  const body = renameKeys(raw, EXPERIMENT_KEY_ALIASES);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return body;
  const arms = (body as { arms?: unknown }).arms;
  return Array.isArray(arms) ? { ...body, arms: arms.map((arm) => renameKeys(arm, ARM_KEY_ALIASES)) } : body;
}

const armInputSchema = z
  .object({
    key: upsellArmKeySchema,
    label: z.string().trim().min(1).max(120),
    isControl: z.boolean(),
    /** Identifiant `upr_…`, ou nul pour le témoin. */
    presentationId: upsellObjectId.nullable().optional(),
    /** Écriture de premier-test.yaml : la présentation désignée par son identifiant ou par son nom ; nul pour le témoin. */
    presentation: z.string().trim().min(1).max(80).nullable().optional(),
    baseWeightBp: z.number().int().min(0).max(10000),
  })
  .strict()
  .refine((arm) => !(arm.presentationId != null && arm.presentation != null), { message: 'presentationId ou presentation, pas les deux.' });
export type UpsellArmInput = z.infer<typeof armInputSchema>;

const experimentShape = {
  key: upsellKeySchema,
  name: z.string().trim().min(1).max(120),
  placement: z.enum(UPSELL_PLACEMENTS),
  strategy: z.enum(UPSELL_STRATEGIES),
  strategyConfig: z.record(z.unknown()),
  holdoutPct: z.number().int().min(5).max(50),
  autoSwitch: z.boolean(),
  /** 7 jours pleins au moins (AR02). */
  minDays: z.number().int().min(7).max(365),
  /** 400 fiches mûres au moins par bras (AR02). */
  minPerArm: z.number().int().min(400).max(1_000_000),
  /** Le témoin et 1 à 5 bras d'encadré. */
  arms: z.array(armInputSchema).max(6),
};

export const upsellExperimentCreateSchema = z
  .object({
    key: experimentShape.key,
    name: experimentShape.name,
    placement: experimentShape.placement.optional(),
    strategy: experimentShape.strategy.optional(),
    strategyConfig: experimentShape.strategyConfig.optional(),
    holdoutPct: experimentShape.holdoutPct.optional(),
    autoSwitch: experimentShape.autoSwitch.optional(),
    minDays: experimentShape.minDays.optional(),
    minPerArm: experimentShape.minPerArm.optional(),
    arms: experimentShape.arms,
  })
  .strict();

const armStatusSchema = z
  .object({ armId: upsellObjectId, status: z.enum(['active', 'paused']), reason: z.string().trim().min(1).max(500).optional() })
  .strict();

const deliveryCheckSchema = z
  .object({
    deliveredTwoKitsPct: z.number().min(0).max(100),
    deliveredOneKitPct: z.number().min(0).max(100),
    removedAtCall: z.number().int().min(0),
    verdict: z.enum(['confirm', 'rollback']),
    note: z.string().trim().max(1000).optional(),
  })
  .strict();

/**
 * Brouillon : tout champ de l'expérience (droit `write`). Expérience lancée :
 * `armStatus` (pause ou reprise d'un bras) ou `deliveryCheck` (clôture du rappel
 * livraison), seuls dans le corps (droit `publish`).
 */
export const upsellExperimentPatchSchema = z
  .object({ ...experimentShape, armStatus: armStatusSchema, deliveryCheck: deliveryCheckSchema, expectedUpdatedAt })
  .partial()
  .strict()
  .superRefine((patch, ctx) => {
    const keys = Object.keys(patch).filter((key) => key !== 'expectedUpdatedAt');
    if (keys.length === 0) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Aucun champ à modifier.' });
    const steering = keys.filter((key) => key === 'armStatus' || key === 'deliveryCheck');
    if (steering.length > 0 && keys.length > 1) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [steering[0] ?? 'armStatus'], message: 'Un geste de pilotage s\'envoie seul.' });
    }
  });

export const upsellExperimentActionSchema = z
  .object({
    expectedUpdatedAt: expectedUpdatedAt.optional(),
    /** `declare-winner` : le bras retenu. */
    armId: upsellObjectId.optional(),
    reason: z.string().trim().min(1).max(500).optional(),
    /** `declare-winner` avant les seuils : décision « en connaissance de cause ». */
    beforeThresholds: z.boolean().optional(),
  })
  .strict();

/**
 * Remplace `presentation` (identifiant ou nom) par `presentationId`. Un nom
 * désigne la présentation publiée de version la plus haute qui le porte, à
 * défaut la version la plus haute. Rend les références introuvables.
 */
export async function resolveArmPresentations(
  arms: readonly UpsellArmInput[],
): Promise<{ arms: Array<{ key: string; label: string; isControl: boolean; presentationId: string | null; baseWeightBp: number }>; unknown: string[] }> {
  const references = arms.flatMap((arm) => (arm.presentation != null ? [arm.presentation] : []));
  const all = references.length > 0 ? await upsellPresentationsRepo.list() : [];
  const unknown: string[] = [];
  const resolved = arms.map((arm) => {
    let presentationId = arm.presentationId ?? null;
    if (arm.presentation != null) {
      const reference = arm.presentation;
      const candidates = all
        .filter((row) => row.id === reference || row.name === reference)
        .sort((a, b) => Number(b.status === 'published') - Number(a.status === 'published') || b.version - a.version);
      const [match] = candidates;
      if (match) presentationId = match.id;
      else unknown.push(reference);
    }
    return { key: arm.key, label: arm.label, isControl: arm.isControl, presentationId, baseWeightBp: arm.baseWeightBp };
  });
  return { arms: resolved, unknown };
}
