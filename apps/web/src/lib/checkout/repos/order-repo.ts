/**
 * CHA-230 — Repository orders (création finale wizard).
 *
 * Crée :
 *   1. Une row `leads` (legacy) synthétique liée par téléphone (placeholder
 *      email si pas d'opt-in marketing).
 *   2. Une row `orders` reliée à `chat_lead` (via chat_lead_id) + au
 *      `leads` legacy.
 *   3. Les `order_items` correspondants.
 *
 * Garanties :
 *   - Vérifie les prix serveur vs `expectedTotalCents` (re-fetch
 *     product_variants par SKU).
 *   - Réserve atomiquement le stock (CAS) ; rollback si l'une des
 *     réservations échoue.
 *
 * Ne touche PAS la confirmation paiement — c'est le job de Stripe webhook
 * ou du back-office (changement de `orders.status`).
 */
import { and, desc, eq, gt, inArray } from 'drizzle-orm';

import { chatLead } from '@/lib/chat/db/schema';
import { db } from '@/lib/db/client';
import {
  leads,
  orderItems,
  orders,
  productVariants,
  products,
} from '@/lib/db/schema';
import { createId } from '@/lib/ids';
import type {
  ComposedCart,
  UpsellInvalidInputReason,
  UpsellOfferLine,
  UpsellOrderRef,
  UpsellUnavailableReason,
} from '@/lib/upsell/contracts';
import type { UpsellAssignmentRow, UpsellOfferRow } from '@/lib/upsell/db/schema';

type OrderRow = typeof orders.$inferSelect;
type OrderItemRow = typeof orderItems.$inferSelect;
type RecentOrder = Pick<
  OrderRow,
  'id' | 'totalCents' | 'currency' | 'couponCode' | 'discountCents'
> & {
  /** Montant d'upsell de la commande EXISTANTE (0 sans 2e kit). */
  upsellCents: number;
  /** Unités de la commande existante, toutes lignes. */
  itemsCount: number;
};

import { DbUnavailableError } from './idempotency-repo';
import { stockRepo, type StockSnapshot } from './stock-repo';

function requireDb(): NonNullable<ReturnType<typeof db>> {
  const conn = db();
  if (!conn) throw new DbUnavailableError();
  return conn;
}

/** Ce que la commande porte d'upsell (docs/upsell-duo, D21) ; nul sans ligne d'upsell. */
export interface OrderUpsellSummary {
  offerId: string;
  /** `upsell_offer.key` — part dans la note du CRM. */
  offerKey: string;
  /** Bras recopié sur la commande (`orders.upsell_arm_id`), s'il est connu. */
  armId: string | null;
  /** Somme des lignes d'upsell (`orders.upsell_cents`). */
  cents: number;
}

export type OrderRowOut = OrderRow & { items: OrderItemRow[]; upsell?: OrderUpsellSummary | null };

export class PriceMismatchError extends Error {
  readonly details: {
    expectedTotalCents: number;
    computedTotalCents: number;
    /** Présent seulement quand la demande portait une ligne d'upsell. */
    upsellCents?: number;
  };
  constructor(expected: number, computed: number, upsellCents?: number) {
    super(
      `Total reçu (${expected}) différent du total recalculé (${computed}).`,
    );
    this.name = 'PriceMismatchError';
    this.details =
      upsellCents === undefined
        ? { expectedTotalCents: expected, computedTotalCents: computed }
        : { expectedTotalCents: expected, computedTotalCents: computed, upsellCents };
  }
}

/**
 * La ligne d'upsell ne peut pas être vendue (409 `upsell_unavailable`, AR10).
 * Rien n'est écrit ni réservé : le navigateur retire la ligne et renvoie la
 * commande d'un kit. `expectedTotalWithoutUpsellCents` est le total hors
 * livraison de cette commande d'un kit, tel que le serveur le calcule.
 */
export class UpsellUnavailableError extends Error {
  readonly details: { reason: UpsellUnavailableReason; expectedTotalWithoutUpsellCents?: number };
  constructor(reason: UpsellUnavailableReason, expectedTotalWithoutUpsellCents?: number) {
    super('Le 2e kit n\'est plus disponible.');
    this.name = 'UpsellUnavailableError';
    this.details =
      expectedTotalWithoutUpsellCents === undefined ? { reason } : { reason, expectedTotalWithoutUpsellCents };
  }
}

/** Structure de l'upsell invalide (400 `invalid_input`) : ne vient pas du navigateur du site. */
export class UpsellInvalidInputError extends Error {
  readonly details: { reason: UpsellInvalidInputReason };
  constructor(reason: UpsellInvalidInputReason) {
    super('Ligne d\'upsell invalide.');
    this.name = 'UpsellInvalidInputError';
    this.details = { reason };
  }
}

export class StockInsufficientError extends Error {
  readonly details: { variantId: string; sku: string; requested: number };
  constructor(variantId: string, sku: string, requested: number) {
    super(`Stock insuffisant pour ${sku} (${requested} demandé).`);
    this.name = 'StockInsufficientError';
    this.details = { variantId, sku, requested };
  }
}

export class UnknownSkuError extends Error {
  readonly details: { sku: string };
  constructor(sku: string) {
    super(`SKU inconnu : ${sku}`);
    this.name = 'UnknownSkuError';
    this.details = { sku };
  }
}

