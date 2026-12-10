// @vitest-environment node
/**
 * POST /api/checkout/order avec l'upsell « 2e kit » (UPS-030).
 *
 * La route et `orderRepo` sont RÉELS, sur un PostgreSQL en mémoire où la
 * migration de l'upsell est jouée : le bras de la fiche, les lignes écrites et
 * le lien de mesure sont ceux de la base. Le webhook est suivi de la route
 * jusqu'à la charge utile (constructeur réel `dispatchOrderWebhook`, schéma
 * strict), par le chemin direct et par la file durable.
 *
 * Remplacés : le client de base des fiches (branché sur le même banc),
 * l'idempotence (exécution directe), les frais de livraison, la
 * variable `CHECKOUT_UPSELL`, l'envoi HTTP du webhook (capturé), l'e-mail.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const switches = vi.hoisted(() => ({ envOn: true }));
const sent = vi.hoisted(() => ({ payloads: [] as Array<Record<string, unknown>>, queued: [] as Array<{ leadId: string; dedupeKey: string; payload: Record<string, unknown> }> }));

const chat = vi.hoisted(() => ({ db: null as unknown }));

// Le dépôt des fiches a son propre client de base : on lui donne le même banc.
vi.mock('@/lib/chat/db/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/chat/db/client')>();
  return { ...actual, chatDb: () => chat.db, requireChatDb: () => chat.db };
});
vi.mock('@/lib/upsell/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/upsell/config')>();
  return { ...actual, isUpsellEnvOn: () => switches.envOn };
});
vi.mock('@/lib/checkout/shipping-fee-server', () => ({ resolveShippingCents: async () => 3500 }));
vi.mock('@/lib/checkout/api/rate-limit-guard', () => ({ checkoutRateLimit: async () => null }));
vi.mock('@/lib/checkout/api/idempotency-middleware', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/checkout/api/idempotency-middleware')>();
  return {
    ...actual,
    withIdempotency: async (opts: { execute: () => Promise<{ status: number; body: unknown; resourceId: string | null }> }) => ({
      ...(await opts.execute()),
      replayed: false,
    }),
  };
});
vi.mock('@/lib/webhooks/outbound/dispatch-to-all-channels', () => ({
  dispatchToAllChannels: async (args: { payload: Record<string, unknown> }) => {
    sent.payloads.push(JSON.parse(JSON.stringify(args.payload)) as Record<string, unknown>);
    return { status: 'sent', attempts: 1 };
  },
}));
vi.mock('@/lib/chat/repos/lead', () => ({
  leadRepo: { markWebhookSent: async () => {}, markWebhookFailed: async () => {} },
}));
vi.mock('@/lib/leads/outbox/lead-outbox-repo', () => ({
  leadOutboxRepo: {
    enqueue: async (ev: { leadId: string; dedupeKey: string; payload: Record<string, unknown> }) => {
      sent.queued.push(JSON.parse(JSON.stringify(ev)) as (typeof sent.queued)[number]);
    },
  },
}));
vi.mock('@/lib/mail/send', () => ({ sendTransactional: vi.fn().mockResolvedValue({ status: 'queued' }) }));
vi.mock('@/lib/user-events/bridges/server-actions', () => ({ recordOrderPlaced: vi.fn().mockResolvedValue(undefined) }));

import { couponEvents, couponGrants, coupons, leads, productStock } from '@/lib/db/schema';
import { env } from '@/lib/env';
import { orderWebhookHandler } from '@/lib/leads/outbox/handlers/order-webhook';
import { logger } from '@/lib/logging/logger';
import { sendTransactional } from '@/lib/mail/send';
import { upsellAssignmentsRepo } from '@/lib/upsell/db/repos/assignments';
import { outboundPayloadSchema } from '@/lib/webhooks/outbound/payload';
import { createUpsellTestDb, type UpsellTestDb } from '@/test/upsell/pglite';

import { POST } from '../route';

const KIT = 'FEMI-KIT-100';
const KIT_VARIANT = 'pvar_kit0000000000001';
const OFFER = 'uof_duomaman000000000001';
const PRESENTATION = 'upr_cartecase00000000001';
const EXPERIMENT = 'uex_duolancement00000001';
const ARM_CONTROL = 'uar_temoin00000000000001';
const ARM_A = 'uar_brasa000000000000001';
const LEAD = 'cl_test00000000000000001';

let bench: UpsellTestDb;
let phoneSeq = 0;

const q = <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => bench.client.query<T>(sql, params);

async function addLead(id: string, arm: string | null, email: string | null = null) {
  phoneSeq += 1;
  await q(
    `INSERT INTO chat_lead (id, phone_e164, first_name, email, shipping_address_line1, shipping_city, shipping_country, shipping_notes, address_completed_at, payment_selected_at, created_at)
     VALUES ($1, $2, 'Fatima', $3, '12 rue des Orangers', 'Casablanca', 'MA', 'Sonnette en panne', now(), now(), now())`,
    [id, `+2126123456${String(phoneSeq).padStart(2, '0')}`, email],
  );
  if (arm) {
    await upsellAssignmentsRepo.insertIfAbsent({ experimentId: EXPERIMENT, armId: arm, chatLeadId: id, anonymousId: null, locale: 'fr', device: 'mobile', now: new Date() });
  }
}

const kit = { sku: KIT, name: 'Pack FemiGlow', quantity: 1, unitPriceCents: 19900 };
const duo = { kind: 'upsell', sku: KIT, name: 'Kit duo', quantity: 1, unitPriceCents: 5900 };

/** Corps d'aujourd'hui : ni ligne d'upsell, ni champ `upsell`. */
function bodyToday(over: Record<string, unknown> = {}) {
  return {
    leadId: LEAD,
    formContext: { formId: 'wizard_kit', formMode: 'wizard_embed', variantKey: 'A' },
    items: [kit],
    expectedTotalCents: 9900,
    currency: 'MAD',
    paymentMethod: 'cod',
    shippingMode: 'standard',
    couponCode: 'GLOW99',
    ...over,
  };
}

