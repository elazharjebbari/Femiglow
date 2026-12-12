// @vitest-environment node
/**
 * Commande avec ligne d'upsell, sur le vrai SQL (UPS-028) : `createOrder` contre
 * un PostgreSQL en mémoire où la migration de l'upsell est jouée.
 *
 * Réels : catalogue, stock, coupons, crédits de fidélité, tables de l'upsell,
 * devis signés. Remplacés : les frais de livraison (valeur du cas) et la
 * variable `CHECKOUT_UPSELL` (lue une fois au chargement de `lib/env`).
 *
 * Les cas chiffrés sont ceux de `07-prix-commande/cas-de-prix.csv`. Trois cas
 * sont portés par les fichiers d'UPS-029 : P26 et P27 (doublon), P28 (stock).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CartSnapshot } from '@/lib/checkout/schemas/common';
import { signPriceQuote } from '@/lib/checkout/price-quote';
import { couponEvents, couponGrants, coupons, leads, productStock } from '@/lib/db/schema';
import { loadUpsellPriceCases, type UpsellPriceCase } from '@/lib/upsell/__fixtures__';
import { composeCart } from '@/lib/upsell/compose-cart';
import type { UpsellOfferLine, UpsellOfferPublic, UpsellSelection } from '@/lib/upsell/contracts';
import { upsellAssignmentsRepo } from '@/lib/upsell/db/repos/assignments';
import { signUpsellQuote, UPSELL_QUOTE_TTL_MS } from '@/lib/upsell/offer-quote';
import { createUpsellTestDb, type UpsellTestDb } from '@/test/upsell/pglite';

const switches = vi.hoisted(() => ({ envOn: true, shippingCents: 3500 }));

vi.mock('@/lib/upsell/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/upsell/config')>();
  return { ...actual, isUpsellEnvOn: () => switches.envOn };
});
vi.mock('@/lib/checkout/shipping-fee-server', () => ({
  resolveShippingCents: async () => switches.shippingCents,
}));

import {
  PriceMismatchError,
  UpsellInvalidInputError,
  UpsellUnavailableError,
  orderRepo,
  type CreateOrderInput,
} from './order-repo';

const SECRET = 'secret-de-test-pour-les-devis-0123456789';
const KIT = 'FEMI-KIT-100';
const KIT_VARIANT = 'pvar_kit0000000000001';
const SERUM = 'FEMI-SERUM-30';
const OFFER = 'uof_duomaman000000000001';
const PRESENTATION = 'upr_cartecase00000000001';
const EXPERIMENT = 'uex_duolancement00000001';
const ARM_CONTROL = 'uar_temoin00000000000001';
const ARM_A = 'uar_brasa000000000000001';
const LEAD = 'cl_test00000000000000001';
const PHONE = '+212600000101';

let bench: UpsellTestDb;
let leadSeq = 0;

const q = <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => bench.client.query<T>(sql, params);

function offerLine(over: Partial<UpsellOfferLine> = {}): UpsellOfferLine {
  return {
    sku: KIT,
    quantity: 1,
    unitPriceCents: 9900,
    unitPriceWithCodeCents: 5900,
    compareAtUnitPriceCents: null,
    compareAtSource: 'main_net',
    ...over,
  };
}

async function setOffer(over: { status?: string; type?: string; lines?: UpsellOfferLine[]; eligibility?: unknown } = {}) {
  await q(
    `UPDATE upsell_offer SET status = $2, type = $3, lines = $4::jsonb, eligibility = $5::jsonb WHERE id = $1`,
    [
      OFFER,
      over.status ?? 'active',
      over.type ?? 'extra_unit',
      JSON.stringify(over.lines ?? [offerLine()]),
      JSON.stringify(over.eligibility ?? {}),
    ],
  );
}

async function newLead(arm: string | null = ARM_A): Promise<string> {
  leadSeq += 1;
  const id = `cl_autre${String(leadSeq).padStart(16, "0")}`;
  await q(`INSERT INTO chat_lead (id, phone_e164, first_name) VALUES ($1, $2, 'Test')`, [id, `+2126${String(leadSeq).padStart(8, '0')}`]);
  if (arm) {
    await upsellAssignmentsRepo.insertIfAbsent({
      experimentId: EXPERIMENT,
      armId: arm,
      chatLeadId: id,
      anonymousId: null,
      locale: 'fr',
      device: 'mobile',
      now: new Date(),
    });
  }
  return id;
}

async function addCoupon(over: { id: string; code: string | null; mode: 'code' | 'auto'; value: number; type?: string; endsAt?: string | null }) {
  await q(
    `INSERT INTO coupons (id, label, code, type, mode, status, value_kind, value_amount, target, currency, eligibility, ends_at, stackable, usage_scope, usage_count, holdout_pct, priority, created_at)
     VALUES ($1, $1, $2, $3, $4, 'active', 'fixed_amount', $5, 'product_price', 'MAD', '{}'::jsonb, $6, false, 'unlimited', 0, 0, 0, now())`,
    [over.id, over.code, over.type ?? (over.mode === 'auto' ? 'welcome_auto' : 'campaign'), over.mode, over.value, over.endsAt ?? null],
  );
}

async function addCredit(code: string, valueCents: number) {
  await q(`INSERT INTO coupon_grants (id, code, status, value_cents, currency) VALUES ($1, $1, 'issued', $2, 'MAD')`, [code, valueCents]);
}

type Item = CreateOrderInput['items'][number];

function kitItem(over: Partial<Item> = {}): Item {
  return { sku: KIT, name: 'Pack FemiGlow', quantity: 1, unitPriceCents: 19900, ...over };
}

function upsellItem(over: Partial<Item> = {}): Item {
  return { sku: KIT, name: 'Kit duo', quantity: 1, unitPriceCents: 5900, kind: 'upsell', ...over };
}

function orderInput(over: Partial<CreateOrderInput> & Pick<CreateOrderInput, 'items' | 'expectedTotalCents'>): CreateOrderInput {
  return {
    chatLeadId: LEAD,
    contact: { phoneE164: PHONE, firstName: 'Test' },
    currency: 'MAD',
    paymentMethod: 'cod',
    shippingMode: 'standard',
    shippingCity: 'Casablanca',
    formContext: { formId: 'wizard_kit', formMode: 'wizard_embed', variantKey: 'A' },
    ...over,
  };
}

async function caught(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error('une erreur était attendue');
}

const stock = async (variantId = KIT_VARIANT) =>
  (await q<{ available: number; reserved: number }>(`SELECT available, reserved FROM product_stock WHERE variant_id = $1`, [variantId])).rows[0];

const orderCount = async () => (await q<{ n: number }>(`SELECT count(*)::int AS n FROM orders`)).rows[0]?.n;

beforeAll(async () => {
  bench = await createUpsellTestDb({ bind: true, extraTables: [leads, productStock, coupons, couponGrants, couponEvents] });
});

afterAll(async () => {
  await bench.close();
});

beforeEach(async () => {
  switches.envOn = true;
  switches.shippingCents = 3500;
  process.env.PRICE_QUOTE_SECRET = SECRET;
  await bench.client.exec(
    `TRUNCATE upsell_decision_log, upsell_assignment, upsell_arm, upsell_experiment, upsell_presentation, upsell_offer,
       order_items, orders, chat_lead, leads, product_stock, product_variants, products, coupons, coupon_grants, coupon_events CASCADE`,
  );
  await q(`UPDATE upsell_settings SET enabled = true WHERE id = 'default'`);
  await q(`INSERT INTO products (id, slug, title) VALUES ('p_kit', 'kit', 'Pack FemiGlow'), ('p_serum', 'serum', 'Sérum FemiGlow')`);
  await q(
    `INSERT INTO product_variants (id, product_id, sku, label, price_cents, promo_price_cents, currency)
     VALUES ($1, 'p_kit', $2, 'Kit', 19900, NULL, 'MAD')`,
    [KIT_VARIANT, KIT],
  );
  await q(`INSERT INTO product_stock (variant_id, sku, available, reserved, threshold_low, sell_when_out) VALUES ($1, $2, 500, 0, 5, true)`, [
    KIT_VARIANT,
    KIT,
  ]);
  await q(
    `INSERT INTO upsell_offer (id, key, name, type, status, lines, eligibility, crm_label) VALUES ($1, 'duo-maman', 'Duo', 'extra_unit', 'active', $2::jsonb, '{}'::jsonb, 'Kit duo')`,
    [OFFER, JSON.stringify([offerLine()])],
  );
  await q(
    `INSERT INTO upsell_presentation (id, offer_id, name, template, status, version) VALUES ($1, $2, 'Carte', 'carte_case', 'published', 1)`,
    [PRESENTATION, OFFER],
  );
  await q(`INSERT INTO upsell_experiment (id, key, name, status, started_at) VALUES ($1, 'duo-lancement', 'Lancement', 'running', now())`, [
    EXPERIMENT,
  ]);
  await q(
    `INSERT INTO upsell_arm (id, experiment_id, key, label, is_control, presentation_id, base_weight_bp, weight_bp) VALUES
       ($1, $3, 'temoin', 'Témoin', true, NULL, 5000, 5000), ($2, $3, 'a', 'Carte', false, $4, 5000, 5000)`,
    [ARM_CONTROL, ARM_A, EXPERIMENT, PRESENTATION],
  );
  await q(`INSERT INTO chat_lead (id, phone_e164, first_name) VALUES ($1, $2, 'Test')`, [LEAD, PHONE]);
  await upsellAssignmentsRepo.insertIfAbsent({
    experimentId: EXPERIMENT,
    armId: ARM_A,
    chatLeadId: LEAD,
    anonymousId: null,
    locale: 'fr',
    device: 'mobile',
    now: new Date(),
  });
  await addCoupon({ id: 'cpn_glow99', code: 'GLOW99', mode: 'code', value: 10000 });
});

// ─────────────────────────────────────────────────────────────────────────────
// Les cas de cas-de-prix.csv
// ─────────────────────────────────────────────────────────────────────────────

const CAS = loadUpsellPriceCases();
const HORS_FICHIER = new Set(['P26', 'P27', 'P28']);
const promoValide = (cas: UpsellPriceCase): boolean => cas.natureCode.split('+').includes('promo');

/** Ligne d'offre en base pour le cas. P22 et P23 : offre d'un autre produit. */
function ligneOffreDuCas(cas: UpsellPriceCase): UpsellOfferLine {
  const autreProduit = cas.id === 'P22' || cas.id === 'P23';
  return offerLine({
    sku: autreProduit ? SERUM : KIT,
    unitPriceCents: cas.prixOffreSansCodeCents ?? 9900,
    unitPriceWithCodeCents: cas.prixOffreAvecCodeCents,
  });
}

