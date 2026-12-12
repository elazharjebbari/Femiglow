// @vitest-environment node
/**
 * UPS-041 — routes d'admin des expériences et actions de pilotage, sur un vrai
 * PostgreSQL en mémoire.
 * Critères (taches.yaml) : action hors liste = 404, action impossible = 409
 * `upsell_bad_transition` ; les six actions demandent `publish` et écrivent
 * `audit_events` ET `upsell_decision_log` ; `rollback` coupe `auto_switch`
 * (AR05) ; le corps de premier-test.yaml, envoyé tel quel, crée 4 bras.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { rbacDefault } from '@/lib/admin-config/defaults';
import { auditEvents } from '@/lib/db/schema';
import { createUpsellTestDb, type UpsellTestDb } from '@/test/upsell/pglite';

const mocks = vi.hoisted(() => ({ getAdminSession: vi.fn(), getAdminRole: vi.fn(), getSection: vi.fn() }));
vi.mock('@/lib/auth/require-admin', () => ({ getAdminSession: mocks.getAdminSession }));
vi.mock('@/lib/legal/permissions', () => ({ getAdminRole: mocks.getAdminRole }));
vi.mock('@/lib/admin-config/resolve', () => ({ getSection: mocks.getSection }));
vi.mock('@/lib/logging/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { POST as ACT } from './[id]/[action]/route';
import { GET as GET_ONE, PATCH } from './[id]/route';
import { GET, POST } from './route';

const ORIGIN = 'http://localhost:3000';
const BASE = `${ORIGIN}/api/admin/upsell/experiments`;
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
const ctx = (id: string) => ({ params: { id } });

interface ErrorBody {
  error: { code: string; message: string; details?: Record<string, unknown> };
}
async function read<T = Record<string, unknown>>(response: Response): Promise<T> {
  return (await response.json()) as T;
}
async function errorCode(response: Response): Promise<string> {
  return (await read<ErrorBody>(response)).error.code;
}


const OFFER = 'uof_test0000000000000001';
const PRES = { a: 'upr_cartecasemaman000001', b: 'upr_cartephotomaman00001', c: 'upr_cartecaseouverte0001' } as const;
const ACTIONS = ['start', 'pause', 'resume', 'stop', 'declare-winner', 'rollback'] as const;

// ─── Lecture de premier-test.yaml (sous-ensemble de YAML : tables, listes de tables, scalaires) ───
const YAML_FILE = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../../../../docs/upsell-duo/09-experimentation/premier-test.yaml');

function scalar(text: string): unknown {
  const value = text.trim();
  if (value.startsWith('"')) return value.slice(1, value.indexOf('"', 1));
  const bare = value.replace(/\s+#.*$/u, '').trim();
  if (bare === 'null' || bare === '~') return null;
  if (bare === 'true') return true;
  if (bare === 'false') return false;
  if (/^-?\d+(\.\d+)?$/u.test(bare)) return Number(bare);
  return bare;
}

/** Lit le bloc de premier niveau `name:` du fichier. */
function readYamlBlock(name: string): Record<string, unknown> {
  const all = readFileSync(YAML_FILE, 'utf8').split(/\r?\n/u);
  const from = all.findIndex((line) => line === `${name}:`);
  if (from < 0) throw new Error(`bloc ${name} introuvable`);
  const lines: Array<{ indent: number; text: string }> = [];
  for (const line of all.slice(from + 1)) {
    if (/^\S/u.test(line) && !line.startsWith('#')) break;
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    lines.push({ indent: line.length - line.trimStart().length, text: line.trim() });
  }
  let index = 0;
  function parseMap(indent: number, target: Record<string, unknown> = {}): Record<string, unknown> {
    while (index < lines.length) {
      const line = lines[index];
      if (!line || line.indent !== indent || line.text.startsWith('- ')) break;
      const colon = line.text.indexOf(':');
      const key = line.text.slice(0, colon);
      const rest = line.text.slice(colon + 1).trim();
      index += 1;
      if (rest === '' || rest.startsWith('#')) {
        const next = lines[index];
        if (next && next.indent > indent) target[key] = next.text.startsWith('- ') ? parseList(next.indent) : parseMap(next.indent);
        else target[key] = null;
      } else target[key] = scalar(rest);
    }
    return target;
  }
  function parseList(indent: number): unknown[] {
    const items: unknown[] = [];
    while (index < lines.length) {
      const line = lines[index];
      if (!line || line.indent !== indent || !line.text.startsWith('- ')) break;
      // « - key: v » : la première clé de la table est sur la ligne du tiret.
      lines[index] = { indent: indent + 2, text: line.text.slice(2) };
      items.push(parseMap(indent + 2));
    }
    return items;
  }
  return parseMap(lines[0]?.indent ?? 2);
}

