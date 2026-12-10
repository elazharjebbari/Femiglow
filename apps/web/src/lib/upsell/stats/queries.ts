/**
 * Statistiques de l'upsell par bras, lues dans `upsell_assignment` (UPS-023).
 * LECTURE SEULE : ce fichier ne contient que des `SELECT`.
 *
 * Règles de calcul (08-suivi-analytique/tableaux-de-bord.md §2, moteur.md §5) :
 *   - analyse en intention de traiter (AR24) : le dénominateur est la fiche
 *     AFFECTÉE, vue ou non, témoin compris ;
 *   - les fiches forcées pour la recette sont exclues de tout (AR21) ;
 *   - par défaut, seules les fiches « mûres » comptent : affectées depuis 60
 *     minutes au moins (AR02) ;
 *   - une fiche sans commande compte pour 0 dans le revenu par fiche ;
 *   - date d'une fiche = `assigned_at` ; jours en heure du Maroc.
 *
 * Montants en centimes entiers ; taux entre 0 et 1, nul quand le dénominateur
 * est nul (jamais de division par zéro, jamais d'arrondi ici : l'écran arrondit).
 * L'horloge n'est pas lue : `now` arrive en argument.
 *
 * Indicateurs (référentiel > indicateurs) :
 *   K01 taux de prise      = commandes avec upsell / commandes
 *   K02 revenu par fiche   = Σ order_net_cents / fiches        (indicateur principal)
 *   K03 panier moyen       = Σ order_net_cents / commandes
 *   K04 taux de commande   = commandes / fiches                (garde-fou)
 *   K05 taux de vue        = fiches exposées / fiches
 *   K06 taux de décoche    = cochées puis décochées / cochées
 */
import { and, eq, gt, gte, lt, lte, sql, type SQL } from 'drizzle-orm';

import type { UpsellArmStatus, UpsellDevice, UpsellLocale } from '@/lib/upsell/contracts';
import { requireUpsellDb, type UpsellExecutor } from '@/lib/upsell/db/repos/settings';
import { upsellArm, upsellAssignment } from '@/lib/upsell/db/schema';

/** Âge minimal d'une fiche « mûre », en minutes (AR02 ; `maturity_minutes` de la configuration). */
export const UPSELL_MATURITY_MINUTES = 60;

export interface UpsellStatsFilter {
  experimentId: string;
  /** Instant du calcul, fourni par l'appelant (route, tâche planifiée). */
  now: Date;
  /** Fiches mûres seulement (défaut : oui). */
  mature?: boolean;
  /** Défaut : 60. */
  maturityMinutes?: number;
  /** Borne basse incluse sur `assigned_at`. */
  from?: Date;
  /** Borne haute exclue sur `assigned_at`. */
  to?: Date;
  /** Découpes : lecture indicative, jamais pour décider. */
  locale?: UpsellLocale;
  device?: UpsellDevice;
}

export interface UpsellCounts {
  /** Fiches affectées, vues ou non : le dénominateur. */
  assigned: number;
  /** Fiches où l'encadré a été visible (`exposed_at`). */
  exposed: number;
  /** Fiches cochées au moins une fois (`selected_at`). */
  selected: number;
  /** Fiches cochées puis finalement décochées. */
  unselected: number;
  /** Fiches avec commande. */
  orders: number;
  /** Commandes qui contiennent la ligne d'upsell. */
  ordersWithUpsell: number;
  /** Σ `order_net_cents` : revenu commandé hors livraison. */
  revenueNetCents: number;
  /** Σ `upsell_cents`. */
  upsellCents: number;
}

export interface UpsellIndicators {
  /** K01 */
  takeRate: number | null;
  /** K02, en centimes par fiche (non arrondi). */
  revenuePerLeadCents: number | null;
  /** K03, en centimes par commande (non arrondi). */
  averageOrderCents: number | null;
  /** K04 */
  orderRate: number | null;
  /** K05 */
  viewRate: number | null;
  /** K06 */
  unselectRate: number | null;
}

export interface UpsellArmStats extends UpsellCounts, UpsellIndicators {
  armId: string;
  key: string;
  label: string;
  isControl: boolean;
  status: UpsellArmStatus;
  presentationId: string | null;
  baseWeightBp: number;
  weightBp: number;
}

export interface UpsellDailyArmStats extends UpsellCounts, UpsellIndicators {
  /** Jour d'affectation, `AAAA-MM-JJ`, heure du Maroc. */
  day: string;
  armId: string;
  key: string;
  isControl: boolean;
}

export interface UpsellArmAmounts {
  armId: string;
  key: string;
  isControl: boolean;
  /** Effectif par montant commandé hors livraison, en centimes. Clé 0 = sans commande. */
  amounts: Map<number, number>;
}

