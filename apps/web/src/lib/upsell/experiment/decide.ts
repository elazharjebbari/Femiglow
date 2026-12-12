/**
 * Décision du moteur d'expérience (UPS-019) — à partir des chiffres par bras et
 * de la configuration, la liste des actions à faire : alertes, pause d'un
 * bras, nouveaux poids, gagnant (09-experimentation/regle-arret-bascule.md,
 * moteur.md §6, strategies.md ; arbitrages AR02, AR03, AR05, AR22).
 *
 * Calcul pur : ni base, ni horloge, ni hasard du système. `now` et `rng`
 * arrivent en arguments ; mêmes entrées et même graine, même sortie. La
 * fonction n'écrit rien : c'est la tâche planifiée qui applique les actions,
 * et l'admin qui affiche les mêmes diagnostics.
 *
 * Ordre d'un passage (regle-arret-bascule.md §1) :
 *   1. contrôle de répartition ; 2. garde-fou de chaque encadré ; 3. plus
 *   aucun encadré actif ; 4. poids du bandit ; 5. règle de bascule ; 6. durée
 *   maximum ; 7. après une bascule, garde-fou du gagnant et rappel de livraison.
 * Une seule action lourde par passage : un bras mis en pause repousse la
 * bascule et les poids du bandit au passage suivant.
 *
 * Ordre des appels au générateur, figé : d'abord tous les tirages de revenu
 * (témoin, puis encadrés actifs par clé croissante ; montants croissants),
 * puis les garde-fous des encadrés jugés (même ordre), puis le garde-fou
 * d'ensemble.
 *
 * Ce que `decide` ne fait pas, parce que cela demande le journal : ne pas
 * renvoyer deux fois la même alerte dans la journée. Il rend une alerte tant
 * que sa condition est vraie ; la tâche planifiée écarte celles déjà envoyées.
 */
import type { UpsellAlertCode, UpsellStrategy, UpsellStrategyConfig } from '../contracts';

import { ALLOCATE_TOTAL_BP, compareArms } from './allocate';
import { orderRateDropProbability, srmCheck, type OrderCounts, type SrmResult } from './guardrail';
import { pickTestAndRollArm, resolveTestSize, testPhaseOver } from './test-and-roll';
import {
  drawsInterval,
  expectedLoss,
  observedMeanMad,
  posteriorMeanDraws,
  posteriorMeans,
  probabilityBest,
  thompsonWeights,
  type ArmStats,
  type Rng,
} from './thompson';

export type { ArmStats, Rng } from './thompson';

/** Configuration de stratégie, déjà validée par le schéma strict de `contracts.ts`. */
export type StrategyConfig = UpsellStrategyConfig;

export type AlertCode = UpsellAlertCode;

export interface DecideInput {
  experiment: {
    id: string;
    key: string;
    status: 'running' | 'completed';
    strategy: UpsellStrategy;
    config: StrategyConfig;
    holdoutPct: number;
    autoSwitch: boolean;
    minDays: number;
    minPerArm: number;
    startedAt: Date;
    winnerArmId: string | null;
    winnerAt: Date | null;
  };
  settings: { guardrailDropBp: number };
  arms: readonly ArmStats[];
  now: Date;
  rng: Rng;
  /** Graine du générateur, recopiée dans les diagnostics pour pouvoir refaire le calcul. */
  seed?: number;
  /**
   * Dernière pause de bras (garde-fou ou main) ou dernière annulation de
   * bascule, lue dans le journal des décisions. Condition C6 : pas de bascule
   * dans les `cooldown_hours` qui suivent. Absent ou nul : aucune.
   */
  lastPauseOrRollbackAt?: Date | null;
  /**
   * Fiches affectées pendant les `starved_hours` dernières heures : total de
   * l'expérience et détail par bras. Sert à l'alerte `arm_starved`. Absent :
   * pas de contrôle.
   */
  recentAssignments?: { total: number; byArm: Readonly<Record<string, number>> };
  /**
   * Expérience `completed` : fiches mûres et commandes DEPUIS la bascule, pour
   * le garde-fou du gagnant contre la part témoin. Absent : pas de contrôle.
   */
  sinceWinner?: { winner: OrderCounts; control: OrderCounts };
}

