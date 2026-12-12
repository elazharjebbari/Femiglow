'use client';

/**
 * Détail d'une expérience (UPS-051) — 05-back-office/experience-pilotage.md,
 * ecrans/experience-detail.md.
 *
 * D'où viennent les chiffres :
 *   - les comptes et K01 à K06 : `GET /api/admin/upsell/stats` ;
 *   - probabilité d'être le meilleur, écart au témoin et son intervalle, état
 *     du garde-fou, contrôle de répartition, seuils : le moteur (`decide`),
 *     lu côté serveur par `experiment/readings.ts` (CO-34). La page en passe un
 *     premier jeu dans `engine` ; chaque réponse de la route de statistiques
 *     en porte un plus récent (`engine`), qui le remplace.
 * Ce composant ne recalcule aucun de ces chiffres : il les met en forme.
 *
 * Règles tenues ici :
 *   P1 aucun taux sans son dénominateur ;
 *   P2 avant les seuils (7 jours ET 400 fiches mûres par bras), pas de verdict :
 *      ni couleur, ni tri, ni mot « gagnant » — écart et probabilité en gris,
 *      mention « indicatif » (BO-09) ;
 *   P4 un écart s'écrit avec son intervalle ; s'il contient zéro : « pas de
 *      différence établie » ;
 *   - toute action qui change ce que voient les clientes demande le droit
 *     `publish` et une confirmation en place ; rien ne part avant ;
 *   - stratégie proposée par défaut : `test_and_roll` ; la carte du bandit
 *     porte la mention de AR04.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import type { UpsellArmStatus, UpsellDevice, UpsellLocale, UpsellStrategy } from '@/lib/upsell/contracts';
import type { UpsellEngineGuardrailState, UpsellExperimentEngine, UpsellExperimentEngineArm } from '@/lib/upsell/experiment/readings';

import {
  isUpsellApiError,
  UPSELL_API_BASE,
  upsellApi,
  type ArmInput,
  type ArmWire,
  type DecisionLogWire,
  type ExperimentActionInput,
  type ExperimentDetail as ExperimentDetailData,
  type ExperimentPatch,
  type PresentationWire,
  type SettingsResult,
  type StatsResult,
  type UpsellExperimentAction,
} from './api';
import { RecipeLinks, type RecipeLink } from './RecipeLinks';
import { upsellErrorTextKey, upsellExtraText, upsellText, type UpsellTextKey } from './texts';
import {
  formatUpsellAmount,
  formatUpsellCount,
  formatUpsellDate,
  formatUpsellDateTime,
  formatUpsellMad,
  formatUpsellRate,
  formatUpsellSigned,
  UPSELL_ADMIN_ROOT,
  UpsellBreadcrumb,
  UpsellConfirm,
} from './UpsellTabs';

// ─── Ce que le serveur rend du moteur ────────────────────────────────────────
// Les formes sont celles de `experiment/readings.ts` (CO-34) : la page les passe au premier
// affichage, `GET /api/admin/upsell/stats` les rend ensuite dans `engine`. Types seulement :
// aucun code du serveur n'entre dans ce composant.

export type ExperimentGuardrailState = UpsellEngineGuardrailState;
/** Chiffres du moteur pour un bras. Nul : non calculé (bras hors comparaison, pas de fiche mûre). */
export type ExperimentEngineArm = UpsellExperimentEngineArm;
export type ExperimentEngineView = UpsellExperimentEngine;

export interface ExperimentDetailProps {
  experimentId: string;
  canWrite: boolean;
  canPublish: boolean;
  /** Déclarer un gagnant malgré une répartition anormale (droit `delete`, superadmin par défaut). */
  canOverrideSrm: boolean;
  /** Chiffres du moteur lus par la page au premier affichage ; nul : brouillon, ou lecture indisponible. */
  engine: ExperimentEngineView | null;
  /**
   * Liens de recette signés par le serveur (revue I3), un par bras. Passés par
   * la page pour un compte qui a `upsell: write` seulement ; absents sinon.
   */
  recipeLinks?: { links: readonly RecipeLink[]; unavailable: boolean } | null;
  /** Horloge, pour les tests. */
  now?: () => Date;
}

// ─── Constantes d'écran ──────────────────────────────────────────────────────

const DAY_MS = 86_400_000;
const DASH = '—';
const SYSTEM_ACTOR = 'system:tick';
const DELIVERY_DAYS = 14;
const MIN_DAYS = 7;
const MIN_PER_ARM = 400;
const MAX_OFFER_ARMS = 5;
const WARN_OFFER_ARMS = 3;
const LOW_VIEW_RATE = 0.6;
const CARD = 'rounded-lg border border-stone-200 bg-white p-4';
const BUTTON = 'rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm text-stone-800 hover:bg-stone-100 disabled:opacity-50';
const BUTTON_PRIMARY = 'rounded-md bg-stone-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-stone-800 disabled:opacity-50';
const INPUT = 'mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm';
const TH = 'px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-stone-500';
const TD = 'px-3 py-2 align-top';

const STRATEGIES: readonly UpsellStrategy[] = ['test_and_roll', 'fixed', 'thompson'];
/** Stratégie proposée par défaut (AR04). */
export const UPSELL_DEFAULT_STRATEGY: UpsellStrategy = 'test_and_roll';

