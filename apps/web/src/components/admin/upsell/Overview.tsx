'use client';

/**
 * Vue d'ensemble de l'atelier (UPS-048) — 05-back-office/ecrans/vue-ensemble.md.
 *
 * Trois questions en dix secondes : l'upsell est-il en service, rapporte-t-il
 * plus que le témoin, quelque chose demande-t-il l'attention.
 *
 * Règles tenues ici :
 *   - aucun chiffre sans son dénominateur et sa période ;
 *   - sous les seuils (jours, fiches par bras), l'écart est gris, suivi de
 *     « Trop tôt pour conclure » : ni flèche, ni couleur, ni bras « en tête » ;
 *   - seuils atteints (c'est le moteur qui le dit : `engine.thresholdsMet`,
 *     CO-34) : le bras en tête, sa probabilité d'être le meilleur, son écart au
 *     témoin et l'intervalle à 95 % — des chiffres du moteur, aucun calcul ici ;
 *   - aucun gagnant n'est annoncé ici : les alertes viennent de
 *     `computeUpsellAlerts`, qui reçoit les diagnostics du moteur et ne signale
 *     rien avant les seuils (BO-09) ;
 *   - l'écran ne modifie rien : couper se fait dans les réglages.
 *
 * Les données viennent des routes de l'atelier (`api.ts`). Les chiffres ont
 * leur propre état d'erreur : s'ils manquent, le reste de la page reste utilisable.
 */
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import { computeUpsellAlerts, type UpsellAdminAlert, type UpsellAlertExperiment, type UpsellAlertsState } from '@/lib/upsell/admin/alerts';
import type { UpsellStockState } from '@/lib/upsell/eligibility';

import {
  upsellApi,
  type ExperimentDetail,
  type ExperimentWire,
  type OfferWire,
  type PresentationWire,
  type SettingsResult,
  type StatsEngine,
  type StatsResult,
} from './api';
import { isUpsellTextKey, upsellExtraText, upsellText, type UpsellTextKey, type UpsellTextValues } from './texts';
import {
  formatUpsellCount,
  formatUpsellDate,
  formatUpsellDateTime,
  formatUpsellMad,
  formatUpsellRate,
  formatUpsellSigned,
  UPSELL_ADMIN_ROOT,
  UpsellBreadcrumb,
} from './UpsellTabs';

export const UPSELL_OVERVIEW_PERIODS = ['7', '14', '30', 'all'] as const;
export type UpsellOverviewPeriod = (typeof UPSELL_OVERVIEW_PERIODS)[number];
export const UPSELL_OVERVIEW_DEFAULT_PERIOD: UpsellOverviewPeriod = '14';

/** Période lue dans l'URL (`?period=`) ; valeur inconnue : 14 jours. */
export function parseUpsellOverviewPeriod(raw: string | string[] | undefined): UpsellOverviewPeriod {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return (UPSELL_OVERVIEW_PERIODS as readonly string[]).includes(value ?? '') ? (value as UpsellOverviewPeriod) : UPSELL_OVERVIEW_DEFAULT_PERIOD;
}

const PERIOD_LABEL: Record<UpsellOverviewPeriod, UpsellTextKey> = {
  '7': 'upsell.vue.periode.7',
  '14': 'upsell.vue.periode.14',
  '30': 'upsell.vue.periode.30',
  all: 'upsell.vue.periode.tout',
};

const DAY_MS = 86_400_000;
const LAST_VISIT_KEY = 'upsell.vue.derniere_visite';
const SYSTEM_ACTOR = 'system:tick';
const DASH = '—';

export interface OverviewProps {
  period: UpsellOverviewPeriod;
  canWrite: boolean;
  canPublish: boolean;
  /** Stock par SKU, lu par la page côté serveur. Nul ou absent : non lu, aucune alerte de stock n'est calculée. */
  stock?: Readonly<Record<string, UpsellStockState | null>> | null;
  /** Horloge, pour les tests. */
  now?: () => Date;
}

export interface UpsellOverviewData {
  settings: SettingsResult;
  offers: OfferWire[];
  experiments: ExperimentWire[];
  /** L'expérience en cours. */
  current: ExperimentDetail | null;
  /** Expérience terminée sur un gagnant, encore servie : pour ses alertes. */
  completed: ExperimentDetail | null;
  presentations: PresentationWire[];
}

type Async<T> = { status: 'loading' } | { status: 'error' } | { status: 'ready'; value: T };

