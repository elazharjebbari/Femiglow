'use client';

/**
 * CHA-230 — Step 1 du wizard : capture lead (prénom + téléphone + consent).
 *
 * Design :
 *   - Voix FemiGlow : sobre, mesurée, jamais oppressante.
 *   - Champs minimaux — on demande UNIQUEMENT ce qui est nécessaire à la
 *     finalisation (l'email vient au step 4 en opt-in).
 *   - Validation client (React Hook Form + Zod) miroir du serveur, avec
 *     traduction française des erreurs.
 *   - États : idle / submitting / error. Le success est implicite (le shell
 *     route vers Step 2).
 *
 * Tracking :
 *   - À l'affichage : émet `begin_checkout` (signal de tunnel ouvert).
 *   - Au submit : `useLeadCaptureMutation` émet `lead_capture` (conversion).
 *
 * A11y :
 *   - Le bouton est désactivé tant que les champs ne sont pas valides
 *     (pas de "soumettre puis voir des erreurs partout").
 *   - Les erreurs sont annoncées via `role="alert"` et liées via
 *     `aria-describedby`.
 *   - L'autocomplete navigateur est activé (`given-name`, `tel`).
 */

import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useId, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import Link from 'next/link';
import { z } from 'zod';

import { Button } from '@/components/ui/Button';
import { Heading } from '@/components/ui/Heading';
import { Text } from '@/components/ui/Text';
import { TextField } from '@/components/forms/Field';
import { PhoneMaskInput } from '@/components/checkout/wizard/PhoneMaskInput';
import { WizardCheckmark } from '@/components/checkout/wizard/WizardCheckmark';
import { ResumeBanner } from '@/components/checkout/wizard/ResumeBanner';
import { parsePhoneInput, phoneIssue } from '@/lib/checkout/helpers/phone-mask';
import { phoneMaroc9DigitsSchema } from '@/lib/checkout/schemas/common';
import {
  DEFAULT_CONSENT_VERSION,
  useWizardStore,
} from '@/lib/checkout/state/wizard-store';
import { useLeadCaptureMutation } from '@/lib/checkout/state/use-wizard-mutations';
import { DEFAULT_WIZARD_FEATURES } from '@/lib/checkout/copy/wizard-copy';
import { useWizardTranslation } from '@/lib/checkout/i18n/use-wizard-translation';
import type { WizardContext } from '@/lib/tracking/checkout-events';
import { useCheckoutIntentTrigger } from '@/lib/tracking/use-checkout-intent';
import { useFormTracking } from '@/lib/tracking/use-form-tracking';

// ─────────────────────────────────────────────────────────────────────────────
// Schema validation client
// ─────────────────────────────────────────────────────────────────────────────

const leadCaptureFormSchema = z.object({
  firstName: z
    .string()
    .trim()
    .min(2, 'Votre prénom (au moins 2 caractères).')
    .max(60, 'Prénom trop long.'),
  /**
   * Phone — on accepte tous les formats raw côté UI, autofill compris (cf.
   * `parsePhoneInput`). `phoneIssue` refuse avec un code traduit au rendu (étranger,
   * incomplet, invalide) ; le `.transform` normalise en 9 chiffres avant envoi
   * serveur (validation finale par phoneMaroc9DigitsSchema).
   */
  phone: z
    .string()
    .trim()
    .superRefine((raw, ctx) => {
      // Codes traduits au rendu (phoneErrorMessage) : le schéma ne connaît pas la langue.
      const problem = phoneIssue(raw);
      if (problem) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: problem.issue === 'foreign' ? `phone.foreign:${problem.countryCode ?? ''}` : `phone.${problem.issue}`,
        });
      }
    })
    .transform((raw) => {
      const local = parsePhoneInput(raw).value;
      return /^0[5-7]\d{8}$/u.test(local) ? local.slice(1) : local;
    })
    .pipe(phoneMaroc9DigitsSchema),
  consent: z.literal(true, {
    errorMap: () => ({ message: 'Acceptation requise pour continuer.' }),
  }),
  /** Honeypot — doit rester vide. */
  website: z.string().max(0).optional(),
});

type LeadCaptureFormValues = z.input<typeof leadCaptureFormSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Props
// ─────────────────────────────────────────────────────────────────────────────

