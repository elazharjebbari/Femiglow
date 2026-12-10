/**
 * UPS-051 — expériences : liste, détail, pilotage, journal.
 * Critères (taches.yaml) :
 *   - stratégie proposée par défaut : test_and_roll ; le bandit affiche l'avertissement de AR04 ;
 *   - chaque action qui change ce que voient les clientes demande une confirmation et le droit publish ;
 *   - avant 7 jours et 400 fiches mûres par bras : chiffres affichés, aucun gagnant (BO-09) ;
 *   - « Annuler la bascule » en un clic, avec confirmation.
 * Et : les chiffres du moteur viennent de `decide`, lu côté serveur par
 * `experiment/readings.ts` (CO-34) — par la page au premier affichage, puis
 * dans la réponse de la route de statistiques ; jamais recalculés ici.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { expectNoAxeViolations } from '@/test/axe';

import { UpsellApiError, type ArmWire, type DecisionLogWire, type ExperimentDetail as ExperimentDetailData, type ExperimentWire, type PresentationWire, type SettingsResult, type StatsResult } from './api';
import { ExperimentDetail, UPSELL_DEFAULT_STRATEGY, type ExperimentEngineArm, type ExperimentEngineView } from './ExperimentDetail';
import { ExperimentsList } from './ExperimentsList';
import { upsellExtraText, upsellText } from './texts';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  act: vi.fn(),
  stats: vi.fn(),
  settingsGet: vi.fn(),
  presentationsList: vi.fn(),
}));
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));

vi.mock('./api', async (importOriginal) => {
  const original = await importOriginal<typeof import('./api')>();
  return {
    ...original,
    upsellApi: {
      ...original.upsellApi,
      experiments: { get: api.get, list: api.list, create: api.create, update: api.update, act: api.act },
      presentations: { ...original.upsellApi.presentations, list: api.presentationsList },
      settings: { ...original.upsellApi.settings, get: api.settingsGet },
      stats: api.stats,
    },
  };
});

// ─── Page (serveur) : simulations des lectures, `decide` réel ────────────────
const server = vi.hoisted(() => ({
  rights: ['read', 'write', 'publish', 'delete'] as string[],
  found: null as unknown,
  mature: [] as unknown[],
  all: [] as unknown[],
  amounts: [] as unknown[],
  log: [] as unknown[],
  assigned: [] as Array<{ assignedAt: Date }>,
  settings: { guardrailDropBp: 150 } as { guardrailDropBp: number } | null,
  fail: false,
}));
vi.mock('next/navigation', async () => ({
  useRouter: () => router,
  usePathname: () => '/admin/upsell/experiments/uex_premier01',
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: async () => ({ adminId: 'adm_1', email: 'a@example.invalid' }) }));
// La page lit ses droits par `canUpsell` (CO-33) : `requireUpsell` ne doit plus y être appelée.
const guardCalls = vi.hoisted(() => ({ require: 0 }));
vi.mock('@/lib/upsell/admin/guard', () => ({
  canUpsell: async (action: string) => server.rights.includes(action),
  requireUpsell: async (action: string) => {
    guardCalls.require += 1;
    if (!server.rights.includes(action)) throw new Error('forbidden');
    return { adminId: 'adm_1' };
  },
}));
vi.mock('@/lib/logging/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/upsell/db/repos/experiments', () => ({
  upsellExperimentsRepo: {
    getById: async () => {
      if (server.fail) throw new Error('base muette');
      return server.found;
    },
  },
}));
vi.mock('@/lib/upsell/db/repos/decision-log', () => ({ UPSELL_TICK_ACTOR: 'system:tick', upsellDecisionLogRepo: { list: async () => server.log } }));
vi.mock('@/lib/upsell/db/repos/settings', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/upsell/db/repos/settings')>();
  const chain = { from: () => chain, where: () => Promise.resolve(server.assigned) };
  // La lecture commune (`experiment/readings.ts`) ouvre une transaction bornée par `statement_timeout`.
  const tx = { select: () => chain, execute: async () => undefined };
  const db = { ...tx, transaction: async <T,>(work: (executor: typeof tx) => Promise<T>): Promise<T> => work(tx) };
  return { ...original, requireUpsellDb: () => db, upsellSettingsRepo: { ...original.upsellSettingsRepo, get: async () => server.settings } };
});
vi.mock('@/lib/upsell/stats/queries', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/upsell/stats/queries')>();
  return {
    ...original,
    getUpsellArmStats: async (filter: { mature?: boolean }) => (filter.mature === false ? server.all : server.mature),
    getUpsellArmAmounts: async () => server.amounts,
  };
});

import ExperimentPage from '@/app/admin/upsell/experiments/[id]/page';

// ─── Jeux d'essai ────────────────────────────────────────────────────────────

const NOW = new Date('2026-12-10T12:00:00.000Z');
const DAY = 86_400_000;
const iso = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * DAY).toISOString();
const ID = 'uex_premier01';

const experiment = (over: Partial<ExperimentWire> = {}): ExperimentWire =>
  ({
    id: ID,
    key: 'premier-test-duo',
    name: 'Premier test duo',
    status: 'running',
    placement: 'step2_inline',
    strategy: 'fixed',
    strategyConfig: {},
    holdoutPct: 10,
    autoSwitch: false,
    minDays: 7,
    minPerArm: 400,
    startedAt: iso(4.5),
    endedAt: null,
    winnerArmId: null,
    weightsUpdatedAt: null,
    createdAt: iso(6),
    updatedAt: iso(4.5),
    createdBy: 'adm_1',
    ...over,
  }) as ExperimentWire;

const arm = (key: string, over: Partial<ArmWire> = {}): ArmWire =>
  ({
    id: `uar_${key}`,
    experimentId: ID,
    key,
    label: key === 'temoin' ? 'Témoin' : key === 'a' ? 'Maman ou sœur' : 'Avec photo',
    isControl: key === 'temoin',
    presentationId: key === 'temoin' ? null : `upr_${key}`,
    baseWeightBp: key === 'temoin' ? 3400 : 3300,
    weightBp: key === 'temoin' ? 3400 : 3300,
    status: 'active',
    createdAt: iso(6),
    updatedAt: iso(4.5),
    ...over,
  }) as ArmWire;

const ARMS = [arm('temoin'), arm('a'), arm('b')];

const logLine = (kind: string, over: Partial<DecisionLogWire> = {}): DecisionLogWire =>
  ({ id: `udl_${kind}_${Math.random().toString(36).slice(2, 8)}`, experimentId: ID, at: iso(4.5), kind, detail: {}, actor: 'adm_1', ...over }) as DecisionLogWire;

const detail = (over: { experiment?: Partial<ExperimentWire>; arms?: ArmWire[]; log?: DecisionLogWire[] } = {}): ExperimentDetailData => ({
  experiment: experiment(over.experiment),
  arms: over.arms ?? ARMS,
  log: over.log ?? [logLine('manual', { detail: { action: 'start', before: 'draft', after: 'running' } })],
});

function statRow(source: ArmWire, counts: { assigned: number; exposed: number; selected: number; unselected: number; orders: number; ordersWithUpsell: number; revenueNetCents: number }) {
  const ratio = (a: number, b: number) => (b > 0 ? a / b : null);
  return {
    armId: source.id,
    key: source.key,
    label: source.label,
    isControl: source.isControl,
    status: source.status,
    presentationId: source.presentationId,
    baseWeightBp: source.baseWeightBp,
    weightBp: source.weightBp,
    ...counts,
    upsellCents: counts.ordersWithUpsell * 5900,
    takeRate: ratio(counts.ordersWithUpsell, counts.orders),
    revenuePerLeadCents: ratio(counts.revenueNetCents, counts.assigned),
    averageOrderCents: ratio(counts.revenueNetCents, counts.orders),
    orderRate: ratio(counts.orders, counts.assigned),
    viewRate: ratio(counts.exposed, counts.assigned),
    unselectRate: ratio(counts.unselected, counts.selected),
  };
}

const stats = (arms: ArmWire[] = ARMS): StatsResult => {
  const rows = [
    statRow(arms[0] as ArmWire, { assigned: 310, exposed: 0, selected: 0, unselected: 0, orders: 122, ordersWithUpsell: 0, revenueNetCents: 1_196_600 }),
    statRow(arms[1] as ArmWire, { assigned: 305, exposed: 262, selected: 41, unselected: 5, orders: 119, ordersWithUpsell: 15, revenueNetCents: 1_256_600 }),
    statRow(arms[2] as ArmWire, { assigned: 298, exposed: 149, selected: 44, unselected: 6, orders: 111, ordersWithUpsell: 16, revenueNetCents: 1_194_980 }),
  ];
  return {
    experimentId: ID,
    generatedAt: NOW.toISOString(),
    mature: true,
    arms: rows,
    total: {
      assigned: 913,
      exposed: 411,
      selected: 85,
      unselected: 11,
      orders: 352,
      ordersWithUpsell: 31,
      revenueNetCents: 3_648_180,
      upsellCents: 182_900,
      takeRate: 31 / 352,
      revenuePerLeadCents: 3_648_180 / 913,
      averageOrderCents: 3_648_180 / 352,
      orderRate: 352 / 913,
      viewRate: 411 / 913,
      unselectRate: 11 / 85,
    },
    exclusions: { forced: 2, immature: 14 },
  } as StatsResult;
};

const engineArm = (over: Partial<ExperimentEngineArm> = {}): ExperimentEngineArm => ({
  matureLeads: 300,
  probBest: 0.3,
  expectedLossMad: 0.6,
  expectedLossPct: 1.6,
  meanMad: 39,
  gapMad: null,
  gapInterval95Mad: null,
  guardrail: 'not_judged',
  orderRateDropProbability: null,
  orderRateDeltaPoints: null,
  ...over,
});

const engine = (over: Partial<ExperimentEngineView> = {}): ExperimentEngineView => ({
  generatedAt: NOW.toISOString(),
  seed: 42,
  draws: 10000,
  daysElapsed: 4.5,
  thresholdsMet: false,
  earliestDecisionAt: new Date('2026-12-13T12:00:00.000Z').toISOString(),
  smallestArmLeads: 298,
  blockers: ['min_days', 'min_per_arm:uar_b', 'auto_switch_off'],
  leaderArmId: 'uar_a',
  readyArmId: null,
  guardrailBlocksLeader: false,
  guardrailDropBp: 150,
  guardrailMinPerArm: 400,
  probBestMin: 0.95,
  srm: null,
  alerts: [],
  arms: {
    uar_temoin: engineArm({ matureLeads: 310, probBest: 0.07, guardrail: 'reference', meanMad: 38.6 }),
    uar_a: engineArm({ matureLeads: 305, probBest: 0.71, meanMad: 41.2, gapMad: 2.6, gapInterval95Mad: [-0.4, 5.6] }),
    uar_b: engineArm({ matureLeads: 298, probBest: 0.22, meanMad: 40.1, gapMad: 1.5, gapInterval95Mad: [-1.6, 4.6] }),
  },
  ...over,
});

/** Seuils atteints, A se détache, garde-fous jugés. */
const engineReady = (over: Partial<ExperimentEngineView> = {}): ExperimentEngineView =>
  engine({
    daysElapsed: 8.2,
    thresholdsMet: true,
    earliestDecisionAt: null,
    smallestArmLeads: 420,
    blockers: ['auto_switch_off'],
    readyArmId: 'uar_a',
    arms: {
      uar_temoin: engineArm({ matureLeads: 430, probBest: 0.01, guardrail: 'reference', meanMad: 38.6 }),
      uar_a: engineArm({ matureLeads: 425, probBest: 0.96, expectedLossPct: 0.1, meanMad: 41.5, gapMad: 2.9, gapInterval95Mad: [0.3, 5.5], guardrail: 'ok', orderRateDropProbability: 0.2, orderRateDeltaPoints: -0.4 }),
      uar_b: engineArm({ matureLeads: 420, probBest: 0.03, meanMad: 37.2, gapMad: -1.4, gapInterval95Mad: [-2.9, -0.1], guardrail: 'warning', orderRateDropProbability: 0.93, orderRateDeltaPoints: -2.2 }),
    },
    ...over,
  });

