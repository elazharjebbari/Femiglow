import { and, desc, eq, gte, inArray, lte, ilike, or } from 'drizzle-orm';
import { db, memoryStore, schema } from '@/lib/db/client';
import { chatDb } from '@/lib/chat/db/client';
import { chatLead } from '@/lib/chat/db/schema';
import type { ChatLeadRow } from '@/lib/chat/db/schema';
import { createId } from '@/lib/ids';
import type { Lead, LeadStatus, Order, OrderItem } from '@/lib/db/types';
import { computeLeadJourney, type LeadOutboundWebhookStatuses } from '@/lib/admin/leads/journey';
import {
  classifyLeadSource,
  type LeadSource,
  type LeadSourceChannel,
  type LeadSourceKind,
} from '@/lib/leads/lead-source';
import { logger } from '@/lib/logging/logger';
import { isUpsellEnvOn } from '@/lib/upsell/config';
import { UPSELL_LOG, type UpsellLeadState, type UpsellOfferType } from '@/lib/upsell/contracts';
import { upsellSettingsRepo } from '@/lib/upsell/db/repos/settings';
import { upsellArm, upsellExperiment, upsellOffer } from '@/lib/upsell/db/schema';
import { listLatestOutboundLogsBySourceIds } from '@/lib/webhooks/outbound/log-queries';

/** Filtre « Upsell » de la liste : commande avec 2e kit, ou 2e kit coché sans commande. */
export const LEAD_UPSELL_FILTERS = ['with', 'checked'] as const;
export type LeadUpsellFilter = (typeof LEAD_UPSELL_FILTERS)[number];

export interface LeadFilters {
  status?: LeadStatus;
  channel?: LeadSourceChannel;
  kind?: LeadSourceKind;
  search?: string;
  from?: Date;
  to?: Date;
  page?: number;
  pageSize?: number;
  sort?: 'created_desc' | 'created_asc';
  /** UPS-053 — `with` : commande avec 2e kit ; `checked` : 2e kit coché, sans commande. */
  upsell?: LeadUpsellFilter;
  /** UPS-053 — commandes d'un bras (`orders.upsell_arm_id`), posé par l'atelier. */
  arm?: string;
}

/* ─────────────────────────────────────────────────────────────────────
 * UPS-053 — panier et upsell d'un lead (lecture seule).
 * Sans donnée d'upsell, aucune requête de plus n'est faite et rien ne change
 * pour les appelants : `basket.upsell` et `upsell` valent `null`.
 * ───────────────────────────────────────────────────────────────────── */

/** Offre à l'origine d'une ligne d'upsell. `name` et `type` nuls : offre introuvable (supprimée). */
export interface LeadUpsellOfferRef {
  id: string;
  name: string | null;
  type: UpsellOfferType | null;
}

/** Colonne « Panier » de la liste. */
export interface LeadBasket {
  /** Montant hors livraison, remise déduite (centimes). */
  netCents: number;
  currency: string;
  /** `order` : lu sur la commande ; `cart` : lu sur le panier de la fiche. */
  source: 'order' | 'cart';
  /** `ordered` : commande passée avec le 2e kit ; `checked` : coché, sans commande. Nul : pas d'upsell. */
  upsell: {
    state: 'ordered' | 'checked';
    upsellCents: number;
    offer: LeadUpsellOfferRef | null;
  } | null;
  /** Bras de la commande (`orders.upsell_arm_id`), témoin compris. */
  orderArmId: string | null;
}

/** Bloc « Commande » et bloc « Upsell » de la fiche. */
export interface LeadUpsellDetail {
  /** Commande : somme des lignes d'upsell (0 sans 2e kit), unités, total hors livraison. */
  order: {
    upsellCents: number;
    units: number;
    netCents: number;
    /** Par identifiant de ligne : nature, prix de référence, offre. */
    lines: Record<string, { kind: 'main' | 'upsell'; compareAtUnitPriceCents: number | null; offer: LeadUpsellOfferRef | null }>;
  } | null;
  /** État de l'upsell sur la fiche (`chat_lead.upsell_state`) ; nul : la fiche n'est entrée dans aucune expérience. */
  state: UpsellLeadState | null;
  /** Panier de la fiche hors livraison (abandon), en centimes. */
  cartNetCents: number | null;
  currency: string | null;
  /** Bras de la commande, sinon de la fiche. `key` nul : bras introuvable, on affiche l'identifiant. */
  arm: { id: string; key: string | null; label: string | null; isControl: boolean } | null;
  experiment: { id: string; name: string | null } | null;
}

