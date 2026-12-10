// @vitest-environment node
/**
 * Migration de l'upsell sur un vrai PostgreSQL en mémoire (UPS-004) : elle se
 * rejoue sans erreur, l'ancien code écrit toujours ses commandes, les écritures
 * interdites sont refusées, et le schéma Drizzle a les mêmes colonnes.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { eq } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { chatLead } from '@/lib/chat/db/schema';
import { orderItems, orders } from '@/lib/db/schema';
import {
  UPSELL_ARM_STATUSES,
  UPSELL_DECISION_KINDS,
  UPSELL_EXPERIMENT_STATUSES,
  UPSELL_OFFER_STATUSES,
  UPSELL_OFFER_TYPES,
  UPSELL_PLACEMENTS,
  UPSELL_PRESENTATION_STATUSES,
  UPSELL_STRATEGIES,
  UPSELL_TEMPLATES,
} from '@/lib/upsell/contracts';
import {
  UPSELL_ADDED_COLUMNS,
  createUpsellTestDb,
  findUpsellMigrationFile,
  readUpsellMigrationStatements,
  type UpsellTestDb,
} from '@/test/upsell/pglite';

import {
  UPSELL_TABLES,
  upsellArm,
  upsellAssignment,
  upsellDecisionLog,
  upsellExperiment,
  upsellOffer,
  upsellPresentation,
  upsellSettings,
} from './schema';

let bench: UpsellTestDb;

const one = async <T>(sqlText: string, params: unknown[] = []): Promise<T | undefined> => {
  const result = await bench.client.query<T>(sqlText, params);
  return result.rows[0];
};

const columnsOf = async (table: string): Promise<string[]> => {
  const result = await bench.client.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
    [table],
  );
  return result.rows.map((row) => row.column_name).sort();
};

/** Jeu minimal : une offre, une présentation, une expérience à deux bras, une fiche. */
async function seed() {
  await bench.client.exec(`
    INSERT INTO upsell_offer (id, key, name, type, status, crm_label)
      VALUES ('uof_test0000000000000001', 'duo-maman', 'Duo', 'extra_unit', 'active', 'Kit duo');
    INSERT INTO upsell_presentation (id, offer_id, name, template)
      VALUES ('upr_test0000000000000001', 'uof_test0000000000000001', 'A', 'carte_case');
    INSERT INTO upsell_experiment (id, key, name)
      VALUES ('uex_test0000000000000001', 'duo-lancement', 'Lancement');
    INSERT INTO upsell_arm (id, experiment_id, key, label, is_control, presentation_id, base_weight_bp, weight_bp)
      VALUES ('uar_temoin00000000000001', 'uex_test0000000000000001', 'temoin', 'Témoin', true, NULL, 5000, 5000),
             ('uar_brasa000000000000001', 'uex_test0000000000000001', 'a', 'A', false, 'upr_test0000000000000001', 5000, 5000);
    INSERT INTO chat_lead (id) VALUES ('cl_test00000000000000001');
  `);
}

beforeAll(async () => {
  bench = await createUpsellTestDb({ migrate: false });
});

afterAll(async () => {
  await bench.close();
});

