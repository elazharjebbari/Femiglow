// @vitest-environment node
/**
 * Décision du moteur (UPS-019) : règle de bascule AR02 (fixed, thompson), fin
 * d'essai AR22 (test_and_roll), garde-fou AR03, cas limites de
 * regle-arret-bascule.md §8, déterminisme.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  UPSELL_ALERT_CODES,
  upsellFixedConfigSchema,
  upsellTestAndRollConfigSchema,
  upsellThompsonConfigSchema,
  type UpsellStrategy,
} from '../contracts';

import { decide, type ArmStats, type DecideAction, type DecideInput, type DecideOutput, type StrategyConfig } from './decide';
import { orderRateDropProbability } from './guardrail';
import { mulberry32, posteriorMeanDraws } from './thompson';

const SEED = 2771400931;
const START = new Date('2026-12-01T08:00:00.000Z');
const DAY_MS = 86_400_000;
const at = (days: number) => new Date(START.getTime() + days * DAY_MS);

function arm(key: string, n: number, amounts: Record<number, number>, extra: Partial<ArmStats> = {}): ArmStats {
  const map = new Map(Object.entries(amounts).map(([k, v]) => [Number(k), v]));
  let orders = 0;
  for (const [amount, count] of map) if (amount > 0) orders += count;
  return {
    armId: `uar_${key}`,
    key,
    isControl: key === 'temoin',
    status: 'active',
    baseWeightBp: 2500,
    weightBp: 2500,
    n,
    orders,
    amounts: map,
    drawn: n,
    expectedDrawn: n,
    ...extra,
  };
}

/** Exemple de strategies.md §4 : jour 14, 4 bras de 700 fiches mûres. */
const TEMOIN = () => arm('temoin', 700, { 0: 301, 9900: 339, 19900: 60 });
const A = () => arm('A', 700, { 0: 295, 9900: 310, 15800: 35, 19900: 53, 29800: 7 });
const B = () => arm('B', 700, { 0: 308, 9900: 305, 15800: 27, 19900: 55, 29800: 5 });
const C = () => arm('C', 700, { 0: 338, 9900: 284, 15800: 23, 19900: 50, 29800: 5 });
const example = () => [TEMOIN(), A(), B(), C()];

/** Encadré dont le taux de commande casse de 8 points (343 sur 700 contre 399). */
const BROKEN = (key: string) => arm(key, 700, { 0: 357, 9900: 270, 15800: 30, 19900: 38, 29800: 5 });

const CONFIGS: Record<UpsellStrategy, StrategyConfig> = {
  fixed: upsellFixedConfigSchema.parse({}),
  test_and_roll: upsellTestAndRollConfigSchema.parse({ test_size_per_arm: 700 }),
  thompson: upsellThompsonConfigSchema.parse({}),
};

interface Overrides {
  strategy?: UpsellStrategy;
  config?: StrategyConfig;
  arms?: ArmStats[];
  days?: number;
  seed?: number;
  experiment?: Partial<DecideInput['experiment']>;
  extra?: Partial<Pick<DecideInput, 'lastPauseOrRollbackAt' | 'recentAssignments' | 'sinceWinner'>>;
}

function input(overrides: Overrides = {}): DecideInput {
  const strategy = overrides.strategy ?? 'fixed';
  const seed = overrides.seed ?? SEED;
  return {
    experiment: {
      id: 'uex_test',
      key: 'duo-premier-test',
      status: 'running',
      strategy,
      config: overrides.config ?? CONFIGS[strategy],
      holdoutPct: 10,
      autoSwitch: true,
      minDays: 7,
      minPerArm: 400,
      startedAt: START,
      winnerArmId: null,
      winnerAt: null,
      ...overrides.experiment,
    },
    settings: { guardrailDropBp: 150 },
    arms: overrides.arms ?? example(),
    now: at(overrides.days ?? 14),
    rng: mulberry32(seed),
    seed,
    ...overrides.extra,
  };
}

const run = (overrides: Overrides = {}) => decide(input(overrides));

type ActionOf<K extends DecideAction['kind']> = Extract<DecideAction, { kind: K }>;
function actionsOf<K extends DecideAction['kind']>(output: DecideOutput, kind: K): ActionOf<K>[] {
  return output.actions.filter((action): action is ActionOf<K> => action.kind === kind);
}
const alerts = (output: DecideOutput, code: string) => actionsOf(output, 'alert').filter((a) => a.code === code);
const weightSum = (weights: Record<string, number>) => Object.values(weights).reduce((a, b) => a + b, 0);

