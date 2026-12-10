/**
 * UPS-008 — schémas des événements de l'upsell « 2e kit » (docs/upsell-duo/08-suivi-analytique).
 *
 *   - les 4 événements `upsell_*` ont un schéma STRICT (identifiants et nombres) ;
 *   - `purchase` accepte 3 clés facultatives, et passe toujours sans elles ;
 *   - `address_completed`, `address_step_view` et `address_step_abandon` gardent
 *     leur schéma strict à l'identique : aucune clé d'upsell n'y entre (un
 *     serveur ancien rejetterait l'événement entier).
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { buildPurchaseEvent, type WizardContext } from '@/lib/tracking/checkout-events';
import { getEventSchema } from '@/lib/tracking/schemas';

function schemaOf(name: string): z.ZodTypeAny {
  const schema = getEventSchema(name);
  if (!schema) throw new Error(`schéma absent : ${name}`);
  return schema;
}

/** Clés déclarées d'un schéma objet, triées. */
function keysOf(name: string): string[] {
  const schema = schemaOf(name);
  if (!(schema instanceof z.ZodObject)) throw new Error(`${name} n'est pas un objet`);
  return Object.keys(schema.shape).sort();
}

function unknownKeysOf(name: string): string {
  const schema = schemaOf(name);
  if (!(schema instanceof z.ZodObject)) throw new Error(`${name} n'est pas un objet`);
  return schema._def.unknownKeys;
}

const COMMON = {
  upsell_experiment: 'uex_k3v9m2c8x1p0q7w4t6za',
  upsell_arm: 'uar_b7n4x0s2k9d1f6h3j5lq',
  upsell_offer: 'uof_duo0maman0v1a2b3c4d5',
  upsell_presentation: 'upr_carte0case0v1x2y3z4a',
  upsell_placement: 'step2_inline',
  upsell_price: 59,
  locale: 'fr',
} as const;

const COMMON_KEYS = Object.keys(COMMON).sort();

const VALID: Record<string, Record<string, unknown>> = {
  upsell_view: { ...COMMON, ms_since_step_view: 4200 },
  upsell_select: { ...COMMON, toggle_count: 1, ms_since_view: 2600 },
  upsell_unselect: { ...COMMON, toggle_count: 2, ms_since_select: 8100 },
  upsell_details_open: { ...COMMON },
};

describe('schémas upsell_* (stricts)', () => {
  it('chaque événement accepte l\'exemple de evenements.csv', () => {
    for (const [name, params] of Object.entries(VALID)) {
      expect(schemaOf(name).safeParse(params).success, name).toBe(true);
    }
  });

  it('les clés déclarées sont celles du référentiel, rien de plus', () => {
    expect(keysOf('upsell_view')).toStrictEqual([...COMMON_KEYS, 'ms_since_step_view'].sort());
    expect(keysOf('upsell_select')).toStrictEqual([...COMMON_KEYS, 'ms_since_view', 'toggle_count'].sort());
    expect(keysOf('upsell_unselect')).toStrictEqual([...COMMON_KEYS, 'ms_since_select', 'toggle_count'].sort());
    expect(keysOf('upsell_details_open')).toStrictEqual(COMMON_KEYS);
    for (const name of Object.keys(VALID)) {
      expect(unknownKeysOf(name), name).toBe('strict');
    }
  });

  it('une clé en trop est refusée (texte, donnée personnelle, clé d\'un autre événement)', () => {
    for (const [name, params] of Object.entries(VALID)) {
      const schema = schemaOf(name);
      expect(schema.safeParse({ ...params, phone: '0612345678' }).success, name).toBe(false);
      expect(schema.safeParse({ ...params, titre: 'Un 2e kit' }).success, name).toBe(false);
      expect(schema.safeParse({ ...params, value: 59 }).success, name).toBe(false);
    }
    expect(schemaOf('upsell_view').safeParse({ ...VALID.upsell_view, toggle_count: 1 }).success).toBe(false);
    expect(schemaOf('upsell_details_open').safeParse({ ...COMMON, ms_since_view: 10 }).success).toBe(false);
  });

  it('chaque paramètre commun est obligatoire', () => {
    for (const [name, params] of Object.entries(VALID)) {
      for (const key of COMMON_KEYS) {
        const { [key]: _omit, ...missing } = params;
        expect(schemaOf(name).safeParse(missing).success, `${name} sans ${key}`).toBe(false);
      }
    }
    const { toggle_count: _t, ...sansRang } = VALID.upsell_select!;
    expect(schemaOf('upsell_select').safeParse(sansRang).success).toBe(false);
    expect(schemaOf('upsell_unselect').safeParse(sansRang).success).toBe(false);
  });

  it('les durées sont facultatives', () => {
    expect(schemaOf('upsell_view').safeParse(COMMON).success).toBe(true);
    expect(schemaOf('upsell_select').safeParse({ ...COMMON, toggle_count: 1 }).success).toBe(true);
    expect(schemaOf('upsell_unselect').safeParse({ ...COMMON, toggle_count: 2 }).success).toBe(true);
  });

  it('identifiants : préfixe et forme imposés', () => {
    const schema = schemaOf('upsell_view');
    expect(schema.safeParse({ ...COMMON, upsell_experiment: 'uar_b7n4x0s2k9d1f6h3j5lq' }).success).toBe(false);
    expect(schema.safeParse({ ...COMMON, upsell_arm: 'temoin' }).success).toBe(false);
    expect(schema.safeParse({ ...COMMON, upsell_offer: 'uof_Kit Duo' }).success).toBe(false);
    expect(schema.safeParse({ ...COMMON, upsell_presentation: 'upr_x' }).success).toBe(false);
  });

  it('upsell_price est un nombre en MAD, de 0 à 100000', () => {
    const schema = schemaOf('upsell_select');
    const base = { ...COMMON, toggle_count: 1 };
    for (const ok of [0, 59, 99, 59.5, 100_000]) {
      expect(schema.safeParse({ ...base, upsell_price: ok }).success, String(ok)).toBe(true);
    }
    for (const bad of [-1, 100_001, Number.POSITIVE_INFINITY, Number.NaN, '59', null]) {
      expect(schema.safeParse({ ...base, upsell_price: bad }).success, String(bad)).toBe(false);
    }
  });

  it('emplacement, langue, rang et durées hors liste ou hors bornes sont refusés', () => {
    const select = schemaOf('upsell_select');
    const base = { ...COMMON, toggle_count: 1 };
    expect(select.safeParse({ ...base, upsell_placement: 'popup' }).success).toBe(false);
    expect(select.safeParse({ ...base, locale: 'de' }).success).toBe(false);
    for (const n of [0, 51, 1.5, '1']) {
      expect(select.safeParse({ ...base, toggle_count: n }).success, `toggle_count=${String(n)}`).toBe(false);
    }
    for (const ms of [-1, 3_600_001, 10.5]) {
      expect(select.safeParse({ ...base, ms_since_view: ms }).success, `ms=${ms}`).toBe(false);
    }
    for (const locale of ['fr', 'ar', 'en']) {
      expect(select.safeParse({ ...base, locale }).success, locale).toBe(true);
    }
  });
});

