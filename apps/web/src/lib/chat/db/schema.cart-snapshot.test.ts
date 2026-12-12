/**
 * CO-31 — le type de `chat_lead.cart_snapshot` porte le champ facultatif `kind`
 * sur ses lignes. Test de type : `expectTypeOf` est contrôlé par `tsc`
 * (typecheck), les `expect` par vitest.
 */
import { describe, expect, expectTypeOf, it } from 'vitest';

import type { UpsellLineKind } from '@/lib/upsell/contracts';

import { chatLead } from './schema';

type CartSnapshot = NonNullable<(typeof chatLead.$inferSelect)['cartSnapshot']>;
type CartLine = CartSnapshot['items'][number];

describe('chat_lead.cart_snapshot — lignes', () => {
  it('une ligne accepte kind (main ou upsell), et s\'en passe', () => {
    expectTypeOf<CartLine['kind']>().toEqualTypeOf<UpsellLineKind | undefined>();
    const withoutKind: CartLine = { sku: 'FEMI-KIT-100', name: 'Pack FemiGlow', quantity: 1, unitPriceCents: 19900 };
    const upsell: CartLine = { sku: 'FEMI-KIT-100', name: 'Kit duo', quantity: 1, unitPriceCents: 9900, kind: 'upsell' };
    const snapshot: CartSnapshot = { items: [withoutKind, upsell], totalCents: 29800, currency: 'MAD' };
    expect(snapshot.items.map((line) => line.kind ?? 'main')).toEqual(['main', 'upsell']);
  });

  it('une autre valeur de kind est refusée par le type', () => {
    // @ts-expect-error — `kind` ne prend que 'main' ou 'upsell'.
    const wrong: CartLine = { sku: 'FEMI-KIT-100', name: 'Kit', quantity: 1, unitPriceCents: 9900, kind: 'bonus' };
    expect(wrong.sku).toBe('FEMI-KIT-100');
  });

  it('la colonne reste cart_snapshot, en jsonb : aucun changement de base', () => {
    expect(chatLead.cartSnapshot.name).toBe('cart_snapshot');
    expect(chatLead.cartSnapshot.getSQLType()).toBe('jsonb');
  });
});