describe('decide — règle de bascule AR02 (fixed)', () => {
  it('exemple de strategies.md §4 : alerte de garde-fou sur C sans pause, bascule sur A par la perte attendue', () => {
    const output = run();
    const { diagnostics } = output;

    expect(diagnostics.daysElapsed).toBe(14);
    expect(Math.abs((diagnostics.probBest.uar_temoin ?? 0) - 0.051)).toBeLessThanOrEqual(0.015);
    expect(Math.abs((diagnostics.probBest.uar_A ?? 0) - 0.75)).toBeLessThanOrEqual(0.015);
    expect(Math.abs((diagnostics.probBest.uar_B ?? 0) - 0.194)).toBeLessThanOrEqual(0.015);
    expect(Math.abs((diagnostics.probBest.uar_C ?? 0) - 0.004)).toBeLessThanOrEqual(0.015);
    expect(Math.abs((diagnostics.expectedLossMad.uar_A ?? 0) - 0.51)).toBeLessThanOrEqual(0.08);
    expect(Math.abs((diagnostics.orderRateDropProb.uar_A ?? 0) - 0.184)).toBeLessThanOrEqual(0.015);
    expect(Math.abs((diagnostics.orderRateDropProb.uar_B ?? 0) - 0.423)).toBeLessThanOrEqual(0.015);
    expect(Math.abs((diagnostics.orderRateDropProb.uar_C ?? 0) - 0.924)).toBeLessThanOrEqual(0.015);
    expect(diagnostics.orderRateDropProb.uar_temoin).toBeUndefined();
    expect(diagnostics.srm).toEqual({ chi2: 0, df: 3, pValue: 1 });
    expect(diagnostics.meanMad.uar_temoin).toBeCloseTo(65.0, 1);
    expect(diagnostics.meanMad.uar_A).toBeCloseTo(69.79, 1);
    const [low, high] = diagnostics.interval90Mad.uar_A ?? [0, 0];
    expect(low).toBeLessThan(69.79);
    expect(high).toBeGreaterThan(69.79);
    expect(diagnostics.blockers).toEqual([]);
    expect(diagnostics.leaderArmId).toBe('uar_A');
    expect(diagnostics.seed).toBe(SEED);
    expect(diagnostics.draws).toBe(10_000);

    // C : 92,4 % > 90 % → alerte ; < 97,5 % → pas de pause.
    expect(actionsOf(output, 'pause_arm')).toEqual([]);
    const warning = alerts(output, 'guardrail_warning');
    expect(warning).toHaveLength(1);
    expect(warning[0]?.armId).toBe('uar_C');

    // A : 75 % < 95 %, mais perte 0,51 ≤ 1 % × 65,00 = 0,65 → bascule.
    expect(actionsOf(output, 'winner')).toEqual([
      { kind: 'winner', armId: 'uar_A', isControl: false, criterion: 'expected_loss' },
    ]);
    expect(actionsOf(output, 'weights')).toEqual([
      { kind: 'weights', weightsBp: { uar_temoin: 1000, uar_A: 9000, uar_B: 0, uar_C: 0 }, reason: 'winner' },
    ]);
  });

  it('7 jours pleins : pas de gagnant à 6,99 jours, gagnant à 7', () => {
    const early = run({ days: 6.99 });
    expect(actionsOf(early, 'winner')).toEqual([]);
    expect(early.diagnostics.blockers).toEqual(['min_days']);
    expect(actionsOf(run({ days: 7 }), 'winner')).toHaveLength(1);
  });

  it('400 fiches mûres par bras, témoin compris : un bras à 399 bloque', () => {
    const short = arm('B', 399, { 0: 176, 9900: 174, 15800: 15, 19900: 31, 29800: 3 });
    const output = run({ arms: [TEMOIN(), A(), short, C()] });
    expect(actionsOf(output, 'winner')).toEqual([]);
    expect(output.diagnostics.blockers).toContain('min_per_arm:uar_B');

    const shortControl = arm('temoin', 399, { 0: 172, 9900: 193, 19900: 34 });
    const second = run({ arms: [shortControl, A(), B(), C()] });
    expect(actionsOf(second, 'winner')).toEqual([]);
    expect(second.diagnostics.blockers).toContain('min_per_arm:uar_temoin');
  });

  it('ni 95 % ni perte ≤ 1 % : pas de gagnant (critère de perte coupé = D11 d’origine)', () => {
    const config = upsellFixedConfigSchema.parse({ decision: { max_expected_loss_pct: null } });
    const output = run({ config });
    expect(actionsOf(output, 'winner')).toEqual([]);
    expect(output.diagnostics.blockers).toEqual(['certainty']);
    expect(output.diagnostics.leaderArmId).toBe('uar_A');
  });

  it('probabilité ≥ 95 % : gagnant par prob_best', () => {
    const strong = arm('A', 700, { 0: 280, 9900: 250, 15800: 110, 19900: 40, 29800: 20 });
    const output = run({ arms: [TEMOIN(), strong, B(), C()] });
    expect(output.diagnostics.probBest.uar_A).toBeGreaterThanOrEqual(0.95);
    expect(actionsOf(output, 'winner')[0]).toMatchObject({ armId: 'uar_A', criterion: 'prob_best' });
  });

  it('garde-fou non respecté pour le bras en tête : pas de gagnant (C5)', () => {
    // Beaucoup de 2e kits, mais un taux de commande à 51,7 % : en tête au revenu, en alerte au garde-fou.
    const risky = arm('A', 700, { 0: 338, 9900: 150, 15800: 130, 19900: 42, 29800: 40 });
    const output = run({ arms: [TEMOIN(), risky, B()] });
    expect(output.diagnostics.leaderArmId).toBe('uar_A');
    expect(output.diagnostics.orderRateDropProb.uar_A).toBeGreaterThan(0.9);
    expect(output.diagnostics.orderRateDropProb.uar_A).toBeLessThanOrEqual(0.975);
    expect(alerts(output, 'guardrail_warning').map((a) => a.armId)).toEqual(['uar_A']);
    expect(actionsOf(output, 'winner')).toEqual([]);
    expect(output.diagnostics.blockers).toEqual(['guardrail:uar_A']);
  });

  it('auto_switch faux : aucune action winner, les diagnostics disent le reste', () => {
    const output = run({ experiment: { autoSwitch: false } });
    expect(actionsOf(output, 'winner')).toEqual([]);
    expect(actionsOf(output, 'weights')).toEqual([]);
    expect(output.diagnostics.blockers).toEqual(['auto_switch_off']);
    expect(output.diagnostics.leaderArmId).toBe('uar_A');
    // Le garde-fou tourne quand même.
    expect(alerts(output, 'guardrail_warning')).toHaveLength(1);
  });

  it('le témoin en tête : déclaré gagnant, plus aucun encadré', () => {
    // Même taux de commande (57,1 %), revenu par fiche plus bas dans les encadrés : 60,1 contre 67,3 MAD.
    const weak = (key: string) => arm(key, 2800, { 0: 1200, 9900: 1500, 19900: 100 });
    const control = arm('temoin', 2800, { 0: 1200, 9900: 1300, 19900: 300 });
    const output = run({ arms: [control, weak('A'), weak('B')] });
    expect(actionsOf(output, 'winner')[0]).toMatchObject({ armId: 'uar_temoin', isControl: true });
    expect(actionsOf(output, 'weights')[0]?.weightsBp).toEqual({ uar_temoin: 10_000, uar_A: 0, uar_B: 0 });
  });

  it('deux encadrés indiscernables : jamais 95 %, bascule sur l’un des deux quand la perte passe sous 1 %', () => {
    const twin = (key: string) => arm(key, 7000, { 0: 2950, 9900: 3100, 15800: 350, 19900: 530, 29800: 70 });
    const control = arm('temoin', 7000, { 0: 3010, 9900: 3390, 19900: 600 });
    const output = run({ arms: [control, twin('A'), twin('B')] });
    expect(output.diagnostics.probBest.uar_A).toBeLessThan(0.95);
    expect(output.diagnostics.probBest.uar_B).toBeLessThan(0.95);
    const winner = actionsOf(output, 'winner')[0];
    expect(winner?.criterion).toBe('expected_loss');
    expect(['uar_A', 'uar_B']).toContain(winner?.armId);
  });

  it('pas de bascule dans les 24 h qui suivent une pause ou une annulation (C6)', () => {
    const blocked = run({ extra: { lastPauseOrRollbackAt: at(14 - 23 / 24) } });
    expect(actionsOf(blocked, 'winner')).toEqual([]);
    expect(blocked.diagnostics.blockers).toEqual(['cooldown']);
    expect(actionsOf(run({ extra: { lastPauseOrRollbackAt: at(14 - 25 / 24) } }), 'winner')).toHaveLength(1);
    expect(actionsOf(run({ extra: { lastPauseOrRollbackAt: null } }), 'winner')).toHaveLength(1);
  });

  it('part témoin réglable : 20 % → gagnant à 8 000', () => {
    const output = run({ experiment: { holdoutPct: 20 } });
    expect(actionsOf(output, 'weights')[0]?.weightsBp).toEqual({ uar_temoin: 2000, uar_A: 8000, uar_B: 0, uar_C: 0 });
  });
});

