import { describe, it, expect, beforeEach, vi } from 'vitest';

import type { ChatLeadRow } from '@/lib/chat/db/schema';

// UPS-053 — une fausse base, branchée seulement par les tests « upsell » plus
// bas (`fake.on`). Éteinte, `db()` et `chatDb()` répondent comme avant : les
// tests historiques de ce fichier restent sur le magasin en mémoire.
const fake = vi.hoisted(() => ({
  on: false,
  failUpsellTables: false,
  leads: [] as Array<Record<string, unknown>>,
  chatLeads: [] as Array<Record<string, unknown>>,
  orders: [] as Array<Record<string, unknown>>,
  orderItems: [] as Array<Record<string, unknown>>,
  offers: [] as Array<Record<string, unknown>>,
  arms: [] as Array<Record<string, unknown>>,
  experiments: [] as Array<Record<string, unknown>>,
  /** CO-36 — `upsell_settings.enabled` ; `null` : la table est illisible (migration non jouée). */
  enabled: false as boolean | null,
  /** CO-36 — valeur de la variable serveur `CHECKOUT_UPSELL`. */
  envSwitch: 'on' as string | undefined,
  /** Tables lues, dans l'ordre : sert à prouver qu'aucune lecture n'est ajoutée sans upsell. */
  reads: [] as string[],
}));

function chain<T>(rows: T[]) {
  const self = {
    where: () => self,
    orderBy: () => self,
    limit: () => self,
    then: (resolve: (rows: T[]) => unknown, reject?: (error: unknown) => unknown) => Promise.resolve(rows).then(resolve, reject),
  };
  return self;
}
function failing() {
  const self = {
    where: () => self,
    orderBy: () => self,
    limit: () => self,
    then: (_resolve: unknown, reject?: (error: unknown) => unknown) => Promise.reject(new Error('relation absente')).then(undefined, reject),
  };
  return self;
}