describe('migration de l\'upsell — passes', () => {
  it('les tables de départ n\'ont aucune colonne de l\'upsell', async () => {
    for (const [table, added] of Object.entries(UPSELL_ADDED_COLUMNS)) {
      const columns = await columnsOf(table);
      for (const column of added) expect(columns).not.toContain(column);
    }
  });

  it('première passe : sans erreur', async () => {
    await expect(bench.applyMigration()).resolves.toBeUndefined();
  });

  it('seconde passe : sans erreur, et elle ne touche pas aux réglages', async () => {
    await bench.client.exec(`UPDATE upsell_settings SET enabled = true, holdout_default_pct = 20`);
    await expect(bench.applyMigration()).resolves.toBeUndefined();
    const settings = await one<{ n: number; enabled: boolean; holdout_default_pct: number }>(
      `SELECT count(*)::int AS n, bool_and(enabled) AS enabled, max(holdout_default_pct) AS holdout_default_pct FROM upsell_settings`,
    );
    expect(settings).toEqual({ n: 1, enabled: true, holdout_default_pct: 20 });
    await bench.client.exec(`UPDATE upsell_settings SET enabled = false, holdout_default_pct = 10`);
  });

  it('troisième passe sur une base déjà remplie : sans erreur', async () => {
    await seed();
    await expect(bench.applyMigration()).resolves.toBeUndefined();
    expect(await one(`SELECT count(*)::int AS n FROM upsell_arm`)).toEqual({ n: 2 });
    await bench.client.exec(`TRUNCATE upsell_arm, upsell_experiment, upsell_presentation, upsell_offer, chat_lead CASCADE`);
  });

  it('le fichier est rejouable par construction : aucune création sans garde', () => {
    for (const statement of readUpsellMigrationStatements()) {
      if (/^CREATE (UNIQUE )?INDEX/u.test(statement) || /^CREATE TABLE/u.test(statement)) {
        expect(statement).toMatch(/IF NOT EXISTS/u);
      }
      if (/^ALTER TABLE/u.test(statement)) {
        expect(statement).toMatch(/ADD COLUMN IF NOT EXISTS/u);
      }
      expect(statement).not.toMatch(/\bDROP\b|\bCONCURRENTLY\b|ALTER COLUMN|RENAME/u);
    }
  });

  it('le journal des migrations porte l\'entrée, à la suite de 0088', () => {
    const tag = findUpsellMigrationFile().replace(/^.*\/(\d{4}_upsell_init)\.sql$/u, '$1');
    const journal = JSON.parse(
      readFileSync(resolve(findUpsellMigrationFile(), '../meta/_journal.json'), 'utf8'),
    ) as { entries: Array<{ idx: number; tag: string; when: number }> };
    const entry = journal.entries.find((e) => e.tag === tag);
    const previous = journal.entries.find((e) => e.idx === (entry?.idx ?? 0) - 1);
    expect(entry?.idx).toBe(Number(tag.slice(0, 4)));
    expect(previous).toBeDefined();
    expect(entry?.when ?? 0).toBeGreaterThan(previous?.when ?? Number.POSITIVE_INFINITY);
  });
});

