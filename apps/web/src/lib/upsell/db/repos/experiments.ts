/**
 * Dépôt des expériences et de leurs bras (`upsell_experiment`, `upsell_arm`) :
 * brouillon, transitions d'état, poids, expérience servie sur un emplacement
 * (UPS-021).
 *
 * États (05-back-office/experience-pilotage.md §9, AR05) :
 *   draft ──start──▶ running ──pause──▶ paused ──resume──▶ running
 *   running ──declareWinner──▶ completed (encore servie : gagnant + part témoin)
 *   completed (avec gagnant) ──rollback──▶ running
 *   running | paused | completed encore servie ──stop──▶ completed, poids à 0
 * Toute autre transition : `upsell_bad_transition`. Chaque transition écrit, dans
 * la même transaction, au moins une ligne de `upsell_decision_log`.
 *
 * Le dépôt n'invente aucun poids : ceux d'une bascule sont ceux de
 * regle-arret-bascule.md §2 ; les autres changements (`applyArmChanges`) portent
 * les poids calculés par l'appelant (`decide`, ou la route d'admin).
 */
import { and, desc, eq, gt, inArray, ne, or, sql } from 'drizzle-orm';

import {
  UPSELL_BOUNDS,
  UPSELL_ERROR_CODES,
  UPSELL_STRATEGY_CONFIG_SCHEMAS,
  type UpsellArmStatus,
  type UpsellDecisionKind,
  type UpsellExperimentStatus,
  type UpsellPlacement,
  type UpsellStrategy,
} from '@/lib/upsell/contracts';
import {
  upsellArm,
  upsellExperiment,
  upsellOffer,
  upsellPresentation,
  type UpsellArmRow,
  type UpsellExperimentRow,
} from '@/lib/upsell/db/schema';

import { upsellDecisionLogRepo } from './decision-log';
import { createUpsellId } from './offers';
import {
  isUniqueViolation,
  nextVersion,
  repoFail,
  repoOk,
  requireUpsellDb,
  sameVersion,
  sqlTimestamp,
  type UpsellExecutor,
  type UpsellRepoResult,
  type UpsellTx,
  type UpsellWriteContext,
} from './settings';

const RUNNING_UNIQUE_INDEX = 'upsell_experiment_running_uniq';
const WEIGHT_TOTAL_BP = UPSELL_BOUNDS.weightBp.total;

export interface UpsellExperimentWithArms {
  experiment: UpsellExperimentRow;
  /** Le témoin d'abord, puis les autres par clé croissante (même ordre que le tirage). */
  arms: UpsellArmRow[];
}

export interface UpsellArmDraft {
  key: string;
  label: string;
  isControl: boolean;
  /** Nul pour le témoin, renseigné pour les autres. */
  presentationId: string | null;
  baseWeightBp: number;
}

export interface UpsellExperimentCreateInput {
  key: string;
  name: string;
  placement?: UpsellPlacement;
  strategy?: UpsellStrategy;
  strategyConfig?: Record<string, unknown>;
  holdoutPct?: number;
  autoSwitch?: boolean;
  minDays?: number;
  minPerArm?: number;
  arms: readonly UpsellArmDraft[];
}

export type UpsellExperimentPatch = Partial<UpsellExperimentCreateInput>;

/** Contexte d'une transition : qui, quand, et la version lue. */
export interface UpsellTransitionContext {
  now: Date;
  /** Identifiant d'admin, ou `system:tick` : écrit dans le journal des décisions. */
  actor: string;
  /** `updatedAt` lu avant l'action ; un écart rend `upsell_stale_version`. */
  expectedUpdatedAt?: Date;
  /** Motif saisi (arrêt, annulation, pause). */
  reason?: string;
}

export interface UpsellArmChange {
  armId: string;
  status?: UpsellArmStatus;
  weightBp?: number;
}

type Refusal = Extract<UpsellRepoResult<never>, { ok: false }>;