export type DecideAction =
  /**
   * Nouveaux poids de TOUS les bras, en points de base. La somme vaut 10 000,
   * sauf quand le dernier encadré actif vient d'être mis en pause : la part du
   * témoin ne bouge pas, l'expérience est mise en pause dans le même passage.
   */
  | { kind: 'weights'; weightsBp: Record<string, number>; reason: 'thompson' | 'pause' | 'winner' | 'test_end' }
  | { kind: 'pause_arm'; armId: string; probability: number }
  | { kind: 'winner'; armId: string; isControl: boolean; criterion: 'prob_best' | 'expected_loss' | 'test_end' }
  | { kind: 'pause_experiment'; reason: 'all_arms_paused' }
  | { kind: 'alert'; code: AlertCode; armId?: string; value?: number };

export interface DecideOutput {
  actions: DecideAction[];
  diagnostics: {
    /** Parmi les bras actifs, témoin compris. Clé : identifiant de bras. */
    probBest: Record<string, number>;
    expectedLossMad: Record<string, number>;
    /** Revenu par fiche : moyenne a posteriori pour un bras actif, K02 observé sinon. */
    meanMad: Record<string, number>;
    /** Intervalle à 90 % du revenu par fiche du bras (pas de l'écart au témoin). */
    interval90Mad: Record<string, [number, number]>;
    /**
     * Intervalle à 95 % de l'ÉCART de revenu par fiche au témoin (bras − témoin),
     * lu tirage par tirage sur les tirages de revenu ci-dessus (décision CO-34).
     * Seulement pour les encadrés tirés avec le témoin ; aucun appel de plus au générateur.
     */
    gapInterval95Mad: Record<string, [number, number]>;
    /** Seulement pour les encadrés jugés (400 fiches mûres dans le bras et dans le témoin). */
    orderRateDropProb: Record<string, number>;
    srm: SrmResult | null;
    daysElapsed: number;
    /** Ce qui manque pour basculer : 'min_days', 'min_per_arm:uar_…', … Vide : la règle est remplie. */
    blockers: string[];
    /** Bras en tête (fixed, thompson) ou bras conseillé (test_and_roll). */
    leaderArmId: string | null;
    /** Taille de l'essai retenue, en test_and_roll. */
    testSizePerArm: number | null;
    seed: number;
    draws: number;
  };
}

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** `arm_starved` : l'expérience doit avoir reçu plus de 100 fiches sur la fenêtre. */
const STARVED_MIN_EXPERIMENT_LEADS = 100;

/** Couverture de l'intervalle de l'écart au témoin affiché par l'admin (experience-pilotage.md §2). */
const GAP_INTERVAL_COVERAGE = 0.95;

const THOMPSON_DEFAULTS = { floor_bp: 1000, control_weight_bp: null, warmup_per_arm: 100, min_change_bp: 50 } as const;

function thompsonSettings(config: StrategyConfig): {
  floorBp: number;
  controlWeightBp: number | null;
  warmupPerArm: number;
  minChangeBp: number;
} {
  if ('floor_bp' in config) {
    return {
      floorBp: config.floor_bp,
      controlWeightBp: config.control_weight_bp,
      warmupPerArm: config.warmup_per_arm,
      minChangeBp: config.min_change_bp,
    };
  }
  return {
    floorBp: THOMPSON_DEFAULTS.floor_bp,
    controlWeightBp: THOMPSON_DEFAULTS.control_weight_bp,
    warmupPerArm: THOMPSON_DEFAULTS.warmup_per_arm,
    minChangeBp: THOMPSON_DEFAULTS.min_change_bp,
  };
}

function elapsedMs(from: Date | null | undefined, to: Date): number | null {
  if (!from) return null;
  const ms = to.getTime() - from.getTime();
  return Number.isFinite(ms) ? ms : null;
}

function clampBp(value: number): number {
  return Number.isFinite(value) ? Math.min(ALLOCATE_TOTAL_BP, Math.max(0, Math.round(value))) : 0;
}

/**
 * Partage de `10 000 − part du témoin` entre des encadrés, au prorata de leur
 * part de départ (`baseWeightBp`). Le reliquat d'arrondi va à la plus grande
 * part de départ (égalité : plus petite clé). Parts de départ toutes nulles :
 * parts égales.
 */