function bodyDuo(over: Record<string, unknown> = {}) {
  return bodyToday({ items: [kit, duo], expectedTotalCents: 15800, upsell: { experimentId: EXPERIMENT, armId: ARM_A }, ...over });
}

async function post(body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await POST(
    new NextRequest('http://localhost/api/checkout/order', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.24' },
      body: JSON.stringify(body),
    }),
  );
  // Laisse partir les envois faits sans attendre (webhook, e-mail).
  await new Promise((resolve) => setTimeout(resolve, 20));
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

const errorOf = (json: Record<string, unknown>) => json.error as { code: string; message: string; details: Record<string, unknown> };
const assignment = async (leadId = LEAD) => (await upsellAssignmentsRepo.listByLead(leadId))[0];
const orderCount = async () => (await q<{ n: number }>(`SELECT count(*)::int AS n FROM orders`)).rows[0]?.n;
const setOptimistic = (value: 'true' | 'false') => {
  (env as { CHECKOUT_OPTIMISTIC_WIZARD_ENABLED: 'true' | 'false' }).CHECKOUT_OPTIMISTIC_WIZARD_ENABLED = value;
};

beforeAll(async () => {
  bench = await createUpsellTestDb({ bind: true, extraTables: [leads, productStock, coupons, couponGrants, couponEvents] });
  chat.db = bench.db;
});

afterAll(async () => {
  setOptimistic('false');
  await bench.close();
});

