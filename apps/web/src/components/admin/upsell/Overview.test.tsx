/**
 * UPS-048 — vue d'ensemble de l'atelier (05-back-office/ecrans/vue-ensemble.md).
 *   - aucun chiffre sans son dénominateur ;
 *   - aucun gagnant, aucun bras « en tête » avant les seuils ; écart gris + « Trop tôt pour conclure » ;
 *   - états vide, coupé, chargement, erreur ; les chiffres ont leur propre erreur ;
 *   - style de la coquille (stone), pas la palette de CouponsManager (BO-01).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { expectNoAxeViolations } from '@/test/axe';

import type { ExperimentDetail, ExperimentWire, OfferWire, PresentationWire, SettingsResult, StatsResult } from './api';
import { buildOverviewAlertsState, Overview, parseUpsellOverviewPeriod, upsellAlertText } from './Overview';
import { UpsellTabs, upsellTabOf } from './UpsellTabs';

const api = vi.hoisted(() => ({
  settingsGet: vi.fn(),
  offersList: vi.fn(),
  experimentsList: vi.fn(),
  experimentsGet: vi.fn(),
  presentationsList: vi.fn(),
  stats: vi.fn(),
}));
const pathname = vi.hoisted(() => ({ value: '/admin/upsell' }));

vi.mock('./api', async (importOriginal) => {
  const original = await importOriginal<typeof import('./api')>();
  return {
    ...original,
    upsellApi: {
      ...original.upsellApi,
      settings: { ...original.upsellApi.settings, get: api.settingsGet },
      offers: { ...original.upsellApi.offers, list: api.offersList },
      experiments: { ...original.upsellApi.experiments, list: api.experimentsList, get: api.experimentsGet },
      presentations: { ...original.upsellApi.presentations, list: api.presentationsList },
      stats: api.stats,
    },
  };
});
vi.mock('next/navigation', () => ({ usePathname: () => pathname.value }));

const NOW = new Date('2026-12-10T12:00:00.000Z');
const DAY = 86_400_000;
const iso = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * DAY).toISOString();

const settings = (over: Partial<SettingsResult['settings']> = {}, serverSwitch: 'on' | 'off' = 'on'): SettingsResult => ({
  settings: { id: 'default', enabled: true, holdoutDefaultPct: 10, guardrailDropBp: 150, updatedAt: iso(5), updatedBy: 'adm_1', ...over } as SettingsResult['settings'],
  serverSwitch,
});

const offer = {
  id: 'uof_duo00001',
  key: 'duo-maman',
  name: 'Duo maman',
  type: 'extra_unit',
  status: 'active',
  lines: [{ sku: 'KIT-1', quantity: 1, unitPriceCents: 9900, unitPriceWithCodeCents: 5900, compareAtUnitPriceCents: null, compareAtSource: 'main_net' }],
  eligibility: {},
  crmLabel: 'Kit duo',
  maxPerOrder: 1,
} as unknown as OfferWire;

const presentation = {
  id: 'upr_a0000001',
  offerId: offer.id,
  name: 'Maman ou sœur',
  template: 'carte_case',
  status: 'published',
  version: 1,
  content: { fr: { titre: 'Un 2e kit' }, ar: { titre: 'كيت ثانٍ', _relu: true } },
} as unknown as PresentationWire;

const experiment = (over: Record<string, unknown> = {}): ExperimentWire =>
  ({
    id: 'uex_premier01',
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
    ...over,
  }) as unknown as ExperimentWire;

const arm = (id: string, key: string, isControl: boolean, over: Record<string, unknown> = {}) => ({
  id,
  experimentId: 'uex_premier01',
  key,
  label: key,
  isControl,
  presentationId: isControl ? null : presentation.id,
  baseWeightBp: 5000,
  weightBp: 5000,
  status: 'active',
  ...over,
});

const detail = (over: Record<string, unknown> = {}, log: unknown[] = [], arms = [arm('uar_temoin01', 'temoin', true), arm('uar_a0000001', 'a', false)]): ExperimentDetail =>
  ({ experiment: experiment(over), arms, log }) as unknown as ExperimentDetail;

const armStats = (armId: string, key: string, isControl: boolean, counts: { assigned: number; orders: number; ordersWithUpsell: number; revenueNetCents: number }) => ({
  armId,
  key,
  label: key,
  isControl,
  status: 'active',
  presentationId: isControl ? null : presentation.id,
  baseWeightBp: 5000,
  weightBp: 5000,
  exposed: 0,
  selected: 0,
  unselected: 0,
  upsellCents: 0,
  takeRate: null,
  revenuePerLeadCents: null,
  averageOrderCents: null,
  orderRate: null,
  viewRate: null,
  unselectRate: null,
  ...counts,
});

const stats = (control: Parameters<typeof armStats>[3], shown: Parameters<typeof armStats>[3]): StatsResult =>
  ({
    experimentId: 'uex_premier01',
    generatedAt: NOW.toISOString(),
    mature: true,
    arms: [armStats('uar_temoin01', 'temoin', true, control), armStats('uar_a0000001', 'a', false, shown)],
    total: {},
    exclusions: { forced: 0, immature: 0 },
  }) as unknown as StatsResult;

const EARLY = stats(
  { assigned: 310, orders: 120, ordersWithUpsell: 0, revenueNetCents: 1_196_600 },
  { assigned: 305, orders: 118, ordersWithUpsell: 14, revenueNetCents: 1_256_600 },
);
const MATURE = stats(
  { assigned: 620, orders: 240, ordersWithUpsell: 0, revenueNetCents: 2_393_200 },
  { assigned: 612, orders: 238, ordersWithUpsell: 31, revenueNetCents: 2_521_440 },
);

function serve(options: { offers?: OfferWire[]; experiments?: ExperimentWire[]; details?: Record<string, ExperimentDetail>; figures?: StatsResult; settingsResult?: SettingsResult } = {}) {
  const experiments = options.experiments ?? [];
  api.settingsGet.mockResolvedValue(options.settingsResult ?? settings());
  api.offersList.mockResolvedValue({ items: options.offers ?? [offer], total: (options.offers ?? [offer]).length });
  api.experimentsList.mockResolvedValue({ items: experiments, total: experiments.length });
  api.experimentsGet.mockImplementation(async (id: string) => {
    const found = options.details?.[id];
    if (!found) throw new Error('inconnue');
    return found;
  });
  api.presentationsList.mockResolvedValue({ items: [presentation], total: 1 });
  api.stats.mockResolvedValue(options.figures ?? EARLY);
}

const show = (props: Partial<Parameters<typeof Overview>[0]> = {}) => render(<Overview period="14" canWrite canPublish now={() => NOW} {...props} />);
const ready = () => waitFor(() => expect(screen.queryByTestId('upsell-overview-loading')).toBeNull());
const tile = (id: string) => screen.getByTestId(`upsell-tile-${id}`);
const text = (node: HTMLElement) => (node.textContent ?? '').replace(/ /gu, ' ');

beforeEach(() => {
  window.localStorage.clear();
  pathname.value = '/admin/upsell';
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Overview — états vides, coupé, chargement, erreur', () => {
  it('chargement, puis aucune offre : carte centrale et bouton « Commencer » vers la mise en place guidée', async () => {
    serve({ offers: [] });
    show();
    expect(screen.getByTestId('upsell-overview-loading')).toHaveTextContent('En cours…');
    await ready();
    const empty = screen.getByTestId('upsell-empty-offers');
    expect(empty).toHaveTextContent('Aucune offre pour l\'instant. La mise en place guidée crée la première en cinq étapes.');
    expect(within(empty).getByRole('link', { name: 'Commencer' })).toHaveAttribute('href', '/admin/upsell/setup');
    expect(screen.queryByTestId('upsell-tile-revenu')).toBeNull();
    expect(api.stats).not.toHaveBeenCalled();
  });

  it('sans le droit write : pas de bouton « Commencer », pas de lien de création', async () => {
    serve({ offers: [] });
    show({ canWrite: false, canPublish: false });
    await ready();
    expect(screen.queryByRole('link', { name: 'Commencer' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Réglages' })).toBeNull();
  });

  it('offre sans expérience en cours : tuiles en « — », message et lien de création', async () => {
    serve();
    show();
    await ready();
    for (const id of ['revenu', 'prise', 'commande', 'panier']) expect(text(tile(id))).toContain('—');
    const card = screen.getByTestId('upsell-empty-experiment');
    expect(card).toHaveTextContent('Aucune expérience en cours. Sans expérience, aucun encadré n\'est affiché.');
    expect(within(card).getByRole('link', { name: 'Nouvelle expérience' })).toHaveAttribute('href', '/admin/upsell/experiments');
    expect(screen.getByTestId('upsell-alerts')).toHaveTextContent('Rien à signaler.');
  });

  it('coupé dans les réglages : bandeau gris, le formulaire est identique à celui d\'avant', async () => {
    serve({ settingsResult: settings({ enabled: false }) });
    show();
    await ready();
    const banner = screen.getByTestId('upsell-service');
    expect(banner).toHaveAttribute('data-state', 'admin_off');
    expect(banner).toHaveTextContent('Coupé dans les réglages');
    expect(banner).toHaveTextContent('L\'upsell est coupé. Le formulaire est identique à celui d\'avant.');
    expect(banner.className).toContain('bg-stone-100');
    // Un seul endroit pour couper : un lien vers les réglages, aucun interrupteur ici.
    expect(within(banner).getByRole('link', { name: 'Réglages' })).toHaveAttribute('href', '/admin/upsell/settings');
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('coupé par le serveur : dit, même si l\'interrupteur de l\'admin est sur oui', async () => {
    serve({ settingsResult: settings({}, 'off') });
    show();
    await ready();
    expect(screen.getByTestId('upsell-service')).toHaveAttribute('data-state', 'server_off');
    expect(screen.getByTestId('upsell-service')).toHaveTextContent('Coupé par le serveur');
  });

  it('état illisible : message et « Réessayer » qui relance la lecture', async () => {
    serve();
    api.settingsGet.mockRejectedValueOnce(new Error('panne'));
    show();
    const error = await screen.findByTestId('upsell-overview-error');
    expect(error).toHaveTextContent('La liste n\'a pas pu être chargée.');
    fireEvent.click(within(error).getByRole('button', { name: 'Réessayer' }));
    await waitFor(() => expect(screen.getByTestId('upsell-service')).toHaveTextContent('En service'));
  });
});

describe('Overview — chiffres', () => {
  const running = { experiments: [experiment()], details: { uex_premier01: detail() } };

  it('chaque tuile écrit son dénominateur et sa période', async () => {
    serve(running);
    show();
    await ready();
    await waitFor(() => expect(text(tile('revenu'))).toContain('41,20 MAD'));

    // K02 : 1 256 600 / 305 fiches ; témoin 1 196 600 / 310.
    expect(text(tile('revenu'))).toContain('Fiches : 305');
    expect(text(tile('revenu'))).toContain('témoin 38,60 MAD · Fiches : 310');
    // K01 : 14 commandes avec 2e kit sur 118.
    expect(text(tile('prise'))).toContain('11,9 %');
    expect(text(tile('prise'))).toContain('14 sur 118 (Commandes)');
    // K04 : 118 commandes sur 305 fiches ; témoin 120 sur 310 ; seuil lu dans les réglages.
    expect(text(tile('commande'))).toContain('38,7 %');
    expect(text(tile('commande'))).toContain('118 sur 305 (Fiches)');
    expect(text(tile('commande'))).toContain('témoin 38,7 % · 120 sur 310');
    expect(text(tile('commande'))).toContain('Garde-fou : baisse tolérée du taux de commande : 1,5');
    // K03 : tous bras, hors livraison.
    expect(text(tile('panier'))).toContain('103,08 MAD');
    expect(text(tile('panier'))).toContain('Commandes : 238');
    expect(text(tile('panier'))).toContain('Hors livraison');

    for (const id of ['revenu', 'prise', 'commande', 'panier']) {
      expect(tile(id).querySelector('[data-denominator]'), id).not.toBeNull();
      expect(text(tile(id)), id).toContain('Période : 14 jours');
    }
    expect(api.stats).toHaveBeenCalledWith({ experiment: 'uex_premier01' });
    expect(api.stats).toHaveBeenCalledWith({ experiment: 'uex_premier01', from: new Date(NOW.getTime() - 14 * DAY).toISOString() });
  });

  it('avant les seuils : écart gris, « Trop tôt pour conclure », aucun gagnant ni bras en tête', async () => {
    serve(running);
    show();
    await ready();
    await waitFor(() => expect(screen.getAllByTestId('upsell-gap').length).toBe(2));
    for (const gap of screen.getAllByTestId('upsell-gap')) {
      expect(gap).toHaveTextContent('Trop tôt pour conclure');
      expect(gap.className).toContain('text-stone-500');
      expect(gap.className).not.toMatch(/green|emerald|red|rose/u);
    }
    expect(text(tile('revenu'))).toContain('+2,60 MAD · Trop tôt pour conclure');
    expect(screen.getByTestId('upsell-thresholds')).toHaveTextContent('Trop tôt pour conclure. Jour 5 sur 7 · plus petit bras : 305 fiches sur 400.');
    const page = text(screen.getByTestId('upsell-overview'));
    expect(page).not.toMatch(/gagnant|En tête|d'être le meilleur/iu);
    expect(screen.queryByTestId('upsell-alert-A-UPS-03')).toBeNull();
    expect(screen.queryByTestId('upsell-alert-A-UPS-02')).toBeNull();
    expect(page).not.toMatch(/[↑↓▲▼]/u);
  });

  it('seuils atteints : l\'écart reste gris et sans verdict ; la page n\'annonce toujours aucun gagnant', async () => {
    serve({ experiments: [experiment({ startedAt: iso(9) })], details: { uex_premier01: detail({ startedAt: iso(9) }) }, figures: MATURE });
    show({ period: 'all' });
    await ready();
    await waitFor(() => expect(screen.getAllByTestId('upsell-gap').length).toBe(2));
    for (const gap of screen.getAllByTestId('upsell-gap')) expect(gap).not.toHaveTextContent('Trop tôt pour conclure');
    expect(screen.queryByTestId('upsell-thresholds')).toBeNull();
    expect(text(screen.getByTestId('upsell-overview'))).not.toMatch(/gagnant|En tête/iu);
    // Période « depuis le début » : une seule lecture des chiffres.
    expect(api.stats).toHaveBeenCalledTimes(1);
  });

  describe('chiffres du moteur (CO-34, CO-37)', () => {
    const engineArm = (over: Record<string, unknown> = {}) => ({
      matureLeads: 612,
      probBest: null,
      expectedLossMad: null,
      expectedLossPct: null,
      meanMad: null,
      gapMad: null,
      gapInterval95Mad: null,
      guardrail: 'ok',
      orderRateDropProbability: null,
      orderRateDeltaPoints: null,
      ...over,
    });
    const engine = (over: Record<string, unknown> = {}) => ({
      generatedAt: NOW.toISOString(),
      seed: 1,
      draws: 10000,
      daysElapsed: 9,
      thresholdsMet: true,
      earliestDecisionAt: null,
      smallestArmLeads: 612,
      blockers: ['auto_switch_off'],
      leaderArmId: 'uar_a0000001',
      readyArmId: 'uar_a0000001',
      guardrailBlocksLeader: false,
      guardrailDropBp: 150,
      guardrailMinPerArm: 400,
      probBestMin: 0.95,
      srm: null,
      alerts: [],
      arms: {
        uar_temoin01: engineArm({ matureLeads: 620, probBest: 0.03, guardrail: 'reference' }),
        uar_a0000001: engineArm({ probBest: 0.97, gapMad: 2.6, gapInterval95Mad: [0.4, 4.9], orderRateDropProbability: 0.12 }),
      },
      ...over,
    });
    const mature = (engineValue: unknown) => ({ ...MATURE, engine: engineValue }) as unknown as StatsResult;
    const nine = { experiments: [experiment({ startedAt: iso(9) })], details: { uex_premier01: detail({ startedAt: iso(9) }) } };

    it('seuils atteints : bras en tête, probabilité, écart au témoin et intervalle à 95 % — lus sur le moteur ; toujours aucun gagnant annoncé', async () => {
      serve({ ...nine, figures: mature(engine()) });
      show({ period: 'all' });
      await ready();
      const leader = await screen.findByTestId('upsell-leader');
      expect(text(leader)).toContain('En tête : a · 97 % d\'être le meilleur');
      expect(text(screen.getByTestId('upsell-leader-gap'))).toBe('Écart au témoin : +2,60 MAD par fiche. Intervalle à 95 % : de +0,40 à +4,90.');
      expect(text(screen.getByTestId('upsell-current-experiment'))).not.toMatch(/gagnant/iu);
    });

    it('A-UPS-03 s\'ouvre : conditions remplies, bascule automatique désactivée — la décision revient à l\'admin', async () => {
      serve({ ...nine, figures: mature(engine()) });
      show({ period: 'all' });
      await ready();
      const alert = await screen.findByTestId('upsell-alert-A-UPS-03');
      expect(text(alert)).toContain('Le bras a remplit les conditions pour être déclaré gagnant. La bascule automatique est désactivée : la décision vous revient.');
      expect(within(alert).getByRole('link', { name: 'Ouvrir' })).toHaveAttribute('href', '/admin/upsell/experiments/uex_premier01');
    });

    it('A-UPS-07 suit le contrôle du moment (blocage srm) ; A-UPS-03 ne s\'ouvre pas tant qu\'un autre blocage tient', async () => {
      serve({ ...nine, figures: mature(engine({ blockers: ['srm', 'auto_switch_off'] })) });
      show({ period: 'all' });
      await ready();
      expect(await screen.findByTestId('upsell-alert-A-UPS-07')).toHaveTextContent('Action requise');
      expect(screen.queryByTestId('upsell-alert-A-UPS-03')).toBeNull();
    });

    it('A-UPS-09 : seuils atteints depuis 7 jours sans qu\'un bras se détache', async () => {
      const long = { experiments: [experiment({ startedAt: iso(15) })], details: { uex_premier01: detail({ startedAt: iso(15) }) } };
      serve({ ...long, figures: mature(engine({ blockers: ['certainty', 'auto_switch_off'], readyArmId: null })) });
      show({ period: 'all' });
      await ready();
      expect(await screen.findByTestId('upsell-alert-A-UPS-09')).toHaveTextContent('a atteint ses seuils depuis 7 jours');
    });

    it('le moteur dit « seuils non atteints » (fiches mûres insuffisantes) : pas de bras en tête, même si les comptes bruts passent', async () => {
      serve({ ...nine, figures: mature(engine({ thresholdsMet: false, blockers: ['min_per_arm:a'], readyArmId: null })) });
      show({ period: 'all' });
      await ready();
      await waitFor(() => expect(screen.getAllByTestId('upsell-gap').length).toBe(2));
      expect(screen.queryByTestId('upsell-leader')).toBeNull();
      expect(screen.queryByTestId('upsell-alert-A-UPS-03')).toBeNull();
    });

    it('avant les seuils, le moteur peut nommer un bras : la page ne l\'affiche pas (BO-09)', async () => {
      serve({ ...running, figures: { ...EARLY, engine: engine({ thresholdsMet: false, blockers: ['min_days', 'min_per_arm:a'], readyArmId: null }) } as unknown as StatsResult });
      show();
      await ready();
      await waitFor(() => expect(screen.getAllByTestId('upsell-gap').length).toBe(2));
      expect(screen.queryByTestId('upsell-leader')).toBeNull();
      expect(text(screen.getByTestId('upsell-overview'))).not.toMatch(/En tête|d'être le meilleur/iu);
    });

    it('moteur absent (calcul en échec, engine nul) : la page est celle d\'avant, sans bras en tête', async () => {
      serve({ ...nine, figures: mature(null) });
      show({ period: 'all' });
      await ready();
      await waitFor(() => expect(screen.getAllByTestId('upsell-gap').length).toBe(2));
      expect(screen.queryByTestId('upsell-leader')).toBeNull();
    });
  });

  it('moins de 24 h : comptes affichés, écarts masqués, « Premiers chiffres demain. »', async () => {
    serve({ experiments: [experiment({ startedAt: iso(0.5) })], details: { uex_premier01: detail({ startedAt: iso(0.5) }) } });
    show();
    await ready();
    await waitFor(() => expect(text(tile('revenu'))).toContain('Premiers chiffres demain.'));
    expect(text(tile('revenu'))).toContain('Fiches : 305');
    expect(screen.queryAllByTestId('upsell-gap')).toHaveLength(0);
  });

  it('chiffres en échec : « Chiffres indisponibles » + « Réessayer » dans les tuiles, le reste de la page reste utilisable', async () => {
    serve(running);
    api.stats.mockReset();
    api.stats.mockRejectedValueOnce(new Error('panne')).mockResolvedValue(EARLY);
    show();
    await ready();
    await waitFor(() => expect(screen.getAllByTestId('upsell-figures-error')).toHaveLength(4));
    expect(tile('revenu')).toHaveTextContent('Chiffres indisponibles');
    expect(screen.getByTestId('upsell-current-experiment')).toHaveTextContent('Premier test duo · Parts fixes · jour 5');
    expect(screen.getByRole('link', { name: 'Ouvrir l\'expérience' })).toHaveAttribute('href', '/admin/upsell/experiments/uex_premier01');
    fireEvent.click(within(tile('revenu')).getByRole('button', { name: 'Réessayer' }));
    await waitFor(() => expect(text(tile('revenu'))).toContain('41,20 MAD'));
  });

  it('période : liens dans l\'URL, la période choisie est marquée', async () => {
    serve();
    show({ period: '30' });
    await ready();
    const periods = within(screen.getByTestId('upsell-period'));
    expect(periods.getByRole('link', { name: '30 jours' })).toHaveAttribute('aria-current', 'true');
    expect(periods.getByRole('link', { name: '7 jours' })).toHaveAttribute('href', '/admin/upsell?period=7');
    expect(periods.getByRole('link', { name: 'Depuis le début' })).toHaveAttribute('href', '/admin/upsell?period=all');
    expect(parseUpsellOverviewPeriod('30')).toBe('30');
    expect(parseUpsellOverviewPeriod('999')).toBe('14');
    expect(parseUpsellOverviewPeriod(undefined)).toBe('14');
  });
});

describe('Overview — alertes et décisions', () => {
  const pausedLog = [
    { id: 'udl_2', experimentId: 'uex_premier01', at: iso(0.1), kind: 'pause_arm', detail: { arm: 'uar_a0000001' }, actor: 'system:tick' },
    { id: 'udl_1', experimentId: 'uex_premier01', at: iso(9), kind: 'manual', detail: { type: 'start' }, actor: 'adm_1' },
  ];
  const paused = detail({ startedAt: iso(9) }, pausedLog, [arm('uar_temoin01', 'temoin', true), arm('uar_a0000001', 'a', false, { status: 'paused', weightBp: 0 })]);

  it('bras mis en pause par le garde-fou : alerte « À savoir » avec son signe, son code, ses chiffres et un lien vers l\'expérience', async () => {
    serve({ experiments: [experiment({ startedAt: iso(9) })], details: { uex_premier01: paused }, figures: MATURE });
    show();
    await ready();
    const alert = await screen.findByTestId('upsell-alert-A-UPS-01');
    expect(alert).toHaveTextContent('▲ À savoir · A-UPS-01 · Le bras a a été mis en pause le');
    expect(text(alert)).toContain('Son taux de commande est de 38,9 %, contre 38,7 % pour le témoin (+0,2 points ; seuil 1,5)');
    expect(alert.className).toContain('bg-amber-50');
    expect(within(alert).getByRole('link', { name: 'Ouvrir' })).toHaveAttribute('href', '/admin/upsell/experiments/uex_premier01');
    await waitFor(() => expect(text(tile('commande'))).toContain('Franchi'));
  });

  it('dernières décisions : cinq au plus, la plus récente d\'abord, « Système » pour la tâche planifiée', async () => {
    serve({ experiments: [experiment({ startedAt: iso(9) })], details: { uex_premier01: paused }, figures: MATURE });
    show();
    await ready();
    const lines = within(screen.getByTestId('upsell-decisions')).getAllByRole('listitem');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toHaveTextContent('Bras mis en pause');
    expect(lines[0]).toHaveTextContent('Système');
    expect(lines[1]).toHaveTextContent('Action manuelle');
  });

  it('rupture d\'une offre servie : alerte « Action requise » seulement si la page a lu le stock', async () => {
    const options = { experiments: [experiment()], details: { uex_premier01: detail() } };
    serve(options);
    const { unmount } = show({ stock: null });
    await ready();
    expect(screen.queryByTestId('upsell-alert-A-UPS-05')).toBeNull();
    unmount();

    serve(options);
    show({ stock: { 'KIT-1': { available: 1, reserved: 0, sellWhenOut: false } } });
    await ready();
    const alert = await screen.findByTestId('upsell-alert-A-UPS-05');
    expect(alert).toHaveTextContent('✕ Action requise · A-UPS-05 · Le produit de l\'offre Duo maman est en rupture.');
    expect(alert.className).toContain('bg-rose-50');
    expect(within(alert).getByRole('link', { name: 'Ouvrir' })).toHaveAttribute('href', '/admin/upsell/offers/uof_duo00001');
  });

  it('depuis la dernière visite : décisions du système et alertes datées après la date rangée dans le navigateur', async () => {
    window.localStorage.setItem('upsell.vue.derniere_visite', iso(3));
    serve({ experiments: [experiment({ startedAt: iso(9) })], details: { uex_premier01: paused }, figures: MATURE });
    show();
    await ready();
    const recap = await screen.findByTestId('upsell-since-visit');
    expect(recap).toHaveTextContent('1 décisions du système, 1 alertes.');
    expect(window.localStorage.getItem('upsell.vue.derniere_visite')).toBe(NOW.toISOString());
  });

  it('upsellAlertText : une valeur inconnue s\'écrit « — », jamais une variable brute', () => {
    const sentence = upsellAlertText(
      { code: 'A-UPS-02', severity: 'notice', send: true, at: null, experimentId: 'uex_1', armId: 'uar_1', offerId: null, presentationId: null, values: { arm: 'a' } },
      150,
    );
    expect(sentence).toContain('Le bras a a été déclaré gagnant le —');
    expect(sentence).not.toMatch(/\{[a-z_]+\}/u);
  });

  it('buildOverviewAlertsState : sans stock lu, aucune offre n\'est jugée ; le service coupé est transmis', () => {
    const state = buildOverviewAlertsState(
      { settings: settings({ enabled: false }), offers: [offer], experiments: [], current: null, completed: null, presentations: [presentation] },
      null,
      null,
    );
    expect(state.service).toBe('settings_off');
    expect(state.offers).toEqual([]);
    expect(state.experiments).toEqual([]);
  });
});

describe('Overview — forme', () => {
  it('style de la coquille : stone, aucune classe de la palette de CouponsManager', async () => {
    serve({ experiments: [experiment()], details: { uex_premier01: detail() } });
    const { container } = show();
    await ready();
    await waitFor(() => expect(text(tile('revenu'))).toContain('41,20 MAD'));
    const classes = [...container.querySelectorAll('[class]')].map((node) => node.getAttribute('class') ?? '').join(' ');
    expect(classes).toMatch(/border-stone-200/u);
    expect(classes).toMatch(/bg-stone-900/u);
    expect(classes).not.toMatch(/encre|sauge|ivoire|sable|grenat|rose-poudre|or-poudre/u);
  });

  it('aucune violation axe', async () => {
    serve({ experiments: [experiment()], details: { uex_premier01: detail() } });
    const { container } = show();
    await ready();
    await waitFor(() => expect(text(tile('revenu'))).toContain('41,20 MAD'));
    await expectNoAxeViolations(container);
  });
});

describe('UpsellTabs — barre d\'onglets', () => {
  it('cinq onglets dans l\'ordre, l\'onglet du chemin souligné (border-stone-900)', () => {
    pathname.value = '/admin/upsell/offers/uof_1';
    render(<UpsellTabs canWrite highlightSetup />);
    const tabs = within(screen.getByRole('navigation', { name: 'Upsell' })).getAllByRole('link');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Vue d\'ensemble', 'Offres', 'Présentations', 'Expériences', 'Réglages']);
    const current = tabs.filter((tab) => tab.getAttribute('aria-current') === 'page');
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveTextContent('Offres');
    expect(current[0]?.className).toContain('border-stone-900');
  });

  it('« Mise en place guidée » : bouton plein tant qu\'aucune expérience n\'a été lancée, lien discret ensuite, absent sans write', () => {
    const { unmount } = render(<UpsellTabs canWrite highlightSetup />);
    expect(screen.getByTestId('upsell-setup-link')).toHaveAttribute('href', '/admin/upsell/setup');
    expect(screen.getByTestId('upsell-setup-link').className).toContain('bg-stone-900');
    unmount();
    const second = render(<UpsellTabs canWrite highlightSetup={false} />);
    expect(screen.getByTestId('upsell-setup-link').className).not.toContain('bg-stone-900');
    second.unmount();
    render(<UpsellTabs canWrite={false} highlightSetup />);
    expect(screen.queryByTestId('upsell-setup-link')).toBeNull();
  });

  it('upsellTabOf : vue d\'ensemble seulement à la racine ; aucun onglet pour la mise en place guidée', () => {
    expect(upsellTabOf('/admin/upsell')).toBe('vue');
    expect(upsellTabOf('/admin/upsell/')).toBe('vue');
    expect(upsellTabOf('/admin/upsell/experiments/uex_1')).toBe('experiences');
    expect(upsellTabOf('/admin/upsell/settings')).toBe('reglages');
    expect(upsellTabOf('/admin/upsell/setup')).toBeNull();
    expect(upsellTabOf(null)).toBeNull();
  });
});