export interface CreateOrderInput {
  chatLeadId: string;
  /** Synthese du `chat_lead` côté domaine — pour bâtir le legacy `leads`. */
  contact: {
    phoneE164: string;
    firstName: string;
    email?: string | null;
    emailConsent?: boolean;
  };
  items: Array<{
    sku: string;
    name: string;
    quantity: number;
    unitPriceCents: number;
    /** Devis signé à l'affichage (`price-quote.ts`) : prix facturé s'il est valide. */
    priceQuote?: string;
    /**
     * Nature de la ligne (docs/upsell-duo, D02). Absent = `main`. Pour une ligne
     * `upsell`, `name` et `unitPriceCents` reçus sont ignorés : le nom et le
     * prix viennent de l'offre en base (D04) ; `priceQuote` est un devis d'offre.
     */
    kind?: 'main' | 'upsell';
  }>;
  /**
   * Bras de la fiche tel que le navigateur l'a reçu (champ `upsell` de la
   * demande). Le bras écrit sur la fiche fait autorité (AR01) ; celui-ci ne
   * sert que si l'affectation n'a jamais pu être écrite.
   */
  upsell?: UpsellOrderRef | null;
  expectedTotalCents: number;
  currency: string;
  paymentMethod: 'cod' | 'bank_transfer' | 'card';
  shippingMode: 'standard' | 'express' | 'pickup';
  /**
   * Ville de livraison du lead. Les frais (tarif de la ville, cf.
   * `resolveShippingCents`) s'AJOUTENT au total produit vérifié :
   * `expectedTotalCents` reste le net produit (après remises).
   */
  shippingCity?: string | null;
  formContext: {
    formId: string;
    formMode: 'wizard_embed' | 'wizard_cart' | 'legacy_cart';
    variantKey?: 'A' | 'B' | 'control' | null;
  };
  /**
   * Contexte coupon reconstruit depuis la requête (mêmes primitives que
   * l'affichage → même bucket → prix facturé == prix affiché). Optionnel :
   * absent (legacy) → contexte vide (treatment, éligibilité tout-trafic).
   */
  couponContext?: import('@/lib/coupons/types').CouponContext;
  /**
   * Code de crédit fidélité (Phase 3) saisi par le client. S'il est valide,
   * il se cumule sur le prix d'accueil (réduction additionnelle plafonnée) et
   * est consommé (redeemed) à la création de la commande.
   */
  couponCode?: string | null;
}

/**
 * Résout un legacy `leads.id` à partir du chat_lead :
 *   - Si l'utilisateur a opt-in email → on cherche par email puis insère.
 *   - Sinon → on construit un email synthétique non-routable
 *     `<phoneE164>@phone.femiglow.local` pour satisfaire le FK.
 */
async function resolveLegacyLeadId(
  contact: CreateOrderInput['contact'],
): Promise<string> {
  const conn = requireDb();
  const email =
    contact.email ?? `${contact.phoneE164}@phone.femiglow.local`;
  const existing = await conn
    .select()
    .from(leads)
    .where(eq(leads.email, email))
    .limit(1);
  if (existing[0]) {
    await conn
      .update(leads)
      .set({
        phone: contact.phoneE164,
        name: contact.firstName,
        status: 'converted',
        source: 'wizard',
        consentMarketing: contact.emailConsent ?? false,
        updatedAt: new Date(),
      })
      .where(eq(leads.id, existing[0].id));
    return existing[0].id;
  }

  const id = createId('lead');
  await conn.insert(leads).values({
    id,
    email,
    phone: contact.phoneE164,
    name: contact.firstName,
    status: 'converted',
    source: 'wizard',
    consentMarketing: contact.emailConsent ?? false,
  });
  return id;
}

/** Variante de chaque SKU ; un SKU inconnu est essayé comme slug produit (CHA-233). */
async function resolveVariantsBySku(
  conn: NonNullable<ReturnType<typeof db>>,
  skus: string[],
) {
  const variantsBySkuRows = await conn
    .select()
    .from(productVariants)
    .where(inArray(productVariants.sku, skus));
  const bySku = new Map(variantsBySkuRows.map((v) => [v.sku, v]));
  const unresolvedSkus = skus.filter((s) => !bySku.has(s));
  if (unresolvedSkus.length > 0) {
    const productRows = await conn
      .select()
      .from(products)
      .where(inArray(products.slug, unresolvedSkus));
    if (productRows.length > 0) {
      const fallbackVariants = await conn
        .select()
        .from(productVariants)
        .where(
          inArray(
            productVariants.productId,
            productRows.map((p) => p.id),
          ),
        );
      const variantsByProductId = new Map<string, typeof fallbackVariants>();
      for (const v of fallbackVariants) {
        const list = variantsByProductId.get(v.productId) ?? [];
        list.push(v);
        variantsByProductId.set(v.productId, list);
      }
      for (const p of productRows) {
        const list = variantsByProductId.get(p.id);
        if (!list || list.length === 0) continue;
        const primary = list[0];
        if (primary) bySku.set(p.slug, primary);
      }
    }
  }
  return bySku;
}

