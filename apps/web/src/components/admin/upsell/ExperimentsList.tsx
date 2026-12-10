'use client';

/**
 * Liste des expériences (UPS-051) — 05-back-office/ecrans/experiences-liste.md.
 *
 * Voir ce qui tourne, ce qui a tourné, ce qui attend : l'expérience en cours
 * est en tête. Lancer, mettre en pause, arrêter se font depuis l'écran de
 * l'expérience, où les chiffres sont sous les yeux : aucune confirmation ici.
 *
 * Colonne « Résultat » : avant les seuils (jours ET fiches mûres du plus petit
 * bras), « Trop tôt pour conclure » ; ensuite, « Seuils atteints » et le lien
 * vers le détail — le bras en tête et sa probabilité viennent du moteur et ne
 * sont montrés que là. Aucun gagnant n'est annoncé ici avant qu'il soit déclaré.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';

import type { UpsellArmStatus, UpsellExperimentStatus } from '@/lib/upsell/contracts';

import { isUpsellApiError, upsellApi, type ArmWire, type ExperimentWire, type StatsResult } from './api';
import { UPSELL_DEFAULT_STRATEGY } from './ExperimentDetail';
import { upsellErrorTextKey, upsellExtraText, upsellText, type UpsellTextKey } from './texts';
import { formatUpsellCount, formatUpsellDate, UPSELL_ADMIN_ROOT, UpsellBreadcrumb } from './UpsellTabs';

const DAY_MS = 86_400_000;
const DASH = '—';
const TH = 'px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-stone-500';
const TD = 'px-3 py-3 align-top';
const BUTTON = 'rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm text-stone-800 hover:bg-stone-100 disabled:opacity-50';
const BUTTON_PRIMARY = 'rounded-md bg-stone-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-stone-800 disabled:opacity-50';

const STATUS_ORDER: Record<UpsellExperimentStatus, number> = { running: 0, paused: 1, draft: 2, completed: 3 };
const STATUS_TEXT: Record<UpsellExperimentStatus, UpsellTextKey> = {
  draft: 'upsell.commun.etat.brouillon',
  running: 'upsell.commun.etat.en_cours',
  paused: 'upsell.commun.etat.en_pause',
  completed: 'upsell.commun.etat.terminee',
};
const ARM_STATUS_TEXT: Record<UpsellArmStatus, UpsellTextKey> = {
  active: 'upsell.experience.bras.actif',
  paused: 'upsell.experience.bras.en_pause',
  winner: 'upsell.experience.bras.gagnant',
  stopped: 'upsell.experience.bras.arrete',
};
const ARM_DOT: Record<UpsellArmStatus, string> = {
  active: 'bg-emerald-500',
  paused: 'bg-amber-500',
  winner: 'bg-stone-900',
  stopped: 'bg-stone-300',
};
const FILTERS: readonly UpsellExperimentStatus[] = ['running', 'paused', 'draft', 'completed'];

export interface ExperimentsListProps {
  canWrite: boolean;
  /** Horloge, pour les tests. */
  now?: () => Date;
}

interface Row {
  experiment: ExperimentWire;
  /** Nul : bras non lus. */
  arms: ArmWire[] | null;
  /** Nul : chiffres indisponibles (ou brouillon). */
  stats: StatsResult | null;
}

type State = { status: 'loading' } | { status: 'error' } | { status: 'ready'; rows: Row[]; hasPublishedPresentation: boolean | null };

