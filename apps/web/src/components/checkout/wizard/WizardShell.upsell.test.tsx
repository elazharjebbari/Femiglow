/**
 * UPS-045 — coquille du formulaire et upsell « 2e kit ».
 * docs/upsell-duo/04-experience-cliente/integration-etape2.md §2, §5 ;
 * 07-prix-commande/compose-cart.md §3, §5.
 *
 *  1. COUPE-06 — sans prop `upsell` : coquille et récapitulatif sont ceux
 *     d'aujourd'hui, nœud pour nœud. Les références sont écrites ici ; elles
 *     ont été relevées sur le code d'AVANT la tâche (commit 833a6713).
 *  2. Avec une expérience servie : récapitulatif composé (« 2 × »), sélection
 *     gardée de la page au panneau, effacée quand la page ne la sert plus.
 *
 * Coquille, récapitulatif, store et hook réels ; les étapes sont doublées
 * (elles ont leurs propres tests).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CartSnapshot } from '@/lib/checkout/schemas/common';
import { useWizardStore, type WizardFormContext } from '@/lib/checkout/state/wizard-store';
import { recordUpsellOrderResult, resetUpsellSession } from '@/lib/upsell/client';
import type { UpsellSelection, UpsellServed } from '@/lib/upsell/contracts';

vi.mock('@/lib/checkout/use-shipping-config', () => ({
  useShippingConfig: () => ({ freeShipping: false, loading: false }),
}));
vi.mock('@/lib/tracking/use-tracking', () => ({
  useTracking: () => ({ emit: vi.fn(), flush: vi.fn(), isReady: true, consent: {} }),
}));
vi.mock('./steps/LeadCaptureStep', () => ({
  LeadCaptureStep: () => <section data-testid="wizard-step-lead">étape 1</section>,
}));
vi.mock('./steps/AddressStepV2', async () => {
  const { useContext } = await import('react');
  const { UpsellServedContext } = await import('@/lib/upsell/client');
  // Dit ce que l'étape 2 reçoit de la coquille, sans rien rendre de plus.
  function AddressStepV2Stub() {
    const served = useContext(UpsellServedContext);
    servedSeenByStep.value = served;
    return (
      <section data-testid="wizard-step-address" data-variant="v2">
        étape 2
      </section>
    );
  }
  return { AddressStepV2: AddressStepV2Stub };
});
vi.mock('./steps/AddressStep', () => ({
  AddressStep: () => (
    <section data-testid="wizard-step-address" data-variant="control">
      étape 2
    </section>
  ),
}));
vi.mock('./steps/ThankYouStep', () => ({
  ThankYouStep: () => <section data-testid="wizard-step-thankyou">merci</section>,
}));
vi.mock('./steps/CartReviewStep', () => ({
  CartReviewStep: () => <section data-testid="wizard-step-cart">panier</section>,
}));

const servedSeenByStep = vi.hoisted(() => ({ value: undefined as unknown }));

import { WizardShell } from './WizardShell';
import { WizardScrollContainerProvider } from './wizard-scroll-container';

// ─────────────────────────────────────────────────────────────────────────────
// Données
// ─────────────────────────────────────────────────────────────────────────────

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

const CART: CartSnapshot = {
  items: [
    {
      sku: 'FEMI-KIT-100',
      name: 'Pack FemiGlow',
      quantity: 1,
      unitPriceCents: 19900,
      variantId: 'pvar_0c01jxc1yn4kjp3b',
    },
  ],
  totalCents: 19900,
  currency: 'MAD',
};

const SELECTED: UpsellSelection = {
  experimentId: EXPERIMENT,
  armId: ARM_A,
  offerId: OFFER,
  presentationId: PRESENTATION,
  exposed: true,
  selected: true,
  promoCodeApplied: false,
};

const FORM: WizardFormContext = {
  formId: 'wizard_kit',
  formMode: 'wizard_embed',
  variantKey: 'A',
  source: 'wizard_kit',
  step2Variant: 'v2',
  language: 'fr',
};
const STEPS = ['lead', 'address', 'thank_you'] as const;

function seedLead() {
  useWizardStore.getState().reset();
  useWizardStore.setState({ hydrated: true });
}

function seedAddress(upsell: UpsellSelection | null = null) {
  seedLead();
  useWizardStore.setState({
    leadId: LEAD,
    currentStep: 'address',
    addressDraft: {
      ...useWizardStore.getState().addressDraft,
      city: 'Casablanca',
      citySlug: 'casablanca',
      cityDeliveryPriceMad: 20,
    },
    upsell,
  });
}

function shell(props: { upsell?: UpsellServed | null; initialCart?: CartSnapshot } = {}) {
  const { initialCart = CART, ...rest } = props;
  return <WizardShell formContext={FORM} steps={[...STEPS]} initialCart={initialCart} {...rest} />;
}

/** Arbre rendu : chaque élément avec tous ses attributs (triés), chaque texte. */
function tree(root: Element): string {
  const out: string[] = [];
  const walk = (node: Node, depth: number) => {
    const pad = '  '.repeat(depth);
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? '';
      if (text !== '') out.push(`${pad}"${text}"`);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as Element;
    const attributes = [...element.attributes]
      .map((attribute) => `${attribute.name}="${attribute.value.replace(/:r[0-9a-z]+:/gu, ':id:')}"`)
      .sort();
    out.push(`${pad}<${[element.tagName.toLowerCase(), ...attributes].join(' ')}>`);
    for (const child of element.childNodes) walk(child, depth + 1);
  };
  walk(root, 0);
  return out.join('\n');
}