beforeEach(async () => {
  vi.restoreAllMocks();
  switches.envOn = true;
  sent.payloads.length = 0;
  sent.queued.length = 0;
  setOptimistic('false');
  await bench.client.exec(
    `TRUNCATE upsell_decision_log, upsell_assignment, upsell_arm, upsell_experiment, upsell_presentation, upsell_offer,
       order_items, orders, chat_lead, leads, product_stock, product_variants, products, coupons, coupon_grants, coupon_events CASCADE`,
  );
  await q(`UPDATE upsell_settings SET enabled = true WHERE id = 'default'`);
  await q(`INSERT INTO products (id, slug, title) VALUES ('p_kit', 'kit', 'Pack FemiGlow')`);
  await q(`INSERT INTO product_variants (id, product_id, sku, label, price_cents, currency) VALUES ($1, 'p_kit', $2, 'Kit', 19900, 'MAD')`, [KIT_VARIANT, KIT]);
  await q(`INSERT INTO product_stock (variant_id, sku, available, reserved, threshold_low, sell_when_out) VALUES ($1, $2, 500, 0, 5, true)`, [KIT_VARIANT, KIT]);
  await q(
    `INSERT INTO upsell_offer (id, key, name, type, status, lines, eligibility, crm_label) VALUES ($1, 'duo-maman', 'Duo', 'extra_unit', 'active', $2::jsonb, '{}'::jsonb, 'Kit duo')`,
    [OFFER, JSON.stringify([{ sku: KIT, quantity: 1, unitPriceCents: 9900, unitPriceWithCodeCents: 5900, compareAtUnitPriceCents: null, compareAtSource: 'main_net' }])],
  );
  await q(`INSERT INTO upsell_presentation (id, offer_id, name, template, status, version) VALUES ($1, $2, 'Carte', 'carte_case', 'published', 1)`, [PRESENTATION, OFFER]);
  await q(`INSERT INTO upsell_experiment (id, key, name, status, started_at) VALUES ($1, 'duo-lancement', 'Lancement', 'running', now())`, [EXPERIMENT]);
  await q(
    `INSERT INTO upsell_arm (id, experiment_id, key, label, is_control, presentation_id, base_weight_bp, weight_bp) VALUES
       ($1, $3, 'temoin', 'Témoin', true, NULL, 5000, 5000), ($2, $3, 'a', 'Carte', false, $4, 5000, 5000)`,
    [ARM_CONTROL, ARM_A, EXPERIMENT, PRESENTATION],
  );
  await q(
    `INSERT INTO coupons (id, label, code, type, mode, status, value_kind, value_amount, target, currency, eligibility, stackable, usage_scope, usage_count, holdout_pct, priority, created_at)
     VALUES ('cpn_glow99', 'GLOW99', 'GLOW99', 'campaign', 'code', 'active', 'fixed_amount', 10000, 'product_price', 'MAD', '{}'::jsonb, false, 'unlimited', 0, 0, 0, now())`,
  );
  await addLead(LEAD, ARM_A);
});

// Charge utile d'une commande d'un kit, telle que le code d'avant l'envoie.
const CHARGE_UN_KIT = {
  full_name: 'Fatima',
  address: '12 rue des Orangers',
  city: 'Casablanca',
  country: 'Maroc',
  total_price: 134,
  discount_amount: 100,
  coupon_code: 'GLOW99',
  currency: 'MAD',
  quantity: 1,
  product_name: 'Pack FemiGlow',
  product_variant: 'A',
  product_sku: KIT,
  note: 'Sonnette en panne | shipping:standard | payment:cod | promo:GLOW99 -100 MAD',
  ip: '203.0.113.24',
};

