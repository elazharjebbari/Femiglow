/**
 * OWBS — Handler d'effet `order_webhook` (adapter vers le webhook sortant
 * existant `dispatchOrderWebhook`).
 *
 * Le worker (P2) invoque ce handler de façon **durable** (survit à un restart),
 * en remplacement du `void dispatchOrderWebhook(...)` fire-and-forget inline.
 * Le lead est re-fetché par `leadId` (payload compact, PII minimale dans l'outbox).
 * Si `dispatchOrderWebhook` lève, l'outbox re-planifie (backoff) ; s'il renvoie
 * un statut (sent/skipped), c'est traité comme `done`.
 *
 * @see docs/checkout-leads-background-2026-06-01 (P5)
 */
import { wizardLeadRepo } from '@/lib/checkout/repos/lead-repo';
import { dispatchOrderWebhook } from '@/lib/webhooks/outbound/sources/from-order';
import type { LeadEffectHandler } from '../handlers';

export interface OrderWebhookEffectPayload {
  orderId: string;
  totalCents: number;
  currency: string;
  /** Promo appliquée à la commande (code + montant remisé en centimes). */
  couponCode?: string | null;
  discountCents?: number;
  items: Array<{
    sku: string;
    name: string;
    quantity: number;
    variantKey: string | null;
    /** Nature de la ligne écrite en base ; absente = ligne principale (messages déjà en file). */
    lineKind?: 'main' | 'upsell' | null;
  }>;
  shippingMode?: 'standard' | 'express' | 'pickup';
  paymentMethod?: 'cod' | 'bank_transfer' | 'card';
  ip?: string | null;
  /**
   * Upsell « 2e kit » (D13) : clé de l'offre et montant facturé, posés par la
   * route d'après les lignes écrites. Absent (message déjà en file, commande
   * sans 2e kit) : la charge utile est celle d'aujourd'hui.
   */
  upsell?: { offerKey: string; cents: number } | null;
}

export const orderWebhookHandler: LeadEffectHandler = async (row) => {
  const p = row.payload as unknown as OrderWebhookEffectPayload;
  const lead = await wizardLeadRepo.getById(row.leadId);
  if (!lead) {
    throw new Error(`order_webhook: lead ${row.leadId} introuvable`);
  }
  await dispatchOrderWebhook({
    order: {
      id: p.orderId,
      totalCents: p.totalCents,
      currency: p.currency,
      couponCode: p.couponCode ?? null,
      discountCents: p.discountCents ?? 0,
    },
    items: p.items,
    lead,
    shippingMode: p.shippingMode,
    paymentMethod: p.paymentMethod,
    ip: p.ip ?? null,
    ...(p.upsell ? { upsell: p.upsell } : {}),
  });
};
