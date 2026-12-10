/**
 * UPS-038 — envoi de la commande et de la mesure avec le panier composé.
 *
 * Le client HTTP du formulaire est RÉEL ; seul `fetch` est doublé. Les tests
 * lisent donc le corps tel qu'il part sur le réseau (chaîne JSON) et l'en-tête
 * `Idempotency-Key`.
 *
 * Trois familles :
 *   1. non-régression : sans 2e kit, le corps de la commande est, à l'octet,
 *      celui d'avant l'upsell, et les événements sont les mêmes objets ;
 *   2. 2e kit coché : lignes, total attendu, bras, mesure ;
 *   3. ligne refusée par le serveur (AR10) : un seul renvoi, sans la ligne.
 */
import { act, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/checkout/client/api-errors';
import type { CartSnapshot } from '@/lib/checkout/schemas/common';
import { useAddressMutation, useLeadCaptureMutation } from '@/lib/checkout/state/use-wizard-mutations';
import { useWizardStore } from '@/lib/checkout/state/wizard-store';
import {
  UpsellServedContext,
  getUpsellSession,
  markUpsellAssignOff,
  markUpsellAssigned,
  resetUpsellSession,
} from '@/lib/upsell/client';
import type { UpsellServed } from '@/lib/upsell/contracts';

const emitMock = vi.fn();
vi.mock('@/lib/tracking/use-tracking', () => ({
  useTracking: () => ({ emit: emitMock, consent: {} }),
}));
vi.mock('@/lib/checkout/client/visitor-id', () => ({
  ensureVisitorId: () => 'v_test',
  ensureSessionId: () => 's_test',
}));
vi.mock('@/lib/checkout/flags', () => ({ isOptimisticWizardClientEnabled: () => false }));

// ─────────────────────────────────────────────────────────────────────────────
// Données
// ─────────────────────────────────────────────────────────────────────────────

const EXPERIMENT = 'uex_duolancement00000001';
const ARM_A = 'uar_brasa000000000000001';
const ARM_CONTROL = 'uar_temoin00000000000001';
const OFFER = 'uof_duomaman000000000001';
const PRESENTATION = 'upr_cartecase00000000001';
const LEAD = 'cl_exemple0000000000002';
const KIT_QUOTE = 'eyJ2IjoxLCJza3UiOiJGRU1JLUtJVC0xMDAifQ.exemple';
const DUO_QUOTE = 'eyJ2IjoxLCJrIjoidXBzZWxsIn0.exemple';

const SERVED: UpsellServed = {
  experimentId: EXPERIMENT,
  experimentKey: 'duo-lancement',
  placement: 'step2_inline',
  forcedArmKey: null,
  arms: [
    { armId: ARM_CONTROL, key: 'temoin', isControl: true, presentationId: null },
    { armId: ARM_A, key: 'a', isControl: false, presentationId: PRESENTATION },
  ],
  presentations: [
    {
      presentationId: PRESENTATION,
      offerId: OFFER,
      template: 'carte_case',
      placement: 'step2_inline',
      content: {
        fr: {
          titre: 'Un 2e kit pour maman ou ma sœur',
          prix: '+{{prix}}',
          assurance: 'Même colis, même livraison.',
          titre_coche: '2e kit ajouté',
          detail_coche: '{{nb_kits}} kits · {{total}} + livraison',
        },
      },
      style: { fond: 'ivoire', bordure: 'fine', accent: 'sauge_profond' },
      media: null,
    },
  ],
  offers: [
    {
      offerId: OFFER,
      key: 'duo-maman',
      type: 'extra_unit',
      crmLabel: 'Kit duo',
      currency: 'MAD',
      maxPerOrder: 1,
      lines: [
        {
          sku: 'FEMI-KIT-100',
          variantId: 'pvar_0c01jxc1yn4kjp3b',
          quantity: 1,
          unitPriceCents: 9900,
          unitPriceWithCodeCents: 5900,
          compareAtUnitPriceCents: null,
          compareAtSource: 'main_net',
          priceQuote: DUO_QUOTE,
        },
      ],
      mainSkus: [],
    },
  ],
};

const CART: CartSnapshot = {
  items: [
    {
      sku: 'FEMI-KIT-100',
      name: 'Pack FemiGlow',
      quantity: 1,
      unitPriceCents: 19900,
      variantId: 'pvar_0c01jxc1yn4kjp3b',
      priceQuote: KIT_QUOTE,
    },
  ],
  totalCents: 19900,
  currency: 'MAD',
};

/**
 * Corps de `POST /api/checkout/order` d'AVANT l'upsell, tel qu'il part sur le
 * réseau, pour ce panier. Écrit à la main : c'est la référence.
 */
const KIT_LINE_JSON = `{"sku":"FEMI-KIT-100","name":"Pack FemiGlow","quantity":1,"unitPriceCents":19900,"variantId":"pvar_0c01jxc1yn4kjp3b","priceQuote":"${KIT_QUOTE}"}`;
const FORM_CONTEXT_JSON =
  '"formContext":{"formId":"wizard_kit","formMode":"wizard_embed","variantKey":"A","source":"wizard_kit","language":"fr"}';
const TODAY_BODY = `{"leadId":"${LEAD}",${FORM_CONTEXT_JSON},"items":[${KIT_LINE_JSON}],"expectedTotalCents":19900,"currency":"MAD","paymentMethod":"cod","shippingMode":"standard"}`;
const TODAY_BODY_GLOW99 = `{"leadId":"${LEAD}",${FORM_CONTEXT_JSON},"items":[${KIT_LINE_JSON}],"expectedTotalCents":9900,"currency":"MAD","paymentMethod":"cod","shippingMode":"standard","couponCode":"GLOW99"}`;
const UPSELL_REF_A = `"upsell":{"experimentId":"${EXPERIMENT}","armId":"${ARM_A}"}`;
const DUO_LINE = (price: number) =>
  `{"sku":"FEMI-KIT-100","name":"Kit duo","quantity":1,"unitPriceCents":${price},"kind":"upsell","variantId":"pvar_0c01jxc1yn4kjp3b","priceQuote":"${DUO_QUOTE}"}`;

/** Événements d'AVANT l'upsell pour ce panier (nom, paramètres). Écrits à la main. */
const CONTEXT = { form_id: 'wizard_kit', form_mode: 'wizard_embed', variant_key: 'A', lead_id: LEAD, schema_version: 'v1' };
const todayEvents = (value: number, orderTotal: number) => [
  [
    'address_completed',
    { ...CONTEXT, step_name: 'address', shipping_tier: 'standard', city_code: 'casablanca', currency: 'MAD', value },
  ],
  ['add_payment_info', { ...CONTEXT, step_name: 'payment', payment_type: 'cod', currency: 'MAD', value }],
  [
    'purchase',
    {
      ...CONTEXT,
      step_name: 'thank_you',
      transaction_id: 'o_exemple0000000000002',
      currency: 'MAD',
      value: orderTotal,
      items: [{ item_id: 'FEMI-KIT-100', item_name: 'Pack FemiGlow', price: 199, quantity: 1, currency: 'MAD' }],
      payment_type: 'cod',
    },
  ],
];

// ─────────────────────────────────────────────────────────────────────────────
// Réseau doublé
// ─────────────────────────────────────────────────────────────────────────────

type Sent = { method: string; path: string; body: string; idempotencyKey: string | null };
let sent: Sent[] = [];
let orderResponses: Array<() => Response>;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const created = (extra: Record<string, unknown> = {}, totalCents = 21900) => () =>
  json({ orderId: 'o_exemple0000000000002', status: 'pending_confirmation', totalCents, currency: 'MAD', ...extra }, 201);

const refused = (code: string, status: number, details: unknown) => () =>
  json({ error: { code, message: 'Refus.', details } }, status);

const orders = () => sent.filter((call) => call.path === '/api/checkout/order');
const emitted = () => emitMock.mock.calls.map((call) => [call[0], call[1]]);
const purchase = () => emitMock.mock.calls.find((call) => call[0] === 'purchase')?.[1] as Record<string, unknown>;

function seed(options: { coupon?: [string, number, 'promo' | 'credit'] } = {}) {
  const store = useWizardStore.getState();
  store.reset();
  store.setFormContext({
    formId: 'wizard_kit',
    formMode: 'wizard_embed',
    variantKey: 'A',
    source: 'wizard_kit',
    language: 'fr',
  });
  store.setLeadId(LEAD);
  store.setCartSnapshot(CART);
  if (options.coupon) store.setCoupon(...options.coupon);
}

/** La fiche a reçu le bras A du serveur ; `selected` : la cliente a coché. */
function assignArmA(selected: boolean) {
  markUpsellAssigned(LEAD, { experimentId: EXPERIMENT, armId: ARM_A, isControl: false });
  const store = useWizardStore.getState();
  store.setUpsellAssignment({ experimentId: EXPERIMENT, armId: ARM_A, offerId: OFFER, presentationId: PRESENTATION });
  if (selected) store.setUpsellSelected(true);
}

function wrapperWith(served: UpsellServed | null) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(UpsellServedContext.Provider, { value: served }, children);
  };
}