vi.mock('@/lib/db/client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/db/client')>('@/lib/db/client');
  const dbSchema = await vi.importActual<typeof import('@/lib/db/schema')>('@/lib/db/schema');
  const upsellSchema = await vi.importActual<typeof import('@/lib/upsell/db/schema')>('@/lib/upsell/db/schema');
  const fakeDb = {
    select: () => ({
      from: (table: unknown) => {
        if (table === dbSchema.orders) return (fake.reads.push('orders'), chain(fake.orders));
        if (table === dbSchema.orderItems) return (fake.reads.push('order_items'), chain(fake.orderItems));
        if (table === dbSchema.outboundWebhookLog) return chain([]);
        if (table === upsellSchema.upsellOffer) return (fake.reads.push('upsell_offer'), fake.failUpsellTables ? failing() : chain(fake.offers));
        if (table === upsellSchema.upsellArm) return (fake.reads.push('upsell_arm'), fake.failUpsellTables ? failing() : chain(fake.arms));
        if (table === upsellSchema.upsellSettings) return (fake.reads.push('upsell_settings'), fake.enabled === null ? failing() : chain([{ id: 'default', enabled: fake.enabled }]));
        if (table === upsellSchema.upsellExperiment) return (fake.reads.push('upsell_experiment'), fake.failUpsellTables ? failing() : chain(fake.experiments));
        return (fake.reads.push('leads'), chain(fake.leads));
      },
    }),
  };
  return { ...actual, db: () => (fake.on ? fakeDb : actual.db()) };
});
vi.mock('@/lib/chat/db/client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/chat/db/client')>('@/lib/chat/db/client');
  return {
    ...actual,
    chatDb: () => (fake.on ? { select: () => ({ from: () => (fake.reads.push('chat_lead'), chain(fake.chatLeads)) }) } : actual.chatDb()),
  };
});
vi.mock('@/lib/env', async () => {
  const actual = await vi.importActual<typeof import('@/lib/env')>('@/lib/env');
  return { ...actual, env: new Proxy(actual.env, { get: (target, key) => (key === 'CHECKOUT_UPSELL' ? fake.envSwitch : Reflect.get(target, key)) }) };
});
vi.mock('@/lib/logging/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { resetMemoryStore } from '@/lib/db/client';
import {
  basketOf,
  createLead,
  getLeadById,
  isValidTransition,
  listLeads,
  nextValidStatuses,
  updateLeadStatus,
} from './leads';

beforeEach(() => {
  Object.assign(fake, { on: false, failUpsellTables: false, leads: [], chatLeads: [], orders: [], orderItems: [], offers: [], arms: [], experiments: [], enabled: false, envSwitch: 'on', reads: [] });
});

describe('queries.leads', () => {
  beforeEach(() => {
    resetMemoryStore();
  });

  it('crée puis retrouve un lead', async () => {
    const created = await createLead({ email: 'A@B.co', name: 'Anna' });
    expect(created.email).toBe('a@b.co');
    const found = await getLeadById(created.id);
    expect(found?.lead.email).toBe('a@b.co');
  });

  it('liste avec filtre statut', async () => {
    await createLead({ email: 'a@x.co' });
    const second = await createLead({ email: 'b@x.co' });
    await updateLeadStatus(second.id, 'qualified');
    const result = await listLeads({ status: 'qualified' });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.id).toBe(second.id);
  });

  it('paginate correctement', async () => {
    for (let i = 0; i < 30; i += 1) {
      await createLead({ email: `u${i}@x.co` });
    }
    const page1 = await listLeads({ pageSize: 10, page: 1 });
    const page2 = await listLeads({ pageSize: 10, page: 2 });
    expect(page1.rows).toHaveLength(10);
    expect(page2.rows).toHaveLength(10);
    expect(page1.total).toBe(30);
    expect(page1.rows.map((r) => r.id)).not.toEqual(page2.rows.map((r) => r.id));
  });

  it('valide les transitions de statut', () => {
    expect(isValidTransition('new', 'qualified')).toBe(true);
    expect(isValidTransition('won' as never, 'new' as never)).toBe(false);
    expect(isValidTransition('archived', 'new')).toBe(false);
    expect(isValidTransition('converted', 'archived')).toBe(true);
  });

  it('nextValidStatuses retourne la liste cohérente', () => {
    expect(nextValidStatuses('new')).toContain('qualified');
    expect(nextValidStatuses('archived')).toEqual([]);
  });

  it('refuse de mettre à jour un lead inexistant', async () => {
    await expect(updateLeadStatus('l_unknown', 'qualified')).rejects.toThrow();
  });
});

/* ─────────────────────────────────────────────────────────────────────
 * UPS-053 — colonne « Panier », filtre « Upsell », upsell de la fiche.
 * ───────────────────────────────────────────────────────────────────── */

const T = new Date('2026-12-09T10:00:00Z');
const KIT = { sku: 'FEMI-KIT-100', name: 'Pack FemiGlow', quantity: 1, unitPriceCents: 19900 };
const DUO = { sku: 'FEMI-KIT-100', name: 'Kit duo', quantity: 1, unitPriceCents: 5900, kind: 'upsell' as const };
const STATE = { experimentId: 'uex_1', armId: 'uar_a', offerId: 'uof_duo', presentationId: 'upr_1', exposed: true, selected: true, upsellCents: 5900 };

function wizardLead(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    sessionId: `cs_${id}`,
    triggerReason: 'purchase-intent',
    firstName: 'Salma',
    lastName: null,
    phoneE164: '+212600000001',
    email: null,
    outcome: 'pending',
    source: 'wizard_embed',
    shippingCity: 'Casablanca',
    shippingCountry: 'MA',
    cartSnapshot: null,
    upsellState: null,
    createdAt: T,
    updatedAt: T,
    ...overrides,
  };
}
const order = (id: string, chatLeadId: string, overrides: Record<string, unknown> = {}) => ({
  id,
  leadId: `l_${id}`,
  chatLeadId,
  totalCents: 19300,
  shippingCents: 3500,
  currency: 'MAD',
  upsellCents: 0,
  upsellArmId: null,
  ...overrides,
});

