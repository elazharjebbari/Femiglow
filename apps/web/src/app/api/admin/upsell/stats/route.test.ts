// @vitest-environment node
/**
 * UPS-039 — route des statistiques : `read` requis, paramètres validés,
 * chiffres par bras rendus par `stats/queries.ts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { rbacDefault } from '@/lib/admin-config/defaults';
import { auditEvents } from '@/lib/db/schema';
import { createUpsellTestDb, type UpsellTestDb } from '@/test/upsell/pglite';

const mocks = vi.hoisted(() => ({ getAdminSession: vi.fn(), getAdminRole: vi.fn(), getSection: vi.fn() }));
vi.mock('@/lib/auth/require-admin', () => ({ getAdminSession: mocks.getAdminSession }));
vi.mock('@/lib/legal/permissions', () => ({ getAdminRole: mocks.getAdminRole }));
vi.mock('@/lib/admin-config/resolve', () => ({ getSection: mocks.getSection }));
vi.mock('@/lib/logging/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
// CO-34 : la vraie lecture commune, avec une panne déclenchable pour le cas « calcul en échec ».
const engineSwitch = vi.hoisted(() => ({ fail: false, calls: 0 }));
vi.mock('@/lib/upsell/experiment/readings', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/upsell/experiment/readings')>();
  return {
    ...original,
    loadExperimentEngine: async (...args: Parameters<typeof original.loadExperimentEngine>) => {
      engineSwitch.calls += 1;
      if (engineSwitch.fail) throw new Error('lecture du moteur impossible');
      return original.loadExperimentEngine(...args);
    },
  };
});

import { logger } from '@/lib/logging/logger';
import { UPSELL_LOG } from '@/lib/upsell/contracts';
import { tickSeed, type UpsellExperimentEngine } from '@/lib/upsell/experiment/readings';

import { GET } from './route';

const ORIGIN = 'http://localhost:3000';
const BASE = `${ORIGIN}/api/admin/upsell/stats`;
type Role = 'superadmin' | 'admin' | 'editor' | 'viewer';

let bench: UpsellTestDb;

function as(role: Role | null): void {
  mocks.getAdminSession.mockResolvedValue(role ? { adminId: 'adm_test', email: 'test@example.invalid', issuedAt: 0, expiresAt: 1 } : null);
  mocks.getAdminRole.mockResolvedValue(role ?? 'viewer');
  mocks.getSection.mockResolvedValue({ section: 'rbac', payload: rbacDefault, meta: {} });
}

function req(method: string, url = BASE, body?: unknown, origin: string | null = ORIGIN): Request {
  return new Request(url, {
    method,
    headers: { ...(origin ? { origin } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}

interface ErrorBody {
  error: { code: string; message: string; details?: Record<string, unknown> };
}
async function read<T = Record<string, unknown>>(response: Response): Promise<T> {
  return (await response.json()) as T;
}
async function errorCode(response: Response): Promise<string> {
  return (await read<ErrorBody>(response)).error.code;
}


const EXPERIMENT = 'uex_test0000000000000001';
const CONTROL = 'uar_temoin00000000000001';
const ARM_A = 'uar_brasa000000000000001';

let seq = 0;
async function assign(armId: string, options: { minutesAgo: number; order?: number; upsell?: number; forced?: boolean; locale?: string }): Promise<void> {
  seq += 1;
  const lead = `cl_test${String(seq).padStart(6, '0')}`;
  const order = options.order === undefined ? null : `o_test${String(seq).padStart(6, '0')}`;
  await bench.client.query('INSERT INTO chat_lead (id) VALUES ($1)', [lead]);
  if (order) await bench.client.query('INSERT INTO orders (id) VALUES ($1)', [order]);
  await bench.client.query(
    `INSERT INTO upsell_assignment (id, experiment_id, arm_id, chat_lead_id, locale, device, assigned_at, selected_final, order_id, order_net_cents, upsell_cents, forced)
       VALUES ($1, $2, $3, $4, $5, 'mobile', now() - ($6 || ' minutes')::interval, $7, $8, $9, $10, $11)`,
    [`uas_test${String(seq).padStart(6, '0')}`, EXPERIMENT, armId, lead, options.locale ?? 'fr', String(options.minutesAgo), (options.upsell ?? 0) > 0, order, options.order ?? null, options.upsell ?? 0, options.forced ?? false],
  );
}

beforeAll(async () => {
  bench = await createUpsellTestDb({ bind: true, extraTables: [auditEvents] });
  await bench.client.query(`INSERT INTO upsell_experiment (id, key, name, status, started_at) VALUES ($1, 'duo-test', 'Test', 'running', now() - interval '3 days')`, [EXPERIMENT]);
  await bench.client.query(`INSERT INTO upsell_offer (id, key, name, type, status, lines, crm_label) VALUES ('uof_test0000000000000001', 'duo', 'Duo', 'extra_unit', 'active', '[]'::jsonb, 'Kit duo')`);
  await bench.client.query(`INSERT INTO upsell_presentation (id, offer_id, name, template, status) VALUES ('upr_test0000000000000001', 'uof_test0000000000000001', 'A', 'carte_case', 'published')`);
  await bench.client.query(
    `INSERT INTO upsell_arm (id, experiment_id, key, label, is_control, presentation_id, base_weight_bp, weight_bp)
       VALUES ($1, $3, 'temoin', 'Témoin', true, NULL, 5000, 5000), ($2, $3, 'a', 'A', false, 'upr_test0000000000000001', 5000, 5000)`,
    [CONTROL, ARM_A, EXPERIMENT],
  );
  // Témoin : 2 fiches mûres, 1 commande à 99. Bras A : 3 fiches mûres (dont 1 en arabe), 2 commandes dont 1 avec 2e kit ;
  // 1 fiche trop jeune, 1 fiche forcée.
  await assign(CONTROL, { minutesAgo: 180, order: 9900 });
  await assign(CONTROL, { minutesAgo: 170 });
  await assign(ARM_A, { minutesAgo: 160, order: 15800, upsell: 5900 });
  await assign(ARM_A, { minutesAgo: 150, order: 9900, locale: 'ar' });
  await assign(ARM_A, { minutesAgo: 140 });
  await assign(ARM_A, { minutesAgo: 5, order: 15800, upsell: 5900 });
  await assign(ARM_A, { minutesAgo: 130, order: 15800, upsell: 5900, forced: true });
});

afterAll(async () => {
  await bench.close();
});

beforeEach(() => {
  vi.clearAllMocks();
  engineSwitch.fail = false;
  engineSwitch.calls = 0;
});

interface StatsBody {
  experimentId: string;
  mature: boolean;
  arms: Array<{ key: string; isControl: boolean; assigned: number; orders: number; ordersWithUpsell: number; revenueNetCents: number; takeRate: number | null }>;
  total: { assigned: number; orders: number; revenueNetCents: number };
  exclusions: { forced: number; immature: number };
  engine: UpsellExperimentEngine | null;
}

describe('GET /stats', () => {
  it('401 sans session ; 403 upsell_forbidden quand la matrice enregistrée n\'a pas la clé upsell', async () => {
    as(null);
    const anonymous = await GET(req('GET', `${BASE}?experiment=${EXPERIMENT}`));
    expect(anonymous.status).toBe(401);
    expect(await errorCode(anonymous)).toBe('unauthorized');

    as('viewer');
    mocks.getSection.mockResolvedValue({ section: 'rbac', payload: { matrix: { viewer: { coupons: ['read'] } } }, meta: {} });
    const forbidden = await GET(req('GET', `${BASE}?experiment=${EXPERIMENT}`));
    expect(forbidden.status).toBe(403);
    expect(await errorCode(forbidden)).toBe('upsell_forbidden');
  });

  it('viewer : chiffres par bras, témoin en tête, fiches mûres seulement, fiche forcée exclue', async () => {
    as('viewer');
    const response = await GET(req('GET', `${BASE}?experiment=${EXPERIMENT}`));
    expect(response.status).toBe(200);
    const body = await read<StatsBody>(response);
    expect(body).toMatchObject({ experimentId: EXPERIMENT, mature: true, exclusions: { forced: 1, immature: 1 } });
    expect(body.arms.map((arm) => arm.key)).toEqual(['temoin', 'a']);
    expect(body.arms[0]).toMatchObject({ isControl: true, assigned: 2, orders: 1, ordersWithUpsell: 0, revenueNetCents: 9900 });
    expect(body.arms[1]).toMatchObject({ isControl: false, assigned: 3, orders: 2, ordersWithUpsell: 1, revenueNetCents: 25700, takeRate: 0.5 });
    expect(body.total).toMatchObject({ assigned: 5, orders: 3, revenueNetCents: 35600 });
  });

  it('maturity=all compte la fiche jeune ; locale=ar découpe', async () => {
    as('viewer');
    const all = await read<StatsBody>(await GET(req('GET', `${BASE}?experiment=${EXPERIMENT}&maturity=all`)));
    expect(all.mature).toBe(false);
    expect(all.arms[1]).toMatchObject({ assigned: 4, orders: 3 });
    expect(all.exclusions).toEqual({ forced: 1, immature: 0 });
    const arabic = await read<StatsBody>(await GET(req('GET', `${BASE}?experiment=${EXPERIMENT}&locale=ar`)));
    expect(arabic.total).toMatchObject({ assigned: 1, orders: 1 });
  });

  it('période : from et to bornent la date d\'affectation', async () => {
    as('viewer');
    const to = new Date(Date.now() - 155 * 60_000).toISOString();
    const body = await read<StatsBody>(await GET(req('GET', `${BASE}?experiment=${EXPERIMENT}&to=${encodeURIComponent(to)}`)));
    expect(body.total).toMatchObject({ assigned: 3 });
  });

  it('paramètres invalides : 422 validation_failed', async () => {
    as('viewer');
    for (const query of [
      '',
      '?experiment=court',
      `?experiment=${EXPERIMENT}&locale=de`,
      `?experiment=${EXPERIMENT}&device=montre`,
      `?experiment=${EXPERIMENT}&from=hier`,
      `?experiment=${EXPERIMENT}&from=2026-12-10T00:00:00.000Z&to=2026-12-01T00:00:00.000Z`,
      `?experiment=${EXPERIMENT}&maturity=jeune`,
      `?experiment=${EXPERIMENT}&inconnu=1`,
    ]) {
      const response = await GET(req('GET', `${BASE}${query}`));
      expect(response.status, query).toBe(422);
      expect(await errorCode(response)).toBe('validation_failed');
    }
  });

  it('expérience inconnue : 404 upsell_not_found ; la lecture n\'écrit rien', async () => {
    as('viewer');
    const response = await GET(req('GET', `${BASE}?experiment=uex_inconnue000000000001`));
    expect(response.status).toBe(404);
    expect(await errorCode(response)).toBe('upsell_not_found');
    const audit = await bench.client.query<{ n: number }>('SELECT count(*)::int AS n FROM audit_events');
    expect(audit.rows[0]?.n).toBe(0);
  });
});

// Décision CO-34 : la route rend aussi la sortie de `decide`, lue comme la tâche planifiée.
describe('GET /stats — moteur (decide) [CO-34]', () => {
  it('par bras : probabilité, écart au témoin et intervalle à 95 % ; bras en tête, blocages, graine de l\'heure', async () => {
    as('viewer');
    const body = await read<StatsBody>(await GET(req('GET', `${BASE}?experiment=${EXPERIMENT}`)));
    const engine = body.engine;
    if (!engine) throw new Error('moteur attendu');

    expect(engine.seed).toBe(tickSeed(EXPERIMENT, new Date(engine.generatedAt)));
    expect(engine.draws).toBe(10_000);
    expect(Object.keys(engine.arms).sort()).toEqual([ARM_A, CONTROL].sort());
    // Fiches mûres, fiche forcée exclue : les comptes du moteur sont ceux du tableau.
    expect(engine.arms[CONTROL]).toMatchObject({ matureLeads: 2, guardrail: 'reference', gapMad: null, gapInterval95Mad: null });
    const a = engine.arms[ARM_A];
    if (!a || a.gapMad === null || a.gapInterval95Mad === null) throw new Error('écart attendu pour le bras A');
    expect(a.matureLeads).toBe(3);
    expect(a.guardrail).toBe('not_judged');
    expect(a.gapMad).toBeCloseTo((a.meanMad ?? 0) - (engine.arms[CONTROL]?.meanMad ?? 0), 10);
    expect(a.gapInterval95Mad[0]).toBeLessThan(a.gapMad);
    expect(a.gapInterval95Mad[1]).toBeGreaterThan(a.gapMad);
    expect((a.probBest ?? 0) + (engine.arms[CONTROL]?.probBest ?? 0)).toBeCloseTo(1, 5);

    // 3 jours, 5 fiches : rien ne peut basculer, et la route le dit comme `decide`.
    expect([CONTROL, ARM_A]).toContain(engine.leaderArmId);
    expect(engine.blockers).toEqual(expect.arrayContaining(['min_days', `min_per_arm:${CONTROL}`, `min_per_arm:${ARM_A}`, 'auto_switch_off']));
    expect(engine.thresholdsMet).toBe(false);
    expect(engine.readyArmId).toBeNull();
    expect(engine.smallestArmLeads).toBe(2);
    expect(engine.alerts).toEqual([]);
    expect(engine.srm).toBeNull();
  });

  it('les filtres découpent les comptes, pas le moteur : il porte toujours sur l\'expérience entière', async () => {
    as('viewer');
    const whole = await read<StatsBody>(await GET(req('GET', `${BASE}?experiment=${EXPERIMENT}`)));
    const arabic = await read<StatsBody>(await GET(req('GET', `${BASE}?experiment=${EXPERIMENT}&locale=ar&maturity=all`)));
    expect(arabic.total).toMatchObject({ assigned: 1 });
    expect(arabic.engine?.arms[ARM_A]?.matureLeads).toBe(3);
    // Même heure, mêmes chiffres : même sortie (sauf au passage d'une heure pendant le test).
    if (arabic.engine?.seed === whole.engine?.seed) expect(arabic.engine?.arms).toEqual(whole.engine?.arms);
  });

  it('calcul du moteur en échec : les comptes sont rendus, `engine` est nul, journal nommé', async () => {
    as('viewer');
    engineSwitch.fail = true;
    const response = await GET(req('GET', `${BASE}?experiment=${EXPERIMENT}`));
    expect(response.status).toBe(200);
    const body = await read<StatsBody>(response);
    expect(body.engine).toBeNull();
    expect(body.total).toMatchObject({ assigned: 5, orders: 3 });
    expect(logger.error).toHaveBeenCalledWith(UPSELL_LOG.adminStatsFailed, {
      screen: 'stats_engine',
      experiment_id: EXPERIMENT,
      message: 'lecture du moteur impossible',
    });
  });

  it('sans le droit read, ou expérience inconnue : le moteur n\'est pas lu ; la lecture n\'écrit rien', async () => {
    as(null);
    await GET(req('GET', `${BASE}?experiment=${EXPERIMENT}`));
    as('viewer');
    await GET(req('GET', `${BASE}?experiment=uex_inconnue000000000001`));
    expect(engineSwitch.calls).toBe(0);

    await GET(req('GET', `${BASE}?experiment=${EXPERIMENT}`));
    expect(engineSwitch.calls).toBe(1);
    const log = await bench.client.query<{ n: number }>('SELECT count(*)::int AS n FROM upsell_decision_log');
    expect(log.rows[0]?.n).toBe(0);
    const audit = await bench.client.query<{ n: number }>('SELECT count(*)::int AS n FROM audit_events');
    expect(audit.rows[0]?.n).toBe(0);
  });
});