/**
 * Un devis valide n'est honoré que si le catalogue n'a pas bougé depuis
 * (prix et promo de la variante) et si le coupon signé est toujours actif et
 * dans sa fenêtre. Sinon : `null`, la commande reprice comme avant.
 */
async function usableQuote(
  quote: import('@/lib/checkout/price-quote').PriceQuote | null,
  variant: { priceCents: number; promoPriceCents: number | null },
): Promise<import('@/lib/checkout/price-quote').PriceQuote | null> {
  if (!quote) return null;
  if (quote.base !== variant.priceCents) return null;
  if ((quote.promo ?? null) !== (variant.promoPriceCents ?? null)) return null;
  if (quote.cpn && quote.cpn.bucket === 'treatment') {
    const { listAutoCoupons } = await import('@/lib/db/queries/coupon-repo');
    const { isWithinWindow } = await import('@/lib/coupons/eligibility');
    const coupon = (await listAutoCoupons()).find((c) => c.id === quote.cpn!.id);
    if (!coupon || coupon.status !== 'active' || !isWithinWindow(coupon, new Date())) {
      return null;
    }
  }
  return quote;
}

/** Titre de chaque produit (nom affiché en commande et au CRM). */
async function loadProductTitles(
  conn: NonNullable<ReturnType<typeof db>>,
  productIds: string[],
): Promise<Map<string, string>> {
  if (productIds.length === 0) return new Map();
  const rows = await conn
    .select({ id: products.id, title: products.title })
    .from(products)
    .where(inArray(products.id, productIds));
  return new Map(rows.filter((r) => r.title?.trim()).map((r) => [r.id, r.title.trim()]));
}

/** Empreinte d'un panier : mêmes SKU et mêmes quantités, quel que soit l'ordre. */
function basketKey(items: Array<{ sku: string; quantity: number }>): string {
  return items
    .map((item) => `${item.sku}:${item.quantity}`)
    .sort()
    .join('|');
}

// ─────────────────────────────────────────────────────────────────────────────
// Upsell « 2e kit » (docs/upsell-duo) — tout ce bloc ne sert que si la demande
// porte une ligne `kind: 'upsell'`, sauf `readUpsellLeadContext` (bras de la
// fiche recopié sur la commande, D21). Les modules de l'upsell sont importés à
// la demande, comme le moteur de coupons : rien n'est chargé pour qui importe
// seulement les classes d'erreur.
// ─────────────────────────────────────────────────────────────────────────────

type CreateOrderItem = CreateOrderInput['items'][number];
type VariantRow = typeof productVariants.$inferSelect;

const isUpsellLine = (item: { kind?: 'main' | 'upsell' }): boolean => item.kind === 'upsell';

/** Journal du serveur, sans jamais faire échouer la commande. */
async function logOrderUpsell(
  level: 'info' | 'warn',
  event: 'applied' | 'unavailable' | 'invalid' | 'quoteStale',
  data: Record<string, unknown>,
): Promise<void> {
  try {
    const { logger } = await import('@/lib/logging/logger');
    const { CHECKOUT_ORDER_UPSELL_LOG } = await import('@/lib/upsell/contracts');
    logger[level](CHECKOUT_ORDER_UPSELL_LOG[event], data);
  } catch {
    /* non bloquant */
  }
}

interface UpsellLeadContext {
  /** Les deux interrupteurs autorisent l'upsell (`CHECKOUT_UPSELL`, puis `upsell_settings.enabled`). */
  on: boolean;
  /** Affectation de la fiche qui fait autorité (AR01), ou nul. */
  assignment: UpsellAssignmentRow | null;
}

/**
 * Interrupteurs puis affectation de la fiche. La variable d'abord (aucune
 * requête si elle coupe), la base ensuite. Toute panne se lit « coupé » : la
 * commande d'un kit ne dépend jamais de l'upsell (R1).
 */
async function readUpsellLeadContext(chatLeadId: string, ref: UpsellOrderRef | null): Promise<UpsellLeadContext> {
  try {
    const { isUpsellEnvOn } = await import('@/lib/upsell/config');
    if (!isUpsellEnvOn()) return { on: false, assignment: null };
    const { upsellSettingsRepo } = await import('@/lib/upsell/db/repos/settings');
    if (!(await upsellSettingsRepo.isEnabled())) return { on: false, assignment: null };
    const { upsellAssignmentsRepo } = await import('@/lib/upsell/db/repos/assignments');
    const rows = await upsellAssignmentsRepo.listByLead(chatLeadId);
    const named = ref ? rows.find((row) => row.experimentId === ref.experimentId) : undefined;
    return { on: true, assignment: named ?? rows[0] ?? null };
  } catch {
    return { on: false, assignment: null };
  }
}

type UpsellResolution =
  | {
      ok: true;
      offer: UpsellOfferRow;
      /** Ligne d'offre de chaque ligne d'upsell reçue, dans l'ordre de la demande. */
      lines: Array<{ item: CreateOrderItem; line: UpsellOfferLine; variant: VariantRow }>;
      armId: string | null;
    }
  | { ok: false; reason: UpsellUnavailableReason; offerId: string | null };

