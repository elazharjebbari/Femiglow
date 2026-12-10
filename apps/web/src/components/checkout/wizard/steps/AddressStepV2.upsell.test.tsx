/**
 * UPS-046 — étape 2 et carte du 2e kit.
 * docs/upsell-duo/04-experience-cliente/integration-etape2.md.
 *
 * Deux parties :
 *  1. COUPE-05 — service coupé ou hors expérience : l'arbre rendu de l'étape 2
 *     est celui d'aujourd'hui, nœud pour nœud, attribut pour attribut. La
 *     référence est écrite ici ; elle a été relevée sur le code d'AVANT la
 *     tâche (commit 833a6713) et ne se régénère pas toute seule.
 *  2. Avec une expérience servie : la carte s'ouvre à la ville, sous le bloc
 *     adresse et au-dessus du bouton du formulaire ; le total change partout
 *     où il est affiché, sans animation (AR14, AR15).
 *
 * Composants réels (étape, carte, hook, store) ; `fetch` doublé.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PublicCity } from '@/lib/checkout/delivery/use-delivery-cities';
import { getWizardDictionary } from '@/lib/checkout/i18n/dictionary';
import type { CartSnapshot } from '@/lib/checkout/schemas/common';
import { useWizardStore } from '@/lib/checkout/state/wizard-store';
import { UpsellServedContext, resetUpsellSession } from '@/lib/upsell/client';
import type { UpsellSelection, UpsellServed, UpsellStateResult } from '@/lib/upsell/contracts';

const execute = vi.fn();
const emit = vi.fn();
let status: 'idle' | 'loading' = 'idle';

vi.mock('@/lib/checkout/state/use-wizard-mutations', () => ({
  useAddressMutation: () => ({ status, error: null, execute, reset: vi.fn() }),
}));
vi.mock('@/lib/tracking/use-tracking', () => ({
  useTracking: () => ({ emit, flush: vi.fn(), isReady: true, consent: {} }),
}));
vi.mock('@/lib/checkout/use-shipping-config', () => ({
  useShippingConfig: () => ({ freeShipping: false }),
}));
vi.mock('@/components/checkout/wizard/StockIndicator', () => ({ StockIndicator: () => null }));
vi.mock('@/lib/checkout/flags', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isOptimisticWizardClientEnabled: () => false,
}));
vi.mock('@/lib/tracking/identity', () => ({ getAnonymousId: () => 'aid_test0001' }));

const CASA: PublicCity = {
  slug: 'casablanca',
  nameFr: 'Casablanca',
  nameAr: 'الدار البيضاء',
  aliases: [],
  deliveryPriceMad: 20,
  deliveryEta: '24h-48h',
};
vi.mock('@/lib/checkout/delivery/use-delivery-cities', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useDeliveryCities: () => ({ items: [CASA], loading: false }),
}));

const { AddressStepV2 } = await import('./AddressStepV2');

const fr = getWizardDictionary('fr');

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
          prix_reference: 'بدل {{prix_reference}}',
          assurance: 'في نفس الطلب، بنفس التوصيل.',
          titre_coche: 'أُضيف الكيت الثاني · وفّرتِ {{economie}}',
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

const STALE_SELECTION: UpsellSelection = {
  experimentId: EXPERIMENT,
  armId: ARM_A,
  offerId: OFFER,
  presentationId: PRESENTATION,
  exposed: true,
  selected: true,
  promoCodeApplied: false,
};

function seed(options: { language?: 'fr' | 'ar'; upsell?: UpsellSelection | null } = {}) {
  useWizardStore.getState().reset();
  useWizardStore.setState({
    leadId: LEAD,
    leadDraft: { ...useWizardStore.getState().leadDraft, firstName: 'Yasmine' },
    cartSnapshot: CART,
    upsell: options.upsell ?? null,
    formContext: {
      formId: 'wizard_kit',
      formMode: 'wizard_embed',
      variantKey: 'A',
      source: 'wizard_kit',
      step2Variant: 'v2',
      language: options.language ?? 'fr',
    },
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Doublure de la route PATCH …/upsell
// ─────────────────────────────────────────────────────────────────────────────

type FetchCall = { url: string; body: Record<string, unknown> };
let fetchCalls: FetchCall[] = [];
let assignArm: string | 'silent' = ARM_A;

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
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

beforeEach(() => {
  execute.mockReset();
  emit.mockClear();
  status = 'idle';
  fetchCalls = [];
  assignArm = ARM_A;
  resetUpsellSession();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const call: FetchCall = { url: String(url), body: JSON.parse(String(init.body)) as Record<string, unknown> };
      fetchCalls.push(call);
      if (call.body.action === 'assign') {
        if (assignArm === 'silent') return new Promise<Response>(() => undefined);
        return json(result({ armId: assignArm, isControl: assignArm === ARM_CONTROL }));
      }
      return json(result({ selected: call.body.selected === true }));
    }),
  );
  seed();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// ─────────────────────────────────────────────────────────────────────────────
// Aides
// ─────────────────────────────────────────────────────────────────────────────

const city = () => screen.getByTestId('wizard-address-city') as HTMLInputElement;
const line = () => screen.getByTestId('wizard-address-line1') as HTMLInputElement;
const cta = () => screen.getByTestId('wizard-address-submit');
const card = () => screen.queryByTestId('wizard-upsell');
const total = () => screen.getByTestId('wizard-action-total-amount');
const step = () => screen.getByTestId('wizard-step-address');

async function pickCasablanca() {
  fireEvent.focus(city());
  fireEvent.click(await screen.findByTestId('wizard-address-city-option-casablanca'));
}

async function fillReady() {
  await pickCasablanca();
  fireEvent.change(line(), { target: { value: 'Hay Salam, rue 4' } });
  await waitFor(() => expect(cta()).toHaveAttribute('data-phase', 'ready'));
}

function renderStep(served?: UpsellServed | null) {
  if (served === undefined) return render(<AddressStepV2 />);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <UpsellServedContext.Provider value={served}>{children}</UpsellServedContext.Provider>
  );
  return render(<AddressStepV2 />, { wrapper });
}

/**
 * Arbre rendu, ligne par ligne : chaque élément avec TOUS ses attributs
 * (triés), chaque texte. Les identifiants de `useId` sont neutralisés : ils
 * dépendent du nombre de hooks au-dessus, pas de ce que la cliente reçoit.
 */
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