describe('migration de l\'upsell — état après migration', () => {
  it('service coupé : une seule ligne de réglages, enabled = false', async () => {
    const rows = await bench.db.select().from(upsellSettings);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'default', enabled: false, holdoutDefaultPct: 10, guardrailDropBp: 150 });
  });

  it('le schéma Drizzle a exactement les colonnes de la migration (7 tables)', async () => {
    expect(UPSELL_TABLES).toHaveLength(7);
    for (const table of UPSELL_TABLES) {
      const { name, columns } = getTableConfig(table);
      expect(await columnsOf(name), name).toEqual(columns.map((c) => c.name).sort());
    }
  });

  it('les tables existantes ont exactement les colonnes de leur schéma Drizzle', async () => {
    for (const table of [orders, orderItems, chatLead]) {
      const { name, columns } = getTableConfig(table);
      const expected = columns.map((c) => c.name).sort();
      expect(await columnsOf(name), name).toEqual(expected);
      for (const added of UPSELL_ADDED_COLUMNS[name] ?? []) expect(expected).toContain(added);
    }
  });

  it('les index déclarés dans Drizzle existent en base sous le même nom', async () => {
    const result = await bench.client.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`,
    );
    const inDb = new Set(result.rows.map((row) => row.indexname));
    for (const table of UPSELL_TABLES) {
      for (const idx of getTableConfig(table).indexes) {
        expect(inDb.has(idx.config.name ?? ''), idx.config.name).toBe(true);
      }
    }
    for (const name of [
      'order_items_upsell_idx',
      'orders_upsell_idx',
      'orders_upsell_arm_idx',
      'chat_lead_upsell_selected_idx',
    ]) {
      expect(inDb.has(name), name).toBe(true);
    }
  });
});

describe('migration de l\'upsell — l\'ancien code écrit toujours', () => {
  beforeEach(async () => {
    await bench.client.exec(
      `TRUNCATE upsell_decision_log, upsell_assignment, upsell_arm, upsell_experiment, upsell_presentation, upsell_offer, order_items, orders, chat_lead CASCADE`,
    );
  });

  it('insertion sans les nouvelles colonnes : line_kind = main, upsell_cents = 0', async () => {
    await bench.client.exec(`
      INSERT INTO orders (id, lead_id, chat_lead_id, total_cents, currency, shipping_mode, payment_method)
        VALUES ('o_ancien', 'l_1', 'cl_1', 13400, 'MAD', 'standard', 'cod');
      INSERT INTO order_items (id, order_id, sku, name, quantity, unit_price_cents)
        VALUES ('oi_ancien', 'o_ancien', 'FEMI-KIT-100', 'Pack FemiGlow', 1, 19900);
      INSERT INTO chat_lead (id, cart_total_cents) VALUES ('cl_1', 19900);
    `);
    expect(await one(`SELECT upsell_cents, upsell_arm_id FROM orders WHERE id = 'o_ancien'`)).toEqual({
      upsell_cents: 0,
      upsell_arm_id: null,
    });
    expect(
      await one(`SELECT line_kind, upsell_offer_id, compare_at_unit_price_cents FROM order_items WHERE id = 'oi_ancien'`),
    ).toEqual({ line_kind: 'main', upsell_offer_id: null, compare_at_unit_price_cents: null });
    expect(await one(`SELECT upsell_state FROM chat_lead WHERE id = 'cl_1'`)).toEqual({ upsell_state: null });
  });

  it('une commande à deux lignes se lit par Drizzle avec ses colonnes d\'upsell', async () => {
    await seed();
    await bench.db.insert(orders).values({
      id: 'o_duo',
      leadId: 'l_2',
      chatLeadId: 'cl_test00000000000000001',
      totalCents: 19300,
      currency: 'MAD',
      shippingMode: 'standard',
      paymentMethod: 'cod',
      upsellCents: 5900,
      upsellArmId: 'uar_brasa000000000000001',
    });
    await bench.db.insert(orderItems).values([
      { id: 'oi_1', orderId: 'o_duo', sku: 'FEMI-KIT-100', name: 'Pack FemiGlow', quantity: 1, unitPriceCents: 19900 },
      {
        id: 'oi_2',
        orderId: 'o_duo',
        sku: 'FEMI-KIT-100',
        name: 'Kit duo',
        quantity: 1,
        unitPriceCents: 5900,
        lineKind: 'upsell',
        upsellOfferId: 'uof_test0000000000000001',
        compareAtUnitPriceCents: 9900,
      },
    ]);
    const lines = await bench.db.select().from(orderItems).where(eq(orderItems.orderId, 'o_duo'));
    expect(lines.map((l) => l.lineKind).sort()).toEqual(['main', 'upsell']);
    const [order] = await bench.db.select().from(orders).where(eq(orders.id, 'o_duo'));
    expect(order).toMatchObject({ upsellCents: 5900, upsellArmId: 'uar_brasa000000000000001' });

    // Offre supprimée de force : la ligne reste, son lien passe à nul (SET NULL).
    await bench.client.exec(`DELETE FROM upsell_arm; DELETE FROM upsell_presentation; DELETE FROM upsell_offer;`);
    expect(await one(`SELECT line_kind, upsell_offer_id, name FROM order_items WHERE id = 'oi_2'`)).toEqual({
      line_kind: 'upsell',
      upsell_offer_id: null,
      name: 'Kit duo',
    });
    expect(await one(`SELECT upsell_arm_id, upsell_cents FROM orders WHERE id = 'o_duo'`)).toEqual({
      upsell_arm_id: null,
      upsell_cents: 5900,
    });
  });

  it('l\'état d\'upsell de la fiche fait l\'aller-retour en jsonb', async () => {
    const state = {
      experimentId: 'uex_test0000000000000001',
      armId: 'uar_brasa000000000000001',
      offerId: 'uof_test0000000000000001',
      presentationId: 'upr_test0000000000000001',
      exposed: true,
      selected: true,
      upsellCents: 5900,
    };
    await bench.client.query(`INSERT INTO chat_lead (id, upsell_state) VALUES ('cl_2', $1)`, [JSON.stringify(state)]);
    const [lead] = await bench.db.select({ upsellState: chatLead.upsellState }).from(chatLead).where(eq(chatLead.id, 'cl_2'));
    expect(lead?.upsellState).toEqual(state);
  });
});

describe('migration de l\'upsell — écritures interdites refusées', () => {
  beforeEach(async () => {
    await bench.client.exec(
      `TRUNCATE upsell_decision_log, upsell_assignment, upsell_arm, upsell_experiment, upsell_presentation, upsell_offer, order_items, orders, chat_lead CASCADE`,
    );
    await seed();
  });

  const refuse = (sqlText: string) => expect(bench.client.exec(sqlText)).rejects.toThrow();
  const accepte = (sqlText: string) => expect(bench.client.exec(sqlText)).resolves.toBeDefined();

  it('une seconde ligne de réglages ; des bornes dépassées', async () => {
    await refuse(`INSERT INTO upsell_settings (id) VALUES ('autre')`);
    await refuse(`UPDATE upsell_settings SET holdout_default_pct = 4`);
    await refuse(`UPDATE upsell_settings SET holdout_default_pct = 51`);
    await refuse(`UPDATE upsell_settings SET guardrail_drop_bp = -1`);
  });

  it('une nature de ligne inconnue, un prix de référence nul, un montant d\'upsell négatif', async () => {
    await bench.client.exec(
      `INSERT INTO orders (id, total_cents, currency) VALUES ('o_1', 100, 'MAD');
       INSERT INTO order_items (id, order_id, sku, quantity) VALUES ('oi_1', 'o_1', 'K', 1);`,
    );
    await refuse(`UPDATE order_items SET line_kind = 'bonus' WHERE id = 'oi_1'`);
    await refuse(`UPDATE order_items SET compare_at_unit_price_cents = 0 WHERE id = 'oi_1'`);
    await refuse(`UPDATE order_items SET upsell_offer_id = 'uof_inconnue' WHERE id = 'oi_1'`);
    await refuse(`UPDATE orders SET upsell_cents = -1 WHERE id = 'o_1'`);
    await refuse(`UPDATE orders SET upsell_arm_id = 'uar_inconnu' WHERE id = 'o_1'`);
    await refuse(`UPDATE chat_lead SET upsell_state = '[]'::jsonb`);
    await accepte(`UPDATE order_items SET line_kind = 'upsell', upsell_offer_id = 'uof_test0000000000000001' WHERE id = 'oi_1'`);
  });

  it('les listes fermées de contracts.ts sont celles des contraintes', async () => {
    const tryAll = async (values: readonly string[], sqlFor: (value: string) => string) => {
      for (const value of values) await accepte(sqlFor(value));
      await refuse(sqlFor('valeur_inconnue'));
    };
    await tryAll(UPSELL_OFFER_TYPES, (v) => `UPDATE upsell_offer SET type = '${v}'`);
    await tryAll(UPSELL_OFFER_STATUSES, (v) => `UPDATE upsell_offer SET status = '${v}'`);
    await tryAll(UPSELL_TEMPLATES, (v) => `UPDATE upsell_presentation SET template = '${v}'`);
    await tryAll(UPSELL_PLACEMENTS, (v) => `UPDATE upsell_presentation SET placement = '${v}'`);
    await tryAll(UPSELL_PRESENTATION_STATUSES, (v) => `UPDATE upsell_presentation SET status = '${v}'`);
    await tryAll(UPSELL_EXPERIMENT_STATUSES, (v) => `UPDATE upsell_experiment SET status = '${v}'`);
    await tryAll(UPSELL_STRATEGIES, (v) => `UPDATE upsell_experiment SET strategy = '${v}'`);
    await tryAll(UPSELL_ARM_STATUSES, (v) => `UPDATE upsell_arm SET status = '${v}'`);
    let n = 0;
    await tryAll(
      UPSELL_DECISION_KINDS,
      (v) =>
        `INSERT INTO upsell_decision_log (id, experiment_id, kind) VALUES ('udl_${(n += 1)}', 'uex_test0000000000000001', '${v}')`,
    );
    expect(UPSELL_DECISION_KINDS).toContain('alert');
  });

  it('des clés mal formées ; une clé d\'offre en double', async () => {
    await refuse(`UPDATE upsell_offer SET key = 'Duo Maman'`);
    await refuse(`UPDATE upsell_offer SET key = 'a'`);
    await refuse(`UPDATE upsell_offer SET crm_label = '   '`);
    await refuse(`UPDATE upsell_offer SET max_per_order = 6`);
    await refuse(`UPDATE upsell_offer SET lines = '{}'::jsonb`);
    await refuse(
      `INSERT INTO upsell_offer (id, key, name, type, crm_label) VALUES ('uof_2', 'duo-maman', 'Bis', 'extra_unit', 'Kit duo')`,
    );
  });

  it('un témoin avec présentation, un bras sans présentation, deux témoins, une clé de bras en double', async () => {
    await refuse(`UPDATE upsell_arm SET presentation_id = 'upr_test0000000000000001' WHERE is_control`);
    await refuse(`UPDATE upsell_arm SET presentation_id = NULL WHERE NOT is_control`);
    await refuse(
      `INSERT INTO upsell_arm (id, experiment_id, key, label, is_control, base_weight_bp, weight_bp)
         VALUES ('uar_2', 'uex_test0000000000000001', 'temoin2', 'T2', true, 0, 0)`,
    );
    await refuse(
      `INSERT INTO upsell_arm (id, experiment_id, key, label, is_control, presentation_id, base_weight_bp, weight_bp)
         VALUES ('uar_3', 'uex_test0000000000000001', 'a', 'A bis', false, 'upr_test0000000000000001', 0, 0)`,
    );
    await refuse(`UPDATE upsell_arm SET weight_bp = 10001`);
  });

  it('deux expériences en cours sur le même emplacement', async () => {
    await bench.client.exec(`UPDATE upsell_experiment SET status = 'running'`);
    await bench.client.exec(`INSERT INTO upsell_experiment (id, key, name) VALUES ('uex_2', 'duo-suite', 'Suite')`);
    await refuse(`UPDATE upsell_experiment SET status = 'running' WHERE id = 'uex_2'`);
    await accepte(`UPDATE upsell_experiment SET status = 'paused' WHERE id = 'uex_2'`);
    await refuse(`UPDATE upsell_experiment SET holdout_pct = 60 WHERE id = 'uex_2'`);
    await refuse(
      `UPDATE upsell_experiment SET started_at = '2026-12-14T08:00:00Z', ended_at = '2026-12-13T08:00:00Z' WHERE id = 'uex_2'`,
    );
  });

  it('une fiche garde son bras ; la commande et son montant vont par paire', async () => {
    const insert = (id: string, arm: string) =>
      `INSERT INTO upsell_assignment (id, experiment_id, arm_id, chat_lead_id, locale)
         VALUES ('${id}', 'uex_test0000000000000001', '${arm}', 'cl_test00000000000000001', 'fr')`;
    await accepte(insert('uas_1', 'uar_brasa000000000000001'));
    await refuse(insert('uas_2', 'uar_temoin00000000000001'));
    await accepte(`${insert('uas_3', 'uar_temoin00000000000001')} ON CONFLICT DO NOTHING`);
    const [row] = await bench.db.select().from(upsellAssignment);
    expect(row).toMatchObject({
      armId: 'uar_brasa000000000000001',
      forced: false,
      selectedFinal: false,
      upsellCents: 0,
      orderId: null,
      orderNetCents: null,
    });

    await refuse(`UPDATE upsell_assignment SET order_net_cents = 15800`);
    await refuse(`UPDATE upsell_assignment SET locale = 'de'`);
    await refuse(`UPDATE upsell_assignment SET device = 'tv'`);
    await bench.client.exec(`INSERT INTO orders (id, total_cents, currency) VALUES ('o_2', 19300, 'MAD')`);
    await accepte(`UPDATE upsell_assignment SET order_id = 'o_2', order_net_cents = 15800, upsell_cents = 5900`);

    // Un bras ou une expérience qui a des fiches ne se supprime pas ; la fiche emporte sa ligne.
    await refuse(`DELETE FROM upsell_arm WHERE id = 'uar_brasa000000000000001'`);
    await refuse(`DELETE FROM upsell_experiment`);
    await bench.client.exec(`DELETE FROM chat_lead WHERE id = 'cl_test00000000000000001'`);
    expect(await one(`SELECT count(*)::int AS n FROM upsell_assignment`)).toEqual({ n: 0 });
  });

  it('une offre visée par une présentation, une présentation visée par un bras ne se suppriment pas', async () => {
    await refuse(`DELETE FROM upsell_offer`);
    await refuse(`DELETE FROM upsell_presentation`);
    // Un brouillon d'expérience supprimé emporte ses bras et son journal.
    await bench.client.exec(
      `INSERT INTO upsell_decision_log (id, experiment_id, kind) VALUES ('udl_x', 'uex_test0000000000000001', 'manual')`,
    );
    await bench.client.exec(`DELETE FROM upsell_experiment`);
    expect(await bench.db.select().from(upsellArm)).toHaveLength(0);
    expect(await bench.db.select().from(upsellDecisionLog)).toHaveLength(0);
  });

  it('les colonnes jsonb font l\'aller-retour par Drizzle', async () => {
    const lines = [
      {
        sku: 'FEMI-KIT-100',
        quantity: 1,
        unitPriceCents: 9900,
        unitPriceWithCodeCents: 5900,
        compareAtUnitPriceCents: 9900,
        compareAtSource: 'main_net' as const,
      },
    ];
    await bench.db.update(upsellOffer).set({ lines, eligibility: { locales: ['fr', 'ar'] } });
    await bench.db
      .update(upsellPresentation)
      .set({ content: { fr: { titre: 'Un 2e kit' } }, style: { fond: 'sable', bordure: 'aucune', accent: 'encre' } });
    await bench.db.update(upsellExperiment).set({ strategyConfig: { decision: { prob_best_min: 0.97 } } });
    const [offer] = await bench.db.select().from(upsellOffer);
    const [presentation] = await bench.db.select().from(upsellPresentation);
    const [experiment] = await bench.db.select().from(upsellExperiment);
    expect(offer?.lines).toEqual(lines);
    expect(offer?.eligibility).toEqual({ locales: ['fr', 'ar'] });
    expect(presentation?.content).toEqual({ fr: { titre: 'Un 2e kit' } });
    expect(presentation?.style).toEqual({ fond: 'sable', bordure: 'aucune', accent: 'encre' });
    expect(experiment?.strategyConfig).toEqual({ decision: { prob_best_min: 0.97 } });
    expect(experiment).toMatchObject({ strategy: 'fixed', holdoutPct: 10, autoSwitch: false, minDays: 7, minPerArm: 400 });
  });
});