/**
 * Retrouve l'offre des lignes d'upsell (07-prix-commande/devis-offre.md §5) :
 *   1. le bras de la fiche (`upsell_assignment`) → présentation → offre ; il
 *      fait autorité, et un bras témoin donne `not_eligible` ;
 *   2. sans affectation : l'offre nommée par un devis d'offre qui vérifie ;
 *   3. à défaut : le bras de la demande, s'il appartient à l'expérience servie
 *      et n'est pas le témoin.
 * Puis : offre `active`, une ligne d'offre et une variante pour chaque SKU.
 * Ne lève jamais : une panne de lecture se lit « coupé ».
 */
async function resolveUpsellOffer(
  context: UpsellLeadContext,
  ref: UpsellOrderRef | null,
  upsellItems: CreateOrderItem[],
  bySku: Map<string, VariantRow>,
): Promise<UpsellResolution> {
  if (!context.on) return { ok: false, reason: 'off', offerId: null };
  let offerId: string | null = null;
  try {
    const { upsellExperimentsRepo } = await import('@/lib/upsell/db/repos/experiments');
    const { upsellPresentationsRepo } = await import('@/lib/upsell/db/repos/presentations');
    const { upsellOffersRepo } = await import('@/lib/upsell/db/repos/offers');
    const { upsellOfferLinesSchema, UPSELL_PLACEMENT_V1 } = await import('@/lib/upsell/contracts');

    let armId: string | null = null;
    let presentationId: string | null = null;
    if (context.assignment) {
      const assigned = context.assignment;
      const experiment = await upsellExperimentsRepo.getById(assigned.experimentId);
      const arm = experiment?.arms.find((candidate) => candidate.id === assigned.armId);
      if (!arm) return { ok: false, reason: 'offer_not_found', offerId: null };
      if (arm.isControl || !arm.presentationId) return { ok: false, reason: 'not_eligible', offerId: null };
      armId = arm.id;
      presentationId = arm.presentationId;
    } else {
      const { verifyUpsellQuote } = await import('@/lib/upsell/offer-quote');
      for (const item of upsellItems) {
        const variant = bySku.get(item.sku);
        if (!variant) continue;
        const quote = verifyUpsellQuote(item.priceQuote, { sku: variant.sku, currency: variant.currency });
        if (quote) {
          offerId = quote.off;
          break;
        }
      }
      if (offerId === null && ref) {
        const served = await upsellExperimentsRepo.getServed(UPSELL_PLACEMENT_V1);
        const arm =
          served && served.experiment.id === ref.experimentId
            ? served.arms.find((candidate) => candidate.id === ref.armId)
            : undefined;
        if (arm) {
          if (arm.isControl || !arm.presentationId) return { ok: false, reason: 'not_eligible', offerId: null };
          armId = arm.id;
          presentationId = arm.presentationId;
        }
      }
    }
    if (offerId === null && presentationId !== null) {
      offerId = (await upsellPresentationsRepo.getById(presentationId))?.offerId ?? null;
    }
    if (offerId === null) return { ok: false, reason: 'offer_not_found', offerId: null };

    const offer = await upsellOffersRepo.getById(offerId);
    if (!offer) return { ok: false, reason: 'offer_not_found', offerId };
    if (offer.status !== 'active') return { ok: false, reason: 'offer_inactive', offerId };
    const parsed = upsellOfferLinesSchema.safeParse(offer.lines);
    if (!parsed.success) return { ok: false, reason: 'offer_inactive', offerId };

    const lines: Array<{ item: CreateOrderItem; line: UpsellOfferLine; variant: VariantRow }> = [];
    for (const item of upsellItems) {
      const line = parsed.data.find((candidate) => candidate.sku === item.sku);
      const variant = bySku.get(item.sku);
      if (!line || !variant) return { ok: false, reason: 'sku_unknown', offerId };
      lines.push({ item, line, variant });
    }
    return { ok: true, offer, lines, armId };
  } catch {
    return { ok: false, reason: 'off', offerId };
  }
}

/**
 * Conditions de l'offre que la commande peut rejuger sans risque de faux refus :
 * le panier principal (SKU exigés, unité supplémentaire du même produit) et la
 * présence d'un code promo. Langue, appareil et ville ont été jugés quand la
 * carte a été servie ; le stock l'est par la réservation (AR10).
 */
async function upsellStillEligible(
  offer: UpsellOfferRow,
  lines: readonly UpsellOfferLine[],
  mainItems: ReadonlyArray<{ sku: string; quantity: number }>,
  promoCodeApplied: boolean,
): Promise<boolean> {
  try {
    const { checkUpsellEligibility } = await import('@/lib/upsell/eligibility');
    const stored: Record<string, unknown> =
      typeof offer.eligibility === 'object' && offer.eligibility !== null ? { ...offer.eligibility } : {};
    const verdict = checkUpsellEligibility(
      {
        type: offer.type,
        lines,
        eligibility: { ...stored, locales: [], devices: [], cities: { mode: 'all', slugs: [] } },
      },
      {
        locale: 'fr',
        device: null,
        promoCodeApplied,
        cartItems: mainItems,
        stock: Object.fromEntries(lines.map((line) => [line.sku, { available: 0, reserved: 0, sellWhenOut: true }])),
      },
    );
    return verdict.eligible;
  } catch {
    return false;
  }
}

