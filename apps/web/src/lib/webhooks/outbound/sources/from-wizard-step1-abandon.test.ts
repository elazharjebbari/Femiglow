import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { ChatLeadRow } from '@/lib/chat/db/schema';
import { resetMemoryStore } from '@/lib/db/client';
import type { UpsellLeadState } from '@/lib/upsell/contracts';
import { http, HttpResponse, server } from '@/test/msw/server';

const envMock = vi.hoisted(() => ({
  OUTBOUND_WEBHOOK_URL: 'https://hook.example.com/lead-step1-abandon' as string | undefined,
  OUTBOUND_WEBHOOK_SECRET: 'dev-secret-min-32-chars-for-tests',
  CHAT_LEAD_WEBHOOK_URL: undefined as string | undefined,
  CHAT_LEAD_WEBHOOK_SECRET: undefined as string | undefined,
  WEBHOOK_SECRET_KEY: 'webhook-secret-key-32-chars-for-tests',
  LOG_LEVEL: 'error' as const,
}));

vi.mock('@/lib/env', () => ({ env: envMock }));
vi.mock('@/lib/logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { outboundPayloadSchema } from '../payload';
import { dispatchLeadStep1AbandonWebhook } from './from-wizard-step1-abandon';

function makeLead(overrides: Partial<ChatLeadRow> = {}): ChatLeadRow {
  const now = new Date('2026-05-14T10:00:00Z');
  return {
    id: 'cl_step1',
    sessionId: 'cs_step1',
    triggeringMessageId: null,
    triggerReason: 'purchase-intent',
    firstName: 'Nadia',
    phoneE164: '+212612345678',
    phoneRaw: '0612345678',
    note: null,
    consentVersion: '2026-05',
    consentAt: now,
    visitorId: null,
    fingerprintHash: null,
    page: '/kit',
    referrer: null,
    utm: null,
    language: 'fr',
    intentAtCapture: null,
    snapshotMessages: [],
    webhookStatus: 'pending',
    webhookAttempts: 0,
    webhookLastError: null,
    webhookSentAt: null,
    handledBy: null,
    handledAt: null,
    outcome: 'pending',
    convertedOrderId: null,
    lastName: 'B.',
    email: 'nadia@example.com',
    emailVerifiedAt: null,
    emailConsent: false,
    shippingCity: null,
    shippingAddressLine1: null,
    shippingAddressLine2: null,
    shippingPostalCode: null,
    shippingCountry: null,
    shippingNotes: null,
    preferredPaymentMethod: null,
    source: 'wizard_kit',
    formId: 'kit',
    formMode: 'wizard_cart',
    variantKey: null,
    gclid: null,
    fbp: null,
    fbc: null,
    cartSnapshot: null,
    cartTotalCents: 19900,
    cartCurrency: 'mad',
    lastTouchedStep: 'lead',
    leadCapturedAt: now,
    addressCompletedAt: null,
    paymentSelectedAt: null,
    purchasedAt: null,
    abandonWebhookAt: null,
    step2WebhookAt: null,
    step1AbandonWebhookAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  } as ChatLeadRow;
}

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  vi.clearAllMocks();
  resetMemoryStore();
  envMock.OUTBOUND_WEBHOOK_URL = 'https://hook.example.com/lead-step1-abandon';
});
afterAll(() => server.close());

