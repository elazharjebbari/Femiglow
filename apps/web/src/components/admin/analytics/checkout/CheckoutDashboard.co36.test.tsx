/**
 * CO-36 — onglet Checkout de l'analytique : « service coupé = rien ne change ».
 *
 * Service coupé ET aucune donnée d'upsell : `getCheckoutData` ne rend pas de
 * bloc `upsell` (voir `checkout.test.ts`) et le tableau de bord rend alors
 * l'arbre du commit de production `b51660cb`, nœud pour nœud. La référence de
 * `reference-b51660cb/` a été relevée en rendant le composant de
 * `git show b51660cb:<chemin>` avec les mêmes données que ce fichier.
 * Dès qu'un bloc `upsell` arrive, les tuiles et les deux marches s'affichent.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AnalyticsFilters } from '@/lib/analytics/filters';
import type { CheckoutData } from '@/lib/analytics/queries/checkout';

import { CheckoutDashboard } from './CheckoutDashboard';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams('period=7d&device=all&traffic=all'),
  usePathname: () => '/admin/analytics/checkout',
}));

const REFERENCE_DIR = join(dirname(fileURLToPath(import.meta.url)), 'reference-b51660cb');
const reference = (name: string): string => readFileSync(join(REFERENCE_DIR, name), 'utf8');

const F7D: AnalyticsFilters = { period: '7d', device: 'all', traffic: 'all' };

const DATA: CheckoutData = {
  range: { from: '2026-12-01T00:00:00.000Z', to: '2026-12-08T00:00:00.000Z' },
  totals: { viewCart: 400, beginCheckout: 320, submissions: 120, abandons: 200, serverFallbackPurchases: 4 },
  steps: [
    { stage: 'view_cart', sessions: 400, progressionFromPrevious: null, dropoffToNext: 0.2 },
    { stage: 'begin_checkout', sessions: 320, progressionFromPrevious: 0.8, dropoffToNext: 0.34375 },
    { stage: 'add_shipping', sessions: 210, progressionFromPrevious: 0.65625, dropoffToNext: 0.2857 },
    { stage: 'add_payment', sessions: 150, progressionFromPrevious: 0.7143, dropoffToNext: 0.1733 },
    { stage: 'submit', sessions: 124, progressionFromPrevious: 0.8267, dropoffToNext: 0.0323 },
    { stage: 'purchase', sessions: 120, progressionFromPrevious: 0.9677, dropoffToNext: null },
  ],
  timeToSubmit: {
    buckets: [
      { fromSeconds: 0, toSeconds: 50, sessions: 30 },
      { fromSeconds: 50, toSeconds: 100, sessions: 22 },
    ],
    p25: 31,
    p50: 48,
    p75: 90,
    p95: 240,
    sampleSize: 52,
  },
  topErrors: [{ fieldId: 'phone', errorCode: 'invalid_phone', occurrences: 14, affectedSessions: 11 }],
  topAbandonedFields: [{ lastField: 'city', abandons: 30 }],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('CheckoutDashboard — service coupé et aucune donnée d\'upsell (CO-36)', () => {
  it('sans bloc upsell : l\'arbre de b51660cb, aucun appel réseau', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { container } = render(<CheckoutDashboard initialFilters={F7D} initialData={DATA} />);
    expect(container.innerHTML).toBe(reference('tableau-de-bord.html'));
    expect(container.innerHTML).not.toMatch(/upsell/iu);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('CheckoutDashboard — service en marche ou donnée d\'upsell présente', () => {
  const upsell: NonNullable<CheckoutData['upsell']> = {
    step2Views: 300,
    viewed: 240,
    selected: 60,
    purchasesWithUpsell: 30,
    avgBasketNetCents: 13850,
    unitsPerOrder: 1.25,
    ordersInDb: 120,
    ordersWithUpsellInDb: 30,
    inService: true,
  };

  it('avec le bloc : deux tuiles et deux marches de plus, le reste de l\'écran inchangé', () => {
    const { container } = render(<CheckoutDashboard initialFilters={F7D} initialData={{ ...DATA, upsell }} canReadUpsell={false} />);
    const block = container.querySelector('[data-testid="checkout-upsell"]');
    expect(block).not.toBeNull();
    expect(container.querySelector('[data-testid="checkout-upsell-basket"]')?.textContent).toContain('138,50');
    expect(container.querySelector('[data-testid="checkout-upsell-step-upsell_view"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="checkout-upsell-step-upsell_select"]')).not.toBeNull();
    block?.remove();
    expect(container.innerHTML).toBe(reference('tableau-de-bord.html'));
  });

  it('le droit upsell:read vient de la page : lien vers l\'atelier affiché ou non, sans interroger le serveur (CO-33)', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const allowed = render(<CheckoutDashboard initialFilters={F7D} initialData={{ ...DATA, upsell }} canReadUpsell />);
    expect(allowed.container.querySelector('[data-testid="checkout-upsell-link"]')).not.toBeNull();
    allowed.unmount();
    const refused = render(<CheckoutDashboard initialFilters={F7D} initialData={{ ...DATA, upsell }} canReadUpsell={false} />);
    expect(refused.container.querySelector('[data-testid="checkout-upsell-link"]')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
