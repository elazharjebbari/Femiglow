/**
 * UPS-036 — hook de la carte du 2e kit : tirage par le serveur, coche,
 * enregistrement, exposition, panier composé. Store réel, `fetch` doublé :
 * la route `PATCH …/upsell` est écrite en parallèle, le test code contre le
 * contrat (07-prix-commande/contrat-api.yaml, `contracts.ts`).
 */
import { act, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CartSnapshot } from '@/lib/checkout/schemas/common';
import { useWizardStore } from '@/lib/checkout/state/wizard-store';
import {
  UpsellServedContext,
  getUpsellSession,
  resetUpsellSession,
  signalUpsellLineRefused,
} from '@/lib/upsell/client';
import {
  upsellStateInputSchema,
  type UpsellSelection,
  type UpsellServed,
  type UpsellStateResult,
} from '@/lib/upsell/contracts';

import { useComposedCart, useUpsell, type UpsellView } from './use-upsell';

// ─────────────────────────────────────────────────────────────────────────────
// Doublures
// ─────────────────────────────────────────────────────────────────────────────

const emitMock = vi.fn();
vi.mock('@/lib/tracking/use-tracking', () => ({
  useTracking: () => ({ emit: emitMock, flush: () => undefined, consent: {}, isReady: true }),
}));
vi.mock('@/lib/checkout/use-shipping-config', () => ({
  useShippingConfig: () => ({ freeShipping: false, loading: false }),
}));
vi.mock('@/lib/checkout/flags', () => ({ isOptimisticWizardClientEnabled: () => false }));
vi.mock('@/lib/checkout/state/lead-sync-singleton', () => ({
  getLeadSyncQueue: () => ({ flush: () => Promise.resolve() }),
}));
vi.mock('@/lib/tracking/identity', () => ({ getAnonymousId: () => 'aid_test0001' }));

const EXPERIMENT = 'uex_duolancement00000001';
const ARM_A = 'uar_brasa000000000000001';
const ARM_CONTROL = 'uar_temoin00000000000001';
const OFFER = 'uof_duomaman000000000001';
const PRESENTATION = 'upr_cartecase00000000001';
const LEAD = 'cl_exemple0000000000002';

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
          prix_reference: 'au lieu de {{prix_reference}}',
          assurance: 'Même colis, même livraison.',
          titre_coche: '2e kit ajouté · vous économisez {{economie}}',
          detail_coche: '{{nb_kits}} kits · {{total}} + livraison',
        },
        ar: {
          titre: 'كيت ثانٍ لأمي أو أختي',
          prix: '+{{prix}}',
          assurance: 'نفس الطرد، نفس التوصيل.',
          titre_coche: 'أُضيف الكيت الثاني',
          detail_coche: 'كيتان · {{total}} + التوصيل',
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
          priceQuote: 'eyJ2IjoxLCJrIjoidXBzZWxsIn0.exemple',
        },
      ],
      mainSkus: [],
    },
  ],
};

const CART: CartSnapshot = Object.freeze({
  items: [
    {
      sku: 'FEMI-KIT-100',
      name: 'Pack FemiGlow',
      quantity: 1,
      unitPriceCents: 19900,
      variantId: 'pvar_0c01jxc1yn4kjp3b',
      priceQuote: 'eyJ2IjoxLCJza3UiOiJGRU1JLUtJVC0xMDAifQ.exemple',
    },
  ],
  totalCents: 19900,
  currency: 'MAD',
}) as CartSnapshot;

const SELECTION: UpsellSelection = {
  experimentId: EXPERIMENT,
  armId: ARM_A,
  offerId: OFFER,
  presentationId: PRESENTATION,
  exposed: false,
  selected: false,
  promoCodeApplied: false,
};

type FetchCall = { url: string; init: RequestInit; body: Record<string, unknown> };
let fetchCalls: FetchCall[] = [];
let respond: (call: FetchCall) => Promise<Response> | Response;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function result(overrides: Partial<UpsellStateResult> = {}): UpsellStateResult {
  return {
    applied: true,
    experimentId: EXPERIMENT,
    armId: ARM_A,
    isControl: false,
    selected: false,
    upsellCents: 0,
    cartTotalCents: 19900,
    ...overrides,
  };
}

/** Réponse par défaut : le serveur tire le bras A et accepte chaque état. */
function defaultResponder(call: FetchCall): Response {
  if (call.body.action === 'assign') return json(result());
  return json(result({ selected: call.body.selected === true }));
}

const calls = (action: 'assign' | 'state') => fetchCalls.filter((call) => call.body.action === action);
const emitted = (name: string) => emitMock.mock.calls.filter((call) => call[0] === name);