interface OrderMoneyRow {
  id?: string;
  leadId?: string | null;
  chatLeadId?: string | null;
  totalCents?: number | null;
  shippingCents?: number | null;
  currency?: string | null;
  upsellCents?: number | null;
  upsellArmId?: string | null;
}

const cents = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

/** Total hors livraison d'une commande : `total_cents − shipping_cents` (K03). */
function orderNetCents(order: OrderMoneyRow): number {
  return Math.max(0, cents(order.totalCents) - cents(order.shippingCents));
}

/** Panier de la fiche hors livraison : total des lignes moins la remise. Nul sans panier. */
function cartNetCents(row: Pick<ChatLeadRow, 'cartSnapshot'>): number | null {
  const cart = row.cartSnapshot;
  if (!cart || !Array.isArray(cart.items) || cart.items.length === 0) return null;
  return Math.max(0, cents(cart.totalCents) - cents(cart.discountCents));
}

/**
 * Panier affiché dans la liste. La commande passe avant le panier de la fiche.
 * Pur : l'offre est complétée ensuite (`attachOffers`).
 */
export function basketOf(
  order: OrderMoneyRow | null | undefined,
  chatRow?: Pick<ChatLeadRow, 'cartSnapshot' | 'upsellState'> | null,
): LeadBasket | null {
  if (order) {
    const upsellCents = cents(order.upsellCents);
    return {
      netCents: orderNetCents(order),
      currency: order.currency ?? chatRow?.cartSnapshot?.currency ?? 'MAD',
      source: 'order',
      upsell: upsellCents > 0 ? { state: 'ordered', upsellCents, offer: null } : null,
      orderArmId: order.upsellArmId ?? null,
    };
  }
  if (!chatRow) return null;
  const netCents = cartNetCents(chatRow);
  const state = chatRow.upsellState ?? null;
  const checked = state?.selected === true;
  if (netCents === null && !checked) return null;
  return {
    netCents: netCents ?? 0,
    currency: chatRow.cartSnapshot?.currency ?? 'MAD',
    source: 'cart',
    upsell: checked
      ? { state: 'checked', upsellCents: cents(state?.upsellCents), offer: state?.offerId ? { id: state.offerId, name: null, type: null } : null }
      : null,
    orderArmId: null,
  };
}

function matchesUpsellFilter(basket: LeadBasket | null, filters: LeadFilters): boolean {
  if (filters.upsell === 'with' && basket?.upsell?.state !== 'ordered') return false;
  if (filters.upsell === 'checked' && basket?.upsell?.state !== 'checked') return false;
  if (filters.arm && basket?.orderArmId !== filters.arm) return false;
  return true;
}

type Drizzle = NonNullable<ReturnType<typeof db>>;

/**
 * CO-36 — l'upsell est-il en service ? Les deux interrupteurs (D16), dans
 * l'ordre : la variable serveur (aucune requête si elle coupe), puis le réglage
 * de l'admin. Illisible (table absente, panne) : « coupé », sans bruit.
 */
async function readUpsellInService(drizzle: Drizzle): Promise<boolean> {
  if (!isUpsellEnvOn()) return false;
  try {
    return await upsellSettingsRepo.isEnabled(drizzle);
  } catch {
    return false;
  }
}

/** Noms et types des offres citées. Une panne ne casse pas l'écran : les identifiants restent. */
async function loadOffers(drizzle: Drizzle, ids: readonly string[]): Promise<Map<string, LeadUpsellOfferRef>> {
  const out = new Map<string, LeadUpsellOfferRef>();
  const unique = [...new Set(ids)];
  if (unique.length === 0) return out;
  try {
    const rows = await drizzle
      .select({ id: upsellOffer.id, name: upsellOffer.name, type: upsellOffer.type })
      .from(upsellOffer)
      .where(inArray(upsellOffer.id, unique));
    for (const row of rows) {
      if (unique.includes(row.id)) out.set(row.id, { id: row.id, name: row.name ?? null, type: row.type ?? null });
    }
  } catch (error) {
    logger.warn(UPSELL_LOG.adminStatsFailed, { screen: 'leads', step: 'offers', message: error instanceof Error ? error.message : String(error) });
  }
  return out;
}

