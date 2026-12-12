import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resetMemoryStore } from '@/lib/db/client';
import { upsertTrackingProvider } from '@/lib/db/queries/tracking/providers';
import { dispatchToProviders } from '@/lib/tracking/server/dispatcher';
import type { DispatchContext } from '@/lib/tracking/providers/types';
import { getEventCategory, getEventSchema } from '@/lib/tracking/schemas';
import { ADDRESS_STEP_EVENTS } from '@/lib/tracking/address-step-events';
import { EVENT_CATALOG } from '@/lib/tracking/event-catalog';
import { buildUpsellSelectParams, UPSELL_EVENTS } from '@/lib/upsell/tracking-events';
import { FIRST_PARTY_ONLY_EVENTS, isFirstPartyOnlyEvent } from './first-party-events';

const GRANTED = {
  ad_storage: 'granted' as const,
  ad_user_data: 'granted' as const,
  ad_personalization: 'granted' as const,
  analytics_storage: 'granted' as const,
  functional_storage: 'granted' as const,
  security_storage: 'granted' as const,
};

function ctx(overrides: Partial<DispatchContext> = {}): DispatchContext {
  return {
    eventName: 'web_vitals',
    eventId: 'e_vitals_1',
    receivedAt: new Date('2026-10-30T12:00:00Z'),
    pageRoute: '/kit',
    pageUrl: 'https://femiglow-maroc.com/kit',
    anonymousId: 'v_test',
    sessionId: 's_test',
    consent: GRANTED,
    uaHash: 'uahash',
    ipAnonymized: '0.0.0.0',
    device: 'mobile',
    locale: 'fr',
    params: { name: 'LCP', value: 2100, page_route: '/kit', sample_rate: 1 },
    ...overrides,
  };
}

describe('isFirstPartyOnlyEvent', () => {
  it('web_vitals et kit_checkout_exposure sont first-party uniquement', () => {
    expect(isFirstPartyOnlyEvent('web_vitals')).toBe(true);
    expect(isFirstPartyOnlyEvent('kit_checkout_exposure')).toBe(true);
    expect(isFirstPartyOnlyEvent('purchase')).toBe(false);
    expect(isFirstPartyOnlyEvent('page_view')).toBe(false);
  });
});