interface LeadCaptureStepProps {
  cta?: string;
  title?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

export function LeadCaptureStep({ cta, title }: LeadCaptureStepProps) {
  const { t, dir } = useWizardTranslation();
  const firstNameId = useId();
  const phoneId = useId();
  const consentId = useId();
  const honeypotId = useId();

  const formContext = useWizardStore((s) => s.formContext);
  const cartSnapshot = useWizardStore((s) => s.cartSnapshot);
  const leadDraft = useWizardStore((s) => s.leadDraft);
  const mergeLeadDraft = useWizardStore((s) => s.mergeLeadDraft);

  // checkout_intent — fire à la 1ère frappe (≥1 char) dans le premier
  // champ remplie. Idempotent par form_id. Cf. event-mapping.ts pour le
  // routing GA4 begin_checkout / Meta InitiateCheckout / Ads conv.
  const intentCtx: WizardContext | null = formContext
    ? {
        form_id: formContext.formId,
        form_mode: formContext.formMode,
        step_name: 'lead',
        variant_key: formContext.variantKey,
      }
    : null;
  const { handleInputChange: triggerCheckoutIntent } = useCheckoutIntentTrigger({
    ctx: intentCtx ?? {
      form_id: 'wizard',
      form_mode: 'wizard_embed',
      step_name: 'lead',
      variant_key: null,
    },
    value: cartSnapshot ? cartSnapshot.totalCents / 100 : undefined,
    items: (cartSnapshot?.items ?? []).map((it) => ({
      item_id: it.sku,
      item_name: it.name,
      price: it.unitPriceCents / 100,
      quantity: it.quantity,
    })),
  });

  const {
    register,
    handleSubmit,
    watch,
    setError,
    formState: { errors, isValid, touchedFields, isSubmitted },
  } = useForm<LeadCaptureFormValues>({
    resolver: zodResolver(leadCaptureFormSchema),
    mode: 'onChange',
    defaultValues: {
      firstName: leadDraft.firstName ?? '',
      phone: leadDraft.phone ?? '',
      // RHF refuse `false as true` strict — on bypass volontairement.
      consent: (leadDraft.consent === true ? true : (false as unknown as true)) as true,
      website: '',
    },
  });

  const mutation = useLeadCaptureMutation();

  // `form_start` continue à être émis au 1er focus (engagement signal),
  // mais le client de tracking dedupe désormais sur une fenêtre courte
  // (cf. DEFAULT_REDUNDANCY['form_start']) pour neutraliser les doubles
  // mounts Mode A + Mode B. `checkout_intent` couvre l'intent fort.
  // Kit CRO v2 — le step est remonté quand le wizard passe de la page au
  // panneau de commande (et inversement) : `form_start` reste unique par
  // formulaire et par chargement de page.
  const { handleFieldFocus } = useFormTracking({
    formId: formContext?.formId ?? 'wizard',
    formMode: formContext?.formMode,
    trackAbandon: false,
    startOncePerPageLoad: true,
  });

  // Persiste le draft à chaque change (resume après refresh).
  const watchedFirstName = watch('firstName');
  const watchedPhone = watch('phone');
  const watchedConsent = watch('consent');
  useEffect(() => {
    mergeLeadDraft({
      firstName: typeof watchedFirstName === 'string' ? watchedFirstName : '',
      phone: typeof watchedPhone === 'string' ? watchedPhone : '',
      consent: watchedConsent === true,
      consentVersion: DEFAULT_CONSENT_VERSION,
    });
  }, [watchedFirstName, watchedPhone, watchedConsent, mergeLeadDraft]);

  const onSubmit = handleSubmit(async (values) => {
    // Honeypot — bot ? on accepte silencieusement et on s'arrête.
    if (values.website && values.website.length > 0) return;

    // NB : `begin_checkout` n'est plus émis ici. Le signal d'intent est
    // désormais porté par `checkout_intent` (1ère frappe — cf. plus haut).

    try {
      await mutation.execute({
        firstName: values.firstName,
        // Après transform du schema, `phone` est en 9 chiffres.
        phone: values.phone,
        consent: true,
        consentVersion: DEFAULT_CONSENT_VERSION,
      });
    } catch (err) {
      // L'erreur est déjà dans `mutation.error` — on essaie de mapper
      // sur un champ si possible.
      const code =
        err && typeof err === 'object' && 'code' in err
          ? (err as { code: string }).code
          : null;
      if (code === 'invalid_input') {
        setError('phone', {
          type: 'server',
          message: t.leadStep.errorInvalidField,
        });
      }
      // Sinon : déjà affiché via mutation.error bandeau plus bas.
    }
  });

  const ctaLabel = cta ?? t.leadStep.ctaDefault;
  const heading = title ?? t.leadStep.heading;
  const submitting = mutation.status === 'loading';

  // Erreur réseau ou serveur non-mappée.
  const networkBanner = useMemo(() => {
    if (!mutation.error) return null;
    const e = mutation.error;
    if (e.code === 'invalid_input') return null; // déjà mappé sur les champs
    if (e.code === 'rate_limited')
      return t.leadStep.errorRateLimited;
    if (e.httpStatus === 0)
      return t.leadStep.errorNetwork;
    return e.message || t.leadStep.errorGeneric;
  }, [mutation.error, t.leadStep]);

  // Kolenda §5 W4 — Trust #5 (memory & personalization).
  // ResumeBanner si la cliente a déjà commencé puis a refresh : leadDraft
  // restauré non vide ET pas explicitement dismissed.
  const leadDraftFirstName = useWizardStore((s) => s.leadDraft.firstName);
  const resumeBannerDismissed = useWizardStore(
    (s) => s.resumeBannerDismissed,
  );
  const watchedFirstNameForCheck = watch('firstName');
  const watchedPhoneForCheck = watch('phone');
  const watchedConsentForCheck = watch('consent');
  const firstNameValid =
    !errors.firstName &&
    typeof watchedFirstNameForCheck === 'string' &&
    watchedFirstNameForCheck.trim().length >= 2;
  const phoneValid =
    !errors.phone && typeof watchedPhoneForCheck === 'string' && phoneIssue(watchedPhoneForCheck) === null;
  // Message du téléphone, traduit. « Requis » et « incomplet » n'apparaissent qu'une fois le champ
  // quitté (ou à l'envoi) : pas de reproche pendant qu'elle tape. « Étranger » et « invalide »
  // s'affichent tout de suite, la saisie ne peut pas devenir juste en continuant.
  const phoneErrorCode = errors.phone?.message;
  const phoneErrorText = (() => {
    if (!phoneErrorCode) return undefined;
    if (phoneErrorCode.startsWith('phone.foreign')) return t.leadStep.phoneErrorForeign(phoneErrorCode.split(':')[1] ?? '');
    if (phoneErrorCode === 'phone.invalid') return t.leadStep.phoneErrorInvalid;
    const shownYet = Boolean(touchedFields.phone) || isSubmitted;
    if (phoneErrorCode === 'phone.required') return shownYet ? t.leadStep.phoneErrorRequired : undefined;
    if (phoneErrorCode === 'phone.incomplete') return shownYet ? t.leadStep.phoneErrorIncomplete : undefined;
    return phoneErrorCode;
  })();

  // Affichage ResumeBanner :
  //  - Une valeur a été saisie auparavant (≥ 2 chars dans firstName du draft)
  //  - L'utilisateur n'a pas encore tapé dans le champ live (sinon redondant)
  //  - Pas explicitement dismiss
  //  - Au plus une fois par chargement de page : `ResumeBanner` ne se
  //    réaffiche pas (ni ne ré-émet `wizard_resume_shown`) si elle a déjà été
  //    montrée (`resumeBannerShown`), ex. au remontage du step dans le panneau.
  const shouldShowResumeBanner =
    DEFAULT_WIZARD_FEATURES.resumeBanner &&
    !resumeBannerDismissed &&
    leadDraftFirstName.trim().length >= 2 &&
    (!watchedFirstNameForCheck ||
      watchedFirstNameForCheck.trim().length === 0 ||
      watchedFirstNameForCheck === leadDraftFirstName);

  return (
    <section
      aria-labelledby={`${firstNameId}-heading`}
      className="space-y-7"
      data-testid="wizard-step-lead"
    >
      {shouldShowResumeBanner && (
        <ResumeBanner
          firstName={leadDraftFirstName}
          template={t.resumeBanner.template}
        />
      )}

      <header className="space-y-2">
        <Heading
          as="h2"
          size="md"
          id={`${firstNameId}-heading`}
          italic="always"
        >
          {heading}
          {DEFAULT_WIZARD_FEATURES.fieldCheckmark && (
            <WizardCheckmark
              visible={firstNameValid && phoneValid && watchedConsentForCheck === true}
              className="ms-2"
            />
          )}
        </Heading>
        <Text size="small" tone="secondary">
          {t.leadStep.subtitle}
        </Text>
      </header>

      <form onSubmit={onSubmit} noValidate className="space-y-7">
        {/* Honeypot */}
        <div
          aria-hidden="true"
          className="absolute -left-[9999px] h-0 w-0 overflow-hidden"
        >
          <label htmlFor={honeypotId}>{t.leadStep.honeypotLabel}</label>
          <input
            id={honeypotId}
            type="text"
            tabIndex={-1}
            autoComplete="off"
            {...register('website')}
          />
        </div>

        <div className="grid gap-6 sm:grid-cols-2">
          {(() => {
            const firstNameProps = register('firstName');
            const phoneProps = register('phone');
            return (
              <>
                <div className="relative">
                  <TextField
                    id={firstNameId}
                    label={t.leadStep.firstNameLabel}
                    autoComplete="given-name"
                    inputMode="text"
                    required
                    // Le prénom suit la direction de la langue d'affichage : en
                    // AR le champ (placeholder + saisie) s'aligne à droite, au
                    // lieu de `dir="auto"` qui résout LTR sur un champ vide.
                    dir={dir}
                    error={errors.firstName?.message}
                    placeholder={t.leadStep.firstNamePlaceholder}
                    {...firstNameProps}
                    onFocus={handleFieldFocus('firstName')}
                    onChange={(e) => {
                      void firstNameProps.onChange(e);
                      triggerCheckoutIntent('firstName', e.target.value);
                    }}
                  />
                  {DEFAULT_WIZARD_FEATURES.fieldCheckmark && firstNameValid && (
                    <span className="pointer-events-none absolute end-2 top-0 inline-flex">
                      <WizardCheckmark visible />
                    </span>
                  )}
                </div>
                <div className="relative">
                  {DEFAULT_WIZARD_FEATURES.phoneMask ? (
                    <PhoneMaskInput
                      id={phoneId}
                      label={t.leadStep.phoneLabel}
                      required
                      // Le numéro reste toujours LTR (même en AR) : un numéro de
                      // téléphone est une séquence latine qui ne doit jamais être
                      // ré-ordonnée par le contexte RTL. Mais l'ALIGNEMENT du champ
                      // doit suivre la langue : en AR on aligne à droite (comme le
                      // reste du formulaire) tout en gardant l'ordre des chiffres.
                      dir="ltr"
                      className={dir === 'rtl' ? 'text-right' : undefined}
                      placeholder={t.leadStep.phonePlaceholder}
                      hint={t.leadStep.phoneHint}
                      error={phoneErrorText}
                      {...phoneProps}
                      // Champ contrôlé : `register` ne transmet pas la valeur,
                      // un numéro repris du brouillon s'effacerait au rendu.
                      value={typeof watchedPhone === 'string' ? watchedPhone : ''}
                      onFocus={handleFieldFocus('phone')}
                      onChange={(e) => {
                        void phoneProps.onChange(e);
                        triggerCheckoutIntent('phone', e.target.value);
                      }}
                    />
                  ) : (
                    <TextField
                      id={phoneId}
                      label={t.leadStep.phoneLabel}
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      required
                      dir="ltr"
                      className={dir === 'rtl' ? 'text-right' : undefined}
                      placeholder={t.leadStep.phonePlaceholder}
                      hint={t.leadStep.phoneHint}
                      error={phoneErrorText}
                      {...phoneProps}
                      onFocus={handleFieldFocus('phone')}
                      onChange={(e) => {
                        void phoneProps.onChange(e);
                        triggerCheckoutIntent('phone', e.target.value);
                      }}
                    />
                  )}
                  {DEFAULT_WIZARD_FEATURES.fieldCheckmark && phoneValid && (
                    <span className="pointer-events-none absolute end-2 top-0 inline-flex">
                      <WizardCheckmark visible />
                    </span>
                  )}
                </div>
              </>
            );
          })()}
        </div>

        <div className="space-y-3">
          <label className="flex items-start gap-3 text-sm text-encre">
            <input
              id={consentId}
              type="checkbox"
              className="mt-1 h-4 w-4 accent-encre"
              aria-invalid={errors.consent ? 'true' : undefined}
              {...register('consent')}
            />
            <span>
              {/* Kolenda §5 W1 (P10) — formulation opt-in désirable
                  (« Je veux ») au lieu d'opt-in passif (« J'accepte »).
                  Cialdini Commitment principle + Trust #6 (plain language). */}
              {t.leadStep.consentLabel}
              <span className="mt-1 block text-xs text-encre/55">
                {t.leadStep.consentFootnotePrefix}{' '}
                <Link
                  href="/mentions-legales"
                  target="_blank"
                  rel="noreferrer"
                  className="underline decoration-encre/40 underline-offset-4 hover:decoration-encre"
                >
                  {t.leadStep.consentFootnoteLink}
                </Link>
                .
              </span>
            </span>
          </label>
          {errors.consent?.message && (
            <p role="alert" className="text-xs text-petale-dark">
              {errors.consent.message}
            </p>
          )}
        </div>

        {networkBanner && (
          <div
            role="alert"
            className="rounded border border-petale-dark/30 bg-petale-soft/30 p-4 text-sm text-encre"
          >
            {networkBanner}
          </div>
        )}

        <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center sm:justify-between">
          <Button
            type="submit"
            variant="primary"
            size="lg"
            loading={submitting}
            loadingLabel={t.common.processing}
            disabled={!isValid || submitting}
            data-testid="wizard-lead-submit"
            fullWidth
          >
            {ctaLabel}
          </Button>
        </div>
      </form>
    </section>
  );
}
