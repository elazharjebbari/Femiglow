// @vitest-environment node
/**
 * UPS-042 — textes de l'atelier et client d'API.
 *   - chaque clé de `05-back-office/textes-interface.csv` existe dans
 *     `texts.ts`, avec le même texte ; aucune clé en trop ;
 *   - `api.ts` rend le code d'erreur du serveur, pas un message générique.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { UPSELL_ERROR_CODES } from '@/lib/upsell/contracts';

import { isUpsellApiError, upsellApi, UPSELL_API_CLIENT_CODES, UpsellApiError } from './api';
import {
  isUpsellTextKey,
  UPSELL_ADMIN_TEXTS,
  UPSELL_ERROR_TEXT_KEYS,
  upsellErrorTextKey,
  upsellText,
  upsellTextVariables,
  type UpsellTextKey,
} from './texts';

const CSV_FILE = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../../../docs/upsell-duo/05-back-office/textes-interface.csv',
);

/** Lecteur CSV minimal : champs entre guillemets, guillemet doublé, pas de saut de ligne dans un champ. */
function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      fields.push(field);
      field = '';
    } else field += char;
  }
  fields.push(field);
  return fields;
}

function loadCsv(): Array<{ cle: string; ecran: string; texte: string }> {
  const [header, ...lines] = readFileSync(CSV_FILE, 'utf8')
    .split(/\r?\n/u)
    .filter((line) => line.trim() !== '');
  expect(header).toBe('cle,ecran,texte');
  return lines.map((line) => {
    const fields = parseCsvLine(line);
    expect(fields, line).toHaveLength(3);
    const [cle = '', ecran = '', texte = ''] = fields;
    return { cle, ecran, texte };
  });
}

describe('texts.ts — fidèle à textes-interface.csv', () => {
  const rows = loadCsv();
  const keys = Object.keys(UPSELL_ADMIN_TEXTS);

  it('le CSV a 448 lignes, toutes distinctes', () => {
    expect(rows).toHaveLength(448);
    expect(new Set(rows.map((row) => row.cle)).size).toBe(rows.length);
  });

  it('chaque clé du CSV existe, avec le même texte', () => {
    const missing = rows.filter((row) => !isUpsellTextKey(row.cle)).map((row) => row.cle);
    expect(missing).toEqual([]);
    const different = rows.filter((row) => isUpsellTextKey(row.cle) && UPSELL_ADMIN_TEXTS[row.cle] !== row.texte).map((row) => row.cle);
    expect(different).toEqual([]);
  });

  it('aucune clé en trop', () => {
    const known = new Set(rows.map((row) => row.cle));
    expect(keys.filter((key) => !known.has(key))).toEqual([]);
    expect(keys).toHaveLength(rows.length);
  });

  it('la devise est « MAD », jamais « DH » (AR29)', () => {
    expect(UPSELL_ADMIN_TEXTS['upsell.commun.devise']).toBe('MAD');
    const withDh = keys.filter((key) => /\bDH\b|\bDhs?\b/u.test(UPSELL_ADMIN_TEXTS[key as UpsellTextKey]));
    expect(withDh).toEqual([]);
  });

  it('aucun texte vide', () => {
    expect(keys.filter((key) => UPSELL_ADMIN_TEXTS[key as UpsellTextKey].trim() === '')).toEqual([]);
  });
});

describe('upsellText', () => {
  it('rend le texte tel quel sans variable', () => {
    expect(upsellText('upsell.commun.action.enregistrer')).toBe('Enregistrer');
  });

  it('remplace les variables', () => {
    expect(upsellText('upsell.vue.tuile.sur', { n: 47, total: 412 })).toBe('47 sur 412');
    expect(upsellTextVariables('upsell.vue.tuile.sur')).toEqual(['n', 'total']);
  });

  it('laisse visible une variable sans valeur', () => {
    expect(upsellText('upsell.vue.tuile.sur', { n: 47 })).toBe('47 sur {total}');
  });

  it('une valeur qui contient des accolades n\'est pas réinterprétée', () => {
    expect(upsellText('upsell.vue.tuile.sur', { n: '{total}', total: 3 })).toBe('{total} sur 3');
  });
});

