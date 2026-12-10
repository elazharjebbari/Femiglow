// @vitest-environment node
/**
 * Calcul a posteriori et poids du bandit (UPS-017) : déterminisme, lois de
 * base, exemple chiffré de strategies.md (§4 et §6), plancher et somme des poids.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  drawsInterval,
  expectedLoss,
  mulberry32,
  observedMeanMad,
  posteriorMeanDraws,
  posteriorMeans,
  probabilityBest,
  sampleGamma,
  sampleNormal,
  seedFrom,
  thompsonWeights,
  type PosteriorArm,
} from './thompson';

const SEED = 42;
const OPTS = { draws: 20_000, priorPseudoCount: 2 };

function arm(n: number, amounts: Record<number, number>): PosteriorArm {
  return { n, amounts: new Map(Object.entries(amounts).map(([k, v]) => [Number(k), v])) };
}

/** Exemple de strategies.md §4 : jour 14, 4 bras de 700 fiches. Ordre : témoin, A, B, C. */
const EXAMPLE: PosteriorArm[] = [
  arm(700, { 0: 301, 9900: 339, 19900: 60 }),
  arm(700, { 0: 295, 9900: 310, 15800: 35, 19900: 53, 29800: 7 }),
  arm(700, { 0: 308, 9900: 305, 15800: 27, 19900: 55, 29800: 5 }),
  arm(700, { 0: 338, 9900: 284, 15800: 23, 19900: 50, 29800: 5 }),
];

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

describe('générateur à graine', () => {
  it('même graine, même suite ; autre graine, autre suite', () => {
    const a = mulberry32(SEED);
    const b = mulberry32(SEED);
    const c = mulberry32(SEED + 1);
    const seqA = Array.from({ length: 50 }, () => a.next());
    expect(Array.from({ length: 50 }, () => b.next())).toEqual(seqA);
    expect(Array.from({ length: 50 }, () => c.next())).not.toEqual(seqA);
    for (const u of seqA) {
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThan(1);
    }
  });

  it('seedFrom rend un entier non signé stable', () => {
    const seed = seedFrom('uex_abc|2026-12-10T11');
    expect(seedFrom('uex_abc|2026-12-10T11')).toBe(seed);
    expect(seedFrom('uex_abc|2026-12-10T12')).not.toBe(seed);
    expect(Number.isInteger(seed)).toBe(true);
    expect(seed).toBeGreaterThanOrEqual(0);
  });

  it('aucun appel au hasard ni à l’horloge du système dans les fichiers du calcul', () => {
    for (const file of ['thompson.ts', 'test-and-roll.ts']) {
      const source = readFileSync(resolve(__dirname, file), 'utf8');
      expect(source).not.toMatch(/Math\.random|Date\.now|new Date|crypto/);
    }
  });
});

describe('lois de base', () => {
  it('sampleNormal : moyenne ≈ 0, variance ≈ 1', () => {
    const rng = mulberry32(SEED);
    const values = Array.from({ length: 50_000 }, () => sampleNormal(rng));
    const mean = sum(values) / values.length;
    const variance = sum(values.map((v) => (v - mean) ** 2)) / values.length;
    expect(Math.abs(mean)).toBeLessThan(0.02);
    expect(Math.abs(variance - 1)).toBeLessThan(0.03);
  });

  it.each([0.05, 0.5, 1, 2.5, 30, 400])('sampleGamma(%s) : moyenne ≈ forme, variance ≈ forme', (shape) => {
    const rng = mulberry32(SEED);
    const values = Array.from({ length: 40_000 }, () => sampleGamma(shape, rng));
    const mean = sum(values) / values.length;
    const variance = sum(values.map((v) => (v - mean) ** 2)) / values.length;
    expect(Math.abs(mean - shape)).toBeLessThan(0.03 * shape + 0.005);
    expect(Math.abs(variance - shape)).toBeLessThan(0.08 * shape + 0.01);
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
  });

  it('sampleGamma : forme nulle, négative ou non finie → 0, sans tirage', () => {
    let calls = 0;
    const rng = { next: () => ((calls += 1), 0.5) };
    expect(sampleGamma(0, rng)).toBe(0);
    expect(sampleGamma(-1, rng)).toBe(0);
    expect(sampleGamma(Number.NaN, rng)).toBe(0);
    expect(sampleGamma(Number.POSITIVE_INFINITY, rng)).toBe(0);
    expect(calls).toBe(0);
  });
});