const upsellCalls = () => fetchCalls.filter((call) => call.url.includes('/upsell'));

// ─────────────────────────────────────────────────────────────────────────────
// 1. COUPE-05 — service coupé ou hors expérience : l'étape 2 d'aujourd'hui
// ─────────────────────────────────────────────────────────────────────────────

/** Relevé sur le code d'avant la tâche — à l'arrivée sur l'étape. */
const REFERENCE_ARRIVAL = `<section aria-labelledby=":id:" class="space-y-4" data-ack="false" data-phase="city" data-testid="wizard-step-address" data-variant="v2" style="--color-petale-dark: var(--color-notice);">
  <div class="space-y-1.5" data-testid="wizard-progress-line">
    <div class="flex items-baseline justify-between gap-3">
      <p class="min-w-0 truncate text-[13px] font-medium text-encre">
        "Yasmine, plus que la livraison"
      <button aria-label="Modifier mes coordonnées" class="-my-3 shrink-0 py-3 text-xs text-encre-soft underline decoration-encre/30 underline-offset-4 disabled:opacity-40" data-testid="wizard-address-back" type="button">
        "Modifier"
    <div aria-label="Yasmine, plus que la livraison" aria-valuemax="100" aria-valuemin="0" aria-valuenow="66" class="h-[3px] overflow-hidden rounded-full bg-encre/10" role="progressbar">
      <div class="h-full rounded-full bg-sauge-dark transition-[width] duration-[320ms] ease-out motion-reduce:transition-none" style="width: 66%;">
  <header class="space-y-1">
    <h2 class="font-display font-medium text-2xl sm:text-3xl leading-[1.15] text-encre italic [text-wrap:balance]" id=":id:">
      "Où livrer votre kit ?"
    <p class="text-sm leading-[1.6] text-encre/70 font-body">
      "Vous payez à la réception."
  <form class="space-y-3" id=":id:" novalidate="">
    <div class="relative">
      <div class="space-y-2">
        <label class="block text-start text-sm font-medium text-encre" for=":id:">
          "Votre ville"
          <span aria-hidden="true" class="ms-1 text-encre/50">
            "*"
        <div class="relative">
          <input aria-autocomplete="list" aria-controls=":id:-listbox" aria-expanded="false" autocomplete="address-level2" class="w-full bg-creme text-encre border-b border-encre/30 px-0 py-3 placeholder:text-encre/40 focus:outline-none focus:border-encre focus-visible:ring-0 transition-colors duration-base aria-[invalid=true]:border-petale-dark !h-12 !bg-creme-warm !px-3 !py-0 placeholder:!text-placeholder scroll-mb-64 scroll-mt-32" data-testid="wizard-address-city" dir="auto" id=":id:" placeholder="Casablanca, Rabat, Agadir…" required="" role="combobox" spellcheck="false" type="text" value="">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0 flex-1">
    <div aria-hidden="true" class="grid transition-[grid-template-rows,opacity] duration-[240ms] ease-out motion-reduce:transition-none grid-rows-[0fr] opacity-0" data-revealed="false" data-testid="wizard-address-reveal" inert="">
      <div class="min-h-0 overflow-hidden">
        <div class="space-y-2">
          <label class="block text-start text-sm font-medium text-encre" for=":id:">
            "Quartier, rue et numéro (facultatif)"
          <div class="relative">
            <input autocomplete="shipping street-address" class="w-full bg-creme text-encre border-b border-encre/30 px-0 py-3 placeholder:text-encre/40 focus:outline-none focus:border-encre focus-visible:ring-0 transition-colors duration-base aria-[invalid=true]:border-petale-dark !h-12 !bg-creme-warm !px-3 !py-0 placeholder:!text-placeholder scroll-mb-64 scroll-mt-32" data-testid="wizard-address-line1" dir="auto" enterkeyhint="done" id=":id:" name="addressLine1" placeholder="Ex. : Hay Salam, rue 4, n° 12">
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0 flex-1">
    <span aria-live="polite" class="sr-only lg:hidden">
  <div aria-hidden="true" class="lg:hidden" style="height: 0px;">
  <div class="border-t border-encre/10 bg-creme px-4 pt-3 shadow-[0_-6px_18px_rgb(44_42_40/0.06)] data-[visible=false]:max-lg:invisible fixed inset-x-0 bottom-0 lg:static lg:border-0 lg:bg-transparent lg:px-0 lg:shadow-none" data-testid="wizard-action-bar" data-visible="false" style="z-index: var(--z-sticky); padding-bottom: max(12px, env(safe-area-inset-bottom));">
    <div class="mx-auto max-w-2xl space-y-2.5">
      <button class="fg-cta" data-phase="city" data-testid="wizard-address-submit" form=":id:" type="submit">
        <span class="fg-cta-badge">
          <svg aria-hidden="true" class="fg-cta-icon" fill="none" height="19" viewBox="0 0 20 20" width="19">
            <path d="M10 2.5 16.5 6v8L10 17.5 3.5 14V6L10 2.5Zm0 15V9.75M3.5 6 10 9.75 16.5 6M6.75 4.25l6.5 3.6" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.35" stroke="currentColor">
        <span class="fg-cta-label">
          "Choisir ma ville"
      <span aria-live="polite" class="sr-only">
      <p class="text-center text-xs text-encre-soft">
        "Rien à payer maintenant"`;