describe('textes des codes d\'erreur', () => {
  it('chaque clé visée existe', () => {
    for (const key of Object.values(UPSELL_ERROR_TEXT_KEYS)) expect(isUpsellTextKey(key)).toBe(true);
  });

  it('les codes communs ont un texte ; les autres sont laissés à l\'écran', () => {
    expect(upsellErrorTextKey(UPSELL_ERROR_CODES.forbidden)).toBe('upsell.commun.erreur.droit');
    expect(upsellErrorTextKey(UPSELL_ERROR_CODES.staleVersion)).toBe('upsell.commun.erreur.modifie_ailleurs');
    expect(upsellErrorTextKey(UPSELL_ERROR_CODES.notFound)).toBe('upsell.commun.erreur.introuvable');
    expect(upsellErrorTextKey(UPSELL_ERROR_CODES.contentLintFailed)).toBeNull();
    expect(upsellErrorTextKey('inconnu')).toBeNull();
  });
});

describe('api.ts — le code d\'erreur du serveur', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const respond = (status: number, body: unknown) =>
    vi.fn(async (_url: string, _init?: RequestInit) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

  it('409 upsell_stale_version : code, statut et détails du serveur', async () => {
    vi.stubGlobal(
      'fetch',
      respond(409, { error: { code: 'upsell_stale_version', message: 'Modifié ailleurs.', details: { updatedAt: '2026-12-14T08:00:00.000Z' } } }),
    );
    const error = await upsellApi.offers.update('uof_x', { name: 'A' }).catch((e: unknown) => e);
    expect(isUpsellApiError(error)).toBe(true);
    expect(error).toMatchObject({ code: 'upsell_stale_version', status: 409, message: 'Modifié ailleurs.', details: { updatedAt: '2026-12-14T08:00:00.000Z' } });
  });

  it.each([
    [401, 'unauthorized'],
    [403, 'upsell_forbidden'],
    [404, 'upsell_not_found'],
    [409, 'upsell_key_taken'],
    [422, 'upsell_content_lint_failed'],
  ])('%i %s est rendu tel quel', async (status, code) => {
    vi.stubGlobal('fetch', respond(status, { error: { code, message: code } }));
    await expect(upsellApi.settings.get()).rejects.toMatchObject({ code, status });
  });

  it('réponse en erreur illisible : code du client, statut gardé', async () => {
    vi.stubGlobal('fetch', respond(502, '<html>'));
    await expect(upsellApi.settings.get()).rejects.toMatchObject({ code: UPSELL_API_CLIENT_CODES.unreadable, status: 502 });
  });

  it('appel sans réponse : network_error, statut 0', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    const error = await upsellApi.settings.get().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UpsellApiError);
    expect(error).toMatchObject({ code: UPSELL_API_CLIENT_CODES.network, status: 0 });
  });

  it('succès : rend le corps ; méthode, chemin, corps et cookie de session envoyés', async () => {
    const fetchMock = respond(200, { settings: { enabled: false }, serverSwitch: 'on' });
    vi.stubGlobal('fetch', fetchMock);
    await expect(upsellApi.settings.update({ enabled: false })).resolves.toMatchObject({ serverSwitch: 'on' });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/admin/upsell/settings',
      expect.objectContaining({ method: 'PATCH', credentials: 'include', body: JSON.stringify({ enabled: false }) }),
    );
  });

  it('les paramètres vides ne partent pas dans l\'URL ; l\'identifiant est encodé', async () => {
    const fetchMock = respond(200, {});
    vi.stubGlobal('fetch', fetchMock);
    await upsellApi.stats({ experiment: 'uex_1', locale: 'ar', device: undefined });
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/admin/upsell/stats?experiment=uex_1&locale=ar');
    await upsellApi.experiments.act('uex/1', 'declare-winner', { armId: 'uar_a' });
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/admin/upsell/experiments/uex%2F1/declare-winner');
  });
});
