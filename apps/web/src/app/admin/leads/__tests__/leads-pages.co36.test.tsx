/**
 * CO-36 — écrans des leads : « service coupé = rien ne change ».
 *
 * 1. Service coupé ET aucune donnée d'upsell (`listLeads` rend
 *    `upsellVisible: false`, `getLeadById` rend `upsell: null`) : la liste et la
 *    fiche rendent l'arbre du commit de production `b51660cb`, nœud pour nœud.
 *    Les références de `reference-b51660cb/` ont été relevées en rendant les
 *    pages de `git show b51660cb:<chemin>` avec les mêmes doublures et les
 *    mêmes données que ce fichier ; elles ne se régénèrent pas à la main.
 * 2. Dès que le service est en marche ou qu'une donnée existe : colonne
 *    « Panier », filtre « Upsell », pastilles, bloc de la fiche.
 *
 * `listLeads` et `getLeadById` sont doublés : ce que la page FAIT de leur
 * réponse est jugé ici ; le calcul de `upsellVisible` l'est dans
 * `src/lib/db/queries/leads.test.ts`.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Lead, LeadEvent, Order, OrderItem } from '@/lib/db/types';
import type { LeadBasket, LeadListResult, LeadUpsellDetail } from '@/lib/db/queries/leads';

const mocks = vi.hoisted(() => {
  process.env.TZ = 'UTC';
  return {
    listLeads: vi.fn(),
    getLeadById: vi.fn(),
    listLeadEvents: vi.fn(),
    canUpsell: vi.fn(),
    requireUpsell: vi.fn(),
  };
});

vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: async () => ({ email: 'admin@example.test' }) }));
vi.mock('@/components/admin/AdminShell', () => ({
  AdminShell: ({ children, active }: { children: ReactNode; active?: string }) => <div data-shell={active}>{children}</div>,
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('@/lib/db/queries/leads', async () => {
  const actual = await vi.importActual<typeof import('@/lib/db/queries/leads')>('@/lib/db/queries/leads');
  return { ...actual, listLeads: mocks.listLeads, getLeadById: mocks.getLeadById };
});
vi.mock('@/lib/db/queries/lead-events', () => ({ listLeadEvents: mocks.listLeadEvents }));
vi.mock('@/lib/upsell/admin/guard', () => ({ canUpsell: mocks.canUpsell, requireUpsell: mocks.requireUpsell }));

import { sourceOf } from '@/lib/db/queries/leads';

import AdminLeadsPage from '../page';
import AdminLeadDetailPage from '../[id]/page';

const REFERENCE_DIR = join(dirname(fileURLToPath(import.meta.url)), 'reference-b51660cb');
const reference = (name: string): string => readFileSync(join(REFERENCE_DIR, name), 'utf8');

const html = async (element: Promise<ReactElement>): Promise<string> => renderToStaticMarkup(await element);

const AT = new Date('2026-12-08T12:00:00.000Z');

function lead(id: string, overrides: Partial<Lead> = {}): Lead {
  return {
    id,
    email: null,
    phone: '+212600000001',
    name: 'Salma',
    city: 'Casablanca',
    country: 'MA',
    addressLine1: '12 rue des Orangers',
    addressLine2: null,
    status: 'new',
    source: 'wizard:kit',
    consentMarketing: false,
    createdAt: AT,
    updatedAt: AT,
    chatSessionId: null,
    journeyStage: 'address',
    gclid: null,
    utm: { utm_source: 'facebook', utm_campaign: 'duo' },
    referrer: 'https://l.facebook.com/',
    dataPct: 60,
    webhookSummary: 'step2_sent',
    ...overrides,
  };
}

const LEADS: Lead[] = [
  lead('cl_commande', { status: 'converted', journeyStage: 'purchased', dataPct: 100, webhookSummary: 'sent' }),
  lead('cl_panier', { name: 'Imane', phone: '+212600000002', city: 'Rabat', addressLine1: null }),
  lead('cl_chat', { name: null, source: 'chat:prix', chatSessionId: 'cs_1', journeyStage: 'lead', dataPct: 20, webhookSummary: 'none', utm: null, referrer: null }),
  lead('l_ancien', { email: 'ancienne@example.test', source: 'newsletter', journeyStage: undefined, dataPct: undefined, webhookSummary: undefined, city: null, addressLine1: null }),
];

const BASKETS: Record<string, LeadBasket | null> = {
  cl_commande: { netCents: 9900, currency: 'MAD', source: 'order', upsell: null, orderArmId: null },
  cl_panier: { netCents: 19900, currency: 'MAD', source: 'cart', upsell: null, orderArmId: null },
  cl_chat: null,
  l_ancien: null,
};

function listResult(overrides: Partial<LeadListResult> & { baskets?: Record<string, LeadBasket | null> } = {}): LeadListResult {
  const { baskets = BASKETS, ...rest } = overrides;
  return {
    rows: LEADS.map((row) => ({
      ...row,
      leadSource: sourceOf(row),
      basket: baskets[row.id] ?? null,
    })),
    total: 60,
    page: 2,
    pageSize: 25,
    sourceStats: { total: 80, kinds: [{ key: 'paid', leads: 60, purchases: 12 }], channels: [{ key: 'facebook', leads: 60, purchases: 12 }] },
    upsellVisible: false,
    ...rest,
  };
}

/** L'URL demande aussi un filtre « Upsell » et un bras : ignorés quand rien n'est à montrer. */
const LIST_PARAMS = { channel: 'facebook', period: '30', page: '2', search: 'sal', upsell: 'with', arm: 'uar_a' };