describe('basketOf — montant du panier, hors livraison', () => {
  it('commande : total moins la livraison ; 2e kit signalé par upsell_cents', () => {
    expect(basketOf(order('o1', 'cl_1', { upsellCents: 5900, upsellArmId: 'uar_a' }))).toEqual({
      netCents: 15800,
      currency: 'MAD',
      source: 'order',
      upsell: { state: 'ordered', upsellCents: 5900, offer: null },
      orderArmId: 'uar_a',
    });
    expect(basketOf(order('o2', 'cl_2', { totalCents: 13400 }))).toMatchObject({ netCents: 9900, upsell: null, orderArmId: null });
  });

  it('commande d\'avant la migration (colonnes absentes) : montant lu, pas d\'upsell', () => {
    expect(basketOf({ leadId: 'l_1', chatLeadId: null, totalCents: 19900, currency: 'MAD' })).toMatchObject({ netCents: 19900, upsell: null });
    expect(basketOf({ leadId: 'l_1', chatLeadId: null })).toMatchObject({ netCents: 0, currency: 'MAD', upsell: null });
  });

  it('sans commande : panier de la fiche, remise déduite ; coché = « checked »', () => {
    const cart = { items: [KIT, DUO], totalCents: 25800, discountCents: 10000, couponCode: 'GLOW99', currency: 'MAD' };
    expect(basketOf(null, { cartSnapshot: cart, upsellState: STATE } as Pick<ChatLeadRow, 'cartSnapshot' | 'upsellState'>)).toEqual({
      netCents: 15800,
      currency: 'MAD',
      source: 'cart',
      upsell: { state: 'checked', upsellCents: 5900, offer: { id: 'uof_duo', name: null, type: null } },
      orderArmId: null,
    });
    // Encadré vu mais décoché : un panier, pas de pastille.
    expect(
      basketOf(null, { cartSnapshot: { items: [KIT], totalCents: 19900, currency: 'MAD' }, upsellState: { ...STATE, selected: false, upsellCents: 0 } } as Pick<ChatLeadRow, 'cartSnapshot' | 'upsellState'>),
    ).toMatchObject({ netCents: 19900, upsell: null });
  });

  it('ni commande ni panier : rien', () => {
    expect(basketOf(null, null)).toBeNull();
    expect(basketOf(undefined, { cartSnapshot: null, upsellState: null })).toBeNull();
    expect(basketOf(undefined, { cartSnapshot: null, upsellState: undefined } as unknown as Pick<ChatLeadRow, 'cartSnapshot' | 'upsellState'>)).toBeNull();
  });
});