describe('purchase — 3 clés facultatives', () => {
  const schema = schemaOf('purchase');
  const base = {
    transaction_id: 'o_exemple0000000000002',
    currency: 'MAD',
    value: 193,
    items: [
      { item_id: 'FEMI-KIT-100', item_name: 'Pack FemiGlow', price: 99, quantity: 1 },
      { item_id: 'FEMI-KIT-100', item_name: 'Kit duo', item_variant: 'upsell', price: 59, quantity: 1 },
    ],
  };

  it('sans clé d\'upsell : passe, et l\'objet analysé n\'en gagne aucune', () => {
    const parsed = schema.parse(base) as Record<string, unknown>;
    expect(parsed).toStrictEqual(base);
    for (const key of ['upsell_selected', 'upsell_value', 'upsell_arm']) {
      expect(key in parsed, key).toBe(false);
    }
  });

  it('accepte les 3 clés, témoin compris (upsell_selected: false, upsell_value: 0)', () => {
    expect(
      schema.safeParse({ ...base, upsell_selected: true, upsell_value: 59, upsell_arm: 'uar_b7n4x0s2k9d1f6h3j5lq' }).success,
    ).toBe(true);
    expect(
      schema.safeParse({ ...base, upsell_selected: false, upsell_value: 0, upsell_arm: 'uar_temoin0000000000001' }).success,
    ).toBe(true);
  });

  it('contrôle leur type : upsell_arm mal formé, upsell_value négatif ou en chaîne, upsell_selected non booléen', () => {
    expect(schema.safeParse({ ...base, upsell_arm: 'bras-a' }).success).toBe(false);
    expect(schema.safeParse({ ...base, upsell_arm: 'uex_k3v9m2c8x1p0q7w4t6za' }).success).toBe(false);
    expect(schema.safeParse({ ...base, upsell_value: -1 }).success).toBe(false);
    expect(schema.safeParse({ ...base, upsell_value: '59' }).success).toBe(false);
    expect(schema.safeParse({ ...base, upsell_value: 100_001 }).success).toBe(false);
    expect(schema.safeParse({ ...base, upsell_selected: 'true' }).success).toBe(false);
  });

  it('reste ouvert aux autres clés (passthrough), comme avant', () => {
    expect(unknownKeysOf('purchase')).toBe('passthrough');
    expect(schema.safeParse({ ...base, form_id: 'wizard_kit', step2_variant: 'v2' }).success).toBe(true);
    expect(keysOf('purchase')).toStrictEqual(
      [
        'currency',
        'items',
        'meta_purchase_eid',
        'shipping',
        'tax',
        'transaction_id',
        'upsell_arm',
        'upsell_selected',
        'upsell_value',
        'value',
      ].sort(),
    );
  });
});

