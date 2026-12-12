/**
 * UPS-046 — remerciement et upsell « 2e kit » (AR16, AR10).
 * docs/upsell-duo/04-experience-cliente/integration-etape2.md §6.
 *
 *  1. COUPE-07 — sans 2e kit demandé : le remerciement est celui d'aujourd'hui,
 *     nœud pour nœud. Référence écrite ici, relevée sur le code d'AVANT la
 *     tâche (commit 833a6713).
 *  2. Une seule ligne de plus, et seulement s'il y a un 2e kit (« 2 kits ·
 *     158 MAD + livraison ») ou s'il a été refusé à la commande (« 1 kit. Le 2e
 *     n'était plus disponible. »).
 */
import { render, screen, within } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CartSnapshot } from '@/lib/checkout/schemas/common';
import { useWizardStore } from '@/lib/checkout/state/wizard-store';
import {
  UpsellServedContext,
  recordUpsellOrderResult,
  resetUpsellSession,
  signalUpsellLineRefused,
} from '@/lib/upsell/client';
import type { UpsellSelection, UpsellServed } from '@/lib/upsell/contracts';

vi.mock('@/lib/checkout/state/use-wizard-mutations', () => ({
  useOrderEmailConfirmationMutation: () => ({ status: 'idle', error: null, execute: vi.fn(), reset: vi.fn() }),
}));
vi.mock('@/lib/tracking/use-tracking', () => ({
  useTracking: () => ({ emit: vi.fn(), flush: vi.fn(), isReady: true, consent: {} }),
}));
vi.mock('@/lib/checkout/use-shipping-config', () => ({
  useShippingConfig: () => ({ freeShipping: false, loading: false }),
}));

