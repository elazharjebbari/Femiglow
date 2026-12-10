/**
 * CHA-260 — Builder webhook outbound pour les paniers abandonnés.
 *
 * Déclenché par `cart-abandon-scanner.ts` qui passe en revue les
 * `chat_lead` rows éligibles (cf. runbook §2.3 pour les règles).
 *
 * Dispatch désormais vers les endpoints admin EN PRIORITÉ, puis fallback
 * outbound URL si aucun endpoint admin ne matche.
 */
import type { ChatLeadRow } from '@/lib/chat/db/schema';
import { googleAdsWebhookNote } from '@/lib/checkout/lead-acquisition';

import { dispatchToAllChannels, type DispatchToAllChannelsResult } from '../dispatch-to-all-channels';
import { composeFullName, normalizePhoneForPayload } from '../payload';
import { trafficWebhookFields } from './traffic-fields';

const COUNTRY_LABEL: Record<string, string> = {
  MA: 'Maroc',
  FR: 'France',
  BE: 'Belgique',
  CH: 'Suisse',
  DZ: 'Algérie',
  TN: 'Tunisie',
};

function composeAddress(line1: string | null, line2: string | null): string | undefined {
  const a = (line1 ?? '').trim();
  const b = (line2 ?? '').trim();
  if (!a && !b) return undefined;
  if (!b) return a;
  if (!a) return b;
  return `${a}, ${b}`;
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

export interface CartAbandonWebhookResult {
  status: DispatchToAllChannelsResult['status'];
  attempts: number;
  responseStatus?: number;
  logId?: string;
  lastError?: string;
}

export async function dispatchCartAbandonWebhook(
  lead: ChatLeadRow,
): Promise<CartAbandonWebhookResult> {
  const phone = normalizePhoneForPayload(lead.phoneE164 || lead.phoneRaw, 'MA');
  if (!phone.ok) {
    return {
      status: 'skipped',
      attempts: 0,
      lastError: `invalid-phone:${phone.reason}`,
    };
  }

  const snap = lead.cartSnapshot;
  const items = snap?.items ?? [];
  const productName =
    items.length === 1
      ? items[0]?.name
      : items.length > 1
        ? items.map((i) => i.name).join(' + ')
        : undefined;
  // AR08 — SKU dédoublonnés, comme dans `order.created` : le kit et le 2e kit
  // portent le même SKU, qui ne doit apparaître qu'une fois sur la carte.
  const productSku =
    items.length === 1
      ? items[0]?.sku
      : items.length > 1
        ? [...new Set(items.map((i) => i.sku))].join(', ')
        : undefined;
  const quantity = Math.max(1, items.reduce((acc, it) => acc + (it.quantity ?? 0), 0));
  // Le panier persisté porte le total AVANT remise ; un code promo appliqué
  // par la cliente vit dans `discountCents`. Sans cette soustraction, le CRM
  // (et donc la carte Trello) annonçait 199 MAD pour un panier à 99.
  const discountCents = Math.max(0, Math.round(snap?.discountCents ?? 0));
  const totalPrice =
    typeof snap?.totalCents === 'number'
      ? Math.max(0, Math.round(snap.totalCents) - discountCents) / 100
      : undefined;
  const discountAmount = discountCents > 0 ? discountCents / 100 : undefined;
  const couponCode = snap?.couponCode?.trim().toUpperCase() || undefined;
  const currency = (snap?.currency ?? lead.cartCurrency ?? 'MAD').toUpperCase();

  const countryCode = (lead.shippingCountry ?? 'MA').toUpperCase();
  const countryLabel = COUNTRY_LABEL[countryCode] ?? countryCode;

  const googleAdsNote = googleAdsWebhookNote(lead);
  const noteParts: string[] = ['cart-abandoned'];
  if (googleAdsNote) noteParts.push(googleAdsNote);
  if (lead.shippingNotes) noteParts.push(lead.shippingNotes.trim());
  if (lead.lastTouchedStep) noteParts.push(`step:${lead.lastTouchedStep}`);
  if (couponCode) {
    noteParts.push(
      discountAmount != null
        ? `promo:${couponCode} -${discountAmount} ${currency}`
        : `promo:${couponCode}`,
    );
  }
  // Upsell « 2e kit » (D14) — la cliente avait coché puis est partie. « coché »
  // dit à l'équipe d'appel que c'est une intention, pas une commande. Toujours
  // en dernier ; rien n'est ajouté pour une fiche sans 2e kit.
  const upsellNote = upsellAbandonNote(lead.upsellState, currency);
  if (upsellNote) noteParts.push(upsellNote);

  const result = await dispatchToAllChannels({
    source: 'cart-abandon',
    sourceId: lead.id,
    idempotencyKey: `cart-abandon:${lead.id}`,
    eventName: 'cart.abandoned',
    adminEventNames: ['cart.abandoned'],
    payload: {
      id: `cart-abandon:${lead.id}`,
      full_name: composeFullName(lead.firstName),
      phone: phone.value,
      email: lead.email ?? undefined,
      address: composeAddress(lead.shippingAddressLine1, lead.shippingAddressLine2),
      city: lead.shippingCity ?? undefined,
      country: countryLabel,
      total_price: totalPrice,
      discount_amount: discountAmount,
      coupon_code: couponCode,
      currency,
      quantity,
      product_name: productName,
      product_sku: productSku,
      note: noteParts.join(' | '),
      ...trafficWebhookFields(lead, 'abandon'),
      lead_status: 'abandoned' as const,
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