describe('buildPurchaseEvent — clés d\'upsell', () => {
  const ctx: WizardContext = {
    form_id: 'wizard_kit',
    form_mode: 'wizard_embed',
    step_name: 'thank_you',
    variant_key: 'A',
    lead_id: 'cl_exemple0000000000002',
  };
  const input = {
    ctx,
    transaction_id: 'o_exemple0000000000002',
    value: 134,
    items: [{ item_id: 'FEMI-KIT-100', item_name: 'Pack FemiGlow', price: 99, quantity: 1 }],
  };

  it('upsell coupé : aucune des 3 clés n\'existe dans l\'événement (pas même à undefined)', () => {
    const event = buildPurchaseEvent(input) as unknown as Record<string, unknown>;
    for (const key of ['upsell_selected', 'upsell_value', 'upsell_arm']) {
      expect(key in event, key).toBe(false);
    }
    expect(event).toStrictEqual({
      form_id: 'wizard_kit',
      form_mode: 'wizard_embed',
      step_name: 'thank_you',
      variant_key: 'A',
      lead_id: 'cl_exemple0000000000002',
      schema_version: 'v1',
      transaction_id: 'o_exemple0000000000002',
      currency: 'MAD',
      value: 134,
      items: input.items,
    });
    expect(schemaOf('purchase').safeParse(event).success).toBe(true);
  });

  it('fiche dans une expérience : les 3 clés sont recopiées et acceptées par le schéma', () => {
    const event = buildPurchaseEvent({
      ...input,
      value: 193,
      upsell_selected: true,
      upsell_value: 59,
      upsell_arm: 'uar_b7n4x0s2k9d1f6h3j5lq',
    });
    expect(event).toMatchObject({ upsell_selected: true, upsell_value: 59, upsell_arm: 'uar_b7n4x0s2k9d1f6h3j5lq' });
    expect(schemaOf('purchase').safeParse(event).success).toBe(true);
  });

  it('témoin : upsell_selected false et upsell_value 0 sont gardés ; un bras vide n\'écrit pas de clé', () => {
    const event = buildPurchaseEvent({ ...input, upsell_selected: false, upsell_value: 0, upsell_arm: '' }) as unknown as Record<
      string,
      unknown
    >;
    expect(event.upsell_selected).toBe(false);
    expect(event.upsell_value).toBe(0);
    expect('upsell_arm' in event).toBe(false);
    expect(schemaOf('purchase').safeParse(event).success).toBe(true);
  });
});

describe('schémas stricts existants — à l\'identique', () => {
  // Clés relevées sur b51660cb (production du 10/12/2026). Si cette liste doit
  // changer, ce n'est pas pour l'upsell : D12 interdit d'y ajouter une clé.
  it('address_completed', () => {
    expect(keysOf('address_completed')).toStrictEqual(
      [
        'city_code',
        'currency',
        'form_id',
        'form_mode',
        'items',
        'lead_id',
        'schema_version',
        'shipping_tier',
        'step2_variant',
        'step_name',
        'value',
        'variant_key',
      ].sort(),
    );
    expect(unknownKeysOf('address_completed')).toBe('strict');
  });

  it('address_step_view', () => {
    expect(keysOf('address_step_view')).toStrictEqual(['kit_angle', 'step2_ack', 'step2_variant', 'viewport_h'].sort());
    expect(unknownKeysOf('address_step_view')).toBe('strict');
  });

  it('address_step_abandon', () => {
    expect(keysOf('address_step_abandon')).toStrictEqual(
      ['has_city', 'ms_on_step', 'phase', 'step2_ack', 'step2_variant'].sort(),
    );
    expect(unknownKeysOf('address_step_abandon')).toBe('strict');
  });

  it('acceptent toujours leur charge d\'aujourd\'hui et refusent toute clé d\'upsell', () => {
    const cases: Record<string, Record<string, unknown>> = {
      address_completed: {
        form_id: 'wizard_kit',
        form_mode: 'wizard_embed',
        step_name: 'address',
        variant_key: 'A',
        lead_id: 'cl_exemple0000000000002',
        schema_version: 'v1',
        shipping_tier: 'standard',
        city_code: 'casablanca',
        currency: 'MAD',
        items: [{ item_id: 'FEMI-KIT-100', item_name: 'Pack FemiGlow', price: 199, quantity: 1 }],
        value: 158,
        step2_variant: 'v2',
      },
      address_step_view: { step2_variant: 'v2', step2_ack: true, viewport_h: 780, kit_angle: 'none' },
      address_step_abandon: { step2_variant: 'v2', phase: 'city', has_city: false, ms_on_step: 12000 },
    };
    for (const [name, params] of Object.entries(cases)) {
      const schema = schemaOf(name);
      expect(schema.safeParse(params).success, name).toBe(true);
      for (const extra of [
        { upsell_selected: true },
        { upsell_value: 59 },
        { upsell_arm: 'uar_b7n4x0s2k9d1f6h3j5lq' },
        { upsell_price: 59 },
        { upsell_experiment: 'uex_k3v9m2c8x1p0q7w4t6za' },
      ]) {
        expect(schema.safeParse({ ...params, ...extra }).success, `${name} + ${Object.keys(extra)[0]}`).toBe(false);
      }
    }
  });
});
