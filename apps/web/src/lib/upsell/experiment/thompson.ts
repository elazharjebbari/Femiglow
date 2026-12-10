/**
 * Calcul a posteriori du revenu par fiche (UPS-017) — générateur à graine,
 * tirages de Dirichlet sur les montants observés, probabilité d'être le
 * meilleur, perte attendue, poids du bandit de Thompson avec plancher
 * (09-experimentation/strategies.md §2, §3 et §6).
 *
 * Calcul pur : le hasard est un `Rng` reçu en argument. Même graine, mêmes
 * tirages. Aucune lecture de l'horloge ni du hasard du système dans ce fichier.
 * L'ordre des appels au générateur est figé : tirage après tirage, bras après
 * bras (ordre reçu), montants croissants.
 */
import type { UpsellArmStatus } from '../contracts';

import { ALLOCATE_TOTAL_BP, hash32 } from './allocate';

/** Source de hasard injectée : uniforme sur [0, 1). */
export interface Rng {
  next(): number;
}

/** Chiffres d'un bras, tels que la tâche planifiée les lit (moteur.md §6). */
export interface ArmStats {
  armId: string;
  key: string;
  isControl: boolean;
  status: UpsellArmStatus;
  baseWeightBp: number;
  weightBp: number;
  /** Fiches mûres affectées. */
  n: number;
  /** Fiches avec commande. */
  orders: number;
  /** Effectif par montant commandé hors livraison, en centimes. Clé 0 = sans commande. */
  amounts: ReadonlyMap<number, number>;
  /** Fiches tirées (hors reprises d'une visiteuse déjà affectée), pour le contrôle de répartition. */
  drawn: number;
  /** Fiches attendues d'après les poids journalisés, même périmètre que `drawn`. */
  expectedDrawn: number;
}

/** Ce que le calcul a posteriori lit d'un bras. */
export type PosteriorArm = Pick<ArmStats, 'n' | 'amounts'>;

export interface PosteriorOptions {
  /** Nombre de tirages. */
  draws: number;
  /** Fiches fictives de l'a priori commun (2 par défaut dans la configuration). */
  priorPseudoCount: number;
  /** Au-delà de ce nombre de montants distincts, ils sont arrondis à 10 MAD. Absent : jamais. */
  maxDistinctAmounts?: number;
}