const sortArms = (arms: readonly UpsellArmRow[]): UpsellArmRow[] =>
  [...arms].sort((a, b) => Number(b.isControl) - Number(a.isControl) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

const weightsByKey = (arms: readonly UpsellArmRow[]): Record<string, number> =>
  Object.fromEntries(sortArms(arms).map((arm) => [arm.key, arm.weightBp]));

const statusesByKey = (arms: readonly UpsellArmRow[]): Record<string, UpsellArmStatus> =>
  Object.fromEntries(sortArms(arms).map((arm) => [arm.key, arm.status]));

async function loadArms(executor: UpsellExecutor, experimentId: string): Promise<UpsellArmRow[]> {
  const rows = await executor.select().from(upsellArm).where(eq(upsellArm.experimentId, experimentId));
  return sortArms(rows);
}

async function load(executor: UpsellExecutor, id: string): Promise<UpsellExperimentWithArms | null> {
  const rows = await executor.select().from(upsellExperiment).where(eq(upsellExperiment.id, id)).limit(1);
  const [experiment] = rows;
  if (!experiment) return null;
  return { experiment, arms: await loadArms(executor, id) };
}

/** Lecture dans une transaction, ligne de l'expérience verrouillée jusqu'à la fin. */
async function loadForUpdate(tx: UpsellTx, id: string): Promise<UpsellExperimentWithArms | null> {
  const rows = await tx.select().from(upsellExperiment).where(eq(upsellExperiment.id, id)).limit(1).for('update');
  const [experiment] = rows;
  if (!experiment) return null;
  return { experiment, arms: await loadArms(tx, id) };
}

function versionRefusal(current: UpsellExperimentRow, expected: Date | undefined): Refusal | null {
  if (!expected) return null;
  return current.updatedAt.getTime() === expected.getTime() ? null : repoFail(UPSELL_ERROR_CODES.staleVersion);
}

function strategyConfigIsValid(strategy: UpsellStrategy, config: Record<string, unknown>): boolean {
  return UPSELL_STRATEGY_CONFIG_SCHEMAS[strategy].safeParse(config).success;
}

/** Ce qu'un brouillon ne peut pas porter, même incomplet : la base le refuserait. */
function draftArmRules(arms: readonly UpsellArmDraft[]): string[] {
  const rules = new Set<string>();
  if (arms.filter((arm) => arm.isControl).length > 1) rules.add('F2-temoin');
  if (arms.some((arm) => arm.isControl !== (arm.presentationId === null))) rules.add('F2-temoin');
  if (new Set(arms.map((arm) => arm.key)).size !== arms.length) rules.add('arm_key_duplicate');
  if (arms.some((arm) => !Number.isInteger(arm.baseWeightBp) || arm.baseWeightBp < 0 || arm.baseWeightBp > WEIGHT_TOTAL_BP)) {
    rules.add('weights_sum');
  }
  return [...rules];
}

/**
 * Règles de lancement (regles.yaml > experience) : un témoin unique de poids ≥
 * part témoin et au moins un encadré (`F2-temoin`), somme des parts à 10 000
 * (`weights_sum`), présentations publiées (`F8-fige`), offres actives
 * (`offer_inactive`), `strategy_config` lisible (`invalid_strategy_config`).
 */
async function startRules(tx: UpsellTx, { experiment, arms }: UpsellExperimentWithArms): Promise<string[]> {
  const rules = new Set<string>();
  const controls = arms.filter((arm) => arm.isControl);
  const offers = arms.filter((arm) => !arm.isControl);
  const [control] = controls;
  if (controls.length !== 1 || offers.length < 1) rules.add('F2-temoin');
  if (control && control.baseWeightBp < experiment.holdoutPct * 100) rules.add('F2-temoin');
  if (arms.reduce((sum, arm) => sum + arm.baseWeightBp, 0) !== WEIGHT_TOTAL_BP) rules.add('weights_sum');
  if (!strategyConfigIsValid(experiment.strategy, experiment.strategyConfig)) rules.add('invalid_strategy_config');

  const presentationIds = offers.flatMap((arm) => (arm.presentationId ? [arm.presentationId] : []));
  if (presentationIds.length > 0) {
    const rows = await tx
      .select({ id: upsellPresentation.id, status: upsellPresentation.status, offerStatus: upsellOffer.status })
      .from(upsellPresentation)
      .innerJoin(upsellOffer, eq(upsellOffer.id, upsellPresentation.offerId))
      .where(inArray(upsellPresentation.id, presentationIds));
    if (rows.length !== new Set(presentationIds).size || rows.some((row) => row.status !== 'published')) rules.add('F8-fige');
    if (rows.some((row) => row.offerStatus !== 'active')) rules.add('offer_inactive');
  }
  return [...rules];
}

function invalid(rules: readonly string[]): Refusal {
  const details: Record<string, unknown> = { rules: [...rules] };
  if (rules.includes('invalid_strategy_config')) details.reason = 'invalid_strategy_config';
  return repoFail(UPSELL_ERROR_CODES.experimentInvalid, details);
}

async function otherRunningOnPlacement(tx: UpsellTx, experiment: UpsellExperimentRow): Promise<string | null> {
  const rows = await tx
    .select({ id: upsellExperiment.id })
    .from(upsellExperiment)
    .where(and(eq(upsellExperiment.placement, experiment.placement), eq(upsellExperiment.status, 'running'), ne(upsellExperiment.id, experiment.id)))
    .limit(1);
  return rows[0]?.id ?? null;
}

async function insertArms(tx: UpsellTx, experimentId: string, arms: readonly UpsellArmDraft[], now: Date): Promise<void> {
  if (arms.length === 0) return;
  await tx.insert(upsellArm).values(
    arms.map((arm) => ({
      id: createUpsellId('arm'),
      experimentId,
      key: arm.key,
      label: arm.label,
      isControl: arm.isControl,
      presentationId: arm.presentationId,
      baseWeightBp: arm.baseWeightBp,
      weightBp: arm.baseWeightBp,
      status: 'active' as const,
      createdAt: now,
      updatedAt: now,
    })),
  );
}

async function writeArm(tx: UpsellTx, armId: string, values: { status?: UpsellArmStatus; weightBp?: number }, now: Date): Promise<void> {
  await tx
    .update(upsellArm)
    .set({ ...values, updatedAt: now })
    .where(eq(upsellArm.id, armId));
}

type ExperimentWrite = Partial<
  Pick<UpsellExperimentRow, 'status' | 'startedAt' | 'endedAt' | 'winnerArmId' | 'weightsUpdatedAt' | 'autoSwitch'>
>;

async function writeExperiment(tx: UpsellTx, id: string, values: ExperimentWrite, now: Date): Promise<void> {
  await tx
    .update(upsellExperiment)
    .set({ ...values, updatedAt: nextVersion(upsellExperiment.updatedAt, now) })
    .where(eq(upsellExperiment.id, id));
}

async function reload(tx: UpsellTx, id: string): Promise<UpsellRepoResult<UpsellExperimentWithArms>> {
  const fresh = await load(tx, id);
  return fresh ? repoOk(fresh) : repoFail(UPSELL_ERROR_CODES.notFound);
}

/**
 * Transition dans une transaction. `mutate` rend un refus, ou nul quand tout est
 * écrit. Une seconde expérience `running` sur l'emplacement, refusée par l'index
 * unique (course entre deux lancements), devient `upsell_experiment_conflict`.
 */
async function transition(
  id: string,
  context: UpsellTransitionContext,
  mutate: (tx: UpsellTx, current: UpsellExperimentWithArms) => Promise<Refusal | null>,
): Promise<UpsellRepoResult<UpsellExperimentWithArms>> {
  const conn = requireUpsellDb();
  try {
    return await conn.transaction(async (tx) => {
      const current = await loadForUpdate(tx, id);
      if (!current) return repoFail(UPSELL_ERROR_CODES.notFound);
      const stale = versionRefusal(current.experiment, context.expectedUpdatedAt);
      if (stale) return stale;
      const refusal = await mutate(tx, current);
      if (refusal) return refusal;
      return reload(tx, id);
    });
  } catch (error) {
    if (isUniqueViolation(error, RUNNING_UNIQUE_INDEX)) return repoFail(UPSELL_ERROR_CODES.experimentConflict);
    throw error;
  }
}

const badTransition = (from: UpsellExperimentStatus, action: string): Refusal =>
  repoFail(UPSELL_ERROR_CODES.badTransition, { from, action });

async function logManual(
  tx: UpsellTx,
  experimentId: string,
  action: string,
  before: UpsellExperimentStatus,
  after: UpsellExperimentStatus,
  context: UpsellTransitionContext,
  extra: Record<string, unknown> = {},
): Promise<void> {
  await upsellDecisionLogRepo.append(
    {
      experimentId,
      kind: 'manual',
      detail: { action, before, after, ...(context.reason !== undefined ? { reason: context.reason } : {}), ...extra },
      actor: context.actor,
      at: context.now,
    },
    tx,
  );
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export const upsellExperimentsRepo = {
  async getById(id: string, executor: UpsellExecutor = requireUpsellDb()): Promise<UpsellExperimentWithArms | null> {
    return load(executor, id);
  },

  async getByKey(key: string, executor: UpsellExecutor = requireUpsellDb()): Promise<UpsellExperimentWithArms | null> {
    const rows = await executor.select({ id: upsellExperiment.id }).from(upsellExperiment).where(eq(upsellExperiment.key, key)).limit(1);
    const [row] = rows;
    return row ? load(executor, row.id) : null;
  },

  async list(
    filter: { status?: UpsellExperimentStatus; placement?: UpsellPlacement } = {},
    executor: UpsellExecutor = requireUpsellDb(),
  ): Promise<UpsellExperimentRow[]> {
    return executor
      .select()
      .from(upsellExperiment)
      .where(
        and(
          filter.status ? eq(upsellExperiment.status, filter.status) : undefined,
          filter.placement ? eq(upsellExperiment.placement, filter.placement) : undefined,
        ),
      )
      .orderBy(desc(upsellExperiment.createdAt), upsellExperiment.id);
  },

  /**
   * L'expérience servie sur un emplacement (AR05) : celle qui est `running` ;
   * sinon la plus récente `completed` dont un bras `winner` a un poids non nul.
   * Une expérience `paused` n'est pas servie.
   */
  async getServed(placement: UpsellPlacement, executor: UpsellExecutor = requireUpsellDb()): Promise<UpsellExperimentWithArms | null> {
    const running = await executor
      .select({ id: upsellExperiment.id })
      .from(upsellExperiment)
      .where(and(eq(upsellExperiment.placement, placement), eq(upsellExperiment.status, 'running')))
      .limit(1);
    const [runningRow] = running;
    if (runningRow) return load(executor, runningRow.id);

    const completed = await executor
      .select({ id: upsellExperiment.id })
      .from(upsellExperiment)
      .innerJoin(upsellArm, eq(upsellArm.experimentId, upsellExperiment.id))
      .where(
        and(
          eq(upsellExperiment.placement, placement),
          eq(upsellExperiment.status, 'completed'),
          eq(upsellArm.status, 'winner'),
          gt(upsellArm.weightBp, 0),
        ),
      )
      .orderBy(sql`${upsellExperiment.endedAt} DESC NULLS LAST`, desc(upsellExperiment.startedAt), upsellExperiment.id)
      .limit(1);
    const [completedRow] = completed;
    return completedRow ? load(executor, completedRow.id) : null;
  },

  /** Les expériences que la tâche planifiée regarde : `running`, et `completed` encore servies. */
  async listTickable(executor: UpsellExecutor = requireUpsellDb()): Promise<UpsellExperimentRow[]> {
    const served = executor
      .select({ id: upsellArm.experimentId })
      .from(upsellArm)
      .where(and(eq(upsellArm.status, 'winner'), gt(upsellArm.weightBp, 0)));
    return executor
      .select()
      .from(upsellExperiment)
      .where(
        or(
          eq(upsellExperiment.status, 'running'),
          and(eq(upsellExperiment.status, 'completed'), inArray(upsellExperiment.id, served)),
        ),
      )
      .orderBy(upsellExperiment.startedAt, upsellExperiment.id);
  },

  /**
   * Réservation horaire de la tâche planifiée (tache-planifiee.md §3) : vrai si
   * ce passage a la main. Atomique : deux appels simultanés, un seul vrai.
   * `updated_at` n'est pas touché : ce n'est pas une modification de l'admin.
   */
  async reserveTick(id: string, now: Date, minIntervalMs: number): Promise<boolean> {
    const conn = requireUpsellDb();
    const threshold = new Date(now.getTime() - minIntervalMs);
    const rows = await conn
      .update(upsellExperiment)
      .set({ weightsUpdatedAt: now })
      .where(
        sql`${upsellExperiment.id} = ${id} AND (${upsellExperiment.weightsUpdatedAt} IS NULL OR ${upsellExperiment.weightsUpdatedAt} < ${sqlTimestamp(threshold)})`,
      )
      .returning();
    return rows.length > 0;
  },

  /**
   * Crée un brouillon et ses bras. Refus `upsell_experiment_invalid` pour ce que
   * la base ne peut pas ranger (deux témoins, témoin avec présentation, clés de
   * bras en double) et pour un `strategy_config` illisible. Une clé d'expérience
   * déjà prise viole l'index unique : l'erreur remonte.
   */
  async createDraft(input: UpsellExperimentCreateInput, context: UpsellWriteContext): Promise<UpsellRepoResult<UpsellExperimentWithArms>> {
    const strategy = input.strategy ?? 'fixed';
    const strategyConfig = input.strategyConfig ?? {};
    const rules = draftArmRules(input.arms);
    if (!strategyConfigIsValid(strategy, strategyConfig)) rules.push('invalid_strategy_config');
    if (rules.length > 0) return invalid(rules);

    const conn = requireUpsellDb();
    return conn.transaction(async (tx) => {
      const id = createUpsellId('experiment');
      await tx.insert(upsellExperiment).values({
        id,
        key: input.key,
        name: input.name,
        status: 'draft',
        placement: input.placement ?? 'step2_inline',
        strategy,
        strategyConfig,
        holdoutPct: input.holdoutPct ?? UPSELL_BOUNDS.holdoutPct.default,
        autoSwitch: input.autoSwitch ?? false,
        minDays: input.minDays ?? UPSELL_BOUNDS.minDays.default,
        minPerArm: input.minPerArm ?? UPSELL_BOUNDS.minPerArm.default,
        createdAt: context.now,
        updatedAt: context.now,
        createdBy: context.actorId ?? null,
      });
      await insertArms(tx, id, input.arms, context.now);
      return reload(tx, id);
    });
  },

  /**
   * Modifie un brouillon ; `arms`, s'il est fourni, remplace tous les bras. Une
   * expérience lancée est verrouillée (stratégie, bras) : `upsell_bad_transition`.
   */
  async updateDraft(
    id: string,
    patch: UpsellExperimentPatch,
    options: UpsellWriteContext & { expectedUpdatedAt?: Date },
  ): Promise<UpsellRepoResult<UpsellExperimentWithArms>> {
    const conn = requireUpsellDb();
    return conn.transaction(async (tx) => {
      const current = await loadForUpdate(tx, id);
      if (!current) return repoFail(UPSELL_ERROR_CODES.notFound);
      if (current.experiment.status !== 'draft') return badTransition(current.experiment.status, 'update');
      const stale = versionRefusal(current.experiment, options.expectedUpdatedAt);
      if (stale) return stale;

      const strategy = patch.strategy ?? current.experiment.strategy;
      const strategyConfig = patch.strategyConfig ?? current.experiment.strategyConfig;
      const rules = patch.arms ? draftArmRules(patch.arms) : [];
      if (!strategyConfigIsValid(strategy, strategyConfig)) rules.push('invalid_strategy_config');
      if (rules.length > 0) return invalid(rules);

      await tx
        .update(upsellExperiment)
        .set({
          ...(patch.key !== undefined ? { key: patch.key } : {}),
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.placement !== undefined ? { placement: patch.placement } : {}),
          ...(patch.strategy !== undefined ? { strategy: patch.strategy } : {}),
          ...(patch.strategyConfig !== undefined ? { strategyConfig: patch.strategyConfig } : {}),
          ...(patch.holdoutPct !== undefined ? { holdoutPct: patch.holdoutPct } : {}),
          ...(patch.autoSwitch !== undefined ? { autoSwitch: patch.autoSwitch } : {}),
          ...(patch.minDays !== undefined ? { minDays: patch.minDays } : {}),
          ...(patch.minPerArm !== undefined ? { minPerArm: patch.minPerArm } : {}),
          updatedAt: nextVersion(upsellExperiment.updatedAt, options.now),
        })
        .where(eq(upsellExperiment.id, id));
      if (patch.arms) {
        await tx.delete(upsellArm).where(eq(upsellArm.experimentId, id));
        await insertArms(tx, id, patch.arms, options.now);
      }
      return reload(tx, id);
    });
  },

  /**
   * Lance un brouillon : `running`, `started_at`, poids en service = poids de
   * base. Refus : `upsell_experiment_invalid` (règles de lancement),
   * `upsell_experiment_conflict` (une autre expérience est en cours sur
   * l'emplacement).
   */
  async start(id: string, context: UpsellTransitionContext): Promise<UpsellRepoResult<UpsellExperimentWithArms>> {
    return transition(id, context, async (tx, current) => {
      const { experiment, arms } = current;
      if (experiment.status !== 'draft') return badTransition(experiment.status, 'start');
      const rules = await startRules(tx, current);
      if (rules.length > 0) return invalid(rules);
      const other = await otherRunningOnPlacement(tx, experiment);
      if (other) return repoFail(UPSELL_ERROR_CODES.experimentConflict, { experimentId: other });

      for (const arm of arms) await writeArm(tx, arm.id, { status: 'active', weightBp: arm.baseWeightBp }, context.now);
      await writeExperiment(tx, id, { status: 'running', startedAt: context.now, endedAt: null, winnerArmId: null }, context.now);
      const weightsBp = Object.fromEntries(arms.map((arm) => [arm.key, arm.baseWeightBp]));
      await logManual(tx, id, 'start', 'draft', 'running', context, { weights_bp: weightsBp });
      await upsellDecisionLogRepo.append(
        { experimentId: id, kind: 'weights', detail: { previous_weights_bp: {}, weights_bp: weightsBp, reason: 'start' }, actor: context.actor, at: context.now },
        tx,
      );
      return null;
    });
  },

  /** Met en pause : plus aucune affectation ; les fiches déjà affectées gardent leur bras. */
  async pause(id: string, context: UpsellTransitionContext): Promise<UpsellRepoResult<UpsellExperimentWithArms>> {
    return transition(id, context, async (tx, { experiment }) => {
      if (experiment.status !== 'running') return badTransition(experiment.status, 'pause');
      await writeExperiment(tx, id, { status: 'paused' }, context.now);
      await logManual(tx, id, 'pause', 'running', 'paused', context);
      return null;
    });
  },

  /** Reprend avec les mêmes bras et les mêmes parts. */
  async resume(id: string, context: UpsellTransitionContext): Promise<UpsellRepoResult<UpsellExperimentWithArms>> {
    return transition(id, context, async (tx, { experiment }) => {
      if (experiment.status !== 'paused') return badTransition(experiment.status, 'resume');
      const other = await otherRunningOnPlacement(tx, experiment);
      if (other) return repoFail(UPSELL_ERROR_CODES.experimentConflict, { experimentId: other });
      await writeExperiment(tx, id, { status: 'running' }, context.now);
      await logManual(tx, id, 'resume', 'paused', 'running', context);
      return null;
    });
  },

  /**
   * Arrête définitivement : `completed`, tous les poids à 0, plus rien n'est
   * servi. Permis depuis `running`, `paused`, et `completed` encore servie.
   */
  async stop(id: string, context: UpsellTransitionContext): Promise<UpsellRepoResult<UpsellExperimentWithArms>> {
    return transition(id, context, async (tx, { experiment, arms }) => {
      const stillServed = experiment.status === 'completed' && arms.some((arm) => arm.weightBp > 0);
      if (experiment.status !== 'running' && experiment.status !== 'paused' && !stillServed) {
        return badTransition(experiment.status, 'stop');
      }
      for (const arm of arms) {
        await writeArm(tx, arm.id, { weightBp: 0, ...(arm.status === 'winner' ? {} : { status: 'stopped' as const }) }, context.now);
      }
      await writeExperiment(
        tx,
        id,
        { status: 'completed', endedAt: experiment.endedAt ?? context.now, weightsUpdatedAt: context.now },
        context.now,
      );
      await logManual(tx, id, 'stop', experiment.status, 'completed', context);
      await upsellDecisionLogRepo.append(
        {
          experimentId: id,
          kind: 'weights',
          detail: {
            previous_weights_bp: weightsByKey(arms),
            weights_bp: Object.fromEntries(arms.map((arm) => [arm.key, 0])),
            reason: 'stop',
          },
          actor: context.actor,
          at: context.now,
        },
        tx,
      );
      return null;
    });
  },

  /**
   * Bascule (regle-arret-bascule.md §2), automatique ou manuelle : le bras devient
   * `winner` avec 10 000 − part témoin, le témoin garde la part témoin, les
   * autres bras sont `stopped` à 0 ; l'expérience passe à `completed` et reste
   * servie (AR05). Si le gagnant est le témoin : témoin à 10 000, plus d'encadré.
   * `detail` : les chiffres qui ont motivé la décision, écrits dans la ligne `winner`.
   */
  async declareWinner(
    id: string,
    armId: string,
    context: UpsellTransitionContext & { detail?: Record<string, unknown> },
  ): Promise<UpsellRepoResult<UpsellExperimentWithArms>> {
    return transition(id, context, async (tx, { experiment, arms }) => {
      if (experiment.status !== 'running') return badTransition(experiment.status, 'declare-winner');
      const winner = arms.find((arm) => arm.id === armId);
      if (!winner) return repoFail(UPSELL_ERROR_CODES.notFound, { object: 'arm' });
      if (winner.status !== 'active') return repoFail(UPSELL_ERROR_CODES.badTransition, { from: winner.status, action: 'declare-winner', object: 'arm' });

      const holdoutBp = experiment.holdoutPct * 100;
      const next = arms.map((arm) => {
        if (arm.id === winner.id) return { arm, status: 'winner' as const, weightBp: winner.isControl ? WEIGHT_TOTAL_BP : WEIGHT_TOTAL_BP - holdoutBp };
        if (arm.isControl) return { arm, status: 'active' as const, weightBp: holdoutBp };
        return { arm, status: 'stopped' as const, weightBp: 0 };
      });
      for (const { arm, status, weightBp } of next) await writeArm(tx, arm.id, { status, weightBp }, context.now);
      await writeExperiment(
        tx,
        id,
        { status: 'completed', winnerArmId: winner.id, endedAt: context.now, weightsUpdatedAt: context.now },
        context.now,
      );
      await upsellDecisionLogRepo.append(
        {
          experimentId: id,
          kind: 'winner',
          detail: {
            ...(context.detail ?? {}),
            ...(context.reason !== undefined ? { reason: context.reason } : {}),
            arm: winner.id,
            arm_key: winner.key,
            is_control: winner.isControl,
            previous_weights_bp: weightsByKey(arms),
            weights_bp: Object.fromEntries(next.map(({ arm, weightBp }) => [arm.key, weightBp])),
            previous_statuses: statusesByKey(arms),
            holdout_pct: experiment.holdoutPct,
          },
          actor: context.actor,
          at: context.now,
        },
        tx,
      );
      return null;
    });
  },

  /**
   * Annule une bascule (regle-arret-bascule.md §6) : poids et statuts d'avant,
   * relus dans la ligne `winner` du journal ; `running`, plus de gagnant,
   * `auto_switch` à faux. Refus `upsell_experiment_conflict`
   * (`experiment_superseded`) si une autre expérience a démarré depuis sur
   * l'emplacement.
   */
  async rollback(id: string, context: UpsellTransitionContext): Promise<UpsellRepoResult<UpsellExperimentWithArms>> {
    return transition(id, context, async (tx, { experiment, arms }) => {
      const stillServed = arms.some((arm) => arm.status === 'winner' && arm.weightBp > 0);
      if (experiment.status !== 'completed' || experiment.winnerArmId === null || !stillServed) {
        return badTransition(experiment.status, 'rollback');
      }
      const supersededBy = await tx
        .select({ id: upsellExperiment.id })
        .from(upsellExperiment)
        .where(
          and(
            eq(upsellExperiment.placement, experiment.placement),
            ne(upsellExperiment.id, id),
            experiment.endedAt
              ? sql`${upsellExperiment.startedAt} >= ${sqlTimestamp(experiment.endedAt)}`
              : eq(upsellExperiment.status, 'running'),
          ),
        )
        .limit(1);
      const [superseding] = supersededBy;
      if (superseding) {
        return repoFail(UPSELL_ERROR_CODES.experimentConflict, { reason: 'experiment_superseded', experimentId: superseding.id });
      }

      const winnerLine = await upsellDecisionLogRepo.latest(id, 'winner', tx);
      const previousWeights = isRecord(winnerLine?.detail.previous_weights_bp) ? winnerLine.detail.previous_weights_bp : {};
      const previousStatuses = isRecord(winnerLine?.detail.previous_statuses) ? winnerLine.detail.previous_statuses : {};
      const restored: Record<string, number> = {};
      for (const arm of arms) {
        const weight = previousWeights[arm.key];
        const status = previousStatuses[arm.key];
        // Sans ligne lisible : on repart du poids de base (moteur.md §4).
        const weightBp = typeof weight === 'number' && Number.isInteger(weight) ? weight : arm.baseWeightBp;
        const restoredStatus: UpsellArmStatus = status === 'paused' ? 'paused' : status === 'stopped' ? 'stopped' : 'active';
        restored[arm.key] = weightBp;
        await writeArm(tx, arm.id, { status: restoredStatus, weightBp }, context.now);
      }
      await writeExperiment(
        tx,
        id,
        { status: 'running', winnerArmId: null, endedAt: null, autoSwitch: false, weightsUpdatedAt: context.now },
        context.now,
      );
      await upsellDecisionLogRepo.append(
        {
          experimentId: id,
          kind: 'rollback',
          detail: {
            restored_weights_bp: restored,
            previous_weights_bp: weightsByKey(arms),
            reason: context.reason ?? null,
          },
          actor: context.actor,
          at: context.now,
        },
        tx,
      );
      return null;
    });
  },

  /**
   * Change la bascule automatique d'une expérience lancée (`running`, `paused`)
   * — décision CO-29. C'est le seul réglage modifiable en cours de route : la
   * part témoin, elle, reste figée (elle changerait le tirage). Sans changement
   * de valeur : rien n'est écrit ni journalisé. Tout autre état :
   * `upsell_bad_transition` (un brouillon se règle par `updateDraft`).
   */
  async setAutoSwitch(id: string, autoSwitch: boolean, context: UpsellTransitionContext): Promise<UpsellRepoResult<UpsellExperimentWithArms>> {
    return transition(id, context, async (tx, { experiment }) => {
      if (experiment.status !== 'running' && experiment.status !== 'paused') return badTransition(experiment.status, 'auto_switch');
      if (experiment.autoSwitch === autoSwitch) return null;
      await writeExperiment(tx, id, { autoSwitch }, context.now);
      await logManual(tx, id, 'auto_switch', experiment.status, experiment.status, context, {
        auto_switch: { before: experiment.autoSwitch, after: autoSwitch },
      });
      return null;
    });
  },

  /**
   * Applique des changements de bras calculés par l'appelant (poids du bandit,
   * pause par le garde-fou, pause ou reprise à la main) et écrit la ligne de
   * journal fournie, complétée par les poids d'avant et d'après. Permis sur une
   * expérience `running`, ou `completed` encore servie (garde-fou du gagnant).
   * Refus `upsell_experiment_invalid` (`weights_sum`) si la somme des poids
   * obtenue n'est pas 10 000.
   */
  async applyArmChanges(
    id: string,
    changes: readonly UpsellArmChange[],
    log: { kind: Extract<UpsellDecisionKind, 'weights' | 'pause_arm' | 'manual'>; detail: Record<string, unknown> },
    context: UpsellTransitionContext,
  ): Promise<UpsellRepoResult<UpsellExperimentWithArms>> {
    return transition(id, context, async (tx, { experiment, arms }) => {
      const stillServed = experiment.status === 'completed' && arms.some((arm) => arm.weightBp > 0);
      if (experiment.status !== 'running' && !stillServed) return badTransition(experiment.status, 'arms');
      const byId = new Map(arms.map((arm) => [arm.id, arm]));
      if (changes.some((change) => !byId.has(change.armId))) return repoFail(UPSELL_ERROR_CODES.notFound, { object: 'arm' });

      const next = new Map(arms.map((arm) => [arm.id, { status: arm.status, weightBp: arm.weightBp }]));
      for (const change of changes) {
        const entry = next.get(change.armId);
        if (!entry) continue;
        if (change.status !== undefined) entry.status = change.status;
        if (change.weightBp !== undefined) entry.weightBp = change.weightBp;
      }
      const weights = [...next.values()].map((entry) => entry.weightBp);
      const sum = weights.reduce((total, weight) => total + weight, 0);
      if (sum !== WEIGHT_TOTAL_BP || weights.some((weight) => !Number.isInteger(weight) || weight < 0)) {
        return repoFail(UPSELL_ERROR_CODES.experimentInvalid, { rules: ['weights_sum'], sum_bp: sum });
      }

      for (const change of changes) {
        const entry = next.get(change.armId);
        if (entry) await writeArm(tx, change.armId, entry, context.now);
      }
      await writeExperiment(tx, id, { weightsUpdatedAt: context.now }, context.now);
      await upsellDecisionLogRepo.append(
        {
          experimentId: id,
          kind: log.kind,
          detail: {
            ...log.detail,
            ...(context.reason !== undefined ? { reason: context.reason } : {}),
            previous_weights_bp: weightsByKey(arms),
            weights_bp: Object.fromEntries(arms.map((arm) => [arm.key, next.get(arm.id)?.weightBp ?? arm.weightBp])),
          },
          actor: context.actor,
          at: context.now,
        },
        tx,
      );
      return null;
    });
  },
};
