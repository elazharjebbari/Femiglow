// @vitest-environment node
/**
 * UPS-011 — garde `requireUpsell` et ressource de droits `upsell`.
 * Critères : docs/upsell-duo/13-execution-agentique/taches.yaml (UPS-011),
 * docs/upsell-duo/05-back-office/roles.md §2, §4, §7, §8.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { navDefault, rbacDefault } from '@/lib/admin-config/defaults';
import { RBAC_ACTIONS, RBAC_RESOURCES, rbacSchema } from '@/lib/admin-config/schemas';
import type { RbacAction, RbacConfig } from '@/lib/admin-config/types';
import type { AdminSession } from '@/lib/auth/session';
import { HttpError } from '@/lib/errors/http-error';

const mocks = vi.hoisted(() => ({
  getAdminSession: vi.fn(),
  getAdminRole: vi.fn(),
  getSection: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));

vi.mock('@/lib/auth/require-admin', () => ({ getAdminSession: mocks.getAdminSession }));
vi.mock('@/lib/legal/permissions', () => ({ getAdminRole: mocks.getAdminRole }));
vi.mock('@/lib/admin-config/resolve', () => ({ getSection: mocks.getSection }));
vi.mock('@/lib/logging/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: mocks.warn, error: mocks.error },
}));

import {
  UPSELL_ADMIN_GUARD_LOG,
  UPSELL_ERROR_CODES,
  UPSELL_ERROR_HTTP_STATUS,
  UPSELL_LOG,
} from '@/lib/upsell/contracts';

import * as guard from './guard';
import { canUpsell, requireUpsell } from './guard';

const SESSION: AdminSession = {
  adminId: 'adm_test',
  email: 'test@example.invalid',
  issuedAt: 0,
  expiresAt: 1,
};

const ROLES = ['superadmin', 'admin', 'editor', 'viewer'] as const;
type RoleKey = (typeof ROLES)[number];

/** Droits attendus par défaut (roles.md §2). */
const EXPECTED: Record<RoleKey, readonly RbacAction[]> = {
  superadmin: ['read', 'write', 'publish', 'delete'],
  admin: ['read', 'write', 'publish'],
  editor: ['read', 'write'],
  viewer: ['read'],
};

function serve(role: string, config: RbacConfig) {
  mocks.getAdminSession.mockResolvedValue(SESSION);
  mocks.getAdminRole.mockResolvedValue(role);
  mocks.getSection.mockResolvedValue({ section: 'rbac', payload: config, meta: {} });
}

/** Matrice telle qu'enregistrée avant l'upsell : aucune clé `upsell`. */
function legacyStoredPayload(): unknown {
  const matrix: Record<string, Record<string, RbacAction[]>> = {};
  for (const [role, resources] of Object.entries(rbacDefault.matrix)) {
    const { upsell: _upsell, ...rest } = resources;
    matrix[role] = rest;
  }
  return { matrix };
}

async function refusal(promise: Promise<unknown>): Promise<HttpError> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(HttpError);
  return err as HttpError;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ressource upsell — valeurs par défaut', () => {
  it('est déclarée dans la liste des ressources', () => {
    expect(RBAC_RESOURCES).toContain('upsell');
  });

  it.each(ROLES)('%s a exactement les actions prévues', (role) => {
    expect(rbacDefault.matrix[role]?.upsell).toEqual(EXPECTED[role]);
  });

  it('la matrice par défaut passe le schéma sans être modifiée', () => {
    const parsed = rbacSchema.safeParse(rbacDefault);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data).toEqual(rbacDefault);
  });

  it("une seule entrée de menu « Upsell », vers l'atelier (ajoutée au lot 3, UPS-048)", () => {
    const entries = navDefault.items.filter((i) => i.key === 'upsell' || i.href.startsWith('/admin/upsell'));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ key: 'upsell', href: '/admin/upsell' });
  });
});

describe('requireUpsell — chaque rôle × chaque action (matrice par défaut)', () => {
  const cases = ROLES.flatMap((role) =>
    RBAC_ACTIONS.map((action) => ({ role, action, allowed: EXPECTED[role].includes(action) })),
  );

  it.each(cases)('$role · $action → autorisé : $allowed', async ({ role, action, allowed }) => {
    serve(role, rbacDefault);
    if (allowed) {
      await expect(requireUpsell(action)).resolves.toBe(SESSION);
      expect(mocks.warn).not.toHaveBeenCalled();
      return;
    }
    const err = await refusal(requireUpsell(action, '/api/admin/upsell/offers'));
    expect(err.status).toBe(403);
    expect(err.code).toBe('forbidden');
    expect(err.message).toBe(UPSELL_ERROR_CODES.forbidden);
    expect(err.details).toEqual({ code: 'upsell_forbidden', role, action });
    expect(mocks.warn).toHaveBeenCalledWith(UPSELL_LOG.adminForbidden, {
      role,
      action,
      route: '/api/admin/upsell/offers',
    });
  });
});