describe('dispatchToProviders × web_vitals', () => {
  beforeEach(() => {
    resetMemoryStore();
    globalThis.fetch = vi.fn(async () => new Response('{}', { status: 200 })) as typeof fetch;
  });

  it('n’appelle aucun provider (Meta, TikTok, GTM, custom…) même tous activés', async () => {
    for (const kind of ['meta', 'tiktok', 'google_ads', 'google_ga4', 'gtm', 'custom'] as const) {
      await upsertTrackingProvider({
        kind,
        status: 'enabled',
        pixelId: `px_${kind}`,
        capiToken: `tok_${kind}`,
      });
    }
    // Témoin : le même contexte en `purchase` atteint bien les providers.
    const control = await dispatchToProviders(
      ctx({ eventName: 'purchase', params: { transaction_id: 'o_1', value: 199, currency: 'MAD' } }),
    );
    expect(Object.keys(control.results).length).toBeGreaterThan(0);
    vi.mocked(globalThis.fetch).mockClear();

    const outcome = await dispatchToProviders(ctx());
    expect(outcome).toEqual({ dispatched: [], results: {} });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('kit_checkout_exposure : aucun provider appelé', async () => {
    for (const kind of ['meta', 'tiktok', 'google_ads', 'google_ga4', 'gtm', 'custom'] as const) {
      await upsertTrackingProvider({
        kind,
        status: 'enabled',
        pixelId: `px_${kind}`,
        capiToken: `tok_${kind}`,
      });
    }
    const outcome = await dispatchToProviders(
      ctx({
        eventName: 'kit_checkout_exposure',
        params: { assigned_mode: 'sheet', mode_source: 'ab', cms_mode: 'ab', share_pct: 50 },
      }),
    );
    expect(outcome).toEqual({ dispatched: [], results: {} });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe('eventSchemas.kit_checkout_exposure (schéma strict)', () => {
  const schema = getEventSchema('kit_checkout_exposure')!;
  const valid = { assigned_mode: 'sheet', mode_source: 'ab', cms_mode: 'ab', share_pct: 50 };

  it('accepte une exposition complète, avec ou sans angle', () => {
    expect(schema.safeParse(valid).success).toBe(true);
    expect(schema.safeParse({ ...valid, kit_angle: 'e' }).success).toBe(true);
    expect(schema.safeParse({ ...valid, kit_angle: 'none' }).success).toBe(true);
    expect(getEventCategory('kit_checkout_exposure')).toBe('custom');
  });

  it('accepte hero_media_variant / hero_media_level (images par audience)', () => {
    for (const variant of [
      'angle-e.ar.v3',
      'angle-temoin.any.v12',
      'default.fr.v1',
      'ab-hero-media-2026-11-b.fr.v1',
      'ab-exp_1-arm_2.en.v4',
      'legacy',
      'product',
    ]) {
      expect(schema.safeParse({ ...valid, hero_media_variant: variant }).success).toBe(true);
    }
    expect(schema.safeParse({ ...valid, hero_media_variant: 'legacy', hero_media_level: 7 }).success).toBe(true);
  });

  it('rejette un hero_media_variant / hero_media_level hors format', () => {
    for (const variant of ['', 'Angle-E', 'a b', '<script>', 'a'.repeat(161)]) {
      expect(schema.safeParse({ ...valid, hero_media_variant: variant }).success).toBe(false);
    }
    for (const level of [0, 9, 1.5, '1']) {
      expect(schema.safeParse({ ...valid, hero_media_level: level }).success).toBe(false);
    }
  });

  it('rejette valeurs inconnues, bornes et champs supplémentaires', () => {
    expect(schema.safeParse({ ...valid, assigned_mode: 'modal' }).success).toBe(false);
    expect(schema.safeParse({ ...valid, mode_source: 'random' }).success).toBe(false);
    expect(schema.safeParse({ ...valid, cms_mode: 'both' }).success).toBe(false);
    expect(schema.safeParse({ ...valid, share_pct: 101 }).success).toBe(false);
    expect(schema.safeParse({ ...valid, kit_angle: 'z' }).success).toBe(false);
    expect(schema.safeParse({ ...valid, email: 'x@y.z' }).success).toBe(false);
    const { share_pct: _omit, ...missing } = valid;
    expect(schema.safeParse(missing).success).toBe(false);
  });
});

describe('événements upsell_* (docs/upsell-duo, D12) — internes', () => {
  const NAMES = ['upsell_view', 'upsell_select', 'upsell_unselect', 'upsell_details_open'];

  it('les 4 noms du référentiel sont dans la liste interne', () => {
    expect(Object.values(UPSELL_EVENTS).sort()).toEqual([...NAMES].sort());
    for (const name of NAMES) {
      expect(isFirstPartyOnlyEvent(name), name).toBe(true);
    }
  });

  it('la liste interne ne perd rien : web_vitals, exposition, address_* et upsell_*, rien d\'autre', () => {
    expect([...FIRST_PARTY_ONLY_EVENTS].sort()).toEqual(
      ['web_vitals', 'kit_checkout_exposure', ...Object.values(ADDRESS_STEP_EVENTS), ...NAMES].sort(),
    );
    // purchase reste relayé : c'est lui qui porte la valeur augmentée.
    expect(isFirstPartyOnlyEvent('purchase')).toBe(false);
  });

  it('aucun n\'a d\'entrée dans le catalogue de ce qui part aux plateformes', () => {
    const catalogNames = new Set(EVENT_CATALOG.map((entry) => entry.name));
    expect(catalogNames.has('purchase')).toBe(true);
    for (const name of NAMES) {
      expect(catalogNames.has(name), name).toBe(false);
    }
  });

  it('aucun n\'atteint Meta, TikTok, Google ou GTM, même tous activés', async () => {
    resetMemoryStore();
    globalThis.fetch = vi.fn(async () => new Response('{}', { status: 200 })) as typeof fetch;
    for (const kind of ['meta', 'tiktok', 'google_ads', 'google_ga4', 'gtm', 'custom'] as const) {
      await upsertTrackingProvider({
        kind,
        status: 'enabled',
        pixelId: `px_${kind}`,
        capiToken: `tok_${kind}`,
      });
    }
    const params = buildUpsellSelectParams(
      {
        experimentId: 'uex_k3v9m2c8x1p0q7w4t6za',
        armId: 'uar_b7n4x0s2k9d1f6h3j5lq',
        offerId: 'uof_duo0maman0v1a2b3c4d5',
        presentationId: 'upr_carte0case0v1x2y3z4a',
        placement: 'step2_inline',
        priceCents: 5900,
        locale: 'fr',
      },
      1,
    );
    // Témoin : avec les mêmes providers, un purchase part bien.
    const control = await dispatchToProviders(
      ctx({ eventName: 'purchase', params: { transaction_id: 'o_1', value: 193, currency: 'MAD' } }),
    );
    expect(Object.keys(control.results).length).toBeGreaterThan(0);
    vi.mocked(globalThis.fetch).mockClear();

    for (const eventName of NAMES) {
      const outcome = await dispatchToProviders(ctx({ eventName, eventId: `e_${eventName}`, params }));
      expect(outcome, eventName).toEqual({ dispatched: [], results: {} });
    }
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
