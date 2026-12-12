'use client';

/**
 * Étape 2 du wizard, version progressive (test A/B `kit-step2-v2`).
 *
 * Un seul champ à l'arrivée, la ville. L'adresse s'ouvre une fois la ville
 * connue, les frais et le total arrivent avec elle, et le bouton reste à
 * portée de pouce. Conception : docs/checkout-etape2-conversion/03-conception-ux.md.
 *
 * Tout ce qui touche au montant et à l'envoi vit dans `useAddressForm`,
 * partagé avec `AddressStep`.
 */

import {
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from 'react';
import dynamic from 'next/dynamic';
import { flushSync } from 'react-dom';
import { Controller } from 'react-hook-form';

import { useComposedCart } from '@/components/checkout/upsell/use-composed-cart';
import { TextAreaField, TextField } from '@/components/forms/Field';
import { Heading } from '@/components/ui/Heading';
import { Text } from '@/components/ui/Text';
import {
  deriveAddressPhase,
  isAddressCityValid,
  isAddressLineValid,
  type AddressPhase,
} from '@/lib/checkout/address/address-phase';
import { ADDRESS_NOTES_MAX_LENGTH } from '@/lib/checkout/address/address-form-schema';
import { useAddressReveal } from '@/lib/checkout/address/use-address-reveal';
import { useKeyboardFieldSpace } from '@/lib/checkout/address/use-keyboard-field-space';
import type { PublicCity } from '@/lib/checkout/delivery/use-delivery-cities';
import { useWizardTranslation } from '@/lib/checkout/i18n/use-wizard-translation';
import {
  checkoutReferenceCents,
  checkoutTotalCents,
  shippingCentsFromPrice,
} from '@/lib/checkout/shipping-fee';
import { useAppliedCoupon } from '@/lib/checkout/state/use-applied-coupon';
import { useWizardStore } from '@/lib/checkout/state/wizard-store';
import { formatLeadPhoneForDisplay } from '@/lib/checkout/helpers/phone-mask';
import { useShippingConfig } from '@/lib/checkout/use-shipping-config';
import { arriveAtWizardStep, highlightWizardField } from '@/lib/checkout/wizard-arrival';
import { UpsellServedContext, logUpsellClient } from '@/lib/upsell/client';
import { UPSELL_LOG } from '@/lib/upsell/contracts';
import { cn } from '@/lib/utils/cn';

import { ActionBarTotal } from '../ActionBarTotal';
import { AddressCouponDisclosure } from '../AddressCouponDisclosure';
import { ConfirmOrderButton } from '../ConfirmOrderButton';
import { InlineConfirmButton } from '../InlineConfirmButton';
import { LeadAckNotice } from '../LeadAckNotice';
import { StepActionBar } from '../StepActionBar';
import { StepProgressLine } from '../StepProgressLine';
import { StockIndicator } from '../StockIndicator';
import { CityAutocomplete } from '../components/CityAutocomplete';
import { useIsWizardInPanel } from '../wizard-scroll-container';
import { useAddressForm } from './use-address-form';

/**
 * Carte du 2e kit (docs/upsell-duo) — chargée À LA DEMANDE, dans le navigateur
 * seulement, et seulement quand la page sert l'upsell : service coupé ou rien
 * de servi, ni la carte, ni ses gabarits, ni sa feuille de style ne sont
 * demandés. Un chargement qui échoue ne casse pas le formulaire : pas de
 * carte, un journal, et la commande continue (R1).
 */
const UpsellSlot = dynamic(
  () =>
    import('@/components/checkout/upsell/UpsellSlot')
      .then((module) => module.UpsellSlot)
      .catch(() => {
        logUpsellClient('error', UPSELL_LOG.renderFailed, { step: 'load' });
        return () => null;
      }),
  { ssr: false, loading: () => null },
);

const SUGGESTIONS_KEYBOARD_CLOSED = 5;
const SUGGESTIONS_KEYBOARD_OPEN = 3;

const PROGRESS_BY_PHASE: Record<AddressPhase, number> = {
  city: 66,
  address: 80,
  ready: 95,
  submitting: 100,
};

const FIELD_CLASS =
  '!h-12 !bg-creme-warm !px-3 !py-0 placeholder:!text-placeholder scroll-mb-64 scroll-mt-32';

// Les erreurs passent en bleu : le grenat est réservé au bouton de confirmation.
const NOTICE_THEME = { '--color-petale-dark': 'var(--color-notice)' } as CSSProperties;

/** Écran tactile : le clavier va s'ouvrir, la place revient au champ. */
function isCoarsePointer(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches
  );
}

