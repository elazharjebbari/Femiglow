/**
 * UPS-007 — schémas partagés du tunnel : `items[].kind` et champ `upsell` de la
 * commande (docs/upsell-duo/07-prix-commande/contrat-api.yaml).
 *
 * Trois garanties :
 *   1. un corps de commande d'aujourd'hui donne exactement le même objet
 *      analysé qu'avant (aucune clé ajoutée, aucune valeur par défaut) ;
 *   2. `kind: 'upsell'` survit à l'analyse, une valeur inconnue est refusée ;
 *   3. `formContextSchema` n'a pas bougé.
 */
import { describe, expect, it } from 'vitest';

import { UPSELL_LINE_KINDS } from '@/lib/upsell/contracts';

import { cartItemSnapshotSchema, cartSnapshotSchema, formContextSchema } from './common';
import { createOrderInputSchema, createOrderResponseSchema } from './order';

/** Corps envoyé aujourd'hui par le formulaire de /kit (exemple `un_kit` du contrat). */
const CORPS_AUJOURDHUI = {
  leadId: 'cl_exemple0000000000001',
  formContext: {
    formId: 'wizard_kit',
    formMode: 'wizard_embed',
    variantKey: 'A',
    source: 'wizard_kit',
    language: 'fr',
  },
  items: [
    {
      sku: 'FEMI-KIT-100',
      name: 'Pack FemiGlow',
      quantity: 1,
      unitPriceCents: 19900,
      compareAtPriceCents: 39900,
      variantId: 'pvar_0c01jxc1yn4kjp3b',
      priceQuote: 'eyJ2IjoxLCJza3UiOiJGRU1JLUtJVC0xMDAifQ.exemple',
    },
  ],
  expectedTotalCents: 9900,
  currency: 'MAD',
  paymentMethod: 'cod',
  shippingMode: 'standard',
  couponCode: 'GLOW99',
} as const;

const LIGNE_UPSELL = {
  kind: 'upsell',
  sku: 'FEMI-KIT-100',
  name: 'Kit duo',
  quantity: 1,
  unitPriceCents: 5900,
  compareAtPriceCents: 9900,
  variantId: 'pvar_0c01jxc1yn4kjp3b',
  priceQuote: 'eyJ2IjoxLCJrIjoidXBzZWxsIn0.exemple',
} as const;

describe('createOrderInputSchema — corps d\'aujourd\'hui (sans kind, sans upsell)', () => {
  it('donne exactement le même objet analysé qu\'avant', () => {
    const parsed = createOrderInputSchema.parse(CORPS_AUJOURDHUI);
    // Avant UPS-007, l'objet analysé d'un corps complet était le corps lui-même.
    expect(parsed).toStrictEqual(JSON.parse(JSON.stringify(CORPS_AUJOURDHUI)));
    expect(Object.keys(parsed).sort()).toStrictEqual(
      ['couponCode', 'currency', 'expectedTotalCents', 'formContext', 'items', 'leadId', 'paymentMethod', 'shippingMode'],
    );
    expect('upsell' in parsed).toBe(false);
    expect('kind' in parsed.items[0]!).toBe(false);
    expect(Object.keys(parsed.items[0]!).sort()).toStrictEqual(
      ['compareAtPriceCents', 'name', 'priceQuote', 'quantity', 'sku', 'unitPriceCents', 'variantId'],
    );
  });

  it('garde les valeurs par défaut d\'avant (currency, shippingMode) et n\'en ajoute aucune', () => {
    const { currency: _c, shippingMode: _s, couponCode: _k, ...minimal } = CORPS_AUJOURDHUI;
    const parsed = createOrderInputSchema.parse({
      ...minimal,
      items: [{ sku: 'FEMI-KIT-100', name: 'Pack FemiGlow', quantity: 1, unitPriceCents: 19900 }],
    });
    expect(parsed).toStrictEqual({
      leadId: 'cl_exemple0000000000001',
      formContext: CORPS_AUJOURDHUI.formContext,
      items: [{ sku: 'FEMI-KIT-100', name: 'Pack FemiGlow', quantity: 1, unitPriceCents: 19900 }],
      expectedTotalCents: 9900,
      currency: 'MAD',
      paymentMethod: 'cod',
      shippingMode: 'standard',
    });
  });

  it('retire toujours une clé inconnue d\'une ligne (objet non strict, comme avant)', () => {
    const parsed = cartItemSnapshotSchema.parse({
      sku: 'FEMI-KIT-100',
      name: 'Pack FemiGlow',
      quantity: 1,
      unitPriceCents: 19900,
      precoche: true,
    });
    expect(parsed).toStrictEqual({ sku: 'FEMI-KIT-100', name: 'Pack FemiGlow', quantity: 1, unitPriceCents: 19900 });
  });
});

