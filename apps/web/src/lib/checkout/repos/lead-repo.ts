/**
 * CHA-230 — Repository chat_lead (wizard checkout).
 *
 * Sur-couche au `leadRepo` chat existant : on REUTILISE la même table
 * `chat_lead` mais avec les colonnes étendues funnel (cf. migration
 * 0016_chat_lead_funnel_extensions.sql).
 *
 * Cycle de vie wizard (4 étapes) :
 *   1. `createWizardLead`  → step 1 (Lead capture)
 *   2. `patchAddress`      → step 2 (Address)
 *   3. `patchPayment`      → step 3 (Payment)
 *   4. `markPurchased`     → finalisation order (`purchased_at`)
 *
 * `optInEmail` permet d'ajouter l'opt-in marketing après le thank-you
 * (step 4). Ne crée jamais un nouveau lead → mutation pure.
 */
import { and, eq, isNull, ne } from 'drizzle-orm';

import { requireChatDb } from '@/lib/chat/db/client';
import {
  chatLead,
  type ChatLeadInsert,
  type ChatLeadRow,
} from '@/lib/chat/db/schema';
import { createId } from '@/lib/ids';
import { computeIdentityHash } from '@/lib/chat/repos/identity-hash';
import { logger } from '@/lib/logging/logger';
import { composeCart } from '@/lib/upsell/compose-cart';
import { isUpsellEnvOn } from '@/lib/upsell/config';
import {
  UPSELL_LOG,
  upsellEligibilitySchema,
  upsellOfferLinesSchema,
  type UpsellLeadState,
  type UpsellOfferLine,
} from '@/lib/upsell/contracts';
import { upsellOffersRepo } from '@/lib/upsell/db/repos/offers';
import { upsellSettingsRepo } from '@/lib/upsell/db/repos/settings';
import type { UpsellOfferRow } from '@/lib/upsell/db/schema';

import { normalizePhoneToE164Maroc } from '../schemas/common';

export type WizardLeadRow = ChatLeadRow;

/** Panier de la fiche, tel que `chat_lead.cart_snapshot` le range. */
export type LeadCartSnapshot = NonNullable<ChatLeadRow['cartSnapshot']>;

// ─────────────────────────────────────────────────────────────────────────────
// Upsell « 2e kit » — panier de la fiche (D14, AR09, 10-crm-abandon/abandon.md §2)
// ─────────────────────────────────────────────────────────────────────────────

export interface LeadUpsellCartInput {
  /** Bras et présentation de la fiche (identifiants seulement). */
  experimentId: string;
  armId: string;
  presentationId: string | null;
  exposed: boolean;
  /** État de la case. */
  selected: boolean;
  /** Offre RELUE EN BASE et ses lignes validées : aucun prix ne vient du navigateur (D04). */
  offer: Pick<UpsellOfferRow, 'id' | 'key' | 'type' | 'crmLabel' | 'maxPerOrder' | 'eligibility'> | null;
  lines: readonly UpsellOfferLine[];
  /** Un code promo valide est appliqué (AR28) : choisit entre les deux prix de l'offre. */
  promoCodeApplied: boolean;
}

export interface LeadUpsellCart {
  /** Lignes principales, puis la ligne `kind: 'upsell'` si la case est cochée et l'offre servie. */
  cartSnapshot: LeadCartSnapshot;
  /** Total des lignes AVANT remise (contrat historique de `totalCents`). */
  cartTotalCents: number;
  upsellState: UpsellLeadState;
}

/**
 * Le panier de la fiche sans ses lignes d'upsell : les lignes principales. Pur.
 * Un panier sans ligne d'upsell ressort tel quel (même référence).
 */
export function stripLeadUpsellLines(cart: LeadCartSnapshot): LeadCartSnapshot {
  const main = composeCart(cart, null, null);
  return main ? main.cart : cart;
}

/**
 * Recompose le panier de la fiche : lignes principales du panier reçu, plus les
 * lignes de l'offre si la case est cochée — par `composeCart`, la même fonction
 * que le navigateur. `discountCents` et `couponCode` sont gardés ; la remise est
 * ramenée au total des lignes principales si elle le dépasse (AR06). Pur.
 */