describe('corps d\'aujourd\'hui (ni ligne d\'upsell, ni champ upsell)', () => {
  it.each([
    ['variable CHECKOUT_UPSELL coupée', false, true],
    ['interrupteur de l\'admin coupé', true, false],
    ['service en marche', true, true],
  ] as const)('%s : réponse identique à celle d\'avant, charge utile du CRM identique', async (_label, envOn, adminOn) => {
    switches.envOn = envOn;
    await q(`UPDATE upsell_settings SET enabled = $1 WHERE id = 'default'`, [adminOn]);
    const { status, json } = await post(bodyToday());
    expect(status).toBe(201);
    const orderId = json.orderId as string;
    // Les six clés d'avant, rien de plus.
    expect(json).toEqual({ orderId, status: 'pending_confirmation', totalCents: 13400, currency: 'MAD', couponCode: 'GLOW99', discountCents: 10000 });
    expect(sent.payloads).toHaveLength(1);
    const { phone: _phone, source: _source, source_channel: _channel, ...charge } = sent.payloads[0]!;
    expect(charge).toEqual({ id: orderId, ...CHARGE_UN_KIT });
    expect(outboundPayloadSchema.safeParse(sent.payloads[0]).success).toBe(true);
    // Lien de mesure : écrit seulement quand le service est en marche.
    expect((await assignment())?.orderId ?? null).toBe(envOn && adminOn ? orderId : null);
  });

  it('service coupé : aucune lecture de l\'upsell par la route (variable coupée)', async () => {
    switches.envOn = false;
    const list = vi.spyOn(upsellAssignmentsRepo, 'listByLead');
    const { status } = await post(bodyToday());
    expect(status).toBe(201);
    expect(list).not.toHaveBeenCalled();
  });

  it('par la file durable : même message qu\'avant, même charge utile', async () => {
    setOptimistic('true');
    const { status, json } = await post(bodyToday());
    expect(status).toBe(201);
    expect(sent.payloads).toHaveLength(0);
    expect(sent.queued).toHaveLength(1);
    expect(sent.queued[0]!.payload).toEqual({
      orderId: json.orderId,
      totalCents: 13400,
      currency: 'MAD',
      couponCode: 'GLOW99',
      discountCents: 10000,
      items: [{ sku: KIT, name: 'Pack FemiGlow', quantity: 1, variantKey: 'A' }],
      shippingMode: 'standard',
      paymentMethod: 'cod',
      ip: '203.0.113.24',
    });
    await orderWebhookHandler({ leadId: LEAD, payload: sent.queued[0]!.payload } as unknown as Parameters<typeof orderWebhookHandler>[0]);
    const { phone: _phone, source: _source, source_channel: _channel, ...charge } = sent.payloads[0]!;
    expect(charge).toEqual({ id: json.orderId, ...CHARGE_UN_KIT });
  });
});