const settings = (enabled = true, serverSwitch: 'on' | 'off' = 'on'): SettingsResult =>
  ({ settings: { id: 'default', enabled, holdoutDefaultPct: 10, guardrailDropBp: 150, updatedAt: iso(9), updatedBy: 'adm_1' }, serverSwitch }) as SettingsResult;

const presentations = [
  { id: 'upr_a', offerId: 'uof_1', name: 'Maman ou sœur', template: 'carte_case', status: 'published', version: 2 },
  { id: 'upr_b', offerId: 'uof_1', name: 'Avec photo', template: 'carte_photo', status: 'published', version: 1 },
  { id: 'upr_c', offerId: 'uof_1', name: 'Brouillon', template: 'carte_case', status: 'draft', version: 1 },
] as unknown as PresentationWire[];

const text = (node: HTMLElement): string => (node.textContent ?? '').replace(/[  ]/gu, ' ');

interface RenderOptions {
  data?: ExperimentDetailData;
  engine?: ExperimentEngineView | null;
  canWrite?: boolean;
  canPublish?: boolean;
  canOverrideSrm?: boolean;
  now?: Date;
}
async function show(options: RenderOptions = {}) {
  api.get.mockResolvedValue(options.data ?? detail());
  const view = render(
    <ExperimentDetail
      experimentId={ID}
      canWrite={options.canWrite ?? true}
      canPublish={options.canPublish ?? true}
      canOverrideSrm={options.canOverrideSrm ?? false}
      engine={options.engine === undefined ? engine() : options.engine}
      now={() => options.now ?? NOW}
    />,
  );
  await screen.findByTestId('experiment-detail');
  return view;
}

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
  router.refresh.mockReset();
  router.push.mockReset();
  api.stats.mockResolvedValue(stats());
  api.settingsGet.mockResolvedValue(settings());
  api.presentationsList.mockResolvedValue({ items: presentations, total: presentations.length });
  api.list.mockResolvedValue({ items: [experiment()], total: 1 });
});
afterEach(() => {
  cleanup();
});

// ─────────────────────────────────────────────────────────────────────────────

describe('ExperimentDetail — avant les seuils : chiffres affichés, aucun gagnant (BO-09)', () => {
  it('bandeau « Trop tôt pour conclure » avec jours, plus petit bras, date au plus tôt et deux barres', async () => {
    await show();
    const banner = await screen.findByTestId('experiment-thresholds');
    expect(text(banner)).toContain(upsellText('upsell.experience.seuils.titre'));
    expect(text(banner)).toContain('Jour 5 sur 7 · plus petit bras : 298 fiches sur 400');
    expect(text(banner)).toContain('Décision au plus tôt le 13/12/2026');
    expect(within(banner).getAllByRole('progressbar')).toHaveLength(2);
    expect(screen.queryByTestId('experiment-thresholds-met')).not.toBeInTheDocument();
  });

  it('tableau par bras : chaque taux avec son dénominateur, témoin en tête, ordre fixe', async () => {
    await show();
    const table = await screen.findByTestId('experiment-arms');
    const rows = within(table).getAllByTestId(/^experiment-arm-(temoin|a|b)$/u);
    expect(rows.map((row) => row.getAttribute('data-testid'))).toEqual(['experiment-arm-temoin', 'experiment-arm-a', 'experiment-arm-b']);
    const control = text(rows[0] as HTMLElement);
    expect(control).toContain(upsellText('upsell.experience.temoin'));
    expect(control).toContain('39,4 % · 122 sur 310');
    expect(control).toContain('38,60 MAD');
    const a = text(rows[1] as HTMLElement);
    expect(a).toContain('A Maman ou sœur');
    expect(a).toContain('Maman ou sœur · v2');
    expect(a).toContain('85,9 % · 262 sur 305');
    expect(a).toContain('41 (−5)');
    expect(a).toContain('39,0 % · 119 sur 305');
    expect(a).toContain('12,6 % · 15 sur 119');
    expect(a).toContain('41,20 MAD');
    expect(text(screen.getByTestId('experiment-total'))).toContain('913');
    expect(text(screen.getByTestId('experiment-total'))).toContain('8,8 % · 31 sur 352');
  });

  it('écart et probabilité du moteur : affichés en gris, « indicatif », sans couleur de verdict ni mot « gagnant »', async () => {
    await show();
    const gap = await screen.findByTestId('experiment-gap-a');
    expect(text(gap)).toContain('+2,60 MAD [−0,40 ; +5,60]');
    expect(text(gap)).toContain(upsellText('upsell.experience.ecart.nul'));
    expect(text(gap)).toContain(upsellText('upsell.commun.indicatif'));
    expect(gap.innerHTML).not.toMatch(/emerald|rose/u);
    const probability = screen.getByTestId('experiment-prob-a');
    expect(text(probability)).toContain('71 %');
    expect(text(probability)).toContain(upsellText('upsell.commun.indicatif'));
    expect(probability.innerHTML).not.toMatch(/emerald|rose|bg-stone-700/u);
    // Témoin : « — », pas « 0 ».
    expect(text(screen.getByTestId('experiment-gap-temoin'))).toBe('—');
    expect(text(screen.getByTestId('experiment-prob-temoin'))).toBe('—');
    // Aucun gagnant annoncé nulle part dans les résultats.
    expect(text(screen.getByTestId('experiment-results')).toLowerCase()).not.toContain('gagnant');
    expect(text(screen.getByTestId('experiment-status')).toLowerCase()).not.toContain('gagnant');
    expect(screen.getByTestId('experiment-arm-status-a')).toHaveTextContent(upsellText('upsell.experience.bras.actif'));
  });

  it('garde-fou : « pas encore jugé » avant 400 fiches mûres ; le témoin est la référence', async () => {
    await show();
    expect(await screen.findByTestId('experiment-guardrail-a')).toHaveTextContent(upsellExtraText('upsell.plus.experience.gardefou.non_juge'));
    expect(screen.getByTestId('experiment-guardrail-temoin')).toHaveTextContent(upsellText('upsell.experience.gardefou.reference'));
    expect(screen.getByText(new RegExp(upsellExtraText('upsell.plus.experience.gardefou.note').slice(0, 40), 'u'))).toBeInTheDocument();
  });

  it('vues sous 60 % des fiches : note sous le tableau', async () => {
    await show();
    expect(text(await screen.findByTestId('experiment-low-views-b'))).toBe(upsellText('upsell.experience.vues_basses', { bras: 'B', n: 5 }));
    expect(screen.queryByTestId('experiment-low-views-a')).not.toBeInTheDocument();
  });

  it('moteur indisponible : aucun verdict, bandeau « trop tôt », colonnes du moteur à « — »', async () => {
    await show({ engine: null });
    expect(text(await screen.findByTestId('experiment-thresholds'))).toContain(upsellText('upsell.commun.erreur.chiffres'));
    expect(text(await screen.findByTestId('experiment-gap-a'))).toBe('—');
    expect(text(screen.getByTestId('experiment-prob-a'))).toBe('—');
    expect(text(screen.getByTestId('experiment-arm-a'))).toContain('41,20 MAD');
  });

  it('déclarer un gagnant avant les seuils : fenêtre renforcée — motif et case obligatoires, puis beforeThresholds', async () => {
    api.act.mockResolvedValue(detail());
    await show();
    fireEvent.click(await screen.findByTestId('experiment-declare-winner'));
    const dialog = screen.getByTestId('upsell-confirm');
    expect(text(within(dialog).getByTestId('experiment-winner-early'))).toContain('jour 5 sur 7, 298 fiches sur 400');
    expect(within(dialog).getByTestId('upsell-confirm-ok')).toHaveTextContent(upsellText('upsell.experience.confirmer.gagnant_tot.bouton'));

    // Sans bras : rien ne part.
    fireEvent.click(within(dialog).getByTestId('upsell-confirm-ok'));
    expect(api.act).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByTestId('experiment-winner-choice')).getByLabelText('A Maman ou sœur'));
    // Sans motif : rien ne part.
    fireEvent.click(screen.getByTestId('upsell-confirm-ok'));
    expect(api.act).not.toHaveBeenCalled();
    expect(screen.getByTestId('experiment-action-error')).toHaveTextContent(upsellExtraText('upsell.plus.experience.motif.requis'));
    fireEvent.change(screen.getByTestId('experiment-reason'), { target: { value: 'fin de campagne' } });
    // Sans la case : rien ne part.
    fireEvent.click(screen.getByTestId('upsell-confirm-ok'));
    expect(api.act).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('experiment-winner-ack'));
    fireEvent.click(screen.getByTestId('upsell-confirm-ok'));
    await waitFor(() => expect(api.act).toHaveBeenCalledTimes(1));
    expect(api.act).toHaveBeenCalledWith(ID, 'declare-winner', expect.objectContaining({ armId: 'uar_a', reason: 'fin de campagne', beforeThresholds: true }));
  });
});

