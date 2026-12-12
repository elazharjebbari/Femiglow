/**
 * UPS-008 — constructeurs des paramètres `upsell_*`.
 *
 * Chaque constructeur doit produire un objet accepté tel quel par son schéma
 * STRICT de `lib/tracking/schemas.ts` : jamais de clé à `undefined`, jamais de
 * clé hors liste. `upsell_price` est en MAD, pas en centimes.
 */
import { describe, expect, it } from 'vitest';

import { getEventCategory, getEventSchema } from '@/lib/tracking/schemas';
import { UPSELL_ID_PREFIXES, UPSELL_LOCALES, UPSELL_PLACEMENTS as CONTRACT_PLACEMENTS } from '@/lib/upsell/contracts';

import {
  buildUpsellCommonParams,
  buildUpsellDetailsOpenParams,
  buildUpsellSelectParams,
  buildUpsellUnselectParams,
  buildUpsellViewParams,
  UPSELL_EVENT_LIMITS,
  UPSELL_EVENT_LOCALES,
  UPSELL_EVENTS,
  UPSELL_ID_PATTERNS,
  UPSELL_PLACEMENTS,
  type UpsellEventContext,
} from './tracking-events';

const CTX: UpsellEventContext = {
  experimentId: 'uex_k3v9m2c8x1p0q7w4t6za',
  armId: 'uar_b7n4x0s2k9d1f6h3j5lq',
  offerId: 'uof_duo0maman0v1a2b3c4d5',
  presentationId: 'upr_carte0case0v1x2y3z4a',
  placement: 'step2_inline',
  priceCents: 5900,
  locale: 'ar',
};

const COMMON_KEYS = [
  'locale',
  'upsell_arm',
  'upsell_experiment',
  'upsell_offer',
  'upsell_placement',
  'upsell_presentation',
  'upsell_price',
];

function schemaOf(name: string) {
  const schema = getEventSchema(name);
  if (!schema) throw new Error(`schéma absent : ${name}`);
  return schema;
}

function hasUndefinedValue(obj: Record<string, unknown>): boolean {
  return Object.values(obj).some((v) => v === undefined);
}

describe('noms et listes fermées', () => {
  it('les 4 événements portent les noms du référentiel', () => {
    expect(UPSELL_EVENTS).toStrictEqual({
      view: 'upsell_view',
      select: 'upsell_select',
      unselect: 'upsell_unselect',
      detailsOpen: 'upsell_details_open',
    });
  });

  it('emplacements et langues sont les listes des contrats', () => {
    expect([...UPSELL_PLACEMENTS]).toStrictEqual([...CONTRACT_PLACEMENTS]);
    expect([...UPSELL_EVENT_LOCALES]).toStrictEqual([...UPSELL_LOCALES]);
  });

  it('les motifs d\'identifiant portent les préfixes des contrats', () => {
    const suffix = 'k3v9m2c8x1p0q7w4t6za';
    expect(UPSELL_ID_PATTERNS.experiment.test(`${UPSELL_ID_PREFIXES.experiment}${suffix}`)).toBe(true);
    expect(UPSELL_ID_PATTERNS.arm.test(`${UPSELL_ID_PREFIXES.arm}${suffix}`)).toBe(true);
    expect(UPSELL_ID_PATTERNS.offer.test(`${UPSELL_ID_PREFIXES.offer}${suffix}`)).toBe(true);
    expect(UPSELL_ID_PATTERNS.presentation.test(`${UPSELL_ID_PREFIXES.presentation}${suffix}`)).toBe(true);
    // Un identifiant d'un autre type, trop court, ou avec autre chose que a-z0-9 est refusé.
    expect(UPSELL_ID_PATTERNS.arm.test(`${UPSELL_ID_PREFIXES.experiment}${suffix}`)).toBe(false);
    expect(UPSELL_ID_PATTERNS.arm.test('uar_court')).toBe(false);
    expect(UPSELL_ID_PATTERNS.arm.test('uar_AVEC0MAJUSCULES0000')).toBe(false);
    expect(UPSELL_ID_PATTERNS.offer.test('uof_0612345678 Fatima')).toBe(false);
  });

  it('les 4 événements ont un schéma et la catégorie engagement', () => {
    for (const name of Object.values(UPSELL_EVENTS)) {
      expect(getEventSchema(name), name).not.toBeNull();
      expect(getEventCategory(name), name).toBe('engagement');
    }
  });
});

