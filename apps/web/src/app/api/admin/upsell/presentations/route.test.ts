// @vitest-environment node
/**
 * UPS-040 — routes d'admin des présentations, de la publication et de l'aperçu,
 * sur un vrai PostgreSQL en mémoire.
 * Critères (taches.yaml) : publication refusée par une règle bloquante (422,
 * liste jointe) ; PATCH d'une publiée = 409 figée ; l'aperçu ne demande que
 * `read` et n'écrit rien ; une ligne d'audit par écriture.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { rbacDefault } from '@/lib/admin-config/defaults';
import { auditEvents } from '@/lib/db/schema';
import { loadUpsellExamples } from '@/lib/upsell/__fixtures__';
import { createUpsellTestDb, type UpsellTestDb } from '@/test/upsell/pglite';

const mocks = vi.hoisted(() => ({ getAdminSession: vi.fn(), getAdminRole: vi.fn(), getSection: vi.fn() }));
vi.mock('@/lib/auth/require-admin', () => ({ getAdminSession: mocks.getAdminSession }));
vi.mock('@/lib/legal/permissions', () => ({ getAdminRole: mocks.getAdminRole }));
vi.mock('@/lib/admin-config/resolve', () => ({ getSection: mocks.getSection }));
vi.mock('@/lib/logging/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { POST as PREVIEW } from '../preview/route';
import { logger } from '@/lib/logging/logger';
import { UPSELL_LOG } from '@/lib/upsell/contracts';

import { POST as PUBLISH } from './[id]/publish/route';
import { DELETE, GET as GET_ONE, PATCH } from './[id]/route';
import { GET, POST } from './route';

const ORIGIN = 'http://localhost:3000';
const BASE = `${ORIGIN}/api/admin/upsell/presentations`;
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


const PREVIEW_URL = `${ORIGIN}/api/admin/upsell/preview`;
const OFFER = 'uof_test0000000000000001';
const example = loadUpsellExamples().upsell_presentation[0];
if (!example) throw new Error('exemple de présentation manquant');
const CONTENT = example.content;
const STYLE = { fond: 'sable', bordure: 'aucune', accent: 'sauge_profond' } as const;

const count = async (table: string, where = 'true'): Promise<number> => {
  const result = await bench.client.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`);
  return result.rows[0]?.n ?? -1;
};
const auditActions = async (): Promise<string[]> =>
  (await bench.client.query<{ action: string }>('SELECT action FROM audit_events ORDER BY created_at, id')).rows.map((row) => row.action);

interface Presentation {
  id: string;
  status: string;
  version: number;
  name: string;
  offerId: string;
  sourcePresentationId: string | null;
  publishedAt: string | null;
  updatedAt: string;
  content: Record<string, Record<string, string>>;
}
const draftBody = (overrides: Record<string, unknown> = {}) => ({ offerId: OFFER, name: 'Maman ou sœur', template: 'carte_case', content: CONTENT, style: STYLE, ...overrides });

async function createDraft(overrides: Record<string, unknown> = {}): Promise<Presentation> {
  as('admin');
  const response = await POST(req('POST', BASE, draftBody(overrides)));
  expect(response.status).toBe(201);
  return (await read<{ presentation: Presentation }>(response)).presentation;
}
async function createPublished(overrides: Record<string, unknown> = {}): Promise<Presentation> {
  const draft = await createDraft(overrides);
  const response = await PUBLISH(req('POST', `${BASE}/${draft.id}/publish`, {}), ctx(draft.id));
  expect(response.status).toBe(200);
  return (await read<{ presentation: Presentation }>(response)).presentation;
}
async function serve(presentationId: string, status = 'running'): Promise<void> {
  await bench.client.query(`INSERT INTO upsell_experiment (id, key, name, status, started_at) VALUES ('uex_test0000000000000001', 'duo-test', 'Premier test', $1, now())`, [status]);
  await bench.client.query(
    `INSERT INTO upsell_arm (id, experiment_id, key, label, is_control, presentation_id, base_weight_bp, weight_bp)
       VALUES ('uar_temoin00000000000001', 'uex_test0000000000000001', 'temoin', 'Témoin', true, NULL, 5000, 5000),
              ('uar_brasa000000000000001', 'uex_test0000000000000001', 'a', 'A', false, $1, 5000, 5000)`,
    [presentationId],
  );
}

beforeAll(async () => {
  bench = await createUpsellTestDb({ bind: true, extraTables: [auditEvents] });
  await bench.client.query(`INSERT INTO admin_users (id) VALUES ('adm_test')`);
  await bench.client.query(`INSERT INTO media (id) VALUES ('med_deuxkits')`);
  // CO-35 : une image prête, une image supprimée, une image encore en traitement.
  await bench.client.query(
    `INSERT INTO media (id, kind, status, original_url, alt, deleted_at) VALUES
       ('med_prete', 'image', 'ready', '/media/deux-kits.webp', 'Deux kits', NULL),
       ('med_supprimee', 'image', 'ready', '/media/ancienne.webp', 'Ancienne', now()),
       ('med_en_cours', 'image', 'processing', NULL, 'En cours', NULL)`,
  );
  await bench.client.query(`INSERT INTO products (id, slug, status, title) VALUES ('prod_kit', 'kit', 'published', 'Pack FemiGlow')`);
  await bench.client.query(`INSERT INTO product_variants (id, product_id, sku, label, price_cents) VALUES ('pvar_kit', 'prod_kit', 'FEMI-KIT-100', 'Kit', 19900)`);
});

afterAll(async () => {
  await bench.close();
});

beforeEach(async () => {
  vi.clearAllMocks();
  await bench.client.exec(
    'TRUNCATE upsell_decision_log, upsell_assignment, upsell_arm, upsell_experiment, upsell_presentation, upsell_offer, audit_events CASCADE;',
  );
  await bench.client.query(
    `INSERT INTO upsell_offer (id, key, name, type, status, lines, crm_label) VALUES ($1, 'duo-maman', 'Duo', 'extra_unit', 'active', $2::jsonb, 'Kit duo')`,
    [OFFER, JSON.stringify([{ sku: 'FEMI-KIT-100', quantity: 1, unitPriceCents: 9900, unitPriceWithCodeCents: 5900, compareAtUnitPriceCents: null, compareAtSource: 'main_net' }])],
  );
});

describe('garde : 401 sans session, 403 sans le droit', () => {
  it('sans session : 401 partout, aperçu compris', async () => {
    as(null);
    const responses = await Promise.all([
      GET(req('GET')),
      POST(req('POST', BASE, draftBody())),
      GET_ONE(req('GET', `${BASE}/upr_x`), ctx('upr_x')),
      PATCH(req('PATCH', `${BASE}/upr_x`, { name: 'B' }), ctx('upr_x')),
      DELETE(req('DELETE', `${BASE}/upr_x`), ctx('upr_x')),
      PUBLISH(req('POST', `${BASE}/upr_x/publish`, {}), ctx('upr_x')),
      PREVIEW(req('POST', PREVIEW_URL, { template: 'carte_case' })),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(401);
      expect(await errorCode(response)).toBe('unauthorized');
    }
    expect(await count('upsell_presentation')).toBe(0);
  });

  it('viewer : lit et prévisualise ; 403 upsell_forbidden sur créer, modifier, publier, supprimer', async () => {
    const draft = await createDraft();
    await bench.client.exec('TRUNCATE audit_events');
    as('viewer');
    expect((await GET(req('GET'))).status).toBe(200);
    expect((await GET_ONE(req('GET', `${BASE}/${draft.id}`), ctx(draft.id))).status).toBe(200);
    expect((await PREVIEW(req('POST', PREVIEW_URL, { presentationId: draft.id }))).status).toBe(200);
    for (const response of [
      await POST(req('POST', BASE, draftBody())),
      await POST(req('POST', BASE, { duplicateFrom: draft.id })),
      await PATCH(req('PATCH', `${BASE}/${draft.id}`, { name: 'B' }), ctx(draft.id)),
      await PUBLISH(req('POST', `${BASE}/${draft.id}/publish`, {}), ctx(draft.id)),
      await DELETE(req('DELETE', `${BASE}/${draft.id}`), ctx(draft.id)),
    ]) {
      expect(response.status).toBe(403);
      expect(await errorCode(response)).toBe('upsell_forbidden');
    }
    expect(await count('upsell_presentation', `status = 'draft'`)).toBe(1);
    expect(await count('audit_events')).toBe(0);
  });

  it('editor : compose un brouillon, mais 403 sur publier, sur archiver une publiée et sur supprimer', async () => {
    const published = await createPublished();
    as('editor');
    const created = await POST(req('POST', BASE, draftBody({ name: 'Brouillon' })));
    expect(created.status).toBe(201);
    const { presentation } = await read<{ presentation: Presentation }>(created);
    expect((await PATCH(req('PATCH', `${BASE}/${presentation.id}`, { name: 'B' }), ctx(presentation.id))).status).toBe(200);
    for (const response of [
      await PUBLISH(req('POST', `${BASE}/${presentation.id}/publish`, {}), ctx(presentation.id)),
      await PATCH(req('PATCH', `${BASE}/${published.id}`, { status: 'archived' }), ctx(published.id)),
      await DELETE(req('DELETE', `${BASE}/${presentation.id}`), ctx(presentation.id)),
    ]) {
      expect(response.status).toBe(403);
      expect(await errorCode(response)).toBe('upsell_forbidden');
    }
    // Archiver son propre brouillon reste un geste `write`.
    expect((await PATCH(req('PATCH', `${BASE}/${presentation.id}`, { status: 'archived' }), ctx(presentation.id))).status).toBe(200);
    expect(await count('upsell_presentation', `status = 'published'`)).toBe(1);
  });

  it('écriture d\'une autre origine : 403, rien n\'est écrit', async () => {
    as('admin');
    const response = await POST(req('POST', BASE, draftBody(), 'https://ailleurs.example'));
    expect(response.status).toBe(403);
    expect(await errorCode(response)).toBe('forbidden');
    expect(await count('upsell_presentation')).toBe(0);
  });
});

describe('POST /presentations', () => {
  it('crée un brouillon version 1 ; audit', async () => {
    const draft = await createDraft({ mediaId: 'med_deuxkits' });
    expect(draft).toMatchObject({ status: 'draft', version: 1, offerId: OFFER, sourcePresentationId: null, publishedAt: null });
    expect(await auditActions()).toEqual(['upsell.presentation.create']);
  });

  it('corps invalide : 422 ; offre inconnue : 404 ; image inconnue : 422 ; JSON illisible : 400', async () => {
    as('admin');
    for (const body of [
      draftBody({ template: 'carrousel' }),
      draftBody({ style: { fond: 'grenat' } }),
      draftBody({ content: { fr: { slogan: 'x' } } }),
      draftBody({ precoche: true }),
      { name: 'sans offre', template: 'carte_case' },
    ]) {
      const response = await POST(req('POST', BASE, body));
      expect(response.status, JSON.stringify(body).slice(0, 80)).toBe(422);
      expect(await errorCode(response)).toBe('validation_failed');
    }
    const unknownOffer = await POST(req('POST', BASE, draftBody({ offerId: 'uof_inconnue00000' })));
    expect(unknownOffer.status).toBe(404);
    expect(await errorCode(unknownOffer)).toBe('upsell_not_found');
    expect((await POST(req('POST', BASE, draftBody({ mediaId: 'med_absente' })))).status).toBe(422);
    expect((await POST(req('POST', BASE, '{'))).status).toBe(400);
    expect(await count('upsell_presentation')).toBe(0);
    expect(await count('audit_events')).toBe(0);
  });

  it('duplicateFrom : variante indépendante, version 1, liée à sa source', async () => {
    const source = await createPublished();
    const response = await POST(req('POST', BASE, { duplicateFrom: source.id, name: 'Variante darija' }));
    expect(response.status).toBe(201);
    const { presentation } = await read<{ presentation: Presentation }>(response);
    expect(presentation).toMatchObject({ status: 'draft', version: 1, name: 'Variante darija', sourcePresentationId: source.id });
    expect((await auditActions()).at(-1)).toBe('upsell.presentation.duplicate');
    expect((await POST(req('POST', BASE, { duplicateFrom: 'upr_inconnue00000' }))).status).toBe(404);
  });

  it('duplicateFrom + asNewVersion : la publiée reste figée, une ligne version + 1 est créée, liée par source_presentation_id', async () => {
    const source = await createPublished();
    const response = await POST(req('POST', BASE, { duplicateFrom: source.id, asNewVersion: true }));
    expect(response.status).toBe(201);
    const { presentation } = await read<{ presentation: Presentation }>(response);
    expect(presentation).toMatchObject({ status: 'draft', version: 2, name: source.name, offerId: OFFER, sourcePresentationId: source.id });
    expect(await count('upsell_presentation', `id = '${source.id}' AND status = 'published' AND version = 1`)).toBe(1);
    expect((await auditActions()).at(-1)).toBe('upsell.presentation.new_version');

    // Un brouillon se modifie sur place : pas de nouvelle version.
    const again = await POST(req('POST', BASE, { duplicateFrom: presentation.id, asNewVersion: true }));
    expect(again.status).toBe(409);
    expect(await errorCode(again)).toBe('upsell_bad_transition');
    // Une nouvelle version garde le nom et l'offre de sa source.
    expect((await POST(req('POST', BASE, { duplicateFrom: source.id, asNewVersion: true, name: 'Autre' }))).status).toBe(422);
  });
});

describe('GET', () => {
  it('liste filtrée par offre et par état ; détail avec versions, « utilisée par » et conformité', async () => {
    const published = await createPublished();
    await POST(req('POST', BASE, { duplicateFrom: published.id, asNewVersion: true }));
    await serve(published.id);
    as('viewer');
    expect(await read(await GET(req('GET', `${BASE}?offer=${OFFER}`)))).toMatchObject({ total: 2 });
    expect(await read(await GET(req('GET', `${BASE}?status=published`)))).toMatchObject({ total: 1 });
    expect((await GET(req('GET', `${BASE}?status=perdue`))).status).toBe(422);
    const detail = await read<{ served: boolean; servedBy: Array<{ name: string; armKey: string }>; derived: Presentation[]; lint: unknown[] }>(
      await GET_ONE(req('GET', `${BASE}/${published.id}`), ctx(published.id)),
    );
    expect(detail.served).toBe(true);
    expect(detail.servedBy).toEqual([expect.objectContaining({ name: 'Premier test', armKey: 'a' })]);
    expect(detail.derived.map((row) => row.version)).toEqual([2]);
    expect(Array.isArray(detail.lint)).toBe(true);
    expect((await GET_ONE(req('GET', `${BASE}/upr_inconnue00000`), ctx('upr_inconnue00000'))).status).toBe(404);
  });
});

describe('PATCH /presentations/[id]', () => {
  it('modifie un brouillon ; audit avec les champs changés', async () => {
    const draft = await createDraft();
    const response = await PATCH(req('PATCH', `${BASE}/${draft.id}`, { name: 'Maman', style: { fond: 'ivoire', bordure: 'fine', accent: 'encre' } }), ctx(draft.id));
    expect(response.status).toBe(200);
    const audit = await bench.client.query<{ action: string; meta: { changes: Record<string, unknown> } }>('SELECT action, meta FROM audit_events ORDER BY created_at DESC, id DESC LIMIT 1');
    expect(audit.rows[0]?.action).toBe('upsell.presentation.update');
    expect(Object.keys(audit.rows[0]?.meta.changes ?? {}).sort()).toEqual(['name', 'style']);
  });

  it('PATCH d\'une présentation publiée : 409 upsell_presentation_frozen, contenu intact, pas de ligne d\'audit', async () => {
    const published = await createPublished();
    const auditsBefore = await count('audit_events');
    for (const body of [{ name: 'Autre nom' }, { content: { fr: { titre: 'Nouveau titre' } } }, { style: { fond: 'ivoire' } }]) {
      const response = await PATCH(req('PATCH', `${BASE}/${published.id}`, body), ctx(published.id));
      expect(response.status).toBe(409);
      const payload = await read<ErrorBody>(response);
      expect(payload.error).toMatchObject({ code: 'upsell_presentation_frozen', details: { status: 'published' } });
    }
    const stored = await bench.client.query<{ name: string; content: { fr: { titre: string } } }>('SELECT name, content FROM upsell_presentation WHERE id = $1', [published.id]);
    expect(stored.rows[0]).toMatchObject({ name: 'Maman ou sœur', content: { fr: { titre: CONTENT.fr?.titre } } });
    expect(await count('audit_events')).toBe(auditsBefore);
  });

  it('version périmée : 409 upsell_stale_version ; corps vide : 422 ; inconnue : 404', async () => {
    const draft = await createDraft();
    expect((await PATCH(req('PATCH', `${BASE}/${draft.id}`, { name: 'B', expectedUpdatedAt: draft.updatedAt }), ctx(draft.id))).status).toBe(200);
    const stale = await PATCH(req('PATCH', `${BASE}/${draft.id}`, { name: 'C', expectedUpdatedAt: draft.updatedAt }), ctx(draft.id));
    expect(stale.status).toBe(409);
    expect(await errorCode(stale)).toBe('upsell_stale_version');
    expect((await PATCH(req('PATCH', `${BASE}/${draft.id}`, {}), ctx(draft.id))).status).toBe(422);
    expect((await PATCH(req('PATCH', `${BASE}/upr_inconnue00000`, { name: 'B' }), ctx('upr_inconnue00000'))).status).toBe(404);
  });

  it('archiver une publiée : admin oui ; visée par un bras servi : 409 upsell_presentation_in_use avec l\'expérience', async () => {
    const free = await createPublished();
    const archived = await PATCH(req('PATCH', `${BASE}/${free.id}`, { status: 'archived' }), ctx(free.id));
    expect(archived.status).toBe(200);
    expect((await auditActions()).at(-1)).toBe('upsell.presentation.archive');

    const served = await createPublished({ name: 'Servie' });
    await serve(served.id);
    const refused = await PATCH(req('PATCH', `${BASE}/${served.id}`, { status: 'archived' }), ctx(served.id));
    expect(refused.status).toBe(409);
    expect((await read<ErrorBody>(refused)).error).toMatchObject({
      code: 'upsell_presentation_in_use',
      details: { servedBy: [expect.objectContaining({ name: 'Premier test', armKey: 'a' })] },
    });
    expect(await count('upsell_presentation', `id = '${served.id}' AND status = 'published'`)).toBe(1);
  });
});

describe('POST /presentations/[id]/publish', () => {
  it('conforme : publiée et figée, date de publication posée, audit', async () => {
    const published = await createPublished();
    expect(published.status).toBe('published');
    expect(published.publishedAt).not.toBeNull();
    expect(await auditActions()).toEqual(['upsell.presentation.create', 'upsell.presentation.publish']);
  });

  it('règle bloquante en échec : 422 upsell_content_lint_failed, liste jointe, rien n\'est publié', async () => {
    const draft = await createDraft({ content: { ...CONTENT, fr: { ...CONTENT.fr, titre: 'Un 2e kit pour maman !' } } });
    const auditsBefore = await count('audit_events');
    const response = await PUBLISH(req('POST', `${BASE}/${draft.id}/publish`, {}), ctx(draft.id));
    expect(response.status).toBe(422);
    const payload = await read<{ error: { code: string; details: { issues: Array<{ id: string; niveau: string; bloc: string | null; langue: string | null }>; blocking: number } } }>(response);
    expect(payload.error.code).toBe('upsell_content_lint_failed');
    expect(payload.error.details.blocking).toBeGreaterThan(0);
    expect(payload.error.details.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ niveau: 'bloquant', bloc: 'titre', langue: 'fr' })]),
    );
    expect(await count('upsell_presentation', `status = 'draft' AND published_at IS NULL`)).toBe(1);
    expect(await count('audit_events')).toBe(auditsBefore);
  });

  it('le serveur refait le contrôle : bloc obligatoire vide en arabe, style fond + bordure — refusés', async () => {
    const { titre: _titre, ...arSansTitre } = CONTENT.ar ?? {};
    const missing = await createDraft({ content: { fr: CONTENT.fr, ar: arSansTitre } });
    const first = await PUBLISH(req('POST', `${BASE}/${missing.id}/publish`, {}), ctx(missing.id));
    expect(first.status).toBe(422);
    expect((await read<{ error: { details: { issues: Array<{ id: string }> } } }>(first)).error.details.issues.map((issue) => issue.id)).toContain('LANGUES');

    const styled = await createDraft({ style: { fond: 'sable', bordure: 'fine', accent: 'encre' } });
    const second = await PUBLISH(req('POST', `${BASE}/${styled.id}/publish`, {}), ctx(styled.id));
    expect(second.status).toBe(422);
    expect((await read<{ error: { details: { issues: Array<{ id: string }> } } }>(second)).error.details.issues.map((issue) => issue.id)).toContain('D1-style');
    expect(await count('upsell_presentation', `status = 'published'`)).toBe(0);
  });

  it('déjà publiée : 409 upsell_presentation_frozen ; archivée : 409 upsell_bad_transition ; inconnue : 404 ; version périmée : 409', async () => {
    const published = await createPublished();
    const again = await PUBLISH(req('POST', `${BASE}/${published.id}/publish`, {}), ctx(published.id));
    expect(again.status).toBe(409);
    expect(await errorCode(again)).toBe('upsell_presentation_frozen');

    await PATCH(req('PATCH', `${BASE}/${published.id}`, { status: 'archived' }), ctx(published.id));
    const archived = await PUBLISH(req('POST', `${BASE}/${published.id}/publish`, {}), ctx(published.id));
    expect(archived.status).toBe(409);
    expect(await errorCode(archived)).toBe('upsell_bad_transition');

    expect((await PUBLISH(req('POST', `${BASE}/upr_inconnue00000/publish`, {}), ctx('upr_inconnue00000'))).status).toBe(404);

    const draft = await createDraft({ name: 'Autre' });
    const stale = await PUBLISH(req('POST', `${BASE}/${draft.id}/publish`, { expectedUpdatedAt: '2020-01-01T00:00:00.000Z' }), ctx(draft.id));
    expect(stale.status).toBe(409);
    expect(await errorCode(stale)).toBe('upsell_stale_version');
  });

  it('corps absent accepté', async () => {
    const draft = await createDraft();
    expect((await PUBLISH(req('POST', `${BASE}/${draft.id}/publish`), ctx(draft.id))).status).toBe(200);
  });
});

describe('DELETE /presentations/[id]', () => {
  it('superadmin supprime un brouillon ; visée par un bras : 409 upsell_presentation_in_use', async () => {
    const draft = await createDraft();
    const used = await createPublished({ name: 'Servie' });
    await serve(used.id, 'draft');
    as('admin');
    expect((await DELETE(req('DELETE', `${BASE}/${draft.id}`), ctx(draft.id))).status).toBe(403);
    as('superadmin');
    expect((await DELETE(req('DELETE', `${BASE}/${draft.id}`), ctx(draft.id))).status).toBe(200);
    expect((await auditActions()).at(-1)).toBe('upsell.presentation.delete');
    const refused = await DELETE(req('DELETE', `${BASE}/${used.id}`), ctx(used.id));
    expect(refused.status).toBe(409);
    expect(await errorCode(refused)).toBe('upsell_presentation_in_use');
    expect((await DELETE(req('DELETE', `${BASE}/upr_inconnue00000`), ctx('upr_inconnue00000'))).status).toBe(404);
  });
});

describe('POST /preview — read seulement, n\'écrit rien', () => {
  const snapshot = async () => ({
    presentations: await count('upsell_presentation'),
    offers: await count('upsell_offer'),
    audits: await count('audit_events'),
    log: await count('upsell_decision_log'),
    updated: (await bench.client.query<{ v: string | null }>('SELECT max(updated_at)::text AS v FROM upsell_presentation')).rows[0]?.v ?? null,
  });

  it('viewer : présentation rangée, cas avec code — 59, 99 barré, économie 40, total 158', async () => {
    const draft = await createDraft();
    const before = await snapshot();
    as('viewer');
    const response = await PREVIEW(req('POST', PREVIEW_URL, { presentationId: draft.id, locale: 'fr', priceCase: 'with_code' }));
    expect(response.status).toBe(200);
    const body = await read<{ variables: Record<string, unknown>; resolved: { ok: boolean; blocks: Record<string, unknown> }; lint: unknown[]; blocking: boolean; locale: string }>(response);
    expect(body.variables).toMatchObject({ prix: 5900, prix_reference: 9900, economie: 4000, total: 15800, nb_kits: 2 });
    expect(body.resolved.ok).toBe(true);
    expect(Object.keys(body.resolved.blocks)).toEqual(expect.arrayContaining(['titre', 'prix', 'prix_reference', 'assurance']));
    expect(body.blocking).toBe(false);
    expect(await snapshot()).toEqual(before);
  });

  it('cas sans code : 99, 199 barré (prix de la variante lu en base), économie 100, total 298 ; arabe', async () => {
    const draft = await createDraft();
    as('viewer');
    const body = await read<{ variables: Record<string, unknown>; locale: string; priceCase: string }>(
      await PREVIEW(req('POST', PREVIEW_URL, { presentationId: draft.id, locale: 'ar', priceCase: 'no_code' })),
    );
    expect(body).toMatchObject({ locale: 'ar', priceCase: 'no_code' });
    expect(body.variables).toMatchObject({ prix: 9900, prix_reference: 19900, economie: 10000, total: 29800 });
  });

  it('contenu en cours de saisie, non rangé : conformité rendue, rien n\'est écrit', async () => {
    const before = await snapshot();
    as('viewer');
    const response = await PREVIEW(
      req('POST', PREVIEW_URL, { template: 'carte_case', offerId: OFFER, content: { fr: { titre: 'Offre limitée !' } }, style: STYLE }),
    );
    expect(response.status).toBe(200);
    const body = await read<{ blocking: boolean; lint: Array<{ niveau: string }>; resolved: { ok: boolean } }>(response);
    expect(body.blocking).toBe(true);
    expect(body.lint.some((issue) => issue.niveau === 'bloquant')).toBe(true);
    expect(body.resolved.ok).toBe(false);
    expect(await snapshot()).toEqual(before);
  });

  it('ni presentationId ni template : 422 ; présentation ou offre inconnue : 404', async () => {
    as('viewer');
    expect((await PREVIEW(req('POST', PREVIEW_URL, {}))).status).toBe(422);
    expect((await PREVIEW(req('POST', PREVIEW_URL, { template: 'carte_case', prix: 1 }))).status).toBe(422);
    expect((await PREVIEW(req('POST', PREVIEW_URL, { presentationId: 'upr_inconnue00000' }))).status).toBe(404);
    expect((await PREVIEW(req('POST', PREVIEW_URL, { template: 'carte_case', offerId: 'uof_inconnue00000' }))).status).toBe(404);
  });
});

describe('chaque écriture ajoute une ligne à audit_events', () => {
  it('créer, modifier, publier, nouvelle version, archiver, supprimer : six lignes', async () => {
    const draft = await createDraft();
    await PATCH(req('PATCH', `${BASE}/${draft.id}`, { name: 'B' }), ctx(draft.id));
    await PUBLISH(req('POST', `${BASE}/${draft.id}/publish`, {}), ctx(draft.id));
    const next = await read<{ presentation: Presentation }>(await POST(req('POST', BASE, { duplicateFrom: draft.id, asNewVersion: true })));
    await PATCH(req('PATCH', `${BASE}/${draft.id}`, { status: 'archived' }), ctx(draft.id));
    as('superadmin');
    await DELETE(req('DELETE', `${BASE}/${next.presentation.id}`), ctx(next.presentation.id));
    expect(await auditActions()).toEqual([
      'upsell.presentation.create',
      'upsell.presentation.update',
      'upsell.presentation.publish',
      'upsell.presentation.new_version',
      'upsell.presentation.archive',
      'upsell.presentation.delete',
    ]);
    expect(await count('audit_events', `actor_id = 'adm_test' AND resource_type = 'upsell_presentation'`)).toBe(6);
  });
});

// Décision CO-35 : la route `publish` refuse une `carte_photo` sans image que la page pourrait servir.
describe('publier une carte_photo — image obligatoire [CO-35]', () => {
  type Refusal = { error: { code: string; details: { issues: Array<{ id: string; niveau: string; bloc: string | null; langue: string | null; message: string }>; blocking: number } } };
  const publish = (id: string) => PUBLISH(req('POST', `${BASE}/${id}/publish`, {}), ctx(id));

  it('sans image : 422 upsell_content_lint_failed, règle D9-image jointe, rien n\'est publié ni audité, journal nommé', async () => {
    const draft = await createDraft({ template: 'carte_photo' });
    const auditsBefore = await count('audit_events');
    vi.mocked(logger.warn).mockClear();
    const response = await publish(draft.id);
    expect(response.status).toBe(422);
    const payload = await read<Refusal>(response);
    expect(payload.error.code).toBe('upsell_content_lint_failed');
    expect(payload.error.details.blocking).toBe(1);
    expect(payload.error.details.issues.filter((issue) => issue.niveau === 'bloquant')).toEqual([
      expect.objectContaining({ id: 'D9-image', niveau: 'bloquant', bloc: 'image', langue: null }),
    ]);
    expect(payload.error.details.issues.find((issue) => issue.id === 'D9-image')?.message).not.toMatch(/!/u);
    expect(await count('upsell_presentation', `id = '${draft.id}' AND status = 'draft' AND published_at IS NULL`)).toBe(1);
    expect(await count('audit_events')).toBe(auditsBefore);
    expect(logger.warn).toHaveBeenCalledWith(UPSELL_LOG.adminPresentationLintFailed, expect.objectContaining({ presentation_id: draft.id, rules: ['D9-image'] }));
  });

  it.each([
    ['supprimée', 'med_supprimee'],
    ['encore en traitement, sans adresse', 'med_en_cours'],
    ['sans état ni adresse', 'med_deuxkits'],
  ])('image %s : la page ne la servirait pas, la publication est refusée', async (_label, mediaId) => {
    const draft = await createDraft({ template: 'carte_photo', mediaId });
    const response = await publish(draft.id);
    expect(response.status).toBe(422);
    const payload = await read<Refusal>(response);
    expect(payload.error.code).toBe('upsell_content_lint_failed');
    expect(payload.error.details.issues.map((issue) => issue.id)).toContain('D9-image');
    expect(await count('upsell_presentation', `status = 'published'`)).toBe(0);
  });

  it('image prête : publiée et figée', async () => {
    const draft = await createDraft({ template: 'carte_photo', mediaId: 'med_prete' });
    const response = await publish(draft.id);
    expect(response.status).toBe(200);
    expect((await read<{ presentation: Presentation }>(response)).presentation).toMatchObject({ status: 'published' });
    expect(await auditActions()).toEqual(['upsell.presentation.create', 'upsell.presentation.publish']);
  });

  it('texte fautif ET image absente : les deux refus dans la même liste', async () => {
    const draft = await createDraft({ template: 'carte_photo', content: { ...CONTENT, fr: { ...CONTENT.fr, titre: 'Un 2e kit pour maman !' } } });
    const payload = await read<Refusal>(await publish(draft.id));
    expect(payload.error.code).toBe('upsell_content_lint_failed');
    const blocking = payload.error.details.issues.filter((issue) => issue.niveau === 'bloquant');
    expect(blocking).toEqual(expect.arrayContaining([expect.objectContaining({ bloc: 'titre', langue: 'fr' }), expect.objectContaining({ id: 'D9-image' })]));
    expect(payload.error.details.blocking).toBe(blocking.length);
  });

  it('les autres gabarits se publient sans image, comme avant', async () => {
    for (const template of ['carte_case', 'ligne_discrete'] as const) {
      const draft = await createDraft({ template, name: `Sans image ${template}` });
      const response = await publish(draft.id);
      const body = await read<{ error?: { details?: { issues?: Array<{ id: string }> } } }>(response);
      // Un gabarit sans vignette n'est jamais refusé pour son image, quel que soit le reste du contrôle.
      expect(body.error?.details?.issues?.map((issue) => issue.id) ?? []).not.toContain('D9-image');
    }
    expect(await count('upsell_presentation', `template = 'carte_case' AND status = 'published'`)).toBe(1);
  });
});
