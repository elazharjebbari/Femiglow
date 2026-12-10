'use client';

/**
 * CHA-230 — Shell du wizard checkout.
 *
 * Responsabilité unique : monter le state store avec le bon `formContext`,
 * afficher l'indicateur de progression, et router vers le step courant.
 *
 * Le shell est :
 *  - SSR-safe : ne touche au store qu'après hydration (`useWizardHydrated`)
 *  - **isolé** : aucune dépendance à React Router / Next pathname pour la
 *    navigation interne entre steps (le state store est la SSOT)
 *  - **réutilisable** : Mode A (embed sur /kit) et Mode B (full page sur
 *    /commander) consomment le même shell avec des props différentes
 *
 * Les steps suivants (Address, Payment, Thank-You) sont chargés en lazy
 * pour réduire le bundle initial du LeadCaptureStep — important pour la
 * perf perçue (FCP) du /kit qui doit rester sub-2s.
 */

import { useDeliveryBounds } from '@/lib/checkout/delivery/delivery-estimate';
import {
  Suspense,
  lazy,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';

import {
  selectCanProceedFromLead,
  useWizardHydrated,
  useWizardStore,
  type WizardFormContext,
} from '@/lib/checkout/state/wizard-store';
import {
  shouldResetUpsellSelection,
  shouldSyncFormContext,
} from '@/lib/checkout/state/form-context-sync';
import type { CartSnapshot, StepName } from '@/lib/checkout/schemas/common';
import { useComposedCart } from '@/components/checkout/upsell/use-composed-cart';
import { UpsellServedContext, resolveUpsellTarget } from '@/lib/upsell/client';
import type { UpsellServed } from '@/lib/upsell/contracts';

import { WizardStepIndicator } from './WizardStepIndicator';
import { TimeEstimateBadge } from './TimeEstimateBadge';
import { WizardSyncIndicator } from './WizardSyncIndicator';
import { WizardStepAnnouncer } from './WizardStepAnnouncer';
import { WizardCartRecap } from './WizardCartRecap';
import { useIsWizardInPanel } from './wizard-scroll-container';
import { LeadCaptureStep } from './steps/LeadCaptureStep';
import { DEFAULT_WIZARD_FEATURES } from '@/lib/checkout/copy/wizard-copy';
import { formatCartCompareAt } from '@/lib/checkout/helpers/cart-compare-at-format';
import { useWizardTranslation } from '@/lib/checkout/i18n/use-wizard-translation';
import { useShippingConfig } from '@/lib/checkout/use-shipping-config';
import { shippingCentsFromPrice } from '@/lib/checkout/shipping-fee';
import {
  getWizardDictionary,
  type DictionaryLanguage,
} from '@/lib/checkout/i18n/dictionary';

// Steps lazy-loaded — pas encore implémentés (phases 6-7).
// On garde la structure pour ne pas avoir à modifier le shell à chaque
// nouvelle phase. Le fallback affiche un message neutre tant que le step
// n'est pas chargé.
const AddressStep = lazy(() =>
  import('./steps/AddressStep')
    .then((m) => ({ default: m.AddressStep }))
    .catch(() => ({ default: () => <StepUnavailable name="address" /> })),
);
const AddressStepV2 = lazy(() =>
  import('./steps/AddressStepV2')
    .then((m) => ({ default: m.AddressStepV2 }))
    .catch(() => ({ default: () => <StepUnavailable name="address" /> })),
);
const ThankYouStep = lazy(() =>
  import('./steps/ThankYouStep')
    .then((m) => ({ default: m.ThankYouStep }))
    .catch(() => ({ default: () => <StepUnavailable name="thank_you" /> })),
);
const CartReviewStep = lazy(() =>
  import('./steps/CartReviewStep')
    .then((m) => ({ default: m.CartReviewStep }))
    .catch(() => ({ default: () => <StepUnavailable name="cart_review" /> })),
);

// SSR-safe : `useLayoutEffect` n'existe pas côté serveur (warning React). On
// retombe sur `useEffect` lors du rendu serveur, et on utilise le layout effect
// côté client pour committer la langue AVANT le paint (zéro flash FR sur /ar).
const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

// ─────────────────────────────────────────────────────────────────────────────
// Props
// ─────────────────────────────────────────────────────────────────────────────

export interface WizardShellProps {
  /** Identité du form (clef stable pour tracking + form-config). */
  formContext: WizardFormContext;
  /** Steps à afficher (ordre + nombre). Source : `form_config.config.steps`. */
  steps: StepName[];
  /** Snapshot du panier injecté côté serveur (Mode B). Mode A peut omettre. */
  initialCart?: CartSnapshot;
  /**
   * Coupon d'accueil résolu serveur → mention « geste d'accueil » dans le
   * récap. `active:false` ou absent → récap inchangé (non-régression).
   */
  welcomeCoupon?: { active: boolean; postPurchaseCreditCents?: number };
  /**
   * Override de la thumbnail dans le `WizardCartRecap`. Permet au caller
   * (KitCommanderSection) de passer l'image hero résolue (Component-Media)
   * pour cohérence visuelle hero → wizard. Si undefined, WizardCartRecap
   * tombe sur son default `/products/kit-principale.png`.
   */
  cartRecapThumbnailSrc?: string;
  /** Textes (CTA, titre). Source : `form_config.config.copy`. */
  copy?: {
    title?: string;
    ctaLead?: string;
    ctaAddress?: string;
    /** @deprecated CHA-231 — plus de step paiement UI. */
    ctaPayment?: string;
    thankYouTitle?: string;
    thankYouSubtitle?: string;
  };
  /**
   * @deprecated CHA-231 — le step paiement a été supprimé du parcours UI.
   * Conservé pour rétro-compat des call-sites existants ; sera retiré en
   * itération suivante.
   */
  paymentMethods?: Array<'cod' | 'bank_transfer' | 'card'>;
  /** Slot custom au-dessus du wizard (ex. titre produit en Mode A). */
  header?: ReactNode;
  /** Slot custom en dessous (ex. recap panier en Mode A). */
  footer?: ReactNode;
  /**
   * Upsell « 2e kit » (docs/upsell-duo, UPS-045) — ce que la page a chargé
   * (`loadServedUpsell`). Absent ou `null` : service coupé ou hors périmètre
   * (/commander), le formulaire est strictement celui d'avant l'upsell.
   */
  upsell?: UpsellServed | null;
}

/** Seul emplacement de la version 1 (referentiel > emplacements). */
const UPSELL_PLACEMENT = 'step2_inline';

/** Produits du panier, hors lignes d'upsell : sert à voir que la page vend autre chose. */
function mainSkuSignature(cart: CartSnapshot): string {
  return cart.items
    .filter((item) => item.kind !== 'upsell')
    .map((item) => item.sku)
    .join('|');
}

// ─────────────────────────────────────────────────────────────────────────────
// Helper components
// ─────────────────────────────────────────────────────────────────────────────

function StepUnavailable({ name }: { name: StepName }) {
  const { t } = useWizardTranslation();
  return (
    <div className="rounded border border-encre/15 bg-creme p-6 text-sm text-encre/60">
      {t.shell.stepUnavailable(name)}
    </div>
  );
}

function HydrationFallback({ language }: { language?: DictionaryLanguage }) {
  // Phase 9bis — avant hydratation du store, `useWizardTranslation` retombe
  // sur la langue par défaut (FR), ce qui faisait fuiter « Un instant… » en
  // SSR sur /ar. On privilégie la langue connue côté serveur (`formContext`)
  // pour rendre « لحظة من فضلك… » dès le premier paint.
  const dict = language ? getWizardDictionary(language) : undefined;
  const { t } = useWizardTranslation();
  return (
    <div
      role="status"
      aria-live="polite"
      dir={language === 'ar' ? 'rtl' : undefined}
      className="grid min-h-[320px] place-items-center text-sm text-encre/50"
    >
      {(dict ?? t).shell.hydrating}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Main shell
// ─────────────────────────────────────────────────────────────────────────────

/**
 * La coquille fournit à tout le formulaire ce que la page a servi pour
 * l'upsell (carte de l'étape 2, totaux, envoi de la commande). Le fournisseur
 * n'ajoute aucun nœud ; sans prop `upsell`, sa valeur est celle par défaut.
 */
export function WizardShell({ upsell, ...props }: WizardShellProps) {
  const served = upsell ?? null;
  return (
    <UpsellServedContext.Provider value={served}>
      <WizardShellView {...props} upsell={served} />
    </UpsellServedContext.Provider>
  );
}

function WizardShellView({
  formContext,
  steps,
  initialCart,
  welcomeCoupon,
  cartRecapThumbnailSrc,
  copy,
  paymentMethods,
  header,
  footer,
  upsell,
}: Omit<WizardShellProps, 'upsell'> & { upsell: UpsellServed | null }) {
  const { t, dir } = useWizardTranslation();
  const inPanel = useIsWizardInPanel();
  const hydrated = useWizardHydrated();
  const currentStep = useWizardStore((s) => s.currentStep);
  const storedFormContext = useWizardStore((s) => s.formContext);
  const storedCart = useWizardStore((s) => s.cartSnapshot);
  const appliedCreditCents = useWizardStore((s) => s.creditCents);
  const appliedCouponCode = useWizardStore((s) => s.couponCode);
  const appliedCouponKind = useWizardStore((s) => s.couponKind);
  const draftCity = useWizardStore((s) => s.addressDraft.city);
  const draftCityPriceMad = useWizardStore((s) => s.addressDraft.cityDeliveryPriceMad);
  const { freeShipping } = useShippingConfig();
  // Bornes « 19 à 45 MAD » : la livraison chiffrée avant le choix de la ville.
  const deliveryBounds = useDeliveryBounds();
  const setFormContext = useWizardStore((s) => s.setFormContext);
  const setCartSnapshot = useWizardStore((s) => s.setCartSnapshot);
  const goToStep = useWizardStore((s) => s.goToStep);
  const leadId = useWizardStore((s) => s.leadId);
  const upsellSelection = useWizardStore((s) => s.upsell);
  const clearUpsell = useWizardStore((s) => s.clearUpsell);
  // Panier du récapitulatif : serveur d'abord (pas de clignotement pendant
  // l'hydratation), puis le 2e kit s'il est coché (AR15). Sans 2e kit, ou
  // sans upsell servi : le panier reçu, par identité.
  const cartForRecap = useComposedCart(initialCart ?? storedCart ?? null);
  // Le même panier au prix « sans code promo » : sert au seul prix barré du
  // récapitulatif, et seulement quand un 2e kit est compté.
  const recapWithoutCode = useComposedCart(initialCart ?? storedCart ?? null, {
    promoCodeApplied: false,
  });
  const recapHasUpsell = !!cartForRecap?.items.some((item) => item.kind === 'upsell');

  // Snycro formContext une fois hydraté. Si la persisted version diffère
  // (ex. user a changé d'A/B variant), on overrides — la source de vérité
  // est ce qui est passé en props par le serveur.
  // `language` est inclus dans le dirty-check : la route (`/ar`, `/en`, `/fr`)
  // est la SOURCE DE VÉRITÉ de la langue. Sans cela, un `formContext` persisté
  // d'une visite FR antérieure (mêmes formId/mode/variant) masquait la langue
  // de la route et le wizard restait en français sur /ar. Layout effect →
  // commit avant paint, donc pas de flash FR transitoire.
  useIsomorphicLayoutEffect(() => {
    if (!hydrated) return;
    if (shouldSyncFormContext(storedFormContext, formContext)) {
      setFormContext(formContext);
    }
  }, [hydrated, storedFormContext, formContext, setFormContext]);

  // Upsell — la sélection vit à part du panier (store v4) : rien ne l'écrase
  // ici. Elle est effacée quand elle ne correspond plus à ce que la page sert
  // (service coupé, autre expérience, bras ou offre retirés), ou quand le
  // panier du serveur ne porte plus le même produit. Même expérience, même
  // bras, même offre : la coche est gardée (retour sur la page, passage de la
  // page au panneau). Le bras, lui, est reposé par le tirage du serveur (AR01).
  useEffect(() => {
    if (!hydrated || !upsellSelection) return;
    const target = resolveUpsellTarget(upsell, upsellSelection, UPSELL_PLACEMENT);
    const productChanged =
      !!initialCart &&
      !!storedCart &&
      mainSkuSignature(storedCart) !== mainSkuSignature(initialCart);
    const incoming =
      target && upsell && !productChanged
        ? {
            experimentId: upsell.experimentId,
            armId: target.arm.armId,
            offerId: target.offer.offerId,
          }
        : null;
    if (shouldResetUpsellSelection(upsellSelection, incoming)) clearUpsell();
  }, [hydrated, upsell, upsellSelection, initialCart, storedCart, clearUpsell]);

  // Snapshot panier : si fourni en props et différent du persisted, écrase.
  // Le prix unitaire et le devis signé font partie de la comparaison : un
  // panier mémorisé avec un devis expiré ou un ancien prix est remplacé.
  useEffect(() => {
    if (!hydrated) return;
    if (!initialCart) return;
    const stableSign = (snap: CartSnapshot | null) =>
      snap
        ? `${snap.totalCents}:${snap.items.length}:${snap.items
            .map((i) => `${i.sku}~${i.unitPriceCents}~${i.priceQuote ?? ''}`)
            .join('|')}`
        : '';
    if (stableSign(storedCart) !== stableSign(initialCart)) {
      setCartSnapshot(initialCart);
    }
  }, [hydrated, initialCart, storedCart, setCartSnapshot]);

  // Si l'étape persistée n'est plus dans `steps` (config a changé), reset
  // vers la première.
  useEffect(() => {
    if (!hydrated) return;
    if (!steps.includes(currentStep)) goToStep(steps[0] ?? 'lead');
  }, [hydrated, currentStep, steps, goToStep]);

  // Garde initiale (one-shot) : aligne l'étape persistée avec la première
  // étape déclarée par la config Mode A/B. Cas concret : Mode B (commander)
  // dont `steps[0]='cart_review'` mais le store global a `INITIAL.currentStep='lead'`.
  // Sans cette garde, un nouvel utilisateur Mode B sauterait cart_review.
  // Elle ne fire qu'une seule fois (au premier hydrated=true) pour ne pas
  // empêcher la navigation user-initiée vers les steps suivants.
  const didInitStepRef = useRef(false);
  useEffect(() => {
    if (!hydrated) return;
    if (didInitStepRef.current) return;
    didInitStepRef.current = true;
    if (leadId) return; // Si déjà progressé, on respecte l'état persisté.
    const firstStep = steps[0];
    if (!firstStep) return;
    if (currentStep !== firstStep && steps.indexOf(currentStep) > 0) {
      goToStep(firstStep);
    }
  }, [hydrated, leadId, currentStep, steps, goToStep]);

  // Garde permanente : empêche de naviguer vers `address`/`thank_you` sans
  // lead créé. Indispensable au cas où l'utilisateur manipule le state
  // (DevTools, query param, etc.) ou si le lead a été invalidé côté serveur.
  // CHA-231 : `payment` ne fait plus partie du parcours UI mais on conserve
  // la garde par sécurité si un state legacy persisté pointait encore vers
  // cette étape.
  useEffect(() => {
    if (!hydrated) return;
    if (
      !leadId &&
      (currentStep === 'address' ||
        currentStep === 'payment' ||
        currentStep === 'thank_you')
    ) {
      goToStep('lead');
    }
  }, [hydrated, leadId, currentStep, goToStep]);

  const addressV2 = formContext.step2Variant === 'v2';
  const compactAddress = addressV2 && currentStep === 'address';

  const stepView = useMemo(() => {
    switch (currentStep) {
      case 'cart_review':
        return <CartReviewStep />;
      case 'lead':
        return <LeadCaptureStep cta={copy?.ctaLead} title={copy?.title} />;
      case 'address':
        return addressV2 ? <AddressStepV2 /> : <AddressStep cta={copy?.ctaAddress} />;
      case 'thank_you':
        return (
          <ThankYouStep
            title={copy?.thankYouTitle}
            subtitle={copy?.thankYouSubtitle}
          />
        );
      // CHA-231 : `payment` n'est plus un step UI. Si un state persisté legacy
      // pointe encore vers 'payment', on tombe ici et on bascule en lead via
      // la garde plus haut. `StepUnavailable` reste un fallback robuste.
      case 'payment':
      default:
        return <StepUnavailable name={currentStep} />;
    }
  }, [currentStep, copy, addressV2]);

  if (!hydrated) return <HydrationFallback language={formContext.language} />;

  // Debug-only — utile en dev pour vérifier que le state est synced.
  if (process.env.NODE_ENV !== 'production') {
    // eslint-disable-next-line no-console
    if (typeof window !== 'undefined') {
      (window as unknown as { __wizardState?: unknown }).__wizardState = {
        currentStep,
        leadId,
        canProceedFromLead: selectCanProceedFromLead(useWizardStore.getState()),
      };
    }
  }

  // Kolenda §5 W2 — réassurance temps + indicator enrichi.
  // Features par défaut (W5 admin override viendra plus tard). Les microcopies
  // sont pilotées par le dictionnaire i18n (`t.shell.*`) pour couvrir AR/EN ;
  // les unités de durée restent latines ("60 s").
  const features = DEFAULT_WIZARD_FEATURES;
  const stepTimes = features.timeEstimate
    ? {
        lead: t.shell.timeEstimateLead,
        thank_you: t.shell.timeEstimateThankYou,
      }
    : undefined;
  // Libellés des steps de l'indicateur (FR par défaut via dict).
  const stepLabels = {
    cart_review: t.stepIndicator.labelCartReview,
    lead: t.stepIndicator.labelLead,
    address: t.stepIndicator.labelAddress,
    payment: t.stepIndicator.labelPayment,
    thank_you: t.stepIndicator.labelThankYou,
  };

  // Cart à afficher : `cartForRecap`, calculé plus haut (initial des props
  // serveur prioritaire, sinon celui du store hydraté ; 2e kit compris).
  // Livraison payante au tarif de la ville — même règle que le serveur
  // (`shipping-fee.ts`). Avant hydratation ou sans ville : « selon la ville ».
  const recapShippingCents =
    hydrated && (draftCity ?? '').trim()
      ? shippingCentsFromPrice(draftCityPriceMad, freeShipping)
      : freeShipping
        ? 0
        : null;

  return (
    <div className="space-y-6" data-testid="wizard-shell" dir={dir}>
      {/* Kolenda §5 W3 P1 — récap panier permanent en premier enfant.
          Épinglé dans le panneau, dans le flux en page.
          Le `priceCompareAt` est calculé dynamiquement depuis le snapshot
          (cf. KitCommanderSectionBound qui projette `compareAtTotalCents`
          uniquement quand une promo est active). Plus aucun hardcode UI. */}
      {features.cartRecap && cartForRecap && (
        <WizardCartRecap
          cart={cartForRecap}
          pinned={inPanel}
          className={compactAddress ? 'max-sm:hidden' : undefined}
          {...(recapHasUpsell && recapWithoutCode
            ? { withoutCodeTotalCents: recapWithoutCode.totalCents }
            : {})}
          thumbnailSrc={cartRecapThumbnailSrc}
          priceCompareAt={formatCartCompareAt(cartForRecap)}
          ariaLabel={t.cartRecap.ariaLabel}
          packLabel={t.cartRecap.packLabel}
          shippingIncludedLabel={t.cartRecap.shippingIncluded}
          shippingCents={recapShippingCents}
          shippingPendingLabel={
            deliveryBounds
              ? deliveryBounds.minMad === deliveryBounds.maxMad
                ? t.cartRecap.shippingAmount(`${deliveryBounds.minMad} ${t.cartRecap.currency}`)
                : t.cartRecap.shippingRange(
                    String(deliveryBounds.minMad),
                    `${deliveryBounds.maxMad} ${t.cartRecap.currency}`,
                  )
              : t.cartRecap.shippingPending
          }
          shippingAmountLabel={t.cartRecap.shippingAmount}
          currencyLabel={t.cartRecap.currency}
          appliedCreditCents={appliedCreditCents}
          creditLabel={(amount) =>
            appliedCouponKind === 'promo' && appliedCouponCode
              ? t.cartRecap.creditPromo(appliedCouponCode, amount)
              : t.cartRecap.creditLoyalty(amount)
          }
          welcomeCoupon={welcomeCoupon}
          welcomeLabel={t.cartRecap.welcome}
          welcomeLabelShort={t.cartRecap.welcomeShort}
          economyLabel={t.cartRecap.economy}
          forwardCreditLabel={t.cartRecap.forwardCredit}
        />
      )}
      {header}
      {/* V2 : `StepProgressLine` remplace les deux, pour tenir sans défilement. */}
      {features.timeEstimate && !compactAddress && (
        <TimeEstimateBadge label={t.shell.timeEstimateTotal} />
      )}
      {!compactAddress && (
        <WizardStepIndicator
          steps={steps}
          currentStep={currentStep}
          labels={stepLabels}
          timesPerStep={stepTimes}
        />
      )}
      {/* OWBS F05 — indicateur discret de sync dégradée (non bloquant). */}
      <WizardSyncIndicator />
      {/* OWBS F08-S13 — annonce a11y du changement d'étape (flux optimiste
          instantané : sans ça, un lecteur d'écran ne sait pas qu'on a avancé). */}
      <WizardStepAnnouncer label={stepLabels[currentStep]} />
      <Suspense fallback={<HydrationFallback language={formContext.language} />}>
        {stepView}
      </Suspense>
      {footer}
    </div>
  );
}