describe('ExperimentDetail — seuils atteints', () => {
  it('bandeau neutre : le bras qui remplit les conditions, avec sa probabilité ; écarts en couleur sobre avec le signe', async () => {
    await show({ engine: engineReady(), data: detail({ experiment: { startedAt: iso(8.2) } }) });
    const banner = await screen.findByTestId('experiment-thresholds-met');
    expect(text(banner)).toContain(upsellText('upsell.experience.seuils.conditions', { bras: 'A Maman ou sœur', p: 96 }));
    expect(screen.queryByTestId('experiment-thresholds')).not.toBeInTheDocument();
    const gapA = await screen.findByTestId('experiment-gap-a');
    expect(text(gapA)).toContain('+2,90 MAD [+0,30 ; +5,50]');
    expect(gapA.innerHTML).toContain('text-emerald-700');
    expect(text(gapA)).not.toContain(upsellText('upsell.commun.indicatif'));
    const gapB = screen.getByTestId('experiment-gap-b');
    expect(text(gapB)).toContain('−1,40 MAD [−2,90 ; −0,10]');
    expect(gapB.innerHTML).toContain('text-rose-700');
    expect(text(screen.getByTestId('experiment-prob-a'))).toContain('96 %');
  });

  it('garde-fou : « Respecté » et « À surveiller », avec l\'écart observé en points', async () => {
    await show({ engine: engineReady() });
    expect(await screen.findByTestId('experiment-guardrail-a')).toHaveTextContent(upsellText('upsell.experience.gardefou.respecte', { ecart: '−0,4' }));
    expect(screen.getByTestId('experiment-guardrail-b')).toHaveTextContent(upsellText('upsell.experience.gardefou.surveiller', { ecart: '−2,2' }));
  });

  it('aucun bras ne se détache ; meilleur bras bloqué par le garde-fou', async () => {
    const view = await show({ engine: engineReady({ readyArmId: null, blockers: ['certainty', 'auto_switch_off'] }) });
    expect(text(await screen.findByTestId('experiment-thresholds-met'))).toContain(upsellText('upsell.experience.seuils.aucun'));
    view.unmount();
    await show({ engine: engineReady({ readyArmId: null, guardrailBlocksLeader: true, blockers: ['guardrail:uar_a', 'auto_switch_off'] }) });
    expect(text(await screen.findByTestId('experiment-thresholds-met'))).toContain(upsellExtraText('upsell.plus.experience.seuils.gardefou'));
  });

  it('déclarer un gagnant : confirmation simple, bras prêt proposé, parts annoncées ; rien ne part avant', async () => {
    api.act.mockResolvedValue(detail());
    await show({ engine: engineReady() });
    fireEvent.click(await screen.findByTestId('experiment-declare-winner'));
    expect(api.act).not.toHaveBeenCalled();
    const dialog = screen.getByTestId('upsell-confirm');
    expect(text(dialog)).toContain(upsellText('upsell.experience.confirmer.gagnant', { bras: 'A Maman ou sœur', pct: 90, temoin: 10 }));
    expect(within(dialog).queryByTestId('experiment-winner-early')).not.toBeInTheDocument();
    expect(within(dialog).queryByTestId('experiment-reason')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByTestId('upsell-confirm-ok'));
    await waitFor(() => expect(api.act).toHaveBeenCalledTimes(1));
    const [, action, body] = api.act.mock.calls[0] as [string, string, Record<string, unknown>];
    expect(action).toBe('declare-winner');
    expect(body).toMatchObject({ armId: 'uar_a' });
    expect(body).not.toHaveProperty('beforeThresholds');
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
  });

  it('bras dont le garde-fou est franchi : refusé, rien ne part', async () => {
    const ready = engineReady();
    const armA = ready.arms.uar_a as ExperimentEngineArm;
    await show({ engine: { ...ready, arms: { ...ready.arms, uar_a: { ...armA, guardrail: 'breached', orderRateDeltaPoints: -1.9 } } } });
    expect(await screen.findByTestId('experiment-guardrail-a')).toHaveTextContent(upsellText('upsell.experience.gardefou.franchi', { ecart: '−1,9' }));
    fireEvent.click(screen.getByTestId('experiment-declare-winner'));
    expect(screen.getByTestId('experiment-winner-refused')).toHaveTextContent(upsellText('upsell.experience.confirmer.gagnant_refus', { seuil: '1,5' }));
    fireEvent.click(screen.getByTestId('upsell-confirm-ok'));
    expect(api.act).not.toHaveBeenCalled();
  });
});