import { ThankYouStep } from './ThankYouStep';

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
        ar: {
          titre: 'كيت ثانٍ لوالدتكِ أو لأختكِ',
          prix: '+{{prix}}',
          assurance: 'في نفس الطلب، بنفس التوصيل.',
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

function seed(options: { upsell?: UpsellSelection | null; language?: 'fr' | 'ar' | 'en'; code?: boolean } = {}) {
  useWizardStore.getState().reset();
  useWizardStore.setState({
    leadId: LEAD,
    orderId: 'o_test_abc',
    currentStep: 'thank_you',
    cartSnapshot: CART,
    upsell: options.upsell ?? null,
    ...(options.code ? { couponCode: 'GLOW99', creditCents: 10000, couponKind: 'promo' as const } : {}),
    formContext: {
      formId: 'wizard_kit',
      formMode: 'wizard_embed',
      variantKey: 'A',
      source: 'wizard_kit',
      language: options.language ?? 'fr',
    },
  });
}

function renderStep(served?: UpsellServed | null) {
  if (served === undefined) return render(<ThankYouStep />);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <UpsellServedContext.Provider value={served}>{children}</UpsellServedContext.Provider>
  );
  return render(<ThankYouStep />, { wrapper });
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

/** Ce que fait l'envoi de la commande : il garde la réponse du serveur (CO-27). */
function serverAnswered(upsellCents: number, itemsCount: number) {
  recordUpsellOrderResult(LEAD, { upsellCents, itemsCount });
}

const step = () => screen.getByTestId('wizard-step-thankyou');
const upsellLine = () => screen.queryByTestId('wizard-thankyou-upsell');

beforeEach(() => {
  resetUpsellSession();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
  seed();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// ─────────────────────────────────────────────────────────────────────────────
// 1. COUPE-07 — sans 2e kit : le remerciement d'aujourd'hui
// ─────────────────────────────────────────────────────────────────────────────

/** Relevé sur le code d'avant la tâche — commande d'un kit, en français. */
const REFERENCE = `<section aria-labelledby="wizard-thankyou-heading" class="space-y-8" data-testid="wizard-step-thankyou">
  <header aria-live="polite" class="space-y-3" role="status">
    <h2 class="font-display font-medium text-3xl sm:text-4xl leading-[1.1] text-encre italic [text-wrap:balance]" id="wizard-thankyou-heading">
      "Commande reçue, on vous rappelle."
    <p class="text-base leading-[1.7] text-encre/70 font-body">
      "Nous vous contactons sous 24 h pour confirmer la livraison. Le paiement se fait à la livraison."
  <div class="rounded border border-encre/15 bg-white p-4 space-y-1" data-testid="wizard-thankyou-orderref">
    <p class="text-sm leading-[1.6] text-encre/70 font-body">
      "Référence de votre commande"
    <p class="text-sm leading-[1.6] text-encre font-body font-mono text-encre">
      "o_test_abc"
  <div class="rounded border border-encre/15 bg-creme p-5 space-y-4" data-testid="wizard-thankyou-emailcard">
    <div class="space-y-1">
      <h3 class="font-display font-medium text-xl sm:text-2xl leading-[1.2] text-encre italic [text-wrap:balance]">
        "Recevoir la confirmation par email (optionnel)"
      <p class="text-sm leading-[1.6] text-encre/70 font-body">
        "Renseignez votre email pour recevoir une confirmation écrite de votre commande, ainsi que le numéro de suivi à l'expédition."
    <form aria-label="Recevoir la confirmation par email (optionnel)" class="space-y-4" novalidate="">
      <div class="space-y-2">
        <label class="block text-start text-sm font-medium text-encre" for=":id:">
          "Votre email"
          <span aria-hidden="true" class="ms-1 text-encre/50">
            "*"
        <div class="relative">
          <input autocomplete="email" class="w-full bg-creme text-encre border-b border-encre/30 px-0 py-3 placeholder:text-encre/40 focus:outline-none focus:border-encre focus-visible:ring-0 transition-colors duration-base aria-[invalid=true]:border-petale-dark" data-testid="wizard-email-confirmation-email" dir="auto" id=":id:" inputmode="email" placeholder="vous@exemple.ma" required="" type="email" value="">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0 flex-1">
      <label class="flex items-start gap-3 text-xs text-encre/80">
        <input class="mt-0.5 h-4 w-4 accent-encre" data-testid="wizard-email-confirmation-consent" id=":id:" type="checkbox">
        <span>
          "J'accepte de recevoir la confirmation et les notifications liées à cette commande."
      <button class="inline-flex items-center justify-center gap-2 font-medium tracking-tight transition-all duration-base ease-out-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-encre disabled:opacity-40 disabled:cursor-not-allowed h-11 px-4 text-sm bg-transparent text-encre border border-encre hover:bg-encre hover:text-creme" data-testid="wizard-email-confirmation-submit" disabled="" type="submit">
        <span>
          "Envoyer la confirmation"
  <div class="border-t border-encre/10 pt-6 flex flex-col gap-2 items-start" data-testid="wizard-thankyou-neworder">
    <p class="text-sm leading-[1.6] text-encre/70 font-body">
      "Une autre commande à passer ?"
    <button class="inline-flex items-center justify-center gap-2 font-medium tracking-tight transition-all duration-base ease-out-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-encre disabled:opacity-40 disabled:cursor-not-allowed h-11 px-4 text-sm bg-transparent text-encre hover:bg-encre/5" data-testid="wizard-thankyou-neworder-cta" type="button">
      <span>
        "Commencer une nouvelle commande"`;

describe('ThankYouStep — COUPE-07 : sans 2e kit, le remerciement d’aujourd’hui', () => {
  it.each([
    ['sans fournisseur', undefined, null],
    ['service coupé', null, null],
    ['service coupé, coche gardée d’une visite précédente', null, SELECTED],
    ['fiche du témoin (aucune sélection)', SERVED, null],
    ['carte vue, case non cochée', SERVED, { ...SELECTED, selected: false }],
  ] as Array<[string, UpsellServed | null | undefined, UpsellSelection | null]>)(
    '%s : arbre identique, aucun appel',
    (_label, served, selection) => {
      seed({ upsell: selection });
      renderStep(served);
      expect(tree(step())).toBe(REFERENCE);
      expect(upsellLine()).toBeNull();
      expect(fetch).not.toHaveBeenCalled();
    },
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. Avec un 2e kit
// ─────────────────────────────────────────────────────────────────────────────

describe('ThankYouStep — 2e kit commandé (AR16)', () => {
  it('sans code : « 2 kits · 298 MAD + livraison », dans la zone d’état, sous le sous-titre', () => {
    seed({ upsell: SELECTED });
    serverAnswered(9900, 2);
    renderStep(SERVED);
    const line = upsellLine()!;
    expect(line).toHaveTextContent('2 kits · 298 MAD + livraison');
    expect(line).toHaveAttribute('data-upsell-line', 'content');
    const status = within(step()).getAllByRole('status')[0]!;
    expect(status.lastElementChild).toBe(line);
  });

  it('avec le code promo : « 2 kits · 158 MAD + livraison » (99 + 59)', () => {
    seed({ upsell: SELECTED, code: true });
    serverAnswered(5900, 2);
    renderStep(SERVED);
    expect(upsellLine()).toHaveTextContent('2 kits · 158 MAD + livraison');
  });

  it('une seule ligne de plus : sans elle, l’arbre est celui d’aujourd’hui ; ni offre, ni bouton ajouté', () => {
    seed({ upsell: SELECTED });
    serverAnswered(9900, 2);
    renderStep(SERVED);
    const copy = step().cloneNode(true) as Element;
    copy.querySelector('[data-testid="wizard-thankyou-upsell"]')!.remove();
    expect(tree(copy)).toBe(REFERENCE);
    expect(within(upsellLine()!).queryByRole('button')).toBeNull();
    expect(screen.queryByTestId('wizard-upsell')).toBeNull();
  });

  it('arabe : texte arabe, devise du formulaire, montant de gauche à droite', () => {
    seed({ upsell: SELECTED, code: true, language: 'ar' });
    serverAnswered(5900, 2);
    renderStep(SERVED);
    const line = upsellLine()!;
    expect(line).toHaveTextContent('كيتان · 158 درهم + التوصيل');
    const amount = line.querySelector('bdi');
    expect(amount).toHaveAttribute('dir', 'ltr');
    expect(amount).toHaveTextContent('158 درهم');
  });

  it('anglais : devise « MAD » (AR29)', () => {
    seed({ upsell: SELECTED, language: 'en' });
    serverAnswered(9900, 2);
    // La carte en anglais lit les textes français de la présentation (CO-14).
    renderStep(SERVED);
    expect(upsellLine()).toHaveTextContent('2 kits · 298 MAD + delivery');
  });

  it('ni exclamation, ni emoji dans la ligne (D22)', () => {
    seed({ upsell: SELECTED });
    serverAnswered(9900, 2);
    renderStep(SERVED);
    expect(upsellLine()!.textContent).not.toMatch(/[!\p{Extended_Pictographic}]/u);
  });
});

describe('ThankYouStep — c’est la réponse du serveur qui compte (CO-27)', () => {
  it('doublon d’une commande à un kit, case cochée : le serveur compte 0, le remerciement est celui d’un kit', () => {
    seed({ upsell: SELECTED });
    serverAnswered(0, 1);
    renderStep(SERVED);
    expect(upsellLine()).toBeNull();
    expect(tree(step())).toBe(REFERENCE);
  });

  it('case cochée mais aucune réponse gardée (page rechargée) : pas de ligne', () => {
    seed({ upsell: SELECTED });
    renderStep(SERVED);
    expect(upsellLine()).toBeNull();
    expect(tree(step())).toBe(REFERENCE);
  });

  it('réponse sans les champs d’upsell (ancien serveur) : pas de ligne', () => {
    seed({ upsell: SELECTED });
    recordUpsellOrderResult(LEAD, {});
    renderStep(SERVED);
    expect(upsellLine()).toBeNull();
  });

  it('la réponse d’une autre fiche ne compte pas', () => {
    seed({ upsell: SELECTED });
    recordUpsellOrderResult('cl_autrefiche00000000001', { upsellCents: 9900, itemsCount: 2 });
    renderStep(SERVED);
    expect(upsellLine()).toBeNull();
  });
});

describe('ThankYouStep — doublon d’une commande à 2 kits repassée sans cocher (D15)', () => {
  const UNCHECKED: UpsellSelection = { ...SELECTED, selected: false };

  it('sans code : la commande gardée porte 2 kits, le remerciement dit « 2 kits · 298 MAD + livraison »', () => {
    seed({ upsell: UNCHECKED });
    serverAnswered(9900, 2);
    renderStep(SERVED);
    const line = upsellLine()!;
    expect(line).toHaveTextContent('2 kits · 298 MAD + livraison');
    expect(line).toHaveAttribute('data-upsell-line', 'content');
  });

  it('avec le code promo : « 2 kits · 158 MAD + livraison » — 99 du panier, 59 comptés par le serveur', () => {
    seed({ upsell: UNCHECKED, code: true });
    serverAnswered(5900, 2);
    renderStep(SERVED);
    expect(upsellLine()).toHaveTextContent('2 kits · 158 MAD + livraison');
  });

  it('carte jamais vue à la 2e visite (aucune sélection dans le store) : toujours « 2 kits »', () => {
    seed({ upsell: null });
    serverAnswered(9900, 2);
    renderStep(SERVED);
    expect(upsellLine()).toHaveTextContent('2 kits · 298 MAD + livraison');
  });

  it('arabe : même vérité, montant de gauche à droite', () => {
    seed({ upsell: UNCHECKED, language: 'ar' });
    serverAnswered(9900, 2);
    renderStep(SERVED);
    const line = upsellLine()!;
    expect(line).toHaveTextContent('كيتان');
    const amount = line.querySelector('bdi')!;
    expect(amount).toHaveAttribute('dir', 'ltr');
    expect(amount.textContent).toMatch(/^298 /u);
  });

  it('le montant du 2e kit est celui du serveur, pas celui de la case : case cochée à 99, serveur à 59', () => {
    seed({ upsell: SELECTED });
    serverAnswered(5900, 2);
    renderStep(SERVED);
    expect(upsellLine()).toHaveTextContent('2 kits · 258 MAD + livraison');
  });

  it('2e kit compté mais nombre d’unités absent, case non cochée : pas de « 2 kits » deviné', () => {
    seed({ upsell: UNCHECKED });
    recordUpsellOrderResult(LEAD, { upsellCents: 9900 });
    renderStep(SERVED);
    expect(upsellLine()).toBeNull();
  });

  it('page qui ne sert pas l’upsell : rien, même si une réponse traîne', () => {
    seed({ upsell: null });
    serverAnswered(9900, 2);
    renderStep(null);
    expect(upsellLine()).toBeNull();
    expect(tree(step())).toBe(REFERENCE);
  });
});

describe('ThankYouStep — 2e kit refusé à la commande (AR10)', () => {
  function refuse() {
    // Ce que fait l'envoi de la commande sur un 409 `upsell_unavailable`.
    signalUpsellLineRefused({ leadId: LEAD, code: 'upsell_unavailable', reason: 'stock' });
    useWizardStore.getState().setUpsellSelected(false);
  }

  it('« 1 kit. Le 2e n’était plus disponible. », et plus de « 2 kits »', () => {
    seed({ upsell: SELECTED });
    refuse();
    renderStep(SERVED);
    const line = upsellLine()!;
    expect(line).toHaveTextContent("1 kit. Le 2e n'était plus disponible.");
    expect(line).toHaveAttribute('data-upsell-line', 'unavailable');
    expect(step()).not.toHaveTextContent('2 kits');
  });

  it('arabe', () => {
    seed({ upsell: SELECTED, language: 'ar' });
    refuse();
    renderStep(SERVED);
    expect(upsellLine()).toHaveTextContent('كيت واحد. الكيت الثاني لم يعد متوفرًا.');
  });

  it('le refus d’une autre fiche ne s’affiche pas', () => {
    seed({ upsell: null });
    signalUpsellLineRefused({ leadId: 'cl_autrefiche00000000001', code: 'upsell_unavailable' });
    renderStep(SERVED);
    expect(upsellLine()).toBeNull();
    expect(tree(step())).toBe(REFERENCE);
  });
});
