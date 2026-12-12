// @vitest-environment node
/**
 * Outils communs aux routes d'admin de l'upsell : forme des erreurs, codes
 * HTTP, ordre de la garde, absence de fuite dans une erreur inattendue.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { HttpError } from '@/lib/errors/http-error';

const mocks = vi.hoisted(() => ({ requireUpsell: vi.fn(), logAuditEvent: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('@/lib/upsell/admin/guard', () => ({ requireUpsell: mocks.requireUpsell }));
vi.mock('@/lib/audit/log-event', () => ({ logAuditEvent: mocks.logAuditEvent }));
vi.mock('@/lib/logging/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: mocks.warn, error: mocks.error } }));

import {
  UPSELL_ADMIN_ERROR_CODES,
  UPSELL_ADMIN_ERROR_HTTP_STATUS,
  UPSELL_ADMIN_ROUTE_LOG,
  UPSELL_ERROR_CODES,
  UPSELL_ERROR_HTTP_STATUS,
  UPSELL_LOG,
  type UpsellErrorCode,
} from '@/lib/upsell/contracts';
import { UpsellDbUnavailableError } from '@/lib/upsell/db/repos/settings';

import {
  auditUpsell,
  changedFields,
  guardUpsellRoute,
  parseInput,
  readJsonBody,
  readOptionalJsonBody,
  toExpectedDate,
  upsellFail,
  UpsellInputError,
  upsellKeyTakenResponse,
  upsellOfferPatchSchema,
  upsellRepoFailure,
  upsellRouteError,
  upsellSettingsPatchSchema,
  upsellValidationFail,
} from './respond';

const SESSION = { adminId: 'adm_test', email: 'test@example.invalid', issuedAt: 0, expiresAt: 1 };
const ORIGIN = 'http://localhost:3000';

interface ErrorBody {
  error: { code: string; message: string; details?: unknown };
}
const body = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireUpsell.mockResolvedValue(SESSION);
});

describe('upsellFail', () => {
  it('chaque code upsell_* sort avec le code HTTP de contracts.ts et un message non vide', async () => {
    for (const code of Object.values(UPSELL_ERROR_CODES) as UpsellErrorCode[]) {
      const response = upsellFail(code);
      expect(response.status, code).toBe(UPSELL_ERROR_HTTP_STATUS[code]);
      const payload = await body(response);
      expect(payload.error.code).toBe(code);
      expect(payload.error.message.length).toBeGreaterThan(0);
      expect('details' in payload.error).toBe(false);
    }
  });

  it('upsell_key_taken : 409 (CO-16), détails joints', async () => {
    expect(UPSELL_ADMIN_ERROR_CODES.keyTaken).toBe('upsell_key_taken');
    expect(UPSELL_ADMIN_ERROR_HTTP_STATUS.upsell_key_taken).toBe(409);
    const response = upsellFail(UPSELL_ADMIN_ERROR_CODES.keyTaken, { key: 'duo' });
    expect(response.status).toBe(409);
    expect((await body(response)).error).toMatchObject({ code: 'upsell_key_taken', details: { key: 'duo' } });
  });

  it('validation : 422 validation_failed', async () => {
    const response = upsellValidationFail([{ path: ['key'] }]);
    expect(response.status).toBe(422);
    expect((await body(response)).error).toMatchObject({ code: 'validation_failed', details: [{ path: ['key'] }] });
  });
});

describe('upsellRepoFailure', () => {
  const context = { route: '/r', resourceId: 'uex_1', actorId: 'adm_test' };

  it('rend le code du dépôt et ses détails', async () => {
    const response = upsellRepoFailure({ ok: false, code: UPSELL_ERROR_CODES.badTransition, details: { from: 'draft', action: 'pause' } }, context);
    expect(response.status).toBe(409);
    expect((await body(response)).error).toMatchObject({ code: 'upsell_bad_transition', details: { from: 'draft', action: 'pause' } });
    expect(mocks.warn).not.toHaveBeenCalled();
  });

  it.each([
    [UPSELL_ERROR_CODES.staleVersion, UPSELL_LOG.adminStale],
    [UPSELL_ERROR_CODES.experimentConflict, UPSELL_LOG.adminExperimentConflict],
    [UPSELL_ERROR_CODES.experimentInvalid, UPSELL_LOG.adminExperimentInvalid],
  ])('%s écrit le journal %s', (code, log) => {
    upsellRepoFailure({ ok: false, code }, context);
    expect(mocks.warn).toHaveBeenCalledWith(log, expect.objectContaining({ route: '/r', resource_id: 'uex_1' }));
  });
});

describe('upsellKeyTakenResponse', () => {
  it('violation de l\'index nommé : 409 ; autre erreur : nul', async () => {
    const violation = Object.assign(new Error('duplicate key value violates unique constraint "upsell_offer_key_uniq"'), { code: '23505' });
    const response = upsellKeyTakenResponse(violation, 'upsell_offer_key_uniq', 'duo');
    expect(response?.status).toBe(409);
    expect(response && (await body(response)).error.code).toBe('upsell_key_taken');
    expect(upsellKeyTakenResponse(violation, 'upsell_experiment_key_uniq', 'duo')).toBeNull();
    expect(upsellKeyTakenResponse(new Error('autre'), 'upsell_offer_key_uniq', 'duo')).toBeNull();
  });
});

describe('guardUpsellRoute', () => {
  it('la garde passe AVANT le contrôle d\'origine : sans droit, 403 de la garde même depuis une autre origine', async () => {
    mocks.requireUpsell.mockRejectedValue(new HttpError('unauthorized', 'Session requise'));
    const request = new Request(`${ORIGIN}/x`, { method: 'POST', headers: { origin: 'https://ailleurs.example' } });
    await expect(guardUpsellRoute(request, 'write', '/x')).rejects.toMatchObject({ code: 'unauthorized' });
    expect(mocks.requireUpsell).toHaveBeenCalledWith('write', '/x');
  });

  it('écriture d\'une autre origine ou sans origine : forbidden ; même origine ou lecture : session rendue', async () => {
    const post = (origin?: string) => new Request(`${ORIGIN}/x`, { method: 'POST', headers: origin ? { origin } : {} });
    await expect(guardUpsellRoute(post('https://ailleurs.example'), 'write', '/x')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(guardUpsellRoute(post(), 'write', '/x')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(guardUpsellRoute(post(ORIGIN), 'write', '/x')).resolves.toBe(SESSION);
    await expect(guardUpsellRoute(new Request(`${ORIGIN}/x`), 'read', '/x')).resolves.toBe(SESSION);
  });
});

describe('lecture et validation du corps', () => {
  const json = (text: string) => new Request(`${ORIGIN}/x`, { method: 'POST', body: text });

  it('readJsonBody : JSON illisible = invalid_input (400)', async () => {
    await expect(readJsonBody(json('{'))).rejects.toMatchObject({ code: 'invalid_input', status: 400 });
    await expect(readJsonBody(json('{"a":1}'))).resolves.toEqual({ a: 1 });
  });

  it('readOptionalJsonBody : corps vide = {}', async () => {
    await expect(readOptionalJsonBody(json(''))).resolves.toEqual({});
    await expect(readOptionalJsonBody(json('{"reason":"x"}'))).resolves.toEqual({ reason: 'x' });
    await expect(readOptionalJsonBody(json('{'))).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('parseInput : refus = UpsellInputError avec les points du schéma', () => {
    const schema = z.object({ n: z.number() }).strict();
    expect(parseInput(schema, { n: 1 })).toEqual({ n: 1 });
    expect(() => parseInput(schema, { n: 'a' })).toThrow(UpsellInputError);
  });

  it('aucun schéma de modification n\'accepte un corps sans champ, ni un champ de précochage (D01)', () => {
    for (const schema of [upsellOfferPatchSchema, upsellSettingsPatchSchema]) {
      expect(schema.safeParse({}).success).toBe(false);
      expect(schema.safeParse({ expectedUpdatedAt: '2026-12-14T08:00:00.000Z' }).success).toBe(false);
      expect(schema.safeParse({ preselected: true }).success).toBe(false);
    }
  });

  it('toExpectedDate', () => {
    expect(toExpectedDate(undefined)).toBeUndefined();
    expect(toExpectedDate('2026-12-14T08:00:00.000Z')?.getTime()).toBe(Date.UTC(2026, 11, 14, 8));
  });
});

describe('upsellRouteError', () => {
  it('403 de la garde : code upsell_forbidden', async () => {
    const error = new HttpError('forbidden', 'upsell_forbidden', { code: 'upsell_forbidden', role: 'viewer', action: 'write' });
    const response = upsellRouteError(error, '/x');
    expect(response.status).toBe(403);
    expect((await body(response)).error.code).toBe('upsell_forbidden');
  });

  it('401, 400 et 403 d\'origine gardent le code du projet', async () => {
    expect((await body(upsellRouteError(new HttpError('unauthorized', 'Session requise'), '/x'))).error.code).toBe('unauthorized');
    expect(upsellRouteError(new HttpError('invalid_input', 'JSON invalide.'), '/x').status).toBe(400);
    const csrf = upsellRouteError(new HttpError('forbidden', 'CSRF check failed: origin_mismatch'), '/x');
    expect(csrf.status).toBe(403);
    expect((await body(csrf)).error.code).toBe('forbidden');
  });

  it('erreur de validation : 422 ; base absente : 503', async () => {
    expect(upsellRouteError(new UpsellInputError([]), '/x').status).toBe(422);
    const zodError = z.object({ a: z.string() }).safeParse({}).error;
    expect(zodError && upsellRouteError(zodError, '/x').status).toBe(422);
    const unavailable = upsellRouteError(new UpsellDbUnavailableError(), '/x');
    expect(unavailable.status).toBe(503);
    expect((await body(unavailable)).error.code).toBe('service_unavailable');
  });

  it('erreur inattendue : 500 sans le message interne ; il part au journal nommé', async () => {
    const secret = 'postgres://utilisateur:motdepasse@hote/base';
    const response = upsellRouteError(new Error(`connexion refusée ${secret}`), '/api/admin/upsell/offers');
    expect(response.status).toBe(500);
    const text = JSON.stringify(await body(response));
    expect(text).not.toContain('motdepasse');
    expect(text).toContain('internal_error');
    expect(mocks.error).toHaveBeenCalledWith(UPSELL_ADMIN_ROUTE_LOG.failed, expect.objectContaining({ route: '/api/admin/upsell/offers' }));
  });
});

describe('audit', () => {
  it('auditUpsell écrit l\'acteur, l\'action, l\'objet', async () => {
    await auditUpsell(SESSION, 'upsell.offer.create', 'upsell_offer', 'uof_1', { key: 'duo' });
    expect(mocks.logAuditEvent).toHaveBeenCalledWith({
      action: 'upsell.offer.create',
      actorId: 'adm_test',
      resourceType: 'upsell_offer',
      resourceId: 'uof_1',
      meta: { key: 'duo' },
    });
  });

  it('changedFields ne garde que les champs changés, avec l\'avant et l\'après', () => {
    const before = { name: 'A', lines: [{ p: 1 }], max: 1 };
    const after = { name: 'B', lines: [{ p: 1 }], max: 2 };
    expect(changedFields(before, after, ['name', 'lines', 'max'])).toEqual({
      name: { before: 'A', after: 'B' },
      max: { before: 1, after: 2 },
    });
  });
});