describe('requireUpsell — session', () => {
  it('sans session : 401, sans lire ni le rôle ni la matrice', async () => {
    mocks.getAdminSession.mockResolvedValue(null);
    const err = await refusal(requireUpsell('read'));
    expect(err.status).toBe(401);
    expect(err.code).toBe('unauthorized');
    expect(mocks.getAdminRole).not.toHaveBeenCalled();
    expect(mocks.getSection).not.toHaveBeenCalled();
  });
});

describe('matrice enregistrée sans la clé upsell', () => {
  it('reste valide : superadmin complété, les autres rôles sans aucun droit', () => {
    const parsed = rbacSchema.safeParse(legacyStoredPayload());
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.matrix.superadmin?.upsell).toEqual(EXPECTED.superadmin);
    for (const role of ['admin', 'editor', 'viewer'] as const) {
      expect(parsed.data.matrix[role]?.upsell).toEqual([]);
      // les autres ressources ne bougent pas
      expect(parsed.data.matrix[role]?.coupons).toEqual(rbacDefault.matrix[role]?.coupons);
    }
  });

  it.each(RBAC_ACTIONS)('superadmin passe (%s)', async (action) => {
    const parsed = rbacSchema.parse(legacyStoredPayload());
    serve('superadmin', parsed);
    await expect(requireUpsell(action)).resolves.toBe(SESSION);
  });

  const others = (['admin', 'editor', 'viewer'] as const).flatMap((role) =>
    RBAC_ACTIONS.map((action) => ({ role, action })),
  );

  it.each(others)('$role reçoit 403 ($action) — matrice validée', async ({ role, action }) => {
    serve(role, rbacSchema.parse(legacyStoredPayload()));
    const err = await refusal(requireUpsell(action));
    expect(err.status).toBe(403);
    expect(err.message).toBe('upsell_forbidden');
  });

  it.each(others)('$role reçoit 403 ($action) — matrice brute', async ({ role, action }) => {
    serve(role, legacyStoredPayload() as RbacConfig);
    const err = await refusal(requireUpsell(action));
    expect(err.status).toBe(403);
  });

  it('un superadmin sans aucune action reste refusé par le schéma', () => {
    const payload = legacyStoredPayload() as { matrix: Record<string, Record<string, unknown>> };
    payload.matrix.superadmin = { ...payload.matrix.superadmin, upsell: ['read'] };
    expect(rbacSchema.safeParse(payload).success).toBe(false);
  });
});

describe('requireUpsell — matrice enregistrée modifiée ou illisible', () => {
  it('suit la matrice enregistrée, pas les valeurs par défaut', async () => {
    const custom: RbacConfig = JSON.parse(JSON.stringify(rbacDefault));
    custom.matrix.admin!.upsell = ['read'];
    custom.matrix.viewer!.upsell = ['read', 'write'];

    serve('admin', custom);
    expect((await refusal(requireUpsell('publish'))).status).toBe(403);

    serve('viewer', custom);
    await expect(requireUpsell('write')).resolves.toBe(SESSION);
  });

  it('rôle absent de la matrice : 403', async () => {
    serve('stagiaire', rbacDefault);
    expect((await refusal(requireUpsell('read'))).status).toBe(403);
  });

  it('matrice illisible : 403 pour admin, journal nommé ; superadmin passe', async () => {
    mocks.getAdminSession.mockResolvedValue(SESSION);
    mocks.getSection.mockRejectedValue(new Error('base injoignable'));

    mocks.getAdminRole.mockResolvedValue('admin');
    expect((await refusal(requireUpsell('read'))).status).toBe(403);
    expect(mocks.error).toHaveBeenCalledWith(
      'upsell.admin.rbac_unreadable',
      expect.objectContaining({ role: 'admin' }),
    );

    mocks.getAdminRole.mockResolvedValue('superadmin');
    await expect(requireUpsell('delete')).resolves.toBe(SESSION);
  });

  it("le journal d'un refus ne porte ni adresse électronique ni identifiant de session", async () => {
    serve('viewer', rbacDefault);
    await refusal(requireUpsell('write'));
    expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain(SESSION.email);
    expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain(SESSION.adminId);
  });
});