export interface UpsellStatsExclusions {
  /** Fiches forcées pour la recette (AR21). */
  forced: number;
  /** Fiches non forcées trop jeunes pour être comptées. */
  immature: number;
}

const ratio = (numerator: number, denominator: number): number | null => (denominator > 0 ? numerator / denominator : null);

/** K01 à K06 à partir des comptes. Pure. */
export function computeUpsellIndicators(counts: UpsellCounts): UpsellIndicators {
  return {
    takeRate: ratio(counts.ordersWithUpsell, counts.orders),
    revenuePerLeadCents: ratio(counts.revenueNetCents, counts.assigned),
    averageOrderCents: ratio(counts.revenueNetCents, counts.orders),
    orderRate: ratio(counts.orders, counts.assigned),
    viewRate: ratio(counts.exposed, counts.assigned),
    unselectRate: ratio(counts.unselected, counts.selected),
  };
}

/** Total de plusieurs bras (ligne de total du tableau). Pure. */
export function sumUpsellCounts(rows: readonly UpsellCounts[]): UpsellCounts & UpsellIndicators {
  const total: UpsellCounts = { assigned: 0, exposed: 0, selected: 0, unselected: 0, orders: 0, ordersWithUpsell: 0, revenueNetCents: 0, upsellCents: 0 };
  for (const row of rows) {
    total.assigned += row.assigned;
    total.exposed += row.exposed;
    total.selected += row.selected;
    total.unselected += row.unselected;
    total.orders += row.orders;
    total.ordersWithUpsell += row.ordersWithUpsell;
    total.revenueNetCents += row.revenueNetCents;
    total.upsellCents += row.upsellCents;
  }
  return { ...total, ...computeUpsellIndicators(total) };
}

/** Dernier instant d'affectation d'une fiche mûre. */
function maturityLimit(filter: UpsellStatsFilter): Date {
  const minutes = filter.maturityMinutes ?? UPSELL_MATURITY_MINUTES;
  return new Date(filter.now.getTime() - minutes * 60_000);
}

/** Conditions sur les fiches comptées : jamais forcées, mûres par défaut, dans la fenêtre et la découpe. */
function countedAssignments(filter: UpsellStatsFilter): SQL | undefined {
  return and(
    eq(upsellAssignment.forced, false),
    filter.mature === false ? undefined : lte(upsellAssignment.assignedAt, maturityLimit(filter)),
    filter.from ? gte(upsellAssignment.assignedAt, filter.from) : undefined,
    filter.to ? lt(upsellAssignment.assignedAt, filter.to) : undefined,
    filter.locale ? eq(upsellAssignment.locale, filter.locale) : undefined,
    filter.device ? eq(upsellAssignment.device, filter.device) : undefined,
  );
}

const int = (expression: SQL) => sql<number>`(${expression})::int`.mapWith(Number);
const big = (expression: SQL) => sql<number>`(${expression})::bigint`.mapWith(Number);

const countColumns = {
  assigned: int(sql`count(${upsellAssignment.id})`),
  exposed: int(sql`count(${upsellAssignment.exposedAt})`),
  selected: int(sql`count(${upsellAssignment.selectedAt})`),
  unselected: int(
    sql`count(*) FILTER (WHERE ${upsellAssignment.selectedAt} IS NOT NULL AND NOT ${upsellAssignment.selectedFinal})`,
  ),
  orders: int(sql`count(${upsellAssignment.orderId})`),
  ordersWithUpsell: int(sql`count(*) FILTER (WHERE ${upsellAssignment.orderId} IS NOT NULL AND ${upsellAssignment.upsellCents} > 0)`),
  revenueNetCents: big(sql`coalesce(sum(${upsellAssignment.orderNetCents}), 0)`),
  upsellCents: big(sql`coalesce(sum(${upsellAssignment.upsellCents}), 0)`),
};

const controlFirst = <T extends { isControl: boolean; key: string }>(a: T, b: T): number =>
  Number(b.isControl) - Number(a.isControl) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

/**
 * Les chiffres de chaque bras de l'expérience, témoin en tête puis par clé. Un
 * bras sans fiche est présent, avec des zéros et des taux nuls. Expérience
 * inconnue : liste vide.
 */