describe('buildUpsellCommonParams', () => {
  it('upsell_price est en MAD, pas en centimes', () => {
    expect(buildUpsellCommonParams(CTX).upsell_price).toBe(59);
    expect(buildUpsellCommonParams({ ...CTX, priceCents: 9900 }).upsell_price).toBe(99);
    expect(buildUpsellCommonParams({ ...CTX, priceCents: 5950 }).upsell_price).toBe(59.5);
  });

  it('rend exactement les 7 paramètres communs du référentiel, sans rien d\'autre', () => {
    const params = buildUpsellCommonParams(CTX);
    expect(params).toStrictEqual({
      upsell_experiment: 'uex_k3v9m2c8x1p0q7w4t6za',
      upsell_arm: 'uar_b7n4x0s2k9d1f6h3j5lq',
      upsell_offer: 'uof_duo0maman0v1a2b3c4d5',
      upsell_presentation: 'upr_carte0case0v1x2y3z4a',
      upsell_placement: 'step2_inline',
      upsell_price: 59,
      locale: 'ar',
    });
    expect(Object.keys(params).sort()).toStrictEqual(COMMON_KEYS);
  });

  it('borne le prix : négatif ou illisible → 0, au-delà du plafond → plafond', () => {
    expect(buildUpsellCommonParams({ ...CTX, priceCents: -100 }).upsell_price).toBe(0);
    expect(buildUpsellCommonParams({ ...CTX, priceCents: Number.NaN }).upsell_price).toBe(0);
    expect(buildUpsellCommonParams({ ...CTX, priceCents: 999_999_999 }).upsell_price).toBe(
      UPSELL_EVENT_LIMITS.maxPriceMad,
    );
  });

  it('ne modifie pas son entrée', () => {
    const frozen = Object.freeze({ ...CTX });
    expect(() => buildUpsellCommonParams(frozen)).not.toThrow();
  });
});

describe('chaque constructeur produit un objet accepté par son schéma strict', () => {
  it('upsell_view — avec et sans durée', () => {
    const sans = buildUpsellViewParams(CTX);
    expect(Object.keys(sans).sort()).toStrictEqual(COMMON_KEYS);
    expect(hasUndefinedValue(sans)).toBe(false);
    expect(schemaOf('upsell_view').safeParse(sans).success).toBe(true);

    const avec = buildUpsellViewParams(CTX, 4200);
    expect(avec.ms_since_step_view).toBe(4200);
    expect(schemaOf('upsell_view').safeParse(avec).success).toBe(true);
  });

  it('upsell_select', () => {
    const params = buildUpsellSelectParams(CTX, 1, 2600);
    expect(params).toMatchObject({ toggle_count: 1, ms_since_view: 2600, upsell_price: 59 });
    expect(schemaOf('upsell_select').safeParse(params).success).toBe(true);
    const sans = buildUpsellSelectParams(CTX, 3);
    expect('ms_since_view' in sans).toBe(false);
    expect(schemaOf('upsell_select').safeParse(sans).success).toBe(true);
  });

  it('upsell_unselect', () => {
    const params = buildUpsellUnselectParams(CTX, 2, 8100);
    expect(params).toMatchObject({ toggle_count: 2, ms_since_select: 8100 });
    expect(schemaOf('upsell_unselect').safeParse(params).success).toBe(true);
    const sans = buildUpsellUnselectParams(CTX, 2);
    expect('ms_since_select' in sans).toBe(false);
    expect(schemaOf('upsell_unselect').safeParse(sans).success).toBe(true);
  });

  it('upsell_details_open — paramètres communs seulement', () => {
    const params = buildUpsellDetailsOpenParams(CTX);
    expect(Object.keys(params).sort()).toStrictEqual(COMMON_KEYS);
    expect(schemaOf('upsell_details_open').safeParse(params).success).toBe(true);
  });

  it('les trois langues et les trois emplacements passent', () => {
    for (const locale of UPSELL_EVENT_LOCALES) {
      for (const placement of UPSELL_PLACEMENTS) {
        const params = buildUpsellViewParams({ ...CTX, locale, placement });
        expect(schemaOf('upsell_view').safeParse(params).success, `${locale}/${placement}`).toBe(true);
      }
    }
  });
});

describe('bornes', () => {
  it('toggle_count : 0 → 1, négatif → 1, 51 → 50, décimal arrondi, illisible → 1', () => {
    expect(buildUpsellSelectParams(CTX, 0).toggle_count).toBe(1);
    expect(buildUpsellSelectParams(CTX, -4).toggle_count).toBe(1);
    expect(buildUpsellSelectParams(CTX, 51).toggle_count).toBe(50);
    expect(buildUpsellUnselectParams(CTX, 2.4).toggle_count).toBe(2);
    expect(buildUpsellUnselectParams(CTX, Number.NaN).toggle_count).toBe(1);
    for (const n of [0, -4, 51, 2.4, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(schemaOf('upsell_select').safeParse(buildUpsellSelectParams(CTX, n)).success, String(n)).toBe(true);
    }
  });

  it('durée négative → 0 ; au-delà d\'une heure → plafond ; décimale arrondie', () => {
    expect(buildUpsellViewParams(CTX, -50).ms_since_step_view).toBe(0);
    expect(buildUpsellSelectParams(CTX, 1, 9_999_999).ms_since_view).toBe(UPSELL_EVENT_LIMITS.maxMs);
    expect(buildUpsellUnselectParams(CTX, 2, 1200.6).ms_since_select).toBe(1201);
  });

  it('durée absente ou illisible → clé absente (jamais undefined)', () => {
    for (const ms of [undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
      const view = buildUpsellViewParams(CTX, ms);
      expect('ms_since_step_view' in view).toBe(false);
      const select = buildUpsellSelectParams(CTX, 1, ms);
      expect('ms_since_view' in select).toBe(false);
      const unselect = buildUpsellUnselectParams(CTX, 2, ms);
      expect('ms_since_select' in unselect).toBe(false);
      expect(hasUndefinedValue(view) || hasUndefinedValue(select) || hasUndefinedValue(unselect)).toBe(false);
    }
  });
});
