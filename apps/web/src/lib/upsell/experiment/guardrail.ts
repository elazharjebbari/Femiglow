/**
 * Garde-fou et contrôle de répartition (UPS-018) — probabilité que le taux de
 * commande d'un encadré soit sous celui du témoin de plus de la marge, et test
 * du khi-deux d'ajustement sur les fiches tirées
 * (09-experimentation/regle-arret-bascule.md §3 et §4, arbitrage AR03).
 *
 * Calcul pur : le hasard est un `Rng` reçu en argument. Les seuils (alerte à
 * 90 %, pause à 97,5 %, 400 fiches mûres au moins) sont appliqués par
 * `decide()` ; ce fichier ne fait que mesurer.
 */
import { sampleGamma, type Rng } from './thompson';

export interface OrderCounts {
  /** Fiches mûres affectées. */
  n: number;
  /** Fiches avec commande. */
  orders: number;
}

function sampleBeta(a: number, b: number, rng: Rng): number {
  const x = sampleGamma(a, rng);
  const y = sampleGamma(b, rng);
  return x + y > 0 ? x / (x + y) : 0;
}

function cleanCounts(counts: OrderCounts): OrderCounts {
  const n = Number.isFinite(counts.n) && counts.n > 0 ? counts.n : 0;
  const orders = Number.isFinite(counts.orders) && counts.orders > 0 ? Math.min(counts.orders, n) : 0;
  return { n, orders };
}

/**
 * P(taux du bras < taux du témoin − marge). Lois Bêta(1 + commandes,
 * 1 + fiches − commandes). Ordre des appels au générateur, par tirage : bras
 * puis témoin.
 */
export function orderRateDropProbability(
  arm: OrderCounts,
  control: OrderCounts,
  marginBp: number,
  draws: number,
  rng: Rng,
): number {
  if (!Number.isInteger(draws) || draws <= 0) return 0;
  const a = cleanCounts(arm);
  const c = cleanCounts(control);
  const margin = Number.isFinite(marginBp) ? marginBp / 10_000 : 0;
  let hits = 0;
  for (let t = 0; t < draws; t += 1) {
    const pa = sampleBeta(1 + a.orders, 1 + a.n - a.orders, rng);
    const pc = sampleBeta(1 + c.orders, 1 + c.n - c.orders, rng);
    if (pa < pc - margin) hits += 1;
  }
  return hits / draws;
}

/** Logarithme de la fonction gamma (Lanczos, g = 7, 9 coefficients), pour x > 0. */
function logGamma(x: number): number {
  const coefficients = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
    12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (x < 0.5) {
    // Formule de réflexion.
    return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  }
  const shifted = x - 1;
  let sum = coefficients[0] ?? 0;
  for (let i = 1; i < coefficients.length; i += 1) sum += (coefficients[i] ?? 0) / (shifted + i);
  const t = shifted + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (shifted + 0.5) * Math.log(t) - t + Math.log(sum);
}

/** Gamma incomplète régularisée supérieure Q(a, x) : série, puis fraction continue. */
function upperIncompleteGamma(a: number, x: number): number {
  if (x <= 0) return 1;
  const logPrefix = -x + a * Math.log(x) - logGamma(a);
  if (x < a + 1) {
    let term = 1 / a;
    let sum = term;
    let n = a;
    for (let i = 0; i < 500; i += 1) {
      n += 1;
      term *= x / n;
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * 1e-14) break;
    }
    return Math.min(1, Math.max(0, 1 - sum * Math.exp(logPrefix)));
  }
  const tiny = 1e-300;
  let b = x + 1 - a;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 500; i += 1) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-14) break;
  }
  return Math.min(1, Math.max(0, Math.exp(logPrefix) * h));
}

/**
 * Fonction de survie du khi-deux : P(X ≥ x) à `df` degrés de liberté.
 * Entrée hors domaine (df < 1, x non fini) : 1, c'est-à-dire « rien à signaler ».
 */
export function chiSquareSurvival(x: number, df: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(df) || df < 1) return 1;
  if (x <= 0) return 1;
  return upperIncompleteGamma(df / 2, x / 2);
}

export interface SrmResult {
  chi2: number;
  /** Nombre de bras à attendu non nul, moins un. */
  df: number;
  pValue: number;
}

/**
 * Khi-deux d'ajustement entre les fiches tirées et les fiches attendues. Un
 * bras d'attendu nul (ou invalide) est ignoré : pas de division par zéro.
 * Moins de deux bras comptés : aucun test (khi-deux 0, p = 1).
 */
export function srmCheck(observed: readonly number[], expected: readonly number[]): SrmResult {
  let chi2 = 0;
  let counted = 0;
  const length = Math.min(observed.length, expected.length);
  for (let i = 0; i < length; i += 1) {
    const e = expected[i];
    const o = observed[i];
    if (e === undefined || o === undefined || !Number.isFinite(e) || !Number.isFinite(o) || e <= 0) continue;
    chi2 += ((o - e) * (o - e)) / e;
    counted += 1;
  }
  const df = counted - 1;
  if (df < 1) return { chi2: 0, df: 0, pValue: 1 };
  return { chi2, df, pValue: chiSquareSurvival(chi2, df) };
}
