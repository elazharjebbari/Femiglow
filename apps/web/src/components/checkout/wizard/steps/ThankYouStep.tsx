'use client';

/**
 * CHA-230 / CHA-231 — Step final du wizard : confirmation + opt-in email transactionnel.
 *
 * Évolution CHA-231
 * ─────────────────
 * Le bloc « Rester en contact (newsletter) » est remplacé par « Recevoir la
 * confirmation de commande par email ». La nature du consentement change :
 *   - avant : opt-in marketing (newsletter saisonnière)
 *   - après : opt-in transactionnel (confirmation + suivi)
 *
 * Côté serveur, l'endpoint reste `/api/checkout/order/[id]/email`. La sémantique
 * UX change ; le tracking distingue l'event (`order_confirmation_optin`) plutôt
 * que `newsletter_signup`. La newsletter reste accessible via le footer du site.
 *
 * Design
 * ──────
 * - Message principal court, posé, conforme à la voix FemiGlow.
 * - Référence d'order affichée pour permettre au client de la mentionner.
 * - Bloc opt-in en card creme, isolé visuellement.
 *
 * Comportement
 * ────────────
 * - Submit → PATCH `/order/[id]/email` avec `emailConsent=true`.
 *   Succès → message de confirmation discret avec l'adresse envoyée.
 *   Échec  → bandeau d'erreur, retry possible.
 * - L'email n'est PAS persisté dans le wizardStore (vit le temps du formulaire).
 *
 * A11y
 * ────
 * - `role="status"` sur la confirmation principale (annoncé après navigation).
 * - Form opt-in entièrement labellisé via FieldShell.
 * - Bouton désactivé tant que email + consent ne sont pas valides.
 */