describe('commande à deux kits', () => {
  it('avec GLOW99 : 201, upsellCents et itemsCount lus sur les lignes écrites, lien de mesure posé', async () => {
    // Le navigateur envoie un prix et un nom faux pour la ligne d'upsell : ignorés.
    const { status, json } = await post(bodyDuo({ items: [kit, { ...duo, name: 'Nom forgé', unitPriceCents: 5900 }] }));
    expect(status).toBe(201);
    expect(json).toEqual({
      orderId: json.orderId,
      status: 'pending_confirmation',
      totalCents: 19300,
      currency: 'MAD',
      couponCode: 'GLOW99',
      discountCents: 10000,
      upsellCents: 5900,
      itemsCount: 2,
    });
    const linked = await assignment();
    expect(linked).toMatchObject({ orderId: json.orderId, orderNetCents: 15800, upsellCents: 5900, selectedFinal: true });
    expect(linked?.selectedAt).toBeInstanceOf(Date);
  });

  it('chemin direct — charge utile : quantity 2, « Pack FemiGlow + Kit duo », product_variant gardé, note upsell +59 MAD', async () => {
    const { json } = await post(bodyDuo());
    expect(sent.payloads).toHaveLength(1);
    const charge = sent.payloads[0]!;
    expect(charge).toMatchObject({
      id: json.orderId,
      total_price: 193,
      discount_amount: 100,
      coupon_code: 'GLOW99',
      quantity: 2,
      product_name: 'Pack FemiGlow + Kit duo',
      product_variant: 'A',
      product_sku: KIT,
      note: 'Sonnette en panne | shipping:standard | payment:cod | promo:GLOW99 -100 MAD | upsell:duo-maman +59 MAD',
    });
    // Aucun champ nouveau : le schéma strict accepte la charge utile (D13).
    expect(outboundPayloadSchema.safeParse(charge).success).toBe(true);
    expect(Object.keys(charge).sort()).toEqual(Object.keys({ ...CHARGE_UN_KIT, id: '', phone: '' }).sort().concat(Object.keys(charge).filter((k) => k.startsWith('source'))).sort());
  });

  it('chemin direct, sans code : total 333, note upsell +99 MAD', async () => {
    const { status, json } = await post(bodyDuo({ couponCode: null, expectedTotalCents: 29800, items: [kit, { ...duo, unitPriceCents: 9900 }] }));
    expect(status).toBe(201);
    expect(json).toMatchObject({ totalCents: 33300, upsellCents: 9900, itemsCount: 2 });
    expect(sent.payloads[0]).toMatchObject({
      total_price: 333,
      quantity: 2,
      product_name: 'Pack FemiGlow + Kit duo',
      product_variant: 'A',
      note: 'Sonnette en panne | shipping:standard | payment:cod | upsell:duo-maman +99 MAD',
    });
  });

  it('par la file durable : le message porte lineKind et upsell, et donne la même charge utile que le chemin direct', async () => {
    const direct = await post(bodyDuo());
    const directCharge = sent.payloads[0]!;
    sent.payloads.length = 0;

    setOptimistic('true');
    await addLead('cl_test00000000000000002', ARM_A);
    const { status, json } = await post(bodyDuo({ leadId: 'cl_test00000000000000002' }));
    expect(status).toBe(201);
    expect(sent.payloads).toHaveLength(0);
    expect(sent.queued).toHaveLength(1);
    expect(sent.queued[0]).toMatchObject({ leadId: 'cl_test00000000000000002', dedupeKey: json.orderId });
    expect(sent.queued[0]!.payload).toMatchObject({
      items: [
        { sku: KIT, name: 'Pack FemiGlow', quantity: 1, variantKey: 'A' },
        { sku: KIT, name: 'Kit duo', quantity: 1, variantKey: 'A', lineKind: 'upsell' },
      ],
      upsell: { offerKey: 'duo-maman', cents: 5900 },
    });

    // Le travailleur de la file relit le message et appelle le vrai constructeur.
    await orderWebhookHandler({ leadId: 'cl_test00000000000000002', payload: sent.queued[0]!.payload } as unknown as Parameters<typeof orderWebhookHandler>[0]);
    expect(sent.payloads).toHaveLength(1);
    const { id: _id, phone: _phone, ...queued } = sent.payloads[0]!;
    const { id: _directId, phone: _directPhone, ...expected } = directCharge;
    expect(queued).toEqual(expected);
    expect(sent.payloads[0]).toMatchObject({ id: json.orderId, quantity: 2, product_name: 'Pack FemiGlow + Kit duo', product_variant: 'A' });
    expect(String(sent.payloads[0]!.note)).toMatch(/\| upsell:duo-maman \+59 MAD$/u);
    expect(direct.status).toBe(201);
  });

  it('un message déjà en file sans lineKind ni upsell reste valide', async () => {
    await orderWebhookHandler({
      leadId: LEAD,
      payload: { orderId: 'o_ancien0000000000001', totalCents: 13400, currency: 'MAD', couponCode: 'GLOW99', discountCents: 10000, items: [{ sku: KIT, name: 'Pack FemiGlow', quantity: 1, variantKey: 'A' }], shippingMode: 'standard', paymentMethod: 'cod', ip: '203.0.113.24' },
    } as unknown as Parameters<typeof orderWebhookHandler>[0]);
    const { phone: _phone, source: _source, source_channel: _channel, ...charge } = sent.payloads[0]!;
    expect(charge).toEqual({ id: 'o_ancien0000000000001', ...CHARGE_UN_KIT });
  });

  it('e-mail de confirmation : unités de ce qui est écrit en base', async () => {
    await addLead('cl_test00000000000000003', ARM_A, 'cliente@exemple.test');
    await post(bodyDuo({ leadId: 'cl_test00000000000000003' }));
    expect(sendTransactional).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendTransactional).mock.calls[0]![0]).toMatchObject({
      template: 'order-confirmation',
      payload: { itemsCount: 2, orderTotal: '193.00 MAD' },
    });
  });
});