/** Générateur déterministe (mulberry32). Même graine, même suite. */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return {
    next() {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

/** Graine entière tirée d'un texte (identifiant d'expérience et heure, par exemple). */
export function seedFrom(text: string): number {
  return hash32(text);
}

/** Uniforme sur ]0, 1) : le logarithme et la puissance n'acceptent pas 0. */
function nextOpen(rng: Rng): number {
  let u = 0;
  while (u === 0) u = rng.next();
  return u;
}

/** Normale centrée réduite (Box-Muller), à partir du générateur. */
export function sampleNormal(rng: Rng): number {
  const u = nextOpen(rng);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng.next());
}

/** Gamma(forme, 1) — Marsaglia et Tsang (2000). Forme < 1 : astuce de la puissance. */
export function sampleGamma(shape: number, rng: Rng): number {
  if (!(shape > 0) || !Number.isFinite(shape)) return 0;
  if (shape < 1) {
    const u = nextOpen(rng);
    return sampleGamma(shape + 1, rng) * Math.pow(u, 1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      x = sampleNormal(rng);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rng.next();
    if (u < 1 - 0.0331 * x * x * x * x) return d * v;
    if (u > 0 && Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

const ROUNDING_STEP_CENTS = 1_000;

function safeCount(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Effectifs d'un bras par montant. La clé 0 (sans commande) est complétée à
 * partir de `n` quand elle manque : un bras de 700 fiches dont 399 ont un
 * montant a 301 fiches à 0.
 */
function armCounts(arm: PosteriorArm, step: number): Map<number, number> {
  const out = new Map<number, number>();
  let positive = 0;
  let zero: number | null = null;
  for (const [amount, raw] of arm.amounts) {
    const count = safeCount(raw);
    if (!Number.isFinite(amount) || amount <= 0) {
      if (amount === 0) zero = (zero ?? 0) + count;
      continue;
    }
    const key = step > 1 ? Math.round(amount / step) * step : amount;
    out.set(key, (out.get(key) ?? 0) + count);
    positive += count;
  }
  const implied = Math.max(0, safeCount(arm.n) - positive);
  out.set(0, (out.get(0) ?? 0) + (zero ?? implied));
  return out;
}

interface PosteriorModel {
  /** Montants distincts, tous bras confondus, 0 compris, croissants (centimes). */
  amounts: number[];
  /** Paramètres de la Dirichlet a posteriori : une ligne par bras, une colonne par montant. */
  shapes: number[][];
}

function buildModel(arms: readonly PosteriorArm[], opts: PosteriorOptions): PosteriorModel {
  const build = (step: number) => {
    const perArm = arms.map((arm) => armCounts(arm, step));
    const distinct = new Set<number>([0]);
    for (const counts of perArm) for (const amount of counts.keys()) distinct.add(amount);
    return { perArm, amounts: [...distinct].sort((a, b) => a - b) };
  };
  let built = build(1);
  if (opts.maxDistinctAmounts !== undefined && built.amounts.length > opts.maxDistinctAmounts) {
    built = build(ROUNDING_STEP_CENTS);
  }
  const { perArm, amounts } = built;

  // A priori commun : priorPseudoCount fiches fictives réparties comme l'ensemble des fiches.
  const pooled = amounts.map((amount) => perArm.reduce((sum, counts) => sum + (counts.get(amount) ?? 0), 0));
  const total = pooled.reduce((sum, value) => sum + value, 0);
  const pseudo = opts.priorPseudoCount > 0 && Number.isFinite(opts.priorPseudoCount) ? opts.priorPseudoCount : 0;
  const prior = pooled.map((value) => (total > 0 ? (pseudo * value) / total : pseudo / amounts.length));

  const shapes = perArm.map((counts) => amounts.map((amount, k) => (prior[k] ?? 0) + (counts.get(amount) ?? 0)));
  return { amounts, shapes };
}

/**
 * Tirages a posteriori : `draws[t][a]` = revenu par fiche (MAD) du bras `a` au
 * tirage `t`. Les bras gardent l'ordre reçu.
 */
export function posteriorMeanDraws(arms: readonly PosteriorArm[], opts: PosteriorOptions, rng: Rng): number[][] {
  const out: number[][] = [];
  if (arms.length === 0) return out;
  const draws = Number.isInteger(opts.draws) && opts.draws > 0 ? opts.draws : 0;
  const { amounts, shapes } = buildModel(arms, opts);
  for (let t = 0; t < draws; t += 1) {
    const row: number[] = [];
    for (const armShapes of shapes) {
      let mass = 0;
      let revenue = 0;
      for (let k = 0; k < amounts.length; k += 1) {
        const g = sampleGamma(armShapes[k] ?? 0, rng);
        mass += g;
        revenue += g * (amounts[k] ?? 0);
      }
      row.push(mass > 0 ? revenue / mass / 100 : 0);
    }
    out.push(row);
  }
  return out;
}

/** Moyenne a posteriori exacte du revenu par fiche (MAD), sans tirage. Même ordre que les bras. */
export function posteriorMeans(arms: readonly PosteriorArm[], opts: Omit<PosteriorOptions, 'draws'>): number[] {
  if (arms.length === 0) return [];
  const { amounts, shapes } = buildModel(arms, { ...opts, draws: 0 });
  return shapes.map((armShapes) => {
    let mass = 0;
    let revenue = 0;
    for (let k = 0; k < amounts.length; k += 1) {
      mass += armShapes[k] ?? 0;
      revenue += (armShapes[k] ?? 0) * (amounts[k] ?? 0);
    }
    return mass > 0 ? revenue / mass / 100 : 0;
  });
}

/** Revenu par fiche observé (K02, MAD) : somme des montants ÷ fiches. 0 pour un bras vide. */
export function observedMeanMad(arm: PosteriorArm): number {
  const n = safeCount(arm.n);
  if (n === 0) return 0;
  let cents = 0;
  for (const [amount, count] of arm.amounts) {
    if (Number.isFinite(amount) && amount > 0) cents += amount * safeCount(count);
  }
  return cents / n / 100;
}

function columns(draws: readonly (readonly number[])[], only?: readonly number[]): number[] {
  if (only) return [...only];
  const width = draws[0]?.length ?? 0;
  return Array.from({ length: width }, (_, index) => index);
}

/**
 * Part des tirages où chaque bras a le revenu le plus haut. Égalité : premier
 * indice. `only` restreint la comparaison à certaines colonnes (les encadrés,
 * pour le bandit) : le résultat suit alors l'ordre de `only`.
 */
export function probabilityBest(draws: readonly (readonly number[])[], only?: readonly number[]): number[] {
  const cols = columns(draws, only);
  const wins = cols.map(() => 0);
  if (draws.length === 0 || cols.length === 0) return wins;
  for (const row of draws) {
    let best = 0;
    let bestValue = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < cols.length; i += 1) {
      const value = row[cols[i] ?? -1] ?? Number.NEGATIVE_INFINITY;
      if (value > bestValue) {
        best = i;
        bestValue = value;
      }
    }
    wins[best] = (wins[best] ?? 0) + 1;
  }
  return wins.map((w) => w / draws.length);
}

/** Perte attendue par bras (MAD par fiche) : moyenne de (meilleur revenu du tirage − revenu du bras). */
export function expectedLoss(draws: readonly (readonly number[])[], only?: readonly number[]): number[] {
  const cols = columns(draws, only);
  const loss = cols.map(() => 0);
  if (draws.length === 0 || cols.length === 0) return loss;
  for (const row of draws) {
    let best = Number.NEGATIVE_INFINITY;
    for (const col of cols) best = Math.max(best, row[col] ?? Number.NEGATIVE_INFINITY);
    for (let i = 0; i < cols.length; i += 1) loss[i] = (loss[i] ?? 0) + (best - (row[cols[i] ?? -1] ?? best));
  }
  return loss.map((l) => l / draws.length);
}

/** Intervalle central d'une colonne des tirages (90 % par défaut), en MAD. */
export function drawsInterval(
  draws: readonly (readonly number[])[],
  column: number,
  coverage = 0.9,
): [number, number] {
  const values: number[] = [];
  for (const row of draws) {
    const value = row[column];
    if (value !== undefined) values.push(value);
  }
  if (values.length === 0) return [0, 0];
  values.sort((a, b) => a - b);
  const tail = (1 - coverage) / 2;
  const at = (q: number) => values[Math.min(values.length - 1, Math.max(0, Math.floor(q * values.length)))] ?? 0;
  return [at(tail), at(1 - tail)];
}

/**
 * Poids du bandit pour les ENCADRÉS (strategies.md §6). Le témoin ne participe
 * pas au partage : sa part fixe `controlBp` est retirée d'abord, et la somme
 * rendue vaut `10 000 − controlBp`. Avec le témoin, la somme fait 10 000.
 *
 *   reste    = 10 000 − part du témoin
 *   plancher = min(floorBp, reste ÷ nombre d'encadrés)
 *   poids[a] = plancher + arrondi(libre × p[a]) ; le reliquat va au bras de
 *              plus grande probabilité (égalité : plus petite clé).
 */
export function thompsonWeights(
  probBestAmongOffers: Readonly<Record<string, number>>,
  opts: { controlBp: number; floorBp: number },
): Record<string, number> {
  const ids = Object.keys(probBestAmongOffers).sort();
  const out: Record<string, number> = {};
  if (ids.length === 0) return out;

  const clampBp = (value: number) =>
    Number.isFinite(value) ? Math.min(ALLOCATE_TOTAL_BP, Math.max(0, Math.round(value))) : 0;
  const rest = ALLOCATE_TOTAL_BP - clampBp(opts.controlBp);
  const floor = Math.min(clampBp(opts.floorBp), Math.floor(rest / ids.length));
  const free = rest - floor * ids.length;

  const probs = ids.map((id) => {
    const p = probBestAmongOffers[id];
    return p !== undefined && Number.isFinite(p) && p > 0 ? p : 0;
  });
  const total = probs.reduce((sum, p) => sum + p, 0);

  let assigned = 0;
  let top = 0;
  ids.forEach((id, index) => {
    const share = total > 0 ? (probs[index] ?? 0) / total : 1 / ids.length;
    const weight = floor + Math.round(free * share);
    out[id] = weight;
    assigned += weight;
    if ((probs[index] ?? 0) > (probs[top] ?? 0)) top = index;
  });
  const topId = ids[top];
  if (topId !== undefined) out[topId] = (out[topId] ?? 0) + (rest - assigned);
  return out;
}
