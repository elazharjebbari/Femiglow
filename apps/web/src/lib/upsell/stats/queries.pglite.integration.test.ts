// @vitest-environment node
/**
 * Statistiques par bras sur un vrai PostgreSQL en mémoire (UPS-023) : le jeu
 * d'exemple du dossier, puis un jeu plus large — chiffres attendus au centime.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { loadUpsellExamples } from '@/lib/upsell/__fixtures__';
import { createUpsellTestDb, type UpsellTestDb } from '@/test/upsell/pglite';

import {
  UPSELL_MATURITY_MINUTES,
  computeUpsellIndicators,
  getUpsellArmAmounts,
  getUpsellArmStats,
  getUpsellDailyArmStats,
  getUpsellStatsExclusions,
  sumUpsellCounts,
  type UpsellArmStats,
  type UpsellStatsFilter,
} from './queries';

let bench: UpsellTestDb;

const examples = loadUpsellExamples();
const EXPERIMENT = examples.upsell_experiment.id;
const ARM = { temoin: 'uar_temoin00000000000001', a: 'uar_brasa000000000000001', b: 'uar_brasb000000000000001', c: 'uar_brasc000000000000001' } as const;

/** Les quatre fiches d'exemple sont affectées vers 10:00 UTC le 14/12/2026. */
const NOW = new Date('2026-12-14T12:00:00.000Z');
const minutesBefore = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const filter = (overrides: Partial<UpsellStatsFilter> = {}): UpsellStatsFilter => ({ experimentId: EXPERIMENT, now: NOW, ...overrides });

interface Fiche {
  arm: keyof typeof ARM;
  assignedAt: Date;
  exposed?: boolean;
  selected?: boolean;
  selectedFinal?: boolean;
  /** Total commandé hors livraison ; absent = pas de commande. */
  orderNetCents?: number;
  upsellCents?: number;
  forced?: boolean;
  locale?: 'fr' | 'ar' | 'en';
  device?: 'mobile' | 'tablet' | 'desktop' | null;
}

let serial = 0;

/** Ajoute une fiche, son affectation et, s'il y a lieu, sa commande. */
async function addFiche(fiche: Fiche): Promise<void> {
  serial += 1;
  const suffix = String(serial).padStart(6, '0');
  const leadId = `cl_stats00000000${suffix}`;
  const orderId = fiche.orderNetCents === undefined ? null : `o_stats00000000${suffix}`;
  await bench.client.query(`INSERT INTO chat_lead (id) VALUES ($1)`, [leadId]);
  if (orderId) await bench.client.query(`INSERT INTO orders (id) VALUES ($1)`, [orderId]);
  const at = fiche.assignedAt.toISOString();
  await bench.client.query(
    `INSERT INTO upsell_assignment (id, experiment_id, arm_id, chat_lead_id, locale, device, assigned_at, exposed_at, selected_at,
                                    selected_final, order_id, order_net_cents, upsell_cents, forced)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [
      `uas_stats00000000${suffix}`, EXPERIMENT, ARM[fiche.arm], leadId, fiche.locale ?? 'fr', fiche.device === undefined ? 'mobile' : fiche.device, at,
      fiche.exposed ? at : null, fiche.selected ? at : null, fiche.selectedFinal ?? fiche.selected ?? false,
      orderId, fiche.orderNetCents ?? null, fiche.upsellCents ?? 0, fiche.forced ?? false,
    ],
  );
}

/** Le jeu d'exemple du dossier : quatre fiches, une par bras. */
async function seedExamples(): Promise<void> {
  for (const a of examples.upsell_assignment) {
    await bench.client.query(`INSERT INTO chat_lead (id) VALUES ($1)`, [a.chat_lead_id]);
    if (a.order_id) await bench.client.query(`INSERT INTO orders (id) VALUES ($1)`, [a.order_id]);
    await bench.client.query(
      `INSERT INTO upsell_assignment (id, experiment_id, arm_id, chat_lead_id, anonymous_id, locale, device, assigned_at, exposed_at, selected_at,
                                      unselected_at, selected_final, order_id, order_net_cents, upsell_cents, forced)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
      [a.id, a.experiment_id, a.arm_id, a.chat_lead_id, a.anonymous_id, a.locale, a.device, a.assigned_at, a.exposed_at, a.selected_at,
        a.unselected_at, a.selected_final, a.order_id, a.order_net_cents, a.upsell_cents, a.forced],
    );
  }
}