interface Figures {
  /** Chiffres de la période choisie. */
  period: StatsResult;
  /** Chiffres depuis le début : c'est sur eux que se lisent les seuils. */
  all: StatsResult;
}

interface Totals {
  assigned: number;
  orders: number;
  ordersWithUpsell: number;
  revenueNetCents: number;
}

const ratio = (numerator: number, denominator: number): number | null => (denominator > 0 ? numerator / denominator : null);

function totalsOf(rows: readonly Totals[]): Totals {
  return rows.reduce<Totals>(
    (sum, row) => ({
      assigned: sum.assigned + row.assigned,
      orders: sum.orders + row.orders,
      ordersWithUpsell: sum.ordersWithUpsell + row.ordersWithUpsell,
      revenueNetCents: sum.revenueNetCents + row.revenueNetCents,
    }),
    { assigned: 0, orders: 0, ordersWithUpsell: 0, revenueNetCents: 0 },
  );
}

function toAlertExperiment(detail: ExperimentDetail, stats: StatsResult | null): UpsellAlertExperiment {
  const byArm = new Map((stats?.arms ?? []).map((arm) => [arm.armId, arm]));
  return {
    id: detail.experiment.id,
    name: detail.experiment.name,
    status: detail.experiment.status,
    autoSwitch: detail.experiment.autoSwitch,
    minDays: detail.experiment.minDays,
    minPerArm: detail.experiment.minPerArm,
    startedAt: detail.experiment.startedAt ? new Date(detail.experiment.startedAt) : null,
    winnerArmId: detail.experiment.winnerArmId,
    arms: detail.arms.map((arm) => ({
      armId: arm.id,
      key: arm.key,
      isControl: arm.isControl,
      status: arm.status,
      weightBp: arm.weightBp,
      n: byArm.get(arm.id)?.assigned ?? 0,
      orders: byArm.get(arm.id)?.orders ?? 0,
    })),
    log: detail.log.map((line) => ({ at: new Date(line.at), kind: line.kind, detail: line.detail as Record<string, unknown>, actor: line.actor })),
    ...(stats?.engine ? { diagnostics: engineDiagnostics(stats.engine) } : {}),
  };
}

/**
 * Diagnostics du moteur (CO-34) dans la forme que `computeUpsellAlerts` attend :
 * avec eux s'ouvrent A-UPS-03 (conditions remplies, bascule désactivée) et
 * A-UPS-09 (seuils atteints sans conclusion), A-UPS-07 suit le contrôle du
 * moment et A-UPS-01b se ferme dès que la probabilité repasse sous 90 %.
 */
function engineDiagnostics(engine: StatsEngine): NonNullable<UpsellAlertExperiment['diagnostics']> {
  const probBest: Record<string, number> = {};
  const orderRateDropProb: Record<string, number> = {};
  for (const [armId, arm] of Object.entries(engine.arms)) {
    if (arm.probBest !== null) probBest[armId] = arm.probBest;
    if (arm.orderRateDropProbability !== null) orderRateDropProb[armId] = arm.orderRateDropProbability;
  }
  return { blockers: engine.blockers, leaderArmId: engine.leaderArmId, probBest, orderRateDropProb };
}

/** État passé à `computeUpsellAlerts`, depuis ce que les routes rendent. Pure. */
export function buildOverviewAlertsState(data: UpsellOverviewData, figures: StatsResult | null, stock: OverviewProps['stock']): UpsellAlertsState {
  const service: UpsellAlertsState['service'] = data.settings.serverSwitch === 'off' ? 'env_off' : data.settings.settings.enabled ? 'on' : 'settings_off';
  const details = [data.current, data.completed].filter((detail): detail is ExperimentDetail => detail !== null);
  const servedPresentations = new Set(
    details.flatMap((detail) => detail.arms.filter((arm) => arm.status === 'active' || arm.status === 'winner').map((arm) => arm.presentationId)),
  );
  const servedOffers = new Set(data.presentations.filter((presentation) => servedPresentations.has(presentation.id)).map((presentation) => presentation.offerId));
  return {
    service,
    experiments: details.map((detail) => toAlertExperiment(detail, detail === data.current ? figures : null)),
    offers: stock
      ? data.offers
          .filter((offer) => offer.status === 'active' && offer.lines.every((line) => Object.prototype.hasOwnProperty.call(stock, line.sku)))
          .map((offer) => ({
            offerId: offer.id,
            name: offer.name,
            served: servedOffers.has(offer.id),
            lines: offer.lines.map((line) => ({ sku: line.sku, quantity: line.quantity, stock: stock[line.sku] ?? null, sold7d: 0 })),
          }))
      : [],
    presentations: data.presentations
      .filter((presentation) => presentation.status !== 'archived')
      .map((presentation) => ({
        presentationId: presentation.id,
        name: presentation.name,
        version: presentation.version,
        status: presentation.status,
        template: presentation.template,
        content: presentation.content,
        served: servedPresentations.has(presentation.id),
      })),
  };
}