function seed(options: { lead?: string | null; selection?: UpsellSelection | null; language?: 'fr' | 'ar' } = {}) {
  const store = useWizardStore.getState();
  store.reset();
  store.setFormContext({
    formId: 'wizard_kit',
    formMode: 'wizard_embed',
    variantKey: 'A',
    source: 'wizard_kit',
    language: options.language ?? 'fr',
  });
  if (options.lead !== null) store.setLeadId(options.lead ?? LEAD);
  store.setCartSnapshot(CART);
  useWizardStore.setState((state) => ({
    leadDraft: { ...state.leadDraft, firstName: 'Salma' },
    addressDraft: { ...state.addressDraft, city: 'Casablanca', citySlug: 'casablanca', cityDeliveryPriceMad: 20 },
    upsell: options.selection ?? null,
  }));
}

function wrapperWith(served: UpsellServed | null) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(UpsellServedContext.Provider, { value: served }, children);
  };
}

function mount(served: UpsellServed | null = SERVED, open = true) {
  return renderHook(
    ({ isOpen }: { isOpen: boolean }) => ({
      view: useUpsell('step2_inline', { open: isOpen }),
      cart: useComposedCart(),
    }),
    { wrapper: wrapperWith(served), initialProps: { isOpen: open } },
  );
}

type Ready = Extract<UpsellView, { status: 'ready' | 'unavailable' }>;
function ready(view: UpsellView): Ready {
  if (view.status === 'off') throw new Error('La carte devrait être affichée (status off).');
  return view;
}

/** Laisse passer le temps, promesses comprises. */
async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  fetchCalls = [];
  respond = defaultResponder;
  emitMock.mockReset();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const call: FetchCall = { url: String(url), init, body: JSON.parse(String(init.body)) as Record<string, unknown> };
      fetchCalls.push(call);
      return respond(call);
    }),
  );
  resetUpsellSession();
  seed();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

// ─────────────────────────────────────────────────────────────────────────────
// Tirage du bras (AR01, AR24)
// ─────────────────────────────────────────────────────────────────────────────

