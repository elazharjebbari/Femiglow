import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { TrackingProvider } from '@/lib/db/types';
import { decryptCapiToken } from '@/lib/db/queries/tracking/providers';
import { fetchWithRetry } from './retry';
import { enrichPurchase } from './_enrich-purchase';
import type { DispatchContext } from './types';
import { META_CUSTOM_DATA_KEYS, metaAdapter } from './meta';

// Mock decryptCapiToken
vi.mock('@/lib/db/queries/tracking/providers', () => ({
  decryptCapiToken: vi.fn(() => 'test-meta-capi-token-abc123'),
}));

// Mock fetchWithRetry
vi.mock('./retry', () => ({
  fetchWithRetry: vi.fn(async (_url: string, _init: RequestInit) => ({
    ok: true,
    status: 200,
    body: JSON.stringify({ success: true }),
    attempts: 1,
  })),
}));

// Mock enrichPurchase — Purchase guard (P1.2). Default: params already
// have valid value/currency, so enrich is a passthrough.
vi.mock('./_enrich-purchase', () => ({
  enrichPurchase: vi.fn(async () => ({
    value: 399,
    currency: 'MAD',
    source: 'params',
  })),
}));

beforeEach(() => {
  vi.mocked(decryptCapiToken).mockClear();
  vi.mocked(decryptCapiToken).mockReturnValue('test-meta-capi-token-abc123');
  vi.mocked(fetchWithRetry).mockClear();
  vi.mocked(enrichPurchase).mockClear();
  vi.mocked(enrichPurchase).mockResolvedValue({
    value: 399,
    currency: 'MAD',
    source: 'params',
  });
});

function provider(overrides: Partial<TrackingProvider> = {}): TrackingProvider {
  return {
    id: 'tpr_meta',
    kind: 'meta',
    status: 'enabled',
    pixelId: '2179682406197934',
    capiToken: 'encrypted',
    capiTokenIv: null,
    capiTokenTag: null,
    testEventCode: 'TEST11989',
    customHead: null,
    customBody: null,
    config: {},
    enabledEvents: [],
    lastEventAt: null,
    errorCount24h: 0,
    lastError: null,
    createdAt: new Date('2026-05-16T10:00:00Z'),
    updatedAt: new Date('2026-05-16T10:00:00Z'),
    ...overrides,
  };
}

function ctx(overrides: Partial<DispatchContext> = {}): DispatchContext {
  return {
    eventName: 'purchase',
    eventId: 'evt_meta_dedup_1',
    receivedAt: new Date('2026-05-16T12:00:00Z'),
    pageRoute: '/merci',
    pageUrl: 'https://femiglow.ma/merci',
    pageTitle: 'Merci',
    referrer: '',
    anonymousId: 'anon_meta_123',
    sessionId: 'sess_meta_123',
    userId: 'user_42',
    consent: {
      ad_storage: 'granted',
      analytics_storage: 'granted',
      ad_user_data: 'granted',
      ad_personalization: 'granted',
      functional_storage: 'granted',
    },
    uaHash: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X)',
    ipAnonymized: '197.230.0.0',
    device: 'mobile',
    locale: 'fr-MA',
    params: {
      currency: 'MAD',
      value: 399,
      transaction_id: 'order-42',
      content_name: 'Kit FemiGlow',
      content_type: 'product',
      num_items: 1,
      items: [{ item_id: 'kit-1', item_category: 'beauty', price: 399, quantity: 1 }],
    },
    identity: {
      email: 'test@femiglow.ma',
      phone: '+212600000000',
      firstName: 'Sara',
      lastName: 'Test',
      city: 'Marrakech',
      country: 'MA',
    },
    externalId: 'user_42',
    fbp: 'fb.1.1684233600000.1234567890',
    fbc: 'fb.1.1684233600000.abcdefgh',
    attribution: {
      channel: 'meta',
      is_paid: true,
      strategy: 'last_paid_touch',
      reason: 'last_paid_touch',
      click_id: 'fb-click-1',
      click_id_field: 'fbc',
    },
    ...overrides,
  };
}

