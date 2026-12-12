// @vitest-environment node
/**
 * [revue B2, CO-41] Coupe-circuit FERMÉ PAR DÉFAUT, prouvé sur le vrai code et le
 * vrai SQL : la variable `CHECKOUT_UPSELL` est ABSENTE (rien n'est remplacé dans
 * `config.ts`), l'interrupteur de l'admin est ouvert, une expérience tourne — et
 * pourtant ni le rendu de `/kit`, ni la commande, ni le tirage, ni la coche, ni
 * la tâche planifiée n'envoient une seule requête sur une table `upsell_*`.
 *
 * Toutes les requêtes de `db()` sont relevées par le journal de Drizzle.
 */
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// La variable est retirée AVANT le chargement de `lib/env` (qui la lit une fois).
vi.hoisted(() => {
  delete process.env.CHECKOUT_UPSELL;
});

vi.mock('@/lib/checkout/shipping-fee-server', () => ({ resolveShippingCents: async () => 3500 }));

import { orderRepo, UpsellUnavailableError } from '@/lib/checkout/repos/order-repo';
import { __setTestDb } from '@/lib/db/client';
import { couponEvents, couponGrants, coupons, leads, productStock } from '@/lib/db/schema';
import { createUpsellTestDb, type UpsellTestDb } from '@/test/upsell/pglite';

import { assignLead, recordUpsellState } from './assignment';
import { isUpsellEnvOn } from './config';
import { upsellSettingsRepo } from './db/repos/settings';
import { runUpsellTick } from './experiment/tick';
import { loadServedUpsell, readUpsellServiceState } from './serve';

const KIT = 'FEMI-KIT-100';
const KIT_VARIANT = 'pvar_kit0000000000001';
const OFFER = 'uof_duomaman000000000001';
const PRESENTATION = 'upr_cartecase00000000001';
const EXPERIMENT = 'uex_duolancement00000001';
const ARM_CONTROL = 'uar_temoin00000000000001';
const ARM_A = 'uar_brasa000000000000001';
const LEAD = 'cl_test00000000000000001';

/** Une table de l'upsell nommée dans une requête (les colonnes `upsell_cents`, `upsell_arm_id`… n'en sont pas). */
const UPSELL_TABLE = /"upsell_(settings|offer|presentation|experiment|arm|assignment|decision_log)"/u;

let bench: UpsellTestDb;
const queries: string[] = [];
const upsellQueries = (): string[] => queries.filter((sql) => UPSELL_TABLE.test(sql));

beforeAll(async () => {
  bench = await createUpsellTestDb({ extraTables: [leads, productStock, coupons, couponGrants, couponEvents] });
  const spied = drizzlePglite(bench.client, { logger: { logQuery: (sql: string) => void queries.push(sql) } });
  __setTestDb(spied as unknown as Parameters<typeof __setTestDb>[0]);

  const q = (sql: string, params: unknown[] = []) => bench.client.query(sql, params);
  // Tout est en place pour servir : seul le coupe-circuit du serveur retient le service.
  await q(`UPDATE upsell_settings SET enabled = true WHERE id = 'default'`);
  await q(`INSERT INTO products (id, slug, title) VALUES ('p_kit', 'kit', 'Pack FemiGlow')`);
  await q(`INSERT INTO product_variants (id, product_id, sku, label, price_cents, currency) VALUES ($1, 'p_kit', $2, 'Kit', 19900, 'MAD')`, [KIT_VARIANT, KIT]);
  await q(`INSERT INTO product_stock (variant_id, sku, available, reserved, threshold_low, sell_when_out) VALUES ($1, $2, 500, 0, 5, true)`, [KIT_VARIANT, KIT]);
  await q(
    `INSERT INTO upsell_offer (id, key, name, type, status, lines, eligibility, crm_label) VALUES ($1, 'duo-maman', 'Duo', 'extra_unit', 'active', $2::jsonb, '{}'::jsonb, 'Kit duo')`,
    [OFFER, JSON.stringify([{ sku: KIT, quantity: 1, unitPriceCents: 9900, unitPriceWithCodeCents: 5900, compareAtUnitPriceCents: null, compareAtSource: 'main_net' }])],
  );
  await q(`INSERT INTO upsell_presentation (id, offer_id, name, template, status, version) VALUES ($1, $2, 'Carte', 'carte_case', 'published', 1)`, [PRESENTATION, OFFER]);
  await q(`INSERT INTO upsell_experiment (id, key, name, status, started_at) VALUES ($1, 'duo-lancement', 'Lancement', 'running', now() - interval '30 days')`, [EXPERIMENT]);
  await q(
    `INSERT INTO upsell_arm (id, experiment_id, key, label, is_control, presentation_id, base_weight_bp, weight_bp) VALUES
       ($1, $3, 'temoin', 'Témoin', true, NULL, 5000, 5000), ($2, $3, 'a', 'Carte', false, $4, 5000, 5000)`,
    [ARM_CONTROL, ARM_A, EXPERIMENT, PRESENTATION],
  );
  await q(`INSERT INTO chat_lead (id, phone_e164, first_name) VALUES ($1, '+212600000101', 'Test')`, [LEAD]);
});