// Décision CO-34 : le composant LIT le moteur rendu par la route de statistiques.
describe('ExperimentDetail — moteur lu dans la réponse de la route de statistiques [CO-34]', () => {
  it('la réponse porte `engine` : elle remplace le premier jeu passé par la page (écart et intervalle à 95 %)', async () => {
    const ready = engineReady();
    const fromRoute: ExperimentEngineView = {
      ...ready,
      arms: { ...ready.arms, uar_a: { ...(ready.arms.uar_a as ExperimentEngineArm), gapMad: 3.1, gapInterval95Mad: [0.2, 6.4] } },
    };
    api.stats.mockResolvedValue({ ...stats(), engine: fromRoute });
    // La page n'a rien pu lire : sans la route, l'écran resterait « avant les seuils ».
    await show({ engine: null });
    expect(text(await screen.findByTestId('experiment-thresholds-met'))).not.toBe('');
    expect(screen.queryByTestId('experiment-thresholds')).not.toBeInTheDocument();
    await waitFor(() => expect(text(screen.getByTestId('experiment-arm-a'))).toContain('+3,10 MAD [+0,20 ; +6,40]'));
  });

  it('`engine: null` dans la réponse : le calcul a échoué côté serveur, le jeu de la page n\'est pas gardé', async () => {
    api.stats.mockResolvedValue({ ...stats(), engine: null });
    await show({ engine: engineReady() });
    await waitFor(() => expect(screen.queryByTestId('experiment-thresholds-met')).not.toBeInTheDocument());
    expect(screen.getByTestId('experiment-thresholds')).toBeInTheDocument();
  });

  it('réponse sans `engine` (forme d\'avant CO-34) : le jeu de la page reste affiché', async () => {
    await show({ engine: engineReady() });
    expect(await screen.findByTestId('experiment-thresholds-met')).toBeInTheDocument();
    expect(text(screen.getByTestId('experiment-arm-a'))).toContain('+2,90 MAD [+0,30 ; +5,50]');
  });

  it('le composant n\'importe du serveur que des types : ni `decide`, ni tirage, ni lecture', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const source = readFileSync(resolve(__dirname, 'ExperimentDetail.tsx'), 'utf8');
    expect(source).toMatch(/import type \{[^}]*\} from '@\/lib\/upsell\/experiment\/readings';/u);
    expect(source).not.toMatch(/^import \{[^}]*\} from '@\/lib\/upsell\/experiment\//mu);
    expect(source).not.toMatch(/posteriorMeanDraws|mulberry32|\bdecide\(/u);
  });
});

describe('ExperimentDetail — répartition anormale', () => {
  const srm = { failing: true, pValue: 0.00001, byArm: [{ armId: 'uar_temoin', key: 'temoin', expectedPct: 34, observedPct: 46 }, { armId: 'uar_a', key: 'a', expectedPct: 33, observedPct: 27 }, { armId: 'uar_b', key: 'b', expectedPct: 33, observedPct: 27 }] };

  it('bandeau rouge avec attendu et observé ; écart et probabilité marqués « non fiable », sans couleur de verdict', async () => {
    await show({ engine: engineReady({ srm, readyArmId: null, blockers: ['srm', 'auto_switch_off'] }) });
    const banner = await screen.findByTestId('experiment-srm');
    expect(banner).toHaveAttribute('role', 'alert');
    expect(text(banner)).toContain(upsellText('upsell.experience.srm.titre'));
    expect(text(banner)).toContain('attendu 34 / 33 / 33 %, observé 46 / 27 / 27 %');
    expect(text(banner)).toContain(upsellExtraText('upsell.plus.experience.srm.periodes'));
    const gap = await screen.findByTestId('experiment-gap-a');
    expect(text(gap)).toContain(upsellExtraText('upsell.plus.experience.non_fiable'));
    expect(gap.innerHTML).not.toContain('emerald');
    expect(text(screen.getByTestId('experiment-prob-a'))).toContain(upsellExtraText('upsell.plus.experience.non_fiable'));
  });

  it('déclarer un gagnant : réservé — rien ne part pour un admin ; superadmin avec motif', async () => {
    api.act.mockResolvedValue(detail());
    const view = await show({ engine: engineReady({ srm }) });
    fireEvent.click(await screen.findByTestId('experiment-declare-winner'));
    expect(screen.getByTestId('experiment-winner-srm')).toHaveTextContent(upsellExtraText('upsell.plus.experience.srm.reserve'));
    expect(screen.queryByTestId('experiment-reason')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('upsell-confirm-ok'));
    expect(api.act).not.toHaveBeenCalled();
    view.unmount();

    await show({ engine: engineReady({ srm }), canOverrideSrm: true });
    fireEvent.click(await screen.findByTestId('experiment-declare-winner'));
    expect(screen.getByTestId('experiment-winner-srm')).toHaveTextContent(upsellExtraText('upsell.plus.experience.srm.motif'));
    fireEvent.click(screen.getByTestId('upsell-confirm-ok'));
    expect(api.act).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('experiment-reason'), { target: { value: 'cause trouvée : robots' } });
    fireEvent.click(screen.getByTestId('upsell-confirm-ok'));
    await waitFor(() => expect(api.act).toHaveBeenCalledWith(ID, 'declare-winner', expect.objectContaining({ armId: 'uar_a', reason: 'cause trouvée : robots' })));
  });
});

