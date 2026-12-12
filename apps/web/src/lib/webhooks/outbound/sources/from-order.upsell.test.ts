/**
 * Upsell « 2e kit » — webhook `order.created` (UPS-043, D13, AR08).
 *
 * 1. Sans 2e kit, la charge utile est celle d'aujourd'hui, OCTET POUR OCTET :
 *    les chaînes `AVANT_*` ont été relevées sur le code d'avant ce travail.
 * 2. Avec le 2e kit, chaque exemple « après » de
 *    `docs/upsell-duo/10-crm-abandon/exemples-webhook.json` est produit.
 * 3. Aucun champ n'est ajouté : toute clé envoyée appartient au schéma strict.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { ChatLeadRow } from '@/lib/chat/db/schema';
import { http, HttpResponse, server } from '@/test/msw/server';

const envMock = vi.hoisted(() => ({
  OUTBOUND_WEBHOOK_URL: 'https://hook.example.com/outbound' as string | undefined,
  OUTBOUND_WEBHOOK_SECRET: 'outbound-secret-16chars+' as string | undefined,
  CHAT_LEAD_WEBHOOK_URL: undefined as string | undefined,
  CHAT_LEAD_WEBHOOK_SECRET: undefined as string | undefined,
  LOG_LEVEL: 'error' as const,
  DATABASE_URL: undefined as string | undefined,
}));

const leadRepoMock = vi.hoisted(() => ({
  markWebhookSent: vi.fn(async () => {}),
  markWebhookFailed: vi.fn(async () => {}),
}));

vi.mock('@/lib/env', () => ({ env: envMock }));
vi.mock('@/lib/logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/lib/chat/repos/lead', () => ({ leadRepo: leadRepoMock }));

import { resetMemoryStore } from '@/lib/db/client';

import { outboundPayloadSchema } from '../payload';
import { dispatchOrderWebhook, type OrderWebhookContext } from './from-order';

type Exemple = Record<string, unknown>;
const EXEMPLES = JSON.parse(
  readFileSync(
    resolve(process.cwd(), '../../docs/upsell-duo/10-crm-abandon/exemples-webhook.json'),
    'utf8',
  ),
) as { order_created: Record<string, Exemple> };

/** L'exemple du dossier, sans son commentaire `_cas`. */
function exemple(nom: string): Exemple {
  const { _cas: _ignore, ...charge } = EXEMPLES.order_created[nom]!;
  return charge;
}

// Relevées sur le code d'avant ce travail (b51660cb + lots 0 et 1), le 10/12/2026.
const AVANT_UN_KIT = 
  '{"id":"o_exemple0000000000001","full_name":"Fatima","phone":"0612345678","source":"Facebook","address":"12 rue des Orangers, Maârif","city":"Casablanca","country":"Maroc","total_price":134,"discount_amount":100,"coupon_code":"GLOW99","currency":"MAD","quantity":1,"product_name":"Pack FemiGlow","product_variant":"A","product_sku":"FEMI-KIT-100","note":"Sonnette en panne, appeler | shipping:standard | payment:cod | promo:GLOW99 -100 MAD","source_channel":"Facebook · Payant · top-lal","ip":"203.0.113.24"}';
const AVANT_UN_KIT_NON_COCHE = 
  '{"id":"o_exemple0000000000003","full_name":"Salma","phone":"0712345678","source":"Instagram","city":"Marrakech","country":"Maroc","total_price":134,"discount_amount":100,"coupon_code":"GLOW99","currency":"MAD","quantity":1,"product_name":"Pack FemiGlow","product_variant":"A","product_sku":"FEMI-KIT-100","note":"shipping:standard | payment:cod | promo:GLOW99 -100 MAD","source_channel":"Instagram · Payant · v6","ip":"203.0.113.80"}';