const numberOf = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const textOf = (value: unknown): string => (typeof value === 'string' && value !== '' ? value : DASH);

/** Phrase d'une alerte : le texte de l'atelier, avec les valeurs calculées. Une valeur inconnue s'écrit « — ». */
export function upsellAlertText(alert: UpsellAdminAlert, guardrailDropBp: number): string {
  const values = alert.values;
  const orderRate = numberOf(values.orderRate);
  const controlRate = numberOf(values.controlOrderRate);
  const weightBp = numberOf(values.weightBp);
  const controlWeightBp = numberOf(values.controlWeightBp);
  const probBest = numberOf(values.probBest);
  const block = typeof values.block === 'string' ? `upsell.editeur.bloc.${values.block}` : '';
  const locale = typeof values.locale === 'string' ? `upsell.editeur.langue.${values.locale}` : '';
  const filled: UpsellTextValues = {
    bras: textOf(values.arm),
    nom: textOf(values.experiment ?? values.presentation),
    offre: textOf(values.offer),
    date: alert.at ? formatUpsellDateTime(alert.at) : DASH,
    taux: orderRate === null ? DASH : formatUpsellRate(orderRate),
    temoin: alert.code === 'A-UPS-02' ? (controlWeightBp === null ? DASH : formatUpsellCount(controlWeightBp / 100)) : controlRate === null ? DASH : formatUpsellRate(controlRate),
    ecart: alert.code !== 'A-UPS-02' && orderRate !== null && controlRate !== null ? formatUpsellSigned((orderRate - controlRate) * 100) : DASH,
    seuil: formatUpsellSigned(guardrailDropBp / 100).replace('+', ''),
    pct: weightBp === null ? DASH : formatUpsellCount(weightBp / 100),
    p: probBest === null ? DASH : formatUpsellCount(Math.round(probBest * 100)),
    n: formatUpsellCount(numberOf(values.n) ?? numberOf(values.step2Leads) ?? numberOf(values.available) ?? 0),
    h: numberOf(values.hours) ?? DASH,
    j: numberOf(values.days) ?? DASH,
    bloc: isUpsellTextKey(block) ? upsellText(block) : textOf(values.block),
    langue: isUpsellTextKey(locale) ? upsellText(locale) : textOf(values.locale),
  };
  return upsellText(`upsell.alerte.${alert.code}`, filled);
}

const SEVERITY: Record<UpsellAdminAlert['severity'], { sign: string; label: UpsellTextKey; className: string }> = {
  action: { sign: '✕', label: 'upsell.alerte.gravite.action', className: 'border-rose-200 bg-rose-50 text-rose-800' },
  notice: { sign: '▲', label: 'upsell.alerte.gravite.savoir', className: 'border-amber-200 bg-amber-50 text-amber-800' },
  info: { sign: '●', label: 'upsell.alerte.gravite.info', className: 'border-stone-200 bg-stone-100 text-stone-700' },
};

function alertHref(alert: UpsellAdminAlert): string | null {
  if (alert.experimentId) return `${UPSELL_ADMIN_ROOT}/experiments/${encodeURIComponent(alert.experimentId)}`;
  if (alert.offerId) return `${UPSELL_ADMIN_ROOT}/offers/${encodeURIComponent(alert.offerId)}`;
  if (alert.presentationId) return `${UPSELL_ADMIN_ROOT}/presentations/${encodeURIComponent(alert.presentationId)}`;
  return null;
}

const CARD = 'rounded-lg border border-stone-200 bg-white p-4';
const CARD_TITLE = 'text-xs font-medium uppercase tracking-wide text-stone-500';
const LINK = 'text-sm font-medium text-stone-900 underline underline-offset-2 hover:text-stone-700';
const BUTTON = 'inline-block rounded-md bg-stone-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-stone-800';

function Tile({ id, title, help, children }: { id: string; title: string; help?: string; children: ReactNode }) {
  return (
    <section className={CARD} data-testid={`upsell-tile-${id}`} aria-label={title}>
      <h2 className={CARD_TITLE} title={help}>
        {title}
      </h2>
      <div className="mt-2 space-y-1 text-sm text-stone-600">{children}</div>
    </section>
  );
}