describe('ExperimentDetail — pilotage : confirmation et droit publish', () => {
  it('sans le droit publish : aucun bouton de pilotage, ni sur l\'expérience ni sur un bras', async () => {
    await show({ canPublish: false });
    await screen.findByTestId('experiment-arms');
    expect(screen.queryByTestId('experiment-actions')).not.toBeInTheDocument();
    for (const id of ['experiment-pause', 'experiment-stop', 'experiment-declare-winner', 'experiment-arm-pause-a']) {
      expect(screen.queryByTestId(id)).not.toBeInTheDocument();
    }
    fireEvent.click(screen.getByTestId('experiment-tab-reglage'));
    expect(screen.queryByTestId('experiment-auto-switch-toggle')).not.toBeInTheDocument();
  });

  it('en cours : mettre en pause demande une confirmation ; « Annuler » ne fait rien ; confirmer envoie un seul appel', async () => {
    let release: (value: ExperimentDetailData) => void = () => undefined;
    api.act.mockImplementation(() => new Promise<ExperimentDetailData>((resolve) => (release = resolve)));
    await show();
    fireEvent.click(await screen.findByTestId('experiment-pause'));
    expect(api.act).not.toHaveBeenCalled();
    expect(text(screen.getByTestId('upsell-confirm'))).toContain(upsellText('upsell.experience.confirmer.pause'));
    expect(screen.getByTestId('upsell-confirm-ok')).toHaveTextContent(upsellText('upsell.experience.pause'));
    fireEvent.click(screen.getByTestId('upsell-confirm-cancel'));
    expect(screen.queryByTestId('upsell-confirm')).not.toBeInTheDocument();
    expect(api.act).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('experiment-pause'));
    fireEvent.click(screen.getByTestId('upsell-confirm-ok'));
    fireEvent.click(screen.getByTestId('upsell-confirm-ok'));
    await waitFor(() => expect(screen.getByTestId('upsell-confirm-ok')).toHaveTextContent(upsellText('upsell.commun.action.en_cours')));
    expect(api.act).toHaveBeenCalledTimes(1);
    expect(api.act).toHaveBeenCalledWith(ID, 'pause', expect.objectContaining({ expectedUpdatedAt: experiment().updatedAt }));
    release(detail({ experiment: { status: 'paused' } }));
    await waitFor(() => expect(screen.queryByTestId('upsell-confirm')).not.toBeInTheDocument());
    expect(text(screen.getByTestId('experiment-status'))).toContain(upsellText('upsell.commun.etat.en_pause'));
    expect(screen.getByTestId('experiment-resume')).toBeInTheDocument();
    expect(screen.queryByTestId('experiment-declare-winner')).not.toBeInTheDocument();
  });

  it('brouillon : lancer annonce les parts et la date ; conflit : la fenêtre reste ouverte avec le nom de l\'autre expérience', async () => {
    api.list.mockResolvedValue({ items: [experiment({ id: 'uex_autre', name: 'Test 59 contre 60' })], total: 1 });
    api.act.mockRejectedValue(new UpsellApiError('upsell_experiment_conflict', 409, 'conflit', { experimentId: 'uex_autre' }));
    await show({ data: detail({ experiment: { status: 'draft', startedAt: null }, log: [] }), engine: null });
    fireEvent.click(await screen.findByTestId('experiment-start'));
    expect(text(screen.getByTestId('upsell-confirm'))).toContain(
      upsellText('upsell.experience.confirmer.lancer', { nom: 'Premier test duo', pct: 66, temoin: 34, date: '17/12/2026' }),
    );
    fireEvent.click(screen.getByTestId('upsell-confirm-ok'));
    await waitFor(() => expect(screen.getByTestId('experiment-action-error')).toHaveTextContent(upsellText('upsell.experience.erreur.conflit', { nom: 'Test 59 contre 60' })));
    expect(screen.getByTestId('upsell-confirm')).toBeInTheDocument();
    expect(api.act).toHaveBeenCalledWith(ID, 'start', expect.anything());
  });

  it('arrêter : définitif, motif facultatif transmis ; action devenue impossible : message de transition', async () => {
    api.act.mockRejectedValueOnce(new UpsellApiError('upsell_bad_transition', 409, 'non'));
    await show();
    fireEvent.click(await screen.findByTestId('experiment-stop'));
    expect(text(screen.getByTestId('upsell-confirm'))).toContain(upsellText('upsell.experience.confirmer.arreter'));
    fireEvent.change(screen.getByTestId('experiment-reason'), { target: { value: 'offre retirée' } });
    fireEvent.click(screen.getByTestId('upsell-confirm-ok'));
    await waitFor(() => expect(api.act).toHaveBeenCalledWith(ID, 'stop', expect.objectContaining({ reason: 'offre retirée' })));
    await waitFor(() => expect(screen.getByTestId('experiment-action-error')).toHaveTextContent(upsellText('upsell.experience.erreur.transition', { etat: 'en cours' })));
  });

  it('mettre un bras en pause, puis le reprendre : confirmation, puis PATCH armStatus seul', async () => {
    api.update.mockResolvedValue(detail({ arms: [arm('temoin'), arm('a', { weightBp: 6600 }), arm('b', { status: 'paused', weightBp: 0 })] }));
    await show();
    fireEvent.click(await screen.findByTestId('experiment-arm-pause-b'));
    expect(api.update).not.toHaveBeenCalled();
    expect(text(screen.getByTestId('upsell-confirm'))).toContain(upsellText('upsell.experience.confirmer.pause_bras', { bras: 'B Avec photo' }));
    fireEvent.click(screen.getByTestId('upsell-confirm-ok'));
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(api.update).toHaveBeenCalledWith(ID, { expectedUpdatedAt: experiment().updatedAt, armStatus: { armId: 'uar_b', status: 'paused' } });
    expect(await screen.findByTestId('experiment-arm-status-b')).toHaveTextContent(upsellText('upsell.experience.bras.en_pause'));
    expect(text(screen.getByTestId('experiment-arm-b'))).toContain('base 33 %');

    fireEvent.click(await screen.findByTestId('experiment-arm-resume-b'));
    expect(text(screen.getByTestId('upsell-confirm'))).toContain(upsellExtraText('upsell.plus.experience.confirmer.reprendre_bras', { bras: 'B Avec photo' }));
    fireEvent.click(screen.getByTestId('upsell-confirm-ok'));
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
    expect(api.update.mock.calls[1]?.[1]).toMatchObject({ armStatus: { armId: 'uar_b', status: 'active' } });
  });

  it('bascule automatique d\'une expérience en cours (CO-29) : confirmation, PATCH autoSwitch seul ; la part témoin est figée', async () => {
    api.update.mockResolvedValue(detail({ experiment: { autoSwitch: true } }));
    await show();
    fireEvent.click(screen.getByTestId('experiment-tab-reglage'));
    const locked = screen.getByTestId('experiment-settings-locked');
    expect(text(locked)).toContain(upsellExtraText('upsell.plus.experience.reglage.temoin.fige'));
    expect(within(locked).getByTestId('experiment-auto-switch-state')).toHaveTextContent(upsellExtraText('upsell.plus.reglages.non'));
    expect(within(locked).queryByTestId('experiment-holdout')).not.toBeInTheDocument();
    fireEvent.click(within(locked).getByTestId('experiment-auto-switch-toggle'));
    expect(api.update).not.toHaveBeenCalled();
    expect(text(screen.getByTestId('upsell-confirm'))).toContain(upsellExtraText('upsell.plus.experience.confirmer.bascule.activer'));
    fireEvent.click(screen.getByTestId('upsell-confirm-ok'));
    await waitFor(() => expect(api.update).toHaveBeenCalledWith(ID, { expectedUpdatedAt: experiment().updatedAt, autoSwitch: true }));
    expect(await screen.findByTestId('experiment-auto-switch-state')).toHaveTextContent(upsellExtraText('upsell.plus.reglages.oui'));
  });

  it('chiffres indisponibles : « Chiffres indisponibles » et « Réessayer » ; seule « Mettre en pause » reste offerte', async () => {
    api.stats.mockRejectedValueOnce(new UpsellApiError('internal_error', 500, 'panne'));
    await show();
    const failure = await screen.findByTestId('experiment-stats-error');
    expect(failure).toHaveTextContent(upsellText('upsell.commun.erreur.chiffres'));
    expect(screen.getByTestId('experiment-pause')).toBeEnabled();
    expect(screen.getByTestId('experiment-stop')).toBeDisabled();
    expect(screen.getByTestId('experiment-declare-winner')).toBeDisabled();
    fireEvent.click(within(failure).getByRole('button'));
    expect(await screen.findByTestId('experiment-arms')).toBeInTheDocument();
    expect(screen.getByTestId('experiment-stop')).toBeEnabled();
  });

  it('upsell coupé : bandeau ; chargement échoué : message et « Réessayer »', async () => {
    api.settingsGet.mockResolvedValue(settings(false));
    const view = await show();
    expect(await screen.findByTestId('experiment-service-off')).toHaveTextContent(upsellText('upsell.experience.coupe'));
    view.unmount();

    api.get.mockRejectedValueOnce(new UpsellApiError('network_error', 0, 'panne'));
    render(<ExperimentDetail experimentId={ID} canWrite canPublish canOverrideSrm={false} engine={null} now={() => NOW} />);
    const failure = await screen.findByTestId('experiment-error');
    expect(failure).toHaveTextContent(upsellText('upsell.commun.erreur.chargement'));
    api.get.mockResolvedValue(detail());
    fireEvent.click(within(failure).getByRole('button'));
    expect(await screen.findByTestId('experiment-detail')).toBeInTheDocument();
  });
});

describe('ExperimentDetail — après une bascule', () => {
  const winnerAt = iso(2);
  const after = (log: DecisionLogWire[] = []) =>
    detail({
      experiment: { status: 'completed', winnerArmId: 'uar_a', endedAt: winnerAt, startedAt: iso(10), autoSwitch: true },
      arms: [arm('temoin', { weightBp: 1000 }), arm('a', { status: 'winner', weightBp: 9000 }), arm('b', { status: 'stopped', weightBp: 0 })],
      log: [...log, logLine('winner', { at: winnerAt, actor: 'system:tick', detail: { arm_key: 'a', weights_bp: { temoin: 1000, a: 9000, b: 0 } } })],
    });
  const completedEngine = engineReady({ blockers: ['completed'], readyArmId: null, leaderArmId: 'uar_a' });

  it('« Revenir en arrière » en un clic, avec confirmation : motif obligatoire, puis rollback', async () => {
    api.act.mockResolvedValue(detail());
    await show({ data: after(), engine: completedEngine });
    expect(text(screen.getByTestId('experiment-status'))).toContain(upsellExtraText('upsell.plus.experience.gagnant.depuis', { bras: 'A Maman ou sœur', date: '08/12/2026' }));
    expect(text(await screen.findByTestId('experiment-thresholds-met'))).toContain('déclaré gagnant automatiquement');
    expect(screen.queryByTestId('experiment-declare-winner')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('experiment-rollback'));
    expect(api.act).not.toHaveBeenCalled();
    const dialog = screen.getByTestId('upsell-confirm');
    expect(text(dialog)).toContain('Annuler la décision du 08/12 12:00');
    expect(text(dialog)).toContain(upsellExtraText('upsell.plus.experience.confirmer.retour.bascule'));
    expect(within(dialog).getByTestId('upsell-confirm-ok')).toHaveTextContent(upsellText('upsell.experience.retour_arriere'));
    fireEvent.click(within(dialog).getByTestId('upsell-confirm-ok'));
    expect(api.act).not.toHaveBeenCalled();
    expect(screen.getByTestId('experiment-action-error')).toHaveTextContent(upsellExtraText('upsell.plus.experience.motif.requis'));
    fireEvent.change(screen.getByTestId('experiment-reason'), { target: { value: 'livraison plus faible' } });
    fireEvent.click(screen.getByTestId('upsell-confirm-ok'));
    await waitFor(() => expect(api.act).toHaveBeenCalledWith(ID, 'rollback', expect.objectContaining({ reason: 'livraison plus faible' })));
    await waitFor(() => expect(screen.queryByTestId('upsell-confirm')).not.toBeInTheDocument());
    expect(router.refresh).toHaveBeenCalled();
  });

  it('rappel livraison : encadré permanent avec la date à 14 jours ; rien à saisir avant', async () => {
    await show({ data: after(), engine: completedEngine });
    const box = screen.getByTestId('experiment-delivery');
    expect(text(box)).toContain(upsellText('upsell.experience.livraison.encadre', { date: '22/12/2026' }));
    expect(within(box).queryByTestId('experiment-delivery-due')).not.toBeInTheDocument();
  });

  it('à 14 jours : rappel Trello, lien vers les commandes du bras, saisie enregistrée ; « Je reviens en arrière » ouvre la confirmation', async () => {
    api.update.mockResolvedValue(after());
    const later = new Date(new Date(winnerAt).getTime() + 15 * DAY);
    await show({ data: after(), engine: completedEngine, now: later });
    const due = screen.getByTestId('experiment-delivery-due');
    expect(text(due)).toContain(upsellText('upsell.experience.livraison.rappel'));
    expect(within(due).getByRole('link', { name: upsellExtraText('upsell.plus.experience.livraison.voir') })).toHaveAttribute('href', '/admin/leads?upsell=with&arm=uar_a');
    fireEvent.click(screen.getByTestId('experiment-delivery-open'));
    expect(text(screen.getByTestId('experiment-delivery-form'))).toContain(upsellText('upsell.experience.livraison.source'));

    // Saisie incomplète : rien ne part.
    fireEvent.click(screen.getByTestId('experiment-delivery-submit'));
    expect(api.update).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('experiment-delivery-two'), { target: { value: '71,5' } });
    fireEvent.change(screen.getByTestId('experiment-delivery-one'), { target: { value: '78' } });
    fireEvent.change(screen.getByTestId('experiment-delivery-removed'), { target: { value: '9' } });
    fireEvent.click(screen.getByTestId('experiment-delivery-rollback'));
    fireEvent.click(screen.getByTestId('experiment-delivery-submit'));
    await waitFor(() =>
      expect(api.update).toHaveBeenCalledWith(ID, { deliveryCheck: { deliveredTwoKitsPct: 71.5, deliveredOneKitPct: 78, removedAtCall: 9, verdict: 'rollback' } }),
    );
    const dialog = await screen.findByTestId('upsell-confirm');
    expect(within(dialog).getByTestId('experiment-reason')).toHaveValue('livraison');
    expect(api.act).not.toHaveBeenCalled();
  });

  it('vérification déjà saisie : le rappel est clos ; sans le droit publish, pas de saisie', async () => {
    const later = new Date(new Date(winnerAt).getTime() + 15 * DAY);
    const done = after([logLine('manual', { at: later.toISOString(), detail: { type: 'delivery_check', action: 'delivery_check', verdict: 'confirm' } })]);
    const view = await show({ data: done, engine: completedEngine, now: new Date(later.getTime() + DAY) });
    expect(screen.queryByTestId('experiment-delivery-due')).not.toBeInTheDocument();
    expect(text(screen.getByTestId('experiment-delivery'))).toContain(upsellExtraText('upsell.plus.experience.livraison.faite'));
    view.unmount();
    await show({ data: after(), engine: completedEngine, now: later, canPublish: false });
    expect(screen.getByTestId('experiment-delivery-due')).toBeInTheDocument();
    expect(screen.queryByTestId('experiment-delivery-open')).not.toBeInTheDocument();
  });
});