describe('items[].kind', () => {
  it('kind: \'upsell\' survit à l\'analyse de la ligne, du panier et de la commande', () => {
    expect(cartItemSnapshotSchema.parse(LIGNE_UPSELL)).toStrictEqual({ ...LIGNE_UPSELL });

    const panier = cartSnapshotSchema.parse({
      items: [CORPS_AUJOURDHUI.items[0], LIGNE_UPSELL],
      totalCents: 25800,
      currency: 'MAD',
    });
    expect(panier.items.map((l) => l.kind)).toStrictEqual([undefined, 'upsell']);

    const commande = createOrderInputSchema.parse({
      ...CORPS_AUJOURDHUI,
      items: [CORPS_AUJOURDHUI.items[0], LIGNE_UPSELL],
      expectedTotalCents: 15800,
    });
    expect(commande.items[1]).toStrictEqual({ ...LIGNE_UPSELL });
    expect('kind' in commande.items[0]!).toBe(false);
  });

  it('kind: \'main\' explicite est accepté et conservé', () => {
    const parsed = cartItemSnapshotSchema.parse({ ...CORPS_AUJOURDHUI.items[0], kind: 'main' });
    expect(parsed.kind).toBe('main');
  });

  it('une valeur inconnue est refusée', () => {
    for (const kind of ['bonus', 'UPSELL', '', null, 1, true]) {
      const result = cartItemSnapshotSchema.safeParse({ ...LIGNE_UPSELL, kind });
      expect(result.success, `kind=${String(kind)}`).toBe(false);
    }
    const commande = createOrderInputSchema.safeParse({
      ...CORPS_AUJOURDHUI,
      items: [CORPS_AUJOURDHUI.items[0], { ...LIGNE_UPSELL, kind: 'cadeau' }],
    });
    expect(commande.success).toBe(false);
  });

  it('accepte la même liste fermée que UPSELL_LINE_KINDS (contrats)', () => {
    expect(cartItemSnapshotSchema.shape.kind.unwrap().options).toStrictEqual([...UPSELL_LINE_KINDS]);
  });
});

describe('champ upsell de la commande', () => {
  const upsell = { experimentId: 'uex_duolancement00000001', armId: 'uar_brasa000000000000001' };

  it('est facultatif et conservé quand il est présent', () => {
    const parsed = createOrderInputSchema.parse({
      ...CORPS_AUJOURDHUI,
      items: [CORPS_AUJOURDHUI.items[0], LIGNE_UPSELL],
      upsell,
      expectedTotalCents: 15800,
    });
    expect(parsed.upsell).toStrictEqual(upsell);
  });

  it('n\'accepte aucun prix ni autre clé : seuls experimentId et armId restent', () => {
    const parsed = createOrderInputSchema.parse({
      ...CORPS_AUJOURDHUI,
      upsell: { ...upsell, unitPriceCents: 100, selected: true },
    });
    expect(parsed.upsell).toStrictEqual(upsell);
  });

  it('refuse un champ upsell mal formé', () => {
    for (const bad of [{ experimentId: 'uex_duolancement00000001' }, { ...upsell, armId: 'court' }, 'uar_x', null, []]) {
      expect(createOrderInputSchema.safeParse({ ...CORPS_AUJOURDHUI, upsell: bad }).success).toBe(false);
    }
  });
});

describe('réponse de la commande', () => {
  it('une réponse d\'aujourd\'hui est analysée comme avant ; upsellCents et itemsCount sont facultatifs', () => {
    const avant = { orderId: 'o_exemple0000000000001', status: 'pending_confirmation', totalCents: 13400, currency: 'MAD' };
    expect(createOrderResponseSchema.parse(avant)).toStrictEqual(avant);
    const avec = { ...avant, totalCents: 19300, upsellCents: 5900, itemsCount: 2 };
    expect(createOrderResponseSchema.parse(avec)).toStrictEqual(avec);
    expect(createOrderResponseSchema.safeParse({ ...avant, upsellCents: -1 }).success).toBe(false);
  });
});

describe('formContextSchema n\'est pas modifié', () => {
  it('garde ses cinq clés et retire upsellArmId (le bras ne voyage pas dans formContext)', () => {
    expect(Object.keys(formContextSchema.shape).sort()).toStrictEqual(
      ['formId', 'formMode', 'language', 'source', 'variantKey'],
    );
    const parsed = formContextSchema.parse({ ...CORPS_AUJOURDHUI.formContext, upsellArmId: 'uar_brasa000000000000001' });
    expect(parsed).toStrictEqual({ ...CORPS_AUJOURDHUI.formContext });
  });
});