const ORDER = { id: 'ord_1', leadId: 'l_1', totalCents: 13400, currency: 'MAD', shippingMode: 'home', paymentMethod: 'cod', createdAt: AT } as Order;
const ITEMS: OrderItem[] = [
  { id: 'oi_1', orderId: 'ord_1', sku: 'FEMI-KIT-100', name: 'Pack FemiGlow', quantity: 1, unitPriceCents: 9900 },
  { id: 'oi_2', orderId: 'ord_1', sku: 'FEMI-GIFT', name: 'Trousse', quantity: 2, unitPriceCents: 0 },
];
const EVENTS: LeadEvent[] = [
  { id: 'le_1', leadId: 'cl_commande', type: 'note_added', actorId: 'adm_1', payload: { content: 'Rappeler demain' }, createdAt: AT },
];

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.listLeadEvents.mockResolvedValue(EVENTS);
  mocks.canUpsell.mockResolvedValue(true);
  mocks.requireUpsell.mockResolvedValue({ email: 'admin@example.test' });
});

describe('/admin/leads — service coupé et aucune donnée d\'upsell (CO-36)', () => {
  it('rend l\'arbre de b51660cb : ni colonne « Panier », ni filtre, ni paramètre d\'upsell dans les liens', async () => {
    mocks.listLeads.mockResolvedValue(listResult());
    const out = await html(AdminLeadsPage({ searchParams: LIST_PARAMS }));
    expect(out).toBe(reference('liste.html'));
    expect(out).not.toMatch(/upsell|Panier|arm=|lg:grid-cols-6/u);
    // Les filtres de l'URL sont bien lus (canal, recherche, page) : la comparaison porte sur un écran filtré.
    expect(out).toContain('channel=facebook');
    expect(out).toContain('Retirer le filtre de source');
  });

  it('liste vide : l\'arbre de b51660cb', async () => {
    mocks.listLeads.mockResolvedValue(listResult({ rows: [], total: 0, page: 1 }));
    expect(await html(AdminLeadsPage({ searchParams: {} }))).toBe(reference('liste-vide.html'));
  });
});

describe('/admin/leads — service en marche ou donnée d\'upsell présente', () => {
  it('service en marche, aucun 2e kit : colonne « Panier » et filtre « Upsell » affichés, montants hors livraison', async () => {
    mocks.listLeads.mockResolvedValue(listResult({ upsellVisible: true }));
    const out = await html(AdminLeadsPage({ searchParams: { channel: 'facebook' } }));
    expect(out).not.toBe(reference('liste.html'));
    const view = new DOMParser().parseFromString(out, 'text/html');
    expect([...view.querySelectorAll('th')].map((th) => th.textContent)).toContain('Panier');
    expect(view.querySelector('select[name="upsell"]')).not.toBeNull();
    expect(view.querySelector('form')?.className).toContain('lg:grid-cols-6');
    expect(view.body.textContent).toContain('99 MAD');
    expect(view.querySelector('[data-testid^="lead-upsell-"]')).toBeNull();
  });

  it('commande avec 2e kit, fiche cochée, filtre de bras : pastilles, filtre rappelé, paramètres gardés dans la pagination', async () => {
    mocks.listLeads.mockResolvedValue(
      listResult({
        upsellVisible: true,
        baskets: {
          ...BASKETS,
          cl_commande: { netCents: 15800, currency: 'MAD', source: 'order', upsell: { state: 'ordered', upsellCents: 5900, offer: { id: 'uof_1', name: 'Duo maman', type: 'extra_unit' } }, orderArmId: 'uar_a' },
          cl_panier: { netCents: 29800, currency: 'MAD', source: 'cart', upsell: { state: 'checked', upsellCents: 9900, offer: null }, orderArmId: null },
        },
      }),
    );
    const out = await html(AdminLeadsPage({ searchParams: LIST_PARAMS }));
    const view = new DOMParser().parseFromString(out, 'text/html');
    expect(view.querySelector('[data-testid="lead-upsell-ordered"]')?.getAttribute('title')).toBe('+59 MAD · Duo maman');
    expect(view.querySelector('[data-testid="lead-upsell-checked"]')).not.toBeNull();
    expect(view.querySelector('[data-testid="leads-arm-filter"]')?.textContent).toContain('uar_a');
    expect((view.querySelector('select[name="upsell"] option[selected]') as HTMLOptionElement | null)?.value).toBe('with');
    expect(view.querySelector('a[rel="next"]')?.getAttribute('href')).toMatch(/upsell=with.*arm=uar_a/u);
    expect(mocks.listLeads).toHaveBeenCalledWith(expect.objectContaining({ upsell: 'with', arm: 'uar_a' }));
  });
});