describe('ExperimentDetail — stratégie et réglage', () => {
  const draft = () => detail({ experiment: { status: 'draft', startedAt: null, strategy: UPSELL_DEFAULT_STRATEGY }, log: [] });

  it('stratégie proposée par défaut : test_and_roll, en tête ; la carte du bandit porte la mention de AR04', async () => {
    expect(UPSELL_DEFAULT_STRATEGY).toBe('test_and_roll');
    await show({ data: draft(), engine: null });
    const cards = within(screen.getByTestId('experiment-strategy')).getAllByRole('radio');
    expect(cards.map((radio) => (radio as HTMLInputElement).value)).toEqual(['test_and_roll', 'fixed', 'thompson']);
    expect(cards[0]).toBeChecked();
    expect(text(screen.getByTestId('experiment-strategy-test_and_roll'))).toContain('Choix par défaut');
    expect(text(screen.getByTestId('experiment-strategy-thompson'))).toContain('Sous 400 fiches par jour, il n\'apporte rien de plus.');
    // Brouillon : pas d'onglet Résultats, aucun chiffre demandé.
    expect(screen.queryByTestId('experiment-tab-resultats')).not.toBeInTheDocument();
    expect(api.stats).not.toHaveBeenCalled();
  });

  it('en cours : la stratégie est rappelée en lecture seule et verrouillée', async () => {
    await show();
    expect(text(await screen.findByTestId('experiment-strategy-recall'))).toContain(upsellText('upsell.experience.strategie.fixed'));
    fireEvent.click(screen.getByTestId('experiment-tab-reglage'));
    for (const radio of within(screen.getByTestId('experiment-strategy')).getAllByRole('radio')) expect(radio).toBeDisabled();
    expect(text(screen.getByTestId('experiment-settings-locked'))).toContain(upsellText('upsell.experience.strategie.verrou'));
  });

  it('brouillon : parts qui ne font pas 100, moins de 7 jours ou de 400 fiches — refusé avant tout appel', async () => {
    await show({ data: draft(), engine: null });
    fireEvent.change(screen.getByTestId('experiment-draft-part-a'), { target: { value: '40' } });
    fireEvent.change(screen.getByTestId('experiment-min-days'), { target: { value: '5' } });
    fireEvent.change(screen.getByTestId('experiment-min-per-arm'), { target: { value: '200' } });
    const problems = text(screen.getByTestId('experiment-draft-problems'));
    expect(problems).toContain(upsellExtraText('upsell.plus.experience.reglage.jours.min', { min: 7 }));
    expect(problems).toContain(upsellExtraText('upsell.plus.experience.reglage.fiches.min', { min: 400 }));
    expect(problems).toContain('La somme des parts doit faire 100 %');
    expect(screen.getByTestId('experiment-save')).toBeDisabled();
    fireEvent.click(screen.getByTestId('experiment-save'));
    expect(api.update).not.toHaveBeenCalled();
  });

  it('brouillon : parts égales, choix du bandit, enregistrement — bras en points de base, strategyConfig remis à zéro', async () => {
    api.update.mockResolvedValue(draft());
    await show({ data: draft(), engine: null });
    fireEvent.click(screen.getByTestId('experiment-equal-parts'));
    expect(screen.getByTestId('experiment-draft-part-temoin')).toHaveValue('33.34');
    fireEvent.click(within(screen.getByTestId('experiment-strategy-thompson')).getByRole('radio'));
    fireEvent.click(screen.getByTestId('experiment-save'));
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    const body = api.update.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(body).toMatchObject({ strategy: 'thompson', strategyConfig: {}, minDays: 7, minPerArm: 400, holdoutPct: 10, autoSwitch: false });
    expect(body.arms).toEqual([
      { key: 'temoin', label: 'Témoin', isControl: true, presentationId: null, baseWeightBp: 3334 },
      { key: 'a', label: 'Maman ou sœur', isControl: false, presentationId: 'upr_a', baseWeightBp: 3333 },
      { key: 'b', label: 'Avec photo', isControl: false, presentationId: 'upr_b', baseWeightBp: 3333 },
    ]);
  });

  it('brouillon sans droit write : champs en lecture seule, pas d\'enregistrement ; sans bras d\'encadré : invitation', async () => {
    await show({ data: detail({ experiment: { status: 'draft', startedAt: null }, arms: [arm('temoin', { baseWeightBp: 10000, weightBp: 10000 })], log: [] }), engine: null, canWrite: false });
    expect(screen.getByTestId('experiment-name')).toBeDisabled();
    expect(screen.queryByTestId('experiment-save')).not.toBeInTheDocument();
    expect(screen.queryByTestId('experiment-add-arm')).not.toBeInTheDocument();
    expect(screen.getByTestId('experiment-no-arm')).toHaveTextContent(upsellText('upsell.experience.vide.bras'));
  });
});

describe('ExperimentDetail — journal des décisions', () => {
  it('lignes lisibles : libellé, « Système » avec la pastille auto, parts, motif, mention « avant seuils » ; export', async () => {
    const log = [
      logLine('winner', { at: iso(1), detail: { arm_key: 'a', before_thresholds: true, reason: 'fin de campagne', weights_bp: { temoin: 1000, a: 9000, b: 0 } } }),
      logLine('alert', { at: iso(2), actor: 'system:tick', detail: { code: 'guardrail_warning', arm: 'uar_b' } }),
      logLine('weights', { at: iso(3), actor: 'system:tick', detail: { weights_bp: { temoin: 3400, a: 4100, b: 2500 } } }),
      logLine('manual', { at: iso(4.5), detail: { action: 'start', before: 'draft', after: 'running' } }),
    ];
    await show({ data: detail({ log }) });
    expect(within(await screen.findByTestId('experiment-log-recent')).getAllByRole('listitem')).toHaveLength(3);
    fireEvent.click(screen.getByTestId('experiment-tab-journal'));
    const journal = screen.getByTestId('experiment-journal');
    const winner = text(within(journal).getByTestId('experiment-log-winner'));
    expect(winner).toContain(upsellText('upsell.experience.journal.winner'));
    expect(winner).toContain('A Maman ou sœur');
    expect(winner).toContain('temoin 10 % · a 90 % · b 0 %');
    expect(winner).toContain(upsellExtraText('upsell.plus.experience.journal.avant_seuils'));
    expect(winner).toContain('Motif : fin de campagne');
    expect(winner).toContain('adm_1');
    const weights = text(within(journal).getByTestId('experiment-log-weights'));
    expect(weights).toContain(upsellText('upsell.experience.journal.systeme'));
    expect(weights).toContain(upsellText('upsell.experience.journal.auto'));
    expect(text(within(journal).getByTestId('experiment-log-alert'))).toContain(upsellExtraText('upsell.plus.experience.journal.alert'));
    expect(text(within(journal).getByTestId('experiment-log-manual'))).toContain(upsellExtraText('upsell.plus.experience.journal.action.start'));
    expect(within(journal).getByTestId('experiment-log-export')).toHaveAttribute('href', `/api/admin/upsell/experiments/${ID}?log=csv`);
  });

  it('journal vide : « Aucune décision pour l\'instant. »', async () => {
    await show({ data: detail({ log: [] }) });
    fireEvent.click(screen.getByTestId('experiment-tab-journal'));
    expect(within(screen.getByTestId('experiment-journal')).getByTestId('experiment-log-empty')).toHaveTextContent(upsellText('upsell.experience.journal.vide'));
  });
});