/** Pose en base ce que le cas décrit, puis rend la demande que le navigateur enverrait. */
async function preparer(cas: UpsellPriceCase): Promise<CreateOrderInput> {
  switches.shippingCents = cas.livraisonCents;
  const ligne = ligneOffreDuCas(cas);
  const autreProduit = ligne.sku === SERUM;

  // Codes : un seul code par demande. P35 (code promo + crédit de fidélité) ne
  // peut pas s'envoyer en deux codes : il est joué comme un code promo de la
  // valeur cumulée, ce qui vérifie la règle « un code promo est appliqué ».
  if (cas.natureCode === 'credit' && cas.code) await addCredit(cas.code, cas.valeurCodeCents);
  if (cas.id === 'P35') await q(`UPDATE coupons SET value_amount = $1 WHERE id = 'cpn_glow99'`, [cas.valeurCodeCents]);
  if (cas.id === 'P34') await q(`UPDATE coupons SET ends_at = now() - interval '1 day' WHERE id = 'cpn_glow99'`);
  // P25 : coupon d'accueil automatique, le kit est résolu à 179 MAD sans code.
  if (cas.id === 'P25') await addCoupon({ id: 'cpn_accueil', code: null, mode: 'auto', value: 19900 - cas.prixKitCents });
  const couponCode = cas.id === 'P35' ? 'GLOW99' : cas.code;

  if (cas.id === 'P22') {
    await q(`INSERT INTO product_variants (id, product_id, sku, label, price_cents, currency) VALUES ('pvar_serum000000000001', 'p_serum', $1, 'Sérum', 12900, 'MAD')`, [SERUM]);
    await q(`INSERT INTO product_stock (variant_id, sku, available, reserved, threshold_low, sell_when_out) VALUES ('pvar_serum000000000001', $1, 50, 0, 5, true)`, [SERUM]);
  }

  // Devis : signé avec les prix que la page a servis (ceux du navigateur).
  const prixServi = cas.id === 'P14' || cas.id === 'P15' ? 5900 : ligne.unitPriceWithCodeCents;
  const quoteInput = { off: OFFER, sku: ligne.sku, unit: ligne.unitPriceCents, unitc: prixServi, qty: 1, cmp: null, cur: 'MAD' };
  let priceQuote: string | undefined;
  if (cas.devisOffre === 'valide' || cas.devisOffre === 'valide_ancien_prix') priceQuote = signUpsellQuote(quoteInput) ?? undefined;
  if (cas.devisOffre === 'expire') priceQuote = signUpsellQuote(quoteInput, Date.now() - UPSELL_QUOTE_TTL_MS - 60_000) ?? undefined;
  if (cas.devisOffre === 'devis_du_kit') {
    priceQuote = signPriceQuote({ sku: KIT, unit: 19900, cur: 'MAD', save: 0, cpn: null, base: 19900, promo: null }) ?? undefined;
  }
  if (cas.upsellEnvoye && cas.devisOffre !== 'absent') expect(priceQuote, `${cas.id} : devis signé`).toBeTypeOf('string');
  if (cas.devisOffre === 'absent') delete process.env.PRICE_QUOTE_SECRET;

  await setOffer({
    status: cas.offreEtat === 'archived' ? 'archived' : 'active',
    type: autreProduit ? 'other_product' : 'extra_unit',
    lines: [ligne],
  });
  if (cas.id === 'P12') switches.envOn = false;

  const items: Item[] = cas.id === 'P20' ? [] : [kitItem({ quantity: cas.qteKit, unitPriceCents: cas.prixKitCents })];
  if (cas.upsellEnvoye) {
    const ligneEnvoyee = upsellItem({
      sku: ligne.sku,
      quantity: cas.qteUpsellEnvoyee ?? 1,
      unitPriceCents: cas.prixUpsellEnvoyeCents ?? 0,
      ...(priceQuote ? { priceQuote } : {}),
    });
    items.push(ligneEnvoyee);
    if (cas.id === 'P19') items.push({ ...ligneEnvoyee });
  }
  return orderInput({
    items,
    expectedTotalCents: cas.expectedEnvoyeCents,
    couponCode: couponCode ?? null,
    upsell: cas.upsellEnvoye ? { experimentId: EXPERIMENT, armId: ARM_A } : null,
  });
}