const shellTree = () => tree(screen.getByTestId('wizard-shell'));
const recap = () => screen.getByTestId('wizard-cart-recap');
const recapTotal = () => screen.getByTestId('wizard-cart-recap-total');

beforeEach(() => {
  servedSeenByStep.value = undefined;
  resetUpsellSession();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// ─────────────────────────────────────────────────────────────────────────────
// 1. COUPE-06 — sans prop upsell : la coquille d'aujourd'hui
// ─────────────────────────────────────────────────────────────────────────────

/** Relevé sur le code d'avant la tâche — étape 1, panier servi par la page. */
const REFERENCE_LEAD = `<div class="space-y-6" data-testid="wizard-shell" dir="ltr">
  <aside aria-label="Récapitulatif de votre commande" class="-mx-6 -mt-6 mb-2 flex items-center gap-3 border-b border-encre/10 bg-creme/95 px-6 py-3 backdrop-blur sm:static sm:mx-0 sm:mt-0 sm:rounded sm:border sm:py-4" data-testid="wizard-cart-recap" role="region">
    <img alt="" class="h-12 w-10 shrink-0 rounded object-cover" height="50" src="/products/kit-principale.png" width="40">
    <div class="flex flex-1 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between">
      <div class="space-y-0.5">
        <p class="text-sm font-medium text-encre">
          "1 × Pack FemiGlow"
        <p class="hidden text-xs text-encre/60 sm:block">
          "Pack FemiGlow"
          " · "
          "+ livraison selon la ville"
        <p class="text-xs text-encre/60 sm:hidden" data-testid="wizard-cart-recap-shipping">
          "+ livraison selon la ville"
      <p class="flex items-baseline gap-2 text-sm">
        <span class="font-medium tabular-nums text-encre" data-testid="wizard-cart-recap-total">
          "199 MAD"
  <p class="text-center text-xs italic text-encre/60" data-testid="wizard-time-estimate">
    "≈ 90 secondes pour confirmer"
  <nav aria-label="Progression du wizard" class="flex w-full justify-between gap-3">
    <ol class="flex w-full items-baseline gap-3 sm:gap-5">
      <li aria-current="step" class="flex flex-1 flex-col gap-1.5 border-t pt-2 border-encre text-encre">
        <span class="text-[0.65rem] uppercase tracking-[0.18em] font-medium">
          "01"
        <span class="text-sm leading-tight font-medium">
          "Vos coordonnées"
          <span class="ms-1 text-[10px] text-encre/45 tabular-nums" data-testid="wizard-step-time-lead">
            "· "
            "60 s"
      <li class="flex flex-1 flex-col gap-1.5 border-t pt-2 border-encre/15 text-encre/40">
        <span class="text-[0.65rem] uppercase tracking-[0.18em]">
          "02"
        <span class="text-sm leading-tight">
          "Livraison"
      <li class="flex flex-1 flex-col gap-1.5 border-t pt-2 border-encre/15 text-encre/40">
        <span class="text-[0.65rem] uppercase tracking-[0.18em]">
          "03"
        <span class="text-sm leading-tight">
          "Confirmation"
          <span class="ms-1 text-[10px] text-encre/45 tabular-nums" data-testid="wizard-step-time-thank_you">
            "· "
            "5 s"
  <p aria-atomic="true" aria-live="polite" class="sr-only" data-testid="wizard-step-announcer" role="status">
    "Vos coordonnées"
  <section data-testid="wizard-step-lead">
    "étape 1"`;

/** Relevé sur le code d'avant la tâche — étape 2 (V2), ville choisie. */
const REFERENCE_ADDRESS = `<div class="space-y-6" data-testid="wizard-shell" dir="ltr">
  <aside aria-label="Récapitulatif de votre commande" class="-mx-6 -mt-6 mb-2 flex items-center gap-3 border-b border-encre/10 bg-creme/95 px-6 py-3 backdrop-blur sm:static sm:mx-0 sm:mt-0 sm:rounded sm:border sm:py-4 max-sm:hidden" data-testid="wizard-cart-recap" role="region">
    <img alt="" class="h-12 w-10 shrink-0 rounded object-cover" height="50" src="/products/kit-principale.png" width="40">
    <div class="flex flex-1 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between">
      <div class="space-y-0.5">
        <p class="text-sm font-medium text-encre">
          "1 × Pack FemiGlow"
        <p class="hidden text-xs text-encre/60 sm:block">
          "Pack FemiGlow"
          " · "
          "dont livraison 20 MAD"
        <p class="text-xs text-encre/60 sm:hidden" data-testid="wizard-cart-recap-shipping">
          "dont livraison 20 MAD"
      <p class="flex items-baseline gap-2 text-sm">
        <span class="font-medium tabular-nums text-encre" data-testid="wizard-cart-recap-total">
          "219 MAD"
  <p aria-atomic="true" aria-live="polite" class="sr-only" data-testid="wizard-step-announcer" role="status">
    "Livraison"
  <section data-testid="wizard-step-address" data-variant="v2">
    "étape 2"`;

describe('WizardShell — COUPE-06 : sans upsell, coquille et récapitulatif d’aujourd’hui', () => {
  it('étape 1 : arbre identique, sans la prop et avec la prop nulle', async () => {
    seedLead();
    const first = render(shell());
    await screen.findByTestId('wizard-step-lead');
    expect(shellTree()).toBe(REFERENCE_LEAD);
    first.unmount();

    seedLead();
    render(shell({ upsell: null }));
    await screen.findByTestId('wizard-step-lead');
    expect(shellTree()).toBe(REFERENCE_LEAD);
  });

  it('étape 2 : arbre identique, sans la prop et avec la prop nulle', async () => {
    seedAddress();
    const first = render(shell());
    await screen.findByTestId('wizard-step-address');
    expect(shellTree()).toBe(REFERENCE_ADDRESS);
    expect(servedSeenByStep.value).toBeNull();
    first.unmount();

    seedAddress();
    render(shell({ upsell: null }));
    await screen.findByTestId('wizard-step-address');
    expect(shellTree()).toBe(REFERENCE_ADDRESS);
    expect(servedSeenByStep.value).toBeNull();
  });

  it('une coche d’une visite précédente ne change rien quand la page ne sert plus l’upsell : arbre identique, sélection effacée', async () => {
    seedAddress(SELECTED);
    render(shell());
    await screen.findByTestId('wizard-step-address');
    expect(shellTree()).toBe(REFERENCE_ADDRESS);
    await waitFor(() => expect(useWizardStore.getState().upsell).toBeNull());
    expect(shellTree()).toBe(REFERENCE_ADDRESS);
  });

  it('aucun appel réseau n’est ajouté par la coquille', async () => {
    seedAddress();
    render(shell());
    await screen.findByTestId('wizard-step-address');
    expect(fetch).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. Avec une expérience servie
// ─────────────────────────────────────────────────────────────────────────────

describe('WizardShell — récapitulatif composé (AR15)', () => {
  it('2e kit coché : « 2 × », total livré avec le 2e kit ; le panier du store n’est pas réécrit (D05)', async () => {
    seedAddress(SELECTED);
    render(shell({ upsell: SERVED }));
    await screen.findByTestId('wizard-step-address');

    expect(recap()).toHaveTextContent('2 × Pack FemiGlow');
    // 199 + 99 (sans code) + 20 de livraison.
    expect(recapTotal()).toHaveTextContent('318 MAD');

    const stored = useWizardStore.getState().cartSnapshot;
    expect(stored?.items).toHaveLength(1);
    expect(stored?.totalCents).toBe(19900);
    expect(useWizardStore.getState().upsell).toEqual(SELECTED);
  });

  it('avec un code promo appliqué : 2e kit à 59, remise sur le kit principal seulement', async () => {
    seedAddress(SELECTED);
    useWizardStore.setState({ couponCode: 'GLOW99', creditCents: 10000, couponKind: 'promo' });
    render(shell({ upsell: SERVED }));
    await screen.findByTestId('wizard-step-address');
    // 199 − 100 + 59 + 20 de livraison.
    expect(recapTotal()).toHaveTextContent('178 MAD');
    // Même prix barré que la barre de l'étape 2 : sans code, 199 + 99 + 20.
    expect(recap()).toHaveTextContent('318 MAD');
  });

  it('un crédit plus grand que le kit ne paie jamais le 2e kit (AR06) : même total que la barre et le serveur', async () => {
    seedAddress(SELECTED);
    useWizardStore.setState({ couponCode: 'FG-SAUGE-7212', creditCents: 25000, couponKind: 'credit' });
    render(shell({ upsell: SERVED }));
    await screen.findByTestId('wizard-step-address');
    // Kit ramené à 0, 2e kit à 99 (pas de code promo), 20 de livraison.
    expect(recapTotal()).toHaveTextContent('119 MAD');
    expect(recap()).toHaveTextContent('2 × Pack FemiGlow');
  });

  it('le même crédit sans 2e kit : plafonné au total du panier, comme avant', async () => {
    seedAddress(null);
    useWizardStore.setState({ couponCode: 'FG-SAUGE-7212', creditCents: 25000, couponKind: 'credit' });
    render(shell({ upsell: SERVED }));
    await screen.findByTestId('wizard-step-address');
    expect(recapTotal()).toHaveTextContent('20 MAD');
  });

  it('commande passée, le serveur n’a pas compté de 2e kit (doublon à un kit) : récapitulatif d’un kit, même case cochée (CO-27)', async () => {
    seedAddress(SELECTED);
    useWizardStore.setState({ currentStep: 'thank_you', orderId: 'o_test_abc' });
    recordUpsellOrderResult(LEAD, { upsellCents: 0, itemsCount: 1 });
    render(shell({ upsell: SERVED }));
    await screen.findByTestId('wizard-step-thankyou');
    expect(recap()).toHaveTextContent('1 × Pack FemiGlow');
    expect(recapTotal()).toHaveTextContent('219 MAD');
  });

  it('commande passée avec le 2e kit compté par le serveur : le récapitulatif garde « 2 × »', async () => {
    seedAddress(SELECTED);
    useWizardStore.setState({ currentStep: 'thank_you', orderId: 'o_test_abc' });
    recordUpsellOrderResult(LEAD, { upsellCents: 9900, itemsCount: 2 });
    render(shell({ upsell: SERVED }));
    await screen.findByTestId('wizard-step-thankyou');
    expect(recap()).toHaveTextContent('2 × Pack FemiGlow');
    expect(recapTotal()).toHaveTextContent('318 MAD');
  });

  it('case non cochée, ou bras témoin : récapitulatif d’un kit, arbre d’aujourd’hui', async () => {
    seedAddress({ ...SELECTED, selected: false });
    const first = render(shell({ upsell: SERVED }));
    await screen.findByTestId('wizard-step-address');
    expect(shellTree()).toBe(REFERENCE_ADDRESS);
    first.unmount();

    seedAddress(null);
    render(shell({ upsell: SERVED }));
    await screen.findByTestId('wizard-step-address');
    expect(shellTree()).toBe(REFERENCE_ADDRESS);
  });

  it('l’étape 2 reçoit ce que la page a servi', async () => {
    seedAddress();
    render(shell({ upsell: SERVED }));
    await screen.findByTestId('wizard-step-address');
    expect(servedSeenByStep.value).toBe(SERVED);
  });
});

describe('WizardShell — sélection gardée ou effacée', () => {
  it('de la page au panneau : la coquille est remontée, la sélection et le « 2 × » restent', async () => {
    seedAddress(SELECTED);
    const page = render(shell({ upsell: SERVED }));
    await screen.findByTestId('wizard-step-address');
    expect(recap()).toHaveTextContent('2 × Pack FemiGlow');
    page.unmount();

    render(
      <WizardScrollContainerProvider getContainer={() => null}>{shell({ upsell: SERVED })}</WizardScrollContainerProvider>,
    );
    await screen.findByTestId('wizard-step-address');
    expect(useWizardStore.getState().upsell).toEqual(SELECTED);
    expect(recap()).toHaveTextContent('2 × Pack FemiGlow');
    expect(recapTotal()).toHaveTextContent('318 MAD');
  });

  it('le panier du serveur est renouvelé (nouveau devis, nouveau prix) : la sélection reste', async () => {
    seedAddress(SELECTED);
    useWizardStore.setState({ cartSnapshot: CART });
    const renewed: CartSnapshot = {
      ...CART,
      items: [{ ...CART.items[0]!, unitPriceCents: 18900, priceQuote: 'eyJ2IjoxfQ.nouveau' }],
      totalCents: 18900,
    };
    render(shell({ upsell: SERVED, initialCart: renewed }));
    await screen.findByTestId('wizard-step-address');
    await waitFor(() => expect(useWizardStore.getState().cartSnapshot?.totalCents).toBe(18900));
    expect(useWizardStore.getState().upsell).toEqual(SELECTED);
    // 189 + 99 + 20.
    expect(recapTotal()).toHaveTextContent('308 MAD');
  });

  it('le panier du serveur change de produit : la sélection est effacée', async () => {
    seedAddress(SELECTED);
    useWizardStore.setState({ cartSnapshot: CART });
    const other: CartSnapshot = {
      items: [{ sku: 'AUTRE-PRODUIT', name: 'Autre', quantity: 1, unitPriceCents: 15000, variantId: 'pvar_autre' }],
      totalCents: 15000,
      currency: 'MAD',
    };
    render(shell({ upsell: SERVED, initialCart: other }));
    await screen.findByTestId('wizard-step-address');
    await waitFor(() => expect(useWizardStore.getState().upsell).toBeNull());
    expect(useWizardStore.getState().cartSnapshot?.items[0]?.sku).toBe('AUTRE-PRODUIT');
    expect(recap()).toHaveTextContent('1 × Pack FemiGlow');
    expect(recapTotal()).toHaveTextContent('170 MAD');
  });

  it.each([
    ['une autre expérience', { ...SERVED, experimentId: 'uex_autretest0000000001' }],
    [
      'une autre offre pour la même présentation',
      {
        ...SERVED,
        presentations: [{ ...SERVED.presentations[0]!, offerId: 'uof_autreoffre0000000001' }],
        offers: [{ ...SERVED.offers[0]!, offerId: 'uof_autreoffre0000000001' }],
      },
    ],
    [
      'un bras dont la présentation n’est plus servie',
      {
        ...SERVED,
        arms: [SERVED.arms[0]!, { ...SERVED.arms[1]!, presentationId: null }],
        presentations: [],
        offers: [],
      },
    ],
  ] as Array<[string, UpsellServed]>)('la page sert %s : la sélection est effacée', async (_label, served) => {
    seedAddress(SELECTED);
    render(shell({ upsell: served }));
    await screen.findByTestId('wizard-step-address');
    await waitFor(() => expect(useWizardStore.getState().upsell).toBeNull());
    expect(shellTree()).toBe(REFERENCE_ADDRESS);
  });
});

describe('WizardShell — ce qui ne change pas', () => {
  const source = readFileSync(resolve(__dirname, 'WizardShell.tsx'), 'utf8');

  it('la comparaison panier du store / panier du serveur est celle d’avant', () => {
    expect(source).toContain(
      [
        '  useEffect(() => {',
        '    if (!hydrated) return;',
        '    if (!initialCart) return;',
        '    const stableSign = (snap: CartSnapshot | null) =>',
        '      snap',
        '        ? `${snap.totalCents}:${snap.items.length}:${snap.items',
        "            .map((i) => `${i.sku}~${i.unitPriceCents}~${i.priceQuote ?? ''}`)",
        "            .join('|')}`",
        "        : '';",
        '    if (stableSign(storedCart) !== stableSign(initialCart)) {',
        '      setCartSnapshot(initialCart);',
        '    }',
        '  }, [hydrated, initialCart, storedCart, setCartSnapshot]);',
      ].join('\n'),
    );
  });

  it('la coquille n’écrit jamais le panier composé dans le store', () => {
    // Un seul appel à `setCartSnapshot`, celui de la comparaison ci-dessus.
    expect(source.match(/setCartSnapshot\(/gu)).toHaveLength(1);
  });
});