function shareByBase(offers: readonly ArmStats[], controlBp: number): Record<string, number> {
  const out: Record<string, number> = {};
  if (offers.length === 0) return out;
  const rest = ALLOCATE_TOTAL_BP - clampBp(controlBp);
  const bases = offers.map((arm) => (Number.isFinite(arm.baseWeightBp) && arm.baseWeightBp > 0 ? arm.baseWeightBp : 0));
  const totalBase = bases.reduce((sum, value) => sum + value, 0);
  let assigned = 0;
  let top = 0;
  offers.forEach((arm, index) => {
    const share = totalBase > 0 ? (bases[index] ?? 0) / totalBase : 1 / offers.length;
    const weight = Math.floor(rest * share);
    out[arm.armId] = weight;
    assigned += weight;
    if ((bases[index] ?? 0) > (bases[top] ?? 0)) top = index;
  });
  const topArm = offers[top];
  if (topArm) out[topArm.armId] = (out[topArm.armId] ?? 0) + (rest - assigned);
  return out;
}

/** Carte complète des poids : les bras absents de `set` passent à 0. */
function fullWeights(arms: readonly ArmStats[], set: Readonly<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const arm of arms) out[arm.armId] = set[arm.armId] ?? 0;
  return out;
}

function runSrm(arms: readonly ArmStats[], config: StrategyConfig): { result: SrmResult | null; failing: boolean } {
  const counted = arms.filter((arm) => Number.isFinite(arm.expectedDrawn) && arm.expectedDrawn > 0);
  const totalDrawn = counted.reduce((sum, arm) => sum + (Number.isFinite(arm.drawn) ? arm.drawn : 0), 0);
  if (counted.length < 2 || totalDrawn < config.srm.min_total) return { result: null, failing: false };
  if (counted.some((arm) => arm.expectedDrawn < config.srm.min_expected_per_arm)) return { result: null, failing: false };
  const result = srmCheck(
    counted.map((arm) => arm.drawn),
    counted.map((arm) => arm.expectedDrawn),
  );
  return { result, failing: result.pValue < config.srm.p_threshold };
}

function emptyOutput(input: DecideInput, daysElapsed: number): DecideOutput {
  return {
    actions: [],
    diagnostics: {
      probBest: {},
      expectedLossMad: {},
      meanMad: {},
      interval90Mad: {},
      gapInterval95Mad: {},
      orderRateDropProb: {},
      srm: null,
      daysElapsed,
      blockers: [],
      leaderArmId: null,
      testSizePerArm: null,
      seed: input.seed !== undefined && Number.isFinite(input.seed) ? input.seed : 0,
      draws: input.experiment.config.posterior.draws,
    },
  };
}

/** Tirages de revenu sur un ensemble de bras, et diagnostics qui en découlent. */
function revenueDiagnostics(
  set: readonly ArmStats[],
  input: DecideInput,
  out: DecideOutput,
): { draws: number[][]; means: number[]; probBest: number[]; loss: number[] } {
  const posterior = input.experiment.config.posterior;
  const opts = {
    draws: posterior.draws,
    priorPseudoCount: posterior.prior_pseudo_count,
    maxDistinctAmounts: posterior.max_distinct_amounts,
  };
  const draws = posteriorMeanDraws(set, opts, input.rng);
  const means = posteriorMeans(set, opts);
  const probBest = probabilityBest(draws);
  const loss = expectedLoss(draws);
  set.forEach((arm, index) => {
    out.diagnostics.probBest[arm.armId] = probBest[index] ?? 0;
    out.diagnostics.expectedLossMad[arm.armId] = loss[index] ?? 0;
    out.diagnostics.meanMad[arm.armId] = means[index] ?? 0;
    out.diagnostics.interval90Mad[arm.armId] = drawsInterval(draws, index);
  });
  // Écart au témoin : même tirage pour le bras et pour le témoin (colonne 0), puis les centiles 2,5 et 97,5.
  if (set[0]?.isControl) {
    set.forEach((arm, index) => {
      if (index === 0) return;
      const gaps = draws.map((row) => [(row[index] ?? 0) - (row[0] ?? 0)]);
      out.diagnostics.gapInterval95Mad[arm.armId] = drawsInterval(gaps, 0, GAP_INTERVAL_COVERAGE);
    });
  }
  return { draws, means, probBest, loss };
}