describe('dispatchLeadStep1AbandonWebhook', () => {
  it('envoie un payload minimal stable avec source et idempotency dédiées', async () => {
    const captured: { body?: Record<string, unknown>; event?: string | null; idem?: string | null } = {};
    server.use(
      http.post('https://hook.example.com/lead-step1-abandon', async ({ request }) => {
        captured.body = (await request.json()) as Record<string, unknown>;
        captured.event = request.headers.get('x-femiglow-event');
        captured.idem = request.headers.get('idempotency-key');
        return HttpResponse.json({ ok: true });
      }),
    );

    await expect(dispatchLeadStep1AbandonWebhook(makeLead())).resolves.toMatchObject({
      status: 'sent',
      responseStatus: 200,
    });
    expect(captured.event).toBe('lead.step1_abandoned');
    expect(captured.idem).toBe('lead-step1-abandon:cl_step1');
    expect(captured.body).toMatchObject({
      id: 'lead-step1-abandon:cl_step1',
      full_name: 'Nadia B.',
      phone: '0612345678',
      source: 'Website',
      email: 'nadia@example.com',
      currency: 'MAD',
      quantity: 1,
      note: 'step1-abandoned | form:kit',
      source_channel: 'Non tracé · abandon',
    });
  });

  it('skip sans requête externe si le téléphone est invalide', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    await expect(
      dispatchLeadStep1AbandonWebhook(makeLead({ phoneE164: '', phoneRaw: 'abc' })),
    ).resolves.toMatchObject({ status: 'skipped', lastError: 'invalid-phone:invalid' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('dispatche vers endpoint admin subscri lead.step1_abandoned', async () => {
    envMock.OUTBOUND_WEBHOOK_URL = undefined;
    const { createWebhookEndpoint } = await import('@/lib/db/queries/webhook-endpoints');
    await createWebhookEndpoint({
      url: 'https://hook.example.com/admin-abandon',
      events: ['lead.step1_abandoned'],
      description: 'admin step1-abandon endpoint',
    });
    const captured: { eventName?: string; payload?: Record<string, unknown>; idem?: string | null } = {};
    server.use(
      http.post('https://hook.example.com/admin-abandon', async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        captured.eventName = body.event_name as string;
        captured.payload = body;
        captured.idem = request.headers.get('idempotency-key');
        return HttpResponse.json({ ok: true });
      }),
    );

    const result = await dispatchLeadStep1AbandonWebhook(makeLead());

    expect(result.status).toBe('sent');
    expect(captured.eventName).toBe('lead.step1_abandoned');
    expect(captured.payload).toMatchObject({
      event_name: 'lead.step1_abandoned',
      webhook_source: 'lead-step1-abandon',
      source_id: 'cl_step1',
    });
    expect(captured.idem).toBe('lead.step1_abandoned:lead-step1-abandon:cl_step1');
  });

  it('retourne disabled quand aucun endpoint et aucun outbound URL', async () => {
    envMock.OUTBOUND_WEBHOOK_URL = undefined;
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const result = await dispatchLeadStep1AbandonWebhook(makeLead());

    expect(result.status).toBe('disabled');
    expect(result.lastError).toBe('no-endpoint-configured');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('préfère endpoint admin sur outbound URL', async () => {
    const { createWebhookEndpoint } = await import('@/lib/db/queries/webhook-endpoints');
    await createWebhookEndpoint({
      url: 'https://hook.example.com/admin-abandon',
      events: ['lead.step1_abandoned'],
      description: 'admin step1-abandon endpoint',
    });
    let adminCalled = false;
    let outboundCalled = false;
    server.use(
      http.post('https://hook.example.com/admin-abandon', () => {
        adminCalled = true;
        return HttpResponse.json({ ok: true });
      }),
      http.post('https://hook.example.com/lead-step1-abandon', () => {
        outboundCalled = true;
        return HttpResponse.json({ ok: true });
      }),
    );

    const result = await dispatchLeadStep1AbandonWebhook(makeLead());

    expect(result.status).toBe('sent');
    expect(adminCalled).toBe(true);
    expect(outboundCalled).toBe(false);
  });

  it('inclut email et cart currency quand présents', async () => {
    const captured: { body?: Record<string, unknown> } = {};
    server.use(
      http.post('https://hook.example.com/lead-step1-abandon', async ({ request }) => {
        captured.body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ok: true });
      }),
    );

    await dispatchLeadStep1AbandonWebhook(
      makeLead({
        email: 'nadia@example.com',
        cartCurrency: 'MAD',
        cartSnapshot: { items: [{ sku: 'KIT-1', name: 'Kit', quantity: 1, unitPriceCents: 19900 }], totalCents: 19900, currency: 'MAD' },
      }),
    );

    expect(captured.body).toMatchObject({
      email: 'nadia@example.com',
      currency: 'MAD',
    });
  });

  it('garde formId dans la note, le canal décrit le trafic', async () => {
    const captured: { body?: Record<string, unknown> } = {};
    server.use(
      http.post('https://hook.example.com/lead-step1-abandon', async ({ request }) => {
        captured.body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ok: true });
      }),
    );

    await dispatchLeadStep1AbandonWebhook(makeLead({ formId: 'kit_femiglow_v1' }));

    expect(captured.body?.note).toContain('form:kit_femiglow_v1');
    expect(captured.body?.source_channel).toBe('Non tracé · abandon');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Upsell « 2e kit » (UPS-043, D14, AR09) — quantité lue dans le panier de la
// fiche, mention dans la note. Exemples : docs/upsell-duo/10-crm-abandon/
// exemples-webhook.json (`lead_step1_abandoned`).
// ─────────────────────────────────────────────────────────────────────────────

type Exemple = Record<string, unknown>;
type Panier = NonNullable<ChatLeadRow['cartSnapshot']>;
const EXEMPLES = JSON.parse(
  readFileSync(
    resolve(process.cwd(), '../../docs/upsell-duo/10-crm-abandon/exemples-webhook.json'),
    'utf8',
  ),
) as {
  lead_step1_abandoned: Record<string, Exemple>;
  cart_snapshot_de_la_fiche: Record<string, Panier>;
};
const PANIERS = EXEMPLES.cart_snapshot_de_la_fiche;

function exemple(nom: string): Exemple {
  const { _cas: _ignore, ...charge } = EXEMPLES.lead_step1_abandoned[nom]!;
  return charge;
}

// Relevées sur le code d'avant ce travail (b51660cb + lots 0 et 1), le 10/12/2026.
const AVANT =
  '{"id":"lead-step1-abandon:cl_exemple0000000000004","full_name":"Nadia","phone":"0623456789","source":"TikTok","city":"Tanger","currency":"MAD","quantity":1,"note":"step1-abandoned | form:wizard_kit","source_channel":"TikTok · Payant · abandon"}';
// Sans panier, la charge utile d'avant était la même : `quantity` valait 1 en dur.
const AVANT_SANS_PANIER = AVANT;

function etat(over: Partial<UpsellLeadState> = {}): UpsellLeadState {
  return {
    experimentId: 'uex_exemple0001',
    armId: 'uar_exemple0001',
    offerId: 'uof_exemple0001',
    presentationId: 'upr_exemple0001',
    exposed: true,
    selected: true,
    upsellCents: 5900,
    ...over,
  };
}

/** La fiche des exemples du dossier (Nadia, Tanger, venue de TikTok). */
function makeExempleLead(overrides: Partial<ChatLeadRow> = {}): ChatLeadRow {
  const now = new Date('2026-12-10T12:00:00Z');
  return makeLead({
    id: 'cl_exemple0000000000004',
    lastName: null,
    email: null,
    phoneE164: '+212623456789',
    phoneRaw: '0623456789',
    utm: { utm_source: 'tiktok', utm_medium: 'paid' },
    shippingCity: 'Tanger',
    formId: 'wizard_kit',
    cartSnapshot: PANIERS.avant_la_coche,
    cartCurrency: 'MAD',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });
}

async function envoyer(lead: ChatLeadRow): Promise<{ brut: string; charge: Exemple }> {
  let brut = '';
  server.use(
    http.post('https://hook.example.com/lead-step1-abandon', async ({ request }) => {
      brut = await request.text();
      return HttpResponse.json({ ok: true });
    }),
  );
  const result = await dispatchLeadStep1AbandonWebhook(lead);
  expect(result.status).toBe('sent');
  return { brut, charge: JSON.parse(brut) as Exemple };
}

describe('lead.step1_abandoned — sans 2e kit : identique à aujourd’hui, octet pour octet', () => {
  it('fiche à un kit : l’exemple « avant » du dossier, et les octets d’avant', async () => {
    const { brut, charge } = await envoyer(makeExempleLead());
    expect(charge).toStrictEqual(exemple('avant'));
    expect(brut).toBe(AVANT);
  });

  it('colonne absente, témoin, case non cochée, case décochée : les mêmes octets', async () => {
    const fiches: ChatLeadRow[] = [
      makeExempleLead({ upsellState: undefined }),
      makeExempleLead({ upsellState: null }),
      makeExempleLead({
        upsellState: etat({ offerId: null, presentationId: null, exposed: false, selected: false, upsellCents: 0 }),
      }),
      makeExempleLead({ upsellState: etat({ selected: false, upsellCents: 0 }) }),
      makeExempleLead({
        upsellState: etat({ selected: false, upsellCents: 0 }),
        cartSnapshot: PANIERS.apres_la_decoche,
      }),
    ];
    for (const fiche of fiches) {
      const { brut } = await envoyer(fiche);
      expect(brut).toBe(AVANT);
      resetMemoryStore();
    }
  });

  it('fiche sans panier, ou au panier vide : quantity 1, les octets d’avant', async () => {
    const sansPanier = await envoyer(makeExempleLead({ cartSnapshot: null }));
    expect(sansPanier.charge.quantity).toBe(1);
    expect(sansPanier.brut).toBe(AVANT_SANS_PANIER);

    resetMemoryStore();
    const panierVide = await envoyer(
      makeExempleLead({ cartSnapshot: { items: [], totalCents: 0, currency: 'MAD' } }),
    );
    expect(panierVide.charge.quantity).toBe(1);
    expect(panierVide.brut).toBe(AVANT_SANS_PANIER);
  });
});

describe('lead.step1_abandoned — 2e kit coché (D14, AR09)', () => {
  it('l’exemple « après » du dossier, à l’identique', async () => {
    const { charge } = await envoyer(
      makeExempleLead({ cartSnapshot: PANIERS.apres_la_coche, upsellState: etat() }),
    );
    expect(charge).toStrictEqual(exemple('apres_deuxieme_kit_coche'));
  });

  it('quantity = somme des quantités du panier de la fiche, plus « 1 » en dur', async () => {
    const { charge } = await envoyer(
      makeExempleLead({
        cartSnapshot: {
          items: [
            { sku: 'FEMI-KIT-100', name: 'Pack FemiGlow', quantity: 2, unitPriceCents: 19900 },
            { sku: 'AUTRE-1', name: 'Sérum', quantity: 1, unitPriceCents: 9900 },
          ],
          totalCents: 49700,
          currency: 'MAD',
        },
      }),
    );
    expect(charge.quantity).toBe(3);
    expect(String(charge.note)).not.toContain('upsell:');
  });

  it('sans code promo : mention « +99 MAD » (AR28), dans la devise de la fiche', async () => {
    const { charge } = await envoyer(
      makeExempleLead({
        cartSnapshot: PANIERS.apres_la_coche,
        cartCurrency: 'mad',
        upsellState: etat({ upsellCents: 9900 }),
      }),
    );
    expect(charge.note).toBe('step1-abandoned | form:wizard_kit | upsell:coché +99 MAD');
  });

  it('aucune clé hors du schéma strict, et les mêmes clés que sans 2e kit', async () => {
    const sans = await envoyer(makeExempleLead());
    resetMemoryStore();
    const avec = await envoyer(
      makeExempleLead({ cartSnapshot: PANIERS.apres_la_coche, upsellState: etat() }),
    );
    expect(Object.keys(avec.charge)).toEqual(Object.keys(sans.charge));
    expect(outboundPayloadSchema.safeParse(avec.charge).success).toBe(true);
  });

  it('état illisible (montant absent ou invalide) : aucune mention, le webhook part', async () => {
    for (const upsellCents of [0, -5, Number.NaN, undefined]) {
      const { charge } = await envoyer(
        makeExempleLead({ upsellState: { ...etat(), upsellCents } as UpsellLeadState }),
      );
      expect(String(charge.note)).not.toContain('upsell:');
      resetMemoryStore();
    }
  });
});
