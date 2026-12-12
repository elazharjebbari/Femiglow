/**
 * UPS-009 — store du formulaire en version 4 : sélection d'upsell rangée à part
 * (docs/upsell-duo/07-prix-commande/compose-cart.md §4, décision D05).
 *
 *   - un état v3 persisté se lit en v4 avec `upsell: null`, rien d'autre ne change ;
 *   - aucun prix n'est persisté : identifiants et booléens seulement ;
 *   - `restartAfterPurchase` et `reset` remettent `upsell` à `null` ;
 *   - aucune action d'upsell n'écrit `cartSnapshot` ;
 *   - la clé de stockage `femiglow.wizard.v1` ne change pas.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { createStore } from 'zustand';

import type { CartSnapshot } from '@/lib/checkout/schemas/common';
import { upsellSelectionSchema, type UpsellSelection } from '@/lib/upsell/contracts';

import {
  migrateWizardState,
  sanitizeUpsellSelection,
  useWizardStore,
  wizardStoreCreator,
  type WizardState,
} from './wizard-store';

const PERSIST_KEY = 'femiglow.wizard.v1';

const ASSIGNMENT = {
  experimentId: 'uex_duolancement00000001',
  armId: 'uar_brasa000000000000001',
  offerId: 'uof_duo0maman0v1a2b3c4d5',
  presentationId: 'upr_carte0case0v1x2y3z4a',
} as const;

const SELECTION: UpsellSelection = {
  ...ASSIGNMENT,
  exposed: true,
  selected: true,
  promoCodeApplied: true,
};

const CART: CartSnapshot = {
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
};

/** État tel qu'un navigateur l'a écrit en version 3 (aucune clé `upsell`). */
function v3State() {
  return {
    leadId: 'cl_exemple0000000000002',
    orderId: null,
    formContext: {
      formId: 'wizard_kit',
      formMode: 'wizard_embed',
      variantKey: 'A',
      source: 'wizard_kit',
      language: 'ar',
      step2Variant: 'v2',
      step2Ack: true,
    },
    cartSnapshot: structuredClone(CART),
    currentStep: 'address',
    leadDraft: { firstName: 'Salma', phone: '612345678', consent: true, consentVersion: '2025-11-01' },
    addressDraft: {
      city: 'Casablanca',
      citySlug: 'casablanca',
      cityNameAr: 'الدار البيضاء',
      cityDeliveryPriceMad: 35,
      cityDeliveryEta: '24-48h',
      addressLine1: '12 rue des Orangers',
      country: 'MA',
      notes: '',
      shippingMode: 'standard',
    },
    paymentDraft: { paymentMethod: null },
    couponCode: 'GLOW99',
    creditCents: 10000,
    couponKind: 'promo',
    couponUrlSeenAt: 1765360000000,
    loyalty: null,
    resumeBannerDismissed: false,
  };
}

function freshStore() {
  return createStore<WizardState>()(wizardStoreCreator);
}

/** Tout ce qui n'est pas une fonction, sans `upsell` : pour prouver qu'une action ne touche rien d'autre. */
function dataWithoutUpsell(state: WizardState): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(state).filter(([key, value]) => key !== 'upsell' && typeof value !== 'function'),
  );
}

describe('état initial', () => {
  it('upsell vaut null : rien n\'est coché d\'avance (D01)', () => {
    expect(freshStore().getState().upsell).toBeNull();
  });
});

