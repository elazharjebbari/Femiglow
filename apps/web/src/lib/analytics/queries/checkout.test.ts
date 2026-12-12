/**
 * Tests des queries Checkout.
 * cf. docs/analytics/06-tests-strategy.md §3 et 05-onglets-specs.md §5
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

// UPS-053 — une fausse base, branchée seulement par les tests « upsell » en fin
// de fichier (`fakeDb.on`). Éteinte, `db()` répond comme avant (magasin en mémoire).
const fakeDb = vi.hoisted(() => ({
  on: false,
  /** Réponse de la requête des commandes ; `null` : la requête échoue. */
  orders: null as Record<string, unknown> | null,
  /** `upsell_settings.enabled` ; `null` : la table est illisible. */
  enabled: null as boolean | null,
  queries: [] as string[],
}));
const mockEnv = vi.hoisted(() => ({ CHECKOUT_UPSELL: 'on' as string | undefined }));

vi.mock('@/lib/db/client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/db/client')>('@/lib/db/client');
  const textOf = (query: unknown): string => JSON.stringify(query, (_key, value: unknown) => (typeof value === 'bigint' ? String(value) : value));
  return {
    ...actual,
    db: () =>
      fakeDb.on
        ? {
            execute: async (query: unknown) => {
              const text = textOf(query);
              if (text.includes('tracking_events_log')) return (fakeDb.queries.push('events'), []);
              if (text.includes('upsell_settings')) {
                fakeDb.queries.push('settings');
                if (fakeDb.enabled === null) throw new Error('relation "upsell_settings" does not exist');
                return [{ enabled: fakeDb.enabled }];
              }
              fakeDb.queries.push('orders');
              if (fakeDb.orders === null) throw new Error('column o.upsell_cents does not exist');
              return [fakeDb.orders];
            },
          }
        : actual.db(),
  };
});
vi.mock('@/lib/env', async () => {
  const actual = await vi.importActual<typeof import('@/lib/env')>('@/lib/env');
  return { ...actual, env: new Proxy(actual.env, { get: (target, key) => (key === 'CHECKOUT_UPSELL' ? mockEnv.CHECKOUT_UPSELL : Reflect.get(target, key)) }) };
});
vi.mock('@/lib/logging/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { memoryStore, resetMemoryStore } from '@/lib/db/client';
import type { TrackingEventLogEntry } from '@/lib/db/types';

import { CHECKOUT_STAGES, UPSELL_STAGES, countUpsellSessions, getCheckoutData } from './checkout';
import { clearAnalyticsCache } from '../cache';
import type { AnalyticsFilters } from '../filters';

const NOW = new Date('2026-05-06T12:00:00Z');
const FROM = new Date(NOW.getTime() - 2 * 60 * 60_000); // 2h plage

const FILTERS: AnalyticsFilters = {
  period: 'custom',
  device: 'all',
  traffic: 'all',
  from: FROM.toISOString(),
  to: NOW.toISOString(),
};

beforeEach(() => {
  resetMemoryStore();
});

interface PushOpts {
  id: string;
  sessionId: string;
  anonymousId?: string;
  eventName: TrackingEventLogEntry['eventName'];
  pageRoute?: string;
  receivedAt?: Date;
  payload?: Record<string, unknown>;
  device?: TrackingEventLogEntry['device'];
  consentDenied?: boolean;
}

function pushEvent(o: PushOpts): void {
  const store = memoryStore();
  const entry: TrackingEventLogEntry = {
    id: o.id,
    eventId: `evt_${o.id}`,
    eventName: o.eventName,
    eventCategory: 'ecommerce',
    pageId: null,
    componentId: null,
    pageRoute: o.pageRoute ?? '/checkout',
    anonymousId: o.anonymousId ?? `anon_${o.sessionId}`,
    sessionId: o.sessionId,
    userId: null,
    consentSnapshot: {
      ad_storage: 'denied',
      analytics_storage: o.consentDenied ? 'denied' : 'granted',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
      functional_storage: 'granted',
    },
    payload: o.payload ?? {},
    uaHash: 'ua',
    ipAnonymized: '0.0.0.0',
    device: o.device ?? 'mobile',
    locale: 'fr-FR',
    isConversion: o.eventName === 'purchase' || o.eventName === 'purchase_server',
    providersDispatched: [],
    providersResults: {},
    receivedAt: o.receivedAt ?? new Date(FROM.getTime() + 60_000),
    schemaVersion: 1,
    trafficSource: null,
    trafficMedium: null,
    experimentId: null,
    experimentVariant: null,
  };
  store.trackingEventsLog.set(entry.id, entry);
}

describe('getCheckoutData — AF-03 modèle BOOL_OR', () => {
  it('clampe le drop-off à 0 quand une étape dépasse la précédente (entrée directe)', async () => {
    // s1 : view_cart + begin_checkout ; s2 : begin_checkout seul (arrivée directe)
    pushEvent({ id: '1', sessionId: 's1', eventName: 'view_cart' });
    pushEvent({ id: '2', sessionId: 's1', eventName: 'begin_checkout' });
    pushEvent({ id: '3', sessionId: 's2', eventName: 'begin_checkout' });

    const data = await getCheckoutData(FILTERS, NOW);
    const byStage = Object.fromEntries(data.steps.map((s) => [s.stage, s]));
    expect(byStage.view_cart!.sessions).toBe(1);
    expect(byStage.begin_checkout!.sessions).toBe(2);
    // drop-off view_cart → begin_checkout = 1 - 2/1 = -1, clampé à 0.
    expect(byStage.view_cart!.dropoffToNext).toBe(0);
    // la progression peut dépasser 100 % (modèle BOOL_OR assumé).
    expect(byStage.begin_checkout!.progressionFromPrevious).toBe(2);
  });
});

describe('getCheckoutData — F-CHK-04 fenêtre d’abandon', () => {
  it('un begin_checkout récent (< 60 min) sans achat n’est pas compté abandon', async () => {
    pushEvent({
      id: '1',
      sessionId: 's1',
      eventName: 'begin_checkout',
      receivedAt: new Date(NOW.getTime() - 5 * 60_000), // 5 min avant maintenant
    });
    const data = await getCheckoutData(FILTERS, NOW);
    expect(data.totals.beginCheckout).toBe(1);
    expect(data.totals.abandons).toBe(0); // fenêtre 60 min non écoulée
  });
});

describe('getCheckoutData — F-CHK-03 conversion juste après la fin de période', () => {
  it('un begin_checkout qui convertit dans les 60 min après `to` n’est pas un abandon', async () => {
    const from = new Date('2026-05-05T00:00:00Z');
    const to = new Date('2026-05-06T00:00:00Z');
    const nowLater = new Date('2026-05-06T12:00:00Z'); // bien après `to`
    const filters: AnalyticsFilters = {
      period: 'custom',
      device: 'all',
      traffic: 'all',
      from: from.toISOString(),
      to: to.toISOString(),
    };
    // begin 10 min avant la fin de période ; achat 5 min après (hors période).
    pushEvent({
      id: '1',
      sessionId: 's1',
      eventName: 'begin_checkout',
      receivedAt: new Date('2026-05-05T23:50:00Z'),
    });
    pushEvent({
      id: '2',
      sessionId: 's1',
      eventName: 'purchase',
      receivedAt: new Date('2026-05-06T00:05:00Z'),
      payload: { value: 199 },
    });

    const data = await getCheckoutData(filters, nowLater);
    expect(data.totals.beginCheckout).toBe(1);
    expect(data.totals.submissions).toBe(0); // l'achat est hors période
    expect(data.totals.abandons).toBe(0); // converti dans les 60 min → pas un abandon
  });
});

describe('getCheckoutData', () => {
  it('returns zero totals on empty store', async () => {
    const data = await getCheckoutData(FILTERS, NOW);
    expect(data.totals.viewCart).toBe(0);
    expect(data.totals.beginCheckout).toBe(0);
    expect(data.totals.submissions).toBe(0);
    expect(data.totals.abandons).toBe(0);
    expect(data.steps.every((s) => s.sessions === 0)).toBe(true);
    expect(data.timeToSubmit.sampleSize).toBe(0);
    expect(data.timeToSubmit.p50).toBeNull();
    expect(data.topErrors).toHaveLength(0);
    expect(data.topAbandonedFields).toHaveLength(0);
  });

  it('counts sessions cumulatively across the funnel', async () => {
    // Session A : full path
    pushEvent({ id: '1', sessionId: 'A', eventName: 'view_cart' });
    pushEvent({ id: '2', sessionId: 'A', eventName: 'begin_checkout' });
    pushEvent({ id: '3', sessionId: 'A', eventName: 'add_shipping_info' });
    pushEvent({ id: '4', sessionId: 'A', eventName: 'add_payment_info' });
    pushEvent({
      id: '5',
      sessionId: 'A',
      eventName: 'purchase',
      payload: { value: 4900 },
      receivedAt: new Date(FROM.getTime() + 240_000),
    });
    // Session B : commence le checkout, échoue (drop-off avant payment)
    pushEvent({ id: '6', sessionId: 'B', eventName: 'view_cart' });
    pushEvent({ id: '7', sessionId: 'B', eventName: 'begin_checkout' });
    pushEvent({ id: '8', sessionId: 'B', eventName: 'add_shipping_info' });
    // Session C : juste view_cart, pas de checkout
    pushEvent({ id: '9', sessionId: 'C', eventName: 'view_cart' });

    const data = await getCheckoutData(FILTERS, NOW);
    const counts = Object.fromEntries(
      data.steps.map((s) => [s.stage, s.sessions]),
    );
    expect(counts).toEqual({
      view_cart: 3,
      begin_checkout: 2,
      add_shipping: 2,
      add_payment: 1,
      submit: 1, // implicit du fait du purchase de A
      purchase: 1,
    });
    expect(data.totals.viewCart).toBe(3);
    expect(data.totals.beginCheckout).toBe(2);
    expect(data.totals.submissions).toBe(1);
    // B a démarré le checkout sans purchase → 1 abandon
    expect(data.totals.abandons).toBe(1);
  });

  it('flags purchase_server as server fallback in totals', async () => {
    pushEvent({ id: '1', sessionId: 'A', eventName: 'begin_checkout' });
    pushEvent({
      id: '2',
      sessionId: 'A',
      eventName: 'purchase_server',
      payload: { value: 4900 },
      receivedAt: new Date(FROM.getTime() + 120_000),
    });
    // Session B : purchase client classique
    pushEvent({ id: '3', sessionId: 'B', eventName: 'begin_checkout' });
    pushEvent({
      id: '4',
      sessionId: 'B',
      eventName: 'purchase',
      payload: { value: 4900 },
      receivedAt: new Date(FROM.getTime() + 120_000),
    });

    const data = await getCheckoutData(FILTERS, NOW);
    expect(data.totals.submissions).toBe(2); // les deux sessions comptent
    expect(data.totals.serverFallbackPurchases).toBe(1); // seul A
    expect(data.totals.abandons).toBe(0);
  });

  it('counts begin_checkout > 60min before purchase as abandon', async () => {
    pushEvent({
      id: '1',
      sessionId: 'A',
      eventName: 'begin_checkout',
      receivedAt: new Date(FROM.getTime() + 60_000),
    });
    // purchase 90 min plus tard → en dehors fenêtre
    pushEvent({
      id: '2',
      sessionId: 'A',
      eventName: 'purchase',
      payload: { value: 4900 },
      receivedAt: new Date(FROM.getTime() + 60_000 + 90 * 60_000),
    });

    // élargir filter pour capter le purchase
    const wide: AnalyticsFilters = {
      ...FILTERS,
      to: new Date(FROM.getTime() + 3 * 60 * 60_000).toISOString(),
    };
    const data = await getCheckoutData(wide, new Date(FROM.getTime() + 3 * 60 * 60_000));
    expect(data.totals.abandons).toBe(1);
    // La purchase est tout de même comptée dans submissions (elle a eu lieu).
    expect(data.totals.submissions).toBe(1);
  });

  it('computes time-to-submit histogram + percentiles, capped at 30min', async () => {
    // 5 sessions avec TTS : 30s, 90s, 200s, 400s, 60min (plafonné 30min)
    const baseStart = FROM.getTime() + 60_000;
    const cases: Array<[string, number]> = [
      ['A', 30],
      ['B', 90],
      ['C', 200],
      ['D', 400],
      ['E', 60 * 60], // sera plafonné à 30 min = 1800s
    ];
    let id = 1;
    for (const [sid, ttsSec] of cases) {
      pushEvent({
        id: String(id++),
        sessionId: sid,
        eventName: 'begin_checkout',
        receivedAt: new Date(baseStart),
      });
      pushEvent({
        id: String(id++),
        sessionId: sid,
        eventName: 'purchase',
        payload: { value: 4900 },
        receivedAt: new Date(baseStart + ttsSec * 1000),
      });
    }

    const wide: AnalyticsFilters = {
      ...FILTERS,
      to: new Date(FROM.getTime() + 3 * 60 * 60_000).toISOString(),
    };
    const data = await getCheckoutData(wide, new Date(FROM.getTime() + 3 * 60 * 60_000));
    expect(data.timeToSubmit.sampleSize).toBe(5);
    expect(data.timeToSubmit.p50).not.toBeNull();
    // 30s → bucket [0,50)
    expect(data.timeToSubmit.buckets[0]!.sessions).toBe(1);
    // 90s → bucket [50,100)
    expect(data.timeToSubmit.buckets[1]!.sessions).toBe(1);
    // 200s → bucket [200,250)
    expect(data.timeToSubmit.buckets[4]!.sessions).toBe(1);
    // 400s → bucket [400,450)
    expect(data.timeToSubmit.buckets[8]!.sessions).toBe(1);
    // 1800s plafond → bucket dernier [550,600)
    expect(data.timeToSubmit.buckets[11]!.sessions).toBe(1);
    // p50 = 200s (3e val ordonnée)
    expect(data.timeToSubmit.p50).toBe(200);
  });

  it('excludes sub-1s submissions (bot heuristic)', async () => {
    pushEvent({
      id: '1',
      sessionId: 'A',
      eventName: 'begin_checkout',
      receivedAt: new Date(FROM.getTime() + 60_000),
    });
    pushEvent({
      id: '2',
      sessionId: 'A',
      eventName: 'purchase',
      payload: { value: 4900 },
      // 0.5s après → bot, ignoré du TTS
      receivedAt: new Date(FROM.getTime() + 60_000 + 500),
    });

    const data = await getCheckoutData(FILTERS, NOW);
    expect(data.timeToSubmit.sampleSize).toBe(0);
    // mais la purchase compte toujours dans submissions
    expect(data.totals.submissions).toBe(1);
  });

  it('aggregates form_validation_error by (field_id, error_code)', async () => {
    // 3 erreurs sur email/required, 1 erreur sur address/required, 2 sur email/format.
    pushEvent({
      id: '1',
      sessionId: 'A',
      eventName: 'form_validation_error',
      payload: { field_id: 'email', error_code: 'required' },
    });
    pushEvent({
      id: '2',
      sessionId: 'A',
      eventName: 'form_validation_error',
      payload: { field_id: 'email', error_code: 'required' },
    });
    pushEvent({
      id: '3',
      sessionId: 'B',
      eventName: 'form_validation_error',
      payload: { field_id: 'email', error_code: 'required' },
    });
    pushEvent({
      id: '4',
      sessionId: 'B',
      eventName: 'form_validation_error',
      payload: { field_id: 'address', error_code: 'required' },
    });
    pushEvent({
      id: '5',
      sessionId: 'C',
      eventName: 'form_validation_error',
      payload: { field_id: 'email', error_code: 'format' },
    });
    pushEvent({
      id: '6',
      sessionId: 'C',
      eventName: 'form_validation_error',
      payload: { field_id: 'email', error_code: 'format' },
    });

    const data = await getCheckoutData(FILTERS, NOW);
    expect(data.topErrors).toHaveLength(3);
    expect(data.topErrors[0]).toEqual({
      fieldId: 'email',
      errorCode: 'required',
      occurrences: 3,
      affectedSessions: 2, // A + B
    });
    expect(data.topErrors[1]).toEqual({
      fieldId: 'email',
      errorCode: 'format',
      occurrences: 2,
      affectedSessions: 1,
    });
    expect(data.topErrors[2]).toEqual({
      fieldId: 'address',
      errorCode: 'required',
      occurrences: 1,
      affectedSessions: 1,
    });
  });

  it('aggregates form_abandon by last_field_id', async () => {
    pushEvent({
      id: '1',
      sessionId: 'A',
      eventName: 'form_abandon',
      payload: { last_field_id: 'card_number' },
    });
    pushEvent({
      id: '2',
      sessionId: 'B',
      eventName: 'form_abandon',
      payload: { last_field_id: 'card_number' },
    });
    pushEvent({
      id: '3',
      sessionId: 'C',
      eventName: 'form_abandon',
      payload: { last_field_id: 'cvc' },
    });

    const data = await getCheckoutData(FILTERS, NOW);
    expect(data.topAbandonedFields).toHaveLength(2);
    expect(data.topAbandonedFields[0]).toEqual({
      lastField: 'card_number',
      abandons: 2,
    });
    expect(data.topAbandonedFields[1]).toEqual({
      lastField: 'cvc',
      abandons: 1,
    });
  });

  it('excludes consent-denied events', async () => {
    pushEvent({
      id: '1',
      sessionId: 'A',
      eventName: 'view_cart',
      consentDenied: true,
    });
    pushEvent({ id: '2', sessionId: 'B', eventName: 'view_cart' });

    const data = await getCheckoutData(FILTERS, NOW);
    expect(data.totals.viewCart).toBe(1);
  });

  it('respects device filter', async () => {
    pushEvent({ id: '1', sessionId: 'A', eventName: 'view_cart', device: 'mobile' });
    pushEvent({ id: '2', sessionId: 'B', eventName: 'view_cart', device: 'desktop' });

    const data = await getCheckoutData(
      { ...FILTERS, device: 'mobile' },
      NOW,
    );
    expect(data.totals.viewCart).toBe(1);
  });
});

/* ─────────────────────────────────────────────────────────────────────
 * UPS-053 — bloc upsell : marches latérales et panier
 * ───────────────────────────────────────────────────────────────────── */

describe('getCheckoutData — bloc upsell (UPS-053)', () => {
  beforeEach(() => {
    Object.assign(fakeDb, { on: false, orders: null, enabled: null, queries: [] });
    mockEnv.CHECKOUT_UPSELL = 'on';
    clearAnalyticsCache();
  });

  /** Un parcours sans upsell : 3 sessions, 2 achats. */
  function seedPlainFunnel(): void {
    let n = 0;
    const push = (sessionId: string, eventName: string, minutes: number, payload: Record<string, unknown> = {}) =>
      pushEvent({ id: `p${n++}`, sessionId, eventName, receivedAt: new Date(FROM.getTime() + minutes * 60_000), payload });
    for (const session of ['s1', 's2', 's3']) {
      push(session, 'begin_checkout', 1);
      push(session, 'address_step_view', 2);
    }
    push('s1', 'address_completed', 3);
    push('s1', 'purchase', 4);
    push('s2', 'address_completed', 3);
    push('s2', 'purchase', 5, { upsell_selected: false });
  }

  it('CHECKOUT_STAGES n\'est pas modifié ; les marches de l\'encadré sont une liste à part', async () => {
    expect([...CHECKOUT_STAGES]).toEqual(['view_cart', 'begin_checkout', 'add_shipping', 'add_payment', 'submit', 'purchase']);
    expect([...UPSELL_STAGES]).toEqual(['upsell_view', 'upsell_select']);
    seedPlainFunnel();
    const data = await getCheckoutData(FILTERS, NOW);
    expect(data.steps.map((step) => step.stage)).toEqual([...CHECKOUT_STAGES]);
  });

  // CO-36 — avant cette décision, le bloc était rendu à zéro ; il est désormais omis.
  it('sans aucune donnée d\'upsell et service coupé : aucun bloc, les données sont celles d\'avant (CO-36)', async () => {
    seedPlainFunnel();
    const data = await getCheckoutData(FILTERS, NOW);
    expect(data.upsell).toBeUndefined();
    expect(Object.keys(data).sort()).toEqual(['range', 'steps', 'timeToSubmit', 'topAbandonedFields', 'topErrors', 'totals']);
  });

  it('service en marche, aucune donnée : bloc rendu, marches à 0 (CO-36)', async () => {
    seedPlainFunnel();
    Object.assign(fakeDb, { on: true, orders: { orders: 2, net_cents: '19800', with_upsell: 0, units: '2', any_upsell: false }, enabled: true });
    const data = await getCheckoutData(FILTERS, NOW);
    expect(data.upsell).toEqual({
      step2Views: 0,
      viewed: 0,
      selected: 0,
      purchasesWithUpsell: 0,
      avgBasketNetCents: 9900,
      unitsPerOrder: 1,
      ordersInDb: 2,
      ordersWithUpsellInDb: 0,
      inService: true,
    });
  });

  it('service coupé mais une commande avec upsell existe hors période : bloc rendu (CO-36)', async () => {
    mockEnv.CHECKOUT_UPSELL = 'off';
    Object.assign(fakeDb, { on: true, orders: { orders: 1, net_cents: '9900', with_upsell: 0, units: '1', any_upsell: true }, enabled: false });
    const data = await getCheckoutData(FILTERS, NOW);
    expect(data.upsell).toMatchObject({ inService: false, ordersInDb: 1, ordersWithUpsellInDb: 0 });
    expect(data.upsell).not.toHaveProperty('anyUpsellOrder');
  });

  it('service coupé, sans base, mais des événements upsell_* sur la période : bloc rendu (CO-36)', async () => {
    seedPlainFunnel();
    pushEvent({ id: 'v1', sessionId: 's1', eventName: 'upsell_view', receivedAt: new Date(FROM.getTime() + 150_000) });
    const data = await getCheckoutData(FILTERS, NOW);
    expect(data.upsell).toMatchObject({ viewed: 1, inService: false, ordersInDb: null });
  });

  it('les événements upsell_* ne changent ni les marches ni les ratios existants', async () => {
    seedPlainFunnel();
    const before = await getCheckoutData(FILTERS, NOW);
    clearAnalyticsCache();
    pushEvent({ id: 'u1', sessionId: 's1', eventName: 'upsell_view', receivedAt: new Date(FROM.getTime() + 150_000) });
    pushEvent({ id: 'u2', sessionId: 's1', eventName: 'upsell_select', receivedAt: new Date(FROM.getTime() + 160_000) });
    pushEvent({ id: 'u3', sessionId: 's3', eventName: 'upsell_view', receivedAt: new Date(FROM.getTime() + 150_000) });
    const after = await getCheckoutData(FILTERS, NOW);
    expect(after.steps).toEqual(before.steps);
    expect(after.totals).toEqual(before.totals);
    expect(after.timeToSubmit).toEqual(before.timeToSubmit);
    expect(after.upsell).toMatchObject({ step2Views: 3, viewed: 2, selected: 1 });
  });

  it('compte des sessions, pas des événements ; coches répétées, décoches et refus de cookies', async () => {
    let n = 0;
    const push = (sessionId: string, eventName: string, extra: { payload?: Record<string, unknown>; consentDenied?: boolean; device?: TrackingEventLogEntry['device'] } = {}) =>
      pushEvent({ id: `c${n++}`, sessionId, eventName, receivedAt: new Date(FROM.getTime() + (n + 1) * 1000), ...extra });
    push('a', 'address_step_view');
    push('a', 'upsell_view');
    push('a', 'upsell_select');
    push('a', 'upsell_unselect');
    push('a', 'upsell_select');
    push('a', 'purchase', { payload: { upsell_selected: true, upsell_value: 59, upsell_arm: 'a' } });
    push('b', 'address_step_view', { device: 'desktop' });
    push('b', 'upsell_view', { device: 'desktop' });
    push('b', 'purchase', { device: 'desktop', payload: { upsell_selected: false } });
    push('c', 'address_step_view');
    push('refus', 'upsell_view', { consentDenied: true });
    push('refus', 'upsell_select', { consentDenied: true });
    const all = await getCheckoutData(FILTERS, NOW);
    expect(all.upsell).toMatchObject({ step2Views: 3, viewed: 2, selected: 1, purchasesWithUpsell: 1 });
    // Mêmes filtres que l'entonnoir : appareil.
    const desktop = await getCheckoutData({ ...FILTERS, device: 'desktop' }, NOW);
    expect(desktop.upsell).toMatchObject({ step2Views: 1, viewed: 1, selected: 0, purchasesWithUpsell: 0 });
  });

  it('countUpsellSessions : un achat serveur (purchase_server) ne porte pas le choix', () => {
    const base = { sessionId: 'x', payload: { upsell_selected: true } } as unknown as TrackingEventLogEntry;
    expect(countUpsellSessions([{ ...base, eventName: 'purchase_server' }])).toEqual({ step2Views: 0, viewed: 0, selected: 0, purchasesWithUpsell: 0 });
    expect(countUpsellSessions([{ ...base, eventName: 'purchase' }]).purchasesWithUpsell).toBe(1);
  });

  it('base : panier moyen hors livraison, unités par commande, commandes avec 2e kit, service', async () => {
    Object.assign(fakeDb, { on: true, orders: { orders: 4, net_cents: '55400', with_upsell: 1, units: '5' }, enabled: true });
    const data = await getCheckoutData(FILTERS, NOW);
    expect(data.upsell).toMatchObject({ ordersInDb: 4, avgBasketNetCents: 13850, unitsPerOrder: 1.25, ordersWithUpsellInDb: 1, inService: true });
    expect(fakeDb.queries.filter((query) => query === 'orders')).toHaveLength(1);
  });

  it('base sans commande sur la période, service en marche : 0 commande, moyennes nulles', async () => {
    Object.assign(fakeDb, { on: true, orders: { orders: 0, net_cents: '0', with_upsell: 0, units: '0' }, enabled: true });
    const data = await getCheckoutData(FILTERS, NOW);
    expect(data.upsell).toMatchObject({ ordersInDb: 0, avgBasketNetCents: null, unitsPerOrder: null, ordersWithUpsellInDb: 0, inService: true });
  });

  it('base sans commande avec upsell, réglage de l\'admin coupé : aucun bloc (CO-36)', async () => {
    Object.assign(fakeDb, { on: true, orders: { orders: 3, net_cents: '29700', with_upsell: 0, units: '3', any_upsell: false }, enabled: false });
    const data = await getCheckoutData(FILTERS, NOW);
    expect(data.upsell).toBeUndefined();
  });

  it('requête des commandes illisible, service en marche : valeurs nulles, l\'entonnoir est rendu', async () => {
    Object.assign(fakeDb, { on: true, orders: null, enabled: true });
    const data = await getCheckoutData(FILTERS, NOW);
    expect(data.steps).toHaveLength(6);
    expect(data.upsell).toMatchObject({ ordersInDb: null, avgBasketNetCents: null, unitsPerOrder: null, ordersWithUpsellInDb: null, inService: true });
  });

  it('requête des commandes et réglages illisibles (migration non jouée) : aucun bloc, l\'entonnoir est rendu (CO-36)', async () => {
    Object.assign(fakeDb, { on: true, orders: null, enabled: null });
    const data = await getCheckoutData(FILTERS, NOW);
    expect(data.steps).toHaveLength(6);
    expect(data.upsell).toBeUndefined();
  });

  it('coupe-circuit serveur : pas en service, sans lire les réglages ; aucune donnée : aucun bloc (CO-36)', async () => {
    mockEnv.CHECKOUT_UPSELL = 'off';
    Object.assign(fakeDb, { on: true, orders: { orders: 1, net_cents: '9900', with_upsell: 0, units: '1' }, enabled: true });
    const data = await getCheckoutData(FILTERS, NOW);
    expect(data.upsell).toBeUndefined();
    expect(fakeDb.queries).not.toContain('settings');
  });

  it('coupe-circuit serveur, commande avec 2e kit sur la période : bloc rendu, pas en service, réglages non lus', async () => {
    mockEnv.CHECKOUT_UPSELL = 'off';
    Object.assign(fakeDb, { on: true, orders: { orders: 1, net_cents: '15800', with_upsell: 1, units: '2' }, enabled: true });
    const data = await getCheckoutData(FILTERS, NOW);
    expect(data.upsell).toMatchObject({ inService: false, ordersInDb: 1, avgBasketNetCents: 15800, unitsPerOrder: 2, ordersWithUpsellInDb: 1 });
    expect(fakeDb.queries).not.toContain('settings');
  });
});