describe('decide — garde-fou AR03', () => {
  it('pause à 97,5 % : bras en pause, part rendue aux autres encadrés au prorata, témoin inchangé, pas de bascule', () => {
    const output = run({ arms: [TEMOIN(), A(), B(), BROKEN('C')] });
    const pause = actionsOf(output, 'pause_arm');
    expect(pause).toHaveLength(1);
    expect(pause[0]?.armId).toBe('uar_C');
    expect(pause[0]?.probability).toBeGreaterThan(0.975);
    expect(actionsOf(output, 'weights')).toEqual([
      { kind: 'weights', weightsBp: { uar_temoin: 2500, uar_A: 3750, uar_B: 3750, uar_C: 0 }, reason: 'pause' },
    ]);
    // Une seule action lourde par passage : la bascule attend.
    expect(actionsOf(output, 'winner')).toEqual([]);
    expect(output.diagnostics.blockers).toContain('arm_paused_this_pass');
    // La pause porte déjà l'information : pas d'alerte de garde-fou en double pour ce bras.
    expect(alerts(output, 'guardrail_warning').filter((a) => a.armId === 'uar_C')).toEqual([]);
  });

  it('prorata des parts de départ inégales, reliquat à la plus grande', () => {
    const arms = [
      arm('temoin', 700, { 0: 301, 9900: 339, 19900: 60 }, { baseWeightBp: 1000, weightBp: 1000 }),
      { ...A(), baseWeightBp: 5000, weightBp: 5000 },
      { ...B(), baseWeightBp: 1000, weightBp: 1000 },
      { ...BROKEN('C'), baseWeightBp: 3000, weightBp: 3000 },
    ];
    const weights = actionsOf(run({ arms }), 'weights')[0]?.weightsBp ?? {};
    expect(weights).toEqual({ uar_temoin: 1000, uar_A: 7500, uar_B: 1500, uar_C: 0 });
    expect(weightSum(weights)).toBe(10_000);
  });

  it('jamais avant 400 fiches mûres dans le bras : ni pause ni alerte, quel que soit l’écart', () => {
    const young = arm('C', 399, { 0: 320, 9900: 70, 15800: 9 });
    const output = run({ arms: [TEMOIN(), A(), B(), young] });
    expect(actionsOf(output, 'pause_arm')).toEqual([]);
    expect(alerts(output, 'guardrail_warning').filter((a) => a.armId === 'uar_C')).toEqual([]);
    expect(output.diagnostics.orderRateDropProb.uar_C).toBeUndefined();
    // À 400 fiches, le même écart met le bras en pause.
    const mature = arm('C', 400, { 0: 321, 9900: 70, 15800: 9 });
    expect(actionsOf(run({ arms: [TEMOIN(), A(), B(), mature] }), 'pause_arm')[0]?.armId).toBe('uar_C');
  });

  it('jamais avant 400 fiches mûres dans le témoin', () => {
    const youngControl = arm('temoin', 399, { 0: 172, 9900: 193, 19900: 34 });
    const output = run({ arms: [youngControl, A(), B(), BROKEN('C')] });
    expect(actionsOf(output, 'pause_arm')).toEqual([]);
    expect(alerts(output, 'guardrail_warning')).toEqual([]);
    expect(output.diagnostics.orderRateDropProb).toEqual({});
  });

  it('entre 90 % et 97,5 % : alerte, aucune action', () => {
    const output = run({ experiment: { autoSwitch: false } });
    const warning = alerts(output, 'guardrail_warning');
    expect(warning).toHaveLength(1);
    expect(warning[0]?.value).toBeGreaterThan(0.9);
    expect(warning[0]?.value).toBeLessThanOrEqual(0.975);
    expect(actionsOf(output, 'pause_arm')).toEqual([]);
  });

  it('un bras est mis en pause quel que soit son revenu', () => {
    // Revenu le plus haut de l'essai, taux de commande cassé.
    const rich = arm('A', 700, { 0: 357, 9900: 60, 15800: 120, 19900: 43, 29800: 120 });
    const output = run({ arms: [TEMOIN(), rich, B()] });
    expect(output.diagnostics.leaderArmId).toBe('uar_A');
    expect(actionsOf(output, 'pause_arm')[0]?.armId).toBe('uar_A');
    expect(actionsOf(output, 'winner')).toEqual([]);
  });

  it('garde-fou d’ensemble : alerte sans bras quand les encadrés cumulés sont sous le témoin', () => {
    // Chaque encadré est à 50,6 % contre 57 % : aucun n'atteint 97,5 % seul, les trois ensemble oui.
    const low = (key: string) => arm(key, 700, { 0: 346, 9900: 280, 15800: 28, 19900: 41, 29800: 5 });
    const output = run({ arms: [TEMOIN(), low('A'), low('B'), low('C')], experiment: { autoSwitch: false } });
    expect(actionsOf(output, 'pause_arm')).toEqual([]);
    const pooled = alerts(output, 'guardrail_warning').filter((a) => a.armId === undefined);
    expect(pooled).toHaveLength(1);
    expect(pooled[0]?.value).toBeGreaterThan(0.975);
    // Exemple du dossier : pas d'alerte d'ensemble.
    expect(alerts(run(), 'guardrail_warning').filter((a) => a.armId === undefined)).toEqual([]);
  });
});