/** Relevé sur le code d'avant la tâche — ville choisie, adresse saisie, bouton du formulaire affiché. */
const REFERENCE_READY = `<section aria-labelledby=":id:" class="space-y-4" data-ack="false" data-phase="ready" data-testid="wizard-step-address" data-variant="v2" style="--color-petale-dark: var(--color-notice);">
  <div class="space-y-1.5" data-testid="wizard-progress-line">
    <div class="flex items-baseline justify-between gap-3">
      <p class="min-w-0 truncate text-[13px] font-medium text-encre">
        "Yasmine, c’est presque fini"
      <button aria-label="Modifier mes coordonnées" class="-my-3 shrink-0 py-3 text-xs text-encre-soft underline decoration-encre/30 underline-offset-4 disabled:opacity-40" data-testid="wizard-address-back" type="button">
        "Modifier"
    <div aria-label="Yasmine, c’est presque fini" aria-valuemax="100" aria-valuemin="0" aria-valuenow="95" class="h-[3px] overflow-hidden rounded-full bg-encre/10" role="progressbar">
      <div class="h-full rounded-full bg-sauge-dark transition-[width] duration-[320ms] ease-out motion-reduce:transition-none" style="width: 95%;">
  <header class="space-y-1 sr-only">
    <h2 class="font-display font-medium text-2xl sm:text-3xl leading-[1.15] text-encre italic [text-wrap:balance]" id=":id:">
      "Où livrer votre kit ?"
    <p class="text-sm leading-[1.6] text-encre/70 font-body">
      "Vous payez à la réception."
  <form class="space-y-3" id=":id:" novalidate="">
    <div class="relative">
      <div class="space-y-2">
        <label class="block text-start text-sm font-medium text-encre" for=":id:">
          "Votre ville"
          <span aria-hidden="true" class="ms-1 text-encre/50">
            "*"
        <div class="relative">
          <input aria-autocomplete="list" aria-controls=":id:-listbox" aria-expanded="false" autocomplete="address-level2" class="w-full bg-creme text-encre border-b border-encre/30 px-0 py-3 placeholder:text-encre/40 focus:outline-none focus:border-encre focus-visible:ring-0 transition-colors duration-base aria-[invalid=true]:border-petale-dark !h-12 !bg-creme-warm !px-3 !py-0 placeholder:!text-placeholder scroll-mb-64 scroll-mt-32" data-testid="wizard-address-city" dir="auto" id=":id:" placeholder="Casablanca, Rabat, Agadir…" required="" role="combobox" spellcheck="false" type="text" value="Casablanca">
          <span class="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2">
            <svg aria-hidden="true" class="text-sauge-dark" height="16" viewBox="0 0 16 16" width="16">
              <path d="M3.5 8.5l3 3 6-6.5" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.6" stroke="currentColor">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0 flex-1">
    <p class="flex items-baseline justify-between gap-3 text-[13px] text-encre-soft" data-testid="wizard-shipping-notice" role="status">
      <span>
        "Livraison en 24h-48h"
      <span class="shrink-0 font-medium tabular-nums text-encre" dir="ltr">
        "20 MAD"
    <div class="grid transition-[grid-template-rows,opacity] duration-[240ms] ease-out motion-reduce:transition-none grid-rows-[1fr] opacity-100" data-revealed="true" data-testid="wizard-address-reveal">
      <div class="min-h-0 overflow-hidden">
        <div class="space-y-2">
          <label class="block text-start text-sm font-medium text-encre" for=":id:">
            "Quartier, rue et numéro (facultatif)"
          <div class="relative">
            <input autocomplete="shipping street-address" class="w-full bg-creme text-encre border-b border-encre/30 px-0 py-3 placeholder:text-encre/40 focus:outline-none focus:border-encre focus-visible:ring-0 transition-colors duration-base aria-[invalid=true]:border-petale-dark !h-12 !bg-creme-warm !px-3 !py-0 placeholder:!text-placeholder scroll-mb-64 scroll-mt-32" data-testid="wizard-address-line1" dir="auto" enterkeyhint="done" id=":id:" name="addressLine1" placeholder="Ex. : Hay Salam, rue 4, n° 12">
            <span class="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2">
              <svg aria-hidden="true" class="text-sauge-dark" height="16" viewBox="0 0 16 16" width="16">
                <path d="M3.5 8.5l3 3 6-6.5" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.6" stroke="currentColor">
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0 flex-1">
    <span aria-live="polite" class="sr-only lg:hidden">
      "Confirmer ma commande. 219 MAD à la réception · rien à payer maintenant"
    <div class="pt-1 lg:hidden">
      <button class="fg-inline-cta lg:hidden" data-testid="wizard-inline-confirm" type="submit">
        <span class="fg-inline-cta-badge">
          <svg aria-hidden="true" fill="none" height="20" viewBox="0 0 20 20" width="20">
            <path d="M10 2.5 16.5 6v8L10 17.5 3.5 14V6L10 2.5Zm0 15V9.75M3.5 6 10 9.75 16.5 6M6.75 4.25l6.5 3.6" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.35" stroke="currentColor">
        <span>
          <span class="fg-inline-cta-title">
            "Confirmer ma commande"
          <span class="fg-inline-cta-sub">
            "219 MAD à la réception · rien à payer maintenant"
        <svg aria-hidden="true" class="fg-inline-cta-chevron" fill="none" height="16" viewBox="0 0 16 16" width="16">
          <path d="M6 3.5 10.5 8 6 12.5" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" stroke="currentColor">
    <div class="space-y-2 pt-1">
      <button class="-my-2 block py-2 text-sm text-encre-soft underline decoration-encre/25 underline-offset-4" data-testid="wizard-add-note" type="button">
        "Ajouter une note pour le livreur"
      <details class="text-sm" data-testid="wizard-coupon-field">
        <summary class="flex w-fit cursor-pointer list-none items-center gap-1.5 text-encre/65 transition-colors hover:text-encre [&::-webkit-details-marker]:hidden" data-testid="wizard-coupon-summary">
          <svg aria-hidden="true" class="shrink-0 text-sauge transition-transform duration-300 rtl:-scale-x-100" height="12" viewBox="0 0 16 16" width="12">
            <path d="M6 4l4 4-4 4" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.6" stroke="currentColor">
          <span class="underline decoration-encre/20 underline-offset-4">
            "J’ai un code de fidélité"
        <div class="mt-2 max-w-[18rem]">
          <div class="flex flex-col gap-1.5" data-testid="invitation-code-field">
            <div class="flex items-stretch overflow-hidden rounded-md border bg-white transition-colors border-encre/20 focus-within:border-sauge/70">
              <input aria-label="Votre code" class="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm uppercase tracking-wide text-encre placeholder:normal-case placeholder:tracking-normal placeholder:text-encre/30 focus:outline-none" placeholder="FG-XXXXXX" value="">
              <button class="shrink-0 border-l border-encre/10 px-3.5 text-xs font-medium uppercase tracking-wide text-sauge transition-colors hover:bg-sauge/10 disabled:opacity-40" disabled="" type="button">
                "Appliquer"
  <div aria-hidden="true" class="lg:hidden" style="height: 0px;">
  <div class="border-t border-encre/10 bg-creme px-4 pt-3 shadow-[0_-6px_18px_rgb(44_42_40/0.06)] data-[visible=false]:max-lg:invisible fixed inset-x-0 bottom-0 lg:static lg:border-0 lg:bg-transparent lg:px-0 lg:shadow-none" data-testid="wizard-action-bar" data-visible="false" style="z-index: var(--z-sticky); padding-bottom: max(12px, env(safe-area-inset-bottom));">
    <div class="mx-auto max-w-2xl space-y-2.5">
      <div data-testid="wizard-action-total">
        <p class="flex flex-wrap items-baseline justify-between gap-x-3 text-[13px] text-encre-soft">
          <span>
            "Total à la réception"
        <p class="flex items-baseline gap-2.5 rtl:flex-row-reverse" dir="ltr">
          <span class="text-[22px] font-semibold leading-tight tabular-nums text-encre" data-testid="wizard-action-total-amount">
            "219"
            " "
            <span class="text-sm font-medium">
              "MAD"
      <button class="fg-cta" data-phase="ready" data-testid="wizard-address-submit" form=":id:" type="submit">
        <span class="fg-cta-badge">
          <svg aria-hidden="true" class="fg-cta-icon" fill="none" height="19" viewBox="0 0 20 20" width="19">
            <path d="M10 2.5 16.5 6v8L10 17.5 3.5 14V6L10 2.5Zm0 15V9.75M3.5 6 10 9.75 16.5 6M6.75 4.25l6.5 3.6" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.35" stroke="currentColor">
        <span class="fg-cta-label">
          "Confirmer ma commande"
      <span aria-live="polite" class="sr-only">
        "Confirmer ma commande"
      <p class="text-center text-xs text-encre-soft">
        "Rien à payer maintenant"`;