const AVANT_DEUX_LIGNES_SANS_UPSELL = 
  '{"id":"o_multi","full_name":"Fatima","phone":"0612345678","source":"Facebook","address":"12 rue des Orangers, Maârif","city":"Casablanca","country":"Maroc","total_price":798,"currency":"MAD","quantity":3,"product_name":"Pack A + Pack B","product_sku":"A1, B1","note":"Sonnette en panne, appeler","source_channel":"Facebook · Payant · top-lal"}';

function makeLead(over: Partial<ChatLeadRow> = {}): ChatLeadRow {
  // Après SOURCE_CAPTURE_SINCE : la provenance est classée, pas « Non tracé ».
  const now = new Date('2026-12-10T12:00:00Z');
  return {
    id: 'cl_exemple0000000000001',
    sessionId: 'cs_x',
    firstName: 'Fatima',
    lastName: null,
    phoneE164: '+212612345678',
    phoneRaw: '0612345678',
    email: null,
    referrer: null,
    utm: { utm_source: 'facebook', utm_medium: 'paid', utm_campaign: 'top-lal' },
    gclid: null,
    shippingCity: 'Casablanca',
    shippingAddressLine1: '12 rue des Orangers',
    shippingAddressLine2: 'Maârif',
    shippingCountry: 'MA',
    shippingNotes: 'Sonnette en panne, appeler',
    createdAt: now,
    updatedAt: now,
    ...over,
  } as ChatLeadRow;
}

const KIT = { sku: 'FEMI-KIT-100', name: 'Pack FemiGlow', quantity: 1 } as const;
const KIT_DUO = { sku: 'FEMI-KIT-100', name: 'Kit duo', quantity: 1 } as const;

const SALMA = {
  id: 'cl_exemple0000000000003',
  firstName: 'Salma',
  phoneE164: '+212712345678',
  phoneRaw: '0712345678',
  shippingCity: 'Marrakech',
  shippingAddressLine1: null,
  shippingAddressLine2: null,
  shippingNotes: null,
  utm: { utm_source: 'ig', utm_medium: 'paid', utm_campaign: 'v6' },
} satisfies Partial<ChatLeadRow>;

const KHADIJA = {
  id: 'cl_exemple0000000000005',
  firstName: 'Khadija',
  phoneE164: '+212661234567',
  phoneRaw: '0661234567',
  shippingCity: 'Rabat',
  shippingAddressLine1: null,
  shippingAddressLine2: null,
  shippingNotes: null,
  utm: null,
} satisfies Partial<ChatLeadRow>;