describe('le bras écrit sur la fiche fait autorité (AR01, DP4)', () => {
  it('fiche du témoin qui envoie une ligne d\'upsell : 409 upsell_unavailable, raison not_eligible, rien d\'écrit', async () => {
    await addLead('cl_test00000000000000004', ARM_CONTROL);
    const { status, json } = await post(bodyDuo({ leadId: 'cl_test00000000000000004' }));
    expect(status).toBe(409);
    expect(errorOf(json)).toEqual({
      code: 'upsell_unavailable',
      message: 'Le 2e kit n\'est plus disponible.',
      details: { reason: 'not_eligible', expectedTotalWithoutUpsellCents: 9900 },
    });
    expect(await orderCount()).toBe(0);
    expect(sent.payloads).toHaveLength(0);
    expect((await assignment('cl_test00000000000000004'))?.orderId).toBeNull();
    expect((await q<{ purchased_at: string | null }>(`SELECT purchased_at FROM chat_lead WHERE id = 'cl_test00000000000000004'`)).rows[0]?.purchased_at).toBeNull();

    // Le navigateur retire la ligne et renvoie : la commande d'un kit passe, liée au témoin.
    const retry = await post(bodyToday({ leadId: 'cl_test00000000000000004', upsell: { experimentId: EXPERIMENT, armId: ARM_CONTROL } }));
    expect(retry.status).toBe(201);
    expect(retry.json).toMatchObject({ totalCents: 13400, upsellCents: 0, itemsCount: 1 });
    expect(await assignment('cl_test00000000000000004')).toMatchObject({ armId: ARM_CONTROL, orderId: retry.json.orderId, orderNetCents: 9900, upsellCents: 0, selectedFinal: false });
    expect((await q<{ upsell_arm_id: string }>(`SELECT upsell_arm_id FROM orders WHERE id = $1`, [retry.json.orderId])).rows[0]?.upsell_arm_id).toBe(ARM_CONTROL);
  });

  it('service coupé pendant la session : 409 raison off, puis commande d\'un kit', async () => {
    switches.envOn = false;
    const { status, json } = await post(bodyDuo());
    expect(status).toBe(409);
    expect(errorOf(json).details).toEqual({ reason: 'off', expectedTotalWithoutUpsellCents: 9900 });
    expect((await post(bodyToday())).status).toBe(201);
  });
});

describe('refus', () => {
  it('structure invalide : 400 invalid_input avec la raison', async () => {
    const { status, json } = await post(bodyDuo({ items: [kit, { ...duo, quantity: 2 }], expectedTotalCents: 21700 }));
    expect(status).toBe(400);
    expect(errorOf(json)).toMatchObject({ code: 'invalid_input', message: 'Ligne d\'upsell invalide.', details: { reason: 'upsell_quantity' } });
  });

  it('total au prix avec code sans code validé : 422 price_mismatch avec upsellCents, journal nommé', async () => {
    const warn = vi.spyOn(logger, 'warn');
    const { status, json } = await post(bodyDuo({ couponCode: null }));
    expect(status).toBe(422);
    expect(errorOf(json)).toMatchObject({
      code: 'price_mismatch',
      details: { expectedTotalCents: 15800, computedTotalCents: 29800, upsellCents: 9900 },
    });
    expect(warn).toHaveBeenCalledWith('checkout.order.price_mismatch', { leadId: LEAD, expected: 15800, computed: 29800, upsellCents: 9900 });
  });

  it('sans ligne d\'upsell : 422 aux détails d\'avant, sans journal ajouté', async () => {
    const warn = vi.spyOn(logger, 'warn');
    const { status, json } = await post(bodyToday({ expectedTotalCents: 19900 }));
    expect(status).toBe(422);
    expect(errorOf(json).details).toEqual({ expectedTotalCents: 19900, computedTotalCents: 9900 });
    expect(warn).not.toHaveBeenCalledWith('checkout.order.price_mismatch', expect.anything());
  });
});