describe('migration v3 → v4', () => {
  it('un état v3 donne upsell: null, rien d\'autre ne change', () => {
    const before = v3State();
    const out = migrateWizardState(v3State(), 3) as Record<string, unknown>;
    expect(out.upsell).toBeNull();
    const { upsell: _upsell, ...rest } = out;
    expect(rest).toStrictEqual(before);
  });

  it('un état v4 valide est conservé tel quel', () => {
    const out = migrateWizardState({ ...v3State(), upsell: { ...SELECTION } }, 4) as Record<string, unknown>;
    expect(out.upsell).toStrictEqual(SELECTION);
    const { upsell: _upsell, ...rest } = out;
    expect(rest).toStrictEqual(v3State());
  });

  it('une sélection mal formée devient null, quelle que soit la version lue', () => {
    const malformed: unknown[] = [
      'oui',
      42,
      [],
      {},
      { ...SELECTION, armId: '' },
      { ...SELECTION, offerId: null },
      { ...SELECTION, selected: 'true' },
      { ...SELECTION, exposed: undefined },
      { ...SELECTION, promoCodeApplied: 1 },
      // Un prix ou toute autre clé en trop : refusé (schéma strict).
      { ...SELECTION, unitPriceCents: 5900 },
      { ...SELECTION, upsellCents: 5900 },
      { ...SELECTION, viewSent: true },
    ];
    for (const upsell of malformed) {
      for (const version of [3, 4]) {
        const out = migrateWizardState({ ...v3State(), upsell }, version) as Record<string, unknown>;
        expect(out.upsell, `${JSON.stringify(upsell)} v${version}`).toBeNull();
        expect(out.leadId).toBe('cl_exemple0000000000002');
      }
    }
  });

  it('un état v1 traverse les quatre cas sans erreur', () => {
    const v1 = {
      leadId: 'cl_exemple0000000000001',
      addressDraft: {
        city: 'Rabat',
        addressLine1: '3 avenue',
        addressLine2: 'apt 2',
        postalCode: '10000',
        country: 'MA',
        notes: '',
        shippingMode: 'standard',
      },
    };
    const out = migrateWizardState(v1, 1) as Record<string, unknown>;
    expect(out.upsell).toBeNull();
    expect(out.leadId).toBe('cl_exemple0000000000001');
    expect(out.addressDraft).toStrictEqual({
      city: 'Rabat',
      addressLine1: '3 avenue',
      country: 'MA',
      notes: '',
      shippingMode: 'standard',
      citySlug: null,
      cityNameAr: null,
      cityDeliveryPriceMad: null,
      cityDeliveryEta: null,
    });
  });

  it('un état illisible rend l\'état initial, avec upsell: null', () => {
    for (const corrupt of [null, undefined, 'x', 0]) {
      expect((migrateWizardState(corrupt, 3) as Record<string, unknown>).upsell).toBeNull();
    }
  });

  it('sanitizeUpsellSelection accepte exactement ce que le contrat accepte', () => {
    expect(sanitizeUpsellSelection(SELECTION)).toStrictEqual(SELECTION);
    expect(sanitizeUpsellSelection(null)).toBeNull();
    expect(sanitizeUpsellSelection(undefined)).toBeNull();
    expect(upsellSelectionSchema.safeParse(SELECTION).success).toBe(true);
  });
});