const byKey = (rows: readonly UpsellArmStats[]) => Object.fromEntries(rows.map((row) => [row.key, row]));

beforeAll(async () => {
  bench = await createUpsellTestDb({ bind: true });
});

afterAll(async () => {
  await bench.close();
});

beforeEach(async () => {
  serial = 0;
  await bench.client.exec(
    `TRUNCATE upsell_decision_log, upsell_assignment, upsell_arm, upsell_experiment, upsell_presentation, upsell_offer, order_items, orders, chat_lead CASCADE`,
  );
  const offer = examples.upsell_offer;
  await bench.client.query(
    `INSERT INTO upsell_offer (id, key, name, type, status, lines, crm_label) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
    [offer.id, offer.key, offer.name, offer.type, offer.status, JSON.stringify(offer.lines), offer.crm_label],
  );
  for (const p of examples.upsell_presentation) {
    await bench.client.query(`INSERT INTO upsell_presentation (id, offer_id, name, template, status) VALUES ($1, $2, $3, $4, $5)`, [
      p.id, p.offer_id, p.name, p.template, p.status,
    ]);
  }
  await bench.client.query(`INSERT INTO upsell_experiment (id, key, name, status, started_at) VALUES ($1, $2, $3, 'running', $4)`, [
    EXPERIMENT, examples.upsell_experiment.key, examples.upsell_experiment.name, examples.upsell_experiment.started_at,
  ]);
  for (const arm of examples.upsell_arm) {
    await bench.client.query(
      `INSERT INTO upsell_arm (id, experiment_id, key, label, is_control, presentation_id, base_weight_bp, weight_bp) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [arm.id, arm.experiment_id, arm.key, arm.label, arm.is_control, arm.presentation_id, arm.base_weight_bp, arm.weight_bp],
    );
  }
});