describe('lien de mesure', () => {
  it('son échec ne bloque pas la commande : 201, journal checkout.order.upsell_link_failed', async () => {
    const error = vi.spyOn(logger, 'error');
    vi.spyOn(upsellAssignmentsRepo, 'linkOrder').mockRejectedValueOnce(new Error('base injoignable'));
    const { status, json } = await post(bodyDuo());
    expect(status).toBe(201);
    expect(json).toMatchObject({ totalCents: 19300, upsellCents: 5900, itemsCount: 2 });
    expect(error).toHaveBeenCalledWith('checkout.order.upsell_link_failed', {
      orderId: json.orderId,
      leadId: LEAD,
      error: 'Error: base injoignable',
    });
    expect((await assignment())?.orderId).toBeNull();
    // Le webhook part quand même.
    expect(sent.payloads).toHaveLength(1);
  });

  it('fiche sans affectation : rien à lier, aucune erreur', async () => {
    const error = vi.spyOn(logger, 'error');
    await addLead('cl_test00000000000000005', null);
    const { status } = await post(bodyToday({ leadId: 'cl_test00000000000000005' }));
    expect(status).toBe(201);
    expect(error).not.toHaveBeenCalled();
  });
});

describe('doublon (moins de 30 minutes, mêmes lignes principales)', () => {
  // Le banc crée les tables existantes sans leurs valeurs par défaut : la date
  // de création, posée par la base en production, est posée ici à la main.
  const firstOrder = async (body: unknown) => {
    const first = await post(body);
    await q(`UPDATE orders SET created_at = now() WHERE id = $1`, [first.json.orderId]);
    return first;
  };

  it('P26 — commande d\'un kit, puis demande avec 2e kit : 200, la commande existante, upsellCents 0', async () => {
    const first = await firstOrder(bodyToday());
    const warn = vi.spyOn(logger, 'warn');
    const second = await post(bodyDuo());
    expect(second.status).toBe(200);
    expect(second.json).toEqual({
      orderId: first.json.orderId,
      status: 'pending_confirmation',
      totalCents: 13400,
      currency: 'MAD',
      couponCode: 'GLOW99',
      discountCents: 10000,
      upsellCents: 0,
      itemsCount: 1,
    });
    expect(await orderCount()).toBe(1);
    expect(warn).toHaveBeenCalledWith('checkout.order.duplicate_ignored', {
      orderId: first.json.orderId,
      leadId: LEAD,
      upsellRequested: true,
      upsellInOrder: 0,
    });
  });

  it('P27 — commande avec 2e kit, puis demande sans : 200, la commande existante, upsellCents 5900', async () => {
    const first = await firstOrder(bodyDuo());
    const second = await post(bodyToday());
    expect(second.status).toBe(200);
    expect(second.json).toMatchObject({ orderId: first.json.orderId, totalCents: 19300, upsellCents: 5900, itemsCount: 2 });
    expect(await orderCount()).toBe(1);
  });

  it('doublon d\'une commande d\'un kit par un corps d\'aujourd\'hui : réponse d\'avant, journal d\'avant', async () => {
    const first = await firstOrder(bodyToday());
    const warn = vi.spyOn(logger, 'warn');
    const second = await post(bodyToday());
    expect(second.status).toBe(200);
    expect(second.json).toEqual({ orderId: first.json.orderId, status: 'pending_confirmation', totalCents: 13400, currency: 'MAD', couponCode: 'GLOW99', discountCents: 10000 });
    expect(warn).toHaveBeenCalledWith('checkout.order.duplicate_ignored', { orderId: first.json.orderId, leadId: LEAD });
  });
});
