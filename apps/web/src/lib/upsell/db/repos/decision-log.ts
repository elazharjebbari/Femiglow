/**
 * Dépôt du journal des décisions (`upsell_decision_log`) : écriture et lecture
 * (UPS-021). Le journal ne se modifie pas et ne se vide pas : ce dépôt n'a ni
 * mise à jour ni suppression.
 *
 * `detail` : formes de `09-experimentation/regle-arret-bascule.md` §9. Jamais de
 * téléphone, de prénom ni d'adresse : des identifiants et des chiffres.
 */
import { and, desc, eq, inArray } from 'drizzle-orm';

import type { UpsellDecisionKind } from '@/lib/upsell/contracts';
import { upsellDecisionLog, type UpsellDecisionLogRow } from '@/lib/upsell/db/schema';

import { createUpsellId } from './offers';
import { requireUpsellDb, type UpsellExecutor } from './settings';

/** `actor` de la tâche planifiée (regle-arret-bascule.md §9). */
export const UPSELL_TICK_ACTOR = 'system:tick';

export interface UpsellDecisionLogEntry {
  experimentId: string;
  kind: UpsellDecisionKind;
  detail: Record<string, unknown>;
  /** Identifiant d'admin, ou `system:tick`. */
  actor: string;
  at: Date;
}

export const upsellDecisionLogRepo = {
  /** Ajoute une ligne. Passer la transaction en cours pour l'écrire avec la décision. */
  async append(entry: UpsellDecisionLogEntry, executor: UpsellExecutor = requireUpsellDb()): Promise<UpsellDecisionLogRow> {
    const rows = await executor
      .insert(upsellDecisionLog)
      .values({
        id: createUpsellId('decisionLog'),
        experimentId: entry.experimentId,
        at: entry.at,
        kind: entry.kind,
        detail: entry.detail,
        actor: entry.actor,
      })
      .returning();
    const [row] = rows;
    if (!row) throw new Error('[upsell] ligne de journal non écrite.');
    return row;
  },

  /** Les lignes d'une expérience, la plus récente d'abord. */
  async list(
    experimentId: string,
    options: { kinds?: readonly UpsellDecisionKind[]; limit?: number } = {},
    executor: UpsellExecutor = requireUpsellDb(),
  ): Promise<UpsellDecisionLogRow[]> {
    return executor
      .select()
      .from(upsellDecisionLog)
      .where(
        and(
          eq(upsellDecisionLog.experimentId, experimentId),
          options.kinds && options.kinds.length > 0 ? inArray(upsellDecisionLog.kind, [...options.kinds]) : undefined,
        ),
      )
      .orderBy(desc(upsellDecisionLog.at), desc(upsellDecisionLog.id))
      .limit(options.limit ?? 200);
  },

  /** La dernière ligne d'un type, ou nul. */
  async latest(
    experimentId: string,
    kind: UpsellDecisionKind,
    executor: UpsellExecutor = requireUpsellDb(),
  ): Promise<UpsellDecisionLogRow | null> {
    const rows = await upsellDecisionLogRepo.list(experimentId, { kinds: [kind], limit: 1 }, executor);
    return rows[0] ?? null;
  },
};