/**
 * Complète l'offre des paniers avec upsell. Aucune requête quand aucun panier
 * n'a d'upsell (écran identique à celui d'avant).
 */
async function attachOffers(drizzle: Drizzle, baskets: Map<string, LeadBasket>, orderIdByLead: Map<string, string>): Promise<void> {
  const withUpsell = [...baskets.entries()].filter(([, basket]) => basket.upsell !== null);
  if (withUpsell.length === 0) return;
  const ordered = withUpsell.filter(([, basket]) => basket.upsell?.state === 'ordered');
  const offerIdByOrder = new Map<string, string>();
  if (ordered.length > 0) {
    try {
      const orderIds = ordered.flatMap(([leadId]) => orderIdByLead.get(leadId) ?? []);
      const lines = orderIds.length
        ? await drizzle
            .select({ orderId: schema.orderItems.orderId, lineKind: schema.orderItems.lineKind, upsellOfferId: schema.orderItems.upsellOfferId })
            .from(schema.orderItems)
            .where(and(eq(schema.orderItems.lineKind, 'upsell'), inArray(schema.orderItems.orderId, orderIds)))
        : [];
      for (const line of lines) {
        if (line.lineKind === 'upsell' && line.upsellOfferId && !offerIdByOrder.has(line.orderId)) offerIdByOrder.set(line.orderId, line.upsellOfferId);
      }
    } catch (error) {
      logger.warn(UPSELL_LOG.adminStatsFailed, { screen: 'leads', step: 'order_items', message: error instanceof Error ? error.message : String(error) });
    }
  }
  const offerIdOf = (leadId: string, basket: LeadBasket): string | null =>
    basket.upsell?.state === 'ordered' ? offerIdByOrder.get(orderIdByLead.get(leadId) ?? '') ?? null : basket.upsell?.offer?.id ?? null;
  const offers = await loadOffers(drizzle, withUpsell.flatMap(([leadId, basket]) => offerIdOf(leadId, basket) ?? []));
  for (const [leadId, basket] of withUpsell) {
    const offerId = offerIdOf(leadId, basket);
    if (basket.upsell && offerId) basket.upsell.offer = offers.get(offerId) ?? { id: offerId, name: null, type: null };
  }
}

/**
 * CHA-225 — Mappe l'outcome chat vers le statut Lead admin.
 * `pending`   → 'new'        (lead capté, pas encore traité)
 * `reached`   → 'contacted'  (rappelée, en cours)
 * `no-answer` → 'contacted'  (on a essayé, on retentera)
 * `converted` → 'converted'
 * `discarded` → 'lost'
 */
function chatOutcomeToLeadStatus(outcome: ChatLeadRow['outcome']): LeadStatus {
  switch (outcome) {
    case 'pending':
      return 'new';
    case 'reached':
    case 'no-answer':
      return 'contacted';
    case 'converted':
      return 'converted';
    case 'discarded':
      return 'lost';
    default:
      return 'new';
  }
}

