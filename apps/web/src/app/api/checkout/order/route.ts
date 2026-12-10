/**
 * CHA-230 / CHA-231 — POST /api/checkout/order
 *
 * Finalise une commande issue du wizard. Pré-requis :
 *   - chat_lead existe ET a `address_completed_at`.
 *   - `payment_selected_at` est désormais OPTIONNEL côté UI (CHA-231 a
 *     supprimé le step paiement) — si absent et que la payload contient un
 *     `paymentMethod` valide, le serveur appelle automatiquement
 *     `wizardLeadRepo.patchPayment(...)` AVANT la création d'order pour
 *     respecter l'invariant historique sans casser l'analytics funnel.
 *
 * Flux serveur :
 *   1. Re-valide les prix (product_variants par SKU)
 *   2. Réserve le stock (CAS atomique, rollback si échec)
 *   3. Crée la row `orders` + `order_items`
 *   4. Marque le `chat_lead` comme purchased (purchased_at)
 *
 * Idempotent (scope=order_create).
 *
 * Note : la route existante `/api/checkout` (legacy POST sans wizard)
 * reste opérationnelle — on l'expose ici sur un sous-path dédié pour ne
 * pas casser les intégrations existantes.
 */
import { type NextRequest, NextResponse } from 'next/server';

import { logger } from '@/lib/logging/logger';
import { withIdempotency } from '@/lib/checkout/api/idempotency-middleware';
import { errorResponse, mapError, zodErrorResponse } from '@/lib/checkout/api/response';
import { wizardLeadRepo } from '@/lib/checkout/repos/lead-repo';
import {
  PriceMismatchError,
  StockInsufficientError,
  UnknownSkuError,
  UpsellInvalidInputError,
  UpsellUnavailableError,
  orderRepo,
} from '@/lib/checkout/repos/order-repo';
import { CHECKOUT_ORDER_UPSELL_LOG, UPSELL_ERROR_CODES } from '@/lib/upsell/contracts';
import { createOrderInputSchema } from '@/lib/checkout/schemas/order';
import { dispatchOrderWebhook } from '@/lib/webhooks/outbound/sources/from-order';
import { sendTransactional } from '@/lib/mail/send';
import { recordOrderPlaced } from '@/lib/user-events/bridges/server-actions';
import { env } from '@/lib/env';
import { leadOutboxRepo } from '@/lib/leads/outbox/lead-outbox-repo';
import { checkoutRateLimit } from '@/lib/checkout/api/rate-limit-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Délai pendant lequel le même panier du même numéro est un doublon. */
const DUPLICATE_ORDER_WINDOW_MS = 30 * 60 * 1000;

/** Journal d'un total refusé quand la demande portait un 2e kit (07-prix-commande/erreurs.csv). */
const PRICE_MISMATCH_LOG = 'checkout.order.price_mismatch';

/**
 * Lien de mesure de l'upsell (D06) : la commande est rattachée à l'affectation
 * de la fiche, témoin compris — c'est ce qui donne le taux de commande et le
 * revenu par bras. Après la commande, jamais bloquant : un échec est journalisé
 * (`checkout.order.upsell_link_failed`) et rattrapé par la requête R8.
 * Coupe-circuit d'abord : variable, puis interrupteur de l'admin.
 */