/** Les deux relevés, dans l'ordre du parcours : à l'arrivée, puis ville et adresse saisies. */
async function expectTodaysStep(): Promise<void> {
  expect(tree(step())).toBe(REFERENCE_ARRIVAL);
  await fillReady();
  await screen.findByTestId('wizard-inline-confirm');
  expect(tree(step())).toBe(REFERENCE_READY);
  expect(card()).toBeNull();
}

describe('AddressStepV2 — COUPE-05 : sans upsell, l’arbre rendu est celui d’aujourd’hui', () => {
  it('sans fournisseur (ex. /commander V2, tests) : arbre identique, aucun appel', async () => {
    renderStep();
    await expectTodaysStep();
    expect(upsellCalls()).toHaveLength(0);
  });

  it('service coupé (la page ne sert rien) : arbre identique, aucun appel', async () => {
    renderStep(null);
    await expectTodaysStep();
    expect(upsellCalls()).toHaveLength(0);
  });

  it('service coupé avec une coche gardée d’une visite précédente : arbre identique, total d’un kit, aucun appel', async () => {
    seed({ upsell: STALE_SELECTION });
    renderStep(null);
    await expectTodaysStep();
    expect(total()).toHaveTextContent('219 MAD');
    expect(upsellCalls()).toHaveLength(0);
  });

  it('fiche du témoin : arbre identique ; le tirage est demandé une fois, rien d’autre', async () => {
    assignArm = ARM_CONTROL;
    renderStep(SERVED);
    await waitFor(() => expect(upsellCalls()).toHaveLength(1));
    await expectTodaysStep();
    expect(upsellCalls().map((call) => call.body.action)).toEqual(['assign']);
  });

  it('tirage sans réponse : arbre identique, pas de carte', async () => {
    assignArm = 'silent';
    renderStep(SERVED);
    await waitFor(() => expect(upsellCalls()).toHaveLength(1));
    await expectTodaysStep();
  });

  it('seuls champs nommés du formulaire : ceux d’aujourd’hui', async () => {
    renderStep(null);
    await fillReady();
    const form = step().querySelector('form')!;
    const names = [...form.querySelectorAll('[name]')].map((field) => field.getAttribute('name'));
    expect(names).toEqual(['addressLine1']);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. Avec une expérience servie
// ─────────────────────────────────────────────────────────────────────────────

async function renderWithCard() {
  const view = renderStep(SERVED);
  await waitFor(() => expect(card()).not.toBeNull());
  return view;
}

const checkbox = () => within(card()!).getByRole('checkbox') as HTMLInputElement;
const hiddenCheckbox = () => card()!.querySelector('input[type="checkbox"]') as HTMLInputElement;
const inlineCta = () => screen.getByTestId('wizard-inline-confirm');
/** Zone d'annonce du bouton du formulaire (la seule `aria-live` enfant direct du formulaire). */
const inlineAnnouncement = () =>
  step().querySelector('form > span[aria-live="polite"]') as HTMLElement;

describe('AddressStepV2 — carte du 2e kit : emplacement et ouverture (A4)', () => {
  it('avant la ville : carte montée mais repliée, inerte, masquée aux lecteurs d’écran, non cochée', async () => {
    await renderWithCard();
    expect(card()).toHaveAttribute('data-upsell-state', 'hidden');
    expect(card()).toHaveAttribute('inert');
    expect(card()).toHaveAttribute('aria-hidden', 'true');
    expect(hiddenCheckbox().checked).toBe(false);
    expect(screen.queryByTestId('wizard-action-total')).not.toBeInTheDocument();
  });

  it('dès que la ville est choisie : carte ouverte, décochée (D01), le curseur reste dans l’adresse', async () => {
    await renderWithCard();
    await pickCasablanca();
    expect(card()).toHaveAttribute('data-upsell-state', 'idle');
    expect(card()).not.toHaveAttribute('inert');
    expect(card()).not.toHaveAttribute('aria-hidden');
    expect(checkbox().checked).toBe(false);
    expect(document.activeElement).toBe(line());
    expect(card()).toHaveTextContent('Un 2e kit pour maman ou ma sœur');
    // Sans code : +99, au lieu de 199 (AR28, AR30).
    expect(card()).toHaveTextContent('+99 MAD');
    expect(total()).toHaveTextContent('219 MAD');
  });

  it('dans le formulaire, sous le bloc adresse et au-dessus du bouton, de la note et du code', async () => {
    await renderWithCard();
    await fillReady();
    const form = step().querySelector('form')!;
    expect(card()!.parentElement).toBe(form);
    const order = [...form.children].map(
      (child) => child.getAttribute('data-testid') ?? (child.contains(inlineCta()) ? 'inline-cta' : child.tagName.toLowerCase()),
    );
    const at = (name: string) => order.indexOf(name);
    expect(at('wizard-address-reveal')).toBeGreaterThan(-1);
    expect(at('wizard-upsell')).toBe(at('wizard-address-reveal') + 1);
    expect(at('inline-cta')).toBeGreaterThan(at('wizard-upsell'));
    expect(
      card()!.compareDocumentPosition(screen.getByTestId('wizard-add-note')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      card()!.compareDocumentPosition(screen.getByTestId('wizard-action-bar')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('un seul ajout : hors de la carte, l’arbre de l’étape est celui d’aujourd’hui', async () => {
    await renderWithCard();
    await fillReady();
    await screen.findByTestId('wizard-inline-confirm');
    const copy = step().cloneNode(true) as Element;
    copy.querySelector('[data-testid="wizard-upsell"]')!.remove();
    expect(tree(copy)).toBe(REFERENCE_READY);
  });

  it('la case n’a pas de name et n’entre pas dans le formulaire envoyé', async () => {
    await renderWithCard();
    await fillReady();
    expect(checkbox()).not.toHaveAttribute('name');
    fireEvent.click(checkbox());
    const form = step().querySelector('form') as HTMLFormElement;
    expect([...new FormData(form).keys()]).toEqual(['addressLine1']);
  });
});

describe('AddressStepV2 — coche : le total change partout où il est affiché (AR14, AR15)', () => {
  it('barre d’action, bouton du formulaire et carte ; décocher revient au total d’un kit', async () => {
    await renderWithCard();
    await fillReady();
    expect(total()).toHaveTextContent('219 MAD');
    expect(inlineCta()).toHaveTextContent('219 MAD');

    fireEvent.click(checkbox());
    expect(checkbox().checked).toBe(true);
    expect(card()).toHaveAttribute('data-upsell-state', 'selected');
    // 199 + 99 + 20 de livraison.
    expect(total()).toHaveTextContent('318 MAD');
    expect(inlineCta()).toHaveTextContent('318 MAD');
    // La carte parle hors livraison : « 2 kits · 298 MAD + livraison ».
    expect(card()).toHaveTextContent('2 kits · 298 MAD + livraison');

    fireEvent.click(checkbox());
    expect(checkbox().checked).toBe(false);
    expect(total()).toHaveTextContent('219 MAD');
    expect(inlineCta()).toHaveTextContent('219 MAD');
  });

  it('le panier du store n’est jamais réécrit (D05)', async () => {
    await renderWithCard();
    await fillReady();
    fireEvent.click(checkbox());
    expect(useWizardStore.getState().cartSnapshot).toBe(CART);
    expect(useWizardStore.getState().upsell?.selected).toBe(true);
  });

  it('sans animation : le total de la barre garde exactement ses nœuds et ses classes, seul le montant change', async () => {
    await renderWithCard();
    await fillReady();
    const bar = () => tree(screen.getByTestId('wizard-action-total'));
    const before = bar();
    fireEvent.click(checkbox());
    expect(bar()).toBe(before.replace('"219"', '"318"'));
    expect(bar()).not.toMatch(/transition|animate/u);
  });

  it('avec un code promo : 2e kit à 59, remise sur le kit seulement, prix barré = total sans le code', async () => {
    seed();
    useWizardStore.setState({ couponCode: 'GLOW99', creditCents: 10000, couponKind: 'promo' });
    await renderWithCard();
    await fillReady();
    // 199 − 100 + 20.
    expect(total()).toHaveTextContent('119 MAD');
    expect(card()).toHaveTextContent('+59 MAD');
    fireEvent.click(checkbox());
    // 199 − 100 + 59 + 20. Barré : ce qu'elle paierait sans code, 199 + 99 + 20.
    expect(total()).toHaveTextContent('178 MAD');
    expect(inlineCta()).toHaveTextContent('178 MAD');
    expect(screen.getByTestId('wizard-action-total-reference')).toHaveTextContent('318 MAD');
    expect(card()).toHaveTextContent('2 kits · 158 MAD + livraison');
  });

  it('avec un code promo, sans 2e kit : prix barré inchangé (total sans la remise)', async () => {
    seed();
    useWizardStore.setState({ couponCode: 'GLOW99', creditCents: 10000, couponKind: 'promo' });
    await renderWithCard();
    await fillReady();
    expect(total()).toHaveTextContent('119 MAD');
    expect(screen.getByTestId('wizard-action-total-reference')).toHaveTextContent('219 MAD');
  });

  it('un crédit plus grand que le kit ne paie jamais le 2e kit (AR06)', async () => {
    seed();
    useWizardStore.setState({ couponCode: 'FG-SAUGE-7212', creditCents: 25000, couponKind: 'credit' });
    await renderWithCard();
    await fillReady();
    fireEvent.click(checkbox());
    // Kit ramené à 0, 2e kit à 99 (pas de code promo), 20 de livraison.
    expect(total()).toHaveTextContent('119 MAD');
  });

  it('aucun libellé de bouton ne change', async () => {
    await renderWithCard();
    await fillReady();
    const labels = () => [
      cta().textContent,
      inlineCta().querySelector('.fg-inline-cta-title')?.textContent,
      screen.getByTestId('wizard-address-back').textContent,
      screen.getByTestId('wizard-add-note').textContent,
    ];
    const before = labels();
    expect(before).toEqual([
      fr.addressV2.ctaConfirm,
      fr.addressV2.inlineCtaTitle,
      'Modifier',
      fr.addressV2.addNote,
    ]);
    fireEvent.click(checkbox());
    expect(labels()).toEqual(before);
  });

  it('annonce du bouton : elle garde le montant du moment où le bouton est apparu (pas de double annonce)', async () => {
    await renderWithCard();
    await fillReady();
    expect(inlineAnnouncement()).toHaveTextContent('Confirmer ma commande. 219 MAD');
    fireEvent.click(checkbox());
    expect(inlineCta()).toHaveTextContent('318 MAD');
    expect(inlineAnnouncement()).toHaveTextContent('Confirmer ma commande. 219 MAD');
  });

  it('annonce du bouton : cochée avant l’adresse, elle porte le total avec le 2e kit', async () => {
    await renderWithCard();
    await pickCasablanca();
    fireEvent.click(checkbox());
    fireEvent.change(line(), { target: { value: 'Hay Salam, rue 4' } });
    await screen.findByTestId('wizard-inline-confirm');
    expect(inlineAnnouncement()).toHaveTextContent('Confirmer ma commande. 318 MAD');
  });

  it('pendant l’envoi : la carte est figée', async () => {
    await renderWithCard();
    await pickCasablanca();
    expect(checkbox()).toBeEnabled();
    status = 'loading';
    fireEvent.change(line(), { target: { value: 'Hay Salam, rue 4' } });
    await waitFor(() => expect(cta()).toHaveAttribute('data-phase', 'submitting'));
    expect(checkbox()).toBeDisabled();
  });

  it('la coche n’envoie pas le formulaire et ne retient pas la commande', async () => {
    await renderWithCard();
    await fillReady();
    fireEvent.click(checkbox());
    expect(execute).not.toHaveBeenCalled();
    expect(cta()).toBeEnabled();
    expect(cta()).toHaveAttribute('data-phase', 'ready');
  });
});

describe('AddressStepV2 — arabe', () => {
  it('carte en arabe, devise du formulaire, total mis à jour', async () => {
    seed({ language: 'ar' });
    await renderWithCard();
    await fillReady();
    expect(card()).toHaveTextContent('كيت ثانٍ لوالدتكِ أو لأختكِ');
    fireEvent.click(checkbox());
    expect(total()).toHaveTextContent('318 درهم');
    // Les montants de la carte restent de gauche à droite.
    expect(card()!.querySelector('bdi[dir="ltr"]')).not.toBeNull();
  });
});

describe('périmètre v1', () => {
  it('l’ancienne étape 2 (AddressStep.tsx) ne connaît pas l’upsell', () => {
    const source = readFileSync(resolve(__dirname, 'AddressStep.tsx'), 'utf8');
    expect(source).not.toMatch(/upsell/iu);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. Non servi = aucune trace : la carte n'est pas dans le graphe d'imports
// ─────────────────────────────────────────────────────────────────────────────

describe('graphe d’imports statiques — la carte n’est chargée qu’à la demande', () => {
  const SRC = resolve(__dirname, '../../../..');
  const EXTENSIONS = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'];

  function resolveImport(from: string, specifier: string): string | null {
    const base = specifier.startsWith('@/')
      ? resolve(SRC, specifier.slice(2))
      : specifier.startsWith('.')
        ? resolve(dirname(from), specifier)
        : null;
    if (base === null) return null; // paquet : hors du dépôt
    for (const extension of EXTENSIONS) {
      const candidate = base + extension;
      if (existsSync(candidate) && !/\/$/u.test(candidate) && /\.[a-z]+$/u.test(candidate)) return candidate;
    }
    return null;
  }

  /** Imports STATIQUES d'un fichier (`import type` et `import()` exclus). */
  function staticImports(file: string): string[] {
    if (!/\.tsx?$/u.test(file)) return [];
    const text = readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//gu, '')
      .replace(/^\s*\/\/.*$/gmu, '');
    const found: string[] = [];
    for (const match of text.matchAll(/\b(?:import|export)\b([^;'"`()]*?)\bfrom\s*['"]([^'"]+)['"]/gu)) {
      if (/^\s*type\b/u.test(match[1] ?? '')) continue;
      found.push(match[2]!);
    }
    for (const match of text.matchAll(/\bimport\s*['"]([^'"]+)['"]/gu)) found.push(match[1]!);
    return found;
  }

  function graph(entry: string): Set<string> {
    const seen = new Set<string>();
    const queue = [resolve(SRC, entry)];
    while (queue.length > 0) {
      const file = queue.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      for (const specifier of staticImports(file)) {
        const target = resolveImport(file, specifier);
        if (target !== null && !seen.has(target)) queue.push(target);
      }
    }
    return new Set([...seen].map((file) => relative(SRC, file)));
  }

  const CARD = 'components/checkout/upsell/';
  const ALLOWED = new Set([`${CARD}use-composed-cart.ts`]);

  it('le relevé sait voir la feuille de style : la carte elle-même l’importe', () => {
    const card = graph(`${CARD}UpsellSlot.tsx`);
    expect(card.has(`${CARD}upsell.css`)).toBe(true);
    expect(card.has(`${CARD}templates/CarteCase.tsx`)).toBe(true);
  });

  it.each([
    'components/checkout/wizard/steps/AddressStepV2.tsx',
    'components/checkout/wizard/steps/ThankYouStep.tsx',
    'components/checkout/wizard/WizardShell.tsx',
    'components/sections/KitCommanderSection.tsx',
  ])('%s : ni UpsellSlot, ni gabarit, ni upsell.css, ni le hook de la carte', (entry) => {
    const files = graph(entry);
    expect(files.size).toBeGreaterThan(10);
    const card = [...files].filter((file) => file.startsWith(CARD) && !ALLOWED.has(file));
    expect(card).toEqual([]);
    expect([...files].filter((file) => file.endsWith('upsell.css'))).toEqual([]);
  });

  it('l’étape 2 charge la carte par next/dynamic, sans rendu serveur', () => {
    const source = readFileSync(resolve(__dirname, 'AddressStepV2.tsx'), 'utf8');
    expect(source).toContain("import('@/components/checkout/upsell/UpsellSlot')");
    expect(source).toContain('{ ssr: false, loading: () => null }');
    expect(source).not.toMatch(/^import .*UpsellSlot/mu);
  });

  it('non servi : le module de la carte n’est pas chargé par le rendu de l’étape', async () => {
    vi.resetModules();
    const loaded = vi.fn();
    vi.doMock('@/components/checkout/upsell/UpsellSlot', () => {
      loaded();
      return { UpsellSlot: () => null };
    });
    const fresh = await import('./AddressStepV2');
    const store = await import('@/lib/checkout/state/wizard-store');
    store.useWizardStore.setState(useWizardStore.getState());
    render(<fresh.AddressStepV2 />);
    await fillReady();
    await screen.findByTestId('wizard-inline-confirm');
    expect(loaded).not.toHaveBeenCalled();
    vi.doUnmock('@/components/checkout/upsell/UpsellSlot');
  });
});
