// @vitest-environment node
/**
 * UPS-039 — routes d'admin des offres, sur un vrai PostgreSQL en mémoire.
 * Critères (taches.yaml) : garde en premier (401, 403 viewer en écriture,
 * 403 editor sur publish) ; DC4 ; prix verrouillé d'une offre servie ; une
 * ligne d'audit par écriture.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { rbacDefault } from '@/lib/admin-config/defaults';
import { auditEvents } from '@/lib/db/schema';
import type { UpsellOfferLine } from '@/lib/upsell/contracts';
import { createUpsellTestDb, type UpsellTestDb } from '@/test/upsell/pglite';

const mocks = vi.hoisted(() => ({ getAdminSession: vi.fn(), getAdminRole: vi.fn(), getSection: vi.fn() }));
vi.mock('@/lib/auth/require-admin', () => ({ getAdminSession: mocks.getAdminSession }));
vi.mock('@/lib/legal/permissions', () => ({ getAdminRole: mocks.getAdminRole }));
vi.mock('@/lib/admin-config/resolve', () => ({ getSection: mocks.getSection }));
vi.mock('@/lib/logging/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { DELETE, GET as GET_ONE, PATCH } from './[id]/route';
import { GET, POST } from './route';

const ORIGIN = 'http://localhost:3000';
const BASE = `${ORIGIN}/api/admin/upsell/offers`;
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

const LINE: UpsellOfferLine = {
  sku: 'FEMI-KIT-100',
  quantity: 1,
  unitPriceCents: 9900,
  unitPriceWithCodeCents: 5900,
  compareAtUnitPriceCents: 9900,
  compareAtSource: 'main_net',
};
const offerBody = (overrides: Record<string, unknown> = {}) => ({
  key: 'duo-maman',
  name: '2e kit',
  type: 'extra_unit',
  lines: [LINE],
  eligibility: { locales: ['fr', 'ar'] },
  crmLabel: 'Kit duo',
  ...overrides,
});

const count = async (table: string, where = 'true'): Promise<number> => {
  const result = await bench.client.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`);
  return result.rows[0]?.n ?? -1;
};
const audits = async (): Promise<Array<{ action: string; actor_id: string; resource_id: string; meta: Record<string, unknown> }>> =>
  (await bench.client.query<{ action: string; actor_id: string; resource_id: string; meta: Record<string, unknown> }>(
    'SELECT action, actor_id, resource_id, meta FROM audit_events ORDER BY created_at, id',
  )).rows;

async function createOffer(overrides: Record<string, unknown> = {}): Promise<{ id: string; updatedAt: string }> {
  as('admin');
  const response = await POST(req('POST', BASE, offerBody(overrides)));
  expect(response.status).toBe(201);
  return (await read<{ offer: { id: string; updatedAt: string } }>(response)).offer;
}

/** Une expérience dont le bras A vise une présentation de l'offre. */
async function serveOffer(offerId: string, status: 'draft' | 'running' | 'paused' | 'completed' = 'running'): Promise<void> {
  await bench.client.query(
    `INSERT INTO upsell_presentation (id, offer_id, name, template, status) VALUES ('upr_test0000000000000001', $1, 'A', 'carte_case', 'published')`,
    [offerId],
  );
  await bench.client.query(
    `INSERT INTO upsell_experiment (id, key, name, status, started_at) VALUES ('uex_test0000000000000001', 'duo-test', 'Premier test', $1, now())`,
    [status],
  );
  await bench.client.query(
    `INSERT INTO upsell_arm (id, experiment_id, key, label, is_control, presentation_id, base_weight_bp, weight_bp)
       VALUES ('uar_temoin00000000000001', 'uex_test0000000000000001', 'temoin', 'Témoin', true, NULL, 5000, 5000),
              ('uar_brasa000000000000001', 'uex_test0000000000000001', 'a', 'A', false, 'upr_test0000000000000001', 5000, 5000)`,
  );
}

beforeAll(async () => {
  bench = await createUpsellTestDb({ bind: true, extraTables: [auditEvents] });
  await bench.client.query(`INSERT INTO admin_users (id) VALUES ('adm_test')`);
  await bench.client.query(`INSERT INTO products (id, slug, status, title) VALUES ('prod_kit', 'kit', 'published', 'Pack FemiGlow')`);
  await bench.client.query(`INSERT INTO product_variants (id, product_id, sku, label, price_cents) VALUES ('pvar_kit', 'prod_kit', 'FEMI-KIT-100', 'Kit', 19900)`);
});