function ValidMark() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden className="text-sauge-dark">
      <path
        d="M3.5 8.5l3 3 6-6.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function AddressStepV2() {
  const headingId = useId();
  const cityId = useId();
  const lineId = useId();
  const notesId = useId();
  const formId = useId();

  const { t, language } = useWizardTranslation();
  const copy = t.addressV2;
  const inPanel = useIsWizardInPanel();

  const goToStep = useWizardStore((s) => s.goToStep);
  // Upsell « 2e kit » (docs/upsell-duo, UPS-046). `serverCart` : le panier du
  // serveur, jamais réécrit. `cart` : le panier de TOUS les totaux de l'étape
  // (AR15) — le même objet tant qu'aucun 2e kit n'est coché, donc rien ne
  // change quand le service est coupé.
  const upsellServed = useContext(UpsellServedContext);
  const serverCart = useWizardStore((s) => s.cartSnapshot);
  const cart = useComposedCart();
  // Le même panier au prix « sans code promo » : sert au seul prix barré du total.
  const cartWithoutCode = useComposedCart(undefined, { promoCodeApplied: false });
  const firstName = useWizardStore((s) => s.leadDraft.firstName).trim();
  const draft = useWizardStore((s) => s.addressDraft);
  const appliedCoupon = useAppliedCoupon({ hydrationSafe: false });
  const isCampaignPromo = appliedCoupon.isPromo && appliedCoupon.hasDiscount;
  const { freeShipping } = useShippingConfig();

  const [cityFocused, setCityFocused] = useState(false);
  const [noteOpen, setNoteOpen] = useState(() => draft.notes.trim().length > 0);
  // Bouton de confirmation dans le formulaire à l'écran : la barre s'efface.
  const [inlineCtaOnScreen, setInlineCtaOnScreen] = useState(false);

  // Accusé de l'étape 1 : affiché seulement s'il dit vrai (fiche partie au
  // serveur, numéro lisible). Docs : docs/kit-etape2-accuse/.
  const ackEnabled = useWizardStore((s) => s.formContext?.step2Ack === true);
  const syncDegraded = useWizardStore((s) => s.syncDegraded);
  const leadPhone = useWizardStore((s) => s.leadDraft.phone);
  const ackPhone = useMemo(() => formatLeadPhoneForDisplay(leadPhone), [leadPhone]);
  const showAck = ackEnabled && !syncDegraded && ackPhone !== null;
  // Une fois replié, il le reste : la mise en page ne rebondit pas.
  const [ackCollapsed, setAckCollapsed] = useState(false);

  const {
    revealed,
    reveal,
    onCityBlur: revealOnCityBlur,
  } = useAddressReveal({
    citySlug: draft.citySlug,
    cityText: draft.city,
    addressDraft: draft.addressLine1,
  });

  const {
    form: {
      register,
      control,
      formState: { errors },
    },
    tracking,
    addressDraft,
    watchedCity,
    watchedLine1,
    cityDisplayValue,
    onCitySelected,
    onCityMatched,
    onCityBlur,
    onLineBlur,
    onNotesBlur,
    onSubmit,
    submitting,
    networkBanner,
  } = useAddressForm({
    validationMode: 'onTouched',
    addressOptional: true,
    onInvalid: reveal,
    isAddressRevealed: () => revealed,
  });

  // Arrivée sur l'étape : le champ à remplir au centre, avec l'accueil qui
  // l'indique. Une image plus tard : la barre d'action doit être mesurable.
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      if (inPanel) highlightWizardField(formRef.current, null);
      else arriveAtWizardStep('form');
    });
    return () => window.cancelAnimationFrame(frame);
  }, [inPanel]);
  useKeyboardFieldSpace(formRef, { inPanel });

  const phase = deriveAddressPhase({
    city: watchedCity,
    addressLine1: watchedLine1,
    addressRevealed: revealed,
    addressOptional: true,
    submitting,
  });

  const focusField = (id: string) => document.getElementById(id)?.focus();

  // Choix dans la liste : le curseur passe à l'adresse dans le même geste,
  // sinon iOS referme le clavier. D'où `flushSync` : le champ doit être actif
  // avant le `focus`.
  const onCityPicked = (city: PublicCity) => {
    onCitySelected(city);
    flushSync(reveal);
    if (!watchedLine1.trim()) focusField(lineId);
  };

  // Le tap fait sortir du champ ville, ce qui peut ouvrir l'adresse et rendre le
  // formulaire prêt avant le `click`. Le geste suit ce que le bouton annonçait
  // quand la cliente l'a touché : « Ajouter mon adresse » ne passe pas commande.
  const pressedPhaseRef = useRef<AddressPhase | null>(null);

  const onCtaClick = (event: MouseEvent<HTMLButtonElement>) => {
    const pressedPhase = pressedPhaseRef.current ?? phase;
    pressedPhaseRef.current = null;
    if (pressedPhase === 'ready') return;
    event.preventDefault();
    if (pressedPhase === 'submitting') return;
    if (pressedPhase === 'city') {
      tracking.trackCtaTapIncomplete('city');
      focusField(cityId);
      return;
    }
    tracking.trackCtaTapIncomplete('addressLine1');
    flushSync(reveal);
    focusField(lineId);
  };

  const openNote = () => {
    setNoteOpen(true);
    tracking.trackNoteOpened();
  };

  // Frais : même règle que le serveur. Ville hors catalogue → tarif par défaut.
  const cityKnown = Boolean(addressDraft.citySlug) || (revealed && !cityFocused && isAddressCityValid(watchedCity));
  const shippingCents = shippingCentsFromPrice(addressDraft.cityDeliveryPriceMad, freeShipping);
  const currency = t.cartRecap.currency;
  const formatAmount = (cents: number) => `${(cents / 100).toFixed(0)} ${currency}`;
  // 2e kit coché : la remise reste plafonnée aux lignes principales (AR06).
  // Sans ligne d'upsell : `undefined`, le plafond est le total du panier, comme avant.
  const creditBaseCents = useMemo(
    () =>
      cart && cart.items.some((item) => item.kind === 'upsell')
        ? cart.items
            .filter((item) => item.kind !== 'upsell')
            .reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0)
        : undefined,
    [cart],
  );
  const totalCents = useMemo(
    () =>
      cart
        ? checkoutTotalCents({
            cartTotalCents: cart.totalCents,
            creditCents: appliedCoupon.creditCents,
            shippingCents,
            creditBaseCents,
          })
        : null,
    [cart, appliedCoupon.creditCents, shippingCents, creditBaseCents],
  );

  const referenceCents = cart
    ? checkoutReferenceCents({
        cartTotalCents: cart.totalCents,
        compareAtTotalCents: cart.compareAtTotalCents,
        creditCents: appliedCoupon.creditCents,
        shippingCents,
        creditBaseCents,
        // 2e kit coché : le prix barré est ce qu'elle paierait sans code (199 + 99 + frais).
        withoutCodeTotalCents:
          creditBaseCents !== undefined && cartWithoutCode ? cartWithoutCode.totalCents : undefined,
      })
    : null;

  const ctaLabels: Record<AddressPhase, string> = {
    city: copy.ctaChooseCity,
    address: copy.ctaAddAddress,
    ready: copy.ctaConfirm,
    submitting: copy.ctaSaving,
  };

  const progressLabel = firstName
    ? phase === 'ready'
      ? copy.progressAlmost(firstName)
      : copy.progress(firstName)
    : copy.progressNoName;

  // Adresse saisie : le bouton de confirmation apparaît dans le formulaire,
  // à côté du champ (la barre fixe paraissait détachée du formulaire).
  const showInlineCta =
    revealed && phase !== 'city' && phase !== 'address' && isAddressLineValid(watchedLine1) && totalCents !== null;

  // Annonce du bouton du formulaire : elle garde la part du 2e kit du moment où
  // le bouton est apparu. Cocher ensuite change le total affiché partout, mais
  // pas ce texte : c'est la carte qui annonce la coche, une seule fois
  // (integration-etape2.md §2, écart n° 4). Sans 2e kit : le total, comme avant.
  const upsellShareCents =
    totalCents !== null && cart !== null && serverCart !== null && cart !== serverCart
      ? totalCents -
        checkoutTotalCents({
          cartTotalCents: serverCart.totalCents,
          creditCents: appliedCoupon.creditCents,
          shippingCents,
        })
      : 0;
  const announcedUpsellShareRef = useRef<number | null>(null);
  if (!showInlineCta) announcedUpsellShareRef.current = null;
  else if (announcedUpsellShareRef.current === null) announcedUpsellShareRef.current = upsellShareCents;
  const announcedTotalCents =
    totalCents === null
      ? null
      : totalCents - upsellShareCents + (announcedUpsellShareRef.current ?? 0);

  const ackExpanded = showAck && !ackCollapsed && !revealed && watchedCity.trim() === '';
  useEffect(() => {
    if (showAck && !ackExpanded) setAckCollapsed(true);
  }, [showAck, ackExpanded]);

  const lineField = register('addressLine1', { onBlur: onLineBlur });
  const primaryVariantId = cart?.items[0]?.variantId;

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-4"
      style={NOTICE_THEME}
      data-testid="wizard-step-address"
      data-variant="v2"
      data-phase={phase}
      data-ack={showAck}
    >
      <StepProgressLine
        label={progressLabel}
        percent={PROGRESS_BY_PHASE[phase]}
        onBack={() => goToStep('lead')}
        backDisabled={submitting}
      />

      {showAck && ackPhone && (
        <LeadAckNotice
          title={firstName ? copy.ackTitle(firstName) : copy.ackTitleNoName}
          body={copy.ackBody(ackPhone)}
          compactLabel={copy.ackCompact(ackPhone)}
          phone={ackPhone}
          expanded={ackExpanded}
        />
      )}

      {/* Le titre cède sa place aux champs, mais reste pour les lecteurs d'écran. */}
      <header className={cn('space-y-1', revealed && 'sr-only')}>
        <Heading as="h2" size="md" id={headingId} italic="always">
          {copy.title}
        </Heading>
        <Text size="small" tone="secondary">
          {/* La raison de donner sa ville se lit à l'arrivée ; ensuite, la place revient au champ. */}
          {ackExpanded ? copy.subtitleAck : copy.subtitle}
        </Text>
      </header>

      {primaryVariantId && <StockIndicator variantId={primaryVariantId} hideInStock />}

      <form ref={formRef} id={formId} onSubmit={onSubmit} noValidate className="space-y-3">
        <Controller
          control={control}
          name="city"
          render={({ field }) => (
            <CityAutocomplete
              id={cityId}
              label={copy.cityLabel}
              placeholder={copy.cityPlaceholder}
              popularCitiesLabel={t.address.cityPopularLabel}
              searchingLabel={t.address.citySearching}
              freeDeliveryLabel={t.address.cityFreeDelivery}
              freeShippingLabel={t.shipping.freeBadgeLabel}
              required
              error={errors.city?.message}
              value={field.value ?? ''}
              displayValue={cityDisplayValue}
              language={language}
              onChange={field.onChange}
              onFocus={() => {
                setCityFocused(true);
                if (isCoarsePointer()) setAckCollapsed(true);
                tracking.trackCityFocus();
              }}
              onBlur={() => {
                setCityFocused(false);
                field.onBlur();
                onCityBlur();
                revealOnCityBlur(field.value ?? '');
              }}
              onCitySelected={onCityPicked}
              onExactMatch={onCityMatched}
              testId="wizard-address-city"
              compact
              limit={SUGGESTIONS_KEYBOARD_CLOSED}
              compactLimit={SUGGESTIONS_KEYBOARD_OPEN}
              keepFocusOnCommit={false}
              className={FIELD_CLASS}
              inputAdornment={addressDraft.citySlug ? <ValidMark /> : undefined}
            />
          )}
        />

        {cityKnown && (
          <p
            role="status"
            data-testid="wizard-shipping-notice"
            className="flex items-baseline justify-between gap-3 text-[13px] text-encre-soft"
          >
            <span>
              {addressDraft.cityDeliveryEta
                ? copy.deliveryLine(addressDraft.cityDeliveryEta)
                : copy.deliveryUnknown}
            </span>
            <span dir="ltr" className="shrink-0 font-medium tabular-nums text-encre">
              {shippingCents === 0 ? copy.deliveryFree : formatAmount(shippingCents)}
            </span>
          </p>
        )}

        {/* Toujours monté : le focus doit pouvoir arriver dans le geste. */}
        <div
          data-testid="wizard-address-reveal"
          data-revealed={revealed}
          className={cn(
            'grid transition-[grid-template-rows,opacity] duration-[240ms] ease-out motion-reduce:transition-none',
            revealed ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
          )}
          {...(revealed ? {} : { inert: '' as unknown as boolean, 'aria-hidden': true })}
        >
          <div className="min-h-0 overflow-hidden">
            <TextField
              id={lineId}
              label={copy.addressLabel}
              placeholder={copy.addressPlaceholder}
              autoComplete="shipping street-address"
              enterKeyHint="done"
              error={errors.addressLine1?.message}
              inputAdornment={isAddressLineValid(watchedLine1) ? <ValidMark /> : undefined}
              className={FIELD_CLASS}
              data-testid="wizard-address-line1"
              onFocus={tracking.trackLineFocus}
              {...lineField}
            />
          </div>
        </div>

        {/* Upsell « 2e kit » : sous le bloc adresse, au-dessus du bouton. La
          carte s'ouvre dès que la ville est connue (règle A4) et se fige
          pendant l'envoi. Rien n'est monté ni chargé quand la page ne sert pas l'upsell.
          La case n'a pas de `name` et n'entre pas dans react-hook-form. */}
        {upsellServed !== null && (
          <UpsellSlot placement="step2_inline" open={cityKnown} disabled={submitting} />
        )}

        {/* Le bouton apparaît sans changement de focus : on l'annonce. La
          région existe toujours, seul son texte change. */}
        <span className="sr-only lg:hidden" aria-live="polite">
          {showInlineCta && announcedTotalCents !== null
            ? `${copy.inlineCtaTitle}. ${copy.inlineCtaSub(formatAmount(announcedTotalCents))}`
            : ''}
        </span>
        {showInlineCta && totalCents !== null && (
          <div className="pt-1 lg:hidden">
            <InlineConfirmButton
              title={copy.inlineCtaTitle}
              subtitle={copy.inlineCtaSub(formatAmount(totalCents))}
              submitting={submitting}
              savingLabel={copy.ctaSaving}
              onVisibleChange={setInlineCtaOnScreen}
            />
          </div>
        )}

        {revealed && (
          <div className="space-y-2 pt-1">
            {noteOpen ? (
              <TextAreaField
                id={notesId}
                label={t.address.notesLabel}
                rows={2}
                maxLength={ADDRESS_NOTES_MAX_LENGTH}
                placeholder={copy.notePlaceholder}
                error={errors.notes?.message}
                className={cn('!bg-creme-warm !px-3 placeholder:!text-placeholder', 'scroll-mb-64')}
                {...register('notes', { onBlur: onNotesBlur })}
              />
            ) : (
              <button
                type="button"
                onClick={openNote}
                data-testid="wizard-add-note"
                className="-my-2 block py-2 text-sm text-encre-soft underline decoration-encre/25 underline-offset-4"
              >
                {copy.addNote}
              </button>
            )}
            {!isCampaignPromo && <AddressCouponDisclosure />}
          </div>
        )}

        {networkBanner && (
          <div
            role="alert"
            className="rounded bg-notice-soft p-3 text-sm text-notice"
            data-testid="wizard-address-error"
          >
            {networkBanner}
          </div>
        )}
      </form>

      <StepActionBar
        hideWithKeyboard={phase === 'city'}
        suppressed={showInlineCta && inlineCtaOnScreen}
      >
        {({ keyboardOpen }) => (
          <>
            {cityKnown && totalCents !== null && (
              <ActionBarTotal
                totalCents={totalCents}
                referenceCents={referenceCents}
                promoLine={
                  appliedCoupon.hasDiscount && appliedCoupon.code
                    ? copy.promoLine(appliedCoupon.code, formatAmount(appliedCoupon.creditCents))
                    : null
                }
              />
            )}
            <ConfirmOrderButton
              ref={tracking.ctaRef}
              phase={phase}
              label={ctaLabels[phase]}
              formId={formId}
              compact={keyboardOpen}
              onPointerDown={() => {
                pressedPhaseRef.current = phase;
              }}
              onClick={onCtaClick}
            />
            {!keyboardOpen && (
              <p className="text-center text-xs text-encre-soft">{copy.reassurance}</p>
            )}
          </>
        )}
      </StepActionBar>
    </section>
  );
}