import {
  Fragment,
  useCallback,
  useContext,
  useId,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

import { useComposedCart } from '@/components/checkout/upsell/use-composed-cart';
import { Button } from '@/components/ui/Button';
import { Heading } from '@/components/ui/Heading';
import { useScrollWizardToTop } from '@/components/checkout/wizard/wizard-scroll-container';
import { Text } from '@/components/ui/Text';
import { TextField } from '@/components/forms/Field';
import { useWizardTranslation } from '@/lib/checkout/i18n/use-wizard-translation';
import { emailSchema } from '@/lib/checkout/schemas/common';
import { checkoutTotalCents } from '@/lib/checkout/shipping-fee';
import { useAppliedCoupon } from '@/lib/checkout/state/use-applied-coupon';
import { useOrderEmailConfirmationMutation } from '@/lib/checkout/state/use-wizard-mutations';
import { useWizardStore } from '@/lib/checkout/state/wizard-store';
import { LoyaltyCodeCard } from '@/components/checkout/LoyaltyCodeCard';
import {
  UpsellServedContext,
  getServerUpsellSession,
  getUpsellSession,
  subscribeUpsellSession,
  upsellSessionFor,
} from '@/lib/upsell/client';

// ─────────────────────────────────────────────────────────────────────────────
// Props
// ─────────────────────────────────────────────────────────────────────────────

interface ThankYouStepProps {
  /** Override optionnel du titre (sinon dictionnaire i18n). */
  title?: string;
  /** Override optionnel du sous-titre (sinon dictionnaire i18n). */
  subtitle?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Upsell « 2e kit » — la seule ligne de contenu de commande du remerciement
// ─────────────────────────────────────────────────────────────────────────────

/** Marque la place du montant dans le texte du dictionnaire, le temps de l'isoler. */
const AMOUNT_SLOT = '\u0000';

/**
 * Ligne du remerciement (AR16, AR10), ou `null` — et c'est le cas de toute
 * commande sans 2e kit : le remerciement est alors celui d'avant l'upsell.
 *  - 2e kit commandé : « 2 kits · 158 MAD + livraison ». C'est la RÉPONSE du
 *    serveur à la commande qui dit s'il y a un 2e kit et combien d'unités
 *    (CO-27), pas la case : un doublon d'une commande à un kit, case cochée,
 *    n'affiche rien — et un doublon d'une commande à 2 kits, repassée SANS
 *    cocher (D15), affiche bien « 2 kits » : la commande gardée en porte deux.
 *    Le montant hors livraison : les lignes principales du panier, remise
 *    plafonnée à ces lignes (AR06), plus le montant du 2e kit COMPTÉ PAR LE
 *    SERVEUR (`upsellCents`) — jamais la ligne composée dans le navigateur,
 *    absente quand la case n'est pas cochée. Devise du formulaire (AR12) ;
 *  - 2e kit refusé par le serveur à la commande : « 1 kit. Le 2e n'était plus
 *    disponible. »
 * Aucune offre, aucun bouton ici : l'emplacement `thank_you` est en version 1.1.
 */
function useUpsellThankYouLine(): { kind: 'content' | 'unavailable'; node: ReactNode } | null {
  const { t } = useWizardTranslation();
  const served = useContext(UpsellServedContext);
  const leadId = useWizardStore((s) => s.leadId);
  const cart = useComposedCart();
  const { creditCents } = useAppliedCoupon({ hydrationSafe: false });
  const session = useSyncExternalStore(subscribeUpsellSession, getUpsellSession, getServerUpsellSession);

  if (served === null) return null;
  const visit = upsellSessionFor(session, leadId);
  if (visit.refusal !== null) {
    return { kind: 'unavailable', node: t.upsell.thankYouUnavailable };
  }
  // Sans réponse du serveur (page rechargée), ou sans 2e kit compté par lui : rien.
  const ordered = visit.order;
  if (!ordered || ordered.upsellCents === null || ordered.upsellCents <= 0) return null;
  if (!cart) return null;

  const mainItems = cart.items.filter((item) => item.kind !== 'upsell');
  // Unités : celles que le serveur a comptées. À défaut (champ absent), celles
  // du panier composé — mais jamais un « 2 kits » deviné sans ligne d'upsell.
  const composedUnits = cart.items.some((item) => item.kind === 'upsell')
    ? cart.items.reduce((sum, item) => sum + item.quantity, 0)
    : null;
  const kits = ordered.itemsCount ?? composedUnits;
  if (kits === null) return null;
  const mainSubtotalCents = mainItems.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
  const totalCents = checkoutTotalCents({
    cartTotalCents: mainSubtotalCents + ordered.upsellCents,
    creditCents,
    shippingCents: 0,
    creditBaseCents: mainSubtotalCents,
  });
  const amount = `${(totalCents / 100).toFixed(0)} ${t.cartRecap.currency}`;
  const [before = '', after = ''] = t.upsell.thankYouContent(kits, AMOUNT_SLOT).split(AMOUNT_SLOT);
  return {
    kind: 'content',
    node: (
      <Fragment>
        {before}
        <bdi dir="ltr" className="tabular-nums">
          {amount}
        </bdi>
        {after}
      </Fragment>
    ),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

export function ThankYouStep({ title, subtitle }: ThankYouStepProps) {
  const emailId = useId();
  const consentId = useId();
  const { t } = useWizardTranslation();

  const orderId = useWizardStore((s) => s.orderId);
  const loyalty = useWizardStore((s) => s.loyalty);
  const isArabic = useWizardStore((s) => s.formContext?.language === 'ar');
  const resetWizard = useWizardStore((s) => s.reset);
  const upsellLine = useUpsellThankYouLine();

  const optIn = useOrderEmailConfirmationMutation();

  // Kit CRO v2 — dans le panneau de commande, la page est verrouillée : on
  // remonte le corps du panneau, sinon la fenêtre (comportement historique).
  const scrollWizardToTop = useScrollWizardToTop();
  const onNewOrder = useCallback(() => {
    resetWizard();
    scrollWizardToTop();
  }, [resetWizard, scrollWizardToTop]);

  const [email, setEmail] = useState('');
  const [consent, setConsent] = useState(false);

  const canSubmit = useMemo(() => {
    if (optIn.status === 'loading' || optIn.status === 'success') return false;
    if (!consent) return false;
    return emailSchema.safeParse(email).success;
  }, [email, consent, optIn.status]);

  const onSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!canSubmit) return;
      try {
        await optIn.execute({ email, emailConsent: true });
      } catch {
        // déjà capturé dans optIn.error
      }
    },
    [canSubmit, email, optIn],
  );

  const errorBanner = useMemo(() => {
    if (!optIn.error) return null;
    const e = optIn.error;
    if (e.code === 'rate_limited') return t.errors.rateLimited;
    if (e.httpStatus === 0) return t.errors.networkOffline;
    return e.message || t.errors.emailGeneric;
  }, [optIn.error, t.errors]);

  const resolvedTitle = title ?? t.thankYou.title;
  const resolvedSubtitle = subtitle ?? t.thankYou.subtitle;

  return (
    <section
      aria-labelledby="wizard-thankyou-heading"
      className="space-y-8"
      data-testid="wizard-step-thankyou"
    >
      <header className="space-y-3" role="status" aria-live="polite">
        <Heading
          as="h2"
          size="lg"
          italic="always"
          id="wizard-thankyou-heading"
        >
          {resolvedTitle}
        </Heading>
        <Text tone="secondary">{resolvedSubtitle}</Text>
        {/* Upsell — dans la zone `role="status"` : lue avec le titre. */}
        {upsellLine && (
          <p
            className="text-sm font-medium leading-[1.6] text-encre"
            data-testid="wizard-thankyou-upsell"
            data-upsell-line={upsellLine.kind}
          >
            {upsellLine.node}
          </p>
        )}
      </header>

      {orderId && (
        <div
          className="rounded border border-encre/15 bg-white p-4 space-y-1"
          data-testid="wizard-thankyou-orderref"
        >
          <Text size="small" tone="secondary">
            {t.thankYou.orderRefLabel}
          </Text>
          <Text size="small" className="font-mono text-encre">
            {orderId}
          </Text>
        </div>
      )}

      {/* Phase 3 — code de fidélité mémorable remis pour la prochaine visite. */}
      {loyalty?.code && (
        <LoyaltyCodeCard
          code={loyalty.code}
          valueCents={loyalty.valueCents}
          activatesAt={loyalty.activatesAt}
          isArabic={isArabic}
        />
      )}

      <div
        className="rounded border border-encre/15 bg-creme p-5 space-y-4"
        data-testid="wizard-thankyou-emailcard"
      >
        <div className="space-y-1">
          <Heading as="h3" size="sm" italic="always">
            {t.thankYou.emailConfirmationTitle}
          </Heading>
          <Text size="small" tone="secondary">
            {t.thankYou.emailConfirmationSubtitle}
          </Text>
        </div>

        {optIn.status === 'success' ? (
          <p
            role="status"
            className="text-sm leading-[1.6] text-encre"
            data-testid="wizard-email-confirmation-success"
          >
            {t.thankYou.success(email)}
          </p>
        ) : (
          <form
            onSubmit={onSubmit}
            noValidate
            className="space-y-4"
            aria-label={t.thankYou.emailConfirmationTitle}
          >
            <TextField
              id={emailId}
              type="email"
              inputMode="email"
              autoComplete="email"
              label={t.thankYou.emailLabel}
              required
              placeholder={t.thankYou.emailPlaceholder}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              data-testid="wizard-email-confirmation-email"
            />

            <label className="flex items-start gap-3 text-xs text-encre/80">
              <input
                id={consentId}
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-encre"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                data-testid="wizard-email-confirmation-consent"
              />
              <span>{t.thankYou.consentLabel}</span>
            </label>

            {errorBanner && (
              <p
                role="alert"
                className="text-xs text-petale-dark"
                data-testid="wizard-email-confirmation-error"
              >
                {errorBanner}
              </p>
            )}

            <Button
              type="submit"
              variant="secondary"
              size="sm"
              loading={optIn.status === 'loading'}
              loadingLabel={t.common.processing}
              disabled={!canSubmit}
              data-testid="wizard-email-confirmation-submit"
            >
              {t.thankYou.ctaSubmit}
            </Button>
          </form>
        )}
      </div>

      <div
        className="border-t border-encre/10 pt-6 flex flex-col gap-2 items-start"
        data-testid="wizard-thankyou-neworder"
      >
        <Text size="small" tone="secondary">
          {t.thankYou.newOrderHint}
        </Text>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onNewOrder}
          data-testid="wizard-thankyou-neworder-cta"
        >
          {t.thankYou.ctaNewOrder}
        </Button>
      </div>
    </section>
  );
}