describe('decide — tous les bras en pause', () => {
  it('aucun encadré actif à l’entrée : expérience en pause, alerte all_arms_paused, aucun gagnant, aucun tirage', () => {
    let calls = 0;
    const base = input({
      arms: [TEMOIN(), { ...A(), status: 'paused', weightBp: 0 }, { ...B(), status: 'stopped', weightBp: 0 }],
    });
    const output = decide({ ...base, rng: { next: () => ((calls += 1), 0.5) } });
    expect(output.actions).toEqual([
      { kind: 'pause_experiment', reason: 'all_arms_paused' },
      { kind: 'alert', code: 'all_arms_paused' },
    ]);
    expect(output.diagnostics.blockers).toEqual(['all_arms_paused']);
    expect(calls).toBe(0);
    expect(UPSELL_ALERT_CODES).toContain('all_arms_paused');
  });

  it('le dernier encadré actif mis en pause par le garde-fou : pause du bras puis de l’expérience, aucun gagnant', () => {
    const output = run({ arms: [TEMOIN(), { ...A(), status: 'paused', weightBp: 0 }, BROKEN('B')] });
    expect(output.actions.map((a) => a.kind)).toEqual(['pause_arm', 'weights', 'pause_experiment', 'alert']);
    expect(actionsOf(output, 'weights')[0]?.weightsBp).toEqual({ uar_temoin: 2500, uar_A: 0, uar_B: 0 });
    expect(alerts(output, 'all_arms_paused')).toHaveLength(1);
    expect(actionsOf(output, 'winner')).toEqual([]);
  });
});

describe('decide — contrôle de répartition', () => {
  const drawn = (values: number[]) =>
    example().map((a, index) => ({ ...a, drawn: values[index] ?? 0, expectedDrawn: 700 }));

  it('déséquilibre net : alerte srm, la bascule est bloquée', () => {
    const output = run({ arms: drawn([750, 710, 590, 750]) });
    expect(output.diagnostics.srm?.chi2).toBeCloseTo(24.57, 2);
    expect(alerts(output, 'srm')).toHaveLength(1);
    expect(alerts(output, 'srm')[0]?.value).toBeLessThan(0.0005);
    expect(actionsOf(output, 'winner')).toEqual([]);
    expect(output.diagnostics.blockers).toEqual(['srm']);
    expect(actionsOf(output, 'pause_arm')).toEqual([]);
  });

  it('déséquilibre sous le seuil (p = 0,00094) : pas d’alerte, bascule possible', () => {
    const output = run({ arms: drawn([742, 705, 611, 742]) });
    expect(output.diagnostics.srm?.pValue).toBeCloseTo(0.00094, 5);
    expect(alerts(output, 'srm')).toEqual([]);
    expect(actionsOf(output, 'winner')).toHaveLength(1);
  });

  it('moins de 200 fiches tirées, ou un attendu sous 5 : pas de contrôle', () => {
    const few = example().map((a, index) => ({ ...a, drawn: [70, 20, 40, 60][index] ?? 0, expectedDrawn: 47.5 }));
    expect(run({ arms: few }).diagnostics.srm).toBeNull();
    const thin = example().map((a, index) => ({ ...a, drawn: 700, expectedDrawn: index === 3 ? 4 : 932 }));
    expect(run({ arms: thin }).diagnostics.srm).toBeNull();
  });

  it('un bras d’attendu nul est ignoré', () => {
    const arms = example().map((a, index) => ({ ...a, drawn: index === 3 ? 0 : 700, expectedDrawn: index === 3 ? 0 : 700 }));
    expect(run({ arms }).diagnostics.srm).toEqual({ chi2: 0, df: 2, pValue: 1 });
  });
});