afterAll(async () => {
  const { __resetTestDb } = await import('@/lib/db/client');
  __resetTestDb();
  await bench.close();
});

beforeEach(() => {
  queries.length = 0;
});

describe('CHECKOUT_UPSELL absente : coupé par le serveur, aucune lecture en base pour l\'upsell', () => {
  it('la variable est bien absente, et lue « coupé »', () => {
    expect(process.env.CHECKOUT_UPSELL).toBeUndefined();
    expect(isUpsellEnvOn()).toBe(false);
  });

  it('témoin de la mesure : une lecture directe des réglages est bien relevée', async () => {
    expect(await upsellSettingsRepo.isEnabled()).toBe(true);
    expect(upsellQueries()).toHaveLength(1);
  });

  it('rendu de /kit : rien n\'est servi, aucune requête', async () => {
    expect(await readUpsellServiceState()).toBe('env_off');
    expect(await loadServedUpsell('step2_inline', { forcedArmKey: 'a' })).toBeNull();
    expect(await loadServedUpsell('step2_inline')).toBeNull();
    expect(queries).toEqual([]);
  });

  it('commande d\'un kit : elle passe, sans une requête sur une table de l\'upsell', async () => {
    const order = await orderRepo.createOrder({
      chatLeadId: LEAD,
      contact: { phoneE164: '+212600000101', firstName: 'Test' },
      currency: 'MAD',
      paymentMethod: 'cod',
      shippingMode: 'standard',
      shippingCity: 'Casablanca',
      formContext: { formId: 'wizard_kit', formMode: 'wizard_embed', variantKey: 'A' },
      items: [{ sku: KIT, name: 'Pack FemiGlow', quantity: 1, unitPriceCents: 19900 }],
      expectedTotalCents: 19900,
    });
    expect(order).toMatchObject({ totalCents: 23400, upsellCents: 0, upsellArmId: null });
    // La commande a bien parlé à la base (le relevé fonctionne), jamais à l'upsell.
    expect(queries.length).toBeGreaterThan(0);
    expect(upsellQueries()).toEqual([]);
  });

  it('commande avec une ligne d\'upsell : refus `upsell_unavailable` (off), sans une requête sur une table de l\'upsell', async () => {
    const attempt = orderRepo.createOrder({
      chatLeadId: LEAD,
      contact: { phoneE164: '+212600000101', firstName: 'Test' },
      currency: 'MAD',
      paymentMethod: 'cod',
      shippingMode: 'standard',
      shippingCity: 'Casablanca',
      formContext: { formId: 'wizard_kit', formMode: 'wizard_embed', variantKey: 'A' },
      items: [
        { sku: KIT, name: 'Pack FemiGlow', quantity: 1, unitPriceCents: 19900 },
        { sku: KIT, name: 'Kit duo', quantity: 1, unitPriceCents: 9900, kind: 'upsell' },
      ],
      upsell: { experimentId: EXPERIMENT, armId: ARM_A },
      expectedTotalCents: 29800,
    });
    await expect(attempt).rejects.toBeInstanceOf(UpsellUnavailableError);
    await expect(attempt).rejects.toMatchObject({ details: { reason: 'off', expectedTotalWithoutUpsellCents: 19900 } });
    expect(upsellQueries()).toEqual([]);
  });

  it('tirage, coche et tâche planifiée : sautés, aucune requête', async () => {
    const now = new Date();
    expect(await assignLead({ leadId: LEAD, anonymousId: null, cookieAid: null, locale: 'fr', device: 'mobile', forcedArmKey: 'a', now })).toEqual({
      status: 'skipped',
      reason: 'env_off',
    });
    const state = await recordUpsellState({ leadId: LEAD, experimentId: EXPERIMENT, armId: ARM_A, exposed: true, selected: true, locale: 'fr', device: 'mobile', promoCodeApplied: false, now });
    expect(state).toEqual({ status: 'skipped', reason: 'upsell_off' });
    expect(await runUpsellTick({ now, budgetMs: 1000 })).toMatchObject({ skipped: 'env_off' });
    expect(queries).toEqual([]);
    expect((await bench.client.query(`SELECT count(*)::int AS n FROM upsell_assignment`)).rows).toEqual([{ n: 0 }]);
  });
});