/**
 * Body de la dernière requête envoyée à Meta CAPI via `fetchWithRetry`.
 * Typage strict du retour pour éviter `unknown` à chaque déréférencement
 * `body.data[0]...` dans les tests appelants.
 */
interface MetaCapiBody {
  data: Array<Record<string, unknown>>;
  test_event_code?: string;
  [key: string]: unknown;
}

function lastCallBody(): MetaCapiBody {
  const calls = vi.mocked(fetchWithRetry).mock.calls;
  const last = calls[calls.length - 1];
  if (!last) throw new Error('fetchWithRetry was not called');
  const [, init] = last;
  return JSON.parse(init.body as string) as MetaCapiBody;
}

/**
 * Premier event du dernier body envoyé. Asserte la présence et garantit
 * un type non-undefined aux appelants — élimine le besoin d'optional
 * chaining ou non-null assertions à chaque déréférencement de `data[0]`.
 */
function firstEvent(): Record<string, unknown> {
  const body = lastCallBody();
  const event = body.data[0];
  if (!event) throw new Error('Meta CAPI body has no event in data[0]');
  return event;
}

describe('meta provider', () => {
  it('supports mapped events', () => {
    expect(metaAdapter.supports('purchase')).toBe(true);
    expect(metaAdapter.supports('page_view')).toBe(true);
    expect(metaAdapter.supports('add_to_cart')).toBe(true);
    expect(metaAdapter.supports('view_item')).toBe(true);
    expect(metaAdapter.supports('begin_checkout')).toBe(true);
    expect(metaAdapter.supports('generate_lead')).toBe(true);
    expect(metaAdapter.supports('sign_up')).toBe(true);
    expect(metaAdapter.supports('nonexistent_event')).toBe(false);
  });

  it('skips dispatch when provider is disabled', async () => {
    const result = await metaAdapter.dispatch(provider({ status: 'disabled' }), ctx());
    expect(result.status).toBe('skipped');
    expect(result.error).toBe('provider_disabled');
  });

  it('skips dispatch when pixelId is missing', async () => {
    const result = await metaAdapter.dispatch(provider({ pixelId: null }), ctx());
    expect(result.status).toBe('skipped');
    expect(result.error).toBe('pixel_id_missing');
  });

  it('skips dispatch when capiToken is missing', async () => {
    vi.mocked(decryptCapiToken).mockReturnValueOnce(null);
    const result = await metaAdapter.dispatch(provider(), ctx());
    expect(result.status).toBe('skipped');
    expect(result.error).toBe('capi_token_missing');
  });

  it('sends correct payload to Meta Graph API for purchase', async () => {
    const result = await metaAdapter.dispatch(provider(), ctx());

    expect(result.status).toBe('sent');
    expect(result.httpStatus).toBe(200);

    expect(vi.mocked(fetchWithRetry)).toHaveBeenCalledTimes(1);
    const firstCall = vi.mocked(fetchWithRetry).mock.calls[0];
    if (!firstCall) throw new Error('fetchWithRetry was not called');
    const [url, init] = firstCall;
    expect(url).toContain('graph.facebook.com/v19.0/2179682406197934/events');
    expect(url).toContain('access_token=test-meta-capi-token-abc123');

    const body = JSON.parse(init.body as string);
    expect(body.data).toHaveLength(1);
    expect(body.test_event_code).toBe('TEST11989');

    const event = body.data[0];
    expect(event.event_name).toBe('Purchase');
    expect(event.event_id).toBe('evt_meta_dedup_1');
    expect(event.event_source_url).toBe('https://femiglow.ma/merci');
    expect(event.action_source).toBe('website');

    expect(event.user_data).toBeDefined();
    expect(event.user_data.external_id).toBeDefined();
    expect(event.user_data.client_ip_address).toBe('197.230.0.0');
    expect(event.user_data.fbp).toBe('fb.1.1684233600000.1234567890');
    expect(event.user_data.fbc).toBe('fb.1.1684233600000.abcdefgh');

    expect(event.custom_data).toBeDefined();
    expect(event.custom_data.currency).toBe('MAD');
    expect(event.custom_data.value).toBe(399);
    expect(event.custom_data.order_id).toBe('order-42');
  });

  it('user_data : IP et User-Agent en clair (jamais le hash du UA)', async () => {
    await metaAdapter.dispatch(
      provider(),
      ctx({ clientIp: '197.230.12.34', userAgent: 'Mozilla/5.0 (Linux; Android 14)' }),
    );
    const body = JSON.parse(vi.mocked(fetchWithRetry).mock.calls[0]![1].body as string);
    const ud = body.data[0].user_data;
    expect(ud.client_ip_address).toBe('197.230.12.34');
    expect(ud.client_user_agent).toBe('Mozilla/5.0 (Linux; Android 14)');
  });

  it('user_data : sans UA en clair, aucun client_user_agent (pas le hash)', async () => {
    await metaAdapter.dispatch(provider(), ctx({ userAgent: undefined }));
    const body = JSON.parse(vi.mocked(fetchWithRetry).mock.calls[0]![1].body as string);
    expect(body.data[0].user_data.client_user_agent).toBeUndefined();
  });

  it('user_data : IP serveur par défaut (0.0.0.0) jamais envoyée', async () => {
    await metaAdapter.dispatch(provider(), ctx({ ipAnonymized: '0.0.0.0', clientIp: undefined }));
    const body = JSON.parse(vi.mocked(fetchWithRetry).mock.calls[0]![1].body as string);
    expect(body.data[0].user_data.client_ip_address).toBeUndefined();
  });

  it('user_data : reprend le téléphone et le prénom hachés du navigateur', async () => {
    await metaAdapter.dispatch(
      provider(),
      ctx({
        identity: undefined,
        userData: {
          sha256_phone_number: 'a'.repeat(64),
          address: { sha256_first_name: 'b'.repeat(64), city: 'Rabat', country: 'MA' },
        },
      }),
    );
    const body = JSON.parse(vi.mocked(fetchWithRetry).mock.calls[0]![1].body as string);
    const ud = body.data[0].user_data;
    expect(ud.ph).toBe('a'.repeat(64));
    expect(ud.fn).toBe('b'.repeat(64));
    expect(ud.ct).toMatch(/^[0-9a-f]{64}$/);
    expect(ud.country).toMatch(/^[0-9a-f]{64}$/);
  });

  it('user_data : l’identité serveur prime sur celle du navigateur', async () => {
    await metaAdapter.dispatch(
      provider(),
      ctx({
        identity: { phone: '+212600000000' },
        userData: { sha256_phone_number: 'a'.repeat(64) },
      }),
    );
    const body = JSON.parse(vi.mocked(fetchWithRetry).mock.calls[0]![1].body as string);
    expect(body.data[0].user_data.ph).not.toBe('a'.repeat(64));
    expect(body.data[0].user_data.ph).toMatch(/^[0-9a-f]{64}$/);
  });

  it('maps items array to Meta contents format', async () => {
    await metaAdapter.dispatch(provider(), ctx());

    const customData = firstEvent().custom_data as Record<string, unknown>;
    expect(customData.contents).toEqual([
      { id: 'kit-1', quantity: 1, item_price: 399 },
    ]);
    expect(customData.content_ids).toEqual(['kit-1']);
    expect(customData.content_type).toBe('product');
    expect(customData.num_items).toBe(1);
  });

  it('handles lead events with generate_lead mapping', async () => {
    await metaAdapter.dispatch(provider(), ctx({
      eventName: 'generate_lead',
      eventId: 'evt_lead_1',
      params: { content_name: 'Formulaire contact' },
    }));

    expect(firstEvent().event_name).toBe('Lead');
  });

  it('handles add_to_cart event', async () => {
    await metaAdapter.dispatch(provider(), ctx({
      eventName: 'add_to_cart',
      eventId: 'evt_atc_1',
      params: {
        currency: 'MAD',
        value: 399,
        items: [{ item_id: 'kit-1', item_category: 'beauty', price: 399, quantity: 1 }],
      },
    }));

    expect(firstEvent().event_name).toBe('AddToCart');
  });

  it('omits test_event_code when not set', async () => {
    await metaAdapter.dispatch(provider({ testEventCode: null }), ctx());

    expect(lastCallBody().test_event_code).toBeUndefined();
  });

  it('returns failed status on API error', async () => {
    vi.mocked(fetchWithRetry).mockResolvedValueOnce({
      ok: false,
      status: 400,
      body: '{"error":{"message":"Invalid token"}}',
      attempts: 1,
      durationMs: 0,
    });

    const result = await metaAdapter.dispatch(provider(), ctx());
    expect(result.status).toBe('failed');
    expect(result.httpStatus).toBe(400);
    expect(result.error).toContain('Invalid token');
  });

  it('returns client snippet with pixel ID', () => {
    const snippet = metaAdapter.clientSnippet!(provider());
    expect(snippet).toContain('2179682406197934');
    expect(snippet).toContain("fbq('init'");
    expect(snippet).toContain("fbq('track','PageView')");
  });

  it('returns null snippet for disabled provider', () => {
    expect(metaAdapter.clientSnippet!(provider({ status: 'disabled' }))).toBeNull();
    expect(metaAdapter.clientSnippet!(provider({ pixelId: null }))).toBeNull();
  });

  it('returns CSP hosts for Meta', () => {
    const hosts = metaAdapter.cspHosts();
    expect(hosts.scriptSrc).toContain('https://connect.facebook.net');
    expect(hosts.connectSrc).toContain('https://www.facebook.com');
    expect(hosts.connectSrc).toContain('https://graph.facebook.com');
  });
});