afterAll(async () => {
  await bench.close();
});

beforeEach(async () => {
  vi.clearAllMocks();
  await bench.client.exec(
    'TRUNCATE upsell_decision_log, upsell_assignment, upsell_arm, upsell_experiment, upsell_presentation, upsell_offer, order_items, orders, audit_events CASCADE;',
  );
});

describe('garde : 401 sans session, 403 sans le droit', () => {
  it('sans session : 401 sur chaque méthode, rien n\'est écrit', async () => {
    as(null);
    const responses = await Promise.all([
      GET(req('GET')),
      POST(req('POST', BASE, offerBody())),
      GET_ONE(req('GET', `${BASE}/uof_x`), ctx('uof_x')),
      PATCH(req('PATCH', `${BASE}/uof_x`, { name: 'B' }), ctx('uof_x')),
      DELETE(req('DELETE', `${BASE}/uof_x`), ctx('uof_x')),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(401);
      expect(await errorCode(response)).toBe('unauthorized');
    }
    expect(await count('upsell_offer')).toBe(0);
    expect(await count('audit_events')).toBe(0);
  });

  it('viewer : lit, mais 403 upsell_forbidden sur toute écriture', async () => {
    const offer = await createOffer();
    await bench.client.exec('TRUNCATE audit_events');
    as('viewer');
    expect((await GET(req('GET'))).status).toBe(200);
    expect((await GET_ONE(req('GET', `${BASE}/${offer.id}`), ctx(offer.id))).status).toBe(200);
    for (const response of [
      await POST(req('POST', BASE, offerBody({ key: 'autre' }))),
      await PATCH(req('PATCH', `${BASE}/${offer.id}`, { name: 'B' }), ctx(offer.id)),
      await DELETE(req('DELETE', `${BASE}/${offer.id}`), ctx(offer.id)),
    ]) {
      expect(response.status).toBe(403);
      expect(await errorCode(response)).toBe('upsell_forbidden');
    }
    expect(await count('upsell_offer')).toBe(1);
    expect(await count('audit_events')).toBe(0);
  });

  it('editor : crée et modifie un brouillon, mais 403 sur publish (activer) et sur delete', async () => {
    as('editor');
    const created = await POST(req('POST', BASE, offerBody()));
    expect(created.status).toBe(201);
    const { offer } = await read<{ offer: { id: string } }>(created);
    expect((await PATCH(req('PATCH', `${BASE}/${offer.id}`, { name: 'Duo' }), ctx(offer.id))).status).toBe(200);

    const activation = await PATCH(req('PATCH', `${BASE}/${offer.id}`, { status: 'active' }), ctx(offer.id));
    expect(activation.status).toBe(403);
    expect(await errorCode(activation)).toBe('upsell_forbidden');
    expect((await DELETE(req('DELETE', `${BASE}/${offer.id}`), ctx(offer.id))).status).toBe(403);
    expect(await count('upsell_offer', `status = 'draft'`)).toBe(1);
  });

  it('editor : 403 pour modifier ou archiver une offre ACTIVE (publish)', async () => {
    const offer = await createOffer();
    expect((await PATCH(req('PATCH', `${BASE}/${offer.id}`, { status: 'active' }), ctx(offer.id))).status).toBe(200);
    as('editor');
    for (const body of [{ name: 'B' }, { status: 'archived' }]) {
      const response = await PATCH(req('PATCH', `${BASE}/${offer.id}`, body), ctx(offer.id));
      expect(response.status).toBe(403);
      expect(await errorCode(response)).toBe('upsell_forbidden');
    }
  });

  it('admin : pas de delete ; superadmin : supprime un brouillon jamais utilisé', async () => {
    const offer = await createOffer();
    expect((await DELETE(req('DELETE', `${BASE}/${offer.id}`), ctx(offer.id))).status).toBe(403);
    as('superadmin');
    const response = await DELETE(req('DELETE', `${BASE}/${offer.id}`), ctx(offer.id));
    expect(response.status).toBe(200);
    expect(await count('upsell_offer')).toBe(0);
    expect((await audits()).at(-1)).toMatchObject({ action: 'upsell.offer.delete', resource_id: offer.id });
  });

  it('écriture venue d\'une autre origine, ou sans origine : 403, rien n\'est écrit', async () => {
    as('admin');
    for (const origin of ['https://ailleurs.example', null]) {
      const response = await POST(req('POST', BASE, offerBody(), origin));
      expect(response.status).toBe(403);
      expect(await errorCode(response)).toBe('forbidden');
    }
    expect(await count('upsell_offer')).toBe(0);
  });
});

describe('POST /offers', () => {
  it('crée un brouillon, rend 201, écrit une ligne d\'audit', async () => {
    as('admin');
    const response = await POST(req('POST', BASE, offerBody()));
    expect(response.status).toBe(201);
    const { offer } = await read<{ offer: Record<string, unknown> }>(response);
    expect(offer).toMatchObject({ key: 'duo-maman', status: 'draft', crmLabel: 'Kit duo', maxPerOrder: 1, createdBy: 'adm_test' });
    // CO-04 : pas de prix de référence figé en main_net.
    expect(offer.lines).toEqual([{ ...LINE, compareAtUnitPriceCents: null }]);
    expect(await audits()).toEqual([
      expect.objectContaining({ action: 'upsell.offer.create', actor_id: 'adm_test', resource_id: offer.id }),
    ]);
  });

  it('JSON illisible : 400 ; clé inconnue, prix nul, clé mal formée : 422 validation_failed', async () => {
    as('admin');
    const broken = await POST(req('POST', BASE, '{'));
    expect(broken.status).toBe(400);
    expect(await errorCode(broken)).toBe('invalid_input');
    for (const body of [
      offerBody({ preselected: true }),
      offerBody({ lines: [{ ...LINE, unitPriceCents: 0 }] }),
      offerBody({ lines: [{ ...LINE, unitPriceWithCodeCents: 12000 }] }),
      offerBody({ key: 'Duo Maman' }),
      offerBody({ lines: [] }),
    ]) {
      const response = await POST(req('POST', BASE, body));
      expect(response.status).toBe(422);
      expect(await errorCode(response)).toBe('validation_failed');
    }
    expect(await count('upsell_offer')).toBe(0);
    expect(await count('audit_events')).toBe(0);
  });

  it('[revue I5] plancher et cohérence des prix : 59 au lieu de 5900, 99 centimes, prix non entier, prix avec code au-dessus du prix — 422, rien n\'est écrit', async () => {
    as('admin');
    for (const [line, field] of [
      [{ ...LINE, unitPriceCents: 59, unitPriceWithCodeCents: null }, 'lines.0.unitPriceCents'],
      [{ ...LINE, unitPriceCents: 99, unitPriceWithCodeCents: null }, 'lines.0.unitPriceCents'],
      [{ ...LINE, unitPriceWithCodeCents: 59 }, 'lines.0.unitPriceWithCodeCents'],
      [{ ...LINE, unitPriceCents: 9900.5 }, 'lines.0.unitPriceCents'],
      [{ ...LINE, unitPriceWithCodeCents: LINE.unitPriceCents + 1 }, 'lines.0.unitPriceWithCodeCents'],
    ] as const) {
      const response = await POST(req('POST', BASE, offerBody({ lines: [line] })));
      expect(response.status, field).toBe(422);
      const text = JSON.stringify(await response.json());
      expect(text).toContain('validation_failed');
      expect(text, field).toContain(field.split('.').at(-1));
    }
    expect(await count('upsell_offer')).toBe(0);
    expect(await count('audit_events')).toBe(0);
    // Le plancher lui-même passe.
    const ok = await POST(req('POST', BASE, offerBody({ lines: [{ ...LINE, unitPriceCents: 100, unitPriceWithCodeCents: 100 }] })));
    expect(ok.status).toBe(201);
  });

  it('DC4 : crm_label égal au titre du produit principal — refusé, à la casse et aux espaces près', async () => {
    as('admin');
    for (const crmLabel of ['Pack FemiGlow', '  pack   femiglow ']) {
      const response = await POST(req('POST', BASE, offerBody({ crmLabel })));
      expect(response.status).toBe(422);
      const body = await read<ErrorBody>(response);
      expect(body.error.code).toBe('validation_failed');
      expect(body.error.details?.rules).toEqual(['DC4']);
    }
    expect(await count('upsell_offer')).toBe(0);
  });

  it('clé déjà prise : 409 upsell_key_taken (CO-16)', async () => {
    await createOffer();
    const response = await POST(req('POST', BASE, offerBody({ name: 'Autre' })));
    expect(response.status).toBe(409);
    const body = await read<ErrorBody>(response);
    expect(body.error).toMatchObject({ code: 'upsell_key_taken', details: { key: 'duo-maman' } });
    expect(await count('upsell_offer')).toBe(1);
  });

  it('duplicateFrom : brouillon neuf aux mêmes lignes, sous une autre clé', async () => {
    const source = await createOffer();
    const response = await POST(req('POST', BASE, { duplicateFrom: source.id, key: 'duo-60' }));
    expect(response.status).toBe(201);
    const { offer } = await read<{ offer: Record<string, unknown> }>(response);
    expect(offer).toMatchObject({ key: 'duo-60', status: 'draft', name: '2e kit', crmLabel: 'Kit duo' });
    expect((await audits()).at(-1)).toMatchObject({ action: 'upsell.offer.duplicate', meta: expect.objectContaining({ duplicatedFrom: source.id }) });
    const missing = await POST(req('POST', BASE, { duplicateFrom: 'uof_inconnue00000', key: 'duo-61' }));
    expect(missing.status).toBe(404);
    expect(await errorCode(missing)).toBe('upsell_not_found');
  });
});

describe('GET', () => {
  it('liste filtrée par état ; état inconnu : 422', async () => {
    const offer = await createOffer();
    await createOffer({ key: 'autre' });
    await PATCH(req('PATCH', `${BASE}/${offer.id}`, { status: 'active' }), ctx(offer.id));
    as('viewer');
    expect(await read(await GET(req('GET')))).toMatchObject({ total: 2 });
    const active = await read<{ items: Array<{ id: string }>; total: number }>(await GET(req('GET', `${BASE}?status=active`)));
    expect(active.items.map((item) => item.id)).toEqual([offer.id]);
    expect((await GET(req('GET', `${BASE}?status=perdue`))).status).toBe(422);
  });

  it('détail : présentations et expériences qui servent l\'offre ; inconnue : 404', async () => {
    const offer = await createOffer();
    await serveOffer(offer.id);
    const detail = await read<{ served: boolean; servedBy: unknown[]; presentations: unknown[] }>(
      await GET_ONE(req('GET', `${BASE}/${offer.id}`), ctx(offer.id)),
    );
    expect(detail.served).toBe(true);
    expect(detail.servedBy).toEqual([{ experimentId: 'uex_test0000000000000001', key: 'duo-test', name: 'Premier test', status: 'running', armKey: 'a' }]);
    expect(detail.presentations).toHaveLength(1);
    const missing = await GET_ONE(req('GET', `${BASE}/uof_inconnue00000`), ctx('uof_inconnue00000'));
    expect(missing.status).toBe(404);
    expect(await errorCode(missing)).toBe('upsell_not_found');
  });
});

describe('PATCH /offers/[id]', () => {
  it('modifie un brouillon ; l\'audit porte l\'avant et l\'après des champs changés', async () => {
    const offer = await createOffer();
    const response = await PATCH(req('PATCH', `${BASE}/${offer.id}`, { name: 'Duo maman', maxPerOrder: 2 }), ctx(offer.id));
    expect(response.status).toBe(200);
    expect((await read<{ offer: Record<string, unknown> }>(response)).offer).toMatchObject({ name: 'Duo maman', maxPerOrder: 2 });
    expect((await audits()).at(-1)).toMatchObject({
      action: 'upsell.offer.update',
      meta: { changes: { name: { before: '2e kit', after: 'Duo maman' }, maxPerOrder: { before: 1, after: 2 } } },
    });
  });

  it('corps vide ou clé inconnue : 422 ; offre inconnue : 404', async () => {
    const offer = await createOffer();
    for (const body of [{}, { expectedUpdatedAt: offer.updatedAt }, { prix: 1 }]) {
      expect((await PATCH(req('PATCH', `${BASE}/${offer.id}`, body), ctx(offer.id))).status).toBe(422);
    }
    const missing = await PATCH(req('PATCH', `${BASE}/uof_inconnue00000`, { name: 'B' }), ctx('uof_inconnue00000'));
    expect(missing.status).toBe(404);
  });

  it('[revue I5] modifier un prix sous le plancher, ou un prix avec code au-dessus du prix : 422, l\'offre garde ses prix', async () => {
    const offer = await createOffer();
    for (const line of [
      { ...LINE, unitPriceCents: 59, unitPriceWithCodeCents: null },
      { ...LINE, unitPriceWithCodeCents: 59 },
      { ...LINE, unitPriceWithCodeCents: LINE.unitPriceCents + 100 },
    ]) {
      const response = await PATCH(req('PATCH', `${BASE}/${offer.id}`, { lines: [line] }), ctx(offer.id));
      expect(response.status).toBe(422);
      expect(await errorCode(response)).toBe('validation_failed');
    }
    const stored = await bench.client.query<{ lines: Array<Record<string, unknown>> }>(`SELECT lines FROM upsell_offer WHERE id = $1`, [offer.id]);
    expect(stored.rows[0]?.lines[0]).toMatchObject({ unitPriceCents: LINE.unitPriceCents, unitPriceWithCodeCents: LINE.unitPriceWithCodeCents });
  });

  it('version périmée : 409 upsell_stale_version, rien n\'est écrit', async () => {
    const offer = await createOffer();
    expect((await PATCH(req('PATCH', `${BASE}/${offer.id}`, { name: 'B', expectedUpdatedAt: offer.updatedAt }), ctx(offer.id))).status).toBe(200);
    const stale = await PATCH(req('PATCH', `${BASE}/${offer.id}`, { name: 'C', expectedUpdatedAt: offer.updatedAt }), ctx(offer.id));
    expect(stale.status).toBe(409);
    expect(await errorCode(stale)).toBe('upsell_stale_version');
    expect(await count('upsell_offer', `name = 'B'`)).toBe(1);
  });

  it('DC4 à la modification : refusé', async () => {
    const offer = await createOffer();
    const response = await PATCH(req('PATCH', `${BASE}/${offer.id}`, { crmLabel: 'Pack FemiGlow' }), ctx(offer.id));
    expect(response.status).toBe(422);
    expect((await read<ErrorBody>(response)).error.details?.rules).toEqual(['DC4']);
    expect(await count('upsell_offer', `crm_label = 'Kit duo'`)).toBe(1);
  });

  it('activer : SKU-EXISTE contrôlé ; variante inconnue = 422, offre laissée en brouillon', async () => {
    const offer = await createOffer({ lines: [{ ...LINE, sku: 'SKU-FANTOME' }] });
    const refused = await PATCH(req('PATCH', `${BASE}/${offer.id}`, { status: 'active' }), ctx(offer.id));
    expect(refused.status).toBe(422);
    expect((await read<ErrorBody>(refused)).error.details?.rules).toEqual(['SKU-EXISTE']);
    expect(await count('upsell_offer', `status = 'draft'`)).toBe(1);

    const good = await createOffer({ key: 'duo-ok' });
    const activated = await PATCH(req('PATCH', `${BASE}/${good.id}`, { status: 'active' }), ctx(good.id));
    expect(activated.status).toBe(200);
    expect((await audits()).at(-1)).toMatchObject({
      action: 'upsell.offer.activate',
      resource_id: good.id,
      meta: { changes: { status: { before: 'draft', after: 'active' } } },
    });
  });

  it('changer le prix d\'une offre servie par une expérience en cours : 409 upsell_offer_in_use, avec l\'expérience', async () => {
    const offer = await createOffer();
    await PATCH(req('PATCH', `${BASE}/${offer.id}`, { status: 'active' }), ctx(offer.id));
    await serveOffer(offer.id, 'running');
    const auditsBefore = await count('audit_events');

    const response = await PATCH(req('PATCH', `${BASE}/${offer.id}`, { lines: [{ ...LINE, unitPriceWithCodeCents: 6000 }] }), ctx(offer.id));
    expect(response.status).toBe(409);
    const body = await read<ErrorBody>(response);
    expect(body.error.code).toBe('upsell_offer_in_use');
    expect(body.error.details).toMatchObject({ reason: 'served', servedBy: [expect.objectContaining({ name: 'Premier test' })] });
    expect(await count('audit_events')).toBe(auditsBefore);
    const stored = await bench.client.query<{ lines: UpsellOfferLine[] }>('SELECT lines FROM upsell_offer');
    expect(stored.rows[0]?.lines[0]?.unitPriceWithCodeCents).toBe(5900);
  });

  it('offre servie : le nom reste modifiable, et le changement est noté au journal de l\'expérience', async () => {
    const offer = await createOffer();
    await PATCH(req('PATCH', `${BASE}/${offer.id}`, { status: 'active' }), ctx(offer.id));
    await serveOffer(offer.id, 'running');
    const response = await PATCH(req('PATCH', `${BASE}/${offer.id}`, { name: 'Duo maman' }), ctx(offer.id));
    expect(response.status).toBe(200);
    const log = await bench.client.query<{ kind: string; actor: string; detail: Record<string, unknown> }>('SELECT kind, actor, detail FROM upsell_decision_log');
    expect(log.rows).toEqual([{ kind: 'manual', actor: 'adm_test', detail: { type: 'offer', action: 'offer_update', offer_id: offer.id, fields: ['name'] } }]);
  });

  it('offre servie : l\'archiver ou changer sa clé est refusé (409 upsell_offer_in_use)', async () => {
    const offer = await createOffer();
    await PATCH(req('PATCH', `${BASE}/${offer.id}`, { status: 'active' }), ctx(offer.id));
    await serveOffer(offer.id, 'paused');
    for (const body of [{ status: 'archived' }, { key: 'autre-cle' }]) {
      const response = await PATCH(req('PATCH', `${BASE}/${offer.id}`, body), ctx(offer.id));
      expect(response.status).toBe(409);
      expect(await errorCode(response)).toBe('upsell_offer_in_use');
    }
    expect(await count('upsell_offer', `status = 'active' AND key = 'duo-maman'`)).toBe(1);
  });

  it('clé déjà prise à la modification : 409 upsell_key_taken', async () => {
    await createOffer();
    const other = await createOffer({ key: 'autre' });
    const response = await PATCH(req('PATCH', `${BASE}/${other.id}`, { key: 'duo-maman' }), ctx(other.id));
    expect(response.status).toBe(409);
    expect(await errorCode(response)).toBe('upsell_key_taken');
  });
});

describe('DELETE /offers/[id]', () => {
  it('offre visée par une présentation : 409 upsell_offer_in_use, pas de ligne d\'audit ; inconnue : 404', async () => {
    const offer = await createOffer();
    await serveOffer(offer.id, 'draft');
    await bench.client.exec('TRUNCATE audit_events');
    as('superadmin');
    const response = await DELETE(req('DELETE', `${BASE}/${offer.id}`), ctx(offer.id));
    expect(response.status).toBe(409);
    expect(await errorCode(response)).toBe('upsell_offer_in_use');
    expect(await count('audit_events')).toBe(0);
    expect((await DELETE(req('DELETE', `${BASE}/uof_inconnue00000`), ctx('uof_inconnue00000'))).status).toBe(404);
  });
});

describe('chaque écriture ajoute une ligne à audit_events', () => {
  it('créer, modifier, activer, archiver, supprimer : cinq lignes, une par écriture', async () => {
    const offer = await createOffer();
    await PATCH(req('PATCH', `${BASE}/${offer.id}`, { name: 'B' }), ctx(offer.id));
    await PATCH(req('PATCH', `${BASE}/${offer.id}`, { status: 'active' }), ctx(offer.id));
    await PATCH(req('PATCH', `${BASE}/${offer.id}`, { status: 'archived' }), ctx(offer.id));
    as('superadmin');
    await DELETE(req('DELETE', `${BASE}/${offer.id}`), ctx(offer.id));
    expect((await audits()).map((row) => row.action)).toEqual([
      'upsell.offer.create',
      'upsell.offer.update',
      'upsell.offer.activate',
      'upsell.offer.archive',
      'upsell.offer.delete',
    ]);
    expect((await audits()).every((row) => row.actor_id === 'adm_test' && row.resource_id === offer.id)).toBe(true);
  });
});