describe('decide — test_and_roll (AR22)', () => {
  it('fin de l’essai : le meilleur revenu attendu est retenu, sans seuil de probabilité', () => {
    // Critère de perte coupé : en fixed, ces chiffres ne concluent pas (test plus haut).
    const config = upsellTestAndRollConfigSchema.parse({
      test_size_per_arm: 700,
      decision: { max_expected_loss_pct: null },
    });
    const output = run({ strategy: 'test_and_roll', config });
    expect(output.diagnostics.probBest.uar_A).toBeLessThan(0.95);
    expect(output.diagnostics.testSizePerArm).toBe(700);
    expect(actionsOf(output, 'winner')).toEqual([
      { kind: 'winner', armId: 'uar_A', isControl: false, criterion: 'test_end' },
    ]);
    expect(actionsOf(output, 'weights')).toEqual([
      { kind: 'weights', weightsBp: { uar_temoin: 1000, uar_A: 9000, uar_B: 0, uar_C: 0 }, reason: 'test_end' },
    ]);
  });

  it('taille non atteinte ou jours manquants : l’essai continue', () => {
    const config = upsellTestAndRollConfigSchema.parse({ test_size_per_arm: 1110 });
    const output = run({ strategy: 'test_and_roll', config, days: 23 });
    expect(actionsOf(output, 'winner')).toEqual([]);
    expect(output.diagnostics.blockers).toEqual([
      'test_size:uar_temoin',
      'test_size:uar_A',
      'test_size:uar_B',
      'test_size:uar_C',
    ]);
    const early = run({ strategy: 'test_and_roll', days: 5 });
    expect(actionsOf(early, 'winner')).toEqual([]);
    expect(early.diagnostics.blockers).toEqual(['min_days']);
  });

  it('taille jamais sous 400 fiches mûres, même réglée plus bas ou absente', () => {
    const low = upsellTestAndRollConfigSchema.parse({ test_size_per_arm: 100 });
    expect(run({ strategy: 'test_and_roll', config: low }).diagnostics.testSizePerArm).toBe(400);
    const none = upsellTestAndRollConfigSchema.parse({});
    expect(run({ strategy: 'test_and_roll', config: none }).diagnostics.testSizePerArm).toBe(400);
    const small = [300, 300, 300, 300].map((n, index) =>
      arm(['temoin', 'A', 'B', 'C'][index] ?? 'X', n, { 0: 130, 9900: 150, 19900: 20 }),
    );
    const output = run({ strategy: 'test_and_roll', config: low, arms: small });
    expect(actionsOf(output, 'winner')).toEqual([]);
    expect(output.diagnostics.blockers).toContain('min_per_arm:uar_A');
  });

  it('le meilleur revenu est en alerte de garde-fou : le suivant est retenu', () => {
    const risky = arm('A', 700, { 0: 338, 9900: 150, 15800: 130, 19900: 42, 29800: 40 });
    const output = run({ strategy: 'test_and_roll', arms: [TEMOIN(), risky, B()] });
    expect(alerts(output, 'guardrail_warning').map((a) => a.armId)).toEqual(['uar_A']);
    expect(actionsOf(output, 'winner')[0]).toMatchObject({ armId: 'uar_B', criterion: 'test_end' });
  });

  it('auto_switch faux : bras conseillé dans les diagnostics, aucune action winner', () => {
    const output = run({ strategy: 'test_and_roll', experiment: { autoSwitch: false } });
    expect(actionsOf(output, 'winner')).toEqual([]);
    expect(output.diagnostics.leaderArmId).toBe('uar_A');
    expect(output.diagnostics.blockers).toEqual(['auto_switch_off']);
  });

  it('un bras mis en pause dans le passage : la fin de l’essai attend le passage suivant', () => {
    const output = run({ strategy: 'test_and_roll', arms: [TEMOIN(), A(), B(), BROKEN('C')] });
    expect(actionsOf(output, 'pause_arm')).toHaveLength(1);
    expect(actionsOf(output, 'winner')).toEqual([]);
  });
});

