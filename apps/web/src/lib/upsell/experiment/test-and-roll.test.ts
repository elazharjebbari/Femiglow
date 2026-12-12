// @vitest-environment node
/**
 * Essai puis bascule (UPS-017) : tailles de strategies.md §5, fin de l'essai,
 * choix du bras sans seuil de probabilité (AR22).
 */
import { describe, expect, it } from 'vitest';

import {
  pickTestAndRollArm,
  resolveTestSize,
  testPhaseOver,
  testSizePerArm,
  type TestAndRollCandidate,
} from './test-and-roll';

describe('testSizePerArm', () => {
  it.each([
    [9_000, 62.5, 3, 715],
    [18_000, 62.5, 3, 1_110],
    // strategies.md §5 écrit 1 679 ; la formule donne 1 677,53, donc 1 678 (écart noté au compte rendu).
    [36_000, 62.5, 3, 1_678],
    [18_000, 62.5, 2, 1_489],
    [18_000, 62.5, 5, 730],
  ])('N = %d, s = %d, σ = %d → %d fiches par bras', (population, sd, priorSd, expected) => {
    expect(testSizePerArm({ population, sd, priorSd })).toBe(expected);
  });

  it('entrée invalide : 0, sans exception', () => {
    expect(testSizePerArm({ population: 0, sd: 62.5, priorSd: 3 })).toBe(0);
    expect(testSizePerArm({ population: 18_000, sd: 0, priorSd: 3 })).toBe(0);
    expect(testSizePerArm({ population: 18_000, sd: 62.5, priorSd: 0 })).toBe(0);
    expect(testSizePerArm({ population: Number.NaN, sd: 62.5, priorSd: 3 })).toBe(0);
    expect(testSizePerArm({ population: Number.POSITIVE_INFINITY, sd: 62.5, priorSd: 3 })).toBe(0);
  });
});

describe('resolveTestSize', () => {
  it('jamais sous 400 fiches mûres par bras', () => {
    expect(resolveTestSize(1_110, 400)).toBe(1_110);
    expect(resolveTestSize(250, 400)).toBe(400);
    expect(resolveTestSize(null, 400)).toBe(400);
    expect(resolveTestSize(undefined, 400)).toBe(400);
    expect(resolveTestSize(Number.NaN, 400)).toBe(400);
  });
});

describe('testPhaseOver', () => {
  const arms = [
    { status: 'active' as const, n: 1_200 },
    { status: 'active' as const, n: 1_115 },
    { status: 'paused' as const, n: 300 },
  ];

  it('finie quand les jours sont écoulés et que chaque bras actif a la taille', () => {
    expect(testPhaseOver(arms, 1_110, 23, 7)).toBe(true);
  });

  it('pas finie : jours manquants, ou un bras actif sous la taille', () => {
    expect(testPhaseOver(arms, 1_110, 6.99, 7)).toBe(false);
    expect(testPhaseOver(arms, 1_116, 23, 7)).toBe(false);
    expect(testPhaseOver(arms, 1_110, Number.NaN, 7)).toBe(false);
  });

  it('un bras en pause ne retarde pas la fin ; sans bras actif, jamais finie', () => {
    expect(testPhaseOver(arms, 1_115, 7, 7)).toBe(true);
    expect(testPhaseOver([{ status: 'paused', n: 5_000 }], 400, 30, 7)).toBe(false);
    expect(testPhaseOver([], 400, 30, 7)).toBe(false);
  });
});

describe('pickTestAndRollArm', () => {
  const candidate = (key: string, meanMad: number, guardrailOk = true): TestAndRollCandidate => ({
    armId: `uar_${key}`,
    key,
    isControl: key === 'temoin',
    meanMad,
    guardrailOk,
  });

  it('retient la meilleure moyenne, sans seuil de probabilité', () => {
    const picked = pickTestAndRollArm([candidate('temoin', 65.0), candidate('A', 65.01), candidate('B', 64.9)]);
    expect(picked?.key).toBe('A');
  });

  it('écarte un bras dont le garde-fou n’est pas respecté, même s’il rapporte plus', () => {
    const picked = pickTestAndRollArm([candidate('temoin', 65), candidate('A', 80, false), candidate('B', 66)]);
    expect(picked?.key).toBe('B');
  });

  it('le témoin peut être retenu', () => {
    expect(pickTestAndRollArm([candidate('temoin', 65), candidate('A', 61)])?.isControl).toBe(true);
  });

  it('égalité : le témoin d’abord, puis la plus petite clé', () => {
    expect(pickTestAndRollArm([candidate('B', 66), candidate('A', 66)])?.key).toBe('A');
    expect(pickTestAndRollArm([candidate('A', 66), candidate('temoin', 66)])?.key).toBe('temoin');
  });

  it('aucun candidat admissible : null', () => {
    expect(pickTestAndRollArm([])).toBeNull();
    expect(pickTestAndRollArm([candidate('A', 70, false)])).toBeNull();
    expect(pickTestAndRollArm([candidate('A', Number.NaN)])).toBeNull();
  });
});
