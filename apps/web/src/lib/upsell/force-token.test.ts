// @vitest-environment node
/**
 * Jeton du lien de recette [revue I3] : HMAC de la clé de bras dans son
 * expérience, par le secret des devis ; comparé en temps constant ; sans
 * secret, ni jeton émis ni jeton accepté.
 */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { signPriceQuote } from '@/lib/checkout/price-quote';

import { signUpsellForceToken, UPSELL_FORCE_TOKEN_MAX_LENGTH, UPSELL_FORCE_TOKEN_QUERY_PARAM, upsellRecipeQuery, verifyUpsellForceToken } from './force-token';
import { signUpsellQuote } from './offer-quote';

const SECRET = 'secret-de-test-pour-les-liens-de-recette-0123';
const ORIGINAL = process.env.PRICE_QUOTE_SECRET;
const SCOPE = { experimentId: 'uex_duolancement00000001', armKey: 'a' };

beforeEach(() => {
  process.env.PRICE_QUOTE_SECRET = SECRET;
});

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.PRICE_QUOTE_SECRET;
  else process.env.PRICE_QUOTE_SECRET = ORIGINAL;
});

describe('signUpsellForceToken / verifyUpsellForceToken', () => {
  it('le jeton d\'un bras vérifie pour ce bras, dans cette expérience ; il est stable et tient dans une adresse', () => {
    const token = signUpsellForceToken(SCOPE);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(signUpsellForceToken(SCOPE)).toBe(token);
    expect(verifyUpsellForceToken(SCOPE, token)).toBe(true);
  });

  it('un autre bras, une autre expérience, un autre secret : faux', () => {
    const token = signUpsellForceToken(SCOPE);
    expect(verifyUpsellForceToken({ ...SCOPE, armKey: 'b' }, token)).toBe(false);
    expect(verifyUpsellForceToken({ ...SCOPE, experimentId: 'uex_autre000000000000001' }, token)).toBe(false);
    process.env.PRICE_QUOTE_SECRET = 'un-autre-secret-de-test-0123456789-abcdef';
    expect(verifyUpsellForceToken(SCOPE, token)).toBe(false);
  });

  it('aucun couple (expérience, clé) n\'en imite un autre par simple découpage', () => {
    const a = signUpsellForceToken({ experimentId: 'uex_aaaaaaaa', armKey: 'bc' });
    const b = signUpsellForceToken({ experimentId: 'uex_aaaaaaaab', armKey: 'c' });
    expect(a).not.toBe(b);
  });

  it.each([undefined, null, '', ' ', 42, {}, 'abc', 'A'.repeat(43), 'x'.repeat(UPSELL_FORCE_TOKEN_MAX_LENGTH + 1), '!!!pas-du-base64!!!'])(
    'jeton absent, mal formé ou inventé (%j) : faux, sans exception',
    (token) => {
      expect(verifyUpsellForceToken(SCOPE, token)).toBe(false);
    },
  );

  it('un jeton modifié d\'un seul caractère, tronqué ou allongé : faux', () => {
    const token = signUpsellForceToken(SCOPE) ?? '';
    const flipped = `${token.slice(0, 10)}${token[10] === 'A' ? 'B' : 'A'}${token.slice(11)}`;
    expect(verifyUpsellForceToken(SCOPE, flipped)).toBe(false);
    expect(verifyUpsellForceToken(SCOPE, token.slice(0, -1))).toBe(false);
    expect(verifyUpsellForceToken(SCOPE, `${token}A`)).toBe(false);
  });

  it.each([undefined, '', 'trop-court'])('sans secret utilisable (%j) : aucun jeton émis, aucun accepté', (secret) => {
    const token = signUpsellForceToken(SCOPE) ?? '';
    if (secret === undefined) delete process.env.PRICE_QUOTE_SECRET;
    else process.env.PRICE_QUOTE_SECRET = secret;
    expect(signUpsellForceToken(SCOPE)).toBeNull();
    expect(upsellRecipeQuery(SCOPE)).toBeNull();
    expect(verifyUpsellForceToken(SCOPE, token)).toBe(false);
  });

  it('clé dérivée distincte : ni le secret brut, ni un devis du kit, ni un devis d\'offre ne font un jeton', () => {
    const raw = createHmac('sha256', SECRET).update(`${SCOPE.experimentId.length}:${SCOPE.experimentId}|${SCOPE.armKey.length}:${SCOPE.armKey}`).digest('base64url');
    expect(verifyUpsellForceToken(SCOPE, raw)).toBe(false);
    const kit = signPriceQuote({ sku: 'FEMI-KIT-100', unit: 19900, cur: 'MAD', save: 0, cpn: null, base: 19900, promo: null });
    const offer = signUpsellQuote({ off: 'uof_duomaman000000000001', sku: 'FEMI-KIT-100', unit: 9900, unitc: 5900, qty: 1, cmp: null, cur: 'MAD' });
    for (const quote of [kit, offer]) {
      expect(quote).toBeTypeOf('string');
      expect(verifyUpsellForceToken(SCOPE, quote)).toBe(false);
      expect(verifyUpsellForceToken(SCOPE, String(quote).split('.')[1])).toBe(false);
    }
  });

  it('entrée vide : pas de jeton', () => {
    expect(signUpsellForceToken({ experimentId: '', armKey: 'a' })).toBeNull();
    expect(signUpsellForceToken({ experimentId: 'uex_1', armKey: '' })).toBeNull();
    expect(verifyUpsellForceToken({ experimentId: '', armKey: '' }, 'A'.repeat(43))).toBe(false);
  });
});

describe('upsellRecipeQuery', () => {
  it('rend `upsell=<clé>&k=<jeton>`', () => {
    expect(UPSELL_FORCE_TOKEN_QUERY_PARAM).toBe('k');
    expect(upsellRecipeQuery(SCOPE)).toBe(`upsell=a&k=${signUpsellForceToken(SCOPE)}`);
  });
});

describe('comparaison en temps constant', () => {
  it('le module compare par timingSafeEqual, jamais par égalité de chaînes', () => {
    const source = readFileSync(resolve(__dirname, 'force-token.ts'), 'utf8');
    expect(source).toMatch(/timingSafeEqual\(given, good\)/u);
    // Le jeton attendu n'est jamais comparé par `===` (seul le cas « chaîne vide » l'est).
    expect(source).not.toMatch(/token === good|given === good|=== signUpsellForceToken|base64url'\) ===/u);
  });
});