describe('jeu d\'exemple du dossier', () => {
  beforeEach(seedExamples);

  it('quatre bras, témoin en tête, chiffres au centime', async () => {
    const rows = await getUpsellArmStats(filter());
    expect(rows.map((row) => row.key)).toEqual(['temoin', 'a', 'b', 'c']);
    const arms = byKey(rows);

    expect(arms.temoin).toMatchObject({
      armId: ARM.temoin, isControl: true, status: 'active', presentationId: null, baseWeightBp: 2500, weightBp: 2500,
      assigned: 1, exposed: 0, selected: 0, unselected: 0, orders: 1, ordersWithUpsell: 0, revenueNetCents: 9900, upsellCents: 0,
      takeRate: 0, revenuePerLeadCents: 9900, averageOrderCents: 9900, orderRate: 1, viewRate: 0, unselectRate: null,
    });
    expect(arms.a).toMatchObject({
      isControl: false, presentationId: 'upr_cartecasea0000000001',
      assigned: 1, exposed: 1, selected: 1, unselected: 0, orders: 1, ordersWithUpsell: 1, revenueNetCents: 15800, upsellCents: 5900,
      takeRate: 1, revenuePerLeadCents: 15800, averageOrderCents: 15800, orderRate: 1, viewRate: 1, unselectRate: 0,
    });
    expect(arms.b).toMatchObject({
      assigned: 1, exposed: 1, selected: 0, orders: 1, ordersWithUpsell: 0, revenueNetCents: 9900, upsellCents: 0,
      takeRate: 0, revenuePerLeadCents: 9900, orderRate: 1, viewRate: 1, unselectRate: null,
    });
    // Bras C : vu, coché, abandon. La fiche sans commande compte pour 0 dans le revenu par fiche.
    expect(arms.c).toMatchObject({
      assigned: 1, exposed: 1, selected: 1, unselected: 0, orders: 0, ordersWithUpsell: 0, revenueNetCents: 0, upsellCents: 0,
      takeRate: null, revenuePerLeadCents: 0, averageOrderCents: null, orderRate: 0, viewRate: 1, unselectRate: 0,
    });
  });

  it('ligne de total : toutes fiches, toutes commandes', () =>
    getUpsellArmStats(filter()).then((rows) => {
      expect(sumUpsellCounts(rows)).toMatchObject({
        assigned: 4, exposed: 3, selected: 2, unselected: 0, orders: 3, ordersWithUpsell: 1, revenueNetCents: 35600, upsellCents: 5900,
        revenuePerLeadCents: 8900, orderRate: 0.75, viewRate: 0.75, unselectRate: 0,
      });
      expect(sumUpsellCounts(rows).takeRate).toBeCloseTo(1 / 3, 10);
    }));

  it('découpes par langue et par appareil', async () => {
    const ar = byKey(await getUpsellArmStats(filter({ locale: 'ar' })));
    expect([ar.temoin?.assigned, ar.a?.assigned, ar.b?.assigned, ar.c?.assigned]).toEqual([0, 0, 1, 0]);
    const desktop = byKey(await getUpsellArmStats(filter({ device: 'desktop' })));
    expect([desktop.temoin?.assigned, desktop.a?.assigned, desktop.b?.assigned, desktop.c?.assigned]).toEqual([0, 0, 0, 1]);
    const frMobile = await getUpsellArmStats(filter({ locale: 'fr', device: 'mobile' }));
    expect(sumUpsellCounts(frMobile)).toMatchObject({ assigned: 2, revenueNetCents: 25700 });
  });

  it('fenêtre sur assigned_at : borne basse incluse, borne haute exclue', async () => {
    const from = new Date('2026-12-14T10:02:11.000Z');
    const to = new Date('2026-12-14T10:09:00.000Z');
    const rows = byKey(await getUpsellArmStats(filter({ from, to })));
    expect([rows.temoin?.assigned, rows.a?.assigned, rows.b?.assigned, rows.c?.assigned]).toEqual([0, 1, 1, 0]);
  });

  it('expérience inconnue : liste vide ; bras sans fiche : zéros et taux nuls', async () => {
    expect(await getUpsellArmStats(filter({ experimentId: 'uex_inconnu0000000000001' }))).toEqual([]);
    const none = await getUpsellArmStats(filter({ from: new Date('2027-01-01T00:00:00.000Z') }));
    expect(none).toHaveLength(4);
    for (const row of none) {
      expect(row).toMatchObject({
        assigned: 0, exposed: 0, selected: 0, unselected: 0, orders: 0, ordersWithUpsell: 0, revenueNetCents: 0, upsellCents: 0,
        takeRate: null, revenuePerLeadCents: null, averageOrderCents: null, orderRate: null, viewRate: null, unselectRate: null,
      });
    }
  });
});