describe('/admin/leads/[id] — fiche sans trace d\'upsell (CO-36)', () => {
  it('avec commande : l\'arbre de b51660cb, aucune lecture de droit', async () => {
    mocks.getLeadById.mockResolvedValue({ lead: LEADS[0], order: ORDER, items: ITEMS, upsell: null });
    const out = await html(AdminLeadDetailPage({ params: { id: 'cl_commande' } }));
    expect(out).toBe(reference('fiche-commande.html'));
    expect(mocks.canUpsell).not.toHaveBeenCalled();
    expect(mocks.requireUpsell).not.toHaveBeenCalled();
  });

  it('sans commande : l\'arbre de b51660cb', async () => {
    mocks.getLeadById.mockResolvedValue({ lead: LEADS[3], order: null, items: [], upsell: null });
    mocks.listLeadEvents.mockResolvedValue([]);
    expect(await html(AdminLeadDetailPage({ params: { id: 'l_ancien' } }))).toBe(reference('fiche-sans-commande.html'));
  });
});

describe('/admin/leads/[id] — fiche avec upsell', () => {
  const detail = (overrides: Partial<LeadUpsellDetail> = {}): LeadUpsellDetail => ({
    order: {
      upsellCents: 5900,
      units: 2,
      netCents: 15800,
      lines: {
        oi_1: { kind: 'main', compareAtUnitPriceCents: null, offer: null },
        oi_2: { kind: 'upsell', compareAtUnitPriceCents: 9900, offer: { id: 'uof_1', name: 'Duo maman', type: 'extra_unit' } },
      },
    },
    state: null,
    cartNetCents: null,
    currency: 'MAD',
    arm: { id: 'uar_a', key: 'a', label: 'Maman ou sœur', isControl: false },
    experiment: { id: 'uex_1', name: 'Premier test duo' },
    ...overrides,
  });
  const duoItems: OrderItem[] = [ITEMS[0] as OrderItem, { id: 'oi_2', orderId: 'ord_1', sku: 'FEMI-KIT-100', name: 'Kit duo', quantity: 1, unitPriceCents: 5900 }];

  it('commande avec 2e kit : résumé, ligne, origine avec liens (droit upsell:read), consigne d\'appel', async () => {
    mocks.getLeadById.mockResolvedValue({ lead: LEADS[0], order: { ...ORDER, totalCents: 19300 }, items: duoItems, upsell: detail() });
    const view = new DOMParser().parseFromString(await html(AdminLeadDetailPage({ params: { id: 'cl_commande' } })), 'text/html');
    expect(view.querySelector('[data-testid="lead-order-upsell-summary"]')?.textContent).toContain('59.00 MAD');
    expect(view.querySelectorAll('[data-testid="lead-order-upsell-line"]')).toHaveLength(1);
    const links = [...(view.querySelector('[data-testid="lead-upsell-origin"]')?.querySelectorAll('a') ?? [])].map((a) => a.getAttribute('href'));
    expect(links).toEqual(['/admin/upsell/offers/uof_1', '/admin/upsell/experiments/uex_1', '/admin/upsell/experiments/uex_1']);
    expect(view.querySelector('[data-testid="lead-order-upsell-call"]')?.textContent).toContain('158');
  });

  it('sans le droit upsell:read : mêmes noms, aucun lien vers l\'atelier, aucun refus journalisé (CO-33)', async () => {
    mocks.canUpsell.mockResolvedValue(false);
    mocks.getLeadById.mockResolvedValue({ lead: LEADS[0], order: { ...ORDER, totalCents: 19300 }, items: duoItems, upsell: detail() });
    const view = new DOMParser().parseFromString(await html(AdminLeadDetailPage({ params: { id: 'cl_commande' } })), 'text/html');
    const origin = view.querySelector('[data-testid="lead-upsell-origin"]');
    expect(origin?.textContent).toContain('Duo maman');
    expect(origin?.querySelectorAll('a')).toHaveLength(0);
    expect(mocks.requireUpsell).not.toHaveBeenCalled();
  });

  it('abandon avec la case cochée : bloc « Upsell » sous « Aucune commande liée »', async () => {
    mocks.getLeadById.mockResolvedValue({
      lead: LEADS[1],
      order: null,
      items: [],
      upsell: detail({ order: null, cartNetCents: 29800, state: { experimentId: 'uex_1', armId: 'uar_a', offerId: 'uof_1', presentationId: 'upr_1', exposed: true, selected: true, upsellCents: 9900 } }),
    });
    const view = new DOMParser().parseFromString(await html(AdminLeadDetailPage({ params: { id: 'cl_panier' } })), 'text/html');
    expect(view.querySelector('[data-testid="lead-abandon-upsell"]')?.textContent).toContain('298');
  });
});
