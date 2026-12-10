import type { ChatLeadRow } from '@/lib/chat/db/schema';
import { googleAdsWebhookNote } from '@/lib/checkout/lead-acquisition';

import { dispatchToAllChannels, type DispatchToAllChannelsResult } from '../dispatch-to-all-channels';
import { composeFullName, normalizePhoneForPayload } from '../payload';
import { trafficWebhookFields } from './traffic-fields';

export interface LeadStep1AbandonWebhookResult {
  status: DispatchToAllChannelsResult['status'];
  attempts: number;
  responseStatus?: number;
  logId?: string;
  lastError?: string;
}

/**
 * Mention d'upsell de la note d'abandon : `upsell:coché +59 MAD` (ou +99 sans
 * code promo — le montant est celui écrit sur la fiche à la coche). Nul quand
 * la case n'est pas cochée ou que l'état de la fiche est illisible.
 */
function upsellAbandonNote(
  state: ChatLeadRow['upsellState'] | undefined,
  currency: string,
): string | null {
  if (!state || state.selected !== true) return null;
  const cents = state.upsellCents;
  if (typeof cents !== 'number' || !Number.isFinite(cents) || cents <= 0) return null;
  return `upsell:coché +${Math.round(cents) / 100} ${currency}`;
}

export async function dispatchLeadStep1AbandonWebhook(
  lead: ChatLeadRow,
): Promise<LeadStep1AbandonWebhookResult> {
  const phone = normalizePhoneForPayload(lead.phoneE164 || lead.phoneRaw, 'MA');
  if (!phone.ok) {
    return { status: 'skipped', attempts: 0, lastError: `invalid-phone:${phone.reason}` };
  }

  const currency = (lead.cartCurrency ?? lead.cartSnapshot?.currency ?? 'MAD').toUpperCase();
  // D14 — quantité lue dans le panier de la fiche (réécrit à chaque coche du
  // 2e kit), même formule que `cart.abandoned`. Sans panier : 1, comme avant.
  const quantity = Math.max(
    1,
    (lead.cartSnapshot?.items ?? []).reduce((acc, it) => acc + (it.quantity ?? 0), 0),
  );

  const result = await dispatchToAllChannels({
    source: 'lead-step1-abandon',
    sourceId: lead.id,
    idempotencyKey: `lead-step1-abandon:${lead.id}`,
    eventName: 'lead.step1_abandoned',
    adminEventNames: ['lead.step1_abandoned'],
    payload: {
      id: `lead-step1-abandon:${lead.id}`,
      full_name: composeFullName(lead.firstName, lead.lastName),
      phone: phone.value,
      ...trafficWebhookFields(lead, 'abandon'),
      email: lead.email ?? undefined,
      // Déjà saisies à l'étape 2, sans l'avoir terminée.
      address: lead.shippingAddressLine1?.trim() || undefined,
      city: lead.shippingCity ?? undefined,
      currency,
      quantity,
      note: [
        'step1-abandoned',
        googleAdsWebhookNote(lead),
        lead.formId ? `form:${lead.formId}` : null,
        // Upsell « 2e kit » (D14) — toujours en dernier ; rien sans 2e kit coché.
        upsellAbandonNote(lead.upsellState, currency),
      ]
        .filter(Boolean)
        .join(' | '),
    },
  });

  return {
    status: result.status,
    attempts: result.attempts,
    responseStatus: result.responseStatus,
    logId: result.logId,
    lastError: result.lastError,
  };
}