describe('posteriorMeanDraws', () => {
  it('même graine, mêmes tirages', () => {
    const first = posteriorMeanDraws(EXAMPLE, { draws: 500, priorPseudoCount: 2 }, mulberry32(SEED));
    const second = posteriorMeanDraws(EXAMPLE, { draws: 500, priorPseudoCount: 2 }, mulberry32(SEED));
    expect(second).toEqual(first);
    expect(first).toHaveLength(500);
    expect(first[0]).toHaveLength(4);
    const other = posteriorMeanDraws(EXAMPLE, { draws: 500, priorPseudoCount: 2 }, mulberry32(SEED + 1));
    expect(other).not.toEqual(first);
  });

  it('K02 observé de l’exemple : 65,00 / 69,79 / 66,99 / 61,70', () => {
    expect(EXAMPLE.map((a) => Number(observedMeanMad(a).toFixed(2)))).toEqual([65.0, 69.79, 66.99, 61.7]);
  });

  it('moyenne a posteriori exacte proche du K02 observé (l’a priori pèse 2 fiches sur 700)', () => {
    const means = posteriorMeans(EXAMPLE, { priorPseudoCount: 2 });
    const observed = EXAMPLE.map(observedMeanMad);
    means.forEach((mean, index) => expect(Math.abs(mean - (observed[index] ?? 0))).toBeLessThan(0.03));
    // La moyenne des tirages rejoint la moyenne exacte.
    const draws = posteriorMeanDraws(EXAMPLE, OPTS, mulberry32(SEED));
    means.forEach((mean, index) => {
      const drawn = sum(draws.map((row) => row[index] ?? 0)) / draws.length;
      expect(Math.abs(drawn - mean)).toBeLessThan(0.1);
    });
  });

  it('exemple de strategies.md §4 : probabilité d’être le meilleur et perte attendue à ± 0,01', () => {
    const draws = posteriorMeanDraws(EXAMPLE, OPTS, mulberry32(SEED));
    const prob = probabilityBest(draws);
    const expectedProb = [0.051, 0.75, 0.194, 0.004];
    prob.forEach((p, index) => expect(Math.abs(p - (expectedProb[index] ?? 0))).toBeLessThanOrEqual(0.01));
    expect(sum(prob)).toBeCloseTo(1, 10);

    // Pertes en MAD par fiche du document : 5,33 / 0,51 / 3,36 / 8,63 (un seul passage de 20 000
    // tirages). Valeurs recalculées sur 300 000 tirages en Python : 5,30 / 0,53 / 3,31 / 8,60.
    // Tolérance : ± 0,06 MAD autour du document, soit le bruit de deux passages de 20 000 tirages.
    const loss = expectedLoss(draws);
    const expectedLossMad = [5.33, 0.51, 3.36, 8.63];
    loss.forEach((l, index) => expect(Math.abs(l - (expectedLossMad[index] ?? 0))).toBeLessThanOrEqual(0.06));
    // La règle AR02 de l'exemple tient : perte de A ≤ 1 % du revenu par fiche du témoin (0,65).
    expect(loss[1]).toBeLessThanOrEqual(0.65);
  });

  it('exemple de strategies.md §6 : parmi les encadrés, A 78,5 %, B 21,0 %, C 0,6 % à ± 0,01', () => {
    const draws = posteriorMeanDraws(EXAMPLE, OPTS, mulberry32(SEED));
    const amongOffers = probabilityBest(draws, [1, 2, 3]);
    const expected = [0.785, 0.21, 0.006];
    amongOffers.forEach((p, index) => expect(Math.abs(p - (expected[index] ?? 0))).toBeLessThanOrEqual(0.01));
    expect(sum(amongOffers)).toBeCloseTo(1, 10);
    // Sans C (en pause) : 78,8 % et 21,2 %.
    const withoutC = probabilityBest(draws, [1, 2]);
    expect(Math.abs((withoutC[0] ?? 0) - 0.788)).toBeLessThanOrEqual(0.01);
    expect(Math.abs((withoutC[1] ?? 0) - 0.212)).toBeLessThanOrEqual(0.01);
  });

  it('deux bras identiques : probabilité ≈ 0,5 et pertes égales', () => {
    const twin = arm(700, { 0: 301, 9900: 339, 19900: 60 });
    const draws = posteriorMeanDraws([twin, twin], OPTS, mulberry32(SEED));
    const prob = probabilityBest(draws);
    expect(Math.abs((prob[0] ?? 0) - 0.5)).toBeLessThan(0.015);
    expect(Math.abs((prob[1] ?? 0) - 0.5)).toBeLessThan(0.015);
    const loss = expectedLoss(draws);
    expect(Math.abs((loss[0] ?? 0) - (loss[1] ?? 0))).toBeLessThan(0.1);
  });

  it('un bras sans aucune commande : moyenne proche de 0, probabilité proche de 0, pas de division par zéro', () => {
    const arms = [arm(300, { 0: 130, 9900: 170 }), arm(300, { 0: 300 })];
    const draws = posteriorMeanDraws(arms, { draws: 5_000, priorPseudoCount: 2 }, mulberry32(SEED));
    const prob = probabilityBest(draws);
    expect(prob[1]).toBeLessThan(0.001);
    for (const row of draws) for (const value of row) expect(Number.isFinite(value)).toBe(true);
    expect(posteriorMeans(arms, { priorPseudoCount: 2 })[1]).toBeLessThan(1);
  });

  it('aucune fiche du tout : tirages finis, a priori réparti également', () => {
    const empty = [arm(0, {}), arm(0, {})];
    const draws = posteriorMeanDraws(empty, { draws: 200, priorPseudoCount: 2 }, mulberry32(SEED));
    for (const row of draws) for (const value of row) expect(value).toBe(0);
    expect(posteriorMeanDraws([], OPTS, mulberry32(SEED))).toEqual([]);
    expect(probabilityBest([])).toEqual([]);
    expect(expectedLoss([])).toEqual([]);
  });

  it('clé 0 absente : complétée à partir de n', () => {
    const explicit = arm(700, { 0: 301, 9900: 339, 19900: 60 });
    const implicit = arm(700, { 9900: 339, 19900: 60 });
    expect(posteriorMeans([implicit, EXAMPLE[1] as PosteriorArm], { priorPseudoCount: 2 })).toEqual(
      posteriorMeans([explicit, EXAMPLE[1] as PosteriorArm], { priorPseudoCount: 2 }),
    );
  });

  it('plus de 30 montants distincts : arrondis à 10 MAD avant comptage', () => {
    const many: Record<number, number> = { 0: 100 };
    for (let i = 0; i < 40; i += 1) many[9_900 + i * 37] = 5;
    const arms = [arm(300, many), arm(300, { 0: 120, 9900: 180 })];
    const rounded = posteriorMeans(arms, { priorPseudoCount: 2, maxDistinctAmounts: 30 });
    const exact = posteriorMeans(arms, { priorPseudoCount: 2 });
    // Le revenu bouge de moins de 5 MAD par commande (demi-pas), donc de peu par fiche.
    expect(Math.abs((rounded[0] ?? 0) - (exact[0] ?? 0))).toBeLessThan(5);
    expect(rounded[0]).not.toBe(exact[0]);
    // Sous le seuil : rien n'est arrondi.
    expect(posteriorMeans(EXAMPLE, { priorPseudoCount: 2, maxDistinctAmounts: 30 })).toEqual(
      posteriorMeans(EXAMPLE, { priorPseudoCount: 2 }),
    );
  });

  it('intervalle à 90 % : encadre la moyenne, plus étroit avec plus de fiches', () => {
    const small = arm(70, { 0: 30, 9900: 34, 19900: 6 });
    const draws = posteriorMeanDraws([EXAMPLE[0] as PosteriorArm, small], OPTS, mulberry32(SEED));
    const [lowBig, highBig] = drawsInterval(draws, 0);
    const [lowSmall, highSmall] = drawsInterval(draws, 1);
    expect(lowBig).toBeLessThan(65);
    expect(highBig).toBeGreaterThan(65);
    expect(highSmall - lowSmall).toBeGreaterThan(2 * (highBig - lowBig));
    expect(drawsInterval([], 0)).toEqual([0, 0]);
  });
});