export function composeLeadUpsellCart(cart: LeadCartSnapshot, input: LeadUpsellCartInput): LeadUpsellCart {
  const offerId = input.offer?.id ?? null;
  const eligibility = input.offer ? upsellEligibilitySchema.safeParse(input.offer.eligibility ?? {}) : null;
  const composed = composeCart(
    cart,
    offerId === null || input.presentationId === null
      ? null
      : {
          experimentId: input.experimentId,
          armId: input.armId,
          offerId,
          presentationId: input.presentationId,
          exposed: input.exposed,
          selected: input.selected,
          promoCodeApplied: input.promoCodeApplied,
        },
    input.offer
      ? {
          offerId: input.offer.id,
          key: input.offer.key,
          type: input.offer.type,
          crmLabel: input.offer.crmLabel,
          currency: cart.currency,
          maxPerOrder: input.offer.maxPerOrder,
          // Lignes rangées : sans devis signé (le panier de la fiche n'en porte pas).
          lines: input.lines.map(({ priceQuote: _quote, ...line }) => line),
          mainSkus: eligibility?.success ? eligibility.data.mainSkus : [],
        }
      : null,
  );
  let snapshot: LeadCartSnapshot = composed ? composed.cart : cart;
  const mainSubtotalCents = composed ? composed.mainSubtotalCents : cart.totalCents;
  if (typeof snapshot.discountCents === 'number' && snapshot.discountCents > mainSubtotalCents) {
    snapshot = { ...snapshot, discountCents: mainSubtotalCents };
  }
  const applied = composed?.upsellApplied === true;
  return {
    cartSnapshot: snapshot,
    cartTotalCents: snapshot.totalCents,
    upsellState: {
      experimentId: input.experimentId,
      armId: input.armId,
      offerId,
      presentationId: input.presentationId,
      exposed: input.exposed,
      selected: applied,
      upsellCents: applied && composed ? composed.upsellCents : 0,
    },
  };
}

/**
 * Le code est-il un code promo valide (AR28, AR31) ? Un crédit de fidélité ne
 * compte pas. Même vérification que la commande (`resolveRedeemableCode`).
 */
export async function isPromoCodeApplied(code: string | null | undefined, now: Date = new Date()): Promise<boolean> {
  if (typeof code !== 'string' || code.trim() === '') return false;
  const { resolveRedeemableCode } = await import('@/lib/coupons/promo-code');
  const check = await resolveRedeemableCode(code, now);
  return check.valid && check.kind === 'promo';
}

/**
 * AR09 — au renvoi de l'étape 1, le SERVEUR recompose le panier de la fiche
 * avec `chat_lead.upsell_state` : lignes principales reçues, plus la ligne
 * d'upsell relue de l'offre si la case était cochée. Un retour à l'étape 1
 * n'efface donc pas le choix, et une ligne d'upsell envoyée par le navigateur
 * n'est jamais rangée telle quelle (D04).
 *
 * Service coupé (variable, puis réglage) : aucune lecture de l'upsell ; le
 * panier reçu est rangé sans ligne d'upsell — pour un panier d'aujourd'hui,
 * c'est le panier reçu, inchangé. Ne lève jamais : en cas de panne, les lignes
 * principales sont rangées et l'étape 1 continue (R1).
 */
