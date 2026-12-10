// @vitest-environment node
/**
 * Tirage du bras (UPS-016) : stabilité, parts conformes aux poids sur des
 * graines aléatoires et sur des graines qui se suivent, refus des poids faux.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { allocate, bucketBp, compareArms, hash32, type AllocArm } from './allocate';

const KEY = 'duo-premier-test';

/** Générateur à graine fixe, propre au test (mulberry32). */
function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function arms(weights: Record<string, number>): AllocArm[] {
  return Object.entries(weights).map(([key, weightBp]) => ({
    id: `uar_${key}`,
    key,
    isControl: key === 'temoin',
    weightBp,
  }));
}

/** Parts observées, en points de pourcentage, par identifiant de bras. */
function shares(seeds: readonly string[], list: readonly AllocArm[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const arm of list) counts[arm.id] = 0;
  for (const seed of seeds) {
    const result = allocate(KEY, seed, list);
    if (!result.ok) throw new Error(`tirage refusé : ${result.reason}`);
    counts[result.armId] = (counts[result.armId] ?? 0) + 1;
  }
  const out: Record<string, number> = {};
  for (const [id, count] of Object.entries(counts)) out[id] = (100 * count) / seeds.length;
  return out;
}

function randomSeeds(count: number, seed: number): string[] {
  const next = seededRandom(seed);
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    let text = '';
    for (let c = 0; c < 21; c += 1) text += alphabet.charAt(Math.floor(next() * alphabet.length));
    out.push(text);
  }
  return out;
}

describe('hash32 et bucketBp', () => {
  it('rend un entier non signé de 32 bits, stable', () => {
    const h = hash32('fg_aid_exemple');
    expect(Number.isInteger(h)).toBe(true);
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThanOrEqual(0xffffffff);
    expect(hash32('fg_aid_exemple')).toBe(h);
    expect(hash32('fg_aid_exemplf')).not.toBe(h);
  });

  it('rend une case de 0 à 9 999, qui dépend de la clé d’expérience', () => {
    const seeds = randomSeeds(2_000, 7);
    let different = 0;
    for (const seed of seeds) {
      const bucket = bucketBp(KEY, seed);
      expect(bucket).toBeGreaterThanOrEqual(0);
      expect(bucket).toBeLessThan(10_000);
      if (bucketBp('autre-experience', seed) !== bucket) different += 1;
    }
    // Deux expériences tirent indépendamment : presque toutes les cases diffèrent.
    expect(different).toBeGreaterThan(1_990);
  });
});

describe('allocate', () => {
  const equal = arms({ temoin: 2500, A: 2500, B: 2500, C: 2500 });

  it('même graine, même bras, quel que soit l’ordre des bras reçus', () => {
    const reversed = [...equal].reverse();
    for (const seed of randomSeeds(500, 11)) {
      const first = allocate(KEY, seed, equal);
      expect(allocate(KEY, seed, equal)).toEqual(first);
      expect(allocate(KEY, seed, reversed)).toEqual(first);
    }
  });

  it('place le témoin sur les premières cases, puis les bras par clé croissante', () => {
    const list = arms({ B: 2500, temoin: 2500, C: 2500, A: 2500 });
    expect([...list].sort(compareArms).map((a) => a.key)).toEqual(['temoin', 'A', 'B', 'C']);
    for (const seed of randomSeeds(2_000, 13)) {
      const result = allocate(KEY, seed, list);
      if (!result.ok) throw new Error(result.reason);
      const expected = ['uar_temoin', 'uar_A', 'uar_B', 'uar_C'][Math.floor(result.bucket / 2500)];
      expect(result.armId).toBe(expected);
    }
  });

  it('100 000 graines aléatoires : parts à ± 0,5 point des poids égaux', () => {
    const observed = shares(randomSeeds(100_000, 20261210), equal);
    for (const arm of equal) expect(Math.abs((observed[arm.id] ?? 0) - 25)).toBeLessThanOrEqual(0.5);
  });

  it('100 000 graines aléatoires : parts à ± 0,5 point de poids inégaux', () => {
    const list = arms({ temoin: 2500, A: 4532, B: 1943, C: 1025 });
    const observed = shares(randomSeeds(100_000, 42), list);
    for (const arm of list) {
      expect(Math.abs((observed[arm.id] ?? 0) - arm.weightBp / 100)).toBeLessThanOrEqual(0.5);
    }
  });

  it('graines qui se suivent (x-0001 … x-9999) : parts à ± 1,5 point', () => {
    const seeds: string[] = [];
    for (let i = 1; i <= 9_999; i += 1) seeds.push(`x-${String(i).padStart(4, '0')}`);
    const observed = shares(seeds, equal);
    for (const arm of equal) expect(Math.abs((observed[arm.id] ?? 0) - 25)).toBeLessThanOrEqual(1.5);
  });

  it('une visiteuse du témoin y reste quand les poids des autres changent', () => {
    const after = arms({ temoin: 2500, A: 5336, B: 2164, C: 0 });
    let controls = 0;
    for (const seed of randomSeeds(5_000, 17)) {
      const before = allocate(KEY, seed, equal);
      const next = allocate(KEY, seed, after);
      if (!before.ok || !next.ok) throw new Error('tirage refusé');
      if (before.armId === 'uar_temoin') {
        controls += 1;
        expect(next.armId).toBe('uar_temoin');
      } else {
        expect(next.armId).not.toBe('uar_temoin');
      }
    }
    expect(controls).toBeGreaterThan(1_000);
  });

  it('un bras de poids 0 n’est jamais tiré', () => {
    const list = arms({ temoin: 2500, A: 7500, B: 0, C: 0 });
    const observed = shares(randomSeeds(20_000, 19), list);
    expect(observed.uar_B).toBe(0);
    expect(observed.uar_C).toBe(0);
  });

  it('somme des poids différente de 10 000 : résultat d’erreur, pas d’exception', () => {
    expect(allocate(KEY, 's', arms({ temoin: 2500, A: 2500, B: 2500, C: 2499 }))).toEqual({
      ok: false,
      reason: 'weights_sum_invalid',
    });
    expect(allocate(KEY, 's', arms({ temoin: 5000, A: 5001 }))).toEqual({ ok: false, reason: 'weights_sum_invalid' });
    expect(allocate(KEY, 's', arms({ temoin: 0, A: 0 }))).toEqual({ ok: false, reason: 'weights_sum_zero' });
    expect(allocate(KEY, 's', [])).toEqual({ ok: false, reason: 'no_arms' });
  });

  it('poids négatif ou non entier : refusé, même si la somme tombe juste', () => {
    expect(allocate(KEY, 's', arms({ temoin: 10_500, A: -500 }))).toEqual({ ok: false, reason: 'weights_sum_invalid' });
    expect(allocate(KEY, 's', arms({ temoin: 4999.5, A: 5000.5 }))).toEqual({
      ok: false,
      reason: 'weights_sum_invalid',
    });
    expect(allocate(KEY, 's', arms({ temoin: Number.NaN, A: 10_000 }))).toEqual({
      ok: false,
      reason: 'weights_sum_invalid',
    });
  });

  it('le fichier ne lit ni le hasard ni l’horloge', () => {
    const source = readFileSync(resolve(__dirname, 'allocate.ts'), 'utf8');
    expect(source).not.toMatch(/Math\.random|Date\.now|new Date/);
  });
});
