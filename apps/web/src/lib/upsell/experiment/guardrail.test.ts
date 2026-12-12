// @vitest-environment node
/**
 * Garde-fou et contrôle de répartition (UPS-018) : exemple chiffré de
 * strategies.md §4, khi-deux contre des valeurs de table, attendu nul ignoré.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { chiSquareSurvival, orderRateDropProbability, srmCheck } from './guardrail';
import { mulberry32 } from './thompson';

const SEED = 42;
const DRAWS = 20_000;
const MARGIN_BP = 150;
const CONTROL = { n: 700, orders: 399 };

describe('orderRateDropProbability', () => {
  it.each([
    ['A', 405, 0.184],
    ['B', 392, 0.423],
    ['C', 362, 0.924],
  ])('exemple de strategies.md §4, bras %s : à ± 0,01', (_key, orders, expected) => {
    const p = orderRateDropProbability({ n: 700, orders }, CONTROL, MARGIN_BP, DRAWS, mulberry32(SEED));
    expect(Math.abs(p - expected)).toBeLessThanOrEqual(0.01);
  });

  it('même graine, même probabilité ; autre graine, valeur voisine', () => {
    const first = orderRateDropProbability({ n: 700, orders: 392 }, CONTROL, MARGIN_BP, 5_000, mulberry32(SEED));
    const again = orderRateDropProbability({ n: 700, orders: 392 }, CONTROL, MARGIN_BP, 5_000, mulberry32(SEED));
    const other = orderRateDropProbability({ n: 700, orders: 392 }, CONTROL, MARGIN_BP, 5_000, mulberry32(SEED + 1));
    expect(again).toBe(first);
    expect(other).not.toBe(first);
    expect(Math.abs(other - first)).toBeLessThan(0.04);
  });

  it('un bras qui casse la commande de 8 points à 700 fiches : au-delà de 97,5 %', () => {
    const p = orderRateDropProbability({ n: 700, orders: 343 }, CONTROL, MARGIN_BP, DRAWS, mulberry32(SEED));
    expect(p).toBeGreaterThan(0.975);
  });

  it('bras identique au témoin : loin des seuils (≈ 29 %)', () => {
    const p = orderRateDropProbability(CONTROL, CONTROL, MARGIN_BP, DRAWS, mulberry32(SEED));
    expect(p).toBeGreaterThan(0.2);
    expect(p).toBeLessThan(0.4);
  });

  it('marge plus large : probabilité plus basse', () => {
    const narrow = orderRateDropProbability({ n: 700, orders: 362 }, CONTROL, 150, DRAWS, mulberry32(SEED));
    const wide = orderRateDropProbability({ n: 700, orders: 362 }, CONTROL, 500, DRAWS, mulberry32(SEED));
    expect(wide).toBeLessThan(narrow);
  });

  it('effectifs nuls ou incohérents : un nombre entre 0 et 1, sans exception', () => {
    const rng = mulberry32(SEED);
    for (const arm of [{ n: 0, orders: 0 }, { n: 10, orders: 25 }, { n: -5, orders: 3 }, { n: Number.NaN, orders: 1 }]) {
      const p = orderRateDropProbability(arm, { n: 0, orders: 0 }, MARGIN_BP, 500, rng);
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(1);
    }
    expect(orderRateDropProbability(CONTROL, CONTROL, MARGIN_BP, 0, rng)).toBe(0);
  });
});

describe('chiSquareSurvival', () => {
  it('khi-deux 1,000 à 3 degrés de liberté → 0,8013 (± 0,0005)', () => {
    expect(Math.abs(chiSquareSurvival(1.0, 3) - 0.8013)).toBeLessThanOrEqual(0.0005);
  });

  it.each([
    [3.841, 1, 0.05],
    [5.991, 2, 0.05],
    [7.815, 3, 0.05],
    [11.345, 3, 0.01],
    [16.266, 3, 0.001],
    [9.488, 4, 0.05],
    [18.307, 10, 0.05],
  ])('valeur de table : khi-deux %d à %d degrés → %d', (x, df, expected) => {
    expect(Math.abs(chiSquareSurvival(x, df) - expected) / expected).toBeLessThan(0.002);
  });

  it('2 degrés de liberté : exp(−x/2) exactement', () => {
    for (const x of [0.5, 2, 7.3, 24.57]) expect(chiSquareSurvival(x, 2)).toBeCloseTo(Math.exp(-x / 2), 12);
  });

  it('bornes : 1 en 0, décroissante, jamais hors de [0, 1]', () => {
    expect(chiSquareSurvival(0, 3)).toBe(1);
    expect(chiSquareSurvival(-4, 3)).toBe(1);
    let previous = 1;
    for (let x = 0.25; x <= 60; x += 0.25) {
      const p = chiSquareSurvival(x, 3);
      expect(p).toBeLessThanOrEqual(previous);
      expect(p).toBeGreaterThanOrEqual(0);
      previous = p;
    }
    expect(chiSquareSurvival(1, 0)).toBe(1);
    expect(chiSquareSurvival(Number.NaN, 3)).toBe(1);
  });
});

describe('srmCheck', () => {
  it('exemples de regle-arret-bascule.md §4', () => {
    const expected = [700, 700, 700, 700];
    expect(srmCheck([700, 700, 700, 700], expected)).toEqual({ chi2: 0, df: 3, pValue: 1 });

    const close = srmCheck([742, 705, 611, 742], expected);
    expect(close.chi2).toBeCloseTo(16.39, 2);
    expect(close.df).toBe(3);
    expect(close.pValue).toBeCloseTo(0.00094, 5);
    expect(close.pValue).toBeGreaterThan(0.0005);

    const alert = srmCheck([750, 710, 590, 750], expected);
    expect(alert.chi2).toBeCloseTo(24.57, 2);
    expect(alert.pValue).toBeCloseTo(0.000019, 6);
    expect(alert.pValue).toBeLessThan(0.0005);
  });

  it('effectif attendu nul : bras ignoré, pas de division par zéro', () => {
    const result = srmCheck([742, 705, 611, 742, 12], [700, 700, 700, 700, 0]);
    expect(result.df).toBe(3);
    expect(result.chi2).toBeCloseTo(16.39, 2);
    expect(Number.isFinite(result.pValue)).toBe(true);
  });

  it('moins de deux bras comptés : aucun test', () => {
    expect(srmCheck([500, 3], [500, 0])).toEqual({ chi2: 0, df: 0, pValue: 1 });
    expect(srmCheck([], [])).toEqual({ chi2: 0, df: 0, pValue: 1 });
    expect(srmCheck([10, 10], [Number.NaN, -3])).toEqual({ chi2: 0, df: 0, pValue: 1 });
  });

  it('parts inégales : attendu suivant les poids', () => {
    // 2 800 fiches, poids 2 500 / 4 532 / 1 943 / 1 025.
    const expected = [700, 1268.96, 544.04, 287];
    const ok = srmCheck([705, 1260, 548, 287], expected);
    expect(ok.pValue).toBeGreaterThan(0.5);
    const broken = srmCheck([705, 1380, 548, 167], expected);
    expect(broken.pValue).toBeLessThan(0.0005);
  });
});

describe('pureté', () => {
  it('le fichier ne lit ni le hasard ni l’horloge du système', () => {
    const source = readFileSync(resolve(__dirname, 'guardrail.ts'), 'utf8');
    expect(source).not.toMatch(/Math\.random|Date\.now|new Date|crypto/);
  });
});