describe('decide — thompson', () => {
  const offAuto = { autoSwitch: false };

  it('exemple de strategies.md §6 : témoin fixe à 2 500, plancher 1 000, somme 10 000', () => {
    const output = run({ strategy: 'thompson', experiment: offAuto });
    const weights = actionsOf(output, 'weights');
    expect(weights).toHaveLength(1);
    expect(weights[0]?.reason).toBe('thompson');
    const bp = weights[0]?.weightsBp ?? {};
    expect(bp.uar_temoin).toBe(2500);
    expect(weightSum(bp)).toBe(10_000);
    // 4 532 / 1 943 / 1 025 dans le dossier ; ± 0,015 de probabilité, soit ± 70 points de base.
    expect(Math.abs((bp.uar_A ?? 0) - 4532)).toBeLessThanOrEqual(70);
    expect(Math.abs((bp.uar_B ?? 0) - 1943)).toBeLessThanOrEqual(70);
    expect(Math.abs((bp.uar_C ?? 0) - 1025)).toBeLessThanOrEqual(70);
    for (const id of ['uar_A', 'uar_B', 'uar_C']) expect(bp[id]).toBeGreaterThanOrEqual(1000);
  });

  it('les poids ne sont pas réécrits quand rien ne change de plus de 50 points de base', () => {
    const first = run({ strategy: 'thompson', experiment: offAuto });
    const bp = actionsOf(first, 'weights')[0]?.weightsBp ?? {};
    const arms = example().map((a) => ({ ...a, weightBp: bp[a.armId] ?? 0 }));
    const second = run({ strategy: 'thompson', experiment: offAuto, arms });
    expect(actionsOf(second, 'weights')).toEqual([]);
    // Autre graine : les probabilités bougent de moins de 50 points de base de poids.
    const third = run({ strategy: 'thompson', experiment: offAuto, arms, seed: 7 });
    expect(actionsOf(third, 'weights')).toEqual([]);
  });

  it('échauffement : parts de départ tant qu’un encadré actif a moins de 100 fiches mûres', () => {
    const young = arm('C', 99, { 0: 40, 9900: 50, 15800: 9 });
    const output = run({ strategy: 'thompson', experiment: offAuto, arms: [TEMOIN(), A(), B(), young] });
    expect(actionsOf(output, 'weights')).toEqual([]);
    // Des poids déjà déplacés reviennent aux parts de départ.
    const moved = [TEMOIN(), { ...A(), weightBp: 4500 }, { ...B(), weightBp: 2000 }, { ...young, weightBp: 1000 }];
    expect(actionsOf(run({ strategy: 'thompson', experiment: offAuto, arms: moved }), 'weights')).toEqual([
      { kind: 'weights', weightsBp: { uar_temoin: 2500, uar_A: 2500, uar_B: 2500, uar_C: 2500 }, reason: 'thompson' },
    ]);
  });

  it('un bras en pause ne reçoit rien ; le reste se partage entre les encadrés actifs', () => {
    const arms = [
      TEMOIN(),
      { ...A(), weightBp: 3750 },
      { ...B(), weightBp: 3750 },
      { ...C(), status: 'paused' as const, weightBp: 0 },
    ];
    const bp = actionsOf(run({ strategy: 'thompson', experiment: offAuto, arms }), 'weights')[0]?.weightsBp ?? {};
    expect(bp.uar_C).toBe(0);
    expect(bp.uar_temoin).toBe(2500);
    expect(weightSum(bp)).toBe(10_000);
    // 5 336 / 2 164 dans le dossier.
    expect(Math.abs((bp.uar_A ?? 0) - 5336)).toBeLessThanOrEqual(85);
    expect(bp.uar_B).toBeGreaterThanOrEqual(1000);
  });

  it('part du témoin imposée par la configuration', () => {
    const config = upsellThompsonConfigSchema.parse({ control_weight_bp: 1000 });
    const bp = actionsOf(run({ strategy: 'thompson', config, experiment: offAuto }), 'weights')[0]?.weightsBp ?? {};
    expect(bp.uar_temoin).toBe(1000);
    expect(weightSum(bp)).toBe(10_000);
  });

  it('pause par le garde-fou : pas de poids du bandit dans le même passage', () => {
    const output = run({ strategy: 'thompson', arms: [TEMOIN(), A(), B(), BROKEN('C')] });
    expect(actionsOf(output, 'weights').map((w) => w.reason)).toEqual(['pause']);
  });

  it('règle AR02 évaluée sur tous les bras, témoin compris : la bascule remplace les poids du bandit', () => {
    const output = run({ strategy: 'thompson' });
    expect(actionsOf(output, 'winner')[0]).toMatchObject({ armId: 'uar_A', criterion: 'expected_loss' });
    expect(actionsOf(output, 'weights').map((w) => w.reason)).toEqual(['winner']);
  });
});

describe('decide — autres alertes et cas limites', () => {
  it('aucune fiche mûre du tout : aucune action', () => {
    const empty = ['temoin', 'A', 'B'].map((key) => arm(key, 0, {}, { drawn: 30, expectedDrawn: 30 }));
    const output = run({ arms: empty, days: 0.01 });
    expect(output.actions).toEqual([]);
    expect(output.diagnostics.blockers).toEqual(['no_mature_leads']);
  });

  it('aucune commande dans un bras : pas de division par zéro, probabilité proche de 0', () => {
    const nothing = arm('C', 700, { 0: 700 });
    const output = run({ arms: [TEMOIN(), A(), B(), nothing], experiment: { autoSwitch: false } });
    expect(output.diagnostics.probBest.uar_C).toBeLessThan(0.001);
    for (const value of Object.values(output.diagnostics.expectedLossMad)) expect(Number.isFinite(value)).toBe(true);
    expect(actionsOf(output, 'pause_arm')[0]?.armId).toBe('uar_C');
  });

  it('sans témoin : aucune action, blocage nommé', () => {
    const output = run({ arms: [A(), B()] });
    expect(output.actions).toEqual([]);
    expect(output.diagnostics.blockers).toEqual(['no_control']);
  });

  it('durée maximum : alerte no_conclusion à 42 jours sans bascule, pas avant, pas avec une bascule', () => {
    const config = upsellFixedConfigSchema.parse({ decision: { max_expected_loss_pct: null } });
    expect(alerts(run({ config, days: 41.9 }), 'no_conclusion')).toEqual([]);
    const late = run({ config, days: 42 });
    expect(alerts(late, 'no_conclusion')).toHaveLength(1);
    expect(actionsOf(late, 'winner')).toEqual([]);
    expect(alerts(run({ days: 42 }), 'no_conclusion')).toEqual([]);
    const never = upsellFixedConfigSchema.parse({ decision: { max_expected_loss_pct: null, max_days: null } });
    expect(alerts(run({ config: never, days: 90 }), 'no_conclusion')).toEqual([]);
  });

  it('bras actif sans fiche depuis 48 h alors que l’expérience en reçoit plus de 100 : alerte arm_starved', () => {
    const recentAssignments = { total: 380, byArm: { uar_temoin: 130, uar_A: 125, uar_B: 125 } };
    const output = run({ extra: { recentAssignments }, experiment: { autoSwitch: false } });
    expect(alerts(output, 'arm_starved').map((a) => a.armId)).toEqual(['uar_C']);
    const quiet = { total: 100, byArm: { uar_temoin: 50, uar_A: 50 } };
    expect(alerts(run({ extra: { recentAssignments: quiet } }), 'arm_starved')).toEqual([]);
    expect(alerts(run({ extra: { recentAssignments }, days: 1.5 }), 'arm_starved')).toEqual([]);
    expect(alerts(run(), 'arm_starved')).toEqual([]);
  });

  it('l’ordre des bras reçus ne change rien', () => {
    const shuffled = [C(), TEMOIN(), B(), A()];
    expect(run({ arms: shuffled })).toEqual(run());
  });
});

