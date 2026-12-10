/**
 * Essai puis bascule (UPS-017) — taille de l'essai, fin de l'essai, choix du
 * bras (09-experimentation/strategies.md §5, arbitrage AR22).
 *
 * Calcul pur, sans hasard : la taille se calcule, la fin se constate, le bras
 * retenu est celui du meilleur revenu par fiche attendu parmi ceux dont le
 * garde-fou est respecté. Aucun seuil de probabilité ici.
 */
import type { ArmStats } from './thompson';

/**
 * Taille de l'essai par bras (Feit et Berman, 2019, deux bras symétriques) :
 *   n = racine( N/4 × (s/σ)² + (3/4 × (s/σ)²)² ) − 3/4 × (s/σ)²
 * arrondie à l'entier supérieur. Entrée invalide : 0 (l'appelant applique son
 * minimum, voir `resolveTestSize`).
 */
export function testSizePerArm(opts: { population: number; sd: number; priorSd: number }): number {
  const { population, sd, priorSd } = opts;
  if (!(population > 0) || !(sd > 0) || !(priorSd > 0)) return 0;
  if (!Number.isFinite(population) || !Number.isFinite(sd) || !Number.isFinite(priorSd)) return 0;
  const r = (sd / priorSd) ** 2;
  const size = Math.sqrt((population / 4) * r + (0.75 * r) ** 2) - 0.75 * r;
  return Number.isFinite(size) && size > 0 ? Math.ceil(size) : 0;
}

/**
 * Taille retenue : celle figée au lancement (`test_size_per_arm`), jamais sous
 * `minPerArm` (400 fiches mûres, AR02). Taille absente : `minPerArm`.
 */
export function resolveTestSize(configured: number | null | undefined, minPerArm: number): number {
  const floor = Number.isFinite(minPerArm) && minPerArm > 0 ? Math.ceil(minPerArm) : 0;
  if (configured === null || configured === undefined || !Number.isFinite(configured)) return floor;
  return Math.max(Math.ceil(configured), floor);
}

/**
 * Fin de la phase d'essai : `minDays` écoulés ET chaque bras actif, témoin
 * compris, a `sizePerArm` fiches mûres. Sans bras actif : jamais finie.
 */
export function testPhaseOver(
  arms: readonly Pick<ArmStats, 'status' | 'n'>[],
  sizePerArm: number,
  daysElapsed: number,
  minDays: number,
): boolean {
  if (!(daysElapsed >= minDays)) return false;
  const active = arms.filter((arm) => arm.status === 'active');
  if (active.length === 0) return false;
  return active.every((arm) => arm.n >= sizePerArm);
}

export interface TestAndRollCandidate {
  armId: string;
  key: string;
  isControl: boolean;
  /** Revenu par fiche attendu (moyenne a posteriori), en MAD. */
  meanMad: number;
  /** Garde-fou respecté : ni en pause ni en alerte. Toujours vrai pour le témoin. */
  guardrailOk: boolean;
}

/**
 * Bras retenu à la fin de l'essai : meilleure moyenne parmi les bras dont le
 * garde-fou est respecté. Égalité : le témoin d'abord, puis la plus petite clé.
 */
export function pickTestAndRollArm(candidates: readonly TestAndRollCandidate[]): TestAndRollCandidate | null {
  let best: TestAndRollCandidate | null = null;
  for (const candidate of candidates) {
    if (!candidate.guardrailOk || !Number.isFinite(candidate.meanMad)) continue;
    if (best === null) {
      best = candidate;
      continue;
    }
    if (candidate.meanMad > best.meanMad) best = candidate;
    else if (candidate.meanMad === best.meanMad) {
      const first = candidate.isControl !== best.isControl ? candidate.isControl : candidate.key < best.key;
      if (first) best = candidate;
    }
  }
  return best;
}