/** Convertit un `chat_lead` en `Lead` pour l'affichage admin unifié. */
function chatLeadToLead(
  row: ChatLeadRow,
  outboundStatuses: LeadOutboundWebhookStatuses = {},
): Lead {
  const journey = computeLeadJourney(row, outboundStatuses);
  const isChatWidgetLead = row.source === 'chat_widget';
  const fullName = [row.firstName, row.lastName].filter(Boolean).join(' ').trim();
  return {
    id: row.id, // garde le préfixe `cl_…` pour disambiguation
    email: row.email ?? null,
    phone: row.phoneE164,
    name: fullName || row.firstName,
    city: row.shippingCity ?? null,
    country: row.shippingCountry ?? null,
    addressLine1: row.shippingAddressLine1 ?? null,
    addressLine2: row.shippingAddressLine2 ?? null,
    status: chatOutcomeToLeadStatus(row.outcome),
    source: isChatWidgetLead ? `chat:${row.triggerReason}` : row.source,
    consentMarketing: false,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    // CHA-229 — Permet à /admin/leads de wirer la QuickView conversation.
    // Les leads wizard réutilisent aussi chat_lead + session_id pour le FK,
    // mais ne doivent pas être présentés comme conversations chat.
    chatSessionId: isChatWidgetLead ? row.sessionId : null,
    journeyStage: journey.stage,
    dataPct: journey.dataPct,
    webhookSummary: journey.webhookSummary,
    gclid: row.gclid ?? null,
    utm: row.utm ?? null,
    referrer: row.referrer ?? null,
  };
}