describe('decide — après la bascule (expérience completed)', () => {
  const completedArms = () => [
    { ...TEMOIN(), weightBp: 1000 },
    { ...A(), status: 'winner' as const, weightBp: 9000 },
    { ...B(), status: 'stopped' as const, weightBp: 0 },
    { ...C(), status: 'stopped' as const, weightBp: 0 },
  ];
  const completed = (days: number, extra: Overrides['extra'] = {}, autoSwitch = true) =>
    run({
      arms: completedArms(),
      days: 14 + days,
      experiment: { status: 'completed', winnerArmId: 'uar_A', winnerAt: at(14), autoSwitch },
      extra,
    });

  it('aucun nouveau gagnant, aucun poids ; revenu du gagnant contre le témoin dans les diagnostics', () => {
    const output = completed(3);
    expect(output.actions).toEqual([]);
    expect(output.diagnostics.blockers).toEqual(['completed']);
    expect(Object.keys(output.diagnostics.probBest).sort()).toEqual(['uar_A', 'uar_temoin']);
  });

  it('garde-fou du gagnant sur les fiches depuis la bascule : alerte au-delà de 90 %', () => {
    const sinceWinner = { winner: { n: 4000, orders: 2067 }, control: { n: 450, orders: 257 } };
    const output = completed(5, { sinceWinner });
    const probability = output.diagnostics.orderRateDropProb.uar_A ?? 0;
    expect(probability).toBeGreaterThan(0.9);
    expect(probability).toBeLessThanOrEqual(0.975);
    expect(output.actions).toEqual([{ kind: 'alert', code: 'winner_guardrail', armId: 'uar_A', value: probability }]);
  });

  it('au-delà de 97,5 % avec auto_switch : gagnant en pause, témoin à 10 000 ; sans auto_switch : alerte seule', () => {
    const sinceWinner = { winner: { n: 4000, orders: 1960 }, control: { n: 450, orders: 257 } };
    const output = completed(5, { sinceWinner });
    expect(output.actions.map((a) => a.kind)).toEqual(['pause_arm', 'weights', 'alert']);
    expect(actionsOf(output, 'weights')[0]).toEqual({
      kind: 'weights',
      weightsBp: { uar_temoin: 10_000, uar_A: 0, uar_B: 0, uar_C: 0 },
      reason: 'pause',
    });
    const manual = completed(5, { sinceWinner }, false);
    expect(manual.actions.map((a) => a.kind)).toEqual(['alert']);
    expect(alerts(manual, 'winner_guardrail')).toHaveLength(1);
  });

  it('jamais avant 400 fiches mûres depuis la bascule, dans le gagnant et dans le témoin', () => {
    const sinceWinner = { winner: { n: 3000, orders: 1300 }, control: { n: 399, orders: 228 } };
    expect(completed(5, { sinceWinner }).actions).toEqual([]);
  });

  it('rappel de livraison 14 jours après la bascule', () => {
    expect(alerts(completed(13.9), 'delivery_check_due')).toEqual([]);
    const due = alerts(completed(14), 'delivery_check_due');
    expect(due).toHaveLength(1);
    expect(due[0]?.armId).toBe('uar_A');
  });

  it('le témoin a gagné : ni garde-fou ni rappel', () => {
    const output = run({
      arms: [{ ...TEMOIN(), status: 'winner', weightBp: 10_000 }, { ...A(), status: 'stopped', weightBp: 0 }],
      days: 40,
      experiment: { status: 'completed', winnerArmId: 'uar_temoin', winnerAt: at(14) },
    });
    expect(output.actions).toEqual([]);
  });
});