describe('règles de calcul', () => {
  beforeEach(async () => {
    await seedExamples();
    // Témoin : une fiche jamais exposée, sans commande.
    await addFiche({ arm: 'temoin', assignedAt: minutesBefore(100) });
    // Bras A : affectée, jamais vue, sans commande (elle compte au dénominateur).
    await addFiche({ arm: 'a', assignedAt: minutesBefore(95) });
    // Bras A : vue, cochée puis décochée, commande d'un seul kit.
    await addFiche({ arm: 'a', assignedAt: minutesBefore(90), exposed: true, selected: true, selectedFinal: false, orderNetCents: 9900 });
    // Bras A : fiche FORCÉE pour la recette, avec une grosse commande.
    await addFiche({ arm: 'a', assignedAt: minutesBefore(85), exposed: true, selected: true, orderNetCents: 29800, upsellCents: 9900, forced: true });
    // Bras A : fiche trop jeune (30 minutes), déjà commandée avec le 2e kit.
    await addFiche({ arm: 'a', assignedAt: minutesBefore(30), exposed: true, selected: true, orderNetCents: 15800, upsellCents: 5900 });
    // Bras B : fiche affectée il y a exactement 60 minutes : mûre.
    await addFiche({ arm: 'b', assignedAt: minutesBefore(UPSELL_MATURITY_MINUTES), exposed: true, locale: 'ar' });
    // Bras B : fiche affectée il y a 59 minutes : pas encore mûre.
    await addFiche({ arm: 'b', assignedAt: minutesBefore(59), exposed: true, orderNetCents: 9900 });
  });

  it('dénominateur = fiches affectées, vues ou non, témoin compris', async () => {
    const arms = byKey(await getUpsellArmStats(filter()));
    // Témoin : 2 fiches, aucune vue, 1 commande à 99 MAD → 49,50 MAD par fiche.
    expect(arms.temoin).toMatchObject({ assigned: 2, exposed: 0, orders: 1, revenueNetCents: 9900, revenuePerLeadCents: 4950, orderRate: 0.5, viewRate: 0 });
    // Bras A : 3 fiches mûres non forcées, dont 1 jamais vue.
    expect(arms.a).toMatchObject({ assigned: 3, exposed: 2, selected: 2, unselected: 1, orders: 2, ordersWithUpsell: 1, revenueNetCents: 25700, upsellCents: 5900 });
  });

  it('revenu par fiche (K02) = Σ order_net_cents / fiches ; taux de commande (K04) = commandes / fiches', async () => {
    const arms = byKey(await getUpsellArmStats(filter()));
    expect(arms.a?.revenuePerLeadCents).toBeCloseTo(25700 / 3, 8); // 85,67 MAD
    expect(arms.a?.orderRate).toBeCloseTo(2 / 3, 10);
    expect(arms.a?.viewRate).toBeCloseTo(2 / 3, 10);
    expect(arms.a).toMatchObject({ takeRate: 0.5, averageOrderCents: 12850, unselectRate: 0.5 });
    expect(arms.b).toMatchObject({ assigned: 2, orders: 1, revenueNetCents: 9900, revenuePerLeadCents: 4950, orderRate: 0.5, viewRate: 1 });
    expect(arms.c).toMatchObject({ assigned: 1, orders: 0, revenuePerLeadCents: 0, orderRate: 0 });
  });

  it('fiches forcées exclues, mûres ou non', async () => {
    const mature = byKey(await getUpsellArmStats(filter()));
    const all = byKey(await getUpsellArmStats(filter({ mature: false })));
    // La commande forcée de 298 MAD n'apparaît dans aucun des deux calculs.
    expect(mature.a?.revenueNetCents).toBe(25700);
    expect(all.a).toMatchObject({ assigned: 4, orders: 3, ordersWithUpsell: 2, revenueNetCents: 41500, upsellCents: 11800 });
    expect(sumUpsellCounts(Object.values(all)).assigned).toBe(10);
    const stored = await bench.client.query<{ n: number }>(`SELECT count(*)::int AS n FROM upsell_assignment`);
    expect(stored.rows[0]?.n).toBe(11);
  });

  it('fiches affectées depuis moins de 60 minutes exclues des chiffres mûrs ; 60 minutes pile comptent', async () => {
    const mature = byKey(await getUpsellArmStats(filter()));
    expect(mature.b).toMatchObject({ assigned: 2, exposed: 2, orders: 1 });
    const all = byKey(await getUpsellArmStats(filter({ mature: false })));
    expect(all.b).toMatchObject({ assigned: 3, exposed: 3, orders: 2, revenueNetCents: 19800 });
    // Une heure plus tard, les deux fiches jeunes ont mûri.
    const later = byKey(await getUpsellArmStats(filter({ now: new Date(NOW.getTime() + 60 * 60_000) })));
    expect(later.a).toMatchObject({ assigned: 4, revenueNetCents: 41500 });
    expect(later.b).toMatchObject({ assigned: 3 });
    // Seuil réglable (maturity_minutes de la configuration).
    const short = byKey(await getUpsellArmStats(filter({ maturityMinutes: 30 })));
    expect(short.a).toMatchObject({ assigned: 4 });
    expect(short.b).toMatchObject({ assigned: 3 });
  });

  it('ce qui est écarté est compté à part', async () => {
    expect(await getUpsellStatsExclusions(filter())).toEqual({ forced: 1, immature: 2 });
    expect(await getUpsellStatsExclusions(filter({ mature: false }))).toEqual({ forced: 1, immature: 0 });
    expect(await getUpsellStatsExclusions(filter({ locale: 'ar' }))).toEqual({ forced: 0, immature: 0 });
  });

  it('effectif par montant : clé 0 = sans commande, fiches forcées et jeunes exclues', async () => {
    const amounts = Object.fromEntries((await getUpsellArmAmounts(filter())).map((row) => [row.key, Object.fromEntries(row.amounts)]));
    expect(amounts).toEqual({
      temoin: { 0: 1, 9900: 1 },
      a: { 0: 1, 9900: 1, 15800: 1 },
      b: { 0: 1, 9900: 1 },
      c: { 0: 1 },
    });
    const all = await getUpsellArmAmounts(filter({ mature: false }));
    expect(Object.fromEntries(all.find((row) => row.key === 'a')?.amounts ?? [])).toEqual({ 0: 1, 9900: 1, 15800: 2 });
    const empty = await getUpsellArmAmounts(filter({ from: new Date('2027-01-01T00:00:00.000Z') }));
    expect(empty.map((row) => row.amounts.size)).toEqual([0, 0, 0, 0]);
  });

  it('par jour, en heure du Maroc : une fiche de 23:30 UTC compte le lendemain', async () => {
    await addFiche({ arm: 'c', assignedAt: new Date('2026-12-13T23:30:00.000Z'), exposed: true, orderNetCents: 9900 });
    await addFiche({ arm: 'c', assignedAt: new Date('2026-12-13T22:30:00.000Z') });
    const days = await getUpsellDailyArmStats(filter());
    expect([...new Set(days.map((row) => row.day))]).toEqual(['2026-12-14', '2026-12-13']);
    const c14 = days.find((row) => row.day === '2026-12-14' && row.key === 'c');
    const c13 = days.find((row) => row.day === '2026-12-13' && row.key === 'c');
    expect(c14).toMatchObject({ assigned: 2, orders: 1, revenueNetCents: 9900, revenuePerLeadCents: 4950, orderRate: 0.5 });
    expect(c13).toMatchObject({ assigned: 1, orders: 0, revenuePerLeadCents: 0 });
    expect(days.filter((row) => row.day === '2026-12-14').map((row) => row.key)).toEqual(['temoin', 'a', 'b', 'c']);
    // La somme des jours redonne le total par bras.
    const total = sumUpsellCounts(await getUpsellArmStats(filter()));
    expect(sumUpsellCounts(days)).toMatchObject({ assigned: total.assigned, orders: total.orders, revenueNetCents: total.revenueNetCents });
  });
});

