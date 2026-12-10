// @vitest-environment node
/**
 * Liens de recette d'une expérience [revue I3] : un lien signé par bras,
 * vérifiable par le serveur ; sans secret, aucun lien ; lecture en échec, nul.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const repo = vi.hoisted(() => ({ getById: vi.fn() }));
vi.mock('../db/repos/experiments', () => ({ upsellExperimentsRepo: repo }));
vi.mock('@/lib/logging/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

import { logger } from '@/lib/logging/logger';

import { verifyUpsellForceToken } from '../force-token';
import { loadRecipeLinks } from './recipe-links';

const EXPERIMENT = 'uex_duolancement00000001';
const ORIGINAL = process.env.PRICE_QUOTE_SECRET;
const FOUND = {
  experiment: { id: EXPERIMENT, key: 'duo-lancement', status: 'draft' },
  arms: [
    { id: 'uar_temoin00000000000001', key: 'temoin', label: 'Témoin', isControl: true },
    { id: 'uar_brasa000000000000001', key: 'a', label: 'Carte', isControl: false },
  ],
};

beforeEach(() => {
  process.env.PRICE_QUOTE_SECRET = 'secret-de-test-pour-les-liens-de-recette-0123';
  repo.getById.mockReset().mockResolvedValue(FOUND);
});

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.PRICE_QUOTE_SECRET;
  else process.env.PRICE_QUOTE_SECRET = ORIGINAL;
});

describe('loadRecipeLinks', () => {
  it('un lien par bras, sur l\'adresse publique de /kit, avec un jeton que le serveur vérifie pour ce bras seulement', async () => {
    const result = await loadRecipeLinks(EXPERIMENT, 'https://exemple.test/');
    expect(result?.unavailable).toBe(false);
    expect(result?.links.map((link) => ({ armKey: link.armKey, armLabel: link.armLabel, isControl: link.isControl }))).toEqual([
      { armKey: 'temoin', armLabel: 'Témoin', isControl: true },
      { armKey: 'a', armLabel: 'Carte', isControl: false },
    ]);
    for (const link of result?.links ?? []) {
      const url = new URL(link.url);
      expect(`${url.origin}${url.pathname}`).toBe('https://exemple.test/kit');
      expect([...url.searchParams.keys()]).toEqual(['upsell', 'k']);
      expect(url.searchParams.get('upsell')).toBe(link.armKey);
      expect(verifyUpsellForceToken({ experimentId: EXPERIMENT, armKey: link.armKey }, url.searchParams.get('k'))).toBe(true);
      const other = link.armKey === 'a' ? 'temoin' : 'a';
      expect(verifyUpsellForceToken({ experimentId: EXPERIMENT, armKey: other }, url.searchParams.get('k'))).toBe(false);
    }
  });

  it('sans secret de signature : aucun lien, « indisponible »', async () => {
    delete process.env.PRICE_QUOTE_SECRET;
    expect(await loadRecipeLinks(EXPERIMENT, 'https://exemple.test')).toEqual({ links: [], unavailable: true });
  });

  it('expérience introuvable : nul ; lecture en échec : nul et journal, aucune exception', async () => {
    repo.getById.mockResolvedValueOnce(null);
    expect(await loadRecipeLinks('uex_inconnue', 'https://exemple.test')).toBeNull();
    repo.getById.mockRejectedValueOnce(new Error('base en panne'));
    expect(await loadRecipeLinks(EXPERIMENT, 'https://exemple.test')).toBeNull();
    expect(logger.error).toHaveBeenCalledTimes(1);
  });
});
