/**
 * Tirage du bras (UPS-016) — hachage d'une graine vers une case de 0 à 9 999,
 * puis lecture des poids cumulés (09-experimentation/moteur.md §2).
 *
 * Calcul pur : ni base, ni horloge, ni hasard. Le « hasard » est la graine
 * que le serveur fournit (cookie `fg_aid`, identifiant anonyme ou fiche).
 * La fonction ne lève pas : elle rend un résultat qui dit pourquoi aucun bras
 * n'est tiré. Elle ne renormalise jamais des poids faux en silence.
 */

/** Somme attendue des poids, en points de base. */
export const ALLOCATE_TOTAL_BP = 10_000;

/** FNV-1a 32 bits puis mélange final (fmix32 de MurmurHash3). Entier non signé. */
export function hash32(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Case de 0 à 9 999, stable pour un couple (expérience, graine). */
export function bucketBp(experimentKey: string, seed: string): number {
  return hash32(`${experimentKey}|${seed}`) % ALLOCATE_TOTAL_BP;
}

export interface AllocArm {
  id: string;
  key: string;
  isControl: boolean;
  /** Poids courant, en points de base. 0 pour un bras en pause ou arrêté. */
  weightBp: number;
}

export type AllocateFailure = 'no_arms' | 'weights_sum_zero' | 'weights_sum_invalid';

export type AllocateResult =
  | { ok: true; armId: string; bucket: number }
  | { ok: false; reason: AllocateFailure };

/**
 * Ordre des bras, partout dans le moteur : le témoin d'abord, puis les autres
 * par clé croissante (comparaison d'unités de code, indépendante de la langue
 * du serveur). L'ordre ne dépend ni de la base ni de la date de création.
 */
export function compareArms(
  a: { key: string; isControl: boolean },
  b: { key: string; isControl: boolean },
): number {
  if (a.isControl !== b.isControl) return a.isControl ? -1 : 1;
  if (a.key < b.key) return -1;
  if (a.key > b.key) return 1;
  return 0;
}

/**
 * Tire un bras. Le témoin occupe toujours les premières cases : tant que sa
 * part ne change pas, une visiteuse du témoin y reste, quoi qu'il arrive aux
 * autres poids.
 */
export function allocate(experimentKey: string, seed: string, arms: readonly AllocArm[]): AllocateResult {
  if (arms.length === 0) return { ok: false, reason: 'no_arms' };

  let sum = 0;
  for (const arm of arms) {
    // Un poids négatif ou non entier n'est jamais corrigé ici.
    if (!Number.isInteger(arm.weightBp) || arm.weightBp < 0) return { ok: false, reason: 'weights_sum_invalid' };
    sum += arm.weightBp;
  }
  if (sum === 0) return { ok: false, reason: 'weights_sum_zero' };
  if (sum !== ALLOCATE_TOTAL_BP) return { ok: false, reason: 'weights_sum_invalid' };

  const bucket = bucketBp(experimentKey, seed);
  const ordered = [...arms].sort(compareArms);
  let cumulative = 0;
  for (const arm of ordered) {
    cumulative += arm.weightBp;
    if (bucket < cumulative) return { ok: true, armId: arm.id, bucket };
  }
  // Inatteignable : la somme vaut 10 000 et la case est inférieure à 10 000.
  return { ok: false, reason: 'weights_sum_invalid' };
}