const STATUS_TEXT: Record<string, UpsellTextKey> = {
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
const LOG_KIND_TEXT: Record<string, UpsellTextKey> = {
  weights: 'upsell.experience.journal.weights',
  pause_arm: 'upsell.experience.journal.pause_arm',
  winner: 'upsell.experience.journal.winner',
  rollback: 'upsell.experience.journal.rollback',
  manual: 'upsell.experience.journal.manual',
};

type Async<T> = { status: 'loading' } | { status: 'error' } | { status: 'ready'; value: T };
type Tab = 'resultats' | 'reglage' | 'journal';
type PendingAction =
  | { kind: 'start' | 'pause' | 'resume' | 'stop' | 'rollback' }
  | { kind: 'winner'; armId: string | null }
  | { kind: 'arm_pause' | 'arm_resume'; armId: string }
  | { kind: 'auto_switch'; value: boolean };

const pct = (bp: number): string => formatUpsellCount(Math.round(bp / 100));
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** « A Maman ou sœur » ; le témoin a son libellé propre. */
function armName(arm: Pick<ArmWire, 'key' | 'label' | 'isControl'>): string {
  if (arm.isControl) return upsellText('upsell.experience.temoin');
  const key = arm.key.toUpperCase();
  return arm.label && arm.label.toUpperCase() !== key ? `${key} ${arm.label}` : key;
}

function errorText(error: unknown, statusLabel: string, otherName?: string): string {
  if (isUpsellApiError(error)) {
    if (error.code === 'upsell_experiment_conflict') return upsellText('upsell.experience.erreur.conflit', { nom: otherName ?? DASH });
    if (error.code === 'upsell_bad_transition') return upsellText('upsell.experience.erreur.transition', { etat: statusLabel.toLowerCase() });
    if (error.code === 'upsell_experiment_invalid' || error.code === 'validation_failed') {
      const details = isRecord(error.details) ? error.details : {};
      const rules = Array.isArray(details.rules) ? details.rules.filter((rule): rule is string => typeof rule === 'string') : [];
      const reason = typeof details.reason === 'string' ? [details.reason] : [];
      return upsellExtraText('upsell.plus.experience.erreur.regles', { regles: [...rules, ...reason].join(', ') || error.code });
    }
    const key = upsellErrorTextKey(error.code);
    if (key) return upsellText(key);
  }
  return upsellExtraText('upsell.plus.commun.erreur.enregistrement');
}

// ─── Composant ───────────────────────────────────────────────────────────────

export function ExperimentDetail({ experimentId, canWrite, canPublish, canOverrideSrm, engine: initialEngine, recipeLinks = null, now = () => new Date() }: ExperimentDetailProps) {
  const router = useRouter();
  // Moteur rendu par la route de statistiques ; `undefined` tant qu'aucune réponse n'en a porté.
  const [liveEngine, setLiveEngine] = useState<ExperimentEngineView | null | undefined>(undefined);
  const engine = liveEngine === undefined ? initialEngine : liveEngine;
  const [detail, setDetail] = useState<Async<ExperimentDetailData>>({ status: 'loading' });
  const [stats, setStats] = useState<Async<StatsResult>>({ status: 'loading' });
  const [settings, setSettings] = useState<SettingsResult | null>(null);
  const [presentations, setPresentations] = useState<PresentationWire[]>([]);
  const [others, setOthers] = useState<Array<{ id: string; name: string }>>([]);
  const [tab, setTab] = useState<Tab | null>(null);
  const [locale, setLocale] = useState<UpsellLocale | ''>('');
  const [device, setDevice] = useState<UpsellDevice | ''>('');
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [reason, setReason] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [deliveryOpen, setDeliveryOpen] = useState(false);

  const loadDetail = useCallback(async () => {
    setDetail({ status: 'loading' });
    try {
      const value = await upsellApi.experiments.get(experimentId);
      setDetail({ status: 'ready', value });
    } catch {
      setDetail({ status: 'error' });
      return;
    }
    // Lectures d'appoint : leur échec ne bloque pas l'écran.
    upsellApi.settings.get().then(setSettings, () => setSettings(null));
    upsellApi.presentations.list().then((result) => setPresentations(result.items), () => setPresentations([]));
    upsellApi.experiments.list().then((result) => setOthers(result.items.map((item) => ({ id: item.id, name: item.name }))), () => setOthers([]));
  }, [experimentId]);

  const launched = detail.status === 'ready' && detail.value.experiment.status !== 'draft';
  const loadStats = useCallback(async () => {
    setStats({ status: 'loading' });
    try {
      const value = await upsellApi.stats({ experiment: experimentId, ...(locale ? { locale } : {}), ...(device ? { device } : {}) });
      setStats({ status: 'ready', value });
      // Le moteur porte sur l'expérience entière, quelle que soit la découpe demandée.
      if (value.engine !== undefined) setLiveEngine(value.engine);
    } catch {
      setStats({ status: 'error' });
    }
  }, [experimentId, locale, device]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);
  useEffect(() => {
    if (launched) void loadStats();
  }, [launched, loadStats]);

  const closeConfirm = useCallback(() => {
    setPending(null);
    setReason('');
    setAcknowledged(false);
    setActionError(null);
  }, []);
  const open = useCallback((action: PendingAction, presetReason = '') => {
    setPending(action);
    setReason(presetReason);
    setAcknowledged(false);
    setActionError(null);
  }, []);

  if (detail.status === 'loading') {
    return (
      <p className="text-sm text-stone-500" data-testid="experiment-loading">
        {upsellText('upsell.commun.action.en_cours')}
      </p>
    );
  }
  if (detail.status === 'error') {
    return (
      <div role="alert" className={`${CARD} flex flex-wrap items-center justify-between gap-3 text-sm`} data-testid="experiment-error">
        <span>{upsellText('upsell.commun.erreur.chargement')}</span>
        <button type="button" className={BUTTON} onClick={() => void loadDetail()}>
          {upsellText('upsell.commun.action.reessayer')}
        </button>
      </div>
    );
  }

  const { experiment, arms, log } = detail.value;
  const status = experiment.status;
  const statusLabel = upsellText(STATUS_TEXT[status] ?? 'upsell.commun.etat.brouillon');
  const control = arms.find((arm) => arm.isControl) ?? null;
  const offers = arms.filter((arm) => !arm.isControl);
  const winnerArm = experiment.winnerArmId ? arms.find((arm) => arm.id === experiment.winnerArmId) ?? null : null;
  const stillServed = status === 'completed' && arms.some((arm) => arm.weightBp > 0);
  const winnerLine = log.find((line) => line.kind === 'winner') ?? null;
  const rollbackable = status === 'completed' && winnerArm !== null && stillServed;
  const activeTab: Tab = tab ?? (status === 'draft' ? 'reglage' : 'resultats');
  const sliced = locale !== '' || device !== '';
  const statsReady = stats.status === 'ready' ? stats.value : null;
  const thresholdsMet = engine?.thresholdsMet === true;
  const srmFailing = engine?.srm?.failing === true;
  const serviceOff = settings !== null && (!settings.settings.enabled || settings.serverSwitch === 'off');
  const startedAt = experiment.startedAt ? new Date(experiment.startedAt) : null;
  const dayNumber = engine ? Math.floor(engine.daysElapsed) + 1 : startedAt ? Math.floor((now().getTime() - startedAt.getTime()) / DAY_MS) + 1 : null;
  const guardrailPoints = formatUpsellSigned((engine?.guardrailDropBp ?? settings?.settings.guardrailDropBp ?? 150) / 100).replace('+', '');

  /** Après une action réussie : l'écran, les chiffres et le moteur sont relus. */
  const applied = (value: ExperimentDetailData) => {
    setDetail({ status: 'ready', value });
    closeConfirm();
    if (value.experiment.status !== 'draft') void loadStats();
    router.refresh();
  };

  /** Un seul appel à la fois (un double clic n'en envoie qu'un). Rend vrai si l'action a abouti. */
  const run = async (call: () => Promise<ExperimentDetailData>): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setActionError(null);
    try {
      applied(await call());
      return true;
    } catch (error) {
      const otherId = isUpsellApiError(error) && isRecord(error.details) && typeof error.details.experimentId === 'string' ? error.details.experimentId : null;
      setActionError(errorText(error, statusLabel, others.find((item) => item.id === otherId)?.name));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const act = (action: UpsellExperimentAction, body: ExperimentActionInput = {}) =>
    run(() => upsellApi.experiments.act(experiment.id, action, { expectedUpdatedAt: experiment.updatedAt, ...body }));
  const patch = (body: ExperimentPatch) => run(() => upsellApi.experiments.update(experiment.id, { expectedUpdatedAt: experiment.updatedAt, ...body }));

  // ── Confirmation en cours ──────────────────────────────────────────────────
  const reasonField = (required: boolean): ReactNode => (
    <label className="mt-3 block text-sm">
      <span className="font-medium">
        {upsellText('upsell.experience.motif')}
        {required ? ` — ${upsellExtraText('upsell.plus.commun.obligatoire')}` : ` ${upsellExtraText('upsell.plus.experience.motif.facultatif')}`}
      </span>
      <textarea
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        rows={2}
        maxLength={500}
        data-testid="experiment-reason"
        className={INPUT}
      />
    </label>
  );
  const trimmedReason = reason.trim();
  const needReason = () => {
    setActionError(upsellExtraText('upsell.plus.experience.motif.requis'));
  };

  let confirm: ReactNode = null;
  if (pending) {
    const extra = actionError ? (
      <p role="alert" className="mt-2 font-medium text-rose-800" data-testid="experiment-action-error">
        {actionError}
      </p>
    ) : null;
    if (pending.kind === 'start') {
      const controlPct = control ? Math.round(control.baseWeightBp / 100) : 0;
      confirm = (
        <UpsellConfirm
          message={upsellText('upsell.experience.confirmer.lancer', {
            nom: experiment.name,
            pct: 100 - controlPct,
            temoin: controlPct,
            date: formatUpsellDate(new Date(now().getTime() + experiment.minDays * DAY_MS)),
          })}
          confirmLabel={upsellText('upsell.experience.lancer')}
          busy={busy}
          onConfirm={() => void act('start')}
          onCancel={closeConfirm}
        >
          {extra}
        </UpsellConfirm>
      );
    } else if (pending.kind === 'pause') {
      confirm = (
        <UpsellConfirm message={upsellText('upsell.experience.confirmer.pause')} confirmLabel={upsellText('upsell.experience.pause')} busy={busy} onConfirm={() => void act('pause')} onCancel={closeConfirm}>
          {extra}
        </UpsellConfirm>
      );
    } else if (pending.kind === 'resume') {
      confirm = (
        <UpsellConfirm message={upsellText('upsell.experience.confirmer.reprendre')} confirmLabel={upsellText('upsell.experience.reprendre')} busy={busy} onConfirm={() => void act('resume')} onCancel={closeConfirm}>
          {extra}
        </UpsellConfirm>
      );
    } else if (pending.kind === 'stop') {
      confirm = (
        <UpsellConfirm
          danger
          message={upsellText('upsell.experience.confirmer.arreter')}
          confirmLabel={upsellText('upsell.experience.arreter')}
          busy={busy}
          onConfirm={() => void act('stop', trimmedReason ? { reason: trimmedReason } : {})}
          onCancel={closeConfirm}
        >
          {reasonField(false)}
          {extra}
        </UpsellConfirm>
      );
    } else if (pending.kind === 'rollback') {
      confirm = (
        <UpsellConfirm
          message={upsellText('upsell.experience.confirmer.retour', { date: winnerLine ? formatUpsellDateTime(winnerLine.at) : DASH })}
          detail={upsellExtraText('upsell.plus.experience.confirmer.retour.bascule')}
          confirmLabel={upsellText('upsell.experience.retour_arriere')}
          busy={busy}
          onConfirm={() => (trimmedReason ? void act('rollback', { reason: trimmedReason }) : needReason())}
          onCancel={closeConfirm}
        >
          {reasonField(true)}
          {extra}
        </UpsellConfirm>
      );
    } else if (pending.kind === 'winner') {
      const candidates = offers.filter((arm) => arm.status === 'active');
      const chosen = candidates.find((arm) => arm.id === pending.armId) ?? null;
      const chosenEngine = chosen ? engine?.arms[chosen.id] : undefined;
      const refused = chosenEngine?.guardrail === 'breached';
      const srmBlocked = srmFailing && !canOverrideSrm;
      const early = !thresholdsMet;
      const requireReason = early || srmFailing;
      const holdout = experiment.holdoutPct;
      const submit = () => {
        if (refused || srmBlocked) return;
        if (!chosen) return setActionError(upsellExtraText('upsell.plus.experience.gagnant.choisir'));
        if (requireReason && !trimmedReason) return needReason();
        if (early && !acknowledged) return setActionError(upsellExtraText('upsell.plus.experience.case.requise'));
        void act('declare-winner', { armId: chosen.id, ...(trimmedReason ? { reason: trimmedReason } : {}), ...(early ? { beforeThresholds: true } : {}) });
      };
      confirm = (
        <UpsellConfirm
          message={
            chosen
              ? upsellText('upsell.experience.confirmer.gagnant', { bras: armName(chosen), pct: 100 - holdout, temoin: holdout })
              : upsellExtraText('upsell.plus.experience.gagnant.choisir')
          }
          confirmLabel={early ? upsellText('upsell.experience.confirmer.gagnant_tot.bouton') : upsellText('upsell.experience.gagnant')}
          busy={busy}
          onConfirm={submit}
          onCancel={closeConfirm}
        >
          <fieldset className="mt-3" data-testid="experiment-winner-choice">
            <legend className="sr-only">{upsellText('upsell.experience.col.bras')}</legend>
            {candidates.map((arm) => (
              <label key={arm.id} className="mr-4 inline-flex items-center gap-2">
                <input type="radio" name="winner-arm" checked={pending.armId === arm.id} onChange={() => open({ kind: 'winner', armId: arm.id }, reason)} />
                {armName(arm)}
              </label>
            ))}
          </fieldset>
          {refused ? (
            <p className="mt-2 font-medium text-rose-800" data-testid="experiment-winner-refused">
              {upsellText('upsell.experience.confirmer.gagnant_refus', { seuil: guardrailPoints })}
            </p>
          ) : null}
          {srmFailing ? (
            <p className="mt-2 font-medium text-rose-800" data-testid="experiment-winner-srm">
              {srmBlocked ? upsellExtraText('upsell.plus.experience.srm.reserve') : upsellExtraText('upsell.plus.experience.srm.motif')}
            </p>
          ) : null}
          {early ? (
            <div className="mt-2" data-testid="experiment-winner-early">
              <p>
                {upsellText('upsell.experience.confirmer.gagnant_tot', {
                  jour: dayNumber ?? DASH,
                  jours: experiment.minDays,
                  n: engine ? formatUpsellCount(engine.smallestArmLeads) : DASH,
                  min: formatUpsellCount(experiment.minPerArm),
                })}
              </p>
              <label className="mt-2 flex items-center gap-2">
                <input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} data-testid="experiment-winner-ack" />
                {upsellText('upsell.experience.confirmer.gagnant_tot.case')}
              </label>
            </div>
          ) : null}
          {requireReason && !srmBlocked ? reasonField(true) : null}
          {extra}
        </UpsellConfirm>
      );
    } else if (pending.kind === 'arm_pause' || pending.kind === 'arm_resume') {
      const arm = arms.find((entry) => entry.id === pending.armId);
      const pausing = pending.kind === 'arm_pause';
      confirm = arm ? (
        <UpsellConfirm
          message={
            pausing
              ? upsellText('upsell.experience.confirmer.pause_bras', { bras: armName(arm) })
              : upsellExtraText('upsell.plus.experience.confirmer.reprendre_bras', { bras: armName(arm) })
          }
          confirmLabel={pausing ? upsellText('upsell.experience.pause') : upsellText('upsell.experience.reprendre')}
          busy={busy}
          onConfirm={() => void patch({ armStatus: { armId: arm.id, status: pausing ? 'paused' : 'active', ...(trimmedReason ? { reason: trimmedReason } : {}) } })}
          onCancel={closeConfirm}
        >
          {reasonField(false)}
          {extra}
        </UpsellConfirm>
      ) : null;
    } else if (pending.kind === 'auto_switch') {
      confirm = (
        <UpsellConfirm
          message={upsellExtraText(pending.value ? 'upsell.plus.experience.confirmer.bascule.activer' : 'upsell.plus.experience.confirmer.bascule.couper')}
          confirmLabel={upsellExtraText(pending.value ? 'upsell.plus.experience.bascule.activer' : 'upsell.plus.experience.bascule.couper')}
          busy={busy}
          onConfirm={() => void patch({ autoSwitch: pending.value })}
          onCancel={closeConfirm}
        >
          {extra}
        </UpsellConfirm>
      );
    }
  }

  // Chiffres indisponibles : seule « Mettre en pause » reste offerte (experience-detail.md).
  const figuresDown = launched && stats.status === 'error';
  const actionButton = (label: string, action: PendingAction, options: { testId: string; primary?: boolean; allowWithoutFigures?: boolean } = { testId: '' }) => (
    <button
      type="button"
      className={options.primary ? BUTTON_PRIMARY : BUTTON}
      data-testid={options.testId}
      disabled={busy || pending !== null || (figuresDown && !options.allowWithoutFigures)}
      onClick={() => open(action)}
    >
      {label}
    </button>
  );

  return (
    <div className="space-y-4" data-testid="experiment-detail">
      <UpsellBreadcrumb
        items={[{ label: upsellText('upsell.experiences.titre'), href: `${UPSELL_ADMIN_ROOT}/experiments` }, { label: experiment.name }]}
      />

      <header className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <p className="text-stone-700" data-testid="experiment-status">
          <span className="font-mono text-xs text-stone-500">{experiment.key}</span>
          {' · '}
          <span className="font-medium">{statusLabel}</span>
          {dayNumber !== null && status !== 'draft' ? ` · ${upsellText('upsell.experiences.jour', { n: dayNumber })}` : ''}
          {' · '}
          {upsellExtraText('upsell.plus.experience.emplacement.step2')}
          {winnerArm && winnerLine ? ` · ${upsellExtraText('upsell.plus.experience.gagnant.depuis', { bras: armName(winnerArm), date: formatUpsellDate(winnerLine.at) })}` : ''}
        </p>
        {experiment.weightsUpdatedAt ? (
          <p className="text-xs text-stone-500">{upsellExtraText('upsell.plus.experience.poids.maj', { date: formatUpsellDateTime(experiment.weightsUpdatedAt) })}</p>
        ) : null}
      </header>

      {canPublish ? (
        <div className="flex flex-wrap gap-2" data-testid="experiment-actions">
          {status === 'draft' ? actionButton(upsellText('upsell.experience.lancer'), { kind: 'start' }, { testId: 'experiment-start', primary: true }) : null}
          {status === 'running' ? actionButton(upsellText('upsell.experience.pause'), { kind: 'pause' }, { testId: 'experiment-pause', allowWithoutFigures: true }) : null}
          {status === 'paused' ? actionButton(upsellText('upsell.experience.reprendre'), { kind: 'resume' }, { testId: 'experiment-resume' }) : null}
          {status === 'running' || status === 'paused' || stillServed ? actionButton(upsellText('upsell.experience.arreter'), { kind: 'stop' }, { testId: 'experiment-stop' }) : null}
          {status === 'running'
            ? actionButton(upsellText('upsell.experience.gagnant'), { kind: 'winner', armId: engine?.readyArmId ?? null }, { testId: 'experiment-declare-winner' })
            : null}
          {rollbackable ? actionButton(upsellText('upsell.experience.retour_arriere'), { kind: 'rollback' }, { testId: 'experiment-rollback' }) : null}
        </div>
      ) : null}

      {confirm}

      {serviceOff && status !== 'draft' ? (
        <p className="rounded-lg border border-stone-300 bg-stone-100 px-4 py-3 text-sm text-stone-700" data-testid="experiment-service-off">
          {upsellText('upsell.experience.coupe')}
        </p>
      ) : null}

      {srmFailing && engine?.srm ? (
        <div role="alert" className="rounded-lg border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900" data-testid="experiment-srm">
          <strong className="font-semibold">{upsellText('upsell.experience.srm.titre')}</strong>{' '}
          {upsellText('upsell.experience.srm.texte', {
            attendu: `${engine.srm.byArm.map((arm) => formatUpsellCount(Math.round(arm.expectedPct))).join(' / ')} %`,
            observe: `${engine.srm.byArm.map((arm) => formatUpsellCount(Math.round(arm.observedPct))).join(' / ')} %`,
          })}
          <p className="mt-1 text-xs">{upsellExtraText('upsell.plus.experience.srm.periodes')}</p>
        </div>
      ) : null}

      {status !== 'draft' ? (
        <ThresholdBanner
          experiment={{ minDays: experiment.minDays, minPerArm: experiment.minPerArm, autoSwitch: experiment.autoSwitch }}
          engine={engine}
          arms={arms}
          winnerArm={winnerArm}
          winnerLine={winnerLine}
          completed={status === 'completed'}
          dayNumber={dayNumber}
        />
      ) : null}

      {winnerArm && winnerLine ? (
        <DeliveryReminder
          winnerArm={winnerArm}
          winnerLine={winnerLine}
          log={log}
          now={now()}
          canPublish={canPublish}
          busy={busy}
          open={deliveryOpen}
          error={deliveryOpen ? actionError : null}
          onOpen={() => {
            setDeliveryOpen(true);
            setActionError(null);
          }}
          onClose={() => setDeliveryOpen(false)}
          onSubmit={(check) =>
            void run(() => upsellApi.experiments.update(experiment.id, { deliveryCheck: check })).then((done) => {
              if (!done) return;
              setDeliveryOpen(false);
              // « Je reviens en arrière » ouvre la confirmation, motif prérempli.
              if (check.verdict === 'rollback') open({ kind: 'rollback' }, upsellExtraText('upsell.plus.experience.livraison.motif'));
            })
          }
        />
      ) : null}

      <nav className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200" aria-label={experiment.name}>
        <ul className="flex gap-1">
          {(['resultats', 'reglage', 'journal'] as const)
            .filter((key) => key !== 'resultats' || status !== 'draft')
            .map((key) => (
              <li key={key}>
                <button
                  type="button"
                  onClick={() => setTab(key)}
                  aria-current={activeTab === key ? 'page' : undefined}
                  data-testid={`experiment-tab-${key}`}
                  className={`-mb-px border-b-2 px-3 py-2 text-sm ${activeTab === key ? 'border-stone-900 font-medium text-stone-900' : 'border-transparent text-stone-600 hover:text-stone-900'}`}
                >
                  {upsellText(key === 'resultats' ? 'upsell.experience.onglet.resultats' : key === 'reglage' ? 'upsell.experience.onglet.reglage' : 'upsell.experience.onglet.journal')}
                </button>
              </li>
            ))}
        </ul>
        {activeTab === 'resultats' ? (
          <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
            <label className="flex items-center gap-1">
              <span className="text-stone-500">{upsellExtraText('upsell.plus.experience.decoupe.langue')}</span>
              <select value={locale} onChange={(event) => setLocale(event.target.value as UpsellLocale | '')} className="rounded-md border border-stone-300 bg-white px-2 py-1" data-testid="experiment-slice-locale">
                <option value="">{upsellExtraText('upsell.plus.experience.decoupe.toutes')}</option>
                <option value="fr">fr</option>
                <option value="ar">ar</option>
              </select>
            </label>
            <label className="flex items-center gap-1">
              <span className="text-stone-500">{upsellExtraText('upsell.plus.experience.decoupe.appareil')}</span>
              <select value={device} onChange={(event) => setDevice(event.target.value as UpsellDevice | '')} className="rounded-md border border-stone-300 bg-white px-2 py-1" data-testid="experiment-slice-device">
                <option value="">{upsellExtraText('upsell.plus.experience.decoupe.tous')}</option>
                <option value="mobile">{upsellExtraText('upsell.plus.offre.appareil.mobile')}</option>
                <option value="desktop">{upsellExtraText('upsell.plus.offre.appareil.desktop')}</option>
              </select>
            </label>
          </div>
        ) : null}
      </nav>

      {activeTab === 'resultats' ? (
        <section className="space-y-4" data-testid="experiment-results">
          {stats.status === 'error' ? (
            <div role="alert" className={`${CARD} flex flex-wrap items-center justify-between gap-3 text-sm`} data-testid="experiment-stats-error">
              <span>{upsellText('upsell.commun.erreur.chiffres')}</span>
              <button type="button" className={BUTTON} onClick={() => void loadStats()}>
                {upsellText('upsell.commun.action.reessayer')}
              </button>
            </div>
          ) : stats.status === 'loading' || !statsReady ? (
            <p className="text-sm text-stone-500">{upsellText('upsell.commun.action.en_cours')}</p>
          ) : (
            <ArmsTable
              arms={arms}
              stats={statsReady}
              engine={sliced ? null : engine}
              sliced={sliced}
              thresholdsMet={thresholdsMet}
              srmFailing={srmFailing}
              canPublish={canPublish && status === 'running'}
              disabled={busy || pending !== null}
              presentations={presentations}
              onArm={(armId, kind) => open({ kind, armId })}
            />
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className={CARD} data-testid="experiment-strategy-recall">
              <h3 className="text-sm font-medium text-stone-900">{upsellText('upsell.experience.strategie')}</h3>
              <p className="mt-2 text-sm text-stone-800">{upsellText(`upsell.experience.strategie.${experiment.strategy}`)}</p>
              <p className="mt-1 text-xs text-stone-500">{upsellText(`upsell.experience.strategie.${experiment.strategy}.aide`)}</p>
              <p className="mt-2 text-xs text-stone-500">{upsellText('upsell.experience.strategie.verrou')}</p>
            </div>
            <div className={CARD}>
              <h3 className="text-sm font-medium text-stone-900">{upsellText('upsell.experience.onglet.journal')}</h3>
              <Journal log={log.slice(0, 3)} arms={arms} compact />
            </div>
          </div>
        </section>
      ) : null}

      {activeTab === 'reglage' ? (
        status === 'draft' ? (
          <DraftSettings
            key={experiment.updatedAt}
            experiment={experiment}
            arms={arms}
            presentations={presentations}
            canWrite={canWrite}
            busy={busy}
            error={pending === null && !deliveryOpen ? actionError : null}
            onSave={(body) => void patch(body)}
          />
        ) : (
          <LockedSettings
            experiment={experiment}
            arms={arms}
            presentations={presentations}
            canToggleAutoSwitch={canPublish && (status === 'running' || status === 'paused')}
            disabled={busy || pending !== null}
            onAutoSwitch={(value) => open({ kind: 'auto_switch', value })}
          />
        )
      ) : null}

      {activeTab === 'journal' ? (
        <section className={CARD} data-testid="experiment-journal">
          <div className="mb-3 flex justify-end">
            <a href={`${UPSELL_API_BASE}/experiments/${encodeURIComponent(experiment.id)}?log=csv`} className={BUTTON} data-testid="experiment-log-export">
              {upsellText('upsell.experience.journal.exporter')}
            </a>
          </div>
          <Journal log={log} arms={arms} />
        </section>
      ) : null}

      {/* Revue I3 : le forçage d'un bras passe par un lien signé, donné ici à qui peut écrire. */}
      {canWrite && recipeLinks ? <RecipeLinks links={recipeLinks.links} unavailable={recipeLinks.unavailable} /> : null}
    </div>
  );
}

// ─── Bandeau de seuils ───────────────────────────────────────────────────────

function Progress({ label, value, max, testId }: { label: string; value: number; max: number; testId: string }) {
  const share = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return (
    <div className="min-w-40 flex-1" data-testid={testId}>
      <p className="text-xs">{label}</p>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-white" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.min(value, max)}>
        <div className="h-full rounded-full bg-amber-500" style={{ width: `${Math.round(share * 100)}%` }} />
      </div>
    </div>
  );
}

function ThresholdBanner({
  experiment,
  engine,
  arms,
  winnerArm,
  winnerLine,
  completed,
  dayNumber,
}: {
  experiment: { minDays: number; minPerArm: number; autoSwitch: boolean };
  engine: ExperimentEngineView | null;
  arms: readonly ArmWire[];
  winnerArm: ArmWire | null;
  winnerLine: DecisionLogWire | null;
  completed: boolean;
  dayNumber: number | null;
}) {
  // Sans le moteur, on ne sait pas : pas de verdict, même bandeau qu'avant les seuils.
  if (!engine || !engine.thresholdsMet) {
    return (
      <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" data-testid="experiment-thresholds">
        <p>
          <strong className="font-semibold">{upsellText('upsell.experience.seuils.titre')}</strong>{' '}
          {engine
            ? upsellText('upsell.experience.seuils.texte', {
                jour: dayNumber ?? DASH,
                jours: experiment.minDays,
                n: formatUpsellCount(engine.smallestArmLeads),
                min: formatUpsellCount(experiment.minPerArm),
                date: engine.earliestDecisionAt ? formatUpsellDate(engine.earliestDecisionAt) : DASH,
              })
            : upsellText('upsell.commun.erreur.chiffres')}
        </p>
        {engine ? (
          <div className="mt-2 flex flex-wrap gap-4">
            <Progress
              testId="experiment-progress-days"
              label={upsellExtraText('upsell.plus.experience.seuils.jours', { n: Math.min(Math.floor(engine.daysElapsed), experiment.minDays), min: experiment.minDays })}
              value={engine.daysElapsed}
              max={experiment.minDays}
            />
            <Progress
              testId="experiment-progress-leads"
              label={upsellExtraText('upsell.plus.experience.seuils.fiches', { n: formatUpsellCount(engine.smallestArmLeads), min: formatUpsellCount(experiment.minPerArm) })}
              value={engine.smallestArmLeads}
              max={experiment.minPerArm}
            />
          </div>
        ) : null}
      </div>
    );
  }

  const ready = engine.readyArmId ? arms.find((arm) => arm.id === engine.readyArmId) ?? null : null;
  const readyEngine = ready ? engine.arms[ready.id] : undefined;
  let verdict: string;
  if (completed && winnerArm && winnerLine) {
    verdict = upsellExtraText(winnerLine.actor === SYSTEM_ACTOR ? 'upsell.plus.experience.seuils.gagnant_auto' : 'upsell.plus.experience.seuils.gagnant_main', {
      bras: armName(winnerArm),
      date: formatUpsellDateTime(winnerLine.at),
    });
  } else if (completed) {
    verdict = upsellText('upsell.experiences.sans_gagnant');
  } else if (engine.guardrailBlocksLeader) {
    verdict = upsellExtraText('upsell.plus.experience.seuils.gardefou');
  } else if (ready && readyEngine?.probBest != null) {
    verdict = upsellText('upsell.experience.seuils.conditions', { bras: armName(ready), p: formatUpsellCount(Math.round(readyEngine.probBest * 100)) });
  } else {
    verdict = upsellText('upsell.experience.seuils.aucun');
  }
  return (
    <div className="rounded-lg border border-stone-200 bg-white px-4 py-3 text-sm text-stone-800" data-testid="experiment-thresholds-met">
      <strong className="font-medium">{upsellExtraText('upsell.plus.experience.seuils.atteints')}</strong> {verdict}
    </div>
  );
}

// ─── Tableau par bras ────────────────────────────────────────────────────────

function ArmsTable({
  arms,
  stats,
  engine,
  sliced,
  thresholdsMet,
  srmFailing,
  canPublish,
  disabled,
  presentations,
  onArm,
}: {
  arms: readonly ArmWire[];
  stats: StatsResult;
  /** Nul en vue découpée : probabilité, écart et garde-fou sont masqués. */
  engine: ExperimentEngineView | null;
  sliced: boolean;
  thresholdsMet: boolean;
  srmFailing: boolean;
  canPublish: boolean;
  disabled: boolean;
  presentations: readonly PresentationWire[];
  onArm: (armId: string, kind: 'arm_pause' | 'arm_resume') => void;
}) {
  const byArm = new Map(stats.arms.map((row) => [row.armId, row]));
  // Ordre fixe : le témoin, puis les bras par clé. Jamais de tri par résultat (P2).
  const ordered = [...arms].sort((a, b) => Number(b.isControl) - Number(a.isControl) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const verdictAllowed = thresholdsMet && !srmFailing && !sliced;
  const total = stats.total;
  const lowViews = ordered.flatMap((arm) => {
    const row = byArm.get(arm.id);
    return !arm.isControl && row && row.assigned > 0 && row.viewRate !== null && row.viewRate < LOW_VIEW_RATE ? [{ arm, row }] : [];
  });
  const withDenominator = (rate: number | null, part: number, whole: number): string =>
    rate === null ? DASH : `${formatUpsellRate(rate)} % · ${formatUpsellCount(part)} ${upsellExtraText('upsell.plus.experience.sur')} ${formatUpsellCount(whole)}`;

  return (
    <div className="space-y-2">
      {sliced ? (
        <p className="text-xs text-stone-500" data-testid="experiment-sliced">
          {upsellText('upsell.experience.decoupe')}
        </p>
      ) : null}
      <div className={`overflow-x-auto rounded-lg border bg-white ${srmFailing ? 'border-rose-300' : 'border-stone-200'}`}>
        <table className="min-w-full divide-y divide-stone-200 text-sm" data-testid="experiment-arms">
          <thead className="bg-stone-50">
            <tr>
              <th scope="col" className={TH}>{upsellText('upsell.experience.col.bras')}</th>
              <th scope="col" className={TH}>{upsellText('upsell.experience.col.part')}</th>
              <th scope="col" className={TH}>{upsellText('upsell.experience.col.fiches')}</th>
              <th scope="col" className={TH}>{upsellText('upsell.experience.col.vues')}</th>
              <th scope="col" className={TH}>{upsellText('upsell.experience.col.coches')}</th>
              <th scope="col" className={TH}>{upsellText('upsell.experience.col.commandes')}</th>
              <th scope="col" className={`${TH} font-normal`}>{upsellText('upsell.experience.col.prise')}</th>
              <th scope="col" className={TH}>{upsellText('upsell.experience.col.revenu')}</th>
              <th scope="col" className={TH}>{upsellText('upsell.experience.col.ecart')}</th>
              <th scope="col" className={TH}>{upsellText('upsell.experience.col.proba')}</th>
              <th scope="col" className={TH}>{upsellText('upsell.experience.col.gardefou')}</th>
              <th scope="col" className={TH}>{upsellText('upsell.experience.col.etat')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {ordered.map((arm) => {
              const row = byArm.get(arm.id);
              const figures = engine?.arms[arm.id];
              const presentation = arm.presentationId ? presentations.find((entry) => entry.id === arm.presentationId) : undefined;
              return (
                <tr key={arm.id} className={arm.isControl ? 'bg-stone-50' : undefined} data-testid={`experiment-arm-${arm.key}`}>
                  <td className={TD}>
                    <span className="font-medium text-stone-900">{armName(arm)}</span>
                    {arm.presentationId ? (
                      <Link href={`${UPSELL_ADMIN_ROOT}/presentations/${arm.presentationId}`} className="block text-xs text-stone-500 underline-offset-2 hover:underline">
                        {presentation ? `${presentation.name} · v${presentation.version}` : arm.presentationId}
                      </Link>
                    ) : null}
                  </td>
                  <td className={`${TD} tabular-nums`}>
                    {pct(arm.weightBp)} %
                    {arm.baseWeightBp !== arm.weightBp ? <span className="block text-xs text-stone-500">{upsellExtraText('upsell.plus.experience.part.base', { pct: pct(arm.baseWeightBp) })}</span> : null}
                  </td>
                  <td className={`${TD} tabular-nums`}>{row ? formatUpsellCount(row.assigned) : DASH}</td>
                  <td className={`${TD} tabular-nums`}>{arm.isControl || !row ? DASH : withDenominator(row.viewRate, row.exposed, row.assigned)}</td>
                  <td className={`${TD} tabular-nums`}>
                    {arm.isControl || !row ? DASH : `${formatUpsellCount(row.selected)}${row.unselected > 0 ? ` (−${formatUpsellCount(row.unselected)})` : ''}`}
                  </td>
                  <td className={`${TD} tabular-nums`}>{row ? withDenominator(row.orderRate, row.orders, row.assigned) : DASH}</td>
                  <td className={`${TD} tabular-nums text-stone-700`}>{arm.isControl || !row ? DASH : withDenominator(row.takeRate, row.ordersWithUpsell, row.orders)}</td>
                  <td className={`${TD} tabular-nums`}>
                    {row && row.revenuePerLeadCents !== null ? formatUpsellMad(Math.round(row.revenuePerLeadCents)) : DASH}
                  </td>
                  <td className={TD} data-testid={`experiment-gap-${arm.key}`}>
                    <GapCell figures={arm.isControl ? undefined : figures} verdictAllowed={verdictAllowed} srmFailing={srmFailing} />
                  </td>
                  <td className={TD} data-testid={`experiment-prob-${arm.key}`}>
                    <ProbabilityCell figures={arm.isControl ? undefined : figures} verdictAllowed={verdictAllowed} srmFailing={srmFailing} notch={engine?.probBestMin ?? 0.95} />
                  </td>
                  <td className={TD} data-testid={`experiment-guardrail-${arm.key}`}>
                    <GuardrailCell figures={figures} isControl={arm.isControl} />
                  </td>
                  <td className={TD}>
                    <span data-testid={`experiment-arm-status-${arm.key}`}>{upsellText(ARM_STATUS_TEXT[arm.status])}</span>
                    {!arm.isControl ? (
                      <Link href={`/admin/leads?arm=${encodeURIComponent(arm.id)}`} className="block text-xs text-stone-500 underline-offset-2 hover:underline">
                        {upsellText('upsell.experience.bras.commandes')}
                      </Link>
                    ) : null}
                    {canPublish && !arm.isControl && (arm.status === 'active' || arm.status === 'paused') ? (
                      <button
                        type="button"
                        className="mt-1 block text-xs text-stone-700 underline underline-offset-2 disabled:opacity-50"
                        disabled={disabled}
                        data-testid={`experiment-arm-${arm.status === 'active' ? 'pause' : 'resume'}-${arm.key}`}
                        onClick={() => onArm(arm.id, arm.status === 'active' ? 'arm_pause' : 'arm_resume')}
                      >
                        {upsellText(arm.status === 'active' ? 'upsell.experience.pause' : 'upsell.experience.reprendre')}
                      </button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="border-t border-stone-200 bg-stone-50 text-stone-700">
            <tr data-testid="experiment-total">
              <td className={TD}>{upsellExtraText('upsell.plus.experience.total')}</td>
              <td className={TD} />
              <td className={`${TD} tabular-nums`}>{formatUpsellCount(total.assigned)}</td>
              <td className={TD} />
              <td className={TD} />
              <td className={`${TD} tabular-nums`}>{withDenominator(total.orderRate, total.orders, total.assigned)}</td>
              <td className={`${TD} tabular-nums`}>{withDenominator(total.takeRate, total.ordersWithUpsell, total.orders)}</td>
              <td className={`${TD} tabular-nums`}>{total.revenuePerLeadCents !== null ? formatUpsellMad(Math.round(total.revenuePerLeadCents)) : DASH}</td>
              <td className={TD} colSpan={4} />
            </tr>
          </tfoot>
        </table>
      </div>
      {total.assigned === 0 ? (
        <p className="text-sm text-stone-600" data-testid="experiment-no-leads">
          {upsellText('upsell.experience.vide.fiches')}
        </p>
      ) : null}
      {lowViews.map(({ arm, row }) => (
        <p key={arm.id} className="text-xs text-stone-500" data-testid={`experiment-low-views-${arm.key}`}>
          {upsellText('upsell.experience.vues_basses', { bras: arm.key.toUpperCase(), n: Math.round((1 - (row.viewRate ?? 0)) * 10) })}
        </p>
      ))}
      <p className="text-xs text-stone-500">
        {upsellExtraText('upsell.plus.experience.gardefou.note')}{' '}
        {stats.mature ? upsellExtraText('upsell.plus.experience.fiches_mures', { jeunes: formatUpsellCount(stats.exclusions.immature), forcees: formatUpsellCount(stats.exclusions.forced) }) : ''}
      </p>
    </div>
  );
}

function GapCell({ figures, verdictAllowed, srmFailing }: { figures: ExperimentEngineArm | undefined; verdictAllowed: boolean; srmFailing: boolean }) {
  if (!figures || figures.gapMad === null || figures.gapInterval95Mad === null) return <span className="text-stone-400">{DASH}</span>;
  const [low, high] = figures.gapInterval95Mad;
  const containsZero = low <= 0 && high >= 0;
  const text = `${formatUpsellSigned(figures.gapMad, 2)} ${upsellText('upsell.commun.devise')} [${formatUpsellSigned(low, 2)} ; ${formatUpsellSigned(high, 2)}]`;
  // Avant les seuils, ou répartition anormale : gris, sans couleur de verdict (P2).
  const tone = !verdictAllowed || containsZero ? 'text-stone-500' : figures.gapMad > 0 ? 'text-emerald-700' : 'text-rose-700';
  return (
    <span className={`tabular-nums ${tone}`}>
      {text}
      {containsZero ? <span className="block text-xs">{upsellText('upsell.experience.ecart.nul')}</span> : null}
      {srmFailing ? (
        <span className="block text-xs text-rose-700">{upsellExtraText('upsell.plus.experience.non_fiable')}</span>
      ) : !verdictAllowed ? (
        <span className="block text-xs">{upsellText('upsell.commun.indicatif')}</span>
      ) : null}
    </span>
  );
}

function ProbabilityCell({
  figures,
  verdictAllowed,
  srmFailing,
  notch,
}: {
  figures: ExperimentEngineArm | undefined;
  verdictAllowed: boolean;
  srmFailing: boolean;
  notch: number;
}) {
  if (!figures || figures.probBest === null) return <span className="text-stone-400">{DASH}</span>;
  const percent = Math.round(figures.probBest * 100);
  return (
    <div className={`min-w-28 tabular-nums ${verdictAllowed ? 'text-stone-900' : 'text-stone-500'}`}>
      <div className="flex items-center gap-2">
        <div className="relative h-2 flex-1 rounded-full bg-stone-100" aria-hidden="true">
          <div className={`h-full rounded-full ${verdictAllowed ? 'bg-stone-700' : 'bg-stone-300'}`} style={{ width: `${percent}%` }} />
          <span className="absolute top-[-2px] h-3 w-px bg-stone-500" style={{ left: `${Math.round(notch * 100)}%` }} />
        </div>
        <span>{formatUpsellCount(percent)} %</span>
      </div>
      {figures.expectedLossPct !== null ? (
        <span className="block text-xs text-stone-500">{upsellExtraText('upsell.plus.experience.perte', { p: formatUpsellRate(figures.expectedLossPct / 100) })}</span>
      ) : null}
      {srmFailing ? (
        <span className="block text-xs text-rose-700">{upsellExtraText('upsell.plus.experience.non_fiable')}</span>
      ) : !verdictAllowed ? (
        <span className="block text-xs">{upsellText('upsell.commun.indicatif')}</span>
      ) : null}
    </div>
  );
}

function GuardrailCell({ figures, isControl }: { figures: ExperimentEngineArm | undefined; isControl: boolean }) {
  if (isControl) return <span className="text-stone-500">{upsellText('upsell.experience.gardefou.reference')}</span>;
  if (!figures) return <span className="text-stone-400">{DASH}</span>;
  if (figures.guardrail === 'not_judged' || figures.orderRateDeltaPoints === null) {
    return <span className="text-stone-500">{upsellExtraText('upsell.plus.experience.gardefou.non_juge')}</span>;
  }
  const ecart = formatUpsellSigned(figures.orderRateDeltaPoints);
  if (figures.guardrail === 'breached') return <span className="font-medium text-rose-800">{upsellText('upsell.experience.gardefou.franchi', { ecart })}</span>;
  if (figures.guardrail === 'warning') return <span className="font-medium text-amber-800">{upsellText('upsell.experience.gardefou.surveiller', { ecart })}</span>;
  return <span className="text-stone-700">{upsellText('upsell.experience.gardefou.respecte', { ecart })}</span>;
}

// ─── Journal des décisions ───────────────────────────────────────────────────

const MANUAL_ACTION_TEXT: Record<string, Parameters<typeof upsellExtraText>[0]> = {
  start: 'upsell.plus.experience.journal.action.start',
  pause: 'upsell.plus.experience.journal.action.pause',
  resume: 'upsell.plus.experience.journal.action.resume',
  stop: 'upsell.plus.experience.journal.action.stop',
  resume_arm: 'upsell.plus.experience.journal.action.resume_arm',
  auto_switch: 'upsell.plus.experience.journal.action.auto_switch',
  delivery_check: 'upsell.plus.experience.journal.action.delivery_check',
};

/** Une phrase lisible pour une ligne du journal ; les chiffres complets restent dépliables. */
function logSentence(line: DecisionLogWire, arms: readonly ArmWire[]): string {
  const detail: Record<string, unknown> = isRecord(line.detail) ? line.detail : {};
  const parts: string[] = [];
  const armOf = (value: unknown): string | null => {
    const arm = arms.find((entry) => entry.id === value || entry.key === value);
    return arm ? armName(arm) : null;
  };
  if (line.kind === 'manual' && typeof detail.action === 'string') {
    const key = MANUAL_ACTION_TEXT[detail.action];
    parts.push(key ? upsellExtraText(key) : detail.action);
  }
  if (line.kind === 'alert' && typeof detail.code === 'string') parts.push(detail.code);
  const arm = armOf(detail.arm) ?? armOf(detail.arm_key) ?? armOf(detail.winner_arm);
  if (arm) parts.push(arm);
  const weights = line.kind === 'rollback' ? detail.restored_weights_bp : detail.weights_bp;
  if (isRecord(weights)) {
    parts.push(
      Object.entries(weights)
        .flatMap(([key, value]) => (typeof value === 'number' ? [`${key} ${pct(value)} %`] : []))
        .join(' · '),
    );
  }
  if (detail.before_thresholds === true) parts.push(upsellExtraText('upsell.plus.experience.journal.avant_seuils'));
  if (typeof detail.reason === 'string' && detail.reason !== '') parts.push(upsellExtraText('upsell.plus.experience.journal.motif', { motif: detail.reason }));
  return parts.filter((part) => part !== '').join(' — ');
}

function Journal({ log, arms, compact = false }: { log: readonly DecisionLogWire[]; arms: readonly ArmWire[]; compact?: boolean }) {
  if (log.length === 0) {
    return (
      <p className="mt-2 text-sm text-stone-500" data-testid="experiment-log-empty">
        {upsellText('upsell.experience.journal.vide')}
      </p>
    );
  }
  const kindLabel = (kind: string) => {
    const key = LOG_KIND_TEXT[kind];
    return key ? upsellText(key) : upsellExtraText('upsell.plus.experience.journal.alert');
  };
  const actor = (line: DecisionLogWire): ReactNode =>
    line.actor === SYSTEM_ACTOR ? (
      <>
        {upsellText('upsell.experience.journal.systeme')}{' '}
        <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-600">{upsellText('upsell.experience.journal.auto')}</span>
      </>
    ) : (
      line.actor
    );
  if (compact) {
    return (
      <ul className="mt-2 space-y-1 text-sm text-stone-700" data-testid="experiment-log-recent">
        {log.map((line) => (
          <li key={line.id}>
            <span className="tabular-nums text-stone-500">{formatUpsellDateTime(line.at)}</span> {kindLabel(line.kind)} · {actor(line)}
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-stone-200 text-sm" data-testid="experiment-log">
        <thead>
          <tr>
            <th scope="col" className={TH}>{upsellText('upsell.experience.journal.col.date')}</th>
            <th scope="col" className={TH}>{upsellText('upsell.experience.journal.col.decision')}</th>
            <th scope="col" className={TH}>{upsellText('upsell.experience.journal.col.par')}</th>
            <th scope="col" className={TH}>{upsellText('upsell.experience.journal.col.detail')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-100">
          {log.map((line) => (
            <tr key={line.id} data-testid={`experiment-log-${line.kind}`}>
              <td className={`${TD} whitespace-nowrap tabular-nums text-stone-600`}>{formatUpsellDateTime(line.at)}</td>
              <td className={TD}>{kindLabel(line.kind)}</td>
              <td className={TD}>{actor(line)}</td>
              <td className={TD}>
                <span>{logSentence(line, arms)}</span>
                <details className="mt-1 text-xs text-stone-500">
                  <summary className="cursor-pointer">{upsellExtraText('upsell.plus.experience.journal.chiffres')}</summary>
                  <pre className="mt-1 overflow-x-auto rounded bg-stone-50 p-2">{JSON.stringify(line.detail, null, 2)}</pre>
                </details>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ─── Rappel livraison (14 jours) ─────────────────────────────────────────────

type DeliveryCheck = NonNullable<ExperimentPatch['deliveryCheck']>;

function DeliveryReminder({
  winnerArm,
  winnerLine,
  log,
  now,
  canPublish,
  busy,
  open,
  error,
  onOpen,
  onClose,
  onSubmit,
}: {
  winnerArm: ArmWire;
  winnerLine: DecisionLogWire;
  log: readonly DecisionLogWire[];
  now: Date;
  canPublish: boolean;
  busy: boolean;
  open: boolean;
  error: string | null;
  onOpen: () => void;
  onClose: () => void;
  onSubmit: (check: DeliveryCheck) => void;
}) {
  const [twoKits, setTwoKits] = useState('');
  const [oneKit, setOneKit] = useState('');
  const [removed, setRemoved] = useState('');
  const [verdict, setVerdict] = useState<DeliveryCheck['verdict']>('confirm');
  const [note, setNote] = useState('');
  const [invalid, setInvalid] = useState(false);

  const decidedAt = new Date(winnerLine.at).getTime();
  const dueAt = decidedAt + DELIVERY_DAYS * DAY_MS;
  const checked = log.some((line) => line.kind === 'manual' && isRecord(line.detail) && line.detail.type === 'delivery_check' && new Date(line.at).getTime() >= decidedAt);
  const due = now.getTime() >= dueAt;

  const submit = () => {
    const two = Number(twoKits.replace(',', '.'));
    const one = Number(oneKit.replace(',', '.'));
    const count = Number(removed);
    const ok = twoKits.trim() !== '' && oneKit.trim() !== '' && removed.trim() !== '' && [two, one].every((value) => Number.isFinite(value) && value >= 0 && value <= 100) && Number.isInteger(count) && count >= 0;
    setInvalid(!ok);
    if (!ok) return;
    onSubmit({ deliveredTwoKitsPct: two, deliveredOneKitPct: one, removedAtCall: count, verdict, ...(note.trim() ? { note: note.trim() } : {}) });
  };

  return (
    <div
      className={`rounded-lg border px-4 py-3 text-sm ${due && !checked ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-stone-200 bg-white text-stone-700'}`}
      data-testid="experiment-delivery"
    >
      <p>{upsellText('upsell.experience.livraison.encadre', { date: formatUpsellDate(new Date(dueAt)) })}</p>
      {checked ? <p className="mt-1 text-xs">{upsellExtraText('upsell.plus.experience.livraison.faite')}</p> : null}
      {due && !checked ? (
        <div className="mt-2" data-testid="experiment-delivery-due">
          <p>{upsellText('upsell.experience.livraison.rappel')}</p>
          <p className="mt-2 flex flex-wrap items-center gap-3">
            <Link href={`/admin/leads?upsell=with&arm=${encodeURIComponent(winnerArm.id)}`} className="underline underline-offset-2">
              {upsellExtraText('upsell.plus.experience.livraison.voir')}
            </Link>
            {canPublish && !open ? (
              <button type="button" className={BUTTON} onClick={onOpen} data-testid="experiment-delivery-open">
                {upsellText('upsell.experience.livraison.saisir')}
              </button>
            ) : null}
          </p>
          {open ? (
            <div className="mt-3 space-y-3 rounded-md border border-amber-200 bg-white p-3 text-stone-800" data-testid="experiment-delivery-form">
              <p className="text-xs text-stone-500">{upsellText('upsell.experience.livraison.source')}</p>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block text-sm">
                  {upsellExtraText('upsell.plus.experience.livraison.deux_kits')}
                  <input inputMode="decimal" value={twoKits} onChange={(event) => setTwoKits(event.target.value)} className={INPUT} data-testid="experiment-delivery-two" />
                </label>
                <label className="block text-sm">
                  {upsellExtraText('upsell.plus.experience.livraison.un_kit')}
                  <input inputMode="decimal" value={oneKit} onChange={(event) => setOneKit(event.target.value)} className={INPUT} data-testid="experiment-delivery-one" />
                </label>
                <label className="block text-sm">
                  {upsellExtraText('upsell.plus.experience.livraison.retraits')}
                  <input inputMode="numeric" value={removed} onChange={(event) => setRemoved(event.target.value)} className={INPUT} data-testid="experiment-delivery-removed" />
                </label>
              </div>
              <fieldset className="flex flex-wrap gap-4">
                <label className="inline-flex items-center gap-2">
                  <input type="radio" name="delivery-verdict" checked={verdict === 'confirm'} onChange={() => setVerdict('confirm')} />
                  {upsellText('upsell.experience.livraison.confirme')}
                </label>
                <label className="inline-flex items-center gap-2">
                  <input type="radio" name="delivery-verdict" checked={verdict === 'rollback'} onChange={() => setVerdict('rollback')} data-testid="experiment-delivery-rollback" />
                  {upsellText('upsell.experience.livraison.annule')}
                </label>
              </fieldset>
              <label className="block text-sm">
                {upsellExtraText('upsell.plus.experience.livraison.note')}
                <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={1000} className={INPUT} />
              </label>
              {invalid ? <p role="alert" className="text-rose-800">{upsellExtraText('upsell.plus.experience.livraison.invalide')}</p> : null}
              {error ? <p role="alert" className="text-rose-800">{error}</p> : null}
              <div className="flex flex-wrap gap-2">
                <button type="button" className={BUTTON_PRIMARY} disabled={busy} onClick={submit} data-testid="experiment-delivery-submit">
                  {busy ? upsellText('upsell.commun.action.en_cours') : upsellText('upsell.commun.action.enregistrer')}
                </button>
                <button type="button" className={BUTTON} disabled={busy} onClick={onClose}>
                  {upsellText('upsell.commun.action.annuler')}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// ─── Réglage ─────────────────────────────────────────────────────────────────

function StrategyCards({ value, onChange, disabled }: { value: UpsellStrategy; onChange?: (next: UpsellStrategy) => void; disabled: boolean }) {
  return (
    <fieldset data-testid="experiment-strategy">
      <legend className="text-sm font-medium text-stone-900">{upsellText('upsell.experience.strategie')}</legend>
      <div className="mt-2 grid gap-3 md:grid-cols-3">
        {STRATEGIES.map((strategy) => (
          <label
            key={strategy}
            data-testid={`experiment-strategy-${strategy}`}
            className={`block rounded-lg border p-3 text-sm ${value === strategy ? 'border-stone-900 bg-stone-50' : 'border-stone-200 bg-white'}`}
          >
            <span className="flex items-center gap-2 font-medium text-stone-900">
              <input type="radio" name="strategy" value={strategy} checked={value === strategy} disabled={disabled} onChange={() => onChange?.(strategy)} />
              {upsellText(`upsell.experience.strategie.${strategy}`)}
            </span>
            <span className={`mt-1 block text-xs ${strategy === 'thompson' ? 'text-amber-800' : 'text-stone-600'}`}>{upsellText(`upsell.experience.strategie.${strategy}.aide`)}</span>
          </label>
        ))}
      </div>
      {disabled ? <p className="mt-2 text-xs text-stone-500">{upsellText('upsell.experience.strategie.verrou')}</p> : null}
    </fieldset>
  );
}

interface DraftArm {
  key: string;
  label: string;
  isControl: boolean;
  presentationId: string;
  percent: string;
}

function nextArmKey(taken: readonly string[]): string {
  for (const letter of 'abcdefghijklmnopqrstuvwxyz') if (!taken.includes(letter)) return letter;
  return `bras-${taken.length + 1}`;
}

/**
 * Réglage d'une expérience en brouillon : nom, clé, stratégie, seuils, bras et
 * parts. Exporté pour l'étape 4 de la mise en place guidée (décision CO-37),
 * qui monte CE formulaire au lieu d'en garder un second.
 */
export function DraftSettings({
  experiment,
  arms,
  presentations,
  canWrite,
  busy,
  error,
  onSave,
}: {
  experiment: ExperimentDetailData['experiment'];
  arms: readonly ArmWire[];
  presentations: readonly PresentationWire[];
  canWrite: boolean;
  busy: boolean;
  error: string | null;
  onSave: (body: ExperimentPatch) => void;
}) {
  const [name, setName] = useState(experiment.name);
  const [key, setKey] = useState(experiment.key);
  const [strategy, setStrategy] = useState<UpsellStrategy>(experiment.strategy);
  const [minDays, setMinDays] = useState(String(experiment.minDays));
  const [minPerArm, setMinPerArm] = useState(String(experiment.minPerArm));
  const [autoSwitch, setAutoSwitch] = useState(experiment.autoSwitch);
  const [holdout, setHoldout] = useState(String(experiment.holdoutPct));
  const [rows, setRows] = useState<DraftArm[]>(() => {
    const ordered = [...arms].sort((a, b) => Number(b.isControl) - Number(a.isControl) || (a.key < b.key ? -1 : 1));
    const initial = ordered.map((arm) => ({ key: arm.key, label: arm.label, isControl: arm.isControl, presentationId: arm.presentationId ?? '', percent: String(arm.baseWeightBp / 100) }));
    return initial.some((row) => row.isControl) ? initial : [{ key: 'temoin', label: upsellExtraText('upsell.plus.experience.reglage.temoin'), isControl: true, presentationId: '', percent: '100' }, ...initial];
  });
  const published = useMemo(() => presentations.filter((entry) => entry.status === 'published'), [presentations]);
  const offerRows = rows.filter((row) => !row.isControl);

  const problems: string[] = [];
  const days = Number(minDays);
  const perArm = Number(minPerArm);
  const holdoutPct = Number(holdout);
  const percents = rows.map((row) => Number(row.percent.replace(',', '.')));
  const sum = percents.reduce((total, value) => total + (Number.isFinite(value) ? value : 0), 0);
  const controlPercent = percents[rows.findIndex((row) => row.isControl)] ?? 0;
  if (name.trim() === '') problems.push(upsellExtraText('upsell.plus.commun.obligatoire'));
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/u.test(key)) problems.push(upsellExtraText('upsell.plus.offre.cle.format'));
  if (!Number.isInteger(days) || days < MIN_DAYS) problems.push(upsellExtraText('upsell.plus.experience.reglage.jours.min', { min: MIN_DAYS }));
  if (!Number.isInteger(perArm) || perArm < MIN_PER_ARM) problems.push(upsellExtraText('upsell.plus.experience.reglage.fiches.min', { min: MIN_PER_ARM }));
  if (!Number.isInteger(holdoutPct) || holdoutPct < 5 || holdoutPct > 50) problems.push(upsellExtraText('upsell.plus.experience.reglage.temoin.bornes'));
  if (percents.some((value) => !Number.isFinite(value) || value < 0 || Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) || Math.abs(sum - 100) > 0.001) {
    problems.push(upsellExtraText('upsell.plus.experience.reglage.parts.somme', { somme: formatUpsellAmount(Math.round(sum * 100)) }));
  } else if (controlPercent < holdoutPct) {
    problems.push(upsellExtraText('upsell.plus.experience.reglage.parts.temoin', { pct: holdoutPct }));
  }
  if (offerRows.some((row) => row.presentationId === '')) problems.push(upsellExtraText('upsell.plus.experience.reglage.presentation.requise'));

  const update = (index: number, change: Partial<DraftArm>) => setRows((current) => current.map((row, at) => (at === index ? { ...row, ...change } : row)));
  const equalParts = () =>
    setRows((current) => {
      const share = Math.floor(10000 / current.length);
      return current.map((row, index) => ({ ...row, percent: String((share + (index === 0 ? 10000 - share * current.length : 0)) / 100) }));
    });
  const save = () => {
    if (problems.length > 0) return;
    const body: ExperimentPatch = {
      name: name.trim(),
      ...(key !== experiment.key ? { key } : {}),
      strategy,
      // Une autre stratégie a d'autres paramètres : on repart de ses valeurs par défaut.
      ...(strategy !== experiment.strategy ? { strategyConfig: {} } : {}),
      minDays: days,
      minPerArm: perArm,
      autoSwitch,
      holdoutPct,
      arms: rows.map<ArmInput>((row, index) => ({
        key: row.key,
        label: row.label.trim() || row.key,
        isControl: row.isControl,
        presentationId: row.isControl ? null : row.presentationId,
        baseWeightBp: Math.round((percents[index] ?? 0) * 100),
      })),
    };
    onSave(body);
  };

  return (
    <section className="space-y-4" data-testid="experiment-settings-draft">
      <div className={`${CARD} space-y-4`}>
        <label className="block text-sm">
          {upsellExtraText('upsell.plus.experience.reglage.nom')}
          <input value={name} onChange={(event) => setName(event.target.value)} maxLength={120} disabled={!canWrite} className={INPUT} data-testid="experiment-name" />
        </label>
        <label className="block text-sm">
          {upsellExtraText('upsell.plus.experience.reglage.cle')}
          <input value={key} onChange={(event) => setKey(event.target.value.trim().toLowerCase())} maxLength={40} disabled={!canWrite} className={`${INPUT} font-mono`} data-testid="experiment-key" />
        </label>
        <StrategyCards value={strategy} onChange={setStrategy} disabled={!canWrite} />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block text-sm">
            {upsellText('upsell.experience.reglage.jours')}
            <input inputMode="numeric" value={minDays} onChange={(event) => setMinDays(event.target.value)} disabled={!canWrite} className={INPUT} data-testid="experiment-min-days" />
          </label>
          <label className="block text-sm">
            {upsellText('upsell.experience.reglage.fiches')}
            <input inputMode="numeric" value={minPerArm} onChange={(event) => setMinPerArm(event.target.value)} disabled={!canWrite} className={INPUT} data-testid="experiment-min-per-arm" />
          </label>
          <label className="block text-sm">
            {upsellText('upsell.experience.reglage.temoin')}
            <input inputMode="numeric" value={holdout} onChange={(event) => setHoldout(event.target.value)} disabled={!canWrite} className={INPUT} data-testid="experiment-holdout" />
          </label>
          <label className="flex items-center gap-2 self-end text-sm">
            <input type="checkbox" checked={autoSwitch} onChange={(event) => setAutoSwitch(event.target.checked)} disabled={!canWrite} data-testid="experiment-auto-switch" />
            {upsellText('upsell.experience.reglage.bascule')}
          </label>
        </div>
      </div>

      <div className={`${CARD} space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium text-stone-900">{upsellText('upsell.experience.col.bras')}</h3>
          {canWrite ? (
            <div className="flex gap-2">
              <button type="button" className={BUTTON} onClick={equalParts} data-testid="experiment-equal-parts">
                {upsellText('upsell.experience.reglage.parts_egales')}
              </button>
              <button
                type="button"
                className={BUTTON}
                disabled={offerRows.length >= MAX_OFFER_ARMS}
                data-testid="experiment-add-arm"
                onClick={() => setRows((current) => [...current, { key: nextArmKey(current.map((row) => row.key)), label: '', isControl: false, presentationId: '', percent: '0' }])}
              >
                {upsellText('upsell.experience.reglage.ajouter_bras')}
              </button>
            </div>
          ) : null}
        </div>
        {offerRows.length === 0 ? (
          <p className="text-sm text-stone-600" data-testid="experiment-no-arm">
            {upsellText('upsell.experience.vide.bras')}
          </p>
        ) : null}
        {published.length === 0 ? (
          <p className="text-sm text-stone-600">
            {upsellText('upsell.experiences.vide.sans_presentation')}{' '}
            <Link href={`${UPSELL_ADMIN_ROOT}/presentations`} className="underline underline-offset-2">
              {upsellText('upsell.commun.onglet.presentations')}
            </Link>
          </p>
        ) : null}
        {offerRows.length > WARN_OFFER_ARMS ? <p className="text-xs text-amber-800">{upsellExtraText('upsell.plus.experience.reglage.trop_de_bras')}</p> : null}
        <ul className="space-y-2">
          {rows.map((row, index) => (
            <li key={row.key} className="grid items-end gap-2 sm:grid-cols-[4rem_1fr_1fr_6rem_auto]" data-testid={`experiment-draft-arm-${row.key}`}>
              <span className="pb-2 font-mono text-xs text-stone-500">{row.key}</span>
              {row.isControl ? (
                <span className="pb-2 text-sm text-stone-700 sm:col-span-2">{upsellText('upsell.experience.temoin')}</span>
              ) : (
                <>
                  <label className="block text-xs text-stone-600">
                    {upsellExtraText('upsell.plus.experience.reglage.libelle')}
                    <input value={row.label} onChange={(event) => update(index, { label: event.target.value })} maxLength={80} disabled={!canWrite} className={INPUT} />
                  </label>
                  <label className="block text-xs text-stone-600">
                    {upsellExtraText('upsell.plus.experience.reglage.presentation')}
                    <select value={row.presentationId} onChange={(event) => update(index, { presentationId: event.target.value })} disabled={!canWrite} className={INPUT}>
                      <option value="">{DASH}</option>
                      {published.map((entry) => (
                        <option key={entry.id} value={entry.id}>
                          {entry.name} · v{entry.version}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              <label className="block text-xs text-stone-600">
                {upsellText('upsell.experience.col.part')} (%)
                <input inputMode="decimal" value={row.percent} onChange={(event) => update(index, { percent: event.target.value })} disabled={!canWrite} className={INPUT} data-testid={`experiment-draft-part-${row.key}`} />
              </label>
              {canWrite && !row.isControl ? (
                <button type="button" className={`${BUTTON} mb-0.5`} onClick={() => setRows((current) => current.filter((_, at) => at !== index))}>
                  {upsellExtraText('upsell.plus.experience.reglage.retirer')}
                </button>
              ) : (
                <span />
              )}
            </li>
          ))}
        </ul>
      </div>

      {problems.length > 0 ? (
        <ul className="list-disc space-y-1 pl-5 text-sm text-rose-800" data-testid="experiment-draft-problems">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm font-medium text-rose-800" data-testid="experiment-save-error">
          {error}
        </p>
      ) : null}
      {canWrite ? (
        <button type="button" className={BUTTON_PRIMARY} disabled={busy || problems.length > 0} onClick={save} data-testid="experiment-save">
          {busy ? upsellText('upsell.commun.action.en_cours') : upsellText('upsell.commun.action.enregistrer')}
        </button>
      ) : null}
    </section>
  );
}

function LockedSettings({
  experiment,
  arms,
  presentations,
  canToggleAutoSwitch,
  disabled,
  onAutoSwitch,
}: {
  experiment: ExperimentDetailData['experiment'];
  arms: readonly ArmWire[];
  presentations: readonly PresentationWire[];
  canToggleAutoSwitch: boolean;
  disabled: boolean;
  onAutoSwitch: (value: boolean) => void;
}) {
  const yesNo = (value: boolean) => upsellExtraText(value ? 'upsell.plus.reglages.oui' : 'upsell.plus.reglages.non');
  return (
    <section className="space-y-4" data-testid="experiment-settings-locked">
      <div className={CARD}>
        <StrategyCards value={experiment.strategy} disabled />
      </div>
      <dl className={`${CARD} grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4`}>
        <div>
          <dt className="text-xs text-stone-500">{upsellText('upsell.experience.reglage.jours')}</dt>
          <dd className="tabular-nums">{experiment.minDays}</dd>
        </div>
        <div>
          <dt className="text-xs text-stone-500">{upsellText('upsell.experience.reglage.fiches')}</dt>
          <dd className="tabular-nums">{formatUpsellCount(experiment.minPerArm)}</dd>
        </div>
        <div>
          <dt className="text-xs text-stone-500">{upsellText('upsell.experience.reglage.temoin')}</dt>
          <dd className="tabular-nums">
            {experiment.holdoutPct} % <span className="text-xs text-stone-500">· {upsellExtraText('upsell.plus.experience.reglage.temoin.fige')}</span>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-stone-500">{upsellText('upsell.experience.reglage.bascule')}</dt>
          <dd data-testid="experiment-auto-switch-state">
            {yesNo(experiment.autoSwitch)}
            {canToggleAutoSwitch ? (
              <button
                type="button"
                className="ml-3 text-xs text-stone-700 underline underline-offset-2 disabled:opacity-50"
                disabled={disabled}
                data-testid="experiment-auto-switch-toggle"
                onClick={() => onAutoSwitch(!experiment.autoSwitch)}
              >
                {upsellExtraText(experiment.autoSwitch ? 'upsell.plus.experience.bascule.couper' : 'upsell.plus.experience.bascule.activer')}
              </button>
            ) : null}
          </dd>
        </div>
      </dl>
      <div className={`${CARD} overflow-x-auto`}>
        <table className="min-w-full text-sm">
          <thead>
            <tr>
              <th scope="col" className={TH}>{upsellText('upsell.experience.col.bras')}</th>
              <th scope="col" className={TH}>{upsellExtraText('upsell.plus.experience.reglage.presentation')}</th>
              <th scope="col" className={TH}>{upsellText('upsell.experience.col.part')}</th>
              <th scope="col" className={TH}>{upsellText('upsell.experience.col.etat')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {arms.map((arm) => {
              const presentation = arm.presentationId ? presentations.find((entry) => entry.id === arm.presentationId) : undefined;
              return (
                <tr key={arm.id}>
                  <td className={TD}>{armName(arm)}</td>
                  <td className={TD}>{arm.presentationId ? (presentation ? `${presentation.name} · v${presentation.version}` : arm.presentationId) : DASH}</td>
                  <td className={`${TD} tabular-nums`}>
                    {pct(arm.weightBp)} % <span className="text-xs text-stone-500">{upsellExtraText('upsell.plus.experience.part.base', { pct: pct(arm.baseWeightBp) })}</span>
                  </td>
                  <td className={TD}>{upsellText(ARM_STATUS_TEXT[arm.status])}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
