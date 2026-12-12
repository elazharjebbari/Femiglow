import { decryptCapiToken } from '@/lib/db/queries/tracking/providers';
import type { TrackingProvider, TrackingProviderResult } from '@/lib/db/types';
import { enrichPurchase } from './_enrich-purchase';
import { hashIdentity, normalizeName, sha256Hex } from './hashing';
import { isEventSupported } from './event-mapping';
import { getMappedName, isMetaCustomEvent } from './get-mapped-name';
import { fetchWithRetry } from './retry';
import type { DispatchContext, ProviderAdapter } from './types';
// Sprint 4 A2 — Batching async via Redis buffer (cf. capi-flush cron).
import { LIVE_CAPI_BATCHING } from '@/lib/feature-flags/live-systems';
import { pushToBatch } from '@/lib/tracking/server/capi-buffer';

const GRAPH_API_VERSION = 'v19.0';
const PURCHASE_EVENT_NAMES = new Set(['purchase', 'purchase_server']);

/**
 * `user_data` Meta CAPI. Meta exige l'IP et le User-Agent EN CLAIR : un UA
 * haché ou une IP tronquée ne matchent rien, et sans pixel navigateur l'achat
 * ne peut alors pas être rattaché au clic publicitaire.
 *
 * Identité : `ctx.userData` (déjà hachée dans le navigateur, ex. téléphone du
 * formulaire COD) sert de base ; `ctx.identity` (en clair, hachée ici) prime.
 */
function buildUserData(ctx: DispatchContext): Record<string, unknown> {
  const hashed = hashIdentity(ctx.identity ?? {});
  const browser = ctx.userData ?? {};
  const address = browser.address ?? {};
  const fromBrowser: Record<string, string> = {};
  if (browser.sha256_email_address) fromBrowser.em = browser.sha256_email_address;
  if (browser.sha256_phone_number) fromBrowser.ph = browser.sha256_phone_number;
  if (address.sha256_first_name) fromBrowser.fn = address.sha256_first_name;
  if (address.sha256_last_name) fromBrowser.ln = address.sha256_last_name;
  if (address.city) fromBrowser.ct = sha256Hex(normalizeName(address.city));
  if (address.country) fromBrowser.country = sha256Hex(normalizeName(address.country));
  const externalId = ctx.externalId ?? ctx.userId ?? ctx.anonymousId;
  const ip = ctx.clientIp ?? (ctx.ipAnonymized !== '0.0.0.0' ? ctx.ipAnonymized : undefined);
  return {
    ...fromBrowser,
    ...hashed,
    external_id: sha256Hex(externalId),
    ...(ip ? { client_ip_address: ip } : {}),
    ...(ctx.userAgent ? { client_user_agent: ctx.userAgent } : {}),
    fbp: ctx.fbp,
    fbc: ctx.fbc,
  };
}

/**
 * AR20 — liste blanche des paramètres d'un achat recopiés dans `custom_data`.
 * Ce sont les clés envoyées avant l'upsell par les émetteurs de `purchase`
 * (formulaire /kit, /commander, page de remerciement) et de `purchase_server`
 * (Stripe). `upsell_selected`, `upsell_value` et `upsell_arm` n'y figurent
 * pas : ils restent dans le `dataLayer` et dans les événements internes (D12).
 * Une clé nouvelle n'atteint Meta que si on l'ajoute ici.
 */
export const META_CUSTOM_DATA_KEYS = [
  'form_id',
  'form_mode',
  'step_name',
  'variant_key',
  'lead_id',
  'schema_version',
  'transaction_id',
  'currency',
  'value',
  'items',
  'tax',
  'shipping',
  'coupon',
  'payment_type',
  'meta_purchase_eid',
  'step2_variant',
  'payment_intent_id',
  'stripe_event_type',
] as const;

const META_CUSTOM_DATA_KEY_SET: ReadonlySet<string> = new Set(META_CUSTOM_DATA_KEYS);

type TrackedItem = Record<string, unknown>;

/** Unités d'une ligne : sa quantité si elle est valide, sinon 1. */
function itemUnits(item: TrackedItem): number {
  return typeof item.quantity === 'number' && item.quantity > 0 ? item.quantity : 1;
}

/**
 * `contents`, `content_ids` et `num_items` (D12, AR20). Une entrée par produit :
 * deux lignes du même identifiant (kit + kit duo) sont réunies, au prix moyen.
 * Une ligne seule de son identifiant est rendue comme avant l'upsell.
 */
function buildContents(rawItems: unknown[]): {
  contents: Array<Record<string, unknown>>;
  contentIds: unknown[];
  numItems: number;
} {
  const groups: Array<{ id: unknown; lines: TrackedItem[] }> = [];
  const byId = new Map<string, { id: unknown; lines: TrackedItem[] }>();
  let numItems = 0;
  for (const raw of rawItems) {
    const item: TrackedItem = raw && typeof raw === 'object' ? (raw as TrackedItem) : {};
    numItems += itemUnits(item);
    const id = item.item_id;
    const key = typeof id === 'string' || typeof id === 'number' ? String(id) : null;
    const existing = key === null ? undefined : byId.get(key);
    if (existing) {
      existing.lines.push(item);
      continue;
    }
    const group = { id, lines: [item] };
    groups.push(group);
    if (key !== null) byId.set(key, group);
  }
  const contents = groups.map((group) => {
    const first = group.lines[0];
    if (group.lines.length === 1 && first) {
      return { id: first.item_id, quantity: first.quantity ?? 1, item_price: first.price };
    }
    const quantity = group.lines.reduce((n, line) => n + itemUnits(line), 0);
    const priced = group.lines.some((line) => typeof line.price === 'number');
    const amount = group.lines.reduce(
      (n, line) => n + (typeof line.price === 'number' ? line.price : 0) * itemUnits(line),
      0,
    );
    return {
      id: group.id,
      quantity,
      item_price: priced ? Math.round((amount / quantity) * 100) / 100 : undefined,
    };
  });
  return { contents, contentIds: groups.map((group) => group.id), numItems };
}