export async function getUpsellArmStats(filter: UpsellStatsFilter, executor: UpsellExecutor = requireUpsellDb()): Promise<UpsellArmStats[]> {
  const rows = await executor
    .select({
      armId: upsellArm.id,
      key: upsellArm.key,
      label: upsellArm.label,
      isControl: upsellArm.isControl,
      status: upsellArm.status,
      presentationId: upsellArm.presentationId,
      baseWeightBp: upsellArm.baseWeightBp,
      weightBp: upsellArm.weightBp,
      ...countColumns,
    })
    .from(upsellArm)
    .leftJoin(upsellAssignment, and(eq(upsellAssignment.armId, upsellArm.id), countedAssignments(filter)))
    .where(eq(upsellArm.experimentId, filter.experimentId))
    .groupBy(upsellArm.id);
  return rows.map((row) => ({ ...row, ...computeUpsellIndicators(row) })).sort(controlFirst);
}

/**
 * Les mêmes chiffres par jour d'affectation (heure du Maroc), le jour le plus
 * récent d'abord : sert à voir une dérive ou un effet de nouveauté. Seuls les
 * couples (jour, bras) qui ont au moins une fiche sont rendus.
 */
export async function getUpsellDailyArmStats(
  filter: UpsellStatsFilter,
  executor: UpsellExecutor = requireUpsellDb(),
): Promise<UpsellDailyArmStats[]> {
  const day = sql<string>`to_char((${upsellAssignment.assignedAt} AT TIME ZONE 'Africa/Casablanca')::date, 'YYYY-MM-DD')`;
  const rows = await executor
    .select({ day, armId: upsellArm.id, key: upsellArm.key, isControl: upsellArm.isControl, ...countColumns })
    .from(upsellAssignment)
    .innerJoin(upsellArm, eq(upsellArm.id, upsellAssignment.armId))
    .where(and(eq(upsellAssignment.experimentId, filter.experimentId), countedAssignments(filter)))
    .groupBy(day, upsellArm.id);
  return rows
    .map((row) => ({ ...row, ...computeUpsellIndicators(row) }))
    .sort((a, b) => (a.day === b.day ? controlFirst(a, b) : a.day < b.day ? 1 : -1));
}

/**
 * Par bras, l'effectif de chaque montant commandé hors livraison (clé 0 = fiche
 * sans commande) : l'entrée des tirages a posteriori de `decide`. Un bras sans
 * fiche a une table vide.
 */
export async function getUpsellArmAmounts(filter: UpsellStatsFilter, executor: UpsellExecutor = requireUpsellDb()): Promise<UpsellArmAmounts[]> {
  const amount = sql<number>`coalesce(${upsellAssignment.orderNetCents}, 0)`;
  const rows = await executor
    .select({
      armId: upsellArm.id,
      key: upsellArm.key,
      isControl: upsellArm.isControl,
      amountCents: amount.mapWith(Number),
      leads: int(sql`count(${upsellAssignment.id})`),
    })
    .from(upsellArm)
    .leftJoin(upsellAssignment, and(eq(upsellAssignment.armId, upsellArm.id), countedAssignments(filter)))
    .where(eq(upsellArm.experimentId, filter.experimentId))
    .groupBy(upsellArm.id, amount);
  const byArm = new Map<string, UpsellArmAmounts>();
  for (const row of rows) {
    const entry = byArm.get(row.armId) ?? { armId: row.armId, key: row.key, isControl: row.isControl, amounts: new Map<number, number>() };
    if (row.leads > 0) entry.amounts.set(row.amountCents, (entry.amounts.get(row.amountCents) ?? 0) + row.leads);
    byArm.set(row.armId, entry);
  }
  return [...byArm.values()].sort(controlFirst);
}

/**
 * Ce que les chiffres écartent, dans la même fenêtre et la même découpe : les
 * fiches forcées, et les fiches trop jeunes (0 si `mature` est faux).
 */
export async function getUpsellStatsExclusions(
  filter: UpsellStatsFilter,
  executor: UpsellExecutor = requireUpsellDb(),
): Promise<UpsellStatsExclusions> {
  const rows = await executor
    .select({
      forced: int(sql`count(*) FILTER (WHERE ${upsellAssignment.forced})`),
      immature: int(sql`count(*) FILTER (WHERE NOT ${upsellAssignment.forced} AND ${gt(upsellAssignment.assignedAt, maturityLimit(filter))})`),
    })
    .from(upsellAssignment)
    .where(
      and(
        eq(upsellAssignment.experimentId, filter.experimentId),
        filter.from ? gte(upsellAssignment.assignedAt, filter.from) : undefined,
        filter.to ? lt(upsellAssignment.assignedAt, filter.to) : undefined,
        filter.locale ? eq(upsellAssignment.locale, filter.locale) : undefined,
        filter.device ? eq(upsellAssignment.device, filter.device) : undefined,
      ),
    );
  const [row] = rows;
  return { forced: row?.forced ?? 0, immature: filter.mature === false ? 0 : (row?.immature ?? 0) };
}