export function ExperimentsList({ canWrite, now = () => new Date() }: ExperimentsListProps) {
  const router = useRouter();
  const [filter, setFilter] = useState<UpsellExperimentStatus | ''>('');
  const [state, setState] = useState<State>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      const { items } = await upsellApi.experiments.list(filter ? { status: filter } : {});
      const rows = await Promise.all(
        items.map(async (experiment): Promise<Row> => {
          // Bras et chiffres : leur absence laisse la liste utilisable (« — »).
          const [detail, stats] = await Promise.all([
            upsellApi.experiments.get(experiment.id).catch(() => null),
            experiment.status === 'draft' ? Promise.resolve(null) : upsellApi.stats({ experiment: experiment.id }).catch(() => null),
          ]);
          return { experiment, arms: detail ? detail.arms : null, stats };
        }),
      );
      rows.sort((a, b) => STATUS_ORDER[a.experiment.status] - STATUS_ORDER[b.experiment.status] || (a.experiment.createdAt < b.experiment.createdAt ? 1 : -1));
      const hasPublishedPresentation =
        rows.length > 0 ? null : await upsellApi.presentations.list({ status: 'published' }).then((result) => result.total > 0, () => null);
      setState({ status: 'ready', rows, hasPublishedPresentation });
    } catch {
      setState({ status: 'error' });
    }
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  const fail = (cause: unknown) => {
    const key = isUpsellApiError(cause) ? upsellErrorTextKey(cause.code) : null;
    if (isUpsellApiError(cause) && cause.code === 'upsell_key_taken') setError(upsellExtraText('upsell.plus.offre.cle.prise'));
    else setError(key ? upsellText(key) : upsellExtraText('upsell.plus.commun.erreur.enregistrement'));
  };

  /** Brouillon neuf : le témoin est créé d'office, à 100 % ; les bras s'ajoutent dans le réglage. */
  const create = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const stamp = now().toISOString().replace(/\D/gu, '').slice(0, 12);
      const created = await upsellApi.experiments.create({
        key: `experience-${stamp}`,
        name: upsellText('upsell.experiences.nouvelle'),
        // Stratégie proposée par défaut : essai puis bascule (AR04).
        strategy: UPSELL_DEFAULT_STRATEGY,
        arms: [{ key: 'temoin', label: upsellExtraText('upsell.plus.experience.reglage.temoin'), isControl: true, presentationId: null, baseWeightBp: 10000 }],
      });
      router.push(`${UPSELL_ADMIN_ROOT}/experiments/${created.experiment.id}`);
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  /** Mêmes bras, mêmes réglages, en brouillon, sous une autre clé. */
  const duplicate = async (row: Row) => {
    if (busy || !row.arms) return;
    setBusy(true);
    setError(null);
    try {
      const { experiment } = row;
      const stamp = now().toISOString().replace(/\D/gu, '').slice(4, 12);
      const created = await upsellApi.experiments.create({
        key: `${experiment.key.slice(0, 24)}-copie-${stamp}`,
        name: upsellExtraText('upsell.plus.experiences.copie', { nom: experiment.name }),
        placement: experiment.placement,
        strategy: experiment.strategy,
        strategyConfig: experiment.strategyConfig,
        holdoutPct: experiment.holdoutPct,
        autoSwitch: experiment.autoSwitch,
        minDays: experiment.minDays,
        minPerArm: experiment.minPerArm,
        arms: row.arms.map((arm) => ({ key: arm.key, label: arm.label, isControl: arm.isControl, presentationId: arm.presentationId, baseWeightBp: arm.baseWeightBp })),
      });
      router.push(`${UPSELL_ADMIN_ROOT}/experiments/${created.experiment.id}`);
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  const result = (row: Row): string => {
    const { experiment, arms, stats } = row;
    if (experiment.status === 'draft') return DASH;
    if (experiment.winnerArmId) {
      const winner = arms?.find((arm) => arm.id === experiment.winnerArmId);
      return upsellExtraText('upsell.plus.experiences.gagnant', { bras: winner ? winner.key.toUpperCase() : DASH });
    }
    if (experiment.status === 'completed') return upsellText('upsell.experiences.sans_gagnant');
    if (!stats || !experiment.startedAt) return DASH;
    const days = (now().getTime() - new Date(experiment.startedAt).getTime()) / DAY_MS;
    const smallest = smallestActiveArm(row);
    return days >= experiment.minDays && smallest !== null && smallest >= experiment.minPerArm
      ? upsellExtraText('upsell.plus.experience.seuils.atteints')
      : upsellText('upsell.commun.trop_tot');
  };

  return (
    <div className="space-y-4" data-testid="experiments-list">
      <UpsellBreadcrumb items={[{ label: upsellText('upsell.experiences.titre') }]} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm">
          <span className="text-stone-500">{upsellText('upsell.experiences.col.etat')}</span>
          <select
            value={filter}
            onChange={(event) => setFilter(event.target.value as UpsellExperimentStatus | '')}
            className="rounded-md border border-stone-300 bg-white px-2 py-1"
            data-testid="experiments-filter"
          >
            <option value="">{upsellExtraText('upsell.plus.offres.filtre.tous')}</option>
            {FILTERS.map((status) => (
              <option key={status} value={status}>
                {upsellText(STATUS_TEXT[status])}
              </option>
            ))}
          </select>
        </label>
        {canWrite ? (
          <button type="button" className={BUTTON_PRIMARY} disabled={busy} onClick={() => void create()} data-testid="experiments-new">
            {busy ? upsellText('upsell.commun.action.en_cours') : upsellText('upsell.experiences.nouvelle')}
          </button>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="text-sm font-medium text-rose-800" data-testid="experiments-action-error">
          {error}
        </p>
      ) : null}

      {state.status === 'loading' ? <p className="text-sm text-stone-500">{upsellText('upsell.commun.action.en_cours')}</p> : null}
      {state.status === 'error' ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-stone-200 bg-white p-4 text-sm" data-testid="experiments-error">
          <span>{upsellText('upsell.commun.erreur.chargement')}</span>
          <button type="button" className={BUTTON} onClick={() => void load()}>
            {upsellText('upsell.commun.action.reessayer')}
          </button>
        </div>
      ) : null}

      {state.status === 'ready' && state.rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-stone-300 bg-white px-4 py-8 text-center text-sm text-stone-600" data-testid="experiments-empty">
          {filter !== '' ? (
            <p>{upsellExtraText('upsell.plus.experiences.vide.filtre')}</p>
          ) : state.hasPublishedPresentation === false ? (
            <p>
              {upsellText('upsell.experiences.vide.sans_presentation')}{' '}
              <Link href={`${UPSELL_ADMIN_ROOT}/presentations`} className="underline underline-offset-2">
                {upsellText('upsell.commun.onglet.presentations')}
              </Link>
            </p>
          ) : (
            <>
              <p>{upsellText('upsell.experiences.vide')}</p>
              {canWrite ? (
                <p className="mt-3">
                  <Link href={`${UPSELL_ADMIN_ROOT}/setup`} className="underline underline-offset-2">
                    {upsellText('upsell.commun.bouton.assistant')}
                  </Link>
                </p>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      {state.status === 'ready' && state.rows.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border border-stone-200 bg-white">
          <table className="min-w-full divide-y divide-stone-200 text-sm">
            <thead className="bg-stone-50">
              <tr>
                <th scope="col" className={TH}>{upsellText('upsell.experiences.col.experience')}</th>
                <th scope="col" className={TH}>{upsellText('upsell.experiences.col.etat')}</th>
                <th scope="col" className={TH}>{upsellText('upsell.experiences.col.strategie')}</th>
                <th scope="col" className={TH}>{upsellText('upsell.experiences.col.bras')}</th>
                <th scope="col" className={TH}>{upsellText('upsell.experiences.col.depuis')}</th>
                <th scope="col" className={TH}>{upsellText('upsell.experiences.col.fiches')}</th>
                <th scope="col" className={TH}>{upsellText('upsell.experiences.col.resultat')}</th>
                <th scope="col" className={TH}>{upsellText('upsell.experience.reglage.bascule')}</th>
                <th scope="col" className={TH} aria-label={upsellText('upsell.commun.action.ouvrir')} />
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {state.rows.map((row) => {
                const { experiment, arms, stats } = row;
                const offers = arms ? arms.filter((arm) => !arm.isControl) : [];
                const startedAt = experiment.startedAt ? new Date(experiment.startedAt) : null;
                const smallest = smallestActiveArm(row);
                return (
                  <tr key={experiment.id} data-testid={`experiments-row-${experiment.key}`}>
                    <td className={TD}>
                      <Link href={`${UPSELL_ADMIN_ROOT}/experiments/${experiment.id}`} className="font-medium text-stone-900 underline-offset-2 hover:underline">
                        {experiment.name}
                      </Link>
                      <span className="block font-mono text-xs text-stone-500">{experiment.key}</span>
                    </td>
                    <td className={TD} data-testid={`experiments-status-${experiment.key}`}>{upsellText(STATUS_TEXT[experiment.status])}</td>
                    <td className={TD}>{upsellText(`upsell.experience.strategie.${experiment.strategy}`)}</td>
                    <td className={TD}>
                      {arms ? (
                        <>
                          {upsellText('upsell.experiences.temoin_plus', { n: offers.length })}
                          <span className="mt-1 flex gap-1">
                            {arms.map((arm) => (
                              <span key={arm.id} title={`${arm.key} · ${upsellText(ARM_STATUS_TEXT[arm.status])}`} className={`inline-block h-2 w-2 rounded-full ${ARM_DOT[arm.status]}`}>
                                <span className="sr-only">{`${arm.key} : ${upsellText(ARM_STATUS_TEXT[arm.status])}`}</span>
                              </span>
                            ))}
                          </span>
                        </>
                      ) : (
                        DASH
                      )}
                    </td>
                    <td className={`${TD} tabular-nums`}>
                      {startedAt ? (
                        <>
                          {formatUpsellDate(startedAt)}
                          <span className="block text-xs text-stone-500">
                            {upsellText('upsell.experiences.jour', { n: Math.floor((now().getTime() - startedAt.getTime()) / DAY_MS) + 1 })}
                          </span>
                        </>
                      ) : (
                        DASH
                      )}
                    </td>
                    <td className={`${TD} tabular-nums`} title={experiment.status !== 'draft' && !stats ? upsellText('upsell.commun.erreur.chiffres') : undefined}>
                      {stats ? (
                        <>
                          {formatUpsellCount(stats.total.assigned)}
                          {smallest !== null ? (
                            <span className="block text-xs text-stone-500">
                              {upsellExtraText('upsell.plus.experiences.min', { n: formatUpsellCount(smallest), min: formatUpsellCount(experiment.minPerArm) })}
                            </span>
                          ) : null}
                        </>
                      ) : (
                        DASH
                      )}
                    </td>
                    <td className={`${TD} text-stone-600`} data-testid={`experiments-result-${experiment.key}`}>{result(row)}</td>
                    <td className={TD}>{upsellExtraText(experiment.autoSwitch ? 'upsell.plus.reglages.oui' : 'upsell.plus.reglages.non')}</td>
                    <td className={TD}>
                      <span className="flex flex-wrap gap-3">
                        <Link href={`${UPSELL_ADMIN_ROOT}/experiments/${experiment.id}`} className="underline underline-offset-2">
                          {upsellText('upsell.commun.action.ouvrir')}
                        </Link>
                        {canWrite && arms ? (
                          <button type="button" className="underline underline-offset-2 disabled:opacity-50" disabled={busy} onClick={() => void duplicate(row)} data-testid={`experiments-duplicate-${experiment.key}`}>
                            {upsellText('upsell.commun.action.dupliquer')}
                          </button>
                        ) : null}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

/** Fiches mûres du plus petit bras encore comparé (actif ou gagnant, témoin compris). Nul : chiffres ou bras non lus. */
function smallestActiveArm(row: Row): number | null {
  if (!row.stats || !row.arms) return null;
  const compared = new Set(row.arms.filter((arm) => arm.status === 'active' || arm.status === 'winner').map((arm) => arm.id));
  const counts = row.stats.arms.filter((arm) => compared.has(arm.armId)).map((arm) => arm.assigned);
  return counts.length > 0 ? Math.min(...counts) : null;
}
