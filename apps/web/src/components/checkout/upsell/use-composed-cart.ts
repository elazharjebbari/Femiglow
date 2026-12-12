/**
 * useComposedCart — LE panier de tous les totaux affichés (AR15) : récapitulatif,
 * barre d'action, bouton du formulaire, remerciement.
 *
 * Même règle que le reste de l'upsell : `composeLiveCart` (`lib/upsell/client`),
 * celle de l'envoi de la commande. Sans 2e kit coché, ou quand la carte ne peut
 * pas être affichée (service coupé, témoin, tirage sans réponse…) : le panier
 * reçu, PAR IDENTITÉ — aucun rendu de plus, aucun écart.
 *
 * Ce fichier existe pour que la coquille, l'étape 2 et le remerciement lisent
 * le panier composé SANS importer la carte : il ne dépend ni de `UpsellSlot`,
 * ni des gabarits, ni de `upsell.css` (un test du graphe d'imports le vérifie).
 * La carte, elle, n'est chargée qu'à la demande, quand la page sert l'upsell.
 */
'use client';

import { useContext, useMemo, useSyncExternalStore } from 'react';

import type { CartSnapshot } from '@/lib/checkout/schemas/common';
import { selectAppliedCoupon } from '@/lib/checkout/state/use-applied-coupon';
import { selectLanguage, useWizardStore, type WizardState } from '@/lib/checkout/state/wizard-store';
import {
  UpsellServedContext,
  composeLiveCart,
  getServerUpsellSession,
  getUpsellSession,
  subscribeUpsellSession,
  upsellSessionFor,
} from '@/lib/upsell/client';

/** Un code PROMO valide est appliqué (saisi, ou venu du lien). Un crédit de fidélité ne compte pas (AR28, AR31). */
function selectPromoCodeApplied(state: WizardState): boolean {
  const coupon = selectAppliedCoupon(state);
  return coupon.hasDiscount && coupon.isPromo;
}

export interface UseComposedCartOptions {
  /**
   * Force le cas de prix du 2e kit, au lieu du code réellement appliqué.
   * `false` : le panier « sans code promo », pour le prix barré du total (ce
   * que la cliente paierait sans son code). Jamais pour un montant à payer.
   */
  promoCodeApplied?: boolean;
}

/**
 * `base` omis : le panier du store. Rend `base` par identité quand il n'y a
 * rien à composer.
 */
export function useComposedCart(
  base?: CartSnapshot | null,
  options: UseComposedCartOptions = {},
): CartSnapshot | null {
  const served = useContext(UpsellServedContext);
  const stored = useWizardStore((state) => state.cartSnapshot);
  const selection = useWizardStore((state) => state.upsell);
  const leadId = useWizardStore((state) => state.leadId);
  const language = useWizardStore(selectLanguage);
  const livePromoCodeApplied = useWizardStore(selectPromoCodeApplied);
  const current = useSyncExternalStore(subscribeUpsellSession, getUpsellSession, getServerUpsellSession);
  const session = upsellSessionFor(current, leadId);
  const cart = base === undefined ? stored : base;
  const promoCodeApplied = options.promoCodeApplied ?? livePromoCodeApplied;

  const composed = useMemo(
    () => composeLiveCart({ base: cart, served, selection, leadId, language, session, promoCodeApplied }),
    [cart, served, selection, leadId, language, session, promoCodeApplied],
  );
  return composed === null ? cart : composed.cart;
}