describe('actions d\'upsell', () => {
  it('setUpsellAssignment pose bras et offre, décoché et non vu', () => {
    const store = freshStore();
    store.getState().setUpsellAssignment(ASSIGNMENT);
    expect(store.getState().upsell).toStrictEqual({
      ...ASSIGNMENT,
      exposed: false,
      selected: false,
      promoCodeApplied: false,
    });
  });

  it('setUpsellAssignment repart toujours de décoché, même par-dessus une sélection cochée', () => {
    const store = freshStore();
    store.getState().setUpsellAssignment(ASSIGNMENT);
    store.getState().markUpsellExposed();
    store.getState().setUpsellSelected(true);
    store.getState().setUpsellAssignment({ ...ASSIGNMENT, armId: 'uar_brasb000000000000001' });
    expect(store.getState().upsell).toMatchObject({
      armId: 'uar_brasb000000000000001',
      selected: false,
      exposed: false,
    });
  });

  it('setUpsellAssignment ignore toute clé en trop (prix, coche) : rien ne coche d\'avance', () => {
    const store = freshStore();
    const hostile = { ...ASSIGNMENT, selected: true, exposed: true, unitPriceCents: 100 };
    store.getState().setUpsellAssignment(hostile);
    expect(store.getState().upsell).toStrictEqual({
      ...ASSIGNMENT,
      exposed: false,
      selected: false,
      promoCodeApplied: false,
    });
  });

  it('setUpsellAssignment mal formée (identifiant vide) ne pose rien', () => {
    const store = freshStore();
    store.getState().setUpsellAssignment({ ...ASSIGNMENT, offerId: '' });
    expect(store.getState().upsell).toBeNull();
  });

  it('promoCodeApplied à l\'affectation : code promo du store (AR28), jamais un crédit de fidélité', () => {
    const promo = freshStore();
    promo.getState().setCoupon('GLOW99', 10000, 'promo');
    promo.getState().setUpsellAssignment(ASSIGNMENT);
    expect(promo.getState().upsell?.promoCodeApplied).toBe(true);

    const credit = freshStore();
    credit.getState().setCoupon('FG-SAUGE-7212', 2000, 'credit');
    credit.getState().setUpsellAssignment(ASSIGNMENT);
    expect(credit.getState().upsell?.promoCodeApplied).toBe(false);

    const explicit = freshStore();
    explicit.getState().setCoupon('GLOW99', 10000, 'promo');
    explicit.getState().setUpsellAssignment({ ...ASSIGNMENT, promoCodeApplied: false });
    expect(explicit.getState().upsell?.promoCodeApplied).toBe(false);
  });

  it('setUpsellSelected coche et décoche', () => {
    const store = freshStore();
    store.getState().setUpsellAssignment(ASSIGNMENT);
    store.getState().setUpsellSelected(true);
    expect(store.getState().upsell?.selected).toBe(true);
    store.getState().setUpsellSelected(false);
    expect(store.getState().upsell?.selected).toBe(false);
  });

  it('markUpsellExposed pose exposed une fois, sans toucher à la coche', () => {
    const store = freshStore();
    store.getState().setUpsellAssignment(ASSIGNMENT);
    store.getState().markUpsellExposed();
    const first = store.getState().upsell;
    expect(first).toMatchObject({ exposed: true, selected: false });
    store.getState().markUpsellExposed();
    expect(store.getState().upsell).toBe(first);
  });

  it('setUpsellPromoCodeApplied change le cas de prix sans toucher selected', () => {
    const store = freshStore();
    store.getState().setUpsellAssignment(ASSIGNMENT);
    store.getState().setUpsellSelected(true);
    store.getState().setUpsellPromoCodeApplied(true);
    expect(store.getState().upsell).toMatchObject({ selected: true, promoCodeApplied: true });
    store.getState().setUpsellPromoCodeApplied(false);
    expect(store.getState().upsell).toMatchObject({ selected: true, promoCodeApplied: false });
  });

  it('sans sélection posée, cocher, exposer ou changer le cas de prix ne crée rien', () => {
    const store = freshStore();
    store.getState().setUpsellSelected(true);
    store.getState().markUpsellExposed();
    store.getState().setUpsellPromoCodeApplied(true);
    expect(store.getState().upsell).toBeNull();
  });

  it('clearUpsell efface la sélection', () => {
    const store = freshStore();
    store.getState().setUpsellAssignment(ASSIGNMENT);
    store.getState().setUpsellSelected(true);
    store.getState().clearUpsell();
    expect(store.getState().upsell).toBeNull();
  });

  it('aucune action d\'upsell n\'écrit cartSnapshot ni aucun autre champ', () => {
    const store = freshStore();
    const cart = structuredClone(CART);
    store.getState().setCartSnapshot(cart);
    store.getState().setLeadId('cl_exemple0000000000002');
    store.getState().setCoupon('GLOW99', 10000, 'promo');
    const before = dataWithoutUpsell(store.getState());

    const steps: Array<() => void> = [
      () => store.getState().setUpsellAssignment(ASSIGNMENT),
      () => store.getState().markUpsellExposed(),
      () => store.getState().setUpsellSelected(true),
      () => store.getState().setUpsellPromoCodeApplied(false),
      () => store.getState().setUpsellSelected(false),
      () => store.getState().setUpsellSelected(true),
      () => store.getState().clearUpsell(),
    ];
    for (const step of steps) {
      step();
      // Même référence : le panier du serveur n'est ni remplacé ni copié.
      expect(store.getState().cartSnapshot).toBe(cart);
      expect(dataWithoutUpsell(store.getState())).toStrictEqual(before);
    }
    expect(cart).toStrictEqual(CART);
    expect(cart.items).toHaveLength(1);
  });
});