describe('probabilityBest et expectedLoss', () => {
  it('égalité : premier indice', () => {
    expect(probabilityBest([[1, 1], [2, 2]])).toEqual([1, 0]);
  });

  it('valeurs à la main', () => {
    const draws = [
      [10, 12, 8],
      [11, 9, 8],
      [10, 14, 20],
      [10, 15, 8],
    ];
    expect(probabilityBest(draws)).toEqual([0.25, 0.5, 0.25]);
    expect(expectedLoss(draws)).toEqual([(2 + 0 + 10 + 5) / 4, (0 + 2 + 6 + 0) / 4, (4 + 3 + 0 + 7) / 4]);
    expect(probabilityBest(draws, [0, 1])).toEqual([0.25, 0.75]);
  });
});

describe('thompsonWeights', () => {
  const opts = { controlBp: 2500, floorBp: 1000 };

  it('exemple de strategies.md §6 : A 4 532, B 1 943, C 1 025, somme 10 000 avec le témoin', () => {
    // Probabilités non arrondies de l'exemple (affichées 78,5 % / 21,0 % / 0,6 %).
    const weights = thompsonWeights({ A: 0.7849, B: 0.2096, C: 0.0055 }, opts);
    expect(weights).toEqual({ A: 4532, B: 1943, C: 1025 });
    expect(sum(Object.values(weights)) + opts.controlBp).toBe(10_000);
  });

  it('C en pause : A 5 336, B 2 164', () => {
    expect(thompsonWeights({ A: 0.7884, B: 0.2116 }, opts)).toEqual({ A: 5336, B: 2164 });
  });

  it('le témoin est exclu du partage : sa part ne dépend pas des probabilités', () => {
    for (const probs of [{ A: 1, B: 0 }, { A: 0.5, B: 0.5 }, { A: 0.01, B: 0.99 }]) {
      const weights = thompsonWeights(probs, opts);
      expect(sum(Object.values(weights))).toBe(10_000 - opts.controlBp);
    }
  });

  it('plancher respecté et somme exacte sur 2 000 jeux de probabilités', () => {
    const rng = mulberry32(SEED);
    for (let i = 0; i < 2_000; i += 1) {
      const count = 1 + Math.floor(rng.next() * 6);
      const controlBp = 500 + Math.floor(rng.next() * 4500);
      const raw = Array.from({ length: count }, () => rng.next() ** 4);
      const total = sum(raw);
      const probs: Record<string, number> = {};
      raw.forEach((p, index) => {
        probs[`K${index}`] = p / total;
      });
      const weights = thompsonWeights(probs, { controlBp, floorBp: 1000 });
      const floor = Math.min(1000, Math.floor((10_000 - controlBp) / count));
      expect(sum(Object.values(weights)) + controlBp).toBe(10_000);
      for (const weight of Object.values(weights)) {
        expect(Number.isInteger(weight)).toBe(true);
        expect(weight).toBeGreaterThanOrEqual(floor);
      }
    }
  });

  it('plancher réduit quand il ne tient pas : 8 encadrés, témoin à 2 500', () => {
    const probs: Record<string, number> = {};
    for (let i = 0; i < 8; i += 1) probs[`K${i}`] = i === 0 ? 1 : 0;
    const weights = thompsonWeights(probs, opts);
    expect(sum(Object.values(weights))).toBe(7_500);
    expect(Math.min(...Object.values(weights))).toBe(937);
    expect(weights.K0).toBe(937 + 4);
  });

  it('probabilités toutes nulles ou invalides : parts égales ; aucun encadré : rien', () => {
    expect(thompsonWeights({ A: 0, B: 0, C: 0 }, opts)).toEqual({ A: 2500, B: 2500, C: 2500 });
    expect(thompsonWeights({ A: Number.NaN, B: -1 }, opts)).toEqual({ A: 3750, B: 3750 });
    expect(thompsonWeights({}, opts)).toEqual({});
  });

  it('probabilités non normalisées : ramenées à leur somme', () => {
    expect(thompsonWeights({ A: 3, B: 1 }, opts)).toEqual(thompsonWeights({ A: 0.75, B: 0.25 }, opts));
  });

  it('égalité de probabilité : le reliquat va à la plus petite clé', () => {
    const weights = thompsonWeights({ B: 1 / 3, A: 1 / 3, C: 1 / 3 }, { controlBp: 2499, floorBp: 1000 });
    expect(sum(Object.values(weights))).toBe(7_501);
    expect(weights.A).toBe((weights.B ?? 0) + 1);
  });
});