/** Total hors livraison que donne `composeCart` avec l'offre en base et le code réellement validé. */
function totalCompose(cas: UpsellPriceCase): number {
  const panier: CartSnapshot = {
    items: [{ sku: KIT, name: 'Pack FemiGlow', quantity: cas.qteKit, unitPriceCents: cas.prixKitCents }],
    totalCents: cas.prixKitCents * cas.qteKit,
    currency: 'MAD',
  };
  // P15 : le navigateur compose avec le prix que la page a servi, celui du
  // devis encore valide, qui fixe le prix (D04, revue I6).
  const enBase = ligneOffreDuCas(cas);
  const ligne =
    cas.devisOffre === 'valide_ancien_prix' ? { ...enBase, unitPriceWithCodeCents: cas.prixUpsellEnvoyeCents } : enBase;
  const offre: UpsellOfferPublic = {
    offerId: OFFER,
    key: 'duo-maman',
    type: ligne.sku === SERUM ? 'other_product' : 'extra_unit',
    crmLabel: 'Kit duo',
    currency: 'MAD',
    maxPerOrder: 1,
    lines: [ligne],
    mainSkus: [],
  };
  const selection: UpsellSelection = {
    experimentId: EXPERIMENT,
    armId: ARM_A,
    offerId: OFFER,
    presentationId: PRESENTATION,
    exposed: true,
    selected: cas.upsellEnvoye,
    promoCodeApplied: promoValide(cas),
  };
  const composed = composeCart(panier, selection, offre);
  if (!composed) throw new Error(`${cas.id} : panier nul`);
  return composed.mainSubtotalCents - Math.min(cas.valeurCodeCents, composed.mainSubtotalCents) + composed.upsellCents;
}