describe('lecture seule', () => {
  beforeEach(seedExamples);

  it('toutes les requêtes passent dans une session en lecture seule', async () => {
    await bench.client.exec(`SET default_transaction_read_only = on`);
    try {
      // Témoin du réglage : une écriture est bien refusée dans cette session.
      await expect(bench.client.exec(`UPDATE upsell_assignment SET upsell_cents = 1`)).rejects.toThrow(/read-only/u);
      expect(await getUpsellArmStats(filter())).toHaveLength(4);
      expect(await getUpsellDailyArmStats(filter())).toHaveLength(4);
      expect(await getUpsellArmAmounts(filter())).toHaveLength(4);
      expect(await getUpsellStatsExclusions(filter())).toEqual({ forced: 0, immature: 0 });
    } finally {
      await bench.client.exec(`SET default_transaction_read_only = off`);
    }
  });

  it('le fichier ne contient aucune écriture', () => {
    const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'queries.ts'), 'utf8');
    expect(source).not.toMatch(/\.(insert|update|delete|execute|transaction)\(/u);
    expect(source).not.toMatch(/\b(INSERT|UPDATE|DELETE|TRUNCATE)\b/u);
    expect(source).not.toMatch(/Date\.now\(\)|new Date\(\)|Math\.random/u);
  });

  it('les indicateurs ne divisent jamais par zéro', () => {
    expect(computeUpsellIndicators({ assigned: 0, exposed: 0, selected: 0, unselected: 0, orders: 0, ordersWithUpsell: 0, revenueNetCents: 0, upsellCents: 0 })).toEqual({
      takeRate: null, revenuePerLeadCents: null, averageOrderCents: null, orderRate: null, viewRate: null, unselectRate: null,
    });
  });
});