describe('tirage du bras par le serveur', () => {
  it("envoie « assign » une fois à l'entrée de l'étape 2, sans bras ni prix, et affiche la carte du bras reçu", async () => {
    const { result: hook, rerender } = mount();
    expect(hook.current.view.status).toBe('off');
    await wait(0);

    expect(calls('assign')).toHaveLength(1);
    const call = calls('assign')[0]!;
    expect(call.url).toBe(`/api/checkout/lead/${LEAD}/upsell`);
    expect(call.init.method).toBe('PATCH');
    expect(call.body).toEqual({ action: 'assign', locale: 'fr', device: 'desktop', anonymousId: 'aid_test0001' });
    expect(upsellStateInputSchema.safeParse(call.body).success).toBe(true);

    const view = ready(hook.current.view);
    expect(view.status).toBe('ready');
    expect(view.selected).toBe(false);
    expect(view.meta).toEqual({ experimentId: EXPERIMENT, armId: ARM_A, offerId: OFFER, presentationId: PRESENTATION });
    expect(view.presentation.template).toBe('carte_case');
    expect(useWizardStore.getState().upsell).toEqual(SELECTION);

    rerender({ isOpen: true });
    await wait(5000);
    expect(calls('assign')).toHaveLength(1);
  });

  it("ne redemande pas le tirage quand l'étape 2 est quittée puis rouverte", async () => {
    const first = mount();
    await wait(0);
    first.unmount();
    const second = mount();
    await wait(0);
    expect(calls('assign')).toHaveLength(1);
    expect(second.result.current.view.status).toBe('ready');
  });

  it('bras témoin : aucune carte, aucune sélection, aucun événement, le bras reste connu pour la commande', async () => {
    respond = () => json(result({ armId: ARM_CONTROL, isControl: true }));
    const { result: hook } = mount();
    await wait(0);

    expect(hook.current.view).toEqual({ status: 'off' });
    expect(useWizardStore.getState().upsell).toBeNull();
    expect(hook.current.cart).toBe(CART);
    expect(emitMock).not.toHaveBeenCalled();
    expect(getUpsellSession().assignment).toEqual({ experimentId: EXPERIMENT, armId: ARM_CONTROL, isControl: true });
  });

  it("sans réponse en 1,5 s : pas de carte, même si la réponse arrive ensuite (AR24)", async () => {
    let release: (response: Response) => void = () => undefined;
    respond = () =>
      new Promise<Response>((resolve) => {
        release = resolve;
      });
    const { result: hook } = mount();
    await wait(1499);
    expect(hook.current.view.status).toBe('off');
    expect(getUpsellSession().assign).toBe('pending');

    await wait(1);
    expect(getUpsellSession().assign).toBe('off');
    expect(hook.current.view.status).toBe('off');

    // La réponse arrive après le délai : elle ne change plus rien.
    await act(async () => {
      release(json(result()));
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(hook.current.view.status).toBe('off');
    expect(useWizardStore.getState().upsell).toBeNull();
    expect(calls('state')).toHaveLength(0);
  });

  it("réseau en échec au tirage : pas de carte, aucune exception", async () => {
    respond = () => Promise.reject(new TypeError('Failed to fetch'));
    const { result: hook } = mount();
    await wait(0);
    expect(hook.current.view.status).toBe('off');
    expect(hook.current.cart).toBe(CART);
  });

  it.each(['upsell_off', 'not_eligible', 'experiment_not_running', 'lead_not_found'] as const)(
    'réponse non appliquée (%s) : pas de carte',
    async (reason) => {
      respond = () => json(result({ applied: false, reason, armId: null, experimentId: null }));
      const { result: hook } = mount();
      await wait(0);
      expect(hook.current.view.status).toBe('off');
      expect(useWizardStore.getState().upsell).toBeNull();
    },
  );

  it('service coupé au rendu de la page (rien de servi) : aucun appel, aucune carte', async () => {
    const { result: hook } = mount(null);
    await wait(5000);
    expect(fetchCalls).toHaveLength(0);
    expect(hook.current.view).toEqual({ status: 'off' });
    expect(hook.current.cart).toBe(CART);
    expect(emitMock).not.toHaveBeenCalled();
  });

  it('recette : la clé de bras et le jeton du lien de recette sont renvoyés ensemble au tirage (AR21) [revue I3]', async () => {
    mount({ ...SERVED, forcedArmKey: 'a', forcedArmToken: 'jeton-du-lien-de-recette' });
    await wait(0);
    expect(calls('assign')[0]!.body).toMatchObject({ forcedArmKey: 'a', forcedArmToken: 'jeton-du-lien-de-recette' });
  });

  it('[revue I3] une clé de bras sans jeton n\'est pas envoyée : rien n\'est forcé depuis le navigateur', async () => {
    mount({ ...SERVED, forcedArmKey: 'a' });
    await wait(0);
    const body = calls('assign')[0]!.body;
    expect('forcedArmKey' in body).toBe(false);
    expect('forcedArmToken' in body).toBe(false);
  });

  it("reprise après rechargement : la sélection d'une visite précédente s'affiche tout de suite, sans annonce ni événement", async () => {
    seed({ selection: { ...SELECTION, selected: true, exposed: true } });
    const { result: hook } = mount();
    const view = ready(hook.current.view);
    expect(view.selected).toBe(true);
    expect(hook.current.cart?.items).toHaveLength(2);

    await wait(3000);
    expect(ready(hook.current.view).selected).toBe(true);
    expect(ready(hook.current.view).announcement).toBe('');
    expect(emitMock).not.toHaveBeenCalled();
  });

  it("reprise : le serveur répond avec le témoin — il fait autorité, la sélection est effacée", async () => {
    seed({ selection: { ...SELECTION, selected: true } });
    respond = () => json(result({ armId: ARM_CONTROL, isControl: true }));
    const { result: hook } = mount();
    await wait(0);
    expect(hook.current.view.status).toBe('off');
    expect(useWizardStore.getState().upsell).toBeNull();
    expect(hook.current.cart).toBe(CART);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Coche et enregistrement
// ─────────────────────────────────────────────────────────────────────────────

describe('coche et enregistrement', () => {
  it("trois appuis rapides : un seul PATCH, avec l'état final ; les événements partent à chaque appui", async () => {
    const { result: hook } = mount();
    await wait(0);

    act(() => ready(hook.current.view).toggle());
    expect(ready(hook.current.view).selected).toBe(true);
    await wait(150);
    act(() => ready(hook.current.view).toggle());
    expect(ready(hook.current.view).selected).toBe(false);
    await wait(150);
    act(() => ready(hook.current.view).toggle());
    expect(ready(hook.current.view).selected).toBe(true);

    expect(calls('state')).toHaveLength(0);
    await wait(399);
    expect(calls('state')).toHaveLength(0);
    await wait(1);

    expect(calls('state')).toHaveLength(1);
    const body = calls('state')[0]!.body;
    expect(body).toEqual({
      action: 'state',
      experimentId: EXPERIMENT,
      armId: ARM_A,
      exposed: false,
      selected: true,
      couponCode: null,
      locale: 'fr',
      device: 'desktop',
    });
    expect(upsellStateInputSchema.safeParse(body).success).toBe(true);
    // Aucun prix ne part du navigateur (D04).
    expect(JSON.stringify(body)).not.toMatch(/cents|price|prix/iu);

    await wait(10_000);
    expect(calls('state')).toHaveLength(1);
    expect(ready(hook.current.view).sync).toBe('ok');

    expect(emitMock.mock.calls.map((call) => call[0])).toEqual(['upsell_select', 'upsell_unselect', 'upsell_select']);
    expect(emitted('upsell_select')[0]![1]).toMatchObject({
      upsell_experiment: EXPERIMENT,
      upsell_arm: ARM_A,
      upsell_offer: OFFER,
      upsell_presentation: PRESENTATION,
      upsell_placement: 'step2_inline',
      upsell_price: 99,
      locale: 'fr',
      toggle_count: 1,
    });
    expect(emitted('upsell_unselect')[0]![1]).toMatchObject({ toggle_count: 2 });
    expect(emitted('upsell_select')[1]![1]).toMatchObject({ toggle_count: 3 });
  });

  it("toggle(next) avec l'état déjà en place ne fait rien", async () => {
    const { result: hook } = mount();
    await wait(0);
    act(() => ready(hook.current.view).toggle(false));
    await wait(1000);
    expect(calls('state')).toHaveLength(0);
    expect(emitMock).not.toHaveBeenCalled();
  });

  it("un appui pendant un PATCH en vol n'annule pas celui-ci : l'état suivant part seul, après", async () => {
    const pending: Array<(response: Response) => void> = [];
    respond = (call) =>
      call.body.action === 'assign'
        ? json(result())
        : new Promise<Response>((resolve) => {
            pending.push(resolve);
          });
    const { result: hook } = mount();
    await wait(0);

    act(() => ready(hook.current.view).toggle(true));
    await wait(400);
    expect(calls('state')).toHaveLength(1);
    expect(ready(hook.current.view).sync).toBe('pending');

    act(() => ready(hook.current.view).toggle(false));
    await wait(400);
    // Le premier appel est toujours en vol : le second attend.
    expect(calls('state')).toHaveLength(1);

    await act(async () => {
      pending[0]!(json(result({ selected: true })));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(calls('state')).toHaveLength(2);
    expect(calls('state')[1]!.body.selected).toBe(false);
    await act(async () => {
      pending[1]!(json(result({ selected: false })));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(ready(hook.current.view).sync).toBe('ok');
  });

  it("PATCH en échec : 2 nouveaux essais (1 s, 3 s), puis sync failed et journal upsell.patch_failed ; ni exception ni bandeau", async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    respond = (call) => (call.body.action === 'assign' ? json(result()) : json({ error: { code: 'internal_error' } }, 503));
    const { result: hook } = mount();
    await wait(0);

    act(() => ready(hook.current.view).toggle(true));
    await wait(400);
    expect(calls('state')).toHaveLength(1);
    await wait(999);
    expect(calls('state')).toHaveLength(1);
    await wait(1);
    expect(calls('state')).toHaveLength(2);
    await wait(2999);
    expect(calls('state')).toHaveLength(2);
    expect(ready(hook.current.view).sync).toBe('pending');
    await wait(1);
    expect(calls('state')).toHaveLength(3);

    const view = ready(hook.current.view);
    expect(view.sync).toBe('failed');
    // La cliente ne voit rien : la carte reste cochée, le total reste.
    expect(view.status).toBe('ready');
    expect(view.selected).toBe(true);
    expect(hook.current.cart?.totalCents).toBe(29800);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toBe('upsell.patch_failed');
    expect(warn.mock.calls[0]![1]).toEqual({
      leadId: LEAD,
      armId: ARM_A,
      selected: true,
      httpStatus: 503,
      failure: 'http',
    });

    await wait(60_000);
    expect(calls('state')).toHaveLength(3);
  });

  it('réseau coupé pendant la coche : mêmes essais, aucune exception ; le prochain appui relance un envoi', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let online = false;
    respond = (call) => {
      if (call.body.action === 'assign') return json(result());
      return online ? json(result({ selected: call.body.selected === true })) : Promise.reject(new TypeError('offline'));
    };
    const { result: hook } = mount();
    await wait(0);
    act(() => ready(hook.current.view).toggle(true));
    await wait(400 + 1000 + 3000);
    expect(calls('state')).toHaveLength(3);
    expect(ready(hook.current.view).sync).toBe('failed');

    online = true;
    act(() => ready(hook.current.view).toggle(false));
    await wait(400);
    expect(calls('state')).toHaveLength(4);
    expect(ready(hook.current.view).sync).toBe('ok');
  });

  it("sortie de page : l'état en attente part tout de suite, avec keepalive", async () => {
    const { result: hook } = mount();
    await wait(0);
    act(() => ready(hook.current.view).toggle(true));
    expect(calls('state')).toHaveLength(0);

    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(calls('state')).toHaveLength(1);
    expect(calls('state')[0]!.init.keepalive).toBe(true);
    expect(calls('state')[0]!.body.selected).toBe(true);

    await wait(1000);
    expect(calls('state')).toHaveLength(1);
  });

  it('le serveur coupe le service pendant la visite (applied: false, upsell_off) : la carte disparaît, le total revient à un kit', async () => {
    respond = (call) =>
      call.body.action === 'assign'
        ? json(result())
        : json(result({ applied: false, reason: 'upsell_off', armId: null, experimentId: null }));
    const { result: hook } = mount();
    await wait(0);
    act(() => ready(hook.current.view).toggle(true));
    expect(hook.current.cart?.totalCents).toBe(29800);
    await wait(400);

    expect(hook.current.view).toEqual({ status: 'off' });
    expect(useWizardStore.getState().upsell).toBeNull();
    expect(hook.current.cart).toBe(CART);
  });

  it("le serveur renvoie un autre bras : le navigateur l'adopte (ici le témoin : plus de carte)", async () => {
    respond = (call) =>
      call.body.action === 'assign' ? json(result()) : json(result({ armId: ARM_CONTROL, isControl: true }));
    const { result: hook } = mount();
    await wait(0);
    act(() => ready(hook.current.view).toggle(true));
    await wait(400);
    expect(hook.current.view.status).toBe('off');
    expect(hook.current.cart).toBe(CART);
  });

  it("ligne refusée à la commande : la carte passe en « unavailable », décochée, et plus rien n'est composé (AR10)", async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { result: hook } = mount();
    await wait(0);
    act(() => ready(hook.current.view).toggle(true));
    await wait(400);

    act(() => {
      signalUpsellLineRefused({ leadId: LEAD, code: 'upsell_unavailable', reason: 'stock', offerId: OFFER, armId: ARM_A });
      useWizardStore.getState().setUpsellSelected(false);
    });
    const view = ready(hook.current.view);
    expect(view.status).toBe('unavailable');
    expect(view.selected).toBe(false);
    expect(hook.current.cart).toBe(CART);
    expect(warn.mock.calls.some((call) => call[0] === 'upsell.line_refused')).toBe(true);

    // Rien ne peut la recocher.
    act(() => view.toggle(true));
    expect(useWizardStore.getState().upsell?.selected).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Panier composé
// ─────────────────────────────────────────────────────────────────────────────

describe('useComposedCart', () => {
  it('sans sélection : le panier reçu, par identité', async () => {
    const { result: hook } = mount();
    expect(hook.current.cart).toBe(CART);
    await wait(0);
    // Bras reçu, case non cochée : toujours le même objet.
    expect(hook.current.cart).toBe(CART);
  });

  it('status off avec une sélection cochée restée dans le store : le panier reçu, par identité', () => {
    seed({ selection: { ...SELECTION, selected: true } });
    const { result: hook } = mount(null);
    expect(hook.current.view.status).toBe('off');
    expect(hook.current.cart).toBe(CART);
  });

  it("texte manquant pour la langue : pas de carte, et la case cochée d'une autre visite n'est pas facturée", () => {
    seed({ selection: { ...SELECTION, selected: true } });
    const served: UpsellServed = {
      ...SERVED,
      presentations: [{ ...SERVED.presentations[0]!, content: { fr: { titre: 'Un 2e kit' } } }],
    };
    const { result: hook } = mount(served);
    expect(hook.current.view.status).toBe('off');
    expect(hook.current.cart).toBe(CART);
  });

  it('un panier passé en argument sert de base ; nul reste nul', () => {
    const other: CartSnapshot = { ...CART, items: [...CART.items] };
    const { result: hook } = renderHook(() => ({ a: useComposedCart(other), b: useComposedCart(null) }), {
      wrapper: wrapperWith(SERVED),
    });
    expect(hook.current.a).toBe(other);
    expect(hook.current.b).toBeNull();
  });

  it("cochée sans code : 2 lignes, 199 + 99 ; cartSnapshot du store n'est jamais écrit", async () => {
    const snapshots = new Set<CartSnapshot | null>();
    const unsubscribe = useWizardStore.subscribe((state) => snapshots.add(state.cartSnapshot));
    const { result: hook } = mount();
    await wait(0);
    act(() => ready(hook.current.view).toggle(true));
    await wait(400);

    const cart = hook.current.cart!;
    expect(cart).not.toBe(CART);
    expect(cart.totalCents).toBe(29800);
    expect(cart.items).toHaveLength(2);
    expect(cart.items[0]).toBe(CART.items[0]);
    expect(cart.items[1]).toMatchObject({
      kind: 'upsell',
      sku: 'FEMI-KIT-100',
      name: 'Kit duo',
      quantity: 1,
      unitPriceCents: 9900,
      priceQuote: 'eyJ2IjoxLCJrIjoidXBzZWxsIn0.exemple',
    });

    act(() => ready(hook.current.view).toggle(false));
    await wait(400);
    expect(hook.current.cart).toBe(CART);

    unsubscribe();
    expect([...snapshots]).toEqual([CART]);
    expect(useWizardStore.getState().cartSnapshot).toBe(CART);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Variables, code promo (AR28, AR31), annonce
// ─────────────────────────────────────────────────────────────────────────────

describe('variables, code promo et annonce', () => {
  it('sans code : +99, référence 199, économie 100, total 298, 149 le kit', async () => {
    const { result: hook } = mount();
    await wait(0);
    const view = ready(hook.current.view);
    expect(view.priceCase).toBe('no_code');
    expect(view.variables).toEqual({
      prix: 9900,
      prix_reference: 19900,
      economie: 10000,
      total: 29800,
      prix_par_kit: 14900,
      nb_kits: 2,
      ville: 'Casablanca',
      prenom: 'Salma',
      taux_prise: null,
    });
  });

  it('avec un code promo appliqué : +59, référence 99, économie 40, total 158, 79 le kit', async () => {
    useWizardStore.getState().setCoupon('GLOW99', 10000, 'promo');
    const { result: hook } = mount();
    await wait(0);
    const view = ready(hook.current.view);
    expect(view.priceCase).toBe('with_code');
    expect(view.variables).toMatchObject({
      prix: 5900,
      prix_reference: 9900,
      economie: 4000,
      total: 15800,
      prix_par_kit: 7900,
      nb_kits: 2,
    });
    expect(useWizardStore.getState().upsell?.promoCodeApplied).toBe(true);
  });

  it("un crédit de fidélité n'est pas un code promo : le 2e kit reste à 99", async () => {
    useWizardStore.getState().setCoupon('FG-SALMA', 2000, 'credit');
    const { result: hook } = mount();
    await wait(0);
    const view = ready(hook.current.view);
    expect(view.priceCase).toBe('no_code');
    expect(view.variables.prix).toBe(9900);
    expect(view.variables.total).toBe(19900 - 2000 + 9900);
  });

  it('un code mémorisé sans montant validé ne compte pas', async () => {
    useWizardStore.getState().setCoupon('GLOW99', 0, 'promo');
    const { result: hook } = mount();
    await wait(0);
    expect(ready(hook.current.view).variables.prix).toBe(9900);
  });

  it('coche : une seule annonce, 400 ms après le dernier appui, avec le total livré ; effacée après 2 s', async () => {
    const { result: hook } = mount();
    await wait(0);
    act(() => ready(hook.current.view).toggle());
    act(() => ready(hook.current.view).toggle());
    act(() => ready(hook.current.view).toggle());
    expect(ready(hook.current.view).announcement).toBe('');
    await wait(399);
    expect(ready(hook.current.view).announcement).toBe('');
    await wait(1);
    // 199 + 99 + 20 de livraison.
    expect(ready(hook.current.view).announcement).toBe('2e kit ajouté. Total à la réception : 318 MAD.');
    await wait(1999);
    expect(ready(hook.current.view).announcement).not.toBe('');
    await wait(1);
    expect(ready(hook.current.view).announcement).toBe('');

    act(() => ready(hook.current.view).toggle());
    await wait(400);
    expect(ready(hook.current.view).announcement).toBe('2e kit retiré. Total à la réception : 219 MAD.');
  });

  it("arabe : l'annonce prend les textes et la devise du formulaire", async () => {
    seed({ language: 'ar' });
    const { result: hook } = mount();
    await wait(0);
    expect(calls('assign')[0]!.body.locale).toBe('ar');
    act(() => ready(hook.current.view).toggle());
    await wait(400);
    expect(ready(hook.current.view).announcement).toBe('أُضيف الكيت الثاني. المجموع عند الاستلام: 318 درهم.');
  });

  it("code promo saisi, case cochée : la case reste cochée, prix et total changent aussitôt, annonce « prix mis à jour », PATCH avec le code (AR28)", async () => {
    const { result: hook } = mount();
    await wait(0);
    act(() => ready(hook.current.view).toggle(true));
    await wait(400);
    await wait(2000);
    expect(calls('state')).toHaveLength(1);
    expect(hook.current.cart?.totalCents).toBe(29800);

    act(() => useWizardStore.getState().setCoupon('GLOW99', 10000, 'promo'));
    // Aussitôt, sans attendre le serveur.
    let view = ready(hook.current.view);
    expect(view.selected).toBe(true);
    expect(view.priceCase).toBe('with_code');
    expect(view.variables.prix).toBe(5900);
    expect(view.variables.total).toBe(15800);
    expect(hook.current.cart?.totalCents).toBe(19900 + 5900);
    expect(hook.current.cart?.items[1]?.unitPriceCents).toBe(5900);

    await wait(400);
    view = ready(hook.current.view);
    expect(view.announcement).toBe('Prix du 2e kit mis à jour. Total à la réception : 178 MAD.');
    expect(calls('state')).toHaveLength(2);
    expect(calls('state')[1]!.body).toMatchObject({ selected: true, couponCode: 'GLOW99' });
    expect(emitMock.mock.calls.map((call) => call[0])).toEqual(['upsell_select']);

    // Code retiré : la case reste cochée, sans question.
    await wait(2000);
    act(() => useWizardStore.getState().clearCoupon());
    view = ready(hook.current.view);
    expect(view.selected).toBe(true);
    expect(view.variables.prix).toBe(9900);
    expect(hook.current.cart?.totalCents).toBe(29800);
    await wait(400);
    expect(ready(hook.current.view).announcement).toBe('Prix du 2e kit mis à jour. Total à la réception : 318 MAD.');
    expect(calls('state')[2]!.body).toMatchObject({ selected: true, couponCode: null });
    expect(useWizardStore.getState().upsell?.selected).toBe(true);
  });

  it("code promo saisi, case non cochée : le prix de la carte change, rien n'est annoncé, l'état part au serveur", async () => {
    const { result: hook } = mount();
    await wait(0);
    act(() => useWizardStore.getState().setCoupon('GLOW99', 10000, 'promo'));
    expect(ready(hook.current.view).variables.prix).toBe(5900);
    expect(hook.current.cart).toBe(CART);
    await wait(400);
    expect(ready(hook.current.view).announcement).toBe('');
    expect(calls('state')).toHaveLength(1);
    expect(calls('state')[0]!.body).toMatchObject({ selected: false, couponCode: 'GLOW99' });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Exposition (upsell_view, CO-01)
// ─────────────────────────────────────────────────────────────────────────────

type ObserverInstance = {
  callback: IntersectionObserverCallback;
  options: IntersectionObserverInit;
  disconnected: boolean;
  target: Element | null;
};

function installObserver() {
  const instances: ObserverInstance[] = [];
  class FakeObserver {
    private readonly record: ObserverInstance;
    constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit = {}) {
      this.record = { callback, options, disconnected: false, target: null };
      instances.push(this.record);
    }
    observe(target: Element) {
      this.record.target = target;
    }
    unobserve() {}
    disconnect() {
      this.record.disconnected = true;
    }
    takeRecords() {
      return [];
    }
  }
  vi.stubGlobal('IntersectionObserver', FakeObserver);
  const current = () => instances.filter((instance) => !instance.disconnected).at(-1);
  const fire = (ratio: number) => {
    const instance = current();
    if (!instance) throw new Error('Aucun observateur actif.');
    act(() => {
      instance.callback(
        [{ isIntersecting: ratio > 0, intersectionRatio: ratio } as IntersectionObserverEntry],
        instance as unknown as IntersectionObserver,
      );
    });
  };
  return { instances, current, fire };
}

function rect(top: number, height: number): DOMRect {
  return { top, bottom: top + height, height, left: 0, right: 270, width: 270, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
}

/** Barre d'action fixe de 70 px, clavier de 300 px sur un écran de 640 px. */
function installViewport(options: { bar?: boolean; barVisible?: boolean; keyboard?: number } = {}) {
  vi.stubGlobal('innerHeight', 640);
  vi.stubGlobal('visualViewport', {
    height: 640 - (options.keyboard ?? 0),
    offsetTop: 0,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  });
  if (options.bar !== false) {
    const bar = document.createElement('div');
    bar.setAttribute('data-testid', 'wizard-action-bar');
    bar.setAttribute('data-visible', options.barVisible === false ? 'false' : 'true');
    bar.style.position = 'fixed';
    bar.getBoundingClientRect = () => rect(570, 70);
    document.body.appendChild(bar);
  }
}

function card(top: number, height = 76): HTMLElement {
  const element = document.createElement('label');
  element.getBoundingClientRect = () => rect(top, height);
  document.body.appendChild(element);
  return element;
}

describe('exposition', () => {
  it('upsell_view après 1 s à 50 %, une fois par fiche, puis PATCH « exposée » ; marge basse = barre d\'action + clavier', async () => {
    const observer = installObserver();
    installViewport({ keyboard: 300 });
    const { result: hook } = mount();
    await wait(0);
    const element = card(100);
    act(() => ready(hook.current.view).viewRef(element));

    const instance = observer.current()!;
    expect(instance.target).toBe(element);
    expect(instance.options.rootMargin).toBe('0px 0px -370px 0px');
    expect(instance.options.threshold).toEqual([0, 0.5, 1]);

    observer.fire(1);
    await wait(999);
    expect(emitted('upsell_view')).toHaveLength(0);
    expect(ready(hook.current.view).exposed).toBe(false);
    await wait(1);

    expect(emitted('upsell_view')).toHaveLength(1);
    expect(emitted('upsell_view')[0]![1]).toMatchObject({
      upsell_experiment: EXPERIMENT,
      upsell_arm: ARM_A,
      upsell_offer: OFFER,
      upsell_presentation: PRESENTATION,
      upsell_placement: 'step2_inline',
      upsell_price: 99,
      locale: 'fr',
    });
    expect(emitted('upsell_view')[0]![1]).toHaveProperty('ms_since_step_view');
    expect(ready(hook.current.view).exposed).toBe(true);
    expect(useWizardStore.getState().upsell?.exposed).toBe(true);
    expect(calls('state')).toHaveLength(1);
    expect(calls('state')[0]!.body).toMatchObject({ action: 'state', exposed: true, selected: false });

    // Plus rien n'est observé, plus rien n'est émis.
    expect(observer.current()).toBeUndefined();
    await wait(10_000);
    expect(emitted('upsell_view')).toHaveLength(1);
    expect(calls('state')).toHaveLength(1);
  });

  it('visibilité interrompue avant 1 s : pas de vue ; le compte repart de zéro', async () => {
    const observer = installObserver();
    installViewport();
    const { result: hook } = mount();
    await wait(0);
    act(() => ready(hook.current.view).viewRef(card(100)));

    observer.fire(1);
    await wait(600);
    observer.fire(0.2);
    await wait(600);
    expect(emitted('upsell_view')).toHaveLength(0);

    observer.fire(0.6);
    await wait(999);
    expect(emitted('upsell_view')).toHaveLength(0);
    await wait(1);
    expect(emitted('upsell_view')).toHaveLength(1);
  });

  it("carte derrière la barre d'action : dans la fenêtre, mais pas vue", async () => {
    const observer = installObserver();
    installViewport();
    const { result: hook } = mount();
    await wait(0);
    // De 550 à 626 px : sous le haut de la barre (570 px), il reste 20 px visibles sur 76.
    act(() => ready(hook.current.view).viewRef(card(550)));
    expect(observer.current()!.options.rootMargin).toBe('0px 0px -70px 0px');
    observer.fire(1);
    await wait(5000);
    expect(emitted('upsell_view')).toHaveLength(0);
    expect(useWizardStore.getState().upsell?.exposed).toBe(false);
  });

  it("barre masquée (data-visible=false) : elle ne compte pas dans la marge", async () => {
    const observer = installObserver();
    installViewport({ barVisible: false });
    const { result: hook } = mount();
    await wait(0);
    act(() => ready(hook.current.view).viewRef(card(550)));
    expect(observer.current()!.options.rootMargin).toBe('0px 0px -0px 0px');
    observer.fire(1);
    await wait(1000);
    expect(emitted('upsell_view')).toHaveLength(1);
  });

  it('carte repliée (ville non choisie) : rien n\'est observé ; dépliée, la mesure commence', async () => {
    const observer = installObserver();
    installViewport();
    const { result: hook, rerender } = mount(SERVED, false);
    await wait(0);
    act(() => ready(hook.current.view).viewRef(card(100)));
    expect(observer.current()).toBeUndefined();
    await wait(3000);
    expect(emitted('upsell_view')).toHaveLength(0);

    rerender({ isOpen: true });
    observer.fire(1);
    await wait(1000);
    expect(emitted('upsell_view')).toHaveLength(1);
  });

  it('fiche déjà exposée (rechargement) : upsell_view ne repart pas', async () => {
    seed({ selection: { ...SELECTION, exposed: true } });
    const observer = installObserver();
    installViewport();
    const { result: hook } = mount();
    await wait(0);
    act(() => ready(hook.current.view).viewRef(card(100)));
    expect(observer.current()).toBeUndefined();
    await wait(5000);
    expect(emitted('upsell_view')).toHaveLength(0);
  });

  it("sans IntersectionObserver : l'exposition est comptée à l'ouverture, une fois", async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const { result: hook, rerender } = mount(SERVED, false);
    await wait(0);
    act(() => ready(hook.current.view).viewRef(card(100)));
    expect(emitted('upsell_view')).toHaveLength(0);

    rerender({ isOpen: true });
    expect(emitted('upsell_view')).toHaveLength(1);
    rerender({ isOpen: false });
    rerender({ isOpen: true });
    await wait(1000);
    expect(emitted('upsell_view')).toHaveLength(1);
  });

  it('bras témoin : jamais de vue', async () => {
    const observer = installObserver();
    installViewport();
    respond = () => json(result({ armId: ARM_CONTROL, isControl: true }));
    mount();
    await wait(5000);
    expect(observer.instances).toHaveLength(0);
    expect(emitMock).not.toHaveBeenCalled();
  });
});