export const orderRepo = {
  /**
   * Commande récente du même numéro pour le même panier, ou `null`. Une cliente
   * qui repasse commande juste après la première la confirme une seconde fois :
   * elle ne doit pas créer une deuxième carte à traiter.
   *
   * L'empreinte se calcule sur les lignes PRINCIPALES seulement, des deux côtés
   * (AR07, D15) : même numéro et même kit = même commande, avec ou sans 2e kit.
   * La commande rendue dit ce qu'elle contient vraiment (`upsellCents`,
   * `itemsCount`). Une ligne d'avant la migration vaut `main`.
   */
  async findRecentDuplicate(input: {
    phoneE164: string;
    items: Array<{ sku: string; quantity: number; kind?: 'main' | 'upsell' }>;
    since: Date;
  }): Promise<RecentOrder | null> {
    const mainItems = input.items.filter((item) => !isUpsellLine(item));
    // Sans ligne principale, rien à comparer : la commande répondra 400.
    if (mainItems.length === 0) return null;
    const conn = requireDb();
    const recent = await conn
      .select({
        id: orders.id,
        totalCents: orders.totalCents,
        currency: orders.currency,
        couponCode: orders.couponCode,
        discountCents: orders.discountCents,
        upsellCents: orders.upsellCents,
      })
      .from(orders)
      .innerJoin(chatLead, eq(orders.chatLeadId, chatLead.id))
      .where(and(eq(chatLead.phoneE164, input.phoneE164), gt(orders.createdAt, input.since)))
      .orderBy(desc(orders.createdAt))
      .limit(5);
    if (recent.length === 0) return null;

    const bySku = await resolveVariantsBySku(conn, mainItems.map((i) => i.sku));
    const wanted = basketKey(
      mainItems.map((i) => ({ sku: bySku.get(i.sku)?.sku ?? i.sku, quantity: i.quantity })),
    );
    const lines = await conn
      .select({
        orderId: orderItems.orderId,
        sku: orderItems.sku,
        quantity: orderItems.quantity,
        lineKind: orderItems.lineKind,
      })
      .from(orderItems)
      .where(inArray(orderItems.orderId, recent.map((order) => order.id)));
    const found = recent.find(
      (order) =>
        basketKey(lines.filter((line) => line.orderId === order.id && line.lineKind !== 'upsell')) === wanted,
    );
    if (!found) return null;
    return {
      ...found,
      upsellCents: found.upsellCents ?? 0,
      itemsCount: lines
        .filter((line) => line.orderId === found.id)
        .reduce((sum, line) => sum + (line.quantity ?? 0), 0),
    };
  },

  async createOrder(input: CreateOrderInput): Promise<OrderRowOut> {
    const conn = requireDb();

    // Upsell « 2e kit » : les lignes `kind: 'upsell'` suivent leur propre
    // branche (prix et nom de l'offre en base). Sans ligne d'upsell, `mainItems`
    // EST la liste reçue et la suite est celle d'avant.
    const upsellItems = input.items.filter(isUpsellLine);
    const mainItems = upsellItems.length === 0 ? input.items : input.items.filter((it) => !isUpsellLine(it));
    const wantsUpsell = upsellItems.length > 0;
    if (wantsUpsell) {
      // Structure, avant tout calcul (règle P6) : 400 `invalid_input`.
      const structureFault: UpsellInvalidInputReason | null =
        mainItems.length === 0
          ? 'upsell_without_main'
          : new Set(upsellItems.map((it) => it.sku)).size !== upsellItems.length
            ? 'upsell_duplicate'
            : null;
      if (structureFault) {
        await logOrderUpsell('warn', 'invalid', { leadId: input.chatLeadId, reason: structureFault });
        throw new UpsellInvalidInputError(structureFault);
      }
    }

    // 1. Re-vérifie les prix serveur — récupère chaque variant par SKU.
    //    CHA-233 — Fallback : si l'item porte un `sku` qui n'existe pas en
    //    DB (cart legacy avec slug produit en guise de SKU, e.g. "kit"),
    //    on tente une résolution via `products.slug` → primary variant.
    const bySku = await resolveVariantsBySku(conn, input.items.map((i) => i.sku));

    // Interrupteurs et bras de la fiche (recopié sur la commande, témoin
    // compris : D21). Puis, s'il y a une ligne d'upsell, l'offre qui la chiffre.
    // Un refus n'est levé qu'après le calcul des lignes principales, pour dire
    // au navigateur le total de la commande d'un kit qu'il va renvoyer.
    const upsellContext = await readUpsellLeadContext(input.chatLeadId, input.upsell ?? null);
    const upsellResolution = wantsUpsell
      ? await resolveUpsellOffer(upsellContext, input.upsell ?? null, upsellItems, bySku)
      : null;
    if (upsellResolution?.ok) {
      const wrongQuantity = upsellResolution.lines.some(({ item, line }) => item.quantity !== line.quantity);
      if (wrongQuantity) {
        await logOrderUpsell('warn', 'invalid', { leadId: input.chatLeadId, reason: 'upsell_quantity' });
        throw new UpsellInvalidInputError('upsell_quantity');
      }
    }

    // Repricing COUPON-AWARE (server-authoritative). On résout le prix via le
    // moteur de coupons avec le MÊME contexte que l'affichage → bucket
    // déterministe → prix facturé == prix affiché (anti PriceMismatchError).
    // Sans coupon, le moteur retombe sur computePromo(price, promoPriceCents)
    // (équivalent au legacy `promoPriceCents ?? priceCents`).
    const { resolveProductPricing } = await import('@/lib/coupons/engine');
    const couponCtx = input.couponContext ?? {};
    let computedTotal = 0;
    let couponRef: import('@/lib/coupons/types').ResolvedCouponRef | null = null;
    let couponSavingsCents = 0;
    const variantMatches: Array<{
      variantId: string;
      sku: string;
      quantity: number;
      unitPriceCents: number;
      name: string;
    }> = [];
    const { verifyPriceQuote } = await import('@/lib/checkout/price-quote');
    // Nom affiché en commande, au CRM et sur Trello : celui du produit en
    // base, jamais le texte envoyé par le client (forgeable).
    const productTitles = await loadProductTitles(
      conn,
      [...new Set([...bySku.values()].map((v) => v.productId))],
    );
    for (const it of mainItems) {
      const v = bySku.get(it.sku);
      if (!v) throw new UnknownSkuError(it.sku);
      // Devis signé au rendu de /kit : le prix vu par la cliente est le prix
      // facturé, même si le contexte de la commande (referer, session)
      // donnerait un autre bucket ou un autre coupon (audit du 10/11/2026).
      const quote = await usableQuote(
        verifyPriceQuote(it.priceQuote, { sku: v.sku, currency: v.currency }),
        v,
      );
      const resolved = quote
        ? {
            effectivePriceCents: quote.unit,
            savingsCents: quote.save,
            coupon: quote.cpn,
          }
        : await resolveProductPricing(
            {
              priceCents: v.priceCents,
              promoPriceCents: v.promoPriceCents,
              sku: v.sku,
              currency: v.currency,
            },
            couponCtx,
          );
      const effectivePrice = resolved.effectivePriceCents;
      // Capte le coupon résolu (treatment uniquement = remise effectivement
      // appliquée) pour la journalisation d'incrémentalité.
      if (resolved.coupon && resolved.coupon.bucket === 'treatment') {
        couponRef = resolved.coupon;
        couponSavingsCents += resolved.savingsCents * it.quantity;
      } else if (resolved.coupon && !couponRef) {
        couponRef = resolved.coupon; // holdout : tracé sans savings
      }
      computedTotal += effectivePrice * it.quantity;
      variantMatches.push({
        variantId: v.id,
        sku: it.sku,
        quantity: it.quantity,
        unitPriceCents: effectivePrice,
        name: productTitles.get(v.productId) || v.label,
      });
    }

    // Code saisi par la cliente — deux natures, même circuit (réduction
    // additionnelle plafonnée sur le total, cumulable avec le geste d'accueil) :
    //  - crédit de fidélité (Phase 3, `coupon_grants`) → marqué `redeemed`
    //    APRÈS la création de la commande ;
    //  - code promo marketing (`coupons.mode='code'`, ex. GLOW99 : 199 → 99)
    //    → usage incrémenté + événement `converted` APRÈS la commande.
    // Validé (non consommé) ici ; le serveur reste autoritaire sur le montant.
    let creditGrantCode: string | null = null;
    let creditAppliedCents = 0;
    let promoCoupon: import('@/lib/coupons/types').CouponDef | null = null;
    let promoAppliedCents = 0;
    // Code réellement appliqué (normalisé) — persisté sur la commande pour
    // que l'ops, le back-office et le webhook CRM sachent POURQUOI le total
    // est inférieur au prix catalogue.
    let appliedCouponCode: string | null = null;
    // Total des lignes PRINCIPALES : seule base du plafond de la remise (AR06).
    // Les lignes d'upsell ne sont ajoutées qu'après le code, qui ne peut donc
    // jamais mordre sur le 2e kit.
    const mainSubtotalCents = computedTotal;
    if (input.couponCode) {
      const { resolveRedeemableCode } = await import('@/lib/coupons/promo-code');
      const check = await resolveRedeemableCode(input.couponCode);
      if (check.valid && check.kind === 'credit') {
        creditAppliedCents = Math.min(check.valueCents, computedTotal);
        computedTotal -= creditAppliedCents;
        creditGrantCode = check.grantCode;
        appliedCouponCode = check.code;
      } else if (check.valid && check.kind === 'promo') {
        promoAppliedCents = Math.min(check.valueCents, computedTotal);
        computedTotal -= promoAppliedCents;
        promoCoupon = check.coupon;
        appliedCouponCode = check.code;
      }
    }
    const discountCents = creditAppliedCents + promoAppliedCents;

    // Lignes d'upsell : prix de l'offre EN BASE, choisi d'après le code promo
    // réellement validé ci-dessus (AR28 : avec code 5900, sinon 9900 ; un crédit
    // de fidélité ne compte pas). Le prix reçu du navigateur n'est jamais lu, et
    // un devis d'offre ne fixe aucun prix (D04).
    const upsellMatches: Array<{
      variantId: string;
      sku: string;
      quantity: number;
      unitPriceCents: number;
      name: string;
      compareAtUnitPriceCents: number | null;
    }> = [];
    let upsellCents = 0;
    let upsellSummary: OrderUpsellSummary | null = null;
    if (wantsUpsell && upsellResolution) {
      const refuse = async (reason: UpsellUnavailableReason, offerId: string | null): Promise<never> => {
        await logOrderUpsell('warn', 'unavailable', { leadId: input.chatLeadId, reason, offerId });
        throw new UpsellUnavailableError(reason, computedTotal);
      };
      if (!upsellResolution.ok) {
        return refuse(upsellResolution.reason, upsellResolution.offerId);
      }
      const { offer, lines, armId } = upsellResolution;
      const promoCodeApplied = promoCoupon !== null;
      const mainForOffer = mainItems.map((it) => ({
        sku: bySku.get(it.sku)?.sku ?? it.sku,
        quantity: it.quantity,
      }));
      const stillEligible = await upsellStillEligible(
        offer,
        lines.map(({ line }) => line),
        mainForOffer,
        promoCodeApplied,
      );
      if (!stillEligible) {
        return refuse('not_eligible', offer.id);
      }

      const { upsellUnitPriceCents, resolveUpsellReference } = await import('@/lib/upsell/compose-cart');
      const { verifyUpsellQuote, upsellQuoteMatchesOffer } = await import('@/lib/upsell/offer-quote');
      // Prix de référence vu par la cliente (affichage seulement) : même règle
      // que la carte, sur les lignes principales et la remise réelles.
      const mainOnly: ComposedCart = {
        cart: {
          items: variantMatches.map((m) => ({
            sku: m.sku,
            name: m.name,
            quantity: m.quantity,
            unitPriceCents: m.unitPriceCents,
          })),
          totalCents: mainSubtotalCents,
          currency: input.currency,
        },
        mainSubtotalCents,
        upsellCents: 0,
        units: variantMatches.reduce((sum, m) => sum + m.quantity, 0),
        upsellApplied: false,
        reason: null,
      };
      for (const { item, line, variant } of lines) {
        const quote = verifyUpsellQuote(item.priceQuote, { sku: variant.sku, currency: variant.currency });
        if (quote && !upsellQuoteMatchesOffer(quote, { offerId: offer.id, line })) {
          await logOrderUpsell('info', 'quoteStale', {
            offerId: offer.id,
            quoted: { offerId: quote.off, unit: quote.unit, unitc: quote.unitc },
            current: { unit: line.unitPriceCents, unitc: line.unitPriceWithCodeCents },
          });
        }
        const unitPriceCents = upsellUnitPriceCents(line, promoCodeApplied);
        upsellCents += unitPriceCents * line.quantity;
        upsellMatches.push({
          variantId: variant.id,
          sku: item.sku,
          quantity: line.quantity,
          unitPriceCents,
          name: offer.crmLabel,
          compareAtUnitPriceCents: resolveUpsellReference(mainOnly, line, discountCents, promoCodeApplied),
        });
      }
      computedTotal += upsellCents;
      upsellSummary = { offerId: offer.id, offerKey: offer.key, armId, cents: upsellCents };
    }

    if (computedTotal !== input.expectedTotalCents) {
      throw wantsUpsell
        ? new PriceMismatchError(input.expectedTotalCents, computedTotal, upsellCents)
        : new PriceMismatchError(input.expectedTotalCents, computedTotal);
    }

    // Frais de livraison — serveur autoritaire, hors contrôle anti-mismatch
    // (une ville saisie en frappe libre ne doit jamais bloquer la commande).
    const { resolveShippingCents } = await import('@/lib/checkout/shipping-fee-server');
    const shippingCents = await resolveShippingCents(input.shippingCity);

    // 2. Réserve le stock pour chaque variant (CAS). Rollback partiel
    //    si l'un échoue.
    //    Lignes principales d'abord, lignes d'upsell ensuite (AR10).
    //    Une ligne principale qui manque : `stock_insufficient`, comme avant.
    //    Une ligne d'upsell qui manque : tout est libéré, puis
    //    `upsell_unavailable` (raison `stock`) — le 2e kit ne bloque jamais le
    //    premier, que le navigateur recommande seul.
    const stockLines = [...variantMatches, ...upsellMatches];
    const reservations: StockSnapshot[] = [];
    try {
      for (let i = 0; i < stockLines.length; i += 1) {
        const v = stockLines[i]!;
        const snap = await stockRepo.reserve(v.variantId, v.quantity);
        if (!snap) {
          if (i >= variantMatches.length) {
            await logOrderUpsell('warn', 'unavailable', {
              leadId: input.chatLeadId,
              reason: 'stock',
              offerId: upsellSummary?.offerId ?? null,
            });
            throw new UpsellUnavailableError('stock', computedTotal - upsellCents);
          }
          throw new StockInsufficientError(v.variantId, v.sku, v.quantity);
        }
        reservations.push(snap);
      }
    } catch (err) {
      // Libère les réservations déjà prises avant de propager.
      for (let i = 0; i < reservations.length; i += 1) {
        const v = stockLines[i];
        if (!v) continue;
        await stockRepo.release(v.variantId, v.quantity);
      }
      throw err;
    }

    // 3-4. Lead legacy + insert order/items. Si quoi que ce soit échoue APRÈS
    //      la réserve, on LIBÈRE les réservations pour ne pas fuiter du stock.
    const orderId = createId('o');
    try {
      const legacyLeadId = await resolveLegacyLeadId(input.contact);
      await conn.insert(orders).values({
        id: orderId,
        leadId: legacyLeadId,
        chatLeadId: input.chatLeadId,
        totalCents: input.expectedTotalCents + shippingCents,
        currency: input.currency,
        couponCode: appliedCouponCode,
        discountCents,
        shippingCents,
        shippingMode: input.shippingMode,
        paymentMethod: input.paymentMethod,
        formId: input.formContext.formId,
        formMode: input.formContext.formMode,
        variantKey: input.formContext.variantKey ?? null,
        // Upsell (D21) : montant des lignes d'upsell et bras de la fiche,
        // témoin compris, dans la même écriture que la commande.
        upsellCents,
        upsellArmId: upsellSummary?.armId ?? upsellContext.assignment?.armId ?? null,
      });

      const itemInserts = [
        ...variantMatches.map((v) => ({
          id: createId('oi'),
          orderId,
          sku: v.sku,
          name: v.name,
          quantity: v.quantity,
          unitPriceCents: v.unitPriceCents,
          lineKind: 'main' as const,
        })),
        ...upsellMatches.map((v) => ({
          id: createId('oi'),
          orderId,
          sku: v.sku,
          name: v.name,
          quantity: v.quantity,
          unitPriceCents: v.unitPriceCents,
          lineKind: 'upsell' as const,
          upsellOfferId: upsellSummary?.offerId ?? null,
          compareAtUnitPriceCents: v.compareAtUnitPriceCents,
        })),
      ];
      await conn.insert(orderItems).values(itemInserts);
    } catch (err) {
      for (const v of stockLines) {
        await stockRepo.release(v.variantId, v.quantity);
      }
      throw err;
    }

    // 5. COMMIT du stock : la commande est posée (COD, état terminal — pas de
    //    flux de livraison qui résoudrait la réservation). On consomme donc la
    //    réservation : `available -= qty`, `reserved -= qty`. SANS ce commit,
    //    `reserved` fuit à chaque commande jusqu'à atteindre `available` →
    //    faux `out_of_stock` PERMANENT (bug 2026-06-01 : reserved bloqué à 100).
    for (const v of stockLines) {
      await stockRepo.commit(v.variantId, v.quantity);
    }
    if (upsellSummary) {
      await logOrderUpsell('info', 'applied', {
        orderId,
        leadId: input.chatLeadId,
        offerId: upsellSummary.offerId,
        armId: upsellSummary.armId,
        upsellCents,
        promoCodeApplied: promoCoupon !== null,
      });
    }

    // Journalisation incrémentalité — `converted`. Fire-and-forget : un échec
    // ici ne doit JAMAIS faire échouer une commande déjà posée. Idempotent par
    // orderId (index partiel + ON CONFLICT DO NOTHING). createOrder ne
    // s'exécute qu'une fois par commande (l'idempotence amont court-circuite
    // les rejeux), donc pas de double comptage.
    if (couponRef) {
      try {
        const { recordCouponEvent } = await import('@/lib/db/queries/coupon-event-repo');
        await recordCouponEvent({
          couponId: couponRef.id,
          phase: 'converted',
          bucket: couponRef.bucket,
          orderId,
          amountCents: couponSavingsCents,
          visitorKey: couponCtx.visitorKey ?? null,
          trafficSource: couponCtx.trafficSource ?? null,
          device: couponCtx.device ?? null,
        });
      } catch {
        /* non bloquant */
      }
    }

    // Phase 3 — consomme le crédit de fidélité utilisé sur cette commande.
    // Best-effort : le prix a déjà été validé ; un échec de marquage ne doit
    // pas annuler la commande (au pire le crédit reste « issued », corrigible).
    if (creditGrantCode) {
      try {
        const { redeemGrant } = await import('@/lib/db/queries/coupon-grant-repo');
        await redeemGrant(creditGrantCode, orderId);
      } catch {
        /* non bloquant */
      }
    }

    // Code promo marketing — compteur d'usage (plafond global) + trace
    // `converted` pour le reporting par campagne. Best-effort, même logique :
    // la commande est déjà posée au bon prix.
    if (promoCoupon) {
      try {
        const { incrementUsage } = await import('@/lib/db/queries/coupon-repo');
        await incrementUsage(promoCoupon.id);
      } catch {
        /* non bloquant */
      }
      try {
        const { recordCouponEvent } = await import('@/lib/db/queries/coupon-event-repo');
        await recordCouponEvent({
          couponId: promoCoupon.id,
          phase: 'converted',
          bucket: 'treatment',
          orderId,
          amountCents: promoAppliedCents,
          visitorKey: couponCtx.visitorKey ?? null,
          trafficSource: couponCtx.trafficSource ?? null,
          device: couponCtx.device ?? null,
        });
      } catch {
        /* non bloquant */
      }
    }

    const orderRows = await conn
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1);
    const itemRows = await conn
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId));
    return { ...orderRows[0]!, items: itemRows, upsell: upsellSummary };
  },
};