/** Expérience basculée, encore servie : garde-fou du gagnant, répartition, rappel de livraison. */
function decideCompleted(input: DecideInput, arms: readonly ArmStats[], control: ArmStats, out: DecideOutput): DecideOutput {
  const { experiment, now } = input;
  const config = experiment.config;
  out.diagnostics.blockers.push('completed');
  out.diagnostics.leaderArmId = experiment.winnerArmId;

  const winner = arms.find((arm) => arm.armId === experiment.winnerArmId) ?? null;
  const offerWinner = winner && !winner.isControl && winner.status === 'winner' ? winner : null;

  // Revenu du gagnant contre le témoin : affiché, sans effet automatique.
  if (offerWinner && control.n + offerWinner.n > 0) revenueDiagnostics([control, offerWinner], input, out);

  const srm = runSrm(arms, config);
  out.diagnostics.srm = srm.result;
  if (srm.failing && srm.result) out.actions.push({ kind: 'alert', code: 'srm', value: srm.result.pValue });

  if (offerWinner && input.sinceWinner) {
    const { winner: since, control: sinceControl } = input.sinceWinner;
    const minimum = config.guardrail.min_per_arm;
    if (since.n >= minimum && sinceControl.n >= minimum) {
      const probability = orderRateDropProbability(
        since,
        sinceControl,
        input.settings.guardrailDropBp,
        config.posterior.draws,
        input.rng,
      );
      out.diagnostics.orderRateDropProb[offerWinner.armId] = probability;
      if (probability > config.guardrail.pause_prob && experiment.autoSwitch) {
        // Retour au témoin : plus d'encadré.
        out.actions.push({ kind: 'pause_arm', armId: offerWinner.armId, probability });
        out.actions.push({
          kind: 'weights',
          weightsBp: fullWeights(arms, { [control.armId]: ALLOCATE_TOTAL_BP }),
          reason: 'pause',
        });
        out.actions.push({ kind: 'alert', code: 'winner_guardrail', armId: offerWinner.armId, value: probability });
      } else if (probability > config.guardrail.alert_prob) {
        out.actions.push({ kind: 'alert', code: 'winner_guardrail', armId: offerWinner.armId, value: probability });
      }
    }
  }

  const sinceSwitchMs = elapsedMs(experiment.winnerAt, now);
  if (offerWinner && sinceSwitchMs !== null && sinceSwitchMs >= config.delivery_reminder_days * DAY_MS) {
    out.actions.push({
      kind: 'alert',
      code: 'delivery_check_due',
      armId: offerWinner.armId,
      value: sinceSwitchMs / DAY_MS,
    });
  }
  return out;
}