describe('remise à zéro', () => {
  it('reset remet upsell à null', () => {
    const store = freshStore();
    store.getState().setUpsellAssignment(ASSIGNMENT);
    store.getState().setUpsellSelected(true);
    store.getState().reset();
    expect(store.getState().upsell).toBeNull();
  });

  it('restartAfterPurchase remet upsell à null et garde les saisies', () => {
    const store = freshStore();
    store.getState().mergeLeadDraft({ firstName: 'Salma', phone: '612345678' });
    store.getState().setLeadId('cl_exemple0000000000002');
    store.getState().setUpsellAssignment(ASSIGNMENT);
    store.getState().setUpsellSelected(true);
    store.getState().restartAfterPurchase();
    expect(store.getState().upsell).toBeNull();
    expect(store.getState().leadId).toBeNull();
    expect(store.getState().leadDraft.firstName).toBe('Salma');
    expect(store.getState().currentStep).toBe('lead');
  });
});

describe('persistance', () => {
  beforeEach(() => {
    localStorage.clear();
    useWizardStore.getState().reset();
  });

  function readPersisted(): { state: Record<string, unknown>; version: number } {
    return JSON.parse(localStorage.getItem(PERSIST_KEY) ?? '{}');
  }

  it('écrit sous la clé femiglow.wizard.v1, en version 4', () => {
    useWizardStore.getState().setUpsellAssignment(ASSIGNMENT);
    expect(localStorage.getItem(PERSIST_KEY)).not.toBeNull();
    expect(Object.keys(localStorage)).toStrictEqual([PERSIST_KEY]);
    expect(readPersisted().version).toBe(4);
  });

  it('aucun prix n\'est persisté : quatre identifiants et trois booléens, rien d\'autre', () => {
    useWizardStore.getState().setUpsellAssignment(ASSIGNMENT);
    useWizardStore.getState().markUpsellExposed();
    useWizardStore.getState().setUpsellSelected(true);
    const persisted = readPersisted().state.upsell as Record<string, unknown>;
    expect(persisted).toStrictEqual({ ...ASSIGNMENT, exposed: true, selected: true, promoCodeApplied: false });
    for (const [key, value] of Object.entries(persisted)) {
      expect(['string', 'boolean'], key).toContain(typeof value);
      expect(key).not.toMatch(/cents|price|prix|total|amount/i);
    }
  });

  it('cocher ne change pas le panier persisté', () => {
    useWizardStore.getState().setCartSnapshot(structuredClone(CART));
    const before = readPersisted().state.cartSnapshot;
    useWizardStore.getState().setUpsellAssignment(ASSIGNMENT);
    useWizardStore.getState().setUpsellSelected(true);
    expect(readPersisted().state.cartSnapshot).toStrictEqual(before);
    expect(before).toStrictEqual(CART);
  });

  it('un état v3 du localStorage se relit en v4 avec upsell: null, le reste intact', async () => {
    localStorage.setItem(PERSIST_KEY, JSON.stringify({ state: v3State(), version: 3 }));
    await useWizardStore.persist.rehydrate();
    const state = useWizardStore.getState();
    expect(state.upsell).toBeNull();
    expect(state.leadId).toBe('cl_exemple0000000000002');
    expect(state.currentStep).toBe('address');
    expect(state.cartSnapshot).toStrictEqual(CART);
    expect(state.addressDraft).toStrictEqual(v3State().addressDraft);
    expect(state.leadDraft).toStrictEqual(v3State().leadDraft);
    expect(state.formContext).toStrictEqual(v3State().formContext);
    expect(state.couponCode).toBe('GLOW99');
    expect(state.creditCents).toBe(10000);
    expect(state.couponKind).toBe('promo');
    expect(state.couponUrlSeenAt).toBe(1765360000000);
  });

  it('un état v4 valide se relit avec sa sélection', async () => {
    localStorage.setItem(PERSIST_KEY, JSON.stringify({ state: { ...v3State(), upsell: SELECTION }, version: 4 }));
    await useWizardStore.persist.rehydrate();
    expect(useWizardStore.getState().upsell).toStrictEqual(SELECTION);
  });

  it('un état v4 dont la sélection est mal formée (ou porte un prix) se relit avec upsell: null', async () => {
    for (const upsell of [{ ...SELECTION, unitPriceCents: 5900 }, { ...SELECTION, armId: '' }, 'oui']) {
      localStorage.setItem(PERSIST_KEY, JSON.stringify({ state: { ...v3State(), upsell }, version: 4 }));
      await useWizardStore.persist.rehydrate();
      expect(useWizardStore.getState().upsell, JSON.stringify(upsell)).toBeNull();
      expect(useWizardStore.getState().leadId).toBe('cl_exemple0000000000002');
    }
  });
});