async function recomposeCartOnResend(
  id: string,
  received: LeadCartSnapshot,
): Promise<{ cartSnapshot: LeadCartSnapshot; upsellState?: UpsellLeadState }> {
  const main = stripLeadUpsellLines(received);
  try {
    if (!isUpsellEnvOn()) return { cartSnapshot: main };
    if (!(await upsellSettingsRepo.isEnabled())) return { cartSnapshot: main };
    const db = requireChatDb();
    const [existing] = await db
      .select({ purchasedAt: chatLead.purchasedAt, upsellState: chatLead.upsellState })
      .from(chatLead)
      .where(eq(chatLead.id, id))
      .limit(1);
    const state = existing?.upsellState ?? null;
    if (!existing || existing.purchasedAt !== null || !state || !state.selected) return { cartSnapshot: main };

    const offer = state.offerId ? await upsellOffersRepo.getById(state.offerId) : null;
    const lines = offer ? upsellOfferLinesSchema.safeParse(offer.lines) : null;
    const servable = offer !== null && offer.status === 'active' && lines?.success === true;
    const composed = composeLeadUpsellCart(main, {
      experimentId: state.experimentId,
      armId: state.armId,
      presentationId: state.presentationId,
      exposed: state.exposed,
      selected: servable,
      offer: servable ? offer : null,
      lines: servable && lines?.success ? lines.data : [],
      promoCodeApplied: servable ? await isPromoCodeApplied(main.couponCode) : false,
    });
    // L'offre n'est plus vendable : le choix tombe, l'état de la fiche le dit.
    return { cartSnapshot: composed.cartSnapshot, upsellState: composed.upsellState };
  } catch (error) {
    logger.warn(UPSELL_LOG.stateFailed, { leadId: id, step: 'recompose', error: error instanceof Error ? error.message : String(error) });
    return { cartSnapshot: main };
  }
}

export interface CreateWizardLeadInput {
  /** Phone Maroc 9 chiffres OU déjà E.164 (+212...). Toujours stocké normalisé. */
  phone: string;
  firstName: string;
  consentVersion: string;
  language: string;
  visitorId: string;
  sessionId: string;

  formId: string;
  formMode: NonNullable<ChatLeadRow['formMode']>;
  variantKey?: ChatLeadRow['variantKey'];
  source: NonNullable<ChatLeadRow['source']>;

  cartSnapshot?: ChatLeadRow['cartSnapshot'];

  page?: string | null;
  referrer?: string | null;
  utm?: Record<string, string> | null;
  gclid?: string | null;
  fbp?: string | null;
  fbc?: string | null;
}

export class InvalidPhoneError extends Error {
  constructor() {
    super('Numéro de téléphone invalide (Maroc attendu).');
    this.name = 'InvalidPhoneError';
  }
}

