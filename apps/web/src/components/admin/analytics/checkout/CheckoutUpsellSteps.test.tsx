/**
 * UPS-053 — CheckoutUpsellSteps : tuiles, marches en dérivation, ligne des
 * commandes avec 2e kit, lien vers l'atelier réservé à `upsell: read`.
 * Critères (taches.yaml) : sans donnée d'upsell l'écran est celui d'avant ;
 * `CHECKOUT_STAGES` n'est pas modifié ; les liens vers l'atelier ne
 * s'affichent qu'avec `upsell:read`.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AnalyticsFilters } from '@/lib/analytics/filters';
import type { CheckoutData, CheckoutUpsellBlock } from '@/lib/analytics/queries/checkout';

import { upsellText } from '../../upsell/texts';
import { CheckoutDashboard } from './CheckoutDashboard';
import { CheckoutUpsellSteps } from './CheckoutUpsellSteps';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams('period=7d&device=all&traffic=all'),
  usePathname: () => '/admin/analytics/checkout',
}));

const BLOCK: CheckoutUpsellBlock = {
  step2Views: 200,
  viewed: 124,
  selected: 11,
  purchasesWithUpsell: 9,
  avgBasketNetCents: 13850,
  unitsPerOrder: 1.114,
  ordersInDb: 412,
  ordersWithUpsellInDb: 47,
  inService: true,
};
const QUIET: CheckoutUpsellBlock = {
  step2Views: 0,
  viewed: 0,
  selected: 0,
  purchasesWithUpsell: 0,
  avgBasketNetCents: 9900,
  unitsPerOrder: 1,
  ordersInDb: 30,
  ordersWithUpsellInDb: 0,
  inService: false,
};

const text = (node: HTMLElement): string => (node.textContent ?? '').replace(/[  ]/gu, ' ');

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('CheckoutUpsellSteps', () => {
  it('sans bloc upsell : rien n\'est rendu, aucun appel', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { container } = render(<CheckoutUpsellSteps />);
    expect(container).toBeEmptyDOMElement();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('tuiles : panier moyen hors livraison en MAD et unités par commande, à deux décimales', () => {
    render(<CheckoutUpsellSteps upsell={BLOCK} canReadUpsell={false} />);
    const basket = screen.getByTestId('checkout-upsell-basket');
    expect(within(basket).getByText(upsellText('upsell.analytique.tuile.panier'))).toBeInTheDocument();
    expect(text(basket)).toContain('138,50');
    expect(text(basket)).toContain('MAD');
    expect(text(basket)).not.toContain('DH');
    const units = screen.getByTestId('checkout-upsell-units');
    expect(within(units).getByText(upsellText('upsell.analytique.tuile.unites'))).toBeInTheDocument();
    expect(text(units)).toContain('1,11');
    expect(screen.getByText(/Les filtres appareil et trafic ne s'appliquent pas/u)).toBeInTheDocument();
  });

  it('marches en dérivation : « vu » rapporté à l\'entrée de l\'étape 2, « coché » rapporté aux vues', () => {
    render(<CheckoutUpsellSteps upsell={BLOCK} canReadUpsell={false} />);
    const viewed = screen.getByTestId('checkout-upsell-step-upsell_view');
    expect(text(viewed)).toContain(upsellText('upsell.analytique.marche.vu'));
    expect(text(viewed)).toContain('124');
    expect(text(viewed)).toContain('62 %');
    const selected = screen.getByTestId('checkout-upsell-step-upsell_select');
    expect(text(selected)).toContain(upsellText('upsell.analytique.marche.coche'));
    expect(text(selected)).toContain('11');
    expect(text(selected)).toContain('9 %');
    expect(screen.getByText(upsellText('upsell.analytique.avertissement'))).toBeInTheDocument();
    expect(screen.getByText(/témoin compris au dénominateur/u)).toBeInTheDocument();
    expect(screen.queryByTestId('checkout-upsell-empty')).not.toBeInTheDocument();
  });

  it('ligne « Commandes avec 2e kit » : nombre, total et part', () => {
    render(<CheckoutUpsellSteps upsell={BLOCK} canReadUpsell={false} />);
    expect(text(screen.getByTestId('checkout-upsell-orders'))).toBe('Commandes avec 2e kit : 47 sur 412 (11,4 %)');
  });

  it('upsell jamais en service sur la période : les tuiles restent, ni dérivation ni ligne ni lien', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<CheckoutUpsellSteps upsell={QUIET} />);
    expect(text(screen.getByTestId('checkout-upsell-basket'))).toContain('99,00');
    expect(text(screen.getByTestId('checkout-upsell-units'))).toContain('1,00');
    expect(screen.queryByTestId('checkout-upsell-branch')).not.toBeInTheDocument();
    expect(screen.queryByTestId('checkout-upsell-orders')).not.toBeInTheDocument();
    expect(screen.queryByTestId('checkout-upsell-link')).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('upsell en service, aucun événement : marches à 0 et renvoi vers les chiffres en base', () => {
    render(<CheckoutUpsellSteps upsell={{ ...QUIET, step2Views: 40, inService: true }} canReadUpsell={false} />);
    expect(text(screen.getByTestId('checkout-upsell-step-upsell_view'))).toContain('0');
    expect(screen.getByTestId('checkout-upsell-empty')).toHaveTextContent(upsellText('upsell.analytique.vide'));
  });

  it('base muette : les deux tuiles affichent « — », la ligne des commandes disparaît, les marches restent', () => {
    render(
      <CheckoutUpsellSteps
        upsell={{ ...BLOCK, avgBasketNetCents: null, unitsPerOrder: null, ordersInDb: null, ordersWithUpsellInDb: null }}
        canReadUpsell={false}
      />,
    );
    expect(text(screen.getByTestId('checkout-upsell-basket'))).toContain('—');
    expect(text(screen.getByTestId('checkout-upsell-basket'))).not.toContain('MAD');
    expect(text(screen.getByTestId('checkout-upsell-units'))).toContain('—');
    expect(screen.queryByTestId('checkout-upsell-orders')).not.toBeInTheDocument();
    expect(screen.getByTestId('checkout-upsell-step-upsell_view')).toBeInTheDocument();
  });

  it('aucune session à l\'étape 2 : pas de pourcentage inventé', () => {
    render(<CheckoutUpsellSteps upsell={{ ...BLOCK, step2Views: 0, viewed: 0, selected: 3 }} canReadUpsell={false} />);
    expect(text(screen.getByTestId('checkout-upsell-step-upsell_view'))).not.toContain('%');
    expect(text(screen.getByTestId('checkout-upsell-step-upsell_select'))).not.toContain('%');
  });
});

describe('CheckoutUpsellSteps — lien vers l\'atelier (upsell:read)', () => {
  it('droit dit par la page : lien affiché sans appel ; refusé : pas de lien', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { unmount } = render(<CheckoutUpsellSteps upsell={BLOCK} canReadUpsell />);
    const link = screen.getByTestId('checkout-upsell-link');
    expect(link).toHaveAttribute('href', '/admin/upsell');
    expect(link).toHaveTextContent(upsellText('upsell.analytique.lien'));
    unmount();
    render(<CheckoutUpsellSteps upsell={BLOCK} canReadUpsell={false} />);
    expect(screen.queryByTestId('checkout-upsell-link')).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('droit non dit : demandé au serveur — 200, le lien apparaît', async () => {
    const fetchMock = vi.fn(async (_url: string) => jsonResponse(200, { settings: {} }));
    vi.stubGlobal('fetch', fetchMock);
    render(<CheckoutUpsellSteps upsell={BLOCK} />);
    expect(screen.queryByTestId('checkout-upsell-link')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('checkout-upsell-link')).toBeInTheDocument());
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/api/admin/upsell/settings');
  });

  it('droit non dit : 403 upsell_forbidden, ou panne — pas de lien, pas d\'erreur à l\'écran', async () => {
    const fetchMock = vi.fn(async (_url: string) => jsonResponse(403, { error: { code: 'upsell_forbidden', message: 'non' } }));
    vi.stubGlobal('fetch', fetchMock);
    const { unmount } = render(<CheckoutUpsellSteps upsell={BLOCK} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.queryByTestId('checkout-upsell-link')).not.toBeInTheDocument();
    expect(screen.getByTestId('checkout-upsell-branch')).toBeInTheDocument();
    unmount();

    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('réseau'))));
    render(<CheckoutUpsellSteps upsell={BLOCK} />);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.queryByTestId('checkout-upsell-link')).not.toBeInTheDocument();
  });
});

describe('CheckoutDashboard — avec et sans bloc upsell', () => {
  const F7D: AnalyticsFilters = { period: '7d', device: 'all', traffic: 'all' };
  const data = (upsell?: CheckoutUpsellBlock): CheckoutData => ({
    range: { from: '2026-12-01T00:00:00.000Z', to: '2026-12-08T00:00:00.000Z' },
    totals: { viewCart: 0, beginCheckout: 145, submissions: 89, abandons: 12, serverFallbackPurchases: 0 },
    steps: [
      { stage: 'view_cart', sessions: 10, progressionFromPrevious: null, dropoffToNext: 0 },
      { stage: 'begin_checkout', sessions: 145, progressionFromPrevious: 14.5, dropoffToNext: 0.1 },
      { stage: 'add_shipping', sessions: 130, progressionFromPrevious: 0.9, dropoffToNext: 1 },
      { stage: 'add_payment', sessions: 0, progressionFromPrevious: 0, dropoffToNext: null },
      { stage: 'submit', sessions: 89, progressionFromPrevious: null, dropoffToNext: 0 },
      { stage: 'purchase', sessions: 89, progressionFromPrevious: 1, dropoffToNext: null },
    ],
    timeToSubmit: { buckets: [], p25: null, p50: null, p75: null, p95: null, sampleSize: 0 },
    topErrors: [],
    topAbandonedFields: [],
    ...(upsell ? { upsell } : {}),
  });

  it('sans bloc upsell : l\'écran est celui d\'avant — même HTML qu\'avec le composant retiré', () => {
    vi.stubGlobal('fetch', vi.fn());
    const { container } = render(<CheckoutDashboard initialFilters={F7D} initialData={data()} />);
    expect(container.querySelector('[data-testid="checkout-upsell"]')).toBeNull();
    const dashboard = screen.getByTestId('checkout-dashboard');
    // Les blocs d'avant, dans l'ordre, et rien d'autre au premier niveau.
    expect([...dashboard.children].map((child) => child.getAttribute('data-testid') ?? child.className)).toEqual([
      'checkout-kpi-grid',
      'grid gap-6 lg:grid-cols-2',
      'grid gap-6 lg:grid-cols-2',
    ]);
    expect(screen.getAllByTestId('kpi-card')).toHaveLength(4);
  });

  it('avec le bloc : les quatre tuiles et les six marches d\'avant sont intactes, l\'ajout vient après les tuiles', () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(403, { error: { code: 'upsell_forbidden', message: 'non' } })));
    render(<CheckoutDashboard initialFilters={F7D} initialData={data(BLOCK)} />);
    expect(screen.getAllByTestId('kpi-card')).toHaveLength(4);
    for (const stage of ['view_cart', 'begin_checkout', 'add_shipping', 'add_payment', 'submit', 'purchase']) {
      expect(screen.getByTestId(`checkout-step-${stage}`)).toBeInTheDocument();
    }
    // Les marches de l'encadré ne sont pas dans la liste de l'entonnoir.
    const funnel = screen.getByTestId('checkout-funnel-stepper');
    expect(within(funnel).queryByText(upsellText('upsell.analytique.marche.vu'))).not.toBeInTheDocument();
    expect(funnel.querySelectorAll('li')).toHaveLength(6);
    const dashboard = screen.getByTestId('checkout-dashboard');
    expect(dashboard.children[1]).toBe(screen.getByTestId('checkout-upsell'));
  });
});