const Big = ({ children }: { children: ReactNode }) => <p className="text-2xl font-semibold tracking-tight text-stone-900">{children}</p>;
/** Dénominateur d'un chiffre : « Fiches : 1 240 ». */
const Denominator = ({ label, value }: { label: UpsellTextKey; value: number }) => (
  <p className="text-xs text-stone-500" data-denominator="">
    {upsellText(label)} : {formatUpsellCount(value)}
  </p>
);

export function Overview({ period, canWrite, canPublish, stock = null, now = () => new Date() }: OverviewProps) {
  const [data, setData] = useState<Async<UpsellOverviewData>>({ status: 'loading' });
  const [figures, setFigures] = useState<Async<Figures | null>>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [figuresAttempt, setFiguresAttempt] = useState(0);
  const [sinceVisit, setSinceVisit] = useState<{ date: string; decisions: number; alerts: number } | null>(null);

  // 1. L'état : réglages, offres, expériences, présentations.
  useEffect(() => {
    let cancelled = false;
    setData({ status: 'loading' });
    (async () => {
      try {
        const [settings, offers, experiments] = await Promise.all([upsellApi.settings.get(), upsellApi.offers.list(), upsellApi.experiments.list()]);
        const running = experiments.items.find((experiment) => experiment.status === 'running') ?? null;
        const done = experiments.items.find((experiment) => experiment.status === 'completed' && experiment.winnerArmId !== null) ?? null;
        // Les lectures de détail ne bloquent pas la page : sans elles, la carte et les alertes manquent, rien d'autre.
        const [current, completed, presentations] = await Promise.all([
          running ? upsellApi.experiments.get(running.id).catch(() => null) : null,
          done ? upsellApi.experiments.get(done.id).catch(() => null) : null,
          upsellApi.presentations.list().then(
            (list) => list.items,
            () => [] as PresentationWire[],
          ),
        ]);
        if (!cancelled) setData({ status: 'ready', value: { settings, offers: offers.items, experiments: experiments.items, current, completed, presentations } });
      } catch {
        if (!cancelled) setData({ status: 'error' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  // 2. Les chiffres de l'expérience en cours, avec leur propre état d'erreur.
  const currentId = data.status === 'ready' ? (data.value.current?.experiment.id ?? null) : undefined;
  useEffect(() => {
    if (currentId === undefined) return undefined;
    if (currentId === null) {
      setFigures({ status: 'ready', value: null });
      return undefined;
    }
    let cancelled = false;
    setFigures({ status: 'loading' });
    (async () => {
      try {
        const all = await upsellApi.stats({ experiment: currentId });
        const scoped =
          period === 'all' ? all : await upsellApi.stats({ experiment: currentId, from: new Date(now().getTime() - Number(period) * DAY_MS).toISOString() });
        if (!cancelled) setFigures({ status: 'ready', value: { period: scoped, all } });
      } catch {
        if (!cancelled) setFigures({ status: 'error' });
      }
    })();
    return () => {
      cancelled = true;
    };
    // `now` est une horloge : elle ne relance pas la lecture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId, period, figuresAttempt]);

  const loaded = data.status === 'ready' ? data.value : null;
  const ready = figures.status === 'ready' ? figures.value : null;

  const alerts = useMemo(
    () => (loaded ? computeUpsellAlerts(buildOverviewAlertsState(loaded, ready?.all ?? null, stock), now()) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [loaded, ready, stock],
  );

  // « Depuis votre dernière visite » : date rangée dans le navigateur.
  useEffect(() => {
    if (!loaded) return;
    try {
      const previous = window.localStorage.getItem(LAST_VISIT_KEY);
      const since = previous ? new Date(previous) : null;
      if (since && !Number.isNaN(since.getTime())) {
        const log = [...(loaded.current?.log ?? []), ...(loaded.completed?.log ?? [])];
        const decisions = log.filter((line) => line.actor === SYSTEM_ACTOR && new Date(line.at).getTime() > since.getTime()).length;
        const fresh = alerts.filter((alert) => alert.at !== null && alert.at.getTime() > since.getTime()).length;
        setSinceVisit(decisions + fresh > 0 ? { date: formatUpsellDate(since), decisions, alerts: fresh } : null);
      }
      window.localStorage.setItem(LAST_VISIT_KEY, now().toISOString());
    } catch {
      // Stockage du navigateur indisponible : pas de récapitulatif.
    }
    // Une fois par chargement de l'état.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const retryFigures = useCallback(() => setFiguresAttempt((value) => value + 1), []);

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <UpsellBreadcrumb />
      <div className="flex items-center gap-2 text-sm" data-testid="upsell-period">
        <span className="text-stone-500">{upsellText('upsell.vue.periode')}</span>
        <div className="flex overflow-hidden rounded-md border border-stone-200 bg-white">
          {UPSELL_OVERVIEW_PERIODS.map((value) => (
            <Link
              key={value}
              href={value === UPSELL_OVERVIEW_DEFAULT_PERIOD ? UPSELL_ADMIN_ROOT : `${UPSELL_ADMIN_ROOT}?period=${value}`}
              aria-current={value === period ? 'true' : undefined}
              className={`px-2.5 py-1 ${value === period ? 'bg-stone-900 text-white' : 'text-stone-700 hover:bg-stone-100'}`}
            >
              {upsellText(PERIOD_LABEL[value])}
            </Link>
          ))}
        </div>
      </div>
    </div>
  );

  if (data.status === 'loading') {
    return (
      <div className="space-y-4" data-testid="upsell-overview">
        {header}
        <p role="status" className="text-sm text-stone-500" data-testid="upsell-overview-loading">
          {upsellText('upsell.commun.action.en_cours')}
        </p>
      </div>
    );
  }

  if (data.status === 'error' || !loaded) {
    return (
      <div className="space-y-4" data-testid="upsell-overview">
        {header}
        <div role="alert" className={`${CARD} flex flex-wrap items-center justify-between gap-3`} data-testid="upsell-overview-error">
          <p className="text-sm text-stone-700">{upsellText('upsell.commun.erreur.chargement')}</p>
          <button type="button" onClick={retry} className={BUTTON}>
            {upsellText('upsell.commun.action.reessayer')}
          </button>
        </div>
      </div>
    );
  }

  const { settings, offers, current } = loaded;
  const serverOff = settings.serverSwitch === 'off';
  const cut = serverOff || !settings.settings.enabled;
  const serviceLabel: UpsellTextKey = serverOff ? 'upsell.vue.service.coupe_serveur' : settings.settings.enabled ? 'upsell.vue.service.actif' : 'upsell.vue.service.coupe_admin';
  const guardrailBp = settings.settings.guardrailDropBp;

  // Seuils : lus sur les chiffres depuis le début, jamais sur une période découpée.
  const startedAt = current?.experiment.startedAt ? new Date(current.experiment.startedAt) : null;
  const elapsedMs = startedAt ? now().getTime() - startedAt.getTime() : 0;
  const day = startedAt ? Math.floor(elapsedMs / DAY_MS) + 1 : 0;
  const firstDay = startedAt !== null && elapsedMs < DAY_MS;
  const activeArms = (ready?.all.arms ?? []).filter((arm) => arm.status === 'active');
  const smallestArm = activeArms.length > 0 ? Math.min(...activeArms.map((arm) => arm.assigned)) : 0;
  const tooEarly = !current || !ready || elapsedMs < current.experiment.minDays * DAY_MS || smallestArm < current.experiment.minPerArm;
  const decisionDate = startedAt && current ? formatUpsellDate(new Date(startedAt.getTime() + current.experiment.minDays * DAY_MS)) : DASH;

  const control = ready ? totalsOf(ready.period.arms.filter((arm) => arm.isControl)) : null;
  const shown = ready ? totalsOf(ready.period.arms.filter((arm) => !arm.isControl)) : null;
  const everything = ready ? totalsOf(ready.period.arms) : null;
  const periodText = upsellText(PERIOD_LABEL[period]);

  const guardrailState: 'franchi' | 'surveiller' | 'respecte' = alerts.some((alert) => alert.code === 'A-UPS-01')
    ? 'franchi'
    : alerts.some((alert) => alert.code === 'A-UPS-01b')
      ? 'surveiller'
      : 'respecte';

  const unavailable = (
    <div role="alert" data-testid="upsell-figures-error">
      <p className="text-sm text-stone-700">{upsellText('upsell.commun.erreur.chiffres')}</p>
      <button type="button" onClick={retryFigures} className={`${LINK} mt-1`}>
        {upsellText('upsell.commun.action.reessayer')}
      </button>
    </div>
  );
  const tileBody = (render: (ctx: { control: Totals; shown: Totals; everything: Totals }) => ReactNode): ReactNode => {
    if (figures.status === 'error') return unavailable;
    if (figures.status === 'loading') return <p role="status">{upsellText('upsell.commun.action.en_cours')}</p>;
    if (!control || !shown || !everything) return <Big>{DASH}</Big>;
    return (
      <>
        {render({ control, shown, everything })}
        <p className="text-xs text-stone-500">
          {upsellText('upsell.vue.periode')} : {periodText}
        </p>
      </>
    );
  };
  /** Écart au témoin : toujours gris, jamais de flèche ; masqué le premier jour. */
  const gap = (text: string): ReactNode =>
    firstDay ? (
      <p className="text-stone-500">{upsellText('upsell.vue.vide.demain')}</p>
    ) : (
      <p className="text-stone-500" data-testid="upsell-gap">
        {text}
        {tooEarly ? ` · ${upsellText('upsell.commun.trop_tot')}` : ''}
      </p>
    );

  // Bras en tête : seulement quand le moteur dit les seuils atteints (jamais avant : BO-09).
  const engine = ready?.all.engine ?? null;
  const leaderWire = engine && engine.thresholdsMet && !tooEarly && engine.leaderArmId ? (current?.arms.find((arm) => arm.id === engine.leaderArmId) ?? null) : null;
  const leaderFigures = leaderWire && engine ? (engine.arms[leaderWire.id] ?? null) : null;

  const lastDecisions = [...(current?.log ?? loaded.completed?.log ?? [])].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()).slice(0, 5);

  return (
    <div className="space-y-4" data-testid="upsell-overview">
      {header}

      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm ${cut ? 'border-stone-300 bg-stone-100 text-stone-700' : 'border-stone-200 bg-white text-stone-900'}`}
        data-testid="upsell-service"
        data-state={serverOff ? 'server_off' : settings.settings.enabled ? 'on' : 'admin_off'}
      >
        <div>
          <p className="font-medium">
            <span aria-hidden="true">● </span>
            {upsellText(serviceLabel)}
            {current ? ` · ${upsellText('upsell.vue.carte.experience')} : ${current.experiment.name}` : ''}
          </p>
          {cut ? <p className="mt-1">{upsellText('upsell.vue.service.coupe_detail')}</p> : null}
        </div>
        {canPublish ? (
          <Link href={`${UPSELL_ADMIN_ROOT}/settings`} className={LINK}>
            {upsellText('upsell.commun.onglet.reglages')}
          </Link>
        ) : null}
      </div>

      {sinceVisit ? (
        <p className="text-sm text-stone-600" data-testid="upsell-since-visit">
          {upsellText('upsell.vue.depuis_visite', { date: sinceVisit.date, n: sinceVisit.decisions, m: sinceVisit.alerts })}
        </p>
      ) : null}

      <section className={CARD} aria-label={upsellText('upsell.vue.alertes')} data-testid="upsell-alerts">
        <h2 className={CARD_TITLE}>{upsellText('upsell.vue.alertes')}</h2>
        {alerts.length === 0 ? (
          <p className="mt-2 text-sm text-stone-500">{upsellText('upsell.vue.alertes.aucune')}</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {alerts.map((alert, index) => {
              const severity = SEVERITY[alert.severity];
              const href = alertHref(alert);
              return (
                <li
                  key={`${alert.code}-${alert.armId ?? alert.offerId ?? alert.presentationId ?? index}-${index}`}
                  className={`flex flex-wrap items-start justify-between gap-3 rounded-md border px-3 py-2 text-sm ${severity.className}`}
                  data-testid={`upsell-alert-${alert.code}`}
                >
                  <p>
                    <span aria-hidden="true">{severity.sign} </span>
                    <strong className="font-semibold">{upsellText(severity.label)}</strong> · {alert.code} · {upsellAlertText(alert, guardrailBp)}
                  </p>
                  {href ? (
                    <Link href={href} className="shrink-0 font-medium underline underline-offset-2">
                      {upsellText('upsell.commun.action.ouvrir')}
                    </Link>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {offers.length === 0 ? (
        <section className={`${CARD} py-10 text-center`} data-testid="upsell-empty-offers">
          <p className="text-sm text-stone-700">{upsellText('upsell.vue.vide.offre')}</p>
          {canWrite ? (
            <Link href={`${UPSELL_ADMIN_ROOT}/setup`} className={`${BUTTON} mt-4`}>
              {upsellText('upsell.vue.vide.offre.bouton')}
            </Link>
          ) : null}
        </section>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Tile id="revenu" title={upsellText('upsell.vue.tuile.revenu')} help={upsellText('upsell.vue.tuile.revenu.aide')}>
              {tileBody(({ control: c, shown: s }) => {
                const value = ratio(s.revenueNetCents, s.assigned);
                const reference = ratio(c.revenueNetCents, c.assigned);
                return (
                  <>
                    <Big>{value === null ? DASH : formatUpsellMad(value)}</Big>
                    <Denominator label="upsell.experience.col.fiches" value={s.assigned} />
                    <p>
                      {upsellText('upsell.vue.tuile.temoin', { valeur: reference === null ? DASH : formatUpsellMad(reference) })} · {upsellText('upsell.experience.col.fiches')} :{' '}
                      {formatUpsellCount(c.assigned)}
                    </p>
                    {value !== null && reference !== null ? gap(`${formatUpsellSigned((value - reference) / 100, 2)} ${upsellText('upsell.commun.devise')}`) : null}
                  </>
                );
              })}
            </Tile>

            <Tile id="prise" title={upsellText('upsell.vue.tuile.prise')} help={upsellText('upsell.vue.tuile.prise.aide')}>
              {tileBody(({ shown: s }) => {
                const value = ratio(s.ordersWithUpsell, s.orders);
                return (
                  <>
                    <Big>{value === null ? DASH : `${formatUpsellRate(value)} %`}</Big>
                    <p className="text-xs text-stone-500" data-denominator="">
                      {upsellText('upsell.vue.tuile.sur', { n: formatUpsellCount(s.ordersWithUpsell), total: formatUpsellCount(s.orders) })} ({upsellText('upsell.experience.col.commandes')})
                    </p>
                  </>
                );
              })}
            </Tile>

            <Tile id="commande" title={upsellText('upsell.vue.tuile.commande')}>
              {tileBody(({ control: c, shown: s }) => {
                const value = ratio(s.orders, s.assigned);
                const reference = ratio(c.orders, c.assigned);
                const delta = value !== null && reference !== null ? formatUpsellSigned((value - reference) * 100) : null;
                return (
                  <>
                    <Big>{value === null ? DASH : `${formatUpsellRate(value)} %`}</Big>
                    <p className="text-xs text-stone-500" data-denominator="">
                      {upsellText('upsell.vue.tuile.sur', { n: formatUpsellCount(s.orders), total: formatUpsellCount(s.assigned) })} ({upsellText('upsell.experience.col.fiches')})
                    </p>
                    <p>
                      {upsellText('upsell.vue.tuile.temoin', { valeur: reference === null ? DASH : `${formatUpsellRate(reference)} %` })} ·{' '}
                      {upsellText('upsell.vue.tuile.sur', { n: formatUpsellCount(c.orders), total: formatUpsellCount(c.assigned) })}
                    </p>
                    {delta !== null ? gap(upsellText(`upsell.experience.gardefou.${guardrailState}`, { ecart: delta })) : null}
                    <p className="text-xs text-stone-500">
                      {upsellText('upsell.reglages.gardefou')} : {formatUpsellSigned(guardrailBp / 100).replace('+', '')}
                    </p>
                  </>
                );
              })}
            </Tile>

            <Tile id="panier" title={upsellText('upsell.vue.tuile.panier')} help={upsellText('upsell.vue.tuile.panier.aide')}>
              {tileBody(({ everything: e }) => {
                const value = ratio(e.revenueNetCents, e.orders);
                return (
                  <>
                    <Big>{value === null ? DASH : formatUpsellMad(value)}</Big>
                    <Denominator label="upsell.experience.col.commandes" value={e.orders} />
                    <p>{upsellText('upsell.vue.tuile.panier.aide')}</p>
                  </>
                );
              })}
            </Tile>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className={CARD} aria-label={upsellText('upsell.vue.carte.experience')} data-testid="upsell-current-experiment">
              <h2 className={CARD_TITLE}>{upsellText('upsell.vue.carte.experience')}</h2>
              {current ? (
                <div className="mt-2 space-y-1 text-sm text-stone-700">
                  <p className="font-medium text-stone-900">
                    {current.experiment.name} · {upsellText(`upsell.experience.strategie.${current.experiment.strategy}`)} · {upsellText('upsell.experiences.jour', { n: day })}
                  </p>
                  {ready ? (
                    <p>
                      {upsellText('upsell.experience.col.fiches')} : {ready.all.arms.map((arm) => `${arm.key} ${formatUpsellCount(arm.assigned)}`).join(' · ')} (/
                      {formatUpsellCount(current.experiment.minPerArm)})
                    </p>
                  ) : null}
                  {firstDay ? (
                    <p className="text-stone-500">{upsellText('upsell.vue.vide.demain')}</p>
                  ) : tooEarly && ready ? (
                    <p className="text-stone-500" data-testid="upsell-thresholds">
                      <strong className="font-medium">{upsellText('upsell.experience.seuils.titre')}</strong>{' '}
                      {upsellText('upsell.experience.seuils.texte', {
                        jour: day,
                        jours: current.experiment.minDays,
                        n: formatUpsellCount(smallestArm),
                        min: formatUpsellCount(current.experiment.minPerArm),
                        date: decisionDate,
                      })}
                    </p>
                  ) : null}
                  {leaderWire ? (
                    <div data-testid="upsell-leader">
                      <p className="text-stone-900">
                        {upsellText('upsell.vue.carte.experience.tete', {
                          bras: leaderWire.isControl ? upsellText('upsell.experience.temoin') : leaderWire.key,
                          p: leaderFigures && leaderFigures.probBest !== null ? formatUpsellCount(Math.round(leaderFigures.probBest * 100)) : DASH,
                        })}
                      </p>
                      {!leaderWire.isControl && leaderFigures && leaderFigures.gapMad !== null ? (
                        <p className="text-stone-500" data-testid="upsell-leader-gap">
                          {upsellExtraText('upsell.plus.vue.tete.ecart', { ecart: formatUpsellSigned(leaderFigures.gapMad, 2) })}
                          {leaderFigures.gapInterval95Mad
                            ? ` ${upsellExtraText('upsell.plus.vue.tete.intervalle', {
                                bas: formatUpsellSigned(leaderFigures.gapInterval95Mad[0], 2),
                                haut: formatUpsellSigned(leaderFigures.gapInterval95Mad[1], 2),
                              })}`
                            : ''}
                        </p>
                      ) : null}
                      {engine && engine.guardrailBlocksLeader ? <p className="text-stone-500">{upsellText('upsell.vue.gardefou.franchi')}</p> : null}
                    </div>
                  ) : null}
                  {cut ? <p className="text-stone-500">{upsellText('upsell.experience.coupe')}</p> : null}
                  <p className="pt-1">
                    <Link href={`${UPSELL_ADMIN_ROOT}/experiments/${encodeURIComponent(current.experiment.id)}`} className={LINK}>
                      {upsellText('upsell.vue.carte.experience.ouvrir')}
                    </Link>
                  </p>
                </div>
              ) : (
                <div className="mt-2 space-y-2 text-sm text-stone-700" data-testid="upsell-empty-experiment">
                  <p>{upsellText('upsell.vue.vide.experience')}</p>
                  {canWrite ? (
                    <Link href={`${UPSELL_ADMIN_ROOT}/experiments`} className={LINK}>
                      {upsellText('upsell.experiences.nouvelle')}
                    </Link>
                  ) : null}
                </div>
              )}
            </section>

            <section className={CARD} aria-label={upsellText('upsell.vue.carte.decisions')} data-testid="upsell-decisions">
              <h2 className={CARD_TITLE}>{upsellText('upsell.vue.carte.decisions')}</h2>
              {lastDecisions.length === 0 ? (
                <p className="mt-2 text-sm text-stone-500">{upsellText('upsell.experience.journal.vide')}</p>
              ) : (
                <ul className="mt-2 space-y-1 text-sm text-stone-700">
                  {lastDecisions.map((line) => {
                    const key = `upsell.experience.journal.${line.kind}`;
                    return (
                      <li key={line.id} className="flex flex-wrap gap-x-3">
                        <span className="tabular-nums text-stone-500">{formatUpsellDateTime(line.at)}</span>
                        <span>{isUpsellTextKey(key) ? upsellText(key) : upsellText('upsell.vue.alertes')}</span>
                        <span className="text-stone-500">{line.actor === SYSTEM_ACTOR ? upsellText('upsell.experience.journal.systeme') : line.actor}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        </>
      )}

      <section className={CARD} aria-label={upsellText('upsell.vue.carte.hors_site')} data-testid="upsell-offsite">
        <h2 className={CARD_TITLE}>{upsellText('upsell.vue.carte.hors_site')}</h2>
        <p className="mt-2 text-sm text-stone-700">{upsellText('upsell.vue.carte.hors_site.texte')}</p>
      </section>
    </div>
  );
}