describe('ExperimentDetail — découpes, style, accessibilité', () => {
  it('découpe par langue : chiffres redemandés, mention « lecture indicative », écart et probabilité masqués', async () => {
    await show();
    await screen.findByTestId('experiment-arms');
    fireEvent.change(screen.getByTestId('experiment-slice-locale'), { target: { value: 'ar' } });
    await waitFor(() => expect(api.stats).toHaveBeenLastCalledWith({ experiment: ID, locale: 'ar' }));
    expect(await screen.findByTestId('experiment-sliced')).toHaveTextContent(upsellText('upsell.experience.decoupe'));
    expect(text(screen.getByTestId('experiment-gap-a'))).toBe('—');
    expect(text(screen.getByTestId('experiment-prob-a'))).toBe('—');
  });

  it('style de la coquille (stone) : ni palette de CouponsManager, ni « DH » ; aucun défaut d\'accessibilité', async () => {
    const { container } = await show({ engine: engineReady() });
    await screen.findByTestId('experiment-arms');
    expect(container.innerHTML).not.toMatch(/\b(bg|text|border)-(blue|indigo|violet|purple|pink|orange)-/u);
    expect(text(container)).not.toMatch(/\bDH\b/u);
    await expectNoAxeViolations(container);
  });
});

// ─────────────────────────────────────────────────────────────────────────────

describe('ExperimentsList', () => {
  const draftRow = experiment({ id: 'uex_brouillon', key: 'test-59', name: 'Test 59 contre 60', status: 'draft', startedAt: null, strategy: 'test_and_roll', createdAt: iso(1) });

  it('l\'expérience en cours en tête ; avant les seuils : « Trop tôt pour conclure », jamais de bras en tête', async () => {
    api.list.mockResolvedValue({ items: [draftRow, experiment()], total: 2 });
    api.get.mockImplementation(async (id: string) => (id === ID ? detail() : detail({ experiment: draftRow, arms: [arm('temoin')] })));
    render(<ExperimentsList canWrite now={() => NOW} />);
    const running = await screen.findByTestId('experiments-row-premier-test-duo');
    const rows = screen.getAllByTestId(/^experiments-row-/u);
    expect(rows[0]).toBe(running);
    expect(text(running)).toContain(upsellText('upsell.experience.strategie.fixed'));
    expect(text(running)).toContain(upsellText('upsell.experiences.temoin_plus', { n: 2 }));
    expect(text(running)).toContain('jour 5');
    expect(text(running)).toContain('913');
    expect(text(running)).toContain('min 298 / 400');
    expect(screen.getByTestId('experiments-result-premier-test-duo')).toHaveTextContent(upsellText('upsell.commun.trop_tot'));
    expect(text(running).toLowerCase()).not.toContain('gagnant');
    expect(screen.getByTestId('experiments-result-test-59')).toHaveTextContent('—');
    // Le brouillon ne demande aucun chiffre.
    expect(api.stats).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('upsell-confirm')).not.toBeInTheDocument();
  });

  it('terminée : gagnant ou « sans gagnant » ; chiffres indisponibles : « — », la liste reste utilisable', async () => {
    const won = experiment({ id: 'uex_gagne', key: 'gagne', status: 'completed', winnerArmId: 'uar_a', startedAt: iso(30) });
    const stopped = experiment({ id: 'uex_arret', key: 'arret', status: 'completed', startedAt: iso(40) });
    api.list.mockResolvedValue({ items: [won, stopped], total: 2 });
    api.get.mockImplementation(async (id: string) => detail({ experiment: id === 'uex_gagne' ? won : stopped }));
    api.stats.mockRejectedValue(new UpsellApiError('internal_error', 500, 'panne'));
    render(<ExperimentsList canWrite={false} now={() => NOW} />);
    expect(await screen.findByTestId('experiments-result-gagne')).toHaveTextContent(upsellExtraText('upsell.plus.experiences.gagnant', { bras: 'A' }));
    expect(screen.getByTestId('experiments-result-arret')).toHaveTextContent(upsellText('upsell.experiences.sans_gagnant'));
    expect(screen.queryByTestId('experiments-new')).not.toBeInTheDocument();
    expect(screen.queryByTestId('experiments-duplicate-gagne')).not.toBeInTheDocument();
  });

  it('nouvelle expérience : brouillon avec le témoin, stratégie par défaut test_and_roll, puis le détail', async () => {
    api.list.mockResolvedValue({ items: [], total: 0 });
    api.presentationsList.mockResolvedValue({ items: presentations, total: 3 });
    api.create.mockResolvedValue(detail({ experiment: { id: 'uex_neuve', status: 'draft' } }));
    render(<ExperimentsList canWrite now={() => NOW} />);
    expect(await screen.findByTestId('experiments-empty')).toHaveTextContent(upsellText('upsell.experiences.vide'));
    fireEvent.click(screen.getByTestId('experiments-new'));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/admin/upsell/experiments/uex_neuve'));
    expect(api.create).toHaveBeenCalledWith({
      key: 'experience-202612101200',
      name: upsellText('upsell.experiences.nouvelle'),
      strategy: 'test_and_roll',
      arms: [{ key: 'temoin', label: 'Témoin', isControl: true, presentationId: null, baseWeightBp: 10000 }],
    });
  });

  it('aucune présentation publiée : on le dit ; chargement échoué : « Réessayer » ; filtre par état', async () => {
    api.list.mockResolvedValue({ items: [], total: 0 });
    api.presentationsList.mockResolvedValue({ items: [], total: 0 });
    const view = render(<ExperimentsList canWrite now={() => NOW} />);
    expect(await screen.findByTestId('experiments-empty')).toHaveTextContent(upsellText('upsell.experiences.vide.sans_presentation'));
    fireEvent.change(screen.getByTestId('experiments-filter'), { target: { value: 'paused' } });
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith({ status: 'paused' }));
    view.unmount();

    api.list.mockRejectedValueOnce(new UpsellApiError('network_error', 0, 'panne'));
    render(<ExperimentsList canWrite now={() => NOW} />);
    const failure = await screen.findByTestId('experiments-error');
    expect(failure).toHaveTextContent(upsellText('upsell.commun.erreur.chargement'));
    api.list.mockResolvedValue({ items: [experiment()], total: 1 });
    api.get.mockResolvedValue(detail());
    fireEvent.click(within(failure).getByRole('button'));
    expect(await screen.findByTestId('experiments-row-premier-test-duo')).toBeInTheDocument();
  });

  it('dupliquer en brouillon : mêmes bras, mêmes réglages, autre clé', async () => {
    api.list.mockResolvedValue({ items: [experiment()], total: 1 });
    api.get.mockResolvedValue(detail());
    api.create.mockResolvedValue(detail({ experiment: { id: 'uex_copie', status: 'draft' } }));
    render(<ExperimentsList canWrite now={() => NOW} />);
    fireEvent.click(await screen.findByTestId('experiments-duplicate-premier-test-duo'));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/admin/upsell/experiments/uex_copie'));
    const body = api.create.mock.calls[0]?.[0] as { key: string; arms: unknown[]; strategy: string; minDays: number };
    expect(body.key).toBe('premier-test-duo-copie-12101200');
    expect(body.key.length).toBeLessThanOrEqual(40);
    expect(body).toMatchObject({ strategy: 'fixed', minDays: 7, minPerArm: 400, holdoutPct: 10, autoSwitch: false });
    expect(body.arms).toHaveLength(3);
  });
});

// ─────────────────────────────────────────────────────────────────────────────