describe('listLeads — panier et filtre « Upsell » (UPS-053)', () => {
  beforeEach(() => {
    fake.on = true;
  });

  it('sans aucune donnée d\'upsell : aucune table d\'upsell ni ligne de commande n\'est lue, les montants s\'affichent', async () => {
    // CO-36 — variable serveur coupée : pas même la lecture du réglage.
    fake.envSwitch = 'off';
    fake.chatLeads = [
      wizardLead('cl_cmd'),
      wizardLead('cl_panier', { cartSnapshot: { items: [KIT], totalCents: 19900, currency: 'MAD' } }),
      wizardLead('cl_vide'),
    ];
    fake.orders = [order('o1', 'cl_cmd')];
    const result = await listLeads();
    expect(result.total).toBe(3);
    const baskets = Object.fromEntries(result.rows.map((row) => [row.id, row.basket]));
    expect(baskets.cl_cmd).toMatchObject({ netCents: 15800, source: 'order', upsell: null });
    expect(baskets.cl_panier).toMatchObject({ netCents: 19900, source: 'cart', upsell: null });
    expect(baskets.cl_vide).toBeNull();
    expect(fake.reads.filter((table) => table.startsWith('upsell_') || table === 'order_items')).toEqual([]);
    // Les mêmes lectures qu'avant ce travail : leads, orders, chat_lead.
    expect(fake.reads).toEqual(['leads', 'orders', 'chat_lead']);
    expect(result.upsellVisible).toBe(false);
  });

  describe('upsellVisible — service coupé ET aucune donnée : écran d\'avant (CO-36)', () => {
    const plain = () => {
      fake.chatLeads = [wizardLead('cl_cmd'), wizardLead('cl_panier', { cartSnapshot: { items: [KIT], totalCents: 19900, currency: 'MAD' } })];
      fake.orders = [order('o1', 'cl_cmd')];
    };

    it('variable en marche, réglage de l\'admin coupé, aucune donnée : faux, une seule lecture de plus (le réglage)', async () => {
      plain();
      fake.enabled = false;
      expect((await listLeads()).upsellVisible).toBe(false);
      expect(fake.reads).toEqual(['leads', 'orders', 'chat_lead', 'upsell_settings']);
    });

    it('table des réglages illisible (migration non jouée) : faux, la liste s\'affiche', async () => {
      plain();
      fake.enabled = null;
      const result = await listLeads();
      expect(result.upsellVisible).toBe(false);
      expect(result.total).toBe(2);
    });

    it('service en marche (variable et réglage), aucune donnée : vrai', async () => {
      plain();
      fake.enabled = true;
      expect((await listLeads()).upsellVisible).toBe(true);
    });

    it.each([
      ['commande avec 2e kit', () => (fake.orders = [order('o1', 'cl_cmd', { upsellCents: 5900 })])],
      ['commande d\'un bras, témoin compris', () => (fake.orders = [order('o1', 'cl_cmd', { upsellArmId: 'uar_t' })])],
      ['fiche entrée dans une expérience', () => (fake.chatLeads = [wizardLead('cl_cmd', { upsellState: { ...STATE, selected: false, upsellCents: 0 } })])],
    ])('service coupé mais %s : vrai, sans lire le réglage', async (_label, seed) => {
      plain();
      fake.envSwitch = 'off';
      seed();
      expect((await listLeads()).upsellVisible).toBe(true);
      expect(fake.reads).not.toContain('upsell_settings');
    });

    it('rien à montrer : les filtres upsell et arm sont ignorés, la liste est celle d\'avant', async () => {
      plain();
      fake.envSwitch = 'off';
      const unfiltered = await listLeads();
      const filtered = await listLeads({ upsell: 'with', arm: 'uar_a' });
      expect(filtered.upsellVisible).toBe(false);
      expect(filtered.rows.map((row) => row.id)).toEqual(unfiltered.rows.map((row) => row.id));
      expect(filtered.total).toBe(2);
    });
  });

  it('commande avec 2e kit et fiche cochée : pastilles avec le nom et le type de l\'offre', async () => {
    fake.chatLeads = [
      wizardLead('cl_duo'),
      wizardLead('cl_coche', { cartSnapshot: { items: [KIT, DUO], totalCents: 25800, discountCents: 10000, currency: 'MAD' }, upsellState: STATE }),
      wizardLead('cl_simple'),
    ];
    fake.orders = [order('o_duo', 'cl_duo', { upsellCents: 5900, upsellArmId: 'uar_a' }), order('o_simple', 'cl_simple', { totalCents: 13400, upsellArmId: 'uar_t' })];
    fake.orderItems = [{ orderId: 'o_duo', lineKind: 'upsell', upsellOfferId: 'uof_duo' }];
    fake.offers = [{ id: 'uof_duo', name: 'Duo maman', type: 'extra_unit' }];
    const result = await listLeads();
    const baskets = Object.fromEntries(result.rows.map((row) => [row.id, row.basket]));
    expect(baskets.cl_duo).toMatchObject({ netCents: 15800, upsell: { state: 'ordered', upsellCents: 5900, offer: { id: 'uof_duo', name: 'Duo maman', type: 'extra_unit' } } });
    expect(baskets.cl_coche).toMatchObject({ netCents: 15800, upsell: { state: 'checked', offer: { name: 'Duo maman' } } });
    expect(baskets.cl_simple).toMatchObject({ netCents: 9900, upsell: null, orderArmId: 'uar_t' });
  });

  it('filtres with, checked et arm ; total et pagination suivent', async () => {
    fake.chatLeads = [
      wizardLead('cl_duo'),
      wizardLead('cl_coche', { cartSnapshot: { items: [KIT, DUO], totalCents: 25800, currency: 'MAD' }, upsellState: STATE }),
      wizardLead('cl_simple'),
      wizardLead('cl_rien'),
    ];
    fake.orders = [order('o_duo', 'cl_duo', { upsellCents: 9900, upsellArmId: 'uar_a' }), order('o_simple', 'cl_simple', { upsellArmId: 'uar_t' })];
    const ids = async (filters: Parameters<typeof listLeads>[0]) => {
      const result = await listLeads(filters);
      expect(result.total).toBe(result.rows.length);
      return result.rows.map((row) => row.id).sort();
    };
    expect(await ids({ upsell: 'with' })).toEqual(['cl_duo']);
    expect(await ids({ upsell: 'checked' })).toEqual(['cl_coche']);
    expect(await ids({ arm: 'uar_t' })).toEqual(['cl_simple']);
    expect(await ids({ arm: 'uar_a', upsell: 'with' })).toEqual(['cl_duo']);
    expect(await ids({ arm: 'uar_inconnu' })).toEqual([]);
    expect(await ids({})).toEqual(['cl_coche', 'cl_duo', 'cl_rien', 'cl_simple']);
  });

  it('offre supprimée, ou tables d\'upsell illisibles : la liste s\'affiche, l\'identifiant remplace le nom', async () => {
    fake.chatLeads = [wizardLead('cl_duo')];
    fake.orders = [order('o_duo', 'cl_duo', { upsellCents: 5900 })];
    fake.orderItems = [{ orderId: 'o_duo', lineKind: 'upsell', upsellOfferId: 'uof_supprimee' }];
    const gone = await listLeads();
    expect(gone.rows[0]?.basket?.upsell).toEqual({ state: 'ordered', upsellCents: 5900, offer: { id: 'uof_supprimee', name: null, type: null } });
    fake.failUpsellTables = true;
    const broken = await listLeads();
    expect(broken.rows[0]?.basket).toMatchObject({ netCents: 15800, upsell: { state: 'ordered', offer: { id: 'uof_supprimee', name: null } } });
  });

  // CO-36 — avant cette décision, un filtre « Upsell » ne retenait rien en mémoire ;
  // sans service ni donnée, il est désormais ignoré (écran d'avant).
  it('magasin en mémoire (sans base) : rien à montrer, un filtre « Upsell » est ignoré, rien ne change', async () => {
    fake.on = false;
    resetMemoryStore();
    await createLead({ email: 'a@x.co' });
    const plain = await listLeads();
    expect(plain.rows.map((row) => row.basket)).toEqual([null]);
    expect(plain.upsellVisible).toBe(false);
    expect((await listLeads({ upsell: 'with' })).total).toBe(1);
  });
});