describe('cas-de-prix.csv sur le vrai SQL', () => {
  const ici = CAS.filter((cas) => !HORS_FICHIER.has(cas.id));

  it('36 cas dans le fichier, 33 joués ici (P26, P27, P28 : fichiers d\'UPS-029)', () => {
    expect(CAS).toHaveLength(36);
    expect(ici).toHaveLength(33);
  });

  it.each(ici.filter((cas) => cas.httpAttendu === 201).map((cas) => [cas.id, cas.description, cas] as const))(
    '%s (201) — %s',
    async (_id, _description, cas) => {
      const input = await preparer(cas);
      const order = await orderRepo.createOrder(input);

      // Même total que composeCart, et que le fichier.
      expect(order.totalCents - (order.shippingCents ?? 0)).toBe(totalCompose(cas));
      expect(totalCompose(cas)).toBe(cas.attenduCalculeCents);
      expect(order.totalCents).toBe(cas.totalCents);
      expect(order.discountCents).toBe(cas.discountCents);
      expect(order.upsellCents).toBe(cas.upsellCents);
      expect(order.shippingCents).toBe(cas.livraisonCents);

      const main = order.items.filter((line) => line.lineKind === 'main');
      const upsell = order.items.filter((line) => line.lineKind === 'upsell');
      expect(main).toHaveLength(1);
      expect(main[0]).toMatchObject({ sku: KIT, name: 'Pack FemiGlow', quantity: cas.qteKit, unitPriceCents: cas.prixKitCents, upsellOfferId: null, compareAtUnitPriceCents: null });
      if (cas.upsellEnvoye) {
        expect(upsell).toHaveLength(1);
        expect(upsell[0]).toMatchObject({ name: 'Kit duo', quantity: 1, unitPriceCents: cas.upsellCents, upsellOfferId: OFFER });
        expect(order.upsellArmId).toBe(ARM_A);
        expect(order.upsell).toEqual({ offerId: OFFER, offerKey: 'duo-maman', armId: ARM_A, cents: cas.upsellCents });
      } else {
        expect(upsell).toHaveLength(0);
        expect(order.upsell).toBeNull();
      }
    },
  );

  it.each(ici.filter((cas) => cas.httpAttendu !== 201).map((cas) => [cas.id, cas.httpAttendu, cas.description, cas] as const))(
    '%s (%i) — %s',
    async (_id, _http, _description, cas) => {
      const input = await preparer(cas);
      const error = await caught(() => orderRepo.createOrder(input));

      if (cas.httpAttendu === 400) {
        expect(error).toBeInstanceOf(UpsellInvalidInputError);
        expect(cas.remarque).toContain((error as UpsellInvalidInputError).details.reason);
      } else if (cas.httpAttendu === 409) {
        expect(error).toBeInstanceOf(UpsellUnavailableError);
        expect(cas.remarque).toContain((error as UpsellUnavailableError).details.reason);
      } else {
        expect(cas.httpAttendu).toBe(422);
        expect(error).toBeInstanceOf(PriceMismatchError);
        const { details } = error as PriceMismatchError;
        expect(details.expectedTotalCents).toBe(cas.expectedEnvoyeCents);
        expect(details.computedTotalCents).toBe(cas.attenduCalculeCents);
        expect(details.upsellCents).toBe((cas.attenduCalculeCents ?? 0) - (cas.prixKitCents * cas.qteKit - Math.min(promoValide(cas) || cas.natureCode === 'credit' ? cas.valeurCodeCents : 0, cas.prixKitCents * cas.qteKit)));
      }
      // Rien n'est écrit, rien ne reste réservé.
      expect(await orderCount()).toBe(0);
      expect(await stock()).toEqual({ available: 500, reserved: 0 });

      // La commande d'un kit n'est jamais perdue : le navigateur retire la ligne et renvoie.
      if (cas.totalApresRenvoiSansUpsellCents !== null) {
        const mainOnly = input.items.filter((item) => item.kind !== 'upsell');
        const discount = promoValide(cas) || cas.natureCode === 'credit' ? Math.min(cas.valeurCodeCents, cas.prixKitCents * cas.qteKit) : 0;
        const expectedTotalCents = cas.prixKitCents * cas.qteKit - discount;
        if (error instanceof UpsellUnavailableError) {
          expect(error.details.expectedTotalWithoutUpsellCents).toBe(expectedTotalCents);
        }
        const order = await orderRepo.createOrder({ ...input, items: mainOnly, expectedTotalCents });
        expect(order.totalCents).toBe(cas.totalApresRenvoiSansUpsellCents);
        expect(order.upsellCents).toBe(0);
        expect(order.items.map((line) => line.lineKind)).toEqual(['main']);
      }
    },
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// Une commande sans ligne d'upsell : comme avant
// ─────────────────────────────────────────────────────────────────────────────

describe('commande sans ligne d\'upsell', () => {
  const ligneAttendue = { sku: KIT, name: 'Pack FemiGlow', quantity: 1, unitPriceCents: 19900, lineKind: 'main', upsellOfferId: null, compareAtUnitPriceCents: null };

  it.each([
    ['service en marche', true, true],
    ['variable CHECKOUT_UPSELL coupée', false, true],
    ['interrupteur de l\'admin coupé', true, false],
  ] as const)('%s : mêmes lignes, même total, même remise', async (_label, envOn, adminOn) => {
    switches.envOn = envOn;
    await q(`UPDATE upsell_settings SET enabled = $1 WHERE id = 'default'`, [adminOn]);
    const leadId = await newLead(null);
    const order = await orderRepo.createOrder(
      orderInput({ chatLeadId: leadId, items: [kitItem()], expectedTotalCents: 9900, couponCode: 'glow99' }),
    );
    expect(order).toMatchObject({
      chatLeadId: leadId,
      totalCents: 13400,
      currency: 'MAD',
      couponCode: 'GLOW99',
      discountCents: 10000,
      shippingCents: 3500,
      upsellCents: 0,
      upsellArmId: null,
    });
    expect(order.items).toHaveLength(1);
    expect(order.items[0]).toMatchObject(ligneAttendue);
    expect(order.upsell).toBeNull();
    expect(await stock()).toEqual({ available: 499, reserved: 0 });
  });

  it('tables de l\'upsell absentes (migration non jouée) : la commande d\'un kit passe', async () => {
    const other = await createUpsellTestDb({ bind: true, migrate: false, extraTables: [leads, productStock, coupons, couponGrants, couponEvents] });
    try {
      // Les colonnes ajoutées par la migration existent (le schéma Drizzle les écrit), pas les tables upsell_*.
      await other.client.exec(`ALTER TABLE orders ADD COLUMN upsell_cents integer NOT NULL DEFAULT 0, ADD COLUMN upsell_arm_id text`);
      await other.client.exec(
        `ALTER TABLE order_items ADD COLUMN line_kind text NOT NULL DEFAULT 'main', ADD COLUMN upsell_offer_id text, ADD COLUMN compare_at_unit_price_cents integer`,
      );
      await other.client.exec(`INSERT INTO products (id, slug, title) VALUES ('p_kit', 'kit', 'Pack FemiGlow')`);
      await other.client.query(`INSERT INTO product_variants (id, product_id, sku, label, price_cents, currency) VALUES ($1, 'p_kit', $2, 'Kit', 19900, 'MAD')`, [KIT_VARIANT, KIT]);
      await other.client.query(`INSERT INTO product_stock (variant_id, sku, available, reserved, threshold_low, sell_when_out) VALUES ($1, $2, 5, 0, 5, true)`, [KIT_VARIANT, KIT]);
      await other.client.query(`INSERT INTO chat_lead (id, phone_e164, first_name) VALUES ($1, $2, 'Test')`, [LEAD, PHONE]);
      const order = await orderRepo.createOrder(orderInput({ items: [kitItem()], expectedTotalCents: 19900 }));
      expect(order.totalCents).toBe(23400);
      expect(order.upsellArmId).toBeNull();
      // Avec une ligne d'upsell : refus propre, pas une erreur 500.
      const error = await caught(() => orderRepo.createOrder(orderInput({ items: [kitItem(), upsellItem()], expectedTotalCents: 29800 })));
      expect(error).toBeInstanceOf(UpsellUnavailableError);
      expect((error as UpsellUnavailableError).details).toEqual({ reason: 'off', expectedTotalWithoutUpsellCents: 19900 });
    } finally {
      await other.close();
      // `close` a débranché la base : on rebranche le banc principal.
      const { __setTestDb } = await import('@/lib/db/client');
      __setTestDb(bench.db as unknown as Parameters<typeof __setTestDb>[0]);
    }
  });

  it('le bras de la fiche est recopié sur la commande, témoin compris (D21)', async () => {
    const temoin = await newLead(ARM_CONTROL);
    const order = await orderRepo.createOrder(orderInput({ chatLeadId: temoin, items: [kitItem()], expectedTotalCents: 19900 }));
    expect(order.upsellArmId).toBe(ARM_CONTROL);
    expect(order.upsellCents).toBe(0);
    expect(order.totalCents).toBe(23400);
  });

  it('prix différent du total attendu : les détails de l\'erreur sont ceux d\'avant (pas de upsellCents)', async () => {
    const error = await caught(() => orderRepo.createOrder(orderInput({ items: [kitItem()], expectedTotalCents: 9900 })));
    expect(error).toBeInstanceOf(PriceMismatchError);
    expect((error as PriceMismatchError).details).toEqual({ expectedTotalCents: 9900, computedTotalCents: 19900 });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Écritures et autorité du serveur
// ─────────────────────────────────────────────────────────────────────────────

describe('ligne d\'upsell : ce qui est écrit', () => {
  it('avec GLOW99 : line_kind, offre, prix de référence 9900, montant et bras sur la commande', async () => {
    const order = await orderRepo.createOrder(
      orderInput({ items: [kitItem(), upsellItem({ name: 'Nom forgé', unitPriceCents: 1 })], expectedTotalCents: 15800, couponCode: 'GLOW99' }),
    );
    const rows = (await q(`SELECT line_kind, name, unit_price_cents, upsell_offer_id, compare_at_unit_price_cents FROM order_items WHERE order_id = $1 ORDER BY line_kind`, [order.id])).rows;
    expect(rows).toEqual([
      { line_kind: 'main', name: 'Pack FemiGlow', unit_price_cents: 19900, upsell_offer_id: null, compare_at_unit_price_cents: null },
      { line_kind: 'upsell', name: 'Kit duo', unit_price_cents: 5900, upsell_offer_id: OFFER, compare_at_unit_price_cents: 9900 },
    ]);
    const stored = (await q(`SELECT total_cents, discount_cents, upsell_cents, upsell_arm_id FROM orders WHERE id = $1`, [order.id])).rows[0];
    expect(stored).toEqual({ total_cents: 19300, discount_cents: 10000, upsell_cents: 5900, upsell_arm_id: ARM_A });
    expect(await stock()).toEqual({ available: 498, reserved: 0 });
  });

  it('sans code : prix de référence 19900 ; crédit supérieur au kit : rien de barré', async () => {
    const sansCode = await orderRepo.createOrder(orderInput({ items: [kitItem(), upsellItem()], expectedTotalCents: 29800 }));
    expect(sansCode.items.find((line) => line.lineKind === 'upsell')?.compareAtUnitPriceCents).toBe(19900);

    await addCredit('CREDIT250', 25000);
    const leadId = await newLead();
    const credit = await orderRepo.createOrder(
      orderInput({ chatLeadId: leadId, items: [kitItem(), upsellItem()], expectedTotalCents: 9900, couponCode: 'CREDIT250' }),
    );
    expect(credit.discountCents).toBe(19900);
    expect(credit.items.find((line) => line.lineKind === 'upsell')).toMatchObject({ unitPriceCents: 9900, compareAtUnitPriceCents: null });
  });

  it('prix de référence fixe de l\'offre', async () => {
    await setOffer({ lines: [offerLine({ compareAtSource: 'fixed', compareAtUnitPriceCents: 14900 })] });
    const order = await orderRepo.createOrder(orderInput({ items: [kitItem(), upsellItem()], expectedTotalCents: 15800, couponCode: 'GLOW99' }));
    expect(order.items.find((line) => line.lineKind === 'upsell')?.compareAtUnitPriceCents).toBe(14900);
  });
});

describe('le bras écrit sur la fiche fait autorité (AR01)', () => {
  it('fiche du témoin, devis valide copié ailleurs et bras A dans la demande : not_eligible', async () => {
    const temoin = await newLead(ARM_CONTROL);
    const priceQuote = signUpsellQuote({ off: OFFER, sku: KIT, unit: 9900, unitc: 5900, qty: 1, cmp: null, cur: 'MAD' }) ?? undefined;
    const error = await caught(() =>
      orderRepo.createOrder(
        orderInput({
          chatLeadId: temoin,
          items: [kitItem(), upsellItem({ priceQuote })],
          expectedTotalCents: 15800,
          couponCode: 'GLOW99',
          upsell: { experimentId: EXPERIMENT, armId: ARM_A },
        }),
      ),
    );
    expect(error).toBeInstanceOf(UpsellUnavailableError);
    expect((error as UpsellUnavailableError).details).toEqual({ reason: 'not_eligible', expectedTotalWithoutUpsellCents: 9900 });
    expect(await orderCount()).toBe(0);
  });

  it('[revue I4] sans affectation, un devis d\'offre valide ne suffit plus : la ligne est retirée (upsell_unavailable), rien n\'est créé ni réservé', async () => {
    const leadId = await newLead(null);
    const priceQuote = signUpsellQuote({ off: OFFER, sku: KIT, unit: 9900, unitc: 5900, qty: 1, cmp: null, cur: 'MAD' }) ?? undefined;
    expect(priceQuote).toBeTypeOf('string');
    const error = await caught(() =>
      orderRepo.createOrder(
        orderInput({ chatLeadId: leadId, items: [kitItem(), upsellItem({ priceQuote })], expectedTotalCents: 15800, couponCode: 'GLOW99' }),
      ),
    );
    expect(error).toBeInstanceOf(UpsellUnavailableError);
    // Le total de la commande d'un kit est rendu : le navigateur la renvoie sans rien demander.
    expect((error as UpsellUnavailableError).details).toEqual({ reason: 'not_eligible', expectedTotalWithoutUpsellCents: 9900 });
    expect(await orderCount()).toBe(0);
    expect(await stock()).toEqual({ available: 500, reserved: 0 });
    // La commande d'un kit, renvoyée seule, passe.
    const order = await orderRepo.createOrder(orderInput({ chatLeadId: leadId, items: [kitItem()], expectedTotalCents: 9900, couponCode: 'GLOW99' }));
    expect(order).toMatchObject({ upsellCents: 0, upsellArmId: null, totalCents: 13400 });
  });

  it('[revue I4] sans affectation, nommer un bras dans la demande ne suffit plus : bras non témoin de l\'expérience servie, témoin, bras inconnu, rien → not_eligible', async () => {
    const leadId = await newLead(null);
    const base = { chatLeadId: leadId, items: [kitItem(), upsellItem()], expectedTotalCents: 29800 };
    for (const upsell of [
      { experimentId: EXPERIMENT, armId: ARM_A },
      { experimentId: EXPERIMENT, armId: ARM_CONTROL },
      { experimentId: EXPERIMENT, armId: 'uar_inconnu0000000000001' },
      undefined,
    ]) {
      const error = await caught(() => orderRepo.createOrder(orderInput({ ...base, ...(upsell ? { upsell } : {}) })));
      expect(error, JSON.stringify(upsell)).toBeInstanceOf(UpsellUnavailableError);
      expect((error as UpsellUnavailableError).details).toEqual({ reason: 'not_eligible', expectedTotalWithoutUpsellCents: 19900 });
    }
    expect(await orderCount()).toBe(0);
  });

  it('[revue I4] fiche affectée à un bras non témoin : la ligne est acceptée, avec ou sans devis ; l\'offre est celle de la présentation du bras', async () => {
    const order = await orderRepo.createOrder(orderInput({ items: [kitItem(), upsellItem()], expectedTotalCents: 29800 }));
    expect(order).toMatchObject({ upsellCents: 9900, upsellArmId: ARM_A });
    expect(order.items.find((line) => line.lineKind === 'upsell')).toMatchObject({ upsellOfferId: OFFER, unitPriceCents: 9900 });
  });

  it('[revue I4] fiche affectée, mais le devis nomme une AUTRE offre active : c\'est l\'offre du bras qui chiffre, jamais celle du devis', async () => {
    const AUTRE = 'uof_autreoffre0000000001';
    await q(
      `INSERT INTO upsell_offer (id, key, name, type, status, lines, eligibility, crm_label) VALUES ($1, 'autre-offre', 'Autre', 'extra_unit', 'active', $2::jsonb, '{}'::jsonb, 'Autre kit')`,
      [AUTRE, JSON.stringify([offerLine({ unitPriceCents: 1000, unitPriceWithCodeCents: 500 })])],
    );
    const priceQuote = signUpsellQuote({ off: AUTRE, sku: KIT, unit: 1000, unitc: 500, qty: 1, cmp: null, cur: 'MAD' }) ?? undefined;
    const bradee = await caught(() =>
      orderRepo.createOrder(orderInput({ items: [kitItem(), upsellItem({ priceQuote, unitPriceCents: 1000 })], expectedTotalCents: 20900 })),
    );
    expect(bradee).toBeInstanceOf(PriceMismatchError);
    const order = await orderRepo.createOrder(orderInput({ items: [kitItem(), upsellItem({ priceQuote })], expectedTotalCents: 29800 }));
    expect(order.items.find((line) => line.lineKind === 'upsell')).toMatchObject({ upsellOfferId: OFFER, unitPriceCents: 9900, name: 'Kit duo' });
  });

  it('[revue I4] fiche de recette (affectation forcée par un lien signé, I3) : la ligne est acceptée, le bras est recopié', async () => {
    const leadId = await newLead(null);
    await upsellAssignmentsRepo.upsertForced({ experimentId: EXPERIMENT, armId: ARM_A, chatLeadId: leadId, anonymousId: null, locale: 'fr', device: 'mobile', now: new Date() });
    const order = await orderRepo.createOrder(orderInput({ chatLeadId: leadId, items: [kitItem(), upsellItem()], expectedTotalCents: 29800 }));
    expect(order).toMatchObject({ upsellCents: 9900, upsellArmId: ARM_A });
  });

  it('conditions de l\'offre rejugées à la commande : code exigé absent, SKU principal exigé absent', async () => {
    await setOffer({ eligibility: { coupon: 'with' } });
    const sansCode = await caught(() => orderRepo.createOrder(orderInput({ items: [kitItem(), upsellItem()], expectedTotalCents: 29800 })));
    expect((sansCode as UpsellUnavailableError).details.reason).toBe('not_eligible');

    await setOffer({ eligibility: { mainSkus: ['AUTRE-SKU'], locales: ['ar'], devices: ['desktop'] } });
    const autreSku = await caught(() => orderRepo.createOrder(orderInput({ items: [kitItem(), upsellItem()], expectedTotalCents: 29800 })));
    expect((autreSku as UpsellUnavailableError).details.reason).toBe('not_eligible');

    // Langue et appareil ne sont pas rejugés à la commande.
    await setOffer({ eligibility: { locales: ['ar'], devices: ['desktop'] } });
    const order = await orderRepo.createOrder(orderInput({ items: [kitItem(), upsellItem()], expectedTotalCents: 29800 }));
    expect(order.upsellCents).toBe(9900);
  });

  it.each([
    ['prix sans code sous le plancher (59 centimes)', { unitPriceCents: 59, unitPriceWithCodeCents: null }, 19959],
    ['prix avec code sous le plancher (59 centimes)', { unitPriceCents: 9900, unitPriceWithCodeCents: 59 }, 29800],
    ['prix avec code au-dessus du prix sans code', { unitPriceCents: 5900, unitPriceWithCodeCents: 9900 }, 25800],
    ['prix non entier', { unitPriceCents: 9900.5, unitPriceWithCodeCents: null }, 29800],
  ])('[revue I5] offre en base dont les prix sont incohérents (%s) : la ligne est retirée (upsell_unavailable), jamais vendue à ce prix', async (_label, prices, expectedTotalCents) => {
    // Écrite directement en base : le schéma des routes d'admin la refuse (test des routes).
    await q(`UPDATE upsell_offer SET lines = $2::jsonb WHERE id = $1`, [OFFER, JSON.stringify([{ ...offerLine(), ...prices }])]);
    const error = await caught(() => orderRepo.createOrder(orderInput({ items: [kitItem(), upsellItem()], expectedTotalCents })));
    expect(error).toBeInstanceOf(UpsellUnavailableError);
    expect((error as UpsellUnavailableError).details).toEqual({ reason: 'offer_inactive', expectedTotalWithoutUpsellCents: 19900 });
    expect(await orderCount()).toBe(0);
  });

  it('SKU de la ligne d\'upsell absent de l\'offre : sku_unknown', async () => {
    await q(`INSERT INTO product_variants (id, product_id, sku, label, price_cents, currency) VALUES ('pvar_serum000000000001', 'p_serum', $1, 'Sérum', 12900, 'MAD')`, [SERUM]);
    const error = await caught(() => orderRepo.createOrder(orderInput({ items: [kitItem(), upsellItem({ sku: SERUM })], expectedTotalCents: 29800 })));
    expect((error as UpsellUnavailableError).details.reason).toBe('sku_unknown');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Revue I6 (D04) : un devis signé encore valide fixe le prix du 2e kit
// ─────────────────────────────────────────────────────────────────────────────

describe('[revue I6] le devis signé valide fixe le prix (D04)', () => {
  const servi = { off: OFFER, sku: KIT, unit: 9900, unitc: 5900, qty: 1, cmp: null, cur: 'MAD' };

  it('offre modifiée après l\'affichage (59 → 55 avec code, 99 → 109 sans) : la commande garde le prix du devis', async () => {
    const priceQuote = signUpsellQuote(servi) ?? undefined;
    expect(priceQuote).toBeTypeOf('string');
    await setOffer({ lines: [offerLine({ unitPriceCents: 10900, unitPriceWithCodeCents: 5500 })] });

    const avecCode = await orderRepo.createOrder(
      orderInput({ items: [kitItem(), upsellItem({ priceQuote })], expectedTotalCents: 15800, couponCode: 'GLOW99' }),
    );
    expect(avecCode).toMatchObject({ upsellCents: 5900, totalCents: 19300, upsellArmId: ARM_A });
    expect(avecCode.items.find((line) => line.lineKind === 'upsell')).toMatchObject({ unitPriceCents: 5900, upsellOfferId: OFFER });

    const sansCode = await orderRepo.createOrder(
      orderInput({ chatLeadId: await newLead(), items: [kitItem(), upsellItem({ priceQuote, unitPriceCents: 9900 })], expectedTotalCents: 29800 }),
    );
    expect(sansCode).toMatchObject({ upsellCents: 9900, totalCents: 33300 });
  });

  it.each(['draft', 'archived'])('offre passée en %s après l\'affichage : la ligne est retirée (upsell_unavailable), devis valide ou non', async (status) => {
    const priceQuote = signUpsellQuote(servi) ?? undefined;
    await setOffer({ status });
    const error = await caught(() =>
      orderRepo.createOrder(orderInput({ items: [kitItem(), upsellItem({ priceQuote })], expectedTotalCents: 15800, couponCode: 'GLOW99' })),
    );
    expect(error).toBeInstanceOf(UpsellUnavailableError);
    expect((error as UpsellUnavailableError).details).toEqual({ reason: 'offer_inactive', expectedTotalWithoutUpsellCents: 9900 });
    expect(await orderCount()).toBe(0);
    expect(await stock()).toEqual({ available: 500, reserved: 0 });
    const order = await orderRepo.createOrder(orderInput({ items: [kitItem()], expectedTotalCents: 9900, couponCode: 'GLOW99' }));
    expect(order).toMatchObject({ upsellCents: 0, totalCents: 13400 });
  });

  it('devis expiré et offre modifiée : le prix de l\'offre en base s\'applique (ancien prix refusé en 422, nouveau prix accepté)', async () => {
    const priceQuote = signUpsellQuote(servi, Date.now() - UPSELL_QUOTE_TTL_MS - 60_000) ?? undefined;
    expect(priceQuote).toBeTypeOf('string');
    await setOffer({ lines: [offerLine({ unitPriceWithCodeCents: 5500 })] });
    const ancien = await caught(() =>
      orderRepo.createOrder(orderInput({ items: [kitItem(), upsellItem({ priceQuote })], expectedTotalCents: 15800, couponCode: 'GLOW99' })),
    );
    expect(ancien).toBeInstanceOf(PriceMismatchError);
    expect((ancien as PriceMismatchError).details).toMatchObject({ expectedTotalCents: 15800, computedTotalCents: 15400 });
    const order = await orderRepo.createOrder(
      orderInput({ items: [kitItem(), upsellItem({ priceQuote })], expectedTotalCents: 15400, couponCode: 'GLOW99' }),
    );
    expect(order).toMatchObject({ upsellCents: 5500, totalCents: 18900 });
  });

  it('devis valide d\'une autre quantité que l\'offre : il ne fixe rien, l\'offre chiffre', async () => {
    const priceQuote = signUpsellQuote({ ...servi, qty: 2, unitc: 3000 }) ?? undefined;
    const order = await orderRepo.createOrder(
      orderInput({ items: [kitItem(), upsellItem({ priceQuote })], expectedTotalCents: 15800, couponCode: 'GLOW99' }),
    );
    expect(order.upsellCents).toBe(5900);
  });
});