export const wizardLeadRepo = {
  /**
   * Step 1 — crée le lead côté wizard. Le téléphone est normalisé E.164
   * AVANT insert pour garantir l'unicité applicative par numéro.
   * Si un lead existe déjà pour cette session avec la même identité
   * (phone + name), retourne le lead existant sans créer de doublon.
   * Si l'identité diffère, un nouveau lead est créé (multi-identité).
   */
  async createWizardLead(input: CreateWizardLeadInput): Promise<ChatLeadRow> {
    const phoneE164 = normalizePhoneToE164Maroc(input.phone);
    if (!phoneE164) throw new InvalidPhoneError();

    const db = requireChatDb();
    const id = createId('cl');
    const now = new Date();
    const identityHash = computeIdentityHash(phoneE164, input.firstName.trim());
    // Upsell : une fiche neuve n'a pas de choix enregistré ; une ligne d'upsell
    // venue du navigateur n'est pas rangée (panier sans upsell : inchangé).
    const cartSnapshot = input.cartSnapshot ? stripLeadUpsellLines(input.cartSnapshot) : null;
    const insert: ChatLeadInsert = {
      id,
      sessionId: input.sessionId,
      visitorId: input.visitorId,
      firstName: input.firstName.trim(),
      phoneE164,
      phoneRaw: input.phone,
      consentVersion: input.consentVersion,
      consentAt: now,
      language: input.language,
      // Pas de `wizard_flow` côté enum legacy chat — on utilise
      // `purchase-intent` (le wizard est par définition un achat).
      triggerReason: 'purchase-intent',
      source: input.source,
      page: input.page ?? null,
      referrer: input.referrer ?? null,
      utm: input.utm ?? null,
      formId: input.formId,
      formMode: input.formMode,
      variantKey: input.variantKey ?? null,
      cartSnapshot,
      cartTotalCents: cartSnapshot?.totalCents ?? null,
      cartCurrency: cartSnapshot?.currency ?? null,
      lastTouchedStep: 'lead',
      leadCapturedAt: now,
      gclid: input.gclid ?? null,
      fbp: input.fbp ?? null,
      fbc: input.fbc ?? null,
      identityHash,
    };
    const rows = await db
      .insert(chatLead)
      .values(insert)
      .onConflictDoNothing({ target: [chatLead.sessionId, chatLead.identityHash] })
      .returning();
    if (rows.length > 0) return rows[0]!;
    // Conflict: a lead with this session+identity already exists. Fetch it.
    const existing = await db
      .select()
      .from(chatLead)
      .where(and(eq(chatLead.sessionId, input.sessionId), eq(chatLead.identityHash, identityHash)))
      .limit(1);
    const found = existing[0]!;
    if (!found.purchasedAt) return found;
    // La fiche existante a déjà commandé : la réutiliser ferait écrire la
    // nouvelle adresse sur la commande passée. Nouvelle fiche, avec une
    // identité salée par son id pour passer l'index unique (session,
    // identité), comme `upsertWizardLead`.
    const fresh = await db
      .insert(chatLead)
      .values({
        ...insert,
        identityHash: computeIdentityHash(phoneE164, `${insert.firstName}:${id}`),
      })
      .returning();
    return fresh[0]!;
  },

  /**
   * OWBS — upsert-by-leadId (ADR-0002). Le `id` est fourni par le client
   * (`cl_…`) AVANT tout appel réseau, ce qui rend les étapes indépendantes et
   * autorise l'envoi en tâche de fond (idempotent au rejeu/désordre).
   *
   * Sémantique : INSERT … ON CONFLICT (id) DO UPDATE en **fill-forward** —
   * on rafraîchit les champs de capture mais on **préserve** la progression
   * (`leadCapturedAt`, `lastTouchedStep`, et les colonnes adresse/paiement qui
   * ne sont pas écrites ici). La cohérence `visitorId` est contrôlée en amont
   * par le service (anti-collision inter-visiteurs).
   *
   * @see docs/checkout-leads-background-2026-06-01/00-conception/decisions/ADR-0002-client-leadid-upsert.md
   */
  async upsertWizardLead(
    id: string,
    input: CreateWizardLeadInput,
  ): Promise<ChatLeadRow> {
    const phoneE164 = normalizePhoneToE164Maroc(input.phone);
    if (!phoneE164) throw new InvalidPhoneError();

    const db = requireChatDb();
    const now = new Date();
    let identityHash = computeIdentityHash(phoneE164, input.firstName.trim());
    // Seconde commande de la même personne dans la session : l'index unique
    // (session, identité) refuserait cette nouvelle fiche, et le client, qui a
    // déjà avancé avec son `id`, ne pourrait plus commander.
    const [twin] = await db
      .select({ id: chatLead.id })
      .from(chatLead)
      .where(
        and(
          eq(chatLead.sessionId, input.sessionId),
          eq(chatLead.identityHash, identityHash),
          ne(chatLead.id, id),
        ),
      )
      .limit(1);
    if (twin) identityHash = computeIdentityHash(phoneE164, `${input.firstName.trim()}:${id}`);
    // Upsell (AR09) : le panier rangé est recomposé par le serveur avec le choix
    // déjà enregistré sur la fiche ; sans upsell, c'est le panier reçu.
    const recomposed = input.cartSnapshot ? await recomposeCartOnResend(id, input.cartSnapshot) : null;
    const cartSnapshot = recomposed?.cartSnapshot ?? null;
    const insert: ChatLeadInsert = {
      id,
      sessionId: input.sessionId,
      visitorId: input.visitorId,
      firstName: input.firstName.trim(),
      phoneE164,
      phoneRaw: input.phone,
      consentVersion: input.consentVersion,
      consentAt: now,
      language: input.language,
      triggerReason: 'purchase-intent',
      source: input.source,
      page: input.page ?? null,
      referrer: input.referrer ?? null,
      utm: input.utm ?? null,
      formId: input.formId,
      formMode: input.formMode,
      variantKey: input.variantKey ?? null,
      cartSnapshot,
      cartTotalCents: cartSnapshot?.totalCents ?? null,
      cartCurrency: cartSnapshot?.currency ?? null,
      lastTouchedStep: 'lead',
      leadCapturedAt: now,
      gclid: input.gclid ?? null,
      fbp: input.fbp ?? null,
      fbc: input.fbc ?? null,
      identityHash,
    };
    // Fill-forward : on NE met PAS à jour leadCapturedAt / lastTouchedStep /
    // colonnes adresse-paiement → la progression du lead est préservée.
    const rows = await db
      .insert(chatLead)
      .values(insert)
      .onConflictDoUpdate({
        target: chatLead.id,
        set: {
          firstName: insert.firstName,
          phoneE164,
          phoneRaw: insert.phoneRaw,
          consentVersion: insert.consentVersion,
          language: insert.language,
          source: insert.source,
          page: insert.page,
          referrer: insert.referrer,
          utm: insert.utm,
          formId: insert.formId,
          formMode: insert.formMode,
          variantKey: insert.variantKey,
          cartSnapshot: insert.cartSnapshot,
          cartTotalCents: insert.cartTotalCents,
          cartCurrency: insert.cartCurrency,
          ...(recomposed?.upsellState ? { upsellState: recomposed.upsellState } : {}),
          gclid: insert.gclid,
          fbp: insert.fbp,
          fbc: insert.fbc,
          identityHash,
          updatedAt: now,
        },
        // Fiche déjà convertie : figée (même règle que `patchAddress`).
        setWhere: isNull(chatLead.purchasedAt),
      })
      .returning();
    if (rows[0]) return rows[0];
    const [frozen] = await db.select().from(chatLead).where(eq(chatLead.id, id)).limit(1);
    return frozen!;
  },

  async getById(id: string): Promise<ChatLeadRow | null> {
    const db = requireChatDb();
    const rows = await db.select().from(chatLead).where(eq(chatLead.id, id)).limit(1);
    return rows[0] ?? null;
  },

  /**
   * Step 2 — patch adresse (city, addressLine1, …).
   *
   * Note : `shippingMode` est stocké côté `orders` à la création (pas
   * sur `chat_lead`). Ce repo persiste uniquement les coordonnées.
   * Renvoie `null` si la fiche n'existe pas OU a déjà commandé.
   */
  async patchAddress(
    id: string,
    patch: {
      city: string;
      addressLine1: string;
      addressLine2?: string | null;
      postalCode?: string | null;
      country: string;
      notes?: string | null;
    },
  ): Promise<ChatLeadRow | null> {
    const db = requireChatDb();
    const now = new Date();
    const rows = await db
      .update(chatLead)
      .set({
        shippingCity: patch.city,
        shippingAddressLine1: patch.addressLine1,
        shippingAddressLine2: patch.addressLine2 ?? null,
        shippingPostalCode: patch.postalCode ?? null,
        shippingCountry: patch.country,
        shippingNotes: patch.notes ?? null,
        lastTouchedStep: 'address',
        addressCompletedAt: now,
        updatedAt: now,
      })
      // Une fiche qui a commandé est figée : l'adresse de la commande passée
      // ne doit jamais être réécrite (`orders` ne stocke pas d'adresse).
      .where(and(eq(chatLead.id, id), isNull(chatLead.purchasedAt)))
      .returning();
    return rows[0] ?? null;
  },

  /**
   * Step 2 en cours de saisie — met à jour les seuls champs reçus.
   *
   * Ne pose PAS `addressCompletedAt` : il autorise la création de commande et
   * retire le lead du scanner `lead.step1_abandoned`. Une commande passée fige
   * la fiche : un envoi retardé ne doit pas écraser l'adresse validée.
   */
  async patchAddressDraft(
    id: string,
    patch: { city?: string; addressLine1?: string; notes?: string },
  ): Promise<ChatLeadRow | null> {
    const db = requireChatDb();
    const now = new Date();
    const rows = await db
      .update(chatLead)
      .set({
        ...(patch.city !== undefined ? { shippingCity: patch.city } : {}),
        ...(patch.addressLine1 !== undefined ? { shippingAddressLine1: patch.addressLine1 } : {}),
        ...(patch.notes !== undefined ? { shippingNotes: patch.notes } : {}),
        lastTouchedStep: 'address',
        updatedAt: now,
      })
      .where(and(eq(chatLead.id, id), isNull(chatLead.purchasedAt)))
      .returning();
    return rows[0] ?? null;
  },

  /**
   * Upsell « 2e kit » — une seule écriture à chaque coche ou décoche (D14,
   * abandon.md §2) : `cart_snapshot`, `cart_total_cents`, `upsell_state`.
   * `last_touched_step` n'est pas modifié. Une fiche qui a commandé est figée,
   * comme pour l'adresse : renvoie `null`, rien n'est écrit. Sans panier
   * (`cartSnapshot` absent), seul l'état est écrit.
   */
  async patchUpsell(
    id: string,
    patch: { upsellState: UpsellLeadState; cartSnapshot?: LeadCartSnapshot; now?: Date },
  ): Promise<ChatLeadRow | null> {
    const db = requireChatDb();
    const now = patch.now ?? new Date();
    const rows = await db
      .update(chatLead)
      .set({
        upsellState: patch.upsellState,
        ...(patch.cartSnapshot
          ? { cartSnapshot: patch.cartSnapshot, cartTotalCents: patch.cartSnapshot.totalCents }
          : {}),
        updatedAt: now,
      })
      .where(and(eq(chatLead.id, id), isNull(chatLead.purchasedAt)))
      .returning();
    return rows[0] ?? null;
  },

  /** Step 3 — patch préférence paiement. */
  async patchPayment(
    id: string,
    patch: { paymentMethod: NonNullable<ChatLeadRow['preferredPaymentMethod']> },
  ): Promise<ChatLeadRow | null> {
    const db = requireChatDb();
    const now = new Date();
    const rows = await db
      .update(chatLead)
      .set({
        preferredPaymentMethod: patch.paymentMethod,
        lastTouchedStep: 'payment',
        paymentSelectedAt: now,
        updatedAt: now,
      })
      .where(eq(chatLead.id, id))
      .returning();
    return rows[0] ?? null;
  },

  /** Marque le lead converti (purchased_at + last_touched_step=thank_you). */
  async markPurchased(id: string): Promise<ChatLeadRow | null> {
    const db = requireChatDb();
    const now = new Date();
    const rows = await db
      .update(chatLead)
      .set({
        lastTouchedStep: 'thank_you',
        purchasedAt: now,
        outcome: 'converted',
        updatedAt: now,
      })
      .where(eq(chatLead.id, id))
      .returning();
    return rows[0] ?? null;
  },

  /** Step 4 — opt-in email (après thank-you). */
  async optInEmail(
    id: string,
    patch: { email: string; emailConsent: true },
  ): Promise<ChatLeadRow | null> {
    const db = requireChatDb();
    const rows = await db
      .update(chatLead)
      .set({
        email: patch.email.trim().toLowerCase(),
        emailConsent: patch.emailConsent,
        updatedAt: new Date(),
      })
      .where(eq(chatLead.id, id))
      .returning();
    return rows[0] ?? null;
  },

  async stampStep2Webhook(id: string, at: Date = new Date()): Promise<void> {
    const db = requireChatDb();
    await db
      .update(chatLead)
      .set({ step2WebhookAt: at, updatedAt: at })
      .where(eq(chatLead.id, id));
  },

  async stampStep1AbandonWebhook(id: string, at: Date = new Date()): Promise<void> {
    const db = requireChatDb();
    await db
      .update(chatLead)
      .set({ step1AbandonWebhookAt: at, updatedAt: at })
      .where(eq(chatLead.id, id));
  },
};