export function decide(input: DecideInput): DecideOutput {
  const { experiment, now } = input;
  const config = experiment.config;
  const startedMs = elapsedMs(experiment.startedAt, now);
  const daysElapsed = startedMs !== null && startedMs > 0 ? startedMs / DAY_MS : 0;
  const out = emptyOutput(input, daysElapsed);
  const { actions, diagnostics } = out;

  const arms = [...input.arms].sort(compareArms);
  for (const arm of arms) diagnostics.meanMad[arm.armId] = observedMeanMad(arm);

  const control = arms.find((arm) => arm.isControl);
  if (!control) {
    diagnostics.blockers.push('no_control');
    return out;
  }
  if (experiment.status === 'completed') return decideCompleted(input, arms, control, out);

  const activeOffers = arms.filter((arm) => !arm.isControl && arm.status === 'active');

  // 3 (constaté à l'entrée). Plus aucun encadré actif : pause de l'expérience, aucun gagnant.
  if (activeOffers.length === 0) {
    diagnostics.blockers.push('all_arms_paused');
    actions.push({ kind: 'pause_experiment', reason: 'all_arms_paused' });
    actions.push({ kind: 'alert', code: 'all_arms_paused' });
    return out;
  }

  // Aucune fiche mûre du tout : aucune action.
  const matureTotal = arms.reduce((sum, arm) => sum + (Number.isFinite(arm.n) && arm.n > 0 ? arm.n : 0), 0);
  if (matureTotal === 0) {
    diagnostics.blockers.push('no_mature_leads');
    return out;
  }

  const controlActive = control.status === 'active';
  const active = [control, ...activeOffers];

  // Tirages de revenu : témoin puis encadrés actifs.
  const revenue = revenueDiagnostics(active, input, out);

  // 1. Contrôle de répartition.
  const srm = runSrm(arms, config);
  diagnostics.srm = srm.result;
  if (srm.failing && srm.result) actions.push({ kind: 'alert', code: 'srm', value: srm.result.pValue });

  // 2. Garde-fou de chaque encadré actif, jamais avant l'effectif minimum (AR03).
  const guardrail = config.guardrail;
  const marginBp = input.settings.guardrailDropBp;
  const controlJudgeable = control.n >= guardrail.min_per_arm;
  const toPause: ArmStats[] = [];
  const inAlert = new Set<string>();
  for (const arm of activeOffers) {
    if (!controlJudgeable || arm.n < guardrail.min_per_arm) continue;
    const probability = orderRateDropProbability(arm, control, marginBp, config.posterior.draws, input.rng);
    diagnostics.orderRateDropProb[arm.armId] = probability;
    if (probability > guardrail.pause_prob) {
      toPause.push(arm);
      actions.push({ kind: 'pause_arm', armId: arm.armId, probability });
    } else if (probability > guardrail.alert_prob) {
      inAlert.add(arm.armId);
      actions.push({ kind: 'alert', code: 'guardrail_warning', armId: arm.armId, value: probability });
    }
  }

  // Garde-fou d'ensemble : les encadrés actifs cumulés contre le témoin. Alerte seule.
  if (activeOffers.length >= 2 && controlJudgeable) {
    const pooled = activeOffers.reduce<OrderCounts>(
      (sum, arm) => ({ n: sum.n + arm.n, orders: sum.orders + arm.orders }),
      { n: 0, orders: 0 },
    );
    if (pooled.n >= guardrail.min_per_arm) {
      const probability = orderRateDropProbability(pooled, control, marginBp, config.posterior.draws, input.rng);
      if (probability > guardrail.pooled_alert_prob) {
        actions.push({ kind: 'alert', code: 'guardrail_warning', value: probability });
      }
    }
  }

  // Ce qui manque pour basculer.
  const blockers = diagnostics.blockers;
  const pausedNow = toPause.length > 0;
  let winnerDeclared = false;

  if (pausedNow) {
    // La part des bras mis en pause va aux encadrés restants, au prorata des parts de départ.
    const pausedIds = new Set(toPause.map((arm) => arm.armId));
    const remaining = activeOffers.filter((arm) => !pausedIds.has(arm.armId));
    actions.push({
      kind: 'weights',
      weightsBp: fullWeights(arms, { ...shareByBase(remaining, control.weightBp), [control.armId]: control.weightBp }),
      reason: 'pause',
    });
    blockers.push('arm_paused_this_pass');
    if (remaining.length === 0) {
      blockers.push('all_arms_paused');
      actions.push({ kind: 'pause_experiment', reason: 'all_arms_paused' });
      actions.push({ kind: 'alert', code: 'all_arms_paused' });
    }
  }

  // 4. Poids du bandit (stratégie thompson), sauf si un bras vient d'être mis en pause.
  let thompsonAction: DecideAction | null = null;
  if (experiment.strategy === 'thompson' && !pausedNow) {
    const settings = thompsonSettings(config);
    const controlBp = clampBp(settings.controlWeightBp ?? control.baseWeightBp);
    let target: Record<string, number>;
    if (activeOffers.some((arm) => arm.n < settings.warmupPerArm)) {
      // Échauffement : parts de départ.
      target = shareByBase(activeOffers, controlBp);
    } else {
      // Probabilité d'être le meilleur PARMI LES ENCADRÉS, sur les mêmes tirages (colonne 0 = témoin).
      const amongOffers = probabilityBest(
        revenue.draws,
        activeOffers.map((_, index) => index + 1),
      );
      const byKey: Record<string, number> = {};
      activeOffers.forEach((arm, index) => {
        byKey[arm.key] = amongOffers[index] ?? 0;
      });
      const weightsByKey = thompsonWeights(byKey, { controlBp, floorBp: settings.floorBp });
      target = {};
      for (const arm of activeOffers) target[arm.armId] = weightsByKey[arm.key] ?? 0;
    }
    const next = fullWeights(arms, { ...target, [control.armId]: controlBp });
    const currentSum = arms.reduce((sum, arm) => sum + arm.weightBp, 0);
    const maxChange = arms.reduce((max, arm) => Math.max(max, Math.abs((next[arm.armId] ?? 0) - arm.weightBp)), 0);
    if (maxChange > settings.minChangeBp || currentSum !== ALLOCATE_TOTAL_BP) {
      thompsonAction = { kind: 'weights', weightsBp: next, reason: 'thompson' };
    }
  }

  // 5. Règle de bascule (AR02 pour fixed et thompson, AR22 pour test_and_roll).
  if (!(daysElapsed >= experiment.minDays)) blockers.push('min_days');
  for (const arm of active) {
    if (arm.n < experiment.minPerArm) blockers.push(`min_per_arm:${arm.armId}`);
  }
  if (!controlActive) blockers.push('control_inactive');
  if (srm.failing) blockers.push('srm');
  const sinceHeavyMs = elapsedMs(input.lastPauseOrRollbackAt, now);
  if (sinceHeavyMs !== null && sinceHeavyMs < config.decision.cooldown_hours * HOUR_MS) blockers.push('cooldown');

  const guardrailOk = (arm: ArmStats) => arm.isControl || (!inAlert.has(arm.armId) && !toPause.includes(arm));
  let chosen: ArmStats | null = null;
  let criterion: 'prob_best' | 'expected_loss' | 'test_end' = 'test_end';

  if (experiment.strategy === 'test_and_roll') {
    const size = resolveTestSize('test_size_per_arm' in config ? config.test_size_per_arm : null, experiment.minPerArm);
    diagnostics.testSizePerArm = size;
    for (const arm of active) {
      if (arm.n < size && arm.n >= experiment.minPerArm) blockers.push(`test_size:${arm.armId}`);
    }
    const picked = pickTestAndRollArm(
      active.map((arm, index) => ({
        armId: arm.armId,
        key: arm.key,
        isControl: arm.isControl,
        meanMad: revenue.means[index] ?? 0,
        guardrailOk: guardrailOk(arm),
      })),
    );
    chosen = picked ? (active.find((arm) => arm.armId === picked.armId) ?? null) : null;
    if (!chosen) blockers.push('no_candidate');
    // Garde : la fin de l'essai est la même règle que les blocages ci-dessus.
    if (!testPhaseOver(active, size, daysElapsed, experiment.minDays) && blockers.length === 0) blockers.push('test_phase');
  } else {
    // Bras en tête : plus haute probabilité, puis plus haute moyenne, puis témoin et clé croissante.
    let leader = 0;
    for (let index = 1; index < active.length; index += 1) {
      const p = revenue.probBest[index] ?? 0;
      const best = revenue.probBest[leader] ?? 0;
      if (p > best || (p === best && (revenue.means[index] ?? 0) > (revenue.means[leader] ?? 0))) leader = index;
    }
    chosen = active[leader] ?? null;
    const probability = revenue.probBest[leader] ?? 0;
    const loss = revenue.loss[leader] ?? Number.POSITIVE_INFINITY;
    const maxLossPct = config.decision.max_expected_loss_pct;
    const byProbability = probability >= config.decision.prob_best_min;
    const byLoss = maxLossPct !== null && loss <= (maxLossPct / 100) * observedMeanMad(control);
    criterion = byProbability ? 'prob_best' : 'expected_loss';
    if (!byProbability && !byLoss) blockers.push('certainty');
    if (chosen && !guardrailOk(chosen)) blockers.push(`guardrail:${chosen.armId}`);
  }
  diagnostics.leaderArmId = chosen ? chosen.armId : null;

  if (!experiment.autoSwitch) blockers.push('auto_switch_off');

  if (chosen && blockers.length === 0) {
    winnerDeclared = true;
    const holdoutBp = clampBp(experiment.holdoutPct * 100);
    const weights = chosen.isControl
      ? { [control.armId]: ALLOCATE_TOTAL_BP }
      : { [control.armId]: holdoutBp, [chosen.armId]: ALLOCATE_TOTAL_BP - holdoutBp };
    actions.push({ kind: 'winner', armId: chosen.armId, isControl: chosen.isControl, criterion });
    actions.push({
      kind: 'weights',
      weightsBp: fullWeights(arms, weights),
      reason: experiment.strategy === 'test_and_roll' ? 'test_end' : 'winner',
    });
  } else if (thompsonAction) {
    // Les poids du bandit ne s'écrivent que si la bascule ne les remplace pas dans le même passage.
    actions.push(thompsonAction);
  }

  // 6. Durée maximum sans bascule.
  const maxDays = config.decision.max_days;
  if (!winnerDeclared && maxDays !== null && daysElapsed >= maxDays) {
    actions.push({ kind: 'alert', code: 'no_conclusion', value: daysElapsed });
  }

  // Bras actif de poids non nul sans aucune fiche sur la fenêtre, alors que l'expérience en reçoit.
  const recent = input.recentAssignments;
  if (recent && daysElapsed * 24 >= config.starved_hours && recent.total > STARVED_MIN_EXPERIMENT_LEADS) {
    for (const arm of active) {
      if (arm.status === 'active' && arm.weightBp > 0 && (recent.byArm[arm.armId] ?? 0) === 0) {
        actions.push({ kind: 'alert', code: 'arm_starved', armId: arm.armId });
      }
    }
  }

  return out;
}