describe('metaAdapter.dispatch — Purchase guard (P1.2)', () => {
  it('dispatches when params already have valid value+currency', async () => {
    const result = await metaAdapter.dispatch(provider(), ctx());
    expect(result.status).toBe('sent');
    expect(vi.mocked(enrichPurchase)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetchWithRetry)).toHaveBeenCalledTimes(1);
    const customData = firstEvent().custom_data as Record<string, unknown>;
    expect(customData.value).toBe(399);
    expect(customData.currency).toBe('MAD');
  });

  it('skips with purchase_value_currency_invalid when enrich returns unavailable', async () => {
    vi.mocked(enrichPurchase).mockResolvedValueOnce({ source: 'unavailable' });
    const result = await metaAdapter.dispatch(
      provider(),
      ctx({ params: { transaction_id: 'ord_unknown' } }),
    );
    expect(result.status).toBe('skipped');
    expect(result.error).toBe('purchase_value_currency_invalid');
    expect(vi.mocked(fetchWithRetry)).not.toHaveBeenCalled();
  });

  it('uses DB-enriched value/currency when params are incomplete', async () => {
    vi.mocked(enrichPurchase).mockResolvedValueOnce({
      value: 250,
      currency: 'USD',
      source: 'db',
    });
    const result = await metaAdapter.dispatch(
      provider(),
      ctx({ params: { transaction_id: 'ord_db_only' } }),
    );
    expect(result.status).toBe('sent');
    const customData = firstEvent().custom_data as Record<string, unknown>;
    expect(customData.value).toBe(250);
    expect(customData.currency).toBe('USD');
  });

  it('also guards the purchase_server event (Stripe webhook)', async () => {
    vi.mocked(enrichPurchase).mockResolvedValueOnce({ source: 'unavailable' });
    const result = await metaAdapter.dispatch(
      provider(),
      ctx({ eventName: 'purchase_server', params: { payment_intent_id: 'pi_xxx' } }),
    );
    expect(result.status).toBe('skipped');
    expect(result.error).toBe('purchase_value_currency_invalid');
  });

  it('does NOT call enrich for non-purchase events', async () => {
    await metaAdapter.dispatch(
      provider(),
      ctx({ eventName: 'view_item', params: { value: 320, currency: 'MAD' } }),
    );
    expect(vi.mocked(enrichPurchase)).not.toHaveBeenCalled();
  });

  it('preserves the original ctx.params (no mutation)', async () => {
    vi.mocked(enrichPurchase).mockResolvedValueOnce({
      value: 250,
      currency: 'USD',
      source: 'db',
    });
    const original = { transaction_id: 'ord_x' };
    const c = ctx({ params: original });
    await metaAdapter.dispatch(provider(), c);
    expect(c.params).toBe(original);
    expect(c.params).toEqual({ transaction_id: 'ord_x' });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Upsell « 2e kit » (UPS-044, D12, AR20) — docs/upsell-duo/08-suivi-analytique/
// valeur-achat-pixels.md §4. `num_items` en unités, `contents` regroupé par
// identifiant, liste blanche des paramètres de l'achat.
// ─────────────────────────────────────────────────────────────────────────────

/** `custom_data` du dernier envoi, tel qu'il part (octets). */
function customDataBrut(): string {
  return JSON.stringify(firstEvent().custom_data);
}

async function customDataDe(
  eventName: string,
  params: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  await metaAdapter.dispatch(provider(), ctx({ eventName, params }));
  return firstEvent().custom_data as Record<string, unknown>;
}

/** L'achat du formulaire /kit d'aujourd'hui (`buildPurchaseEvent`), 1 kit avec GLOW99. */
const ACHAT_KIT = {
  form_id: 'wizard_kit',
  form_mode: 'wizard_embed',
  step_name: 'thank_you',
  variant_key: 'B',
  lead_id: 'cl_k2m8x4c7v1b9n3q5',
  schema_version: 'v1',
  transaction_id: 'ord_k2m8x4c7v1b9n3q5w0ez',
  currency: 'MAD',
  value: 134,
  items: [
    { item_id: 'FEMI-KIT-100', item_name: 'Pack FemiGlow', price: 99, quantity: 1, currency: 'MAD' },
  ],
  coupon: 'GLOW99',
  payment_type: 'cod',
  meta_purchase_eid: 'jp_0193a7c2',
  step2_variant: 'v2',
} as const;

const LIGNE_KIT_DUO = {
  item_id: 'FEMI-KIT-100',
  item_name: 'Kit duo',
  item_variant: 'upsell',
  price: 59,
  quantity: 1,
  currency: 'MAD',
} as const;

// Relevées sur le code d'avant ce travail (b51660cb + lots 0 et 1), le 10/12/2026.
const AVANT_ACHAT_KIT = 
  '{"form_id":"wizard_kit","form_mode":"wizard_embed","step_name":"thank_you","variant_key":"B","lead_id":"cl_k2m8x4c7v1b9n3q5","schema_version":"v1","transaction_id":"ord_k2m8x4c7v1b9n3q5w0ez","currency":"MAD","value":134,"items":[{"item_id":"FEMI-KIT-100","item_name":"Pack FemiGlow","price":99,"quantity":1,"currency":"MAD"}],"coupon":"GLOW99","payment_type":"cod","meta_purchase_eid":"jp_0193a7c2","step2_variant":"v2","order_id":"ord_k2m8x4c7v1b9n3q5w0ez","contents":[{"id":"FEMI-KIT-100","quantity":1,"item_price":99}],"content_ids":["FEMI-KIT-100"],"content_type":"product","num_items":1}';
const AVANT_ACHAT_COMMANDER = 
  '{"transaction_id":"ord_commander_1","currency":"MAD","value":234,"payment_type":"cod","form_id":"commander","form_mode":"legacy_cart","step_name":"thank_you","lead_id":"cl_commander_1","meta_purchase_eid":"jp_commander_1","items":[{"item_id":"prod_kit","item_name":"Pack FemiGlow","price":199,"quantity":1}],"order_id":"ord_commander_1","contents":[{"id":"prod_kit","quantity":1,"item_price":199}],"content_ids":["prod_kit"],"content_type":"product","num_items":1}';
const AVANT_ACHAT_MERCI = 
  '{"transaction_id":"ord_merci_1","currency":"MAD","value":234,"shipping":35,"items":[{"item_id":"prod_kit","item_name":"Pack FemiGlow","price":199,"quantity":1}],"order_id":"ord_merci_1","contents":[{"id":"prod_kit","quantity":1,"item_price":199}],"content_ids":["prod_kit"],"content_type":"product","num_items":1}';
const AVANT_ACHAT_STRIPE = 
  '{"value":19900,"currency":"EUR","payment_intent_id":"pi_123","stripe_event_type":"payment_intent.succeeded"}';
const AVANT_AJOUT_PANIER = 
  '{"currency":"MAD","value":199,"cta_position":"hero","items":[{"item_id":"FEMI-KIT-100","item_name":"Pack FemiGlow","price":199,"quantity":1}],"contents":[{"id":"FEMI-KIT-100","quantity":1,"item_price":199}],"content_ids":["FEMI-KIT-100"],"content_type":"product","num_items":1}';
const AVANT_LEAD = 
  '{"currency":"MAD","value":99,"lead_id":"cl_1","method":"abandoned_cart","meta_purchase_eid":"jp_1"}';
const AVANT_INTENTION = 
  '{"currency":"MAD","items":[{"item_id":"FEMI-KIT-100","item_name":"Pack FemiGlow"}],"contents":[{"id":"FEMI-KIT-100","quantity":1}],"content_ids":["FEMI-KIT-100"],"content_type":"product","num_items":1}';

/** Comme le vrai `enrichPurchase` quand l'événement porte une valeur valide : il la rend telle quelle. */
function valeurDeLEvenement(): void {
  vi.mocked(enrichPurchase).mockImplementation(async (params) => ({
    value: params.value as number,
    currency: params.currency as string,
    source: 'params',
  }));
}

describe('meta — sans 2e kit : custom_data identique à aujourd’hui, octet pour octet', () => {
  beforeEach(valeurDeLEvenement);

  it('achat du formulaire /kit, une ligne', async () => {
    await metaAdapter.dispatch(provider(), ctx({ params: { ...ACHAT_KIT } }));
    expect(customDataBrut()).toBe(AVANT_ACHAT_KIT);
  });

  it('achat de /commander (CheckoutFlow), une ligne', async () => {
    await metaAdapter.dispatch(
      provider(),
      ctx({
        params: {
          transaction_id: 'ord_commander_1',
          currency: 'MAD',
          value: 234,
          payment_type: 'cod',
          form_id: 'commander',
          form_mode: 'legacy_cart',
          step_name: 'thank_you',
          lead_id: 'cl_commander_1',
          meta_purchase_eid: 'jp_commander_1',
          items: [{ item_id: 'prod_kit', item_name: 'Pack FemiGlow', price: 199, quantity: 1 }],
        },
      }),
    );
    expect(customDataBrut()).toBe(AVANT_ACHAT_COMMANDER);
  });

  it('achat de la page de remerciement (MerciClient), avec livraison', async () => {
    await metaAdapter.dispatch(
      provider(),
      ctx({
        params: {
          transaction_id: 'ord_merci_1',
          currency: 'MAD',
          value: 234,
          shipping: 35,
          items: [{ item_id: 'prod_kit', item_name: 'Pack FemiGlow', price: 199, quantity: 1 }],
        },
      }),
    );
    expect(customDataBrut()).toBe(AVANT_ACHAT_MERCI);
  });

  it('achat serveur Stripe (purchase_server), sans ligne', async () => {
    await metaAdapter.dispatch(
      provider(),
      ctx({
        eventName: 'purchase_server',
        params: {
          value: 19900,
          currency: 'EUR',
          payment_intent_id: 'pi_123',
          stripe_event_type: 'payment_intent.succeeded',
        },
      }),
    );
    expect(customDataBrut()).toBe(AVANT_ACHAT_STRIPE);
  });

  it('add_to_cart garde tous ses paramètres (la liste blanche vise l’achat)', async () => {
    await metaAdapter.dispatch(
      provider(),
      ctx({
        eventName: 'add_to_cart',
        params: {
          currency: 'MAD',
          value: 199,
          cta_position: 'hero',
          items: [{ item_id: 'FEMI-KIT-100', item_name: 'Pack FemiGlow', price: 199, quantity: 1 }],
        },
      }),
    );
    expect(customDataBrut()).toBe(AVANT_AJOUT_PANIER);
  });

  it('generate_lead garde tous ses paramètres', async () => {
    await metaAdapter.dispatch(
      provider(),
      ctx({
        eventName: 'generate_lead',
        params: { currency: 'MAD', value: 99, lead_id: 'cl_1', method: 'abandoned_cart', meta_purchase_eid: 'jp_1' },
      }),
    );
    expect(customDataBrut()).toBe(AVANT_LEAD);
  });

  it('ligne sans prix ni quantité : item_price absent, quantité 1, comme avant', async () => {
    await metaAdapter.dispatch(
      provider(),
      ctx({
        eventName: 'checkout_intent',
        params: { currency: 'MAD', items: [{ item_id: 'FEMI-KIT-100', item_name: 'Pack FemiGlow' }] },
      }),
    );
    expect(customDataBrut()).toBe(AVANT_INTENTION);
  });
});

describe('meta — achat avec le 2e kit (D12, AR20)', () => {
  beforeEach(valeurDeLEvenement);

  it('kit + kit duo du même SKU : une entrée, quantité 2, num_items 2', async () => {
    const customData = await customDataDe('purchase', {
      ...ACHAT_KIT,
      value: 193,
      items: [...ACHAT_KIT.items, LIGNE_KIT_DUO],
      upsell_selected: true,
      upsell_value: 59,
      upsell_arm: 'uar_b7n4x0s2k9d1f6h3j5lq',
    });
    expect(customData.contents).toEqual([{ id: 'FEMI-KIT-100', quantity: 2, item_price: 79 }]);
    expect(customData.content_ids).toEqual(['FEMI-KIT-100']);
    expect(customData.content_type).toBe('product');
    expect(customData.num_items).toBe(2);
    expect(customData.value).toBe(193);
    // Les lignes d'origine restent lisibles, comme aujourd'hui.
    expect(customData.items).toEqual([...ACHAT_KIT.items, LIGNE_KIT_DUO]);
  });

  it('upsell_selected, upsell_value, upsell_arm ne partent pas dans custom_data', async () => {
    const customData = await customDataDe('purchase', {
      ...ACHAT_KIT,
      value: 193,
      items: [...ACHAT_KIT.items, LIGNE_KIT_DUO],
      upsell_selected: true,
      upsell_value: 59,
      upsell_arm: 'uar_b7n4x0s2k9d1f6h3j5lq',
    });
    expect('upsell_selected' in customData).toBe(false);
    expect('upsell_value' in customData).toBe(false);
    expect('upsell_arm' in customData).toBe(false);
    expect(customDataBrut()).not.toContain('upsell_');
  });

  it('fiche du témoin ou case non cochée : custom_data d’aujourd’hui, octet pour octet', async () => {
    await metaAdapter.dispatch(
      provider(),
      ctx({
        params: { ...ACHAT_KIT, upsell_selected: false, upsell_value: 0, upsell_arm: 'uar_b7n4x0s2k9d1f6h3j5lq' },
      }),
    );
    expect(customDataBrut()).toBe(AVANT_ACHAT_KIT);
  });

  it('une clé nouvelle n’atteint Meta que si elle entre dans la liste', async () => {
    const customData = await customDataDe('purchase', { ...ACHAT_KIT, cle_inconnue: 'x' });
    expect('cle_inconnue' in customData).toBe(false);
    for (const cle of ['upsell_selected', 'upsell_value', 'upsell_arm']) {
      expect(META_CUSTOM_DATA_KEYS as readonly string[]).not.toContain(cle);
    }
    for (const cle of Object.keys(ACHAT_KIT)) {
      expect(META_CUSTOM_DATA_KEYS as readonly string[]).toContain(cle);
    }
  });

  it('deux SKU différents (offre d’un autre produit) : deux entrées', async () => {
    const customData = await customDataDe('purchase', {
      ...ACHAT_KIT,
      items: [
        ...ACHAT_KIT.items,
        { item_id: 'FEMI-SERUM-30', item_name: 'Sérum', item_variant: 'upsell', price: 79, quantity: 2 },
      ],
    });
    expect(customData.contents).toEqual([
      { id: 'FEMI-KIT-100', quantity: 1, item_price: 99 },
      { id: 'FEMI-SERUM-30', quantity: 2, item_price: 79 },
    ]);
    expect(customData.content_ids).toEqual(['FEMI-KIT-100', 'FEMI-SERUM-30']);
    expect(customData.num_items).toBe(3);
  });

  it('une ligne de quantité 2 : num_items compte les unités (2)', async () => {
    const customData = await customDataDe('purchase', {
      ...ACHAT_KIT,
      items: [{ ...ACHAT_KIT.items[0], quantity: 2 }],
    });
    expect(customData.contents).toEqual([{ id: 'FEMI-KIT-100', quantity: 2, item_price: 99 }]);
    expect(customData.num_items).toBe(2);
  });

  it('ligne sans quantity : comptée pour 1, y compris dans un regroupement', async () => {
    const seule = await customDataDe('purchase', {
      ...ACHAT_KIT,
      items: [{ item_id: 'FEMI-KIT-100', item_name: 'Pack FemiGlow', price: 99 }],
    });
    expect(seule.contents).toEqual([{ id: 'FEMI-KIT-100', quantity: 1, item_price: 99 }]);
    expect(seule.num_items).toBe(1);

    const regroupees = await customDataDe('purchase', {
      ...ACHAT_KIT,
      items: [
        { item_id: 'FEMI-KIT-100', item_name: 'Pack FemiGlow', price: 199 },
        { item_id: 'FEMI-KIT-100', item_name: 'Kit duo', price: 99 },
      ],
    });
    expect(regroupees.contents).toEqual([{ id: 'FEMI-KIT-100', quantity: 2, item_price: 149 }]);
    expect(regroupees.num_items).toBe(2);
  });

  it('prix moyen arrondi au centime ; sans aucun prix, item_price absent', async () => {
    const moyenne = await customDataDe('purchase', {
      ...ACHAT_KIT,
      items: [
        { item_id: 'FEMI-KIT-100', item_name: 'Pack FemiGlow', price: 100, quantity: 2 },
        { item_id: 'FEMI-KIT-100', item_name: 'Kit duo', price: 50, quantity: 1 },
      ],
    });
    expect(moyenne.contents).toEqual([{ id: 'FEMI-KIT-100', quantity: 3, item_price: 83.33 }]);

    const sansPrix = await customDataDe('purchase', {
      ...ACHAT_KIT,
      items: [
        { item_id: 'FEMI-KIT-100', item_name: 'Pack FemiGlow' },
        { item_id: 'FEMI-KIT-100', item_name: 'Kit duo' },
      ],
    });
    expect(sansPrix.contents).toEqual([{ id: 'FEMI-KIT-100', quantity: 2 }]);
  });

  it('le regroupement vaut aussi hors achat (add_payment_info avec le panier composé)', async () => {
    const customData = await customDataDe('add_payment_info', {
      currency: 'MAD',
      value: 158,
      payment_type: 'cod',
      items: [...ACHAT_KIT.items, LIGNE_KIT_DUO],
    });
    expect(customData.contents).toEqual([{ id: 'FEMI-KIT-100', quantity: 2, item_price: 79 }]);
    expect(customData.num_items).toBe(2);
  });
});