const count = async (table: string, where = 'true'): Promise<number> => {
  const result = await bench.client.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`);
  return result.rows[0]?.n ?? -1;
};
const auditActions = async (): Promise<string[]> =>
  (await bench.client.query<{ action: string }>('SELECT action FROM audit_events ORDER BY created_at, id')).rows.map((row) => row.action);
const logKinds = async (): Promise<string[]> =>
  (await bench.client.query<{ kind: string }>('SELECT kind FROM upsell_decision_log ORDER BY at, id')).rows.map((row) => row.kind);

interface Arm {
  id: string;
  key: string;
  isControl: boolean;
  status: string;
  weightBp: number;
  baseWeightBp: number;
  presentationId: string | null;
}
interface Detail {
  experiment: { id: string; key: string; status: string; strategy: string; autoSwitch: boolean; holdoutPct: number; winnerArmId: string | null; updatedAt: string; minDays: number };
  arms: Arm[];
  log: Array<{ kind: string; actor: string; detail: Record<string, unknown> }>;
}

const armsBody = (weights: [number, number, number] = [5000, 2500, 2500]) => [
  { key: 'temoin', label: 'Témoin', isControl: true, presentationId: null, baseWeightBp: weights[0] },
  { key: 'a', label: 'A', isControl: false, presentationId: PRES.a, baseWeightBp: weights[1] },
  { key: 'b', label: 'B', isControl: false, presentationId: PRES.b, baseWeightBp: weights[2] },
];
const experimentBody = (overrides: Record<string, unknown> = {}) => ({ key: 'duo-test', name: 'Test duo', strategy: 'fixed', arms: armsBody(), ...overrides });

async function createDraft(overrides: Record<string, unknown> = {}): Promise<Detail> {
  as('admin');
  const response = await POST(req('POST', BASE, experimentBody(overrides)));
  expect(response.status).toBe(201);
  return read<Detail>(response);
}
const act = (id: string, action: string, body?: unknown) => ACT(req('POST', `${BASE}/${id}/${action}`, body), { params: { id, action } });
async function running(overrides: Record<string, unknown> = {}): Promise<Detail> {
  const draft = await createDraft(overrides);
  const response = await act(draft.experiment.id, 'start');
  expect(response.status).toBe(200);
  return read<Detail>(response);
}
const armOf = (detail: Detail, key: string): Arm => {
  const arm = detail.arms.find((entry) => entry.key === key);
  if (!arm) throw new Error(`bras ${key} absent`);
  return arm;
};
const weights = (detail: Detail) => Object.fromEntries(detail.arms.map((arm) => [arm.key, arm.weightBp]));

let seq = 0;
/** `n` fiches par bras, affectées il y a `daysAgo` jours. */
async function seedAssignments(detail: Detail, perArm: Record<string, number>, daysAgo = 8): Promise<void> {
  for (const arm of detail.arms) {
    const n = perArm[arm.key] ?? 0;
    if (n === 0) continue;
    seq += 1;
    await bench.client.query(
      `INSERT INTO chat_lead (id) SELECT 'cl_' || $1 || '_' || g FROM generate_series(1, $2::int) g`,
      [String(seq), n],
    );
    await bench.client.query(
      `INSERT INTO upsell_assignment (id, experiment_id, arm_id, chat_lead_id, locale, device, assigned_at)
         SELECT 'uas_' || $1 || '_' || g, $2, $3, 'cl_' || $1 || '_' || g, 'fr', 'mobile', now() - ($4 || ' days')::interval
           FROM generate_series(1, $5::int) g`,
      [String(seq), detail.experiment.id, arm.id, String(daysAgo), n],
    );
  }
}
const backdateStart = (id: string, days: number) =>
  bench.client.query(`UPDATE upsell_experiment SET started_at = now() - ($2 || ' days')::interval WHERE id = $1`, [id, String(days)]);

beforeAll(async () => {
  bench = await createUpsellTestDb({ bind: true, extraTables: [auditEvents] });
  await bench.client.query(`INSERT INTO admin_users (id) VALUES ('adm_test')`);
});

afterAll(async () => {
  await bench.close();
});

beforeEach(async () => {
  vi.clearAllMocks();
  await bench.client.exec(`
    TRUNCATE upsell_decision_log, upsell_assignment, upsell_arm, upsell_experiment, upsell_presentation, upsell_offer, chat_lead, audit_events CASCADE;
    UPDATE upsell_settings SET enabled = true, holdout_default_pct = 10, guardrail_drop_bp = 150;
  `);
  await bench.client.query(
    `INSERT INTO upsell_offer (id, key, name, type, status, lines, crm_label) VALUES ($1, 'duo-maman', 'Duo', 'extra_unit', 'active', '[]'::jsonb, 'Kit duo')`,
    [OFFER],
  );
  // Les trois présentations de premier-test.yaml, désignées par leur clé (rangée dans `name`).
  for (const [id, name] of [[PRES.a, 'carte-case-maman'], [PRES.b, 'carte-photo-maman'], [PRES.c, 'carte-case-ouverte']] as const) {
    await bench.client.query(
      `INSERT INTO upsell_presentation (id, offer_id, name, template, status, published_at) VALUES ($1, $2, $3, 'carte_case', 'published', now())`,
      [id, OFFER, name],
    );
  }
});

describe('garde : 401 sans session, 403 sans le droit', () => {
  it('sans session : 401 partout', async () => {
    as(null);
    const responses = await Promise.all([
      GET(req('GET')),
      POST(req('POST', BASE, experimentBody())),
      GET_ONE(req('GET', `${BASE}/uex_x`), ctx('uex_x')),
      PATCH(req('PATCH', `${BASE}/uex_x`, { name: 'B' }), ctx('uex_x')),
      ...ACTIONS.map((action) => act('uex_x', action, {})),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(401);
      expect(await errorCode(response)).toBe('unauthorized');
    }
    expect(await count('upsell_experiment')).toBe(0);
  });

  it('viewer : lit ; 403 upsell_forbidden sur créer, régler et sur chacune des six actions', async () => {
    const draft = await createDraft();
    await bench.client.exec('TRUNCATE audit_events');
    as('viewer');
    expect((await GET(req('GET'))).status).toBe(200);
    expect((await GET_ONE(req('GET', `${BASE}/${draft.experiment.id}`), ctx(draft.experiment.id))).status).toBe(200);
    for (const response of [
      await POST(req('POST', BASE, experimentBody({ key: 'autre' }))),
      await PATCH(req('PATCH', `${BASE}/${draft.experiment.id}`, { name: 'B' }), ctx(draft.experiment.id)),
      ...(await Promise.all(ACTIONS.map((action) => act(draft.experiment.id, action, {})))),
    ]) {
      expect(response.status).toBe(403);
      expect(await errorCode(response)).toBe('upsell_forbidden');
    }
    expect(await count('upsell_experiment', `status = 'draft'`)).toBe(1);
    expect(await count('audit_events')).toBe(0);
  });

  it('editor : crée et règle un brouillon, mais 403 sur start, pause, resume, stop, declare-winner, rollback et sur la pause d\'un bras', async () => {
    as('editor');
    const created = await POST(req('POST', BASE, experimentBody()));
    expect(created.status).toBe(201);
    const draft = await read<Detail>(created);
    const id = draft.experiment.id;
    expect((await PATCH(req('PATCH', `${BASE}/${id}`, { name: 'Réglé' }), ctx(id))).status).toBe(200);
    for (const action of ACTIONS) {
      const response = await act(id, action, { armId: armOf(draft, 'a').id, reason: 'x' });
      expect(response.status, action).toBe(403);
      expect(await errorCode(response)).toBe('upsell_forbidden');
    }
    const armPause = await PATCH(req('PATCH', `${BASE}/${id}`, { armStatus: { armId: armOf(draft, 'a').id, status: 'paused' } }), ctx(id));
    expect(armPause.status).toBe(403);
    expect(await count('upsell_experiment', `status = 'draft'`)).toBe(1);
    expect(await count('upsell_decision_log')).toBe(0);
  });

  it('action venue d\'une autre origine : 403, rien ne change', async () => {
    const draft = await createDraft();
    const id = draft.experiment.id;
    const response = await ACT(req('POST', `${BASE}/${id}/start`, {}, 'https://ailleurs.example'), { params: { id, action: 'start' } });
    expect(response.status).toBe(403);
    expect(await errorCode(response)).toBe('forbidden');
    expect(await count('upsell_experiment', `status = 'draft'`)).toBe(1);
  });
});

describe('POST /experiments', () => {
  it('le corps de premier-test.yaml, envoyé tel quel, crée l\'expérience à 4 bras', async () => {
    const body = readYamlBlock('experience');
    expect(body).toMatchObject({ key: 'duo-premier-test', strategy: 'fixed', auto_switch: false, holdout_pct: 10, min_days: 7, min_per_arm: 400 });
    as('admin');
    const response = await POST(req('POST', BASE, body));
    expect(response.status).toBe(201);
    const detail = await read<Detail & { experiment: { strategyConfig: Record<string, Record<string, unknown>>; minPerArm: number; placement: string } }>(response);
    expect(detail.experiment).toMatchObject({
      key: 'duo-premier-test',
      status: 'draft',
      strategy: 'fixed',
      placement: 'step2_inline',
      autoSwitch: false,
      holdoutPct: 10,
      minDays: 7,
      minPerArm: 400,
    });
    expect(detail.experiment.strategyConfig.guardrail).toMatchObject({ alert_prob: 0.9, pause_prob: 0.975, min_per_arm: 400 });
    expect(detail.experiment.strategyConfig.decision).toMatchObject({ prob_best_min: 0.95, max_days: 42 });
    expect(detail.arms.map((arm) => [arm.key, arm.isControl, arm.presentationId, arm.baseWeightBp])).toEqual([
      ['temoin', true, null, 2500],
      ['a', false, PRES.a, 2500],
      ['b', false, PRES.b, 2500],
      ['c', false, PRES.c, 2500],
    ]);
    expect(await count('upsell_arm')).toBe(4);
    expect(await auditActions()).toEqual(['upsell.experiment.create']);

    // Et il se lance tel quel : témoin à 25 % ≥ part témoin de 10 %.
    const started = await act(detail.experiment.id, 'start');
    expect(started.status).toBe(200);
    expect(weights(await read<Detail>(started))).toEqual({ temoin: 2500, a: 2500, b: 2500, c: 2500 });
  });

  it('défauts : stratégie test_and_roll (AR04), part témoin des réglages, bascule automatique coupée', async () => {
    await bench.client.exec('UPDATE upsell_settings SET holdout_default_pct = 20');
    as('admin');
    const { strategy: _strategy, ...body } = experimentBody();
    const detail = await read<Detail>(await POST(req('POST', BASE, body)));
    expect(detail.experiment).toMatchObject({ strategy: 'test_and_roll', holdoutPct: 20, autoSwitch: false, status: 'draft' });
  });

  it('corps invalide : 422 validation_failed ; rien n\'est créé', async () => {
    as('admin');
    for (const body of [
      experimentBody({ key: 'Duo Test' }),
      experimentBody({ strategy: 'hasard' }),
      experimentBody({ holdoutPct: 3 }),
      experimentBody({ minDays: 3 }),
      experimentBody({ minPerArm: 100 }),
      experimentBody({ precoche: true }),
      experimentBody({ holdoutPct: 10, holdout_pct: 20 }),
      experimentBody({ arms: [{ key: 'A', label: 'A', isControl: false, presentationId: PRES.a, baseWeightBp: 5000 }] }),
      { name: 'sans clé', arms: [] },
    ]) {
      const response = await POST(req('POST', BASE, body));
      expect(response.status, JSON.stringify(body).slice(0, 90)).toBe(422);
      expect(await errorCode(response)).toBe('validation_failed');
    }
    expect((await POST(req('POST', BASE, '{'))).status).toBe(400);
    expect(await count('upsell_experiment')).toBe(0);
  });

  it('422 upsell_experiment_invalid : deux témoins, strategy_config illisible, présentation inconnue', async () => {
    as('admin');
    const twoControls = await POST(req('POST', BASE, experimentBody({ arms: [...armsBody(), { key: 't2', label: 'T2', isControl: true, presentationId: null, baseWeightBp: 0 }] })));
    expect(twoControls.status).toBe(422);
    expect((await read<ErrorBody>(twoControls)).error).toMatchObject({ code: 'upsell_experiment_invalid', details: { rules: ['F2-temoin'] } });

    const badConfig = await POST(req('POST', BASE, experimentBody({ strategyConfig: { inconnu: 1 } })));
    expect(badConfig.status).toBe(422);
    expect((await read<ErrorBody>(badConfig)).error.details).toMatchObject({ reason: 'invalid_strategy_config' });

    const unknown = await POST(
      req('POST', BASE, experimentBody({ arms: [{ key: 'temoin', label: 'T', is_control: true, presentation: null, base_weight_bp: 5000 }, { key: 'a', label: 'A', is_control: false, presentation: 'carte-inconnue', base_weight_bp: 5000 }] })),
    );
    expect(unknown.status).toBe(422);
    expect((await read<ErrorBody>(unknown)).error).toMatchObject({ code: 'upsell_experiment_invalid', details: { rules: ['F8-fige'], unknownPresentations: ['carte-inconnue'] } });
    expect(await count('upsell_experiment')).toBe(0);
  });

  it('clé déjà prise : 409 upsell_key_taken (CO-16)', async () => {
    await createDraft();
    const response = await POST(req('POST', BASE, experimentBody({ name: 'Autre' })));
    expect(response.status).toBe(409);
    expect((await read<ErrorBody>(response)).error).toMatchObject({ code: 'upsell_key_taken', details: { key: 'duo-test' } });
    expect(await count('upsell_experiment')).toBe(1);
  });
});

describe('GET', () => {
  it('liste filtrée ; détail avec bras et journal ; export du journal en CSV ; inconnue : 404', async () => {
    const live = await running();
    await createDraft({ key: 'brouillon' });
    as('viewer');
    expect(await read(await GET(req('GET')))).toMatchObject({ total: 2 });
    expect(await read(await GET(req('GET', `${BASE}?status=running`)))).toMatchObject({ total: 1 });
    expect((await GET(req('GET', `${BASE}?status=perdue`))).status).toBe(422);
    const id = live.experiment.id;
    const detail = await read<Detail>(await GET_ONE(req('GET', `${BASE}/${id}`), ctx(id)));
    expect(detail.arms.map((arm) => arm.key)).toEqual(['temoin', 'a', 'b']);
    expect(detail.log.map((line) => line.kind).sort()).toEqual(['manual', 'weights']);
    const csv = await GET_ONE(req('GET', `${BASE}/${id}?log=csv`), ctx(id));
    expect(csv.headers.get('content-type')).toContain('text/csv');
    const text = await csv.text();
    expect(text.split('\n')[0]).toBe('at,kind,actor,detail');
    expect(text.split('\n')).toHaveLength(3);
    expect((await GET_ONE(req('GET', `${BASE}/uex_inconnue00000`), ctx('uex_inconnue00000'))).status).toBe(404);
  });
});

describe('PATCH /experiments/[id]', () => {
  it('règle un brouillon (bras remplacés, écriture snake_case acceptée) ; audit', async () => {
    const draft = await createDraft();
    const id = draft.experiment.id;
    const response = await PATCH(
      req('PATCH', `${BASE}/${id}`, {
        name: 'Réglé',
        holdout_pct: 20,
        arms: [
          { key: 'temoin', label: 'Témoin', is_control: true, presentation: null, base_weight_bp: 5000 },
          { key: 'c', label: 'C', is_control: false, presentation: 'carte-case-ouverte', base_weight_bp: 5000 },
        ],
      }),
      ctx(id),
    );
    expect(response.status).toBe(200);
    const detail = await read<Detail>(response);
    expect(detail.experiment).toMatchObject({ holdoutPct: 20 });
    expect(detail.arms.map((arm) => [arm.key, arm.presentationId])).toEqual([['temoin', null], ['c', PRES.c]]);
    expect((await auditActions()).at(-1)).toBe('upsell.experiment.update');
  });

  it('expérience lancée : réglage verrouillé — 409 upsell_bad_transition', async () => {
    const live = await running();
    const id = live.experiment.id;
    for (const body of [{ strategy: 'thompson' }, { key: 'autre-cle' }, { arms: armsBody([4000, 3000, 3000]) }, { holdoutPct: 20 }]) {
      const response = await PATCH(req('PATCH', `${BASE}/${id}`, body), ctx(id));
      expect(response.status).toBe(409);
      expect(await errorCode(response)).toBe('upsell_bad_transition');
    }
  });

  it('expérience lancée : la bascule automatique se change (publish, journal et audit) ; la part témoin reste figée (CO-29)', async () => {
    const live = await running();
    const id = live.experiment.id;
    expect(live.experiment.autoSwitch).toBe(false);

    as('editor');
    const refused = await PATCH(req('PATCH', `${BASE}/${id}`, { autoSwitch: true }), ctx(id));
    expect(refused.status).toBe(403);
    expect(await errorCode(refused)).toBe('upsell_forbidden');

    as('admin');
    const audits = (await auditActions()).length;
    const response = await PATCH(req('PATCH', `${BASE}/${id}`, { auto_switch: true }), ctx(id));
    expect(response.status).toBe(200);
    const detail = await read<Detail>(response);
    expect(detail.experiment).toMatchObject({ status: 'running', autoSwitch: true, holdoutPct: live.experiment.holdoutPct });
    expect(weights(detail)).toEqual(weights(live));
    expect(detail.log[0]).toMatchObject({ kind: 'manual', actor: 'adm_test', detail: { action: 'auto_switch', auto_switch: { before: false, after: true } } });
    const after = await auditActions();
    expect(after.length).toBe(audits + 1);
    expect(after.at(-1)).toBe('upsell.experiment.update');

    // Avec la part témoin dans le même corps : tout est refusé, la bascule ne bouge pas.
    const both = await PATCH(req('PATCH', `${BASE}/${id}`, { autoSwitch: false, holdoutPct: 20 }), ctx(id));
    expect(both.status).toBe(409);
    expect(await errorCode(both)).toBe('upsell_bad_transition');
    const reread = await read<Detail>(await GET_ONE(req('GET', `${BASE}/${id}`), ctx(id)));
    expect(reread.experiment).toMatchObject({ autoSwitch: true, holdoutPct: live.experiment.holdoutPct });

    // En pause : permis aussi. Version périmée : 409.
    expect((await act(id, 'pause')).status).toBe(200);
    const stale = await PATCH(req('PATCH', `${BASE}/${id}`, { autoSwitch: false, expectedUpdatedAt: live.experiment.updatedAt }), ctx(id));
    expect(stale.status).toBe(409);
    expect(await errorCode(stale)).toBe('upsell_stale_version');
    const off = await PATCH(req('PATCH', `${BASE}/${id}`, { autoSwitch: false }), ctx(id));
    expect(off.status).toBe(200);
    expect((await read<Detail>(off)).experiment).toMatchObject({ status: 'paused', autoSwitch: false });
  });

  it('version périmée : 409 upsell_stale_version ; clé prise : 409 upsell_key_taken ; corps vide : 422 ; inconnue : 404', async () => {
    const draft = await createDraft();
    const other = await createDraft({ key: 'autre' });
    const id = draft.experiment.id;
    expect((await PATCH(req('PATCH', `${BASE}/${id}`, { name: 'B', expectedUpdatedAt: draft.experiment.updatedAt }), ctx(id))).status).toBe(200);
    const stale = await PATCH(req('PATCH', `${BASE}/${id}`, { name: 'C', expectedUpdatedAt: draft.experiment.updatedAt }), ctx(id));
    expect(stale.status).toBe(409);
    expect(await errorCode(stale)).toBe('upsell_stale_version');
    const taken = await PATCH(req('PATCH', `${BASE}/${other.experiment.id}`, { key: 'duo-test' }), ctx(other.experiment.id));
    expect(taken.status).toBe(409);
    expect(await errorCode(taken)).toBe('upsell_key_taken');
    expect((await PATCH(req('PATCH', `${BASE}/${id}`, {}), ctx(id))).status).toBe(422);
    expect((await PATCH(req('PATCH', `${BASE}/${id}`, { name: 'B', armStatus: { armId: armOf(draft, 'a').id, status: 'paused' } }), ctx(id))).status).toBe(422);
    expect((await PATCH(req('PATCH', `${BASE}/uex_inconnue00000`, { name: 'B' }), ctx('uex_inconnue00000'))).status).toBe(404);
  });

  it('mettre un bras en pause : sa part va aux autres encadrés, le témoin garde la sienne ; journal pause_arm et audit', async () => {
    const live = await running();
    const id = live.experiment.id;
    const response = await PATCH(req('PATCH', `${BASE}/${id}`, { armStatus: { armId: armOf(live, 'b').id, status: 'paused', reason: 'visuel à revoir' } }), ctx(id));
    expect(response.status).toBe(200);
    const detail = await read<Detail>(response);
    expect(weights(detail)).toEqual({ temoin: 5000, a: 5000, b: 0 });
    expect(armOf(detail, 'b').status).toBe('paused');
    expect(detail.log[0]).toMatchObject({ kind: 'pause_arm', actor: 'adm_test', detail: { arm_key: 'b', manual: true, reason: 'visuel à revoir' } });
    expect((await auditActions()).at(-1)).toBe('upsell.experiment.arm_pause');

    // Le dernier encadré actif ne se met pas en pause seul : c'est l'expérience qu'on met en pause.
    const last = await PATCH(req('PATCH', `${BASE}/${id}`, { armStatus: { armId: armOf(live, 'a').id, status: 'paused' } }), ctx(id));
    expect(last.status).toBe(409);
    expect((await read<ErrorBody>(last)).error).toMatchObject({ code: 'upsell_bad_transition', details: { reason: 'last_arm' } });

    // Reprise : parts de base rétablies entre les encadrés.
    const resumed = await PATCH(req('PATCH', `${BASE}/${id}`, { armStatus: { armId: armOf(live, 'b').id, status: 'active' } }), ctx(id));
    expect(resumed.status).toBe(200);
    const after = await read<Detail>(resumed);
    expect(weights(after)).toEqual({ temoin: 5000, a: 2500, b: 2500 });
    expect(after.log[0]).toMatchObject({ kind: 'manual', detail: { action: 'resume_arm', arm_key: 'b' } });
    expect((await auditActions()).at(-1)).toBe('upsell.experiment.arm_resume');
  });

  it('bras : le témoin ne se met pas en pause ; bras déjà dans l\'état ; expérience en brouillon — 409', async () => {
    const draft = await createDraft();
    const draftPause = await PATCH(req('PATCH', `${BASE}/${draft.experiment.id}`, { armStatus: { armId: armOf(draft, 'a').id, status: 'paused' } }), ctx(draft.experiment.id));
    expect(draftPause.status).toBe(409);
    expect(await errorCode(draftPause)).toBe('upsell_bad_transition');
    const started = await read<Detail>(await act(draft.experiment.id, 'start'));
    const id = started.experiment.id;
    for (const armStatus of [{ armId: armOf(started, 'temoin').id, status: 'paused' }, { armId: armOf(started, 'a').id, status: 'active' }]) {
      const response = await PATCH(req('PATCH', `${BASE}/${id}`, { armStatus }), ctx(id));
      expect(response.status).toBe(409);
      expect(await errorCode(response)).toBe('upsell_bad_transition');
    }
    expect((await PATCH(req('PATCH', `${BASE}/${id}`, { armStatus: { armId: 'uar_inconnu000000000001', status: 'paused' } }), ctx(id))).status).toBe(404);
  });
});

describe('POST /experiments/[id]/[action]', () => {
  it('action hors de la liste fermée : 404 ; expérience inconnue : 404', async () => {
    const draft = await createDraft();
    const id = draft.experiment.id;
    for (const action of ['delete', 'restart', 'START', 'declare_winner', '']) {
      const response = await act(id, action, {});
      expect(response.status, action).toBe(404);
      expect(await errorCode(response)).toBe('upsell_not_found');
    }
    expect((await act('uex_inconnue00000', 'start', {})).status).toBe(404);
    expect(await count('upsell_decision_log')).toBe(0);
    expect(await count('upsell_experiment', `status = 'draft'`)).toBe(1);
  });

  it('action impossible dans l\'état : 409 upsell_bad_transition, sans journal ni audit', async () => {
    const draft = await createDraft();
    const id = draft.experiment.id;
    const auditsBefore = await count('audit_events');
    for (const [action, body] of [['pause', {}], ['resume', {}], ['stop', {}], ['rollback', { reason: 'x' }], ['declare-winner', { armId: armOf(draft, 'a').id }]] as const) {
      const response = await act(id, action, body);
      expect(response.status, action).toBe(409);
      expect((await read<ErrorBody>(response)).error).toMatchObject({ code: 'upsell_bad_transition', details: { from: 'draft' } });
    }
    expect(await count('upsell_decision_log')).toBe(0);
    expect(await count('audit_events')).toBe(auditsBefore);

    await act(id, 'start');
    for (const action of ['start', 'resume'] as const) {
      const response = await act(id, action, {});
      expect(response.status).toBe(409);
      expect(await errorCode(response)).toBe('upsell_bad_transition');
    }
  });

  it('start, pause, resume, stop : chacune écrit audit_events ET upsell_decision_log', async () => {
    const draft = await createDraft();
    const id = draft.experiment.id;
    await bench.client.exec('TRUNCATE audit_events');
    const expected: Array<[string, string, string]> = [
      ['start', 'running', 'upsell.experiment.start'],
      ['pause', 'paused', 'upsell.experiment.pause'],
      ['resume', 'running', 'upsell.experiment.resume'],
      ['stop', 'completed', 'upsell.experiment.stop'],
    ];
    for (const [action, status, audit] of expected) {
      const logBefore = await count('upsell_decision_log');
      const auditBefore = await count('audit_events');
      const response = await act(id, action, action === 'stop' ? { reason: 'fin du test' } : undefined);
      expect(response.status, action).toBe(200);
      const detail = await read<Detail>(response);
      expect(detail.experiment.status).toBe(status);
      expect(await count('upsell_decision_log'), `journal après ${action}`).toBeGreaterThan(logBefore);
      expect(await count('audit_events'), `audit après ${action}`).toBe(auditBefore + 1);
      expect((await auditActions()).at(-1)).toBe(audit);
      expect(detail.log.find((line) => line.kind === 'manual')).toMatchObject({ actor: 'adm_test', detail: { action } });
    }
    const audit = await bench.client.query<{ meta: { changes: { status: unknown }; reason?: string } }>(`SELECT meta FROM audit_events WHERE action = 'upsell.experiment.stop'`);
    expect(audit.rows[0]?.meta).toMatchObject({ reason: 'fin du test', changes: { status: { before: 'running', after: 'completed' } } });
    expect(await count('upsell_arm', 'weight_bp > 0')).toBe(0);
  });

  it('start : règles de lancement — présentation non publiée (422), témoin sous la part témoin (CO-18), autre expérience en cours (409, avec son nom)', async () => {
    await bench.client.query(`UPDATE upsell_presentation SET status = 'draft', published_at = NULL WHERE id = $1`, [PRES.b]);
    const draft = await createDraft();
    const unpublished = await act(draft.experiment.id, 'start');
    expect(unpublished.status).toBe(422);
    expect((await read<ErrorBody>(unpublished)).error).toMatchObject({ code: 'upsell_experiment_invalid', details: { rules: ['F8-fige'] } });
    await bench.client.query(`UPDATE upsell_presentation SET status = 'published', published_at = now() WHERE id = $1`, [PRES.b]);

    const thin = await createDraft({ key: 'temoin-mince', arms: armsBody([500, 4750, 4750]) });
    const refused = await act(thin.experiment.id, 'start');
    expect(refused.status).toBe(422);
    expect((await read<ErrorBody>(refused)).error.details).toMatchObject({ rules: ['F2-temoin'] });

    expect((await act(draft.experiment.id, 'start')).status).toBe(200);
    const second = await createDraft({ key: 'second', name: 'Second' });
    const conflict = await act(second.experiment.id, 'start');
    expect(conflict.status).toBe(409);
    expect((await read<ErrorBody>(conflict)).error).toMatchObject({
      code: 'upsell_experiment_conflict',
      details: { experimentId: draft.experiment.id, name: 'Test duo' },
    });
    expect(await count('upsell_experiment', `status = 'running'`)).toBe(1);
  });

  it('declare-winner, seuils atteints : gagnant à 100 − part témoin, journal winner avec les chiffres, audit', async () => {
    const live = await running({ autoSwitch: true });
    const id = live.experiment.id;
    await backdateStart(id, 8);
    await seedAssignments(live, { temoin: 800, a: 400, b: 400 });
    const response = await act(id, 'declare-winner', { armId: armOf(live, 'a').id });
    expect(response.status).toBe(200);
    const detail = await read<Detail>(response);
    expect(detail.experiment).toMatchObject({ status: 'completed', winnerArmId: armOf(live, 'a').id });
    expect(weights(detail)).toEqual({ temoin: 1000, a: 9000, b: 0 });
    expect(detail.log[0]).toMatchObject({
      kind: 'winner',
      actor: 'adm_test',
      detail: { arm_key: 'a', manual: true, before_thresholds: false, smallest_arm: 400, thresholds: { min_days: 7, min_per_arm: 400 }, holdout_pct: 10 },
    });
    expect((await auditActions()).at(-1)).toBe('upsell.experiment.declare_winner');
  });

  it('declare-winner avant les seuils : refusé sans « en connaissance de cause » et sans motif ; accepté avec, et noté', async () => {
    const live = await running();
    const id = live.experiment.id;
    const armId = armOf(live, 'a').id;
    expect((await act(id, 'declare-winner', {})).status).toBe(422);
    for (const body of [{ armId }, { armId, beforeThresholds: true }, { armId, reason: 'pressé' }]) {
      const response = await act(id, 'declare-winner', body);
      expect(response.status).toBe(422);
      expect((await read<ErrorBody>(response)).error).toMatchObject({
        code: 'upsell_experiment_invalid',
        details: { reason: 'before_thresholds', minDays: 7, minPerArm: 400, smallestArm: 0 },
      });
    }
    expect(await count('upsell_experiment', `status = 'running'`)).toBe(1);
    const forced = await act(id, 'declare-winner', { armId, beforeThresholds: true, reason: 'fin de campagne' });
    expect(forced.status).toBe(200);
    expect((await read<Detail>(forced)).log[0]).toMatchObject({ kind: 'winner', detail: { before_thresholds: true, reason: 'fin de campagne' } });
  });

  it('declare-winner : bras inconnu 404 ; bras en pause 409', async () => {
    const live = await running();
    const id = live.experiment.id;
    await PATCH(req('PATCH', `${BASE}/${id}`, { armStatus: { armId: armOf(live, 'b').id, status: 'paused' } }), ctx(id));
    const body = { beforeThresholds: true, reason: 'test' };
    expect((await act(id, 'declare-winner', { ...body, armId: 'uar_inconnu000000000001' })).status).toBe(404);
    const paused = await act(id, 'declare-winner', { ...body, armId: armOf(live, 'b').id });
    expect(paused.status).toBe(409);
    expect(await errorCode(paused)).toBe('upsell_bad_transition');
  });

  it('declare-winner avec une répartition anormale : 403 pour admin, superadmin avec motif seulement', async () => {
    const live = await running();
    const id = live.experiment.id;
    const armId = armOf(live, 'a').id;
    await backdateStart(id, 8);
    // Attendu 50 / 25 / 25 ; observé 400 / 800 / 400.
    await seedAssignments(live, { temoin: 400, a: 800, b: 400 });
    as('admin');
    const refused = await act(id, 'declare-winner', { armId, reason: 'je veux' });
    expect(refused.status).toBe(403);
    expect(await errorCode(refused)).toBe('upsell_forbidden');
    as('superadmin');
    expect((await act(id, 'declare-winner', { armId })).status).toBe(422);
    const forced = await act(id, 'declare-winner', { armId, reason: 'cause trouvée : robots' });
    expect(forced.status).toBe(200);
    expect((await read<Detail>(forced)).log[0]).toMatchObject({ kind: 'winner', detail: { srm_override: true, reason: 'cause trouvée : robots' } });
  });

  it('rollback : parts d\'avant rétablies, auto_switch à faux (AR05), journal rollback et audit ; motif obligatoire', async () => {
    const live = await running({ autoSwitch: true });
    const id = live.experiment.id;
    expect(live.experiment.autoSwitch).toBe(true);
    await act(id, 'declare-winner', { armId: armOf(live, 'a').id, beforeThresholds: true, reason: 'test' });

    const withoutReason = await act(id, 'rollback', {});
    expect(withoutReason.status).toBe(422);
    expect(await count('upsell_experiment', `status = 'completed'`)).toBe(1);

    const response = await act(id, 'rollback', { reason: 'livraison' });
    expect(response.status).toBe(200);
    const detail = await read<Detail>(response);
    expect(detail.experiment).toMatchObject({ status: 'running', winnerArmId: null, autoSwitch: false });
    expect(weights(detail)).toEqual({ temoin: 5000, a: 2500, b: 2500 });
    expect(detail.arms.every((arm) => arm.status === 'active')).toBe(true);
    expect(detail.log[0]).toMatchObject({ kind: 'rollback', actor: 'adm_test', detail: { reason: 'livraison', restored_weights_bp: { temoin: 5000, a: 2500, b: 2500 } } });
    const stored = await bench.client.query<{ auto_switch: boolean }>('SELECT auto_switch FROM upsell_experiment WHERE id = $1', [id]);
    expect(stored.rows[0]?.auto_switch).toBe(false);
    const audit = await bench.client.query<{ meta: { changes: Record<string, unknown> } }>(`SELECT meta FROM audit_events WHERE action = 'upsell.experiment.rollback'`);
    expect(audit.rows[0]?.meta.changes).toMatchObject({ status: { before: 'completed', after: 'running' }, autoSwitch: { before: true, after: false } });
  });

  it('declare-winner et rollback : chacune écrit audit_events ET upsell_decision_log', async () => {
    const live = await running();
    const id = live.experiment.id;
    for (const [action, body, kind] of [
      ['declare-winner', { armId: armOf(live, 'a').id, beforeThresholds: true, reason: 'test' }, 'winner'],
      ['rollback', { reason: 'test' }, 'rollback'],
    ] as const) {
      const logBefore = await count('upsell_decision_log');
      const auditBefore = await count('audit_events');
      expect((await act(id, action, body)).status).toBe(200);
      expect(await count('upsell_decision_log')).toBe(logBefore + 1);
      expect(await count('audit_events')).toBe(auditBefore + 1);
      expect((await logKinds()).at(-1)).toBe(kind);
    }
  });

  it('version périmée : 409 upsell_stale_version ; corps invalide : 422 ; JSON illisible : 400', async () => {
    const draft = await createDraft();
    const id = draft.experiment.id;
    const stale = await act(id, 'start', { expectedUpdatedAt: '2020-01-01T00:00:00.000Z' });
    expect(stale.status).toBe(409);
    expect(await errorCode(stale)).toBe('upsell_stale_version');
    expect((await act(id, 'start', { force: true })).status).toBe(422);
    expect((await act(id, 'start', '{')).status).toBe(400);
    expect(await count('upsell_experiment', `status = 'draft'`)).toBe(1);
  });

  it('clore le rappel livraison : publish, ligne manual delivery_check ; sans gagnant : 409', async () => {
    const live = await running();
    const id = live.experiment.id;
    const check = { deliveredTwoKitsPct: 71.5, deliveredOneKitPct: 74, removedAtCall: 6, verdict: 'confirm', note: 'relevé Trello' };
    const early = await PATCH(req('PATCH', `${BASE}/${id}`, { deliveryCheck: check }), ctx(id));
    expect(early.status).toBe(409);
    await act(id, 'declare-winner', { armId: armOf(live, 'a').id, beforeThresholds: true, reason: 'test' });
    as('editor');
    expect((await PATCH(req('PATCH', `${BASE}/${id}`, { deliveryCheck: check }), ctx(id))).status).toBe(403);
    as('admin');
    const response = await PATCH(req('PATCH', `${BASE}/${id}`, { deliveryCheck: check }), ctx(id));
    expect(response.status).toBe(200);
    expect((await read<Detail>(response)).log[0]).toMatchObject({
      kind: 'manual',
      actor: 'adm_test',
      detail: { type: 'delivery_check', delivered_two_kits_pct: 71.5, delivered_one_kit_pct: 74, removed_at_call: 6, verdict: 'confirm' },
    });
    expect((await auditActions()).at(-1)).toBe('upsell.experiment.delivery_check');
  });
});