async function linkOrderToUpsellAssignment(
  leadId: string,
  order: { id: string; totalCents: number; shippingCents?: number | null; upsellCents?: number | null },
): Promise<void> {
  try {
    const { isUpsellEnvOn } = await import('@/lib/upsell/config');
    if (!isUpsellEnvOn()) return;
    const { upsellSettingsRepo } = await import('@/lib/upsell/db/repos/settings');
    if (!(await upsellSettingsRepo.isEnabled())) return;
    const { upsellAssignmentsRepo } = await import('@/lib/upsell/db/repos/assignments');
    const assignments = await upsellAssignmentsRepo.listByLead(leadId);
    const now = new Date();
    for (const assignment of assignments) {
      if (assignment.orderId) continue;
      await upsellAssignmentsRepo.linkOrder(leadId, assignment.experimentId, {
        orderId: order.id,
        // Hors livraison, remise déduite, 2e kit compris.
        orderNetCents: Math.max(0, order.totalCents - (order.shippingCents ?? 0)),
        upsellCents: order.upsellCents ?? 0,
        now,
      });
    }
  } catch (err) {
    logger.error(CHECKOUT_ORDER_UPSELL_LOG.linkFailed, { orderId: order.id, leadId, error: String(err) });
  }
}

export async function POST(req: NextRequest): Promise<Response> {
  const limited = await checkoutRateLimit(req, 'order_create');
  if (limited) return limited;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse('invalid_json', 'JSON invalide.');
  }

  const parsed = createOrderInputSchema.safeParse(body);
  if (!parsed.success) return zodErrorResponse(parsed.error);
  const input = parsed.data;
  // Upsell « 2e kit » : la demande en parle-t-elle ? Une demande d'aujourd'hui
  // (ni ligne `kind: 'upsell'`, ni champ `upsell`) reçoit la réponse d'aujourd'hui.
  const upsellRequested = input.items.some((it) => it.kind === 'upsell');
  const upsellInRequest = upsellRequested || input.upsell !== undefined;

  try {
    let lead = await wizardLeadRepo.getById(input.leadId);
    if (!lead) return errorResponse('not_found', 'Lead introuvable.');
    if (!lead.addressCompletedAt) {
      return errorResponse('invalid_state', 'Adresse non finalisée.');
    }
    // CHA-231 — tolérance : si le step paiement UI a été shorté, on aligne
    // automatiquement le lead avec la méthode payload (cod par défaut côté
    // wizard). Préserve l'invariant `payment_selected_at NOT NULL` sans
    // imposer un PATCH explicite au client.
    if (!lead.paymentSelectedAt) {
      const patched = await wizardLeadRepo.patchPayment(lead.id, {
        paymentMethod: input.paymentMethod,
      });
      if (!patched || !patched.paymentSelectedAt) {
        return errorResponse('invalid_state', 'Paiement non sélectionné.');
      }
      lead = patched;
      logger.info('checkout.order.payment_auto_selected', {
        leadId: lead.id,
        paymentMethod: input.paymentMethod,
      });
    }

    // Une cliente qui repasse le même panier juste après sa commande reçoit la
    // confirmation de la première, sans seconde commande. Une panne ici ne doit
    // jamais empêcher de commander.
    const duplicate = await orderRepo
      .findRecentDuplicate({
        phoneE164: lead.phoneE164,
        items: input.items,
        since: new Date(Date.now() - DUPLICATE_ORDER_WINDOW_MS),
      })
      .catch((err: unknown) => {
        logger.error('checkout.order.duplicate_check_failed', { error: String(err) });
        return null;
      });
    if (duplicate) {
      await wizardLeadRepo.markPurchased(lead.id);
      const duplicateUpsellCents = duplicate.upsellCents ?? 0;
      const duplicateWithUpsell = upsellInRequest || duplicateUpsellCents > 0;
      logger.warn('checkout.order.duplicate_ignored', {
        orderId: duplicate.id,
        leadId: lead.id,
        // Seule trace d'un 2e kit demandé et non ajouté (à proposer à l'appel).
        ...(duplicateWithUpsell ? { upsellRequested, upsellInOrder: duplicateUpsellCents } : {}),
      });
      return NextResponse.json(
        {
          orderId: duplicate.id,
          status: input.paymentMethod === 'cod' ? 'pending_confirmation' : 'created',
          totalCents: duplicate.totalCents,
          currency: duplicate.currency,
          couponCode: duplicate.couponCode ?? null,
          discountCents: duplicate.discountCents ?? 0,
          // La réponse dit ce que la commande EXISTANTE contient (AR16).
          ...(duplicateWithUpsell
            ? { upsellCents: duplicateUpsellCents, itemsCount: Math.max(1, duplicate.itemsCount ?? 1) }
            : {}),
        },
        { status: 200 },
      );
    }

    type OrderResp =
      | {
          orderId: string;
          status: 'created' | 'pending_confirmation';
          totalCents: number;
          currency: string;
          couponCode?: string | null;
          discountCents?: number;
          upsellCents?: number;
          itemsCount?: number;
        }
      | {
          error: {
            code:
              | 'price_mismatch'
              | 'stock_insufficient'
              | 'invalid_input'
              | 'lead_already_purchased'
              | typeof UPSELL_ERROR_CODES.unavailable;
            message: string;
            details: unknown;
          };
        };
    // Contexte coupon reconstruit depuis la requête — mêmes primitives que
    // l'affichage (referer / UA / session) → bucket déterministe → prix
    // facturé == prix affiché. En Phase 1 (holdout=0) le prix est de toute
    // façon indépendant du visiteur.
    const { buildCouponContext } = await import('@/lib/coupons/context');
    const couponContext = buildCouponContext({
      referer: req.headers.get('referer'),
      userAgent: req.headers.get('user-agent'),
      sessionId:
        req.cookies.get('fg_session_id')?.value ?? req.cookies.get('_fbp')?.value ?? null,
    });

    // Lignes écrites en base (nom produit et prix serveur) : c'est elles que
    // le CRM reçoit, pas le texte envoyé par le client.
    let createdItems: Array<{
      sku: string;
      name: string;
      quantity: number;
      lineKind: 'main' | 'upsell';
    }> | null = null;
    // Upsell de la commande écrite (clé de l'offre, montant) : part dans la
    // note du CRM. Nul sans 2e kit.
    let createdUpsell: { offerKey: string; cents: number } | null = null;
    const result = await withIdempotency<OrderResp>({
      request: req,
      scope: 'order_create',
      payload: input,
      execute: async () => {
        // Fiche déjà convertie et pas de doublon récent (traité plus haut) :
        // une seconde commande sur la même fiche mélangerait deux commandes.
        // À l'intérieur d'`execute`, pour qu'un rejeu idempotent d'une
        // commande réussie reste servi tel quel.
        if (lead.purchasedAt) {
          return {
            status: 409,
            body: {
              error: {
                code: 'lead_already_purchased' as const,
                message: 'Cette commande est déjà enregistrée.',
                details: null,
              },
            },
            resourceId: null,
          };
        }
        try {
          const order = await orderRepo.createOrder({
            chatLeadId: lead.id,
            couponContext,
            couponCode: input.couponCode ?? null,
            contact: {
              phoneE164: lead.phoneE164,
              firstName: lead.firstName,
              email: lead.email,
              emailConsent: lead.emailConsent,
            },
            items: input.items,
            upsell: input.upsell ?? null,
            expectedTotalCents: input.expectedTotalCents,
            currency: input.currency,
            paymentMethod: input.paymentMethod,
            shippingMode: input.shippingMode,
            shippingCity: lead.shippingCity ?? null,
            formContext: {
              formId: input.formContext.formId,
              formMode:
                input.formContext.formMode === 'legacy_cart'
                  ? 'legacy_cart'
                  : input.formContext.formMode,
              variantKey: input.formContext.variantKey ?? null,
            },
          });
          await wizardLeadRepo.markPurchased(lead.id);
          await linkOrderToUpsellAssignment(lead.id, order);
          // Défensif : sans lignes renvoyées, repli sur le panier reçu.
          createdItems = Array.isArray(order.items)
            ? order.items.map((it) => ({
                sku: it.sku,
                name: it.name,
                quantity: it.quantity,
                lineKind: it.lineKind === 'upsell' ? ('upsell' as const) : ('main' as const),
              }))
            : null;
          // Montant et unités lus sur les lignes ÉCRITES, pas sur la demande.
          const writtenUpsellCents = (order.items ?? [])
            .filter((it) => it.lineKind === 'upsell')
            .reduce((sum, it) => sum + it.unitPriceCents * it.quantity, 0);
          const writtenUnits = (order.items ?? []).reduce((sum, it) => sum + it.quantity, 0);
          createdUpsell =
            order.upsell && writtenUpsellCents > 0
              ? { offerKey: order.upsell.offerKey, cents: writtenUpsellCents }
              : null;
          return {
            status: 201,
            body: {
              orderId: order.id,
              status:
                input.paymentMethod === 'cod'
                  ? ('pending_confirmation' as const)
                  : ('created' as const),
              totalCents: order.totalCents,
              currency: order.currency,
              couponCode: order.couponCode ?? null,
              discountCents: order.discountCents ?? 0,
              ...(upsellInRequest || writtenUpsellCents > 0
                ? { upsellCents: writtenUpsellCents, itemsCount: Math.max(1, writtenUnits) }
                : {}),
            },
            resourceId: order.id,
          };
        } catch (e) {
          if (e instanceof UpsellUnavailableError) {
            // Le 2e kit seul est refusé : le navigateur le retire et renvoie la
            // commande d'un kit, sans rien demander (AR10). Jamais mémorisé.
            return {
              status: 409,
              body: {
                error: {
                  code: UPSELL_ERROR_CODES.unavailable,
                  message: e.message,
                  details: e.details,
                },
              },
              resourceId: null,
            };
          }
          if (e instanceof UpsellInvalidInputError) {
            return {
              status: 400,
              body: {
                error: {
                  code: 'invalid_input' as const,
                  message: e.message,
                  details: e.details,
                },
              },
              resourceId: null,
            };
          }
          if (e instanceof PriceMismatchError) {
            if (upsellRequested) {
              logger.warn(PRICE_MISMATCH_LOG, {
                leadId: lead.id,
                expected: e.details.expectedTotalCents,
                computed: e.details.computedTotalCents,
                upsellCents: e.details.upsellCents ?? 0,
              });
            }
            return {
              status: 422,
              body: {
                error: {
                  code: 'price_mismatch' as const,
                  message: e.message,
                  details: e.details,
                },
              },
              resourceId: null,
            };
          }
          if (e instanceof StockInsufficientError) {
            return {
              status: 409,
              body: {
                error: {
                  code: 'stock_insufficient' as const,
                  message: e.message,
                  details: e.details,
                },
              },
              resourceId: null,
            };
          }
          if (e instanceof UnknownSkuError) {
            return {
              status: 400,
              body: {
                error: {
                  code: 'invalid_input' as const,
                  message: e.message,
                  details: e.details,
                },
              },
              resourceId: null,
            };
          }
          throw e;
        }
      },
    });
    logger.info('checkout.order.created', {
      orderId: result.resourceId,
      leadId: input.leadId,
      replayed: result.replayed,
    });

    // Phase 2 — converted SAUVETAGE. On lie la conversion à une exposition
    // `rescue` préalable du visiteur (converted ⊆ exposed → taux cohérents
    // treatment vs holdout). Best-effort, idempotent par orderId, jamais
    // bloquant, seulement sur succès non rejoué.
    if (
      result.resourceId &&
      result.body &&
      !('error' in result.body) &&
      !result.replayed &&
      couponContext.visitorKey
    ) {
      try {
        const { getRescueExposureBucket, recordCouponEvent } = await import(
          '@/lib/db/queries/coupon-event-repo'
        );
        const { resolveRescueCoupon } = await import('@/lib/coupons/engine');
        const bucket = await getRescueExposureBucket(couponContext.visitorKey);
        if (bucket) {
          const rescue = await resolveRescueCoupon(couponContext);
          await recordCouponEvent({
            couponId: rescue?.coupon.id ?? null,
            phase: 'converted',
            bucket,
            orderId: result.resourceId,
            visitorKey: couponContext.visitorKey,
            trafficSource: couponContext.trafficSource ?? null,
            device: couponContext.device ?? null,
          });
        }
      } catch {
        /* non bloquant */
      }
    }

    // Phase 3 — émet un CRÉDIT DE FIDÉLITÉ mémorable pour cette commande :
    // code unique par téléphone, ACTIVÉ après la durée max de livraison de la
    // ville (la cliente a reçu sa commande), valable 60 j ensuite. Best-effort,
    // idempotent (par order ET par téléphone). On capture le code pour le
    // renvoyer au client (affichage en fin de commande).
    let loyalty: { code: string; valueCents: number; activatesAt: string | null } | null = null;
    if (result.resourceId && result.body && !('error' in result.body) && !result.replayed) {
      try {
        const { listCoupons } = await import('@/lib/db/queries/coupon-repo');
        const { issueGrant } = await import('@/lib/db/queries/coupon-grant-repo');
        const template = (await listCoupons({ type: 'post_purchase', status: 'active' }))[0];
        if (template) {
          // Délai d'activation depuis la ville de livraison du lead.
          let activatesAt: Date | undefined;
          try {
            const { searchDeliveryCities } = await import('@/lib/db/queries/delivery-cities');
            const { computeActivatesAt } = await import('@/lib/coupons/delivery-delay');
            const eta = lead.shippingCity
              ? (await searchDeliveryCities(lead.shippingCity, { limit: 1 }))?.[0]?.deliveryEta ?? null
              : null;
            activatesAt = computeActivatesAt(new Date(), eta);
          } catch {
            const { computeActivatesAt } = await import('@/lib/coupons/delivery-delay');
            activatesAt = computeActivatesAt(new Date(), null);
          }
          const grant = await issueGrant({
            templateCouponId: template.id,
            leadId: lead.id,
            sourceOrderId: result.resourceId,
            valueCents: template.valueAmount,
            currency: template.currency,
            phoneE164: lead.phoneE164,
            activatesAt,
          });
          if (grant) {
            loyalty = {
              code: grant.code,
              valueCents: grant.valueCents,
              activatesAt: grant.activatesAt ? new Date(grant.activatesAt).toISOString() : null,
            };
          }
        }
      } catch {
        /* non bloquant */
      }
    }

    // CHA-260 — Webhook outbound (fire-and-forget). On ne bloque pas la
    // réponse client : le dispatcher logge la tentative en DB et l'idem-key
    // empêche les doublons (court-circuit si `result.replayed`).
    if (result.resourceId && result.body && !('error' in result.body)) {
      const orderId = result.resourceId;
      const totalCents = (result.body as { totalCents: number }).totalCents;
      const currency = (result.body as { currency: string }).currency;
      // Promo — transmis au CRM pour que la carte Trello porte le code et le
      // montant remisé à côté du total net.
      const couponCode = (result.body as { couponCode?: string | null }).couponCode ?? null;
      const discountCents = (result.body as { discountCents?: number }).discountCents ?? 0;
      const ip =
        req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
        req.headers.get('x-real-ip') ??
        null;
      const leadSnapshot = lead;
      // Sans ligne d'upsell, les lignes passées au CRM sont celles d'avant, au
      // champ près : `lineKind` n'est posé que sur une ligne d'upsell (AR08).
      const writtenItems: Array<{ sku: string; name: string; quantity: number; lineKind?: 'main' | 'upsell' }> =
        createdItems ??
        input.items.map((it) => ({ sku: it.sku, name: it.name, quantity: it.quantity, lineKind: it.kind }));
      const webhookItems = writtenItems.map((it) => ({
        sku: it.sku,
        name: it.name,
        quantity: it.quantity,
        variantKey: input.formContext.variantKey ?? null,
        ...(it.lineKind === 'upsell' ? { lineKind: 'upsell' as const } : {}),
      }));
      const webhookUpsell = createdUpsell ? { upsell: createdUpsell } : {};
      if (env.CHECKOUT_OPTIMISTIC_WIZARD_ENABLED === 'true') {
        // OWBS (P5) — durable : on enfile l'invocation du webhook dans
        // `lead_event_outbox` (le worker l'appellera, avec retry, en survivant à
        // un restart). dedupeKey=orderId → un seul webhook par commande. Fallback
        // inline si l'enqueue échoue, pour que le webhook parte quand même.
        try {
          await leadOutboxRepo.enqueue({
            type: 'order_webhook',
            leadId: input.leadId,
            dedupeKey: orderId,
            payload: {
              orderId,
              totalCents,
              currency,
              couponCode,
              discountCents,
              items: webhookItems,
              shippingMode: input.shippingMode,
              paymentMethod: input.paymentMethod,
              ip,
              ...webhookUpsell,
            },
          });
        } catch (err) {
          logger.error('owbs.order_webhook.enqueue_failed', { orderId, error: String(err) });
          void dispatchOrderWebhook({
            order: { id: orderId, totalCents, currency, couponCode, discountCents },
            items: webhookItems,
            lead: leadSnapshot,
            shippingMode: input.shippingMode,
            paymentMethod: input.paymentMethod,
            ip,
            ...webhookUpsell,
          }).catch(() => {});
        }
      } else {
        void dispatchOrderWebhook({
          order: { id: orderId, totalCents, currency, couponCode, discountCents },
          items: webhookItems,
          lead: leadSnapshot,
          shippingMode: input.shippingMode,
          paymentMethod: input.paymentMethod,
          ip,
          ...webhookUpsell,
        }).catch((err: unknown) => {
          logger.error('outbound.webhook.order.dispatch_error', {
            orderId,
            error: String(err),
          });
        });
      }

      // M1.B.3 — Confirmation de commande au client (si on a un email).
      // Pas tous les leads ont fourni un email — on tente uniquement si
      // présent. Idempotency : orderId garantit un seul envoi.
      const leadEmail = (leadSnapshot as { email?: string | null }).email ?? null;
      if (leadEmail) {
        // Unités de ce qui est écrit en base, pas de ce qui est reçu.
        const itemsCount = writtenItems.reduce((s, it) => s + it.quantity, 0);
        const orderTotal = `${(totalCents / 100).toFixed(2)} ${currency}`;

        // M5.2 — bridge vers user_event (unified). Fire-and-forget. Lien
        // au lead via leadId pour audience filtering.
        void recordOrderPlaced({
          email: leadEmail,
          orderId,
          totalCents,
          currency,
          itemsCount,
          leadId: input.leadId,
        });

        void sendTransactional({
          template: 'order-confirmation',
          to: { email: leadEmail, name: leadSnapshot.firstName },
          payload: {
            firstName: leadSnapshot.firstName,
            orderId,
            orderTotal,
            itemsCount,
            deliveryEstimate:
              input.shippingMode === 'pickup' ? 'retrait en boutique' : '2-4 jours ouvrés',
          },
          idempotencyKey: `order-confirm:${orderId}`,
          source: 'api.checkout.order',
        }).catch((err: unknown) => {
          logger.error('mail.order_confirmation.dispatch_error', {
            orderId,
            error: String(err),
          });
        });
      }
    }

    // Joint le code de fidélité émis (le cas échéant) à la réponse de succès,
    // pour affichage en fin de commande (ThankYouStep).
    const body =
      loyalty && result.body && !('error' in result.body)
        ? { ...result.body, loyalty }
        : result.body;
    return NextResponse.json(body, { status: result.status });
  } catch (err) {
    logger.error('checkout.order.failed', { error: String(err) });
    return mapError(err);
  }
}