function buildCustomData(eventName: string, params: Record<string, unknown>): Record<string, unknown> {
  let out: Record<string, unknown>;
  if (PURCHASE_EVENT_NAMES.has(eventName)) {
    // Liste blanche (AR20), dans l'ordre des paramètres reçus.
    out = {};
    for (const [key, value] of Object.entries(params)) {
      if (META_CUSTOM_DATA_KEY_SET.has(key)) out[key] = value;
    }
  } else {
    out = { ...params };
  }
  if (eventName === 'purchase' && params.transaction_id) {
    out.order_id = String(params.transaction_id);
  }
  if (Array.isArray(params.items)) {
    const { contents, contentIds, numItems } = buildContents(params.items as unknown[]);
    out.contents = contents;
    out.content_ids = contentIds;
    out.content_type = 'product';
    out.num_items = numItems; // unités, pas lignes (D12)
  }
  return out;
}

export const metaAdapter: ProviderAdapter = {
  kind: 'meta',
  supports(eventName: string): boolean {
    return isEventSupported(eventName, 'meta');
  },
  async dispatch(provider: TrackingProvider, ctx: DispatchContext): Promise<TrackingProviderResult> {
    const startedAt = Date.now();
    if (provider.status !== 'enabled') {
      return { status: 'skipped', latencyMs: 0, attempts: 0, error: 'provider_disabled' };
    }
    if (!provider.pixelId) {
      return { status: 'skipped', latencyMs: 0, attempts: 0, error: 'pixel_id_missing' };
    }
    const accessToken = decryptCapiToken(provider);
    if (!accessToken) {
      return { status: 'skipped', latencyMs: 0, attempts: 0, error: 'capi_token_missing' };
    }
    const eventNameMapped = getMappedName(ctx, 'meta');
    if (!eventNameMapped) {
      return { status: 'skipped', latencyMs: 0, attempts: 0, error: 'event_unmapped' };
    }
    // Guard Purchase value/currency : sans value > 0 + currency 3-lettres, Meta
    // dégrade le ROAS. On enrichit depuis la DB orders puis on skippe si
    // toujours invalide (cf. docs/meta-quality-audit-2026-05/§2 root cause A).
    let params = ctx.params;
    if (PURCHASE_EVENT_NAMES.has(ctx.eventName)) {
      const enriched = await enrichPurchase(params);
      if (enriched.source === 'unavailable') {
        return {
          status: 'skipped',
          latencyMs: Date.now() - startedAt,
          attempts: 0,
          error: 'purchase_value_currency_invalid',
        };
      }
      params = { ...params, value: enriched.value, currency: enriched.currency };
    }
    const ts = Math.floor(ctx.receivedAt.getTime() / 1000);
    // Si l'admin a marqué isCustom=true, on envoie via trackCustom de la
    // CAPI Meta : le `event_name` reste personnalisé, mais on flag dans
    // custom_data pour cohérence client/serveur (les events client gtag
    // utilisent fbq('trackCustom', name)).
    const isCustom = isMetaCustomEvent(ctx);
    const payload = {
      data: [
        {
          event_name: eventNameMapped,
          event_time: ts,
          event_id: ctx.eventId,
          event_source_url: ctx.pageUrl,
          action_source: 'website',
          user_data: buildUserData(ctx),
          custom_data: {
            ...buildCustomData(ctx.eventName, params),
            ...(isCustom ? { fg_custom_event: true } : {}),
          },
        },
      ],
      ...(provider.testEventCode ? { test_event_code: provider.testEventCode } : {}),
    };
    const url = `https://graph.facebook.com/${GRAPH_API_VERSION}/${provider.pixelId}/events?access_token=${encodeURIComponent(accessToken)}`;

    // Sprint 4 A2 — Si batching activé, push dans Redis buffer au lieu
    // de fetch direct. Le cron `/api/cron/tracking/capi-flush` envoie le
    // batch toutes les minutes. Réduit la latence ingest /api/track P95
    // de ~500ms à <100ms et améliore le match rate Meta (timing optimisé).
    // Référence : docs/live-systems-fix-2026-05/08-system-tracking.md
    if (LIVE_CAPI_BATCHING === 'on') {
      const buffered = await pushToBatch('meta', { url, body: payload });
      if (buffered) {
        return {
          status: 'sent', // sent = buffered for async dispatch
          httpStatus: 202, // Accepted
          attempts: 0,
          latencyMs: Date.now() - startedAt,
        };
      }
      // Si push Redis fail (Redis down) → fallback dispatch direct
    }

    const result = await fetchWithRetry(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return {
      status: result.ok ? 'sent' : 'failed',
      httpStatus: result.status,
      attempts: result.attempts,
      latencyMs: Date.now() - startedAt,
      error: result.ok ? undefined : result.body.slice(0, 200),
    };
  },
  clientSnippet(provider: TrackingProvider): string | null {
    if (provider.status !== 'enabled' || !provider.pixelId) return null;
    return `!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${provider.pixelId}');fbq('track','PageView');`;
  },
  cspHosts() {
    return {
      scriptSrc: ['https://connect.facebook.net'],
      connectSrc: ['https://www.facebook.com', 'https://graph.facebook.com'],
    };
  },
};
