/**
 * [revue I3] Détail d'une expérience : les liens de recette ne sont signés et
 * affichés que pour un compte qui a le droit `upsell: write`.
 */
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  rights: [] as string[],
  loadRecipeLinks: vi.fn(),
  recipeProps: null as Record<string, unknown> | null,
}));

vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: async () => ({ email: 'admin@example.test', adminId: 'adm_1' }) }));
vi.mock('@/lib/upsell/admin/guard', () => ({ canUpsell: async (action: string) => state.rights.includes(action) }));
vi.mock('@/lib/upsell/admin/recipe-links', () => ({ loadRecipeLinks: state.loadRecipeLinks }));
vi.mock('@/lib/upsell/db/repos/experiments', () => ({ upsellExperimentsRepo: { getById: async () => null } }));
vi.mock('@/lib/upsell/experiment/readings', () => ({ loadExperimentEngine: async () => null }));
vi.mock('@/lib/logging/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock('@/components/admin/upsell/ExperimentDetail', () => ({
  ExperimentDetail: (props: Record<string, unknown>): ReactNode => {
    state.recipeProps = (props.recipeLinks as Record<string, unknown> | null | undefined) ?? null;
    return null;
  },
}));

import AdminUpsellExperimentPage from '../experiments/[id]/page';

const LINKS = { links: [{ armKey: 'a', armLabel: 'Carte', isControl: false, url: 'https://exemple.test/kit?upsell=a&k=jeton' }], unavailable: false };

beforeEach(() => {
  state.rights = [];
  state.recipeProps = null;
  state.loadRecipeLinks.mockReset().mockResolvedValue(LINKS);
});

const renderPage = async () => renderToStaticMarkup(await AdminUpsellExperimentPage({ params: { id: 'uex_duolancement00000001' } }));

describe('/admin/upsell/experiments/[id] — liens de recette', () => {
  it('droit write : les liens sont signés pour cette expérience et passés au composant', async () => {
    state.rights = ['read', 'write'];
    await renderPage();
    expect(state.loadRecipeLinks).toHaveBeenCalledTimes(1);
    expect(state.loadRecipeLinks).toHaveBeenCalledWith('uex_duolancement00000001');
    expect(state.recipeProps).toEqual({ links: LINKS.links, unavailable: false });
  });

  it.each([[['read']], [['read', 'publish', 'delete']]])('sans le droit write (%j) : aucun lien n\'est signé ni rendu', async (rights) => {
    state.rights = rights;
    await renderPage();
    expect(state.loadRecipeLinks).not.toHaveBeenCalled();
    expect(state.recipeProps).toBeNull();
  });

  it('sans le droit read : redirection, rien n\'est signé', async () => {
    state.rights = ['write'];
    await expect(renderPage()).rejects.toThrow('REDIRECT /admin');
    expect(state.loadRecipeLinks).not.toHaveBeenCalled();
  });

  it('liens illisibles (nul) : la page s\'affiche sans eux', async () => {
    state.rights = ['read', 'write'];
    state.loadRecipeLinks.mockResolvedValue(null);
    await expect(renderPage()).resolves.toBeTypeOf('string');
    expect(state.recipeProps).toBeNull();
  });
});