// Décision CO-07 : la garde lit ses noms dans contracts.ts, sans constante locale.
describe('requireUpsell — rebranchée sur contracts.ts [CO-07]', () => {
  it('ne porte plus de constante locale : seules la garde et la lecture des droits (CO-33) sont exportées', () => {
    expect(Object.keys(guard)).toEqual(['canUpsell', 'requireUpsell']);
  });

  it("le source n'écrit ni le code d'erreur ni un nom de journal en chaîne libre", async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const source = readFileSync(resolve(__dirname, 'guard.ts'), 'utf8');
    const code = source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^\s*\/\/.*$/gmu, '');
    expect(code).not.toMatch(/['"`]upsell[._]/u);
    expect(code).toContain("from '@/lib/upsell/contracts'");
  });

  it('refus : code et statut de contracts.ts, journal upsell.admin.forbidden', async () => {
    serve('viewer', rbacDefault);
    const err = await refusal(requireUpsell('delete', '/api/admin/upsell/offers/x'));
    expect(err.message).toBe(UPSELL_ERROR_CODES.forbidden);
    expect(err.status).toBe(UPSELL_ERROR_HTTP_STATUS[UPSELL_ERROR_CODES.forbidden]);
    expect(err.details).toMatchObject({ code: UPSELL_ERROR_CODES.forbidden });
    expect(mocks.warn).toHaveBeenCalledTimes(1);
    expect(mocks.warn.mock.calls[0]?.[0]).toBe('upsell.admin.forbidden');
    expect(UPSELL_LOG.adminForbidden).toBe('upsell.admin.forbidden');
  });

  it('matrice illisible : le journal upsell.admin.rbac_unreadable est gardé', async () => {
    mocks.getAdminSession.mockResolvedValue(SESSION);
    mocks.getAdminRole.mockResolvedValue('editor');
    mocks.getSection.mockRejectedValue(new Error('base injoignable'));
    await refusal(requireUpsell('read'));
    expect(UPSELL_ADMIN_GUARD_LOG.rbacUnreadable).toBe('upsell.admin.rbac_unreadable');
    expect(mocks.error).toHaveBeenCalledWith(UPSELL_ADMIN_GUARD_LOG.rbacUnreadable, {
      role: 'editor',
      message: 'base injoignable',
    });
  });
});

// Décision CO-33 : lecture des droits pour l'affichage, sans journal de refus.
describe('canUpsell — lecture des droits sans journal [CO-33]', () => {
  const cases = ROLES.flatMap((role) =>
    RBAC_ACTIONS.map((action) => ({ role, action, allowed: EXPECTED[role].includes(action) })),
  );

  it.each(cases)('$role · $action → $allowed, sans lever ni journaliser', async ({ role, action, allowed }) => {
    serve(role, rbacDefault);
    await expect(canUpsell(action)).resolves.toBe(allowed);
    expect(mocks.warn).not.toHaveBeenCalled();
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it.each(cases)('$role · $action : même verdict que requireUpsell', async ({ role, action }) => {
    serve(role, rbacDefault);
    const guarded = await requireUpsell(action).then(
      () => true,
      () => false,
    );
    expect(await canUpsell(action)).toBe(guarded);
  });

  it('sans session : faux, sans lire ni le rôle ni la matrice, sans journal', async () => {
    mocks.getAdminSession.mockResolvedValue(null);
    await expect(canUpsell('read')).resolves.toBe(false);
    expect(mocks.getAdminRole).not.toHaveBeenCalled();
    expect(mocks.getSection).not.toHaveBeenCalled();
    expect(mocks.warn).not.toHaveBeenCalled();
  });

  it('superadmin : vrai sans lire la matrice', async () => {
    serve('superadmin', rbacDefault);
    await expect(canUpsell('delete')).resolves.toBe(true);
    expect(mocks.getSection).not.toHaveBeenCalled();
  });

  it('suit la matrice enregistrée, pas les valeurs par défaut', async () => {
    const custom: RbacConfig = JSON.parse(JSON.stringify(rbacDefault));
    custom.matrix.admin!.upsell = ['read'];
    custom.matrix.viewer!.upsell = ['read', 'write'];

    serve('admin', custom);
    await expect(canUpsell('publish')).resolves.toBe(false);
    serve('viewer', custom);
    await expect(canUpsell('write')).resolves.toBe(true);
    expect(mocks.warn).not.toHaveBeenCalled();
  });

  it('matrice sans la clé upsell, rôle absent de la matrice : faux', async () => {
    serve('editor', legacyStoredPayload() as RbacConfig);
    await expect(canUpsell('read')).resolves.toBe(false);
    serve('stagiaire', rbacDefault);
    await expect(canUpsell('read')).resolves.toBe(false);
    expect(mocks.warn).not.toHaveBeenCalled();
  });

  it('matrice illisible : faux, la panne garde son journal, aucun journal de refus ; superadmin reste vrai', async () => {
    mocks.getAdminSession.mockResolvedValue(SESSION);
    mocks.getSection.mockRejectedValue(new Error('base injoignable'));

    mocks.getAdminRole.mockResolvedValue('editor');
    await expect(canUpsell('read')).resolves.toBe(false);
    expect(mocks.error).toHaveBeenCalledWith(UPSELL_ADMIN_GUARD_LOG.rbacUnreadable, {
      role: 'editor',
      message: 'base injoignable',
    });
    expect(mocks.warn).not.toHaveBeenCalled();

    mocks.getAdminRole.mockResolvedValue('superadmin');
    await expect(canUpsell('publish')).resolves.toBe(true);
  });
});
