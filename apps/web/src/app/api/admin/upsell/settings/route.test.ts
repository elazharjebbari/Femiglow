// @vitest-environment node
/**
 * UPS-039 — route des réglages : `publish` requis pour écrire, bornes de la
 * part témoin et du garde-fou, audit, ligne au journal de l'expérience en cours.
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

import { GET, PATCH } from './route';

const ORIGIN = 'http://localhost:3000';
const BASE = `${ORIGIN}/api/admin/upsell/settings`;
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


const count = async (table: string, where = 'true'): Promise<number> => {
  const result = await bench.client.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`);
  return result.rows[0]?.n ?? -1;
};
const stored = async () =>
  (await bench.client.query<{ enabled: boolean; holdout_default_pct: number; guardrail_drop_bp: number; updated_by: string | null }>(
    'SELECT enabled, holdout_default_pct, guardrail_drop_bp, updated_by FROM upsell_settings',
  )).rows[0];

beforeAll(async () => {
  bench = await createUpsellTestDb({ bind: true, extraTables: [auditEvents] });
  await bench.client.query(`INSERT INTO admin_users (id) VALUES ('adm_test')`);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await bench.close();
});

beforeEach(async () => {
  vi.clearAllMocks();
  await bench.client.exec(`
    TRUNCATE upsell_decision_log, upsell_assignment, upsell_arm, upsell_experiment, upsell_presentation, upsell_offer, audit_events CASCADE;
    UPDATE upsell_settings SET enabled = false, holdout_default_pct = 10, guardrail_drop_bp = 150, updated_by = NULL, updated_at = now();
  `);
});

describe('GET /settings', () => {
  it('401 sans session', async () => {
    as(null);
    const response = await GET(req('GET'));
    expect(response.status).toBe(401);
    expect(await errorCode(response)).toBe('unauthorized');
  });

  it('viewer : lit la ligne default et l\'état du coupe-circuit, jamais la valeur de la variable', async () => {
    as('viewer');
    const response = await GET(req('GET'));
    expect(response.status).toBe(200);
    const body = await read<{ settings: Record<string, unknown>; serverSwitch: string }>(response);
    expect(body.settings).toMatchObject({ id: 'default', enabled: false, holdoutDefaultPct: 10, guardrailDropBp: 150 });
    expect(['on', 'off']).toContain(body.serverSwitch);
    expect(Object.keys(body).sort()).toEqual(['serverSwitch', 'settings']);
  });
});

describe('PATCH /settings', () => {
  it('401 sans session ; 403 upsell_forbidden pour viewer et pour editor (publish requis)', async () => {
    as(null);
    expect((await PATCH(req('PATCH', BASE, { enabled: true }))).status).toBe(401);
    for (const role of ['viewer', 'editor'] as const) {
      as(role);
      const response = await PATCH(req('PATCH', BASE, { enabled: true }));
      expect(response.status).toBe(403);
      expect(await errorCode(response)).toBe('upsell_forbidden');
    }
    expect(await stored()).toMatchObject({ enabled: false, updated_by: null });
    expect(await count('audit_events')).toBe(0);
  });

  it('admin : remet en service ; audit upsell.settings.update avec l\'avant et l\'après', async () => {
    as('admin');
    const response = await PATCH(req('PATCH', BASE, { enabled: true }));
    expect(response.status).toBe(200);
    expect((await read<{ settings: Record<string, unknown> }>(response)).settings).toMatchObject({ enabled: true, updatedBy: 'adm_test' });
    expect(await stored()).toMatchObject({ enabled: true, updated_by: 'adm_test' });
    const audit = await bench.client.query<{ action: string; actor_id: string; resource_id: string; meta: unknown }>(
      'SELECT action, actor_id, resource_id, meta FROM audit_events',
    );
    expect(audit.rows).toEqual([
      { action: 'upsell.settings.update', actor_id: 'adm_test', resource_id: 'default', meta: { changes: { enabled: { before: false, after: true } } } },
    ]);
  });

  it('bornes : part témoin de 5 à 50, garde-fou de 50 à 500 points de base ; hors bornes = 422, rien n\'est écrit', async () => {
    as('admin');
    for (const body of [
      { holdoutDefaultPct: 4 },
      { holdoutDefaultPct: 51 },
      { holdoutDefaultPct: 10.5 },
      { guardrailDropBp: 49 },
      { guardrailDropBp: 501 },
      { enabled: 'oui' },
      { inconnu: 1 },
      {},
    ]) {
      const response = await PATCH(req('PATCH', BASE, body));
      expect(response.status, JSON.stringify(body)).toBe(422);
      expect(await errorCode(response)).toBe('validation_failed');
    }
    expect(await stored()).toMatchObject({ holdout_default_pct: 10, guardrail_drop_bp: 150 });
    expect(await count('audit_events')).toBe(0);

    for (const body of [{ holdoutDefaultPct: 5 }, { holdoutDefaultPct: 50 }, { guardrailDropBp: 50 }, { guardrailDropBp: 500 }]) {
      expect((await PATCH(req('PATCH', BASE, body))).status, JSON.stringify(body)).toBe(200);
    }
    expect(await stored()).toMatchObject({ holdout_default_pct: 50, guardrail_drop_bp: 500 });
    expect(await count('audit_events')).toBe(4);
  });

  it('JSON illisible : 400 ; autre origine : 403 ; version périmée : 409 upsell_stale_version', async () => {
    as('admin');
    expect((await PATCH(req('PATCH', BASE, '{'))).status).toBe(400);
    expect((await PATCH(req('PATCH', BASE, { enabled: true }, 'https://ailleurs.example'))).status).toBe(403);
    const stale = await PATCH(req('PATCH', BASE, { enabled: true, expectedUpdatedAt: '2020-01-01T00:00:00.000Z' }));
    expect(stale.status).toBe(409);
    expect(await errorCode(stale)).toBe('upsell_stale_version');
    expect(await stored()).toMatchObject({ enabled: false });
  });

  it('une expérience en cours : le changement est noté à son journal (manual, type settings)', async () => {
    await bench.client.query(`INSERT INTO upsell_experiment (id, key, name, status, started_at) VALUES ('uex_test0000000000000001', 'duo-test', 'Test', 'running', now())`);
    await bench.client.query(`INSERT INTO upsell_experiment (id, key, name, status) VALUES ('uex_test0000000000000002', 'brouillon', 'Brouillon', 'draft')`);
    as('admin');
    expect((await PATCH(req('PATCH', BASE, { guardrailDropBp: 200 }))).status).toBe(200);
    const log = await bench.client.query<{ experiment_id: string; kind: string; actor: string; detail: unknown }>(
      'SELECT experiment_id, kind, actor, detail FROM upsell_decision_log',
    );
    expect(log.rows).toEqual([
      {
        experiment_id: 'uex_test0000000000000001',
        kind: 'manual',
        actor: 'adm_test',
        detail: { type: 'settings', action: 'settings_update', before: { guardrailDropBp: 150 }, after: { guardrailDropBp: 200 } },
      },
    ]);
  });
});