async function envoyer(ctx: OrderWebhookContext): Promise<{ brut: string; charge: Exemple }> {
  let brut = '';
  server.use(
    http.post('https://hook.example.com/outbound', async ({ request }) => {
      brut = await request.text();
      return HttpResponse.json({ ok: true });
    }),
  );
  const result = await dispatchOrderWebhook(ctx);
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

describe('order.created — sans 2e kit : identique à aujourd’hui, octet pour octet', () => {
  it('1 kit avec GLOW99 : l’exemple « avant » du dossier, et les octets d’avant', async () => {
    const { brut, charge } = await envoyer({
      order: {
        id: 'o_exemple0000000000001',
        totalCents: 13400,
        currency: 'MAD',
        couponCode: 'GLOW99',
        discountCents: 10000,
      },
      items: [{ ...KIT, variantKey: 'A' }],
      lead: makeLead(),
      shippingMode: 'standard',
      paymentMethod: 'cod',
      ip: '203.0.113.24',
    });
    expect(charge).toStrictEqual(exemple('avant_un_kit'));
    expect(brut).toBe(AVANT_UN_KIT);
  });

  it('les champs neufs du contexte, vides ou « main », ne changent pas un octet', async () => {
    const base: OrderWebhookContext = {
      order: {
        id: 'o_exemple0000000000001',
        totalCents: 13400,
        currency: 'MAD',
        couponCode: 'GLOW99',
        discountCents: 10000,
      },
      items: [{ ...KIT, variantKey: 'A' }],
      lead: makeLead(),
      shippingMode: 'standard',
      paymentMethod: 'cod',
      ip: '203.0.113.24',
    };
    const variantes: OrderWebhookContext[] = [
      { ...base, upsell: null },
      { ...base, upsell: undefined },
      { ...base, items: [{ ...KIT, variantKey: 'A', lineKind: 'main' }], upsell: null },
      { ...base, items: [{ ...KIT, variantKey: 'A', lineKind: null }] },
    ];
    for (const ctx of variantes) {
      const { brut } = await envoyer(ctx);
      expect(brut).toBe(AVANT_UN_KIT);
      resetMemoryStore();
    }
  });

  it('encadré vu, non coché : l’exemple du dossier, et les octets d’avant', async () => {
    const { brut, charge } = await envoyer({
      order: {
        id: 'o_exemple0000000000003',
        totalCents: 13400,
        currency: 'MAD',
        couponCode: 'GLOW99',
        discountCents: 10000,
      },
      items: [{ ...KIT, variantKey: 'A', lineKind: 'main' }],
      lead: makeLead(SALMA),
      shippingMode: 'standard',
      paymentMethod: 'cod',
      ip: '203.0.113.80',
      upsell: null,
    });
    expect(charge).toStrictEqual(exemple('apres_un_kit_bras_avec_offre_non_cochee'));
    expect(brut).toBe(AVANT_UN_KIT_NON_COCHE);
  });

  it('deux lignes principales (aucune d’upsell) : pas de product_variant, comme aujourd’hui', async () => {
    const { brut, charge } = await envoyer({
      order: { id: 'o_multi', totalCents: 79800, currency: 'MAD' },
      items: [
        { sku: 'A1', name: 'Pack A', quantity: 2, variantKey: 'A' },
        { sku: 'B1', name: 'Pack B', quantity: 1, variantKey: 'A' },
      ],
      lead: makeLead(),
    });
    expect('product_variant' in charge).toBe(false);
    expect(charge.quantity).toBe(3);
    expect(String(charge.note)).not.toContain('upsell:');
    expect(brut).toBe(AVANT_DEUX_LIGNES_SANS_UPSELL);
  });
});

describe('order.created — avec le 2e kit (D13, AR08)', () => {
  it('avec GLOW99 : l’exemple « après » du dossier, à l’identique', async () => {
    const { charge } = await envoyer({
      order: {
        id: 'o_exemple0000000000002',
        totalCents: 19300,
        currency: 'MAD',
        couponCode: 'GLOW99',
        discountCents: 10000,
      },
      items: [
        { ...KIT, variantKey: 'A', lineKind: 'main' },
        { ...KIT_DUO, variantKey: 'A', lineKind: 'upsell' },
      ],
      lead: makeLead(),
      shippingMode: 'standard',
      paymentMethod: 'cod',
      ip: '203.0.113.24',
      upsell: { offerKey: 'duo-maman', cents: 5900 },
    });
    expect(charge).toStrictEqual(exemple('apres_deux_kits'));
  });

  it('sans code promo : 2e kit à 99 (AR28), ni discount_amount ni coupon_code', async () => {
    const { charge } = await envoyer({
      order: { id: 'o_exemple0000000000005', totalCents: 33300, currency: 'MAD' },
      items: [
        { ...KIT, variantKey: 'B', lineKind: 'main' },
        { ...KIT_DUO, variantKey: 'B', lineKind: 'upsell' },
      ],
      lead: makeLead(KHADIJA),
      shippingMode: 'standard',
      paymentMethod: 'cod',
      ip: '203.0.113.57',
      upsell: { offerKey: 'duo-maman', cents: 9900 },
    });
    // Écart du dossier : l'exemple écrit « Direct » ; `traffic-fields.ts` (non
    // modifié) écrit « Accès direct » pour une fiche sans provenance.
    expect(charge).toStrictEqual({
      ...exemple('apres_deux_kits_sans_code'),
      source_channel: 'Accès direct',
    });
    expect('discount_amount' in charge).toBe(false);
    expect('coupon_code' in charge).toBe(false);
  });

  it('aucune clé hors du schéma strict, et les mêmes clés qu’à un kit', async () => {
    const commun = {
      order: {
        id: 'o_exemple0000000000002',
        totalCents: 19300,
        currency: 'MAD',
        couponCode: 'GLOW99',
        discountCents: 10000,
      },
      lead: makeLead(),
      shippingMode: 'standard',
      paymentMethod: 'cod',
      ip: '203.0.113.24',
    } satisfies Partial<OrderWebhookContext>;
    const unKit = await envoyer({ ...commun, items: [{ ...KIT, variantKey: 'A' }] });
    resetMemoryStore();
    const deuxKits = await envoyer({
      ...commun,
      items: [
        { ...KIT, variantKey: 'A', lineKind: 'main' },
        { ...KIT_DUO, variantKey: 'A', lineKind: 'upsell' },
      ],
      upsell: { offerKey: 'duo-maman', cents: 5900 },
    });
    expect(Object.keys(deuxKits.charge)).toEqual(Object.keys(unKit.charge));
    expect(outboundPayloadSchema.safeParse(deuxKits.charge).success).toBe(true);
  });

  it('product_variant : gardé quand les autres lignes sont d’upsell, absent sinon', async () => {
    const order = { id: 'o_variant', totalCents: 19300, currency: 'MAD' };
    const deuxUpsell = await envoyer({
      order,
      items: [
        { ...KIT_DUO, variantKey: 'B', lineKind: 'upsell' },
        { ...KIT, variantKey: 'A', lineKind: 'main' },
        { sku: 'AUTRE-1', name: 'Sérum', quantity: 1, variantKey: 'B', lineKind: 'upsell' },
      ],
      lead: makeLead(),
      upsell: { offerKey: 'duo-maman', cents: 5900 },
    });
    expect(deuxUpsell.charge.product_variant).toBe('A');
    expect(deuxUpsell.charge.quantity).toBe(3);
    expect(deuxUpsell.charge.product_sku).toBe('FEMI-KIT-100, AUTRE-1');

    resetMemoryStore();
    const deuxPrincipales = await envoyer({
      order,
      items: [
        { ...KIT, variantKey: 'A', lineKind: 'main' },
        { sku: 'B1', name: 'Pack B', quantity: 1, variantKey: 'A', lineKind: 'main' },
        { ...KIT_DUO, variantKey: 'A', lineKind: 'upsell' },
      ],
      lead: makeLead(),
      upsell: { offerKey: 'duo-maman', cents: 5900 },
    });
    expect('product_variant' in deuxPrincipales.charge).toBe(false);
  });

  it('la mention vient en dernier, sans décimales inutiles, dans la devise de la commande', async () => {
    const { charge } = await envoyer({
      order: { id: 'o_note', totalCents: 19350, currency: 'mad', couponCode: 'glow99', discountCents: 10000 },
      items: [
        { ...KIT, variantKey: 'A', lineKind: 'main' },
        { ...KIT_DUO, variantKey: 'A', lineKind: 'upsell' },
      ],
      lead: makeLead({ shippingNotes: null }),
      paymentMethod: 'cod',
      upsell: { offerKey: ' duo-maman ', cents: 5950 },
    });
    expect(charge.note).toBe('payment:cod | promo:GLOW99 -100 MAD | upsell:duo-maman +59.5 MAD');
  });

  it('upsell sans clé ou au montant invalide : aucune mention, la commande part', async () => {
    for (const upsell of [
      { offerKey: '', cents: 5900 },
      { offerKey: 'duo-maman', cents: Number.NaN },
      { offerKey: 'duo-maman', cents: -1 },
    ]) {
      const { charge } = await envoyer({
        order: { id: 'o_invalide', totalCents: 19300, currency: 'MAD' },
        items: [{ ...KIT, variantKey: 'A' }],
        lead: makeLead(),
        upsell,
      });
      expect(String(charge.note)).not.toContain('upsell:');
      resetMemoryStore();
    }
  });
});