/** Filtre côté mémoire un Lead unifié selon les filtres admin. */
function matchesLeadFilter(lead: Lead, filters: LeadFilters): boolean {
  if (filters.status && lead.status !== filters.status) return false;
  if (filters.from && lead.createdAt < filters.from) return false;
  if (filters.to && lead.createdAt > filters.to) return false;
  if (filters.search) {
    const q = filters.search.toLowerCase();
    const hay = [
      lead.email,
      lead.name,
      lead.phone,
      lead.city,
      lead.country,
      lead.addressLine1,
      lead.source,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

export interface LeadSourceCount {
  leads: number;
  purchases: number;
}

export interface LeadSourceStats {
  total: number;
  kinds: Array<LeadSourceCount & { key: LeadSourceKind }>;
  channels: Array<LeadSourceCount & { key: LeadSourceChannel }>;
}

export interface LeadListResult {
  rows: Array<Lead & { leadSource: LeadSource; basket: LeadBasket | null }>;
  total: number;
  page: number;
  pageSize: number;
  sourceStats: LeadSourceStats;
  /**
   * CO-36 — faux quand le service est coupé ET qu'aucune donnée d'upsell
   * n'existe (ni commande avec 2e kit ou bras, ni fiche entrée dans une
   * expérience) : la liste est alors celle d'avant, sans colonne « Panier » ni
   * filtre « Upsell », et les filtres `upsell` et `arm` sont ignorés.
   */
  upsellVisible: boolean;
}

export function sourceOf(lead: Lead): LeadSource {
  return classifyLeadSource({
    gclid: lead.gclid,
    utm: lead.utm,
    referrer: lead.referrer,
    createdAt: lead.createdAt,
  });
}

function isPurchased(lead: Lead): boolean {
  return lead.journeyStage === 'purchased' || lead.status === 'converted';
}

/**
 * Répartition calculée AVANT les filtres de source : cliquer un canal ne doit
 * pas faire disparaître les autres de la synthèse.
 */
function summarizeSources(leads: Lead[]): LeadSourceStats {
  const kinds = new Map<LeadSourceKind, LeadSourceCount>();
  const channels = new Map<LeadSourceChannel, LeadSourceCount>();
  const bump = <K,>(map: Map<K, LeadSourceCount>, key: K, purchased: boolean) => {
    const entry = map.get(key) ?? { leads: 0, purchases: 0 };
    entry.leads += 1;
    if (purchased) entry.purchases += 1;
    map.set(key, entry);
  };
  for (const lead of leads) {
    const source = sourceOf(lead);
    const purchased = isPurchased(lead);
    bump(kinds, source.kind, purchased);
    bump(channels, source.channel, purchased);
  }
  return {
    total: leads.length,
    kinds: [...kinds].map(([key, count]) => ({ key, ...count })),
    channels: [...channels]
      .map(([key, count]) => ({ key, ...count }))
      .sort((a, b) => b.leads - a.leads),
  };
}

/** Applique les filtres de source, puis pagine, à la fin de `listLeads`. */
function finishList(
  all: Lead[],
  filters: LeadFilters,
  baskets: ReadonlyMap<string, LeadBasket> = new Map(),
  upsellVisible = false,
): LeadListResult {
  const page = filters.page ?? 1;
  const pageSize = filters.pageSize ?? 25;
  const sourceStats = summarizeSources(all);
  const filtered =
    filters.channel || filters.kind
      ? all.filter((lead) => {
          const source = sourceOf(lead);
          return (
            (!filters.channel || source.channel === filters.channel) &&
            (!filters.kind || source.kind === filters.kind)
          );
        })
      : all;
  return {
    rows: filtered.slice((page - 1) * pageSize, page * pageSize).map((lead) => ({
      ...lead,
      leadSource: sourceOf(lead),
      basket: baskets.get(lead.id) ?? null,
    })),
    total: filtered.length,
    page,
    pageSize,
    sourceStats,
    upsellVisible,
  };
}

export async function listLeads(filters: LeadFilters = {}): Promise<LeadListResult> {
  const drizzle = db();
  if (drizzle) {
    // 1. Leads ecommerce historiques.
    const conditions = [] as ReturnType<typeof eq>[];
    if (filters.status) conditions.push(eq(schema.leads.status, filters.status));
    if (filters.from) conditions.push(gte(schema.leads.createdAt, filters.from));
    if (filters.to) conditions.push(lte(schema.leads.createdAt, filters.to));
    if (filters.search) {
      const q = `%${filters.search}%`;
      const search = or(
        ilike(schema.leads.email, q),
        ilike(schema.leads.name, q),
        ilike(schema.leads.phone, q),
      );
      if (search) conditions.push(search);
    }
    const where = conditions.length ? and(...conditions) : undefined;
    const ecommerceRows = await drizzle
      .select()
      .from(schema.leads)
      .where(where)
      .orderBy(desc(schema.leads.createdAt));

    // Les commandes wizard créent encore une row legacy `leads` pour le FK
    // `orders.lead_id`, tout en gardant la source de vérité funnel dans
    // `chat_lead`. Sans cette exclusion, /admin/leads affiche le même client
    // deux fois : legacy `new` + wizard `converted`.
    const orderLinks: OrderMoneyRow[] = await drizzle
      .select({
        id: schema.orders.id,
        leadId: schema.orders.leadId,
        chatLeadId: schema.orders.chatLeadId,
        // UPS-053 — colonne « Panier » : montant hors livraison, 2e kit, bras.
        totalCents: schema.orders.totalCents,
        shippingCents: schema.orders.shippingCents,
        currency: schema.orders.currency,
        upsellCents: schema.orders.upsellCents,
        upsellArmId: schema.orders.upsellArmId,
      })
      .from(schema.orders);
    const orderByChatLead = new Map<string, OrderMoneyRow>();
    const orderByLegacyLead = new Map<string, OrderMoneyRow>();
    for (const order of orderLinks) {
      if (order.chatLeadId && !orderByChatLead.has(order.chatLeadId)) orderByChatLead.set(order.chatLeadId, order);
      if (order.leadId && !orderByLegacyLead.has(order.leadId)) orderByLegacyLead.set(order.leadId, order);
    }
    const baskets = new Map<string, LeadBasket>();
    const orderIdByLead = new Map<string, string>();
    const keepBasket = (leadId: string, order: OrderMoneyRow | undefined, chatRow?: ChatLeadRow): void => {
      const basket = basketOf(order, chatRow);
      if (basket) baskets.set(leadId, basket);
      if (order?.id) orderIdByLead.set(leadId, order.id);
    };
    const legacyLeadIdsLinkedToWizard = new Set(
      orderLinks
        .filter((row) => row.chatLeadId)
        .map((row) => row.leadId),
    );

    // 2. Leads issus du chat (CHA-225). On charge tout puis on filtre
    //    en mémoire — le mapping outcome→status diffère et un UNION
    //    SQL deviendrait illisible. Volume attendu < 10k pour un seul
    //    écran admin, OK en pratique.
    const cdb = chatDb();
    const chatRows: Lead[] = [];
    // CO-36 — une donnée d'upsell existe-t-elle ? Lu sur ce qui est déjà chargé.
    let hasUpsellData = orderLinks.some((order) => cents(order.upsellCents) > 0 || Boolean(order.upsellArmId));
    if (cdb) {
      const all = await cdb
        .select()
        .from(chatLead)
        .orderBy(desc(chatLead.createdAt));
      const chatLeadRows = all as ChatLeadRow[];
      const ids = chatLeadRows.map((row) => row.id);
      const [step2Logs, step1AbandonLogs] = await Promise.all([
        listLatestOutboundLogsBySourceIds('lead-step2', ids),
        listLatestOutboundLogsBySourceIds('lead-step1-abandon', ids),
      ]);
      for (const row of chatLeadRows) {
        const mapped = chatLeadToLead(row, {
          step2: step2Logs.get(row.id)?.status,
          step1Abandon: step1AbandonLogs.get(row.id)?.status,
        });
        keepBasket(row.id, orderByChatLead.get(row.id), row);
        if (row.upsellState) hasUpsellData = true;
        if (matchesLeadFilter(mapped, filters)) chatRows.push(mapped);
      }
    }

    // 3. Merge + tri + pagination.
    const legacyRows = (ecommerceRows as Lead[]).filter((r) => !legacyLeadIdsLinkedToWizard.has(r.id));
    for (const row of legacyRows) keepBasket(row.id, orderByLegacyLead.get(row.id));
    // CO-36 — service coupé et aucune donnée : écran d'avant, filtres d'upsell ignorés.
    // Le réglage n'est lu que s'il reste à décider (aucune donnée en base).
    const upsellVisible = hasUpsellData || (await readUpsellInService(drizzle));
    const upsellFiltered = upsellVisible && Boolean(filters.upsell || filters.arm);
    const merged: Lead[] = [
      ...legacyRows
        .map((r) => ({
          ...r,
          // Lead.email peut désormais être null (chat leads). Pour les
          // leads ecommerce, on conserve la string (Drizzle infère
          // string mais on s'aligne sur le type unifié).
          email: r.email ?? null,
        })),
      ...chatRows,
    ].filter((lead) => !upsellFiltered || matchesUpsellFilter(baskets.get(lead.id) ?? null, filters));
    await attachOffers(drizzle, baskets, orderIdByLead);
    merged.sort((a, b) =>
      filters.sort === 'created_asc'
        ? a.createdAt.getTime() - b.createdAt.getTime()
        : b.createdAt.getTime() - a.createdAt.getTime(),
    );
    return finishList(merged, filters, baskets, upsellVisible);
  }
  // Mode mémoire (tests). Ne fusionne pas chat_lead — les tests qui
  // veulent l'union utilisent la branche DB drizzle ci-dessus.
  const store = memoryStore();
  const all = Array.from(store.leads.values());
  // Mode mémoire : ni service ni donnée d'upsell (CO-36) — les filtres d'upsell sont ignorés.
  const rows = all.filter((l) => matchesLeadFilter(l, filters));
  rows.sort((a, b) =>
    filters.sort === 'created_asc'
      ? a.createdAt.getTime() - b.createdAt.getTime()
      : b.createdAt.getTime() - a.createdAt.getTime(),
  );
  return finishList(rows, filters);
}

/**
 * Upsell de la fiche : lignes de la commande (nature, prix de référence,
 * offre), bras et expérience, état de la fiche sans commande. Rend `null` — et
 * ne lit rien — quand ni la commande ni la fiche ne portent de trace d'upsell.
 * Un nom introuvable (offre ou bras supprimé) laisse l'identifiant.
 */
async function loadLeadUpsell(
  drizzle: Drizzle | null,
  order: OrderMoneyRow | null,
  items: ReadonlyArray<Record<string, unknown>>,
  chatRow: ChatLeadRow | null,
): Promise<LeadUpsellDetail | null> {
  const state = chatRow?.upsellState ?? null;
  const upsellLines = items.filter((item) => item.lineKind === 'upsell');
  const armId = (order ? order.upsellArmId : null) ?? state?.armId ?? null;
  const hasOrderUpsell = Boolean(order) && (cents(order?.upsellCents) > 0 || upsellLines.length > 0);
  if (!hasOrderUpsell && !state && !(order && armId)) return null;

  const offerIds = [
    ...upsellLines.flatMap((item) => (typeof item.upsellOfferId === 'string' ? [item.upsellOfferId] : [])),
    ...(state?.offerId ? [state.offerId] : []),
  ];
  const offers = drizzle ? await loadOffers(drizzle, offerIds) : new Map<string, LeadUpsellOfferRef>();
  const offerRef = (offerId: unknown): LeadUpsellOfferRef | null =>
    typeof offerId === 'string' && offerId ? offers.get(offerId) ?? { id: offerId, name: null, type: null } : null;

  let arm: LeadUpsellDetail['arm'] = armId ? { id: armId, key: null, label: null, isControl: false } : null;
  const experimentId = state?.experimentId ?? null;
  let experiment: LeadUpsellDetail['experiment'] = experimentId ? { id: experimentId, name: null } : null;
  if (drizzle && armId) {
    try {
      const armRows = await drizzle
        .select({ id: upsellArm.id, key: upsellArm.key, label: upsellArm.label, isControl: upsellArm.isControl, experimentId: upsellArm.experimentId })
        .from(upsellArm)
        .where(eq(upsellArm.id, armId))
        .limit(1);
      const found = armRows.find((row) => row.id === armId);
      if (found) {
        arm = { id: found.id, key: found.key ?? null, label: found.label ?? null, isControl: found.isControl === true };
        const wanted = found.experimentId ?? experimentId;
        if (wanted) {
          const experimentRows = await drizzle
            .select({ id: upsellExperiment.id, name: upsellExperiment.name })
            .from(upsellExperiment)
            .where(eq(upsellExperiment.id, wanted))
            .limit(1);
          const row = experimentRows.find((entry) => entry.id === wanted);
          experiment = { id: wanted, name: row?.name ?? null };
        }
      }
    } catch (error) {
      logger.warn(UPSELL_LOG.adminStatsFailed, { screen: 'leads', step: 'arm', message: error instanceof Error ? error.message : String(error) });
    }
  }

  return {
    order: order
      ? {
          upsellCents: cents(order.upsellCents),
          units: items.reduce((sum, item) => sum + cents(item.quantity), 0),
          netCents: orderNetCents(order),
          lines: Object.fromEntries(
            items.map((item) => [
              String(item.id),
              {
                kind: item.lineKind === 'upsell' ? ('upsell' as const) : ('main' as const),
                compareAtUnitPriceCents: typeof item.compareAtUnitPriceCents === 'number' ? item.compareAtUnitPriceCents : null,
                offer: item.lineKind === 'upsell' ? offerRef(item.upsellOfferId) : null,
              },
            ]),
          ),
        }
      : null,
    state,
    cartNetCents: chatRow ? cartNetCents(chatRow) : null,
    currency: order?.currency ?? chatRow?.cartSnapshot?.currency ?? null,
    arm,
    experiment,
  };
}

/** L'upsell ne fait jamais échouer la fiche : en cas d'erreur, la fiche s'affiche comme avant. */
async function safeLeadUpsell(...args: Parameters<typeof loadLeadUpsell>): Promise<LeadUpsellDetail | null> {
  try {
    return await loadLeadUpsell(...args);
  } catch (error) {
    logger.warn(UPSELL_LOG.adminStatsFailed, { screen: 'leads', step: 'detail', message: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

export async function getLeadById(id: string): Promise<{
  lead: Lead;
  order: Order | null;
  items: OrderItem[];
  /** UPS-053 — nul sans trace d'upsell : la fiche s'affiche comme avant. */
  upsell: LeadUpsellDetail | null;
} | null> {
  const drizzle = db();
  // Les ids `cl_xxx` désignent des rows `chat_lead`. Depuis le wizard, cette
  // table porte aussi les leads checkout et peut avoir une commande liée via
  // `orders.chat_lead_id`.
  if (id.startsWith('cl_')) {
    const cdb = chatDb();
    if (!cdb) return null;
    const rows = await cdb
      .select()
      .from(chatLead)
      .where(eq(chatLead.id, id))
      .limit(1);
    const row = rows[0] as ChatLeadRow | undefined;
    if (!row) return null;
    const [step2Logs, step1AbandonLogs] = await Promise.all([
      listLatestOutboundLogsBySourceIds('lead-step2', [id]),
      listLatestOutboundLogsBySourceIds('lead-step1-abandon', [id]),
    ]);
    const lead = chatLeadToLead(row, {
      step2: step2Logs.get(id)?.status,
      step1Abandon: step1AbandonLogs.get(id)?.status,
    });
    if (!drizzle) return { lead, order: null, items: [], upsell: await safeLeadUpsell(null, null, [], row) };
    const orderRows = await drizzle
      .select()
      .from(schema.orders)
      .where(eq(schema.orders.chatLeadId, id))
      .limit(1);
    const order = orderRows[0] ?? null;
    const items = order
      ? await drizzle.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, order.id))
      : [];
    return {
      lead,
      order: order ? (order as Order) : null,
      items: items as OrderItem[],
      upsell: await safeLeadUpsell(drizzle, order, items, row),
    };
  }
  if (drizzle) {
    const leadRows = await drizzle
      .select()
      .from(schema.leads)
      .where(eq(schema.leads.id, id))
      .limit(1);
    const lead = leadRows[0];
    if (!lead) return null;
    const orderRows = await drizzle
      .select()
      .from(schema.orders)
      .where(eq(schema.orders.leadId, id))
      .limit(1);
    const order = orderRows[0] ?? null;
    const items = order
      ? await drizzle.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, order.id))
      : [];
    return {
      lead: { ...lead, email: lead.email ?? null },
      order: order ? (order as Order) : null,
      items: items as OrderItem[],
      upsell: await safeLeadUpsell(drizzle, order, items, null),
    };
  }
  const store = memoryStore();
  const lead = store.leads.get(id);
  if (!lead) return null;
  const order = Array.from(store.orders.values()).find((o) => o.leadId === id) ?? null;
  const items = order
    ? Array.from(store.orderItems.values()).filter((i) => i.orderId === order.id)
    : [];
  return { lead, order, items, upsell: null };
}

export async function createLead(input: {
  email: string;
  phone?: string | null;
  name?: string | null;
  source?: string | null;
  consentMarketing?: boolean;
}): Promise<Lead> {
  const now = new Date();
  const lead: Lead = {
    id: createId('l'),
    email: input.email.toLowerCase(),
    phone: input.phone ?? null,
    name: input.name ?? null,
    status: 'new',
    source: input.source ?? null,
    consentMarketing: input.consentMarketing ?? false,
    createdAt: now,
    updatedAt: now,
  };
  const drizzle = db();
  if (drizzle) {
    // CHA-225 — Le type `Lead.email` est désormais `string | null`
    // (les chat leads n'ont pas d'email). Mais `createLead` reçoit
    // toujours un `input.email` non-null, donc on caste sans risque.
    await drizzle.insert(schema.leads).values({ ...lead, email: lead.email! });
    return lead;
  }
  memoryStore().leads.set(lead.id, lead);
  return lead;
}

export async function updateLeadStatus(id: string, status: LeadStatus): Promise<Lead> {
  const drizzle = db();
  if (drizzle) {
    const updated = new Date();
    const rows = await drizzle
      .update(schema.leads)
      .set({ status, updatedAt: updated })
      .where(eq(schema.leads.id, id))
      .returning();
    const next = rows[0];
    if (!next) throw new Error(`Lead ${id} introuvable`);
    return next;
  }
  const store = memoryStore();
  const lead = store.leads.get(id);
  if (!lead) throw new Error(`Lead ${id} introuvable`);
  const next: Lead = { ...lead, status, updatedAt: new Date() };
  store.leads.set(id, next);
  return next;
}

const VALID_TRANSITIONS: Record<LeadStatus, LeadStatus[]> = {
  new: ['contacted', 'qualified', 'lost', 'archived'],
  contacted: ['qualified', 'lost', 'archived'],
  qualified: ['converted', 'lost', 'archived'],
  converted: ['archived'],
  lost: ['archived'],
  archived: [],
};

export function isValidTransition(from: LeadStatus, to: LeadStatus): boolean {
  const allowed = VALID_TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.includes(to);
}

export function nextValidStatuses(from: LeadStatus): LeadStatus[] {
  return VALID_TRANSITIONS[from] ?? [];
}