describe('page /admin/upsell/experiments/[id] — le moteur (decide) lu côté serveur par la lecture commune', () => {
  const START = new Date('2026-12-01T08:00:00.000Z');
  const serverArm = (key: string, over: Record<string, unknown> = {}) => ({
    id: `uar_${key}`,
    experimentId: ID,
    key,
    label: key,
    isControl: key === 'temoin',
    presentationId: key === 'temoin' ? null : `upr_${key}`,
    baseWeightBp: key === 'temoin' ? 3400 : 3300,
    weightBp: key === 'temoin' ? 3400 : 3300,
    status: 'active',
    ...over,
  });
  const serverExperiment = (over: Record<string, unknown> = {}) => ({
    id: ID,
    key: 'premier-test-duo',
    name: 'Premier test duo',
    status: 'running',
    placement: 'step2_inline',
    strategy: 'fixed',
    strategyConfig: {},
    holdoutPct: 10,
    autoSwitch: false,
    minDays: 7,
    minPerArm: 400,
    startedAt: START,
    endedAt: null,
    winnerArmId: null,
    ...over,
  });
  /** `n` fiches mûres, dont `orders` commandes à 99 MAD et `duo` à 158 MAD. */
  function seed(rows: Array<{ key: string; n: number; orders: number; duo: number; drawn?: number }>, experimentOver: Record<string, unknown> = {}) {
    // Parts égales : le reliquat d'arrondi va au témoin.
    const share = Math.floor(10000 / rows.length);
    const arms = rows.map((row, index) => {
      const weight = share + (index === 0 ? 10000 - share * rows.length : 0);
      return serverArm(row.key, { baseWeightBp: weight, weightBp: weight });
    });
    server.found = { experiment: serverExperiment(experimentOver), arms };
    server.mature = rows.map((row) => ({ armId: `uar_${row.key}`, key: row.key, isControl: row.key === 'temoin', assigned: row.n, orders: row.orders }));
    server.all = rows.map((row) => ({ armId: `uar_${row.key}`, key: row.key, isControl: row.key === 'temoin', assigned: row.drawn ?? row.n, orders: row.orders }));
    server.amounts = rows.map((row) => ({
      armId: `uar_${row.key}`,
      key: row.key,
      isControl: row.key === 'temoin',
      amounts: new Map<number, number>([
        [0, row.n - row.orders],
        [9900, row.orders - row.duo],
        [15800, row.duo],
      ]),
    }));
    const total = rows.reduce((sum, row) => sum + (row.drawn ?? row.n), 0);
    server.assigned = Array.from({ length: total }, (_, index) => ({ assignedAt: new Date(START.getTime() + index * 60_000) }));
    server.log = [];
  }
  const load = async (at: Date) => {
    vi.useFakeTimers({ now: at, toFake: ['Date'] });
    try {
      const element = (await ExperimentPage({ params: { id: ID } })) as { props: { engine: ExperimentEngineView | null; canPublish: boolean; canOverrideSrm: boolean; experimentId: string } };
      return element.props;
    } finally {
      vi.useRealTimers();
    }
  };

  beforeEach(() => {
    Object.assign(server, { rights: ['read', 'write', 'publish', 'delete'], fail: false, settings: { guardrailDropBp: 150 } });
    guardCalls.require = 0;
  });

  it('la page lit le moteur dans la lecture commune et ses droits par canUpsell : ni tirage rejoué, ni requireUpsell [CO-33, CO-34]', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const source = readFileSync(resolve(process.cwd(), 'src/app/admin/upsell/experiments/[id]/page.tsx'), 'utf8');
    const code = source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^\s*\/\/.*$/gmu, '');
    expect(code).toContain("from '@/lib/upsell/experiment/readings'");
    expect(code).not.toMatch(/posteriorMeanDraws|mulberry32|experiment\/decide|experiment\/thompson|requireUpsell/u);

    seed([
      { key: 'temoin', n: 150, orders: 60, duo: 0 },
      { key: 'a', n: 148, orders: 58, duo: 9 },
    ]);
    server.rights = ['read'];
    const props = await load(new Date(START.getTime() + 3.5 * DAY));
    expect(props.engine).not.toBeNull();
    expect(props.canPublish).toBe(false);
    // Un rôle en lecture seule n'écrit aucun refus au journal : la garde qui journalise n'est pas appelée.
    expect(guardCalls.require).toBe(0);
  });

  it('avant les seuils : chiffres du moteur présents, seuils non atteints, date au plus tôt, garde-fou non jugé', async () => {
    seed([
      { key: 'temoin', n: 150, orders: 60, duo: 0 },
      { key: 'a', n: 148, orders: 58, duo: 9 },
      { key: 'b', n: 140, orders: 55, duo: 8 },
    ]);
    const props = await load(new Date(START.getTime() + 3.5 * DAY));
    const view = props.engine as ExperimentEngineView;
    expect(view.thresholdsMet).toBe(false);
    expect(view.readyArmId).toBeNull();
    expect(Math.floor(view.daysElapsed)).toBe(3);
    expect(view.smallestArmLeads).toBe(140);
    expect(view.blockers).toEqual(expect.arrayContaining(['min_days', 'min_per_arm:uar_b', 'auto_switch_off']));
    // 400 fiches au rythme observé (140 en 3,5 jours) : 10 jours après le lancement, plus tard que les 7 jours.
    expect(view.earliestDecisionAt).toBe(new Date(START.getTime() + 10 * DAY).toISOString());
    const probabilities = Object.values(view.arms).map((entry) => entry.probBest ?? 0);
    expect(probabilities.reduce((sum, value) => sum + value, 0)).toBeCloseTo(1, 5);
    expect(view.arms.uar_temoin?.guardrail).toBe('reference');
    expect(view.arms.uar_a?.guardrail).toBe('not_judged');
    expect(view.arms.uar_temoin?.gapMad).toBeNull();
    const a = view.arms.uar_a as ExperimentEngineArm;
    expect(a.gapMad).toBeCloseTo((a.meanMad ?? 0) - (view.arms.uar_temoin?.meanMad ?? 0), 10);
    const [low, high] = a.gapInterval95Mad as [number, number];
    expect(low).toBeLessThan(a.gapMad as number);
    expect(high).toBeGreaterThan(a.gapMad as number);
    expect(view.arms.uar_temoin?.gapInterval95Mad).toBeNull();
    expect(view.srm?.failing).toBe(false);
    expect(props.canPublish).toBe(true);
  });

  it('même heure, mêmes chiffres : même sortie (graine de l\'heure, comme la tâche planifiée)', async () => {
    seed([
      { key: 'temoin', n: 150, orders: 60, duo: 0 },
      { key: 'a', n: 148, orders: 58, duo: 9 },
    ]);
    const at = new Date(START.getTime() + 3.5 * DAY);
    const first = (await load(at)).engine;
    const second = (await load(new Date(at.getTime() + 60_000))).engine;
    expect(second?.seed).toBe(first?.seed);
    expect(second?.arms).toEqual(first?.arms);
    const nextHour = (await load(new Date(at.getTime() + 61 * 60_000))).engine;
    expect(nextHour?.seed).not.toBe(first?.seed);
  });

  it('seuils atteints, un bras se détache : prêt à être déclaré (bascule automatique coupée), garde-fou jugé', async () => {
    seed([
      { key: 'temoin', n: 3000, orders: 1170, duo: 0 },
      { key: 'a', n: 3000, orders: 1180, duo: 420 },
    ]);
    const view = (await load(new Date(START.getTime() + 9 * DAY))).engine as ExperimentEngineView;
    expect(view.thresholdsMet).toBe(true);
    expect(view.earliestDecisionAt).toBeNull();
    expect(view.blockers).toEqual(['auto_switch_off']);
    expect(view.readyArmId).toBe('uar_a');
    expect(view.arms.uar_a?.probBest).toBeGreaterThanOrEqual(0.95);
    expect(view.arms.uar_a?.guardrail).toBe('ok');
    expect(view.arms.uar_a?.orderRateDeltaPoints).toBeCloseTo(((1180 - 1170) / 3000) * 100, 10);
    const [low] = view.arms.uar_a?.gapInterval95Mad as [number, number];
    expect(low).toBeGreaterThan(0);
  });

  it('répartition anormale : signalée, avec les parts attendues et observées ; le bras n\'est pas « prêt »', async () => {
    seed([
      { key: 'temoin', n: 3000, orders: 1170, duo: 0, drawn: 4200 },
      { key: 'a', n: 3000, orders: 1180, duo: 420, drawn: 3000 },
    ]);
    const view = (await load(new Date(START.getTime() + 9 * DAY))).engine as ExperimentEngineView;
    expect(view.srm?.failing).toBe(true);
    expect(view.blockers).toContain('srm');
    expect(view.readyArmId).toBeNull();
    expect(view.srm?.byArm.map((entry) => [entry.key, Math.round(entry.expectedPct), Math.round(entry.observedPct)])).toEqual([
      ['temoin', 50, 58],
      ['a', 50, 42],
    ]);
  });

  it('brouillon : pas de calcul ; panne de lecture : la page s\'affiche sans le moteur ; sans upsell:read : renvoi', async () => {
    seed([{ key: 'temoin', n: 0, orders: 0, duo: 0 }], { status: 'draft', startedAt: null });
    expect((await load(NOW)).engine).toBeNull();
    server.fail = true;
    const props = await load(NOW);
    expect(props.engine).toBeNull();
    expect(props.experimentId).toBe(ID);
    server.rights = ['read'];
    const limited = await load(NOW);
    expect(limited.canPublish).toBe(false);
    expect(limited.canOverrideSrm).toBe(false);
    server.rights = [];
    await expect(load(NOW)).rejects.toThrow('redirect:/admin');
  });
});