describe('getLeadById — upsell de la fiche (UPS-053)', () => {
  beforeEach(() => {
    fake.on = true;
  });

  it('sans trace d\'upsell : upsell nul, aucune table d\'upsell lue', async () => {
    fake.chatLeads = [wizardLead('cl_1')];
    fake.orders = [order('o1', 'cl_1')];
    fake.orderItems = [{ id: 'oi_1', orderId: 'o1', ...KIT, lineKind: 'main', upsellOfferId: null, compareAtUnitPriceCents: null }];
    const found = await getLeadById('cl_1');
    expect(found?.upsell).toBeNull();
    expect(found?.items.map((item) => item.id)).toEqual(['oi_1']);
    expect(fake.reads.filter((table) => table.startsWith('upsell_'))).toEqual([]);
  });

  it('commande avec 2e kit : ligne d\'upsell, prix de référence, offre, bras et expérience, unités', async () => {
    fake.chatLeads = [wizardLead('cl_1', { upsellState: STATE })];
    fake.orders = [order('o1', 'cl_1', { upsellCents: 5900, upsellArmId: 'uar_a' })];
    fake.orderItems = [
      { id: 'oi_1', orderId: 'o1', ...KIT, unitPriceCents: 9900, lineKind: 'main', upsellOfferId: null, compareAtUnitPriceCents: null },
      { id: 'oi_2', orderId: 'o1', sku: 'FEMI-KIT-100', name: 'Kit duo', quantity: 1, unitPriceCents: 5900, lineKind: 'upsell', upsellOfferId: 'uof_duo', compareAtUnitPriceCents: 9900 },
    ];
    fake.offers = [{ id: 'uof_duo', name: 'Duo maman', type: 'extra_unit' }];
    fake.arms = [{ id: 'uar_a', key: 'a', label: 'Maman ou sœur', isControl: false, experimentId: 'uex_1' }];
    fake.experiments = [{ id: 'uex_1', name: 'Premier test duo' }];
    const found = await getLeadById('cl_1');
    expect(found?.upsell).toEqual({
      order: {
        upsellCents: 5900,
        units: 2,
        netCents: 15800,
        lines: {
          oi_1: { kind: 'main', compareAtUnitPriceCents: null, offer: null },
          oi_2: { kind: 'upsell', compareAtUnitPriceCents: 9900, offer: { id: 'uof_duo', name: 'Duo maman', type: 'extra_unit' } },
        },
      },
      state: STATE,
      cartNetCents: null,
      currency: 'MAD',
      arm: { id: 'uar_a', key: 'a', label: 'Maman ou sœur', isControl: false },
      experiment: { id: 'uex_1', name: 'Premier test duo' },
    });
  });

  it('abandon : état de la fiche (coché, vu, témoin) avec le panier hors livraison', async () => {
    fake.chatLeads = [wizardLead('cl_1', { cartSnapshot: { items: [KIT, DUO], totalCents: 25800, discountCents: 10000, currency: 'MAD' }, upsellState: STATE })];
    fake.arms = [{ id: 'uar_a', key: 'a', label: 'Maman ou sœur', isControl: false, experimentId: 'uex_1' }];
    const checked = await getLeadById('cl_1');
    expect(checked?.order).toBeNull();
    expect(checked?.upsell).toMatchObject({ order: null, state: { selected: true, exposed: true }, cartNetCents: 15800, arm: { key: 'a', isControl: false }, experiment: { id: 'uex_1', name: null } });

    fake.chatLeads = [wizardLead('cl_1', { upsellState: { ...STATE, armId: 'uar_t', offerId: null, presentationId: null, exposed: false, selected: false, upsellCents: 0 } })];
    fake.arms = [{ id: 'uar_t', key: 'temoin', label: 'Témoin', isControl: true, experimentId: 'uex_1' }];
    expect((await getLeadById('cl_1'))?.upsell).toMatchObject({ state: { selected: false }, arm: { isControl: true }, cartNetCents: null });
  });

  it('bras ou offre introuvable, tables illisibles : la fiche s\'affiche, les identifiants restent', async () => {
    fake.chatLeads = [wizardLead('cl_1')];
    fake.orders = [order('o1', 'cl_1', { upsellCents: 5900, upsellArmId: 'uar_parti' })];
    fake.orderItems = [{ id: 'oi_2', orderId: 'o1', sku: 'FEMI-KIT-100', name: 'Kit duo', quantity: 1, unitPriceCents: 5900, lineKind: 'upsell', upsellOfferId: 'uof_partie', compareAtUnitPriceCents: 9900 }];
    for (const failUpsellTables of [false, true]) {
      fake.failUpsellTables = failUpsellTables;
      const found = await getLeadById('cl_1');
      expect(found?.order?.id).toBe('o1');
      expect(found?.upsell).toMatchObject({
        order: { upsellCents: 5900, lines: { oi_2: { kind: 'upsell', offer: { id: 'uof_partie', name: null, type: null } } } },
        arm: { id: 'uar_parti', key: null, label: null },
        experiment: null,
      });
    }
  });
});
