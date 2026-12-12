/**
 * Upsell « 2e kit » — webhook `cart.abandoned` (UPS-043, D14, AR08, AR09).
 *
 * 1. Fiche sans 2e kit : charge utile d'aujourd'hui, OCTET POUR OCTET (chaînes
 *    `AVANT_*` relevées sur le code d'avant ce travail).
 * 2. 2e kit coché : l'exemple « après » de
 *    `docs/upsell-duo/10-crm-abandon/exemples-webhook.json`, à l'identique.
 * 3. Aucun champ n'est ajouté au schéma strict.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { ChatLeadRow } from '@/lib/chat/db/schema';
import { http, HttpResponse, server } from '@/test/msw/server';

const envMock = vi.hoisted(() => ({
  OUTBOUND_WEBHOOK_URL: 'https://hook.example.com/cart-abandon' as string | undefined,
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

import { resetMemoryStore } from '@/lib/db/client';
import type { UpsellLeadState } from '@/lib/upsell/contracts';

import { outboundPayloadSchema } from '../payload';
import { dispatchCartAbandonWebhook } from './from-cart-abandon';

type Exemple = Record<string, unknown>;
type Panier = NonNullable<ChatLeadRow['cartSnapshot']>;
const EXEMPLES = JSON.parse(
  readFileSync(
    resolve(process.cwd(), '../../docs/upsell-duo/10-crm-abandon/exemples-webhook.json'),
    'utf8',
  ),
) as {
  cart_abandoned: Record<string, Exemple>;
  cart_snapshot_de_la_fiche: Record<string, Panier>;
};

function exemple(nom: string): Exemple {
  const { _cas: _ignore, ...charge } = EXEMPLES.cart_abandoned[nom]!;
  return charge;
}
const PANIERS = EXEMPLES.cart_snapshot_de_la_fiche;

// Relevées sur le code d'avant ce travail (b51660cb + lots 0 et 1), le 10/12/2026.
const AVANT = 
  '{"id":"cart-abandon:cl_exemple0000000000004","full_name":"Nadia","phone":"0623456789","source":"TikTok","city":"Tanger","country":"Maroc","total_price":99,"discount_amount":100,"coupon_code":"GLOW99","currency":"MAD","quantity":1,"product_name":"Pack FemiGlow","product_sku":"FEMI-KIT-100","note":"cart-abandoned | step:address | promo:GLOW99 -100 MAD","source_channel":"TikTok · Payant · abandon","lead_status":"abandoned"}';
const AVANT_SANS_PANIER = 
  '{"id":"cart-abandon:cl_exemple0000000000004","full_name":"Nadia","phone":"0623456789","source":"TikTok","city":"Tanger","country":"Maroc","currency":"MAD","quantity":1,"note":"cart-abandoned | step:address","source_channel":"TikTok · Payant · abandon","lead_status":"abandoned"}';
const AVANT_DEUX_PRODUITS = 
  '{"id":"cart-abandon:cl_exemple0000000000004","full_name":"Nadia","phone":"0623456789","source":"TikTok","city":"Tanger","country":"Maroc","total_price":497,"currency":"MAD","quantity":3,"product_name":"Pack A + Pack B","product_sku":"A1, B1","note":"cart-abandoned | step:address","source_channel":"TikTok · Payant · abandon","lead_status":"abandoned"}';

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

function makeLead(over: Partial<ChatLeadRow> = {}): ChatLeadRow {
  const now = new Date('2026-12-10T12:00:00Z');
  return {
    id: 'cl_exemple0000000000004',
    sessionId: 'cs_x',
    firstName: 'Nadia',
    lastName: null,
    phoneE164: '+212623456789',
    phoneRaw: '0623456789',
    email: null,
    referrer: null,
    utm: { utm_source: 'tiktok', utm_medium: 'paid' },
    gclid: null,
    shippingCity: 'Tanger',
    shippingAddressLine1: null,
    shippingAddressLine2: null,
    shippingCountry: null,
    shippingNotes: null,
    formId: 'wizard_kit',
    cartSnapshot: PANIERS.avant_la_coche,
    cartTotalCents: 19900,
    cartCurrency: 'MAD',
    lastTouchedStep: 'address',
    upsellState: null,
    createdAt: now,
    updatedAt: now,
    ...over,
  } as ChatLeadRow;
}

async function envoyer(lead: ChatLeadRow): Promise<{ brut: string; charge: Exemple }> {
  let brut = '';
  server.use(
    http.post('https://hook.example.com/cart-abandon', async ({ request }) => {
      brut = await request.text();
      return HttpResponse.json({ ok: true });
    }),
  );
  const result = await dispatchCartAbandonWebhook(lead);
  expect(result.status).toBe('sent');
  return { brut, charge: JSON.parse(brut) as Exemple };
}

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  vi.clearAllMocks();
  resetMemoryStore();
});
afterAll(() => server.close());

describe('cart.abandoned — sans 2e kit : identique à aujourd’hui, octet pour octet', () => {
  it('fiche sans upsell_state : l’exemple « avant » du dossier, et les octets d’avant', async () => {
    const { brut, charge } = await envoyer(makeLead());
    expect(charge).toStrictEqual(exemple('avant'));
    expect(brut).toBe(AVANT);
  });

  it('colonne absente, témoin, case non cochée, case décochée : les mêmes octets', async () => {
    const fiches: ChatLeadRow[] = [
      makeLead({ upsellState: undefined }),
      makeLead({ upsellState: etat({ offerId: null, presentationId: null, exposed: false, selected: false, upsellCents: 0 }) }),
      makeLead({ upsellState: etat({ selected: false, upsellCents: 0 }) }),
      makeLead({ upsellState: etat({ selected: false, upsellCents: 0 }), cartSnapshot: PANIERS.apres_la_decoche }),
    ];
    for (const fiche of fiches) {
      const { brut } = await envoyer(fiche);
      expect(brut).toBe(AVANT);
      resetMemoryStore();
    }
  });

  it('fiche sans panier : les octets d’avant', async () => {
    const { brut, charge } = await envoyer(
      makeLead({ cartSnapshot: null, cartTotalCents: null, cartCurrency: null }),
    );
    expect(charge.quantity).toBe(1);
    expect('product_sku' in charge).toBe(false);
    expect(brut).toBe(AVANT_SANS_PANIER);
  });

  it('deux produits différents, sans upsell : les octets d’avant', async () => {
    const { brut, charge } = await envoyer(
      makeLead({
        cartSnapshot: {
          items: [
            { sku: 'A1', name: 'Pack A', quantity: 2, unitPriceCents: 19900 },
            { sku: 'B1', name: 'Pack B', quantity: 1, unitPriceCents: 9900 },
          ],
          totalCents: 49700,
          currency: 'MAD',
        },
      }),
    );
    expect(charge.product_sku).toBe('A1, B1');
    expect(charge.product_name).toBe('Pack A + Pack B');
    expect(brut).toBe(AVANT_DEUX_PRODUITS);
  });
});

describe('cart.abandoned — 2e kit coché puis abandon (D14, AR08)', () => {
  it('l’exemple « après » du dossier, à l’identique', async () => {
    const { charge } = await envoyer(
      makeLead({ cartSnapshot: PANIERS.apres_la_coche, cartTotalCents: 25800, upsellState: etat() }),
    );
    expect(charge).toStrictEqual(exemple('apres_deuxieme_kit_coche'));
  });

  it('product_sku dédoublonné : le même SKU n’apparaît qu’une fois (AR08)', async () => {
    const { charge } = await envoyer(
      makeLead({ cartSnapshot: PANIERS.apres_la_coche, upsellState: etat() }),
    );
    expect(charge.product_sku).toBe('FEMI-KIT-100');
    expect(charge.product_name).toBe('Pack FemiGlow + Kit duo');
    expect(charge.quantity).toBe(2);
    expect(charge.total_price).toBe(158);
  });

  it('sans code promo : 2e kit à 99 (AR28), mention « +99 MAD »', async () => {
    const panier: Panier = {
      items: [
        { sku: 'FEMI-KIT-100', name: 'Pack FemiGlow', quantity: 1, unitPriceCents: 19900 },
        { sku: 'FEMI-KIT-100', name: 'Kit duo', quantity: 1, unitPriceCents: 9900 },
      ],
      totalCents: 29800,
      currency: 'MAD',
    };
    const { charge } = await envoyer(
      makeLead({ cartSnapshot: panier, upsellState: etat({ upsellCents: 9900 }) }),
    );
    expect(charge.total_price).toBe(298);
    expect(charge.note).toBe('cart-abandoned | step:address | upsell:coché +99 MAD');
    expect('discount_amount' in charge).toBe(false);
  });

  it('aucune clé hors du schéma strict, et les mêmes clés que sans 2e kit', async () => {
    const sans = await envoyer(makeLead());
    resetMemoryStore();
    const avec = await envoyer(
      makeLead({ cartSnapshot: PANIERS.apres_la_coche, upsellState: etat() }),
    );
    expect(Object.keys(avec.charge)).toEqual(Object.keys(sans.charge));
    expect(outboundPayloadSchema.safeParse(avec.charge).success).toBe(true);
  });

  it('état illisible (montant absent ou invalide) : aucune mention, le webhook part', async () => {
    for (const upsellCents of [0, -5, Number.NaN, undefined]) {
      const { charge } = await envoyer(
        makeLead({ upsellState: { ...etat(), upsellCents } as UpsellLeadState }),
      );
      expect(String(charge.note)).not.toContain('upsell:');
      resetMemoryStore();
    }
  });
});