describe('decide — pure et déterministe', () => {
  it.each(['fixed', 'test_and_roll', 'thompson'] as const)(
    '%s : mêmes entrées et même graine, même sortie, deux fois de suite',
    (strategy) => {
      const first = run({ strategy });
      const second = run({ strategy });
      expect(second).toEqual(first);
      expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    },
  );

  it('autre graine : mêmes actions sur l’exemple, diagnostics voisins', () => {
    const first = run();
    const other = run({ seed: 12345 });
    expect(other.actions.map((a) => a.kind)).toEqual(first.actions.map((a) => a.kind));
    expect(other.diagnostics.probBest.uar_A).not.toBe(first.diagnostics.probBest.uar_A);
    expect(Math.abs((other.diagnostics.probBest.uar_A ?? 0) - (first.diagnostics.probBest.uar_A ?? 0))).toBeLessThan(0.03);
  });

  it('l’entrée n’est pas modifiée', () => {
    const base = input({ arms: [C(), TEMOIN(), B(), A()] });
    const snapshot = JSON.stringify({ ...base, rng: null, arms: base.arms.map((a) => ({ ...a, amounts: [...a.amounts] })) });
    decide(base);
    expect(
      JSON.stringify({ ...base, rng: null, arms: base.arms.map((a) => ({ ...a, amounts: [...a.amounts] })) }),
    ).toBe(snapshot);
  });

  it('aucun fichier du moteur pur ne lit le hasard ni l’horloge du système', () => {
    for (const file of ['allocate.ts', 'thompson.ts', 'test-and-roll.ts', 'guardrail.ts', 'decide.ts']) {
      const source = readFileSync(resolve(__dirname, file), 'utf8');
      expect(source).not.toMatch(/Math\.random|Date\.now|new Date|crypto|process\.env/);
    }
  });

  it('coût d’un passage : 10 000 tirages, 4 bras, 5 montants, en moins d’une seconde', () => {
    const base = input();
    const started = performance.now();
    decide(base);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

// Décision CO-34 : l'admin lit l'intervalle de l'écart au témoin dans les diagnostics, sans rejouer de tirages.
describe('decide — intervalle à 95 % de l\'écart au témoin [CO-34]', () => {
  /** Centiles de l'écart, rejoués ici à partir de la même graine (les tirages de revenu sont les premiers appels au générateur). */
  function replay(set: ArmStats[], column: number, seed = SEED): { at: (q: number) => number } {
    const posterior = CONFIGS.fixed.posterior;
    const draws = posteriorMeanDraws(
      set,
      { draws: posterior.draws, priorPseudoCount: posterior.prior_pseudo_count, maxDistinctAmounts: posterior.max_distinct_amounts },
      mulberry32(seed),
    );
    const gaps = draws.map((row) => (row[column] ?? 0) - (row[0] ?? 0)).sort((a, b) => a - b);
    return { at: (q) => gaps[Math.min(gaps.length - 1, Math.floor(q * gaps.length))] ?? 0 };
  }

  it('rendu pour chaque encadré actif, jamais pour le témoin ; égal aux centiles 2,5 et 97,5 des tirages, tirage par tirage', () => {
    const { diagnostics } = run();
    expect(Object.keys(diagnostics.gapInterval95Mad).sort()).toEqual(['uar_A', 'uar_B', 'uar_C']);
    const set = [TEMOIN(), A(), B(), C()];
    set.slice(1).forEach((entry, index) => {
      const centiles = replay(set, index + 1);
      expect(diagnostics.gapInterval95Mad[entry.armId]).toEqual([centiles.at(0.025), centiles.at(0.975)]);
    });
  });

  it('contient l\'écart des moyennes, et il est plus large que l\'intervalle à 90 % du même écart', () => {
    const { diagnostics } = run();
    const [low, high] = diagnostics.gapInterval95Mad.uar_A ?? [0, 0];
    const gap = (diagnostics.meanMad.uar_A ?? 0) - (diagnostics.meanMad.uar_temoin ?? 0);
    expect(low).toBeLessThan(gap);
    expect(high).toBeGreaterThan(gap);
    const centiles = replay([TEMOIN(), A(), B(), C()], 1);
    expect(low).toBeLessThan(centiles.at(0.05));
    expect(high).toBeGreaterThan(centiles.at(0.95));
  });

  it('n\'ajoute aucun appel au générateur : le garde-fou du premier encadré est tiré juste après les tirages de revenu', () => {
    const set = [TEMOIN(), A(), B(), C()];
    const posterior = CONFIGS.fixed.posterior;
    const rng = mulberry32(SEED);
    posteriorMeanDraws(set, { draws: posterior.draws, priorPseudoCount: posterior.prior_pseudo_count, maxDistinctAmounts: posterior.max_distinct_amounts }, rng);
    const expected = orderRateDropProbability(set[1] as ArmStats, set[0] as ArmStats, 150, posterior.draws, rng);
    expect(run().diagnostics.orderRateDropProb.uar_A).toBe(expected);
  });

  it('bras en pause : pas d\'écart ; expérience basculée : écart du gagnant seul ; aucune fiche mûre : aucun', () => {
    const paused = run({ arms: [TEMOIN(), A(), arm('B', 700, { 0: 308, 9900: 392 }, { status: 'paused', weightBp: 0 })] });
    expect(Object.keys(paused.diagnostics.gapInterval95Mad)).toEqual(['uar_A']);

    const completed = run({
      arms: [TEMOIN(), arm('A', 700, { 0: 295, 9900: 310, 15800: 35, 19900: 53, 29800: 7 }, { status: 'winner' }), arm('B', 700, { 0: 308, 9900: 392 }, { status: 'stopped', weightBp: 0 })],
      experiment: { status: 'completed', winnerArmId: 'uar_A', winnerAt: at(10) },
    });
    expect(Object.keys(completed.diagnostics.gapInterval95Mad)).toEqual(['uar_A']);

    const empty = run({ arms: [arm('temoin', 0, {}), arm('A', 0, {})] });
    expect(empty.diagnostics.gapInterval95Mad).toEqual({});
  });
});