const ADDRESS = { city: 'Casablanca', addressLine1: '12 rue des Roses', country: 'MA', shippingMode: 'standard' as const };

async function confirm(served: UpsellServed | null) {
  const { result } = renderHook(() => useAddressMutation(), { wrapper: wrapperWith(served) });
  let error: unknown = null;
  await act(async () => {
    try {
      await result.current.execute(ADDRESS);
    } catch (e) {
      error = e;
    }
  });
  return { result, error };
}

beforeEach(() => {
  sent = [];
  orderResponses = [created()];
  emitMock.mockReset();
  window.sessionStorage.clear();
  resetUpsellSession();
  seed();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const path = String(url);
      const headers = (init.headers ?? {}) as Record<string, string>;
      sent.push({
        method: String(init.method),
        path,
        body: String(init.body ?? ''),
        idempotencyKey: headers['Idempotency-Key'] ?? null,
      });
      if (path.endsWith('/address')) return json({ leadId: LEAD, status: 'address_set' });
      if (path.endsWith('/payment')) return json({ leadId: LEAD, status: 'payment_selected', nextStep: 'thank_you' });
      if (path === '/api/checkout/lead') return json({ leadId: LEAD, status: 'created' });
      if (path === '/api/checkout/order') {
        const next = orderResponses.shift();
        if (!next) throw new Error('Commande envoyée une fois de trop.');
        return next();
      }
      throw new Error(`Appel inattendu : ${path}`);
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ─────────────────────────────────────────────────────────────────────────────
// 1. Non-régression
// ─────────────────────────────────────────────────────────────────────────────

describe("sans upsell : identique à aujourd'hui", () => {
  it("identique — sans fournisseur d'upsell : corps de la commande à l'octet, mêmes appels, mêmes événements", async () => {
    const { result } = renderHook(() => useAddressMutation());
    await act(async () => {
      await result.current.execute(ADDRESS);
    });

    expect(sent.map((call) => `${call.method} ${call.path}`)).toEqual([
      `PATCH /api/checkout/lead/${LEAD}/address`,
      `PATCH /api/checkout/lead/${LEAD}/payment`,
      'POST /api/checkout/order',
    ]);
    expect(orders()[0]!.body).toBe(TODAY_BODY);
    expect(emitted()).toEqual(todayEvents(199, 219));
    expect(Object.keys(purchase())).not.toContain('upsell_selected');
    expect(useWizardStore.getState().currentStep).toBe('thank_you');
  });

  it("identique — service coupé au rendu (rien de servi) : corps à l'octet, mêmes événements", async () => {
    await confirm(null);
    expect(orders()[0]!.body).toBe(TODAY_BODY);
    expect(emitted()).toEqual(todayEvents(199, 219));
  });

  it("identique — service coupé, code GLOW99 appliqué : corps à l'octet", async () => {
    seed({ coupon: ['GLOW99', 10000, 'promo'] });
    orderResponses = [created({ couponCode: 'GLOW99', discountCents: 10000 }, 11900)];
    await confirm(null);
    expect(orders()[0]!.body).toBe(TODAY_BODY_GLOW99);
    expect(emitted()).toEqual(todayEvents(199, 119));
  });

  it("identique — service coupé alors qu'une case cochée d'une visite précédente reste dans le store : corps à l'octet", async () => {
    assignArmA(true);
    resetUpsellSession();
    await confirm(null);
    expect(orders()).toHaveLength(1);
    expect(orders()[0]!.body).toBe(TODAY_BODY);
    expect(emitted()).toEqual(todayEvents(199, 219));
  });

  it("offre servie mais tirage sans réponse en 1,5 s (fiche hors expérience) : corps à l'octet, mêmes événements", async () => {
    markUpsellAssignOff(LEAD);
    await confirm(SERVED);
    expect(orders()[0]!.body).toBe(TODAY_BODY);
    expect(emitted()).toEqual(todayEvents(199, 219));
  });

  it("offre servie, tirage pas encore répondu : corps à l'octet", async () => {
    await confirm(SERVED);
    expect(orders()[0]!.body).toBe(TODAY_BODY);
    expect(emitted()).toEqual(todayEvents(199, 219));
  });

  it("l'envoi de la commande n'appelle jamais la route de la coche", async () => {
    assignArmA(true);
    orderResponses = [created({ upsellCents: 9900, itemsCount: 2 }, 31800)];
    await confirm(SERVED);
    expect(sent.some((call) => call.path.endsWith('/upsell'))).toBe(false);
  });
});

describe('fiche dans une expérience, 2e kit NON coché', () => {
  it("bras avec carte : mêmes lignes, même total, mêmes clés dans le même ordre ; seul s'ajoute, en dernier, le bras de la fiche", async () => {
    assignArmA(false);
    orderResponses = [created({ upsellCents: 0, itemsCount: 1 })];
    await confirm(SERVED);

    expect(orders()).toHaveLength(1);
    expect(orders()[0]!.body).toBe(`${TODAY_BODY.slice(0, -1)},${UPSELL_REF_A}}`);
    // Mesure : les trois événements d'aujourd'hui, purchase complété de trois clés.
    const [address, payment, bought] = todayEvents(199, 219);
    expect(emitted()).toEqual([
      address,
      payment,
      ['purchase', { ...(bought![1] as object), upsell_selected: false, upsell_value: 0, upsell_arm: ARM_A }],
    ]);
  });

  it('bras témoin : commande à un kit, bras joint, upsell_selected faux', async () => {
    markUpsellAssigned(LEAD, { experimentId: EXPERIMENT, armId: ARM_CONTROL, isControl: true });
    orderResponses = [created({ upsellCents: 0, itemsCount: 1 })];
    await confirm(SERVED);

    expect(orders()[0]!.body).toBe(
      `${TODAY_BODY.slice(0, -1)},"upsell":{"experimentId":"${EXPERIMENT}","armId":"${ARM_CONTROL}"}}`,
    );
    expect(purchase()).toMatchObject({ upsell_selected: false, upsell_value: 0, upsell_arm: ARM_CONTROL });
    expect((purchase().items as unknown[]).length).toBe(1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. 2e kit coché
// ─────────────────────────────────────────────────────────────────────────────

describe('2e kit coché', () => {
  it('sans code : ligne kind upsell avec son devis, expectedTotalCents = 19900 + 9900, bras joint', async () => {
    assignArmA(true);
    orderResponses = [created({ upsellCents: 9900, itemsCount: 2 }, 31800)];
    await confirm(SERVED);

    expect(orders()).toHaveLength(1);
    expect(orders()[0]!.body).toBe(
      `{"leadId":"${LEAD}",${FORM_CONTEXT_JSON},"items":[${KIT_LINE_JSON},${DUO_LINE(9900)}],"expectedTotalCents":29800,"currency":"MAD","paymentMethod":"cod","shippingMode":"standard",${UPSELL_REF_A}}`,
    );
    // Le panier du store, lui, n'a pas bougé (D05).
    expect(useWizardStore.getState().cartSnapshot).toBe(CART);
  });

  it('mesure : valeur du panier composé, purchase = total du serveur, items composés, upsell_selected, upsell_value, upsell_arm', async () => {
    assignArmA(true);
    orderResponses = [created({ upsellCents: 9900, itemsCount: 2 }, 31800)];
    await confirm(SERVED);

    const events = emitted();
    expect(events.map((event) => event[0])).toEqual(['address_completed', 'add_payment_info', 'purchase']);
    expect(events[0]![1]).toMatchObject({ value: 298, currency: 'MAD' });
    expect(events[1]![1]).toMatchObject({ value: 298, currency: 'MAD' });
    expect(purchase()).toMatchObject({
      transaction_id: 'o_exemple0000000000002',
      // Total du serveur, livraison comprise — pas un calcul du navigateur.
      value: 318,
      currency: 'MAD',
      upsell_selected: true,
      upsell_value: 99,
      upsell_arm: ARM_A,
    });
    expect(purchase().items).toEqual([
      { item_id: 'FEMI-KIT-100', item_name: 'Pack FemiGlow', price: 199, quantity: 1, currency: 'MAD' },
      { item_id: 'FEMI-KIT-100', item_name: 'Kit duo', item_variant: 'upsell', price: 99, quantity: 1, currency: 'MAD' },
    ]);
  });

  it('avec GLOW99 : expectedTotalCents = 19900 − 10000 + 5900 = 15800, la ligne est au prix avec code', async () => {
    seed({ coupon: ['GLOW99', 10000, 'promo'] });
    assignArmA(true);
    orderResponses = [created({ couponCode: 'GLOW99', discountCents: 10000, upsellCents: 5900, itemsCount: 2 }, 17800)];
    await confirm(SERVED);

    expect(orders()[0]!.body).toBe(
      `{"leadId":"${LEAD}",${FORM_CONTEXT_JSON},"items":[${KIT_LINE_JSON},${DUO_LINE(5900)}],"expectedTotalCents":15800,"currency":"MAD","paymentMethod":"cod","shippingMode":"standard","couponCode":"GLOW99",${UPSELL_REF_A}}`,
    );
    expect(purchase()).toMatchObject({ value: 178, upsell_selected: true, upsell_value: 59 });
  });

  it("code retiré juste avant de confirmer : la case reste cochée, la ligne repart au prix sans code", async () => {
    seed({ coupon: ['GLOW99', 10000, 'promo'] });
    assignArmA(true);
    useWizardStore.getState().clearCoupon();
    orderResponses = [created({ upsellCents: 9900, itemsCount: 2 }, 31800)];
    await confirm(SERVED);
    const body = JSON.parse(orders()[0]!.body) as { items: Array<{ unitPriceCents: number }>; expectedTotalCents: number; couponCode?: string };
    expect(body.items[1]!.unitPriceCents).toBe(9900);
    expect(body.expectedTotalCents).toBe(29800);
    expect(body.couponCode).toBeUndefined();
  });

  it('crédit de fidélité : pas un code promo (2e kit à 99), et plafonné aux lignes principales', async () => {
    seed({ coupon: ['FG-SALMA', 25000, 'credit'] });
    assignArmA(true);
    orderResponses = [created({ upsellCents: 9900, itemsCount: 2 }, 11900)];
    await confirm(SERVED);
    const body = JSON.parse(orders()[0]!.body) as { items: Array<{ unitPriceCents: number }>; expectedTotalCents: number; couponCode?: string };
    // mainSubtotalCents − min(crédit, mainSubtotalCents) + upsellCents = 19900 − 19900 + 9900.
    expect(body.expectedTotalCents).toBe(9900);
    expect(body.items[1]!.unitPriceCents).toBe(9900);
    expect(body.couponCode).toBe('FG-SALMA');
  });

  it('code mémorisé sans montant validé : ni code ni prix avec code (garde anti-422 conservée)', async () => {
    seed({ coupon: ['GLOW99', 0, 'promo'] });
    assignArmA(true);
    orderResponses = [created({ upsellCents: 9900, itemsCount: 2 }, 31800)];
    await confirm(SERVED);
    const body = JSON.parse(orders()[0]!.body) as { items: Array<{ unitPriceCents: number }>; expectedTotalCents: number; couponCode?: string };
    expect(body.couponCode).toBeUndefined();
    expect(body.items[1]!.unitPriceCents).toBe(9900);
    expect(body.expectedTotalCents).toBe(29800);
  });

  it('doublon : la commande renvoyée ne porte pas de 2e kit (upsellCents 0) — la mesure dit la vérité', async () => {
    assignArmA(true);
    orderResponses = [() => json({ orderId: 'o_exemple0000000000002', status: 'pending_confirmation', totalCents: 21900, currency: 'MAD', upsellCents: 0, itemsCount: 1 })];
    await confirm(SERVED);
    expect(purchase()).toMatchObject({ value: 219, upsell_selected: false, upsell_value: 0 });
    expect(purchase().items).toEqual([
      { item_id: 'FEMI-KIT-100', item_name: 'Pack FemiGlow', price: 199, quantity: 1, currency: 'MAD' },
    ]);
  });

  it("serveur ancien (réponse sans upsellCents) : upsell_selected d'après ce qui a été commandé, pas de upsell_value inventée", async () => {
    assignArmA(true);
    orderResponses = [created({}, 31800)];
    await confirm(SERVED);
    expect(purchase()).toMatchObject({ upsell_selected: true, upsell_arm: ARM_A });
    expect(Object.keys(purchase())).not.toContain('upsell_value');
    expect((purchase().items as unknown[]).length).toBe(2);
  });

  it("texte de la carte manquant pour la langue : la case d'une autre visite n'est pas commandée", async () => {
    assignArmA(true);
    const served: UpsellServed = {
      ...SERVED,
      presentations: [{ ...SERVED.presentations[0]!, content: { fr: { titre: 'Un 2e kit' } } }],
    };
    await confirm(served);
    const body = JSON.parse(orders()[0]!.body) as { items: unknown[]; expectedTotalCents: number };
    expect(body.items).toHaveLength(1);
    expect(body.expectedTotalCents).toBe(19900);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. Ligne refusée (AR10)
// ─────────────────────────────────────────────────────────────────────────────

describe("ligne d'upsell refusée par le serveur", () => {
  it('409 upsell_unavailable : la ligne est retirée et la commande renvoyée UNE fois, clé neuve, sans rien demander', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    assignArmA(true);
    orderResponses = [
      refused('upsell_unavailable', 409, { reason: 'stock', expectedTotalWithoutUpsellCents: 19900 }),
      created({ upsellCents: 0, itemsCount: 1 }),
    ];
    const { result, error } = await confirm(SERVED);

    expect(error).toBeNull();
    expect(result.current.status).toBe('success');
    expect(orders()).toHaveLength(2);
    expect(JSON.parse(orders()[0]!.body).items).toHaveLength(2);
    // Le renvoi : le corps d'aujourd'hui, plus le bras de la fiche.
    expect(orders()[1]!.body).toBe(`${TODAY_BODY.slice(0, -1)},${UPSELL_REF_A}}`);
    // Clé d'idempotence neuve.
    expect(orders()[0]!.idempotencyKey).toBeTruthy();
    expect(orders()[1]!.idempotencyKey).toBeTruthy();
    expect(orders()[1]!.idempotencyKey).not.toBe(orders()[0]!.idempotencyKey);

    // La case est décochée, la carte se replie, le remerciement saura le dire.
    expect(useWizardStore.getState().upsell?.selected).toBe(false);
    expect(getUpsellSession().refusal).toEqual({ code: 'upsell_unavailable', reason: 'stock' });
    expect(useWizardStore.getState().currentStep).toBe('thank_you');
    expect(useWizardStore.getState().orderId).toBe('o_exemple0000000000002');

    // Aucune erreur montrée ni mesurée ; un seul achat, à un kit.
    expect(emitted().map((event) => event[0])).toEqual(['address_completed', 'add_payment_info', 'purchase']);
    expect(purchase()).toMatchObject({ value: 219, upsell_selected: false, upsell_value: 0, upsell_arm: ARM_A });
    expect((purchase().items as unknown[]).length).toBe(1);
    expect(warn.mock.calls.filter((call) => call[0] === 'upsell.line_refused')).toEqual([
      ['upsell.line_refused', { leadId: LEAD, code: 'upsell_unavailable', reason: 'stock', offerId: OFFER, armId: ARM_A }],
    ]);
  });

  it('422 price_mismatch alors que la demande portait un 2e kit : même traitement', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    assignArmA(true);
    orderResponses = [
      refused('price_mismatch', 422, { expectedTotalCents: 29800, computedTotalCents: 25800, upsellCents: 5900 }),
      created({ upsellCents: 0, itemsCount: 1 }),
    ];
    const { error } = await confirm(SERVED);
    expect(error).toBeNull();
    expect(orders()).toHaveLength(2);
    expect(JSON.parse(orders()[1]!.body).items).toHaveLength(1);
    expect(JSON.parse(orders()[1]!.body).expectedTotalCents).toBe(19900);
    expect(getUpsellSession().refusal?.code).toBe('price_mismatch');
    expect(useWizardStore.getState().currentStep).toBe('thank_you');
  });

  it("422 price_mismatch SANS 2e kit : comportement d'aujourd'hui, aucun renvoi", async () => {
    assignArmA(false);
    orderResponses = [refused('price_mismatch', 422, { expectedTotalCents: 19900, computedTotalCents: 9900 })];
    const { result, error } = await confirm(SERVED);
    expect(orders()).toHaveLength(1);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('price_mismatch');
    expect(result.current.status).toBe('error');
    expect(getUpsellSession().refusal).toBeNull();
    expect(emitted().map((event) => event[0])).toEqual(['address_completed', 'add_payment_info', 'wizard_error']);
  });

  it("le renvoi échoue à son tour : pas de troisième essai, l'erreur suit le traitement habituel", async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    assignArmA(true);
    orderResponses = [
      refused('upsell_unavailable', 409, { reason: 'offer_inactive' }),
      refused('price_mismatch', 422, { expectedTotalCents: 19900, computedTotalCents: 9900 }),
    ];
    const { result, error } = await confirm(SERVED);
    expect(orders()).toHaveLength(2);
    expect((error as ApiError).code).toBe('price_mismatch');
    expect(result.current.status).toBe('error');
    expect(useWizardStore.getState().currentStep).not.toBe('thank_you');
    expect(emitted().map((event) => event[0])).toEqual(['address_completed', 'add_payment_info', 'wizard_error']);
    // La case reste décochée : un nouvel appui sur Confirmer repart à un kit.
    expect(useWizardStore.getState().upsell?.selected).toBe(false);
  });

  it("autre refus avec un 2e kit (rupture du kit principal) : aucun renvoi, comportement d'aujourd'hui", async () => {
    assignArmA(true);
    orderResponses = [refused('stock_insufficient', 409, { shortages: [] })];
    const { error } = await confirm(SERVED);
    expect(orders()).toHaveLength(1);
    expect((error as ApiError).code).toBe('stock_insufficient');
    expect(useWizardStore.getState().upsell?.selected).toBe(true);
    expect(getUpsellSession().refusal).toBeNull();
  });

  it('erreur réseau avec un 2e kit : aucun renvoi automatique, la case reste cochée (P5b)', async () => {
    assignArmA(true);
    orderResponses = [
      () => {
        throw new TypeError('Failed to fetch');
      },
    ];
    const { result, error } = await confirm(SERVED);
    expect(orders()).toHaveLength(1);
    expect(error).toBeInstanceOf(ApiError);
    expect(result.current.status).toBe('error');
    expect(useWizardStore.getState().upsell?.selected).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 4. Fiche renvoyée depuis l'étape 1
// ─────────────────────────────────────────────────────────────────────────────

describe("panier envoyé avec la fiche (étape 1)", () => {
  const LEAD_INPUT = { firstName: 'Salma', phone: '0612345678', consent: true as const, consentVersion: 'v1' };

  async function submitLead(served: UpsellServed | null) {
    const { result } = renderHook(() => useLeadCaptureMutation(), { wrapper: wrapperWith(served) });
    await act(async () => {
      await result.current.execute(LEAD_INPUT);
    });
    const call = sent.find((entry) => entry.path === '/api/checkout/lead')!;
    return JSON.parse(call.body) as { cartSnapshot: CartSnapshot & { discountCents?: number; couponCode?: string } };
  }

  it("sans 2e kit coché : le panier de la fiche est celui d'aujourd'hui", async () => {
    seed({ coupon: ['GLOW99', 10000, 'promo'] });
    assignArmA(false);
    const body = await submitLead(SERVED);
    expect(JSON.stringify(body.cartSnapshot)).toBe(
      `{"items":[${KIT_LINE_JSON}],"totalCents":19900,"currency":"MAD","discountCents":10000,"couponCode":"GLOW99"}`,
    );
  });

  it("retour à l'étape 1 avec le 2e kit coché : le panier composé part avec la fiche, remise plafonnée aux lignes principales", async () => {
    seed({ coupon: ['FG-SALMA', 25000, 'credit'] });
    assignArmA(true);
    const body = await submitLead(SERVED);
    expect(body.cartSnapshot.items).toHaveLength(2);
    expect(body.cartSnapshot.items[1]).toMatchObject({ kind: 'upsell', name: 'Kit duo', unitPriceCents: 9900 });
    expect(body.cartSnapshot.totalCents).toBe(29800);
    expect(body.cartSnapshot.discountCents).toBe(19900);
    // La valeur du lead reste celle du panier de l'étape 1, sans 2e kit.
    const lead = emitMock.mock.calls.find((call) => call[0] === 'lead_capture')?.[1] as { value: number };
    expect(lead.value).toBe(199);
  });
});

describe('réponse de la commande gardée pour le remerciement (CO-27)', () => {
  it('2e kit commandé : le montant et les unités comptés par le serveur sont gardés pour la fiche', async () => {
    assignArmA(true);
    orderResponses = [created({ upsellCents: 9900, itemsCount: 2 }, 31800)];
    await confirm(SERVED);
    expect(getUpsellSession().leadId).toBe(LEAD);
    expect(getUpsellSession().order).toEqual({ upsellCents: 9900, itemsCount: 2 });
  });

  it('doublon à un kit, case cochée : 0 et 1 sont gardés — le remerciement dira un kit', async () => {
    assignArmA(true);
    orderResponses = [() => json({ orderId: 'o_exemple0000000000002', status: 'pending_confirmation', totalCents: 21900, currency: 'MAD', upsellCents: 0, itemsCount: 1 })];
    await confirm(SERVED);
    expect(getUpsellSession().order).toEqual({ upsellCents: 0, itemsCount: 1 });
  });

  it('serveur ancien (réponse sans les champs) : rangés à null', async () => {
    assignArmA(true);
    orderResponses = [created({}, 31800)];
    await confirm(SERVED);
    expect(getUpsellSession().order).toEqual({ upsellCents: null, itemsCount: null });
  });

  it('service coupé : rien n’est gardé', async () => {
    await confirm(null);
    expect(getUpsellSession().order).toBeNull();
  });
});
