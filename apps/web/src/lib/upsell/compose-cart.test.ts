// @vitest-environment node
/**
 * `composeCart` et `resolveUpsellReference` (UPS-012).
 * Cas de 07-prix-commande/compose-cart.md §6, puis les 36 cas de cas-de-prix.csv.
 */
import { describe, expect, it } from 'vitest';

import type { CartSnapshot } from '@/lib/checkout/schemas/common';
import { cartSnapshotSchema } from '@/lib/checkout/schemas/common';
import {
  UPSELL_TEST_SKU,
  upsellOfferLineFactory,
  upsellOfferPublicFactory,
  upsellSelectionFactory,
} from '@/test/factories/upsell.factory';

import { loadUpsellPriceCases, type UpsellPriceCase } from './__fixtures__';
import { composeCart, resolveUpsellReference, upsellUnitPriceCents } from './compose-cart';
import type { UpsellOfferLine, UpsellOfferPublic, UpsellSelection } from './contracts';

const KIT_QUOTE = 'devis-signe-du-kit-principal';

function panier(unitPriceCents = 19900, quantity = 1, extra: Partial<CartSnapshot> = {}): CartSnapshot {
  return {
    items: [
      {
        sku: UPSELL_TEST_SKU,
        name: 'Pack FemiGlow',
        quantity,
        unitPriceCents,
        variantId: 'pvar_0c01jxc1yn4kjp3b',
        priceQuote: KIT_QUOTE,
      },
    ],
    totalCents: unitPriceCents * quantity,
    currency: 'MAD',
    ...extra,
  };
}

const coche = (overrides: Partial<UpsellSelection> = {}) => upsellSelectionFactory.checked(overrides);
const offre = (overrides: Partial<UpsellOfferPublic> = {}) => upsellOfferPublicFactory.build(overrides);

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** Montant envoyé, hors livraison : principal − min(remise, principal) + upsell (règles de prix §1). */
function attendu(composed: { mainSubtotalCents: number; upsellCents: number }, remiseCents: number): number {
  return composed.mainSubtotalCents - Math.min(remiseCents, composed.mainSubtotalCents) + composed.upsellCents;
}

describe('composeCart — sans ajout', () => {
  it('panier nul : null', () => {
    expect(composeCart(null, coche(), offre())).toBeNull();
  });

  it.each([
    ['pas de sélection', null, offre(), 'no_selection'],
    ['case non cochée', upsellSelectionFactory.build(), offre(), 'not_selected'],
    ['pas d\'offre', coche(), null, 'no_offer'],
    ['offre d\'un autre identifiant', coche({ offerId: 'uof_autre000000000000001' }), offre(), 'offer_mismatch'],
    ['devise différente', coche(), offre({ currency: 'EUR' }), 'currency_mismatch'],
    [
      'autre produit, mainSkus sans le SKU du panier',
      coche(),
      offre({
        type: 'other_product',
        mainSkus: ['AUTRE-SKU'],
        lines: [upsellOfferLineFactory.build({ sku: 'FEMI-SERUM-30' })],
      }),
      'ineligible_cart',
    ],
    [
      'unité supplémentaire d\'un SKU absent du panier',
      coche(),
      offre({ lines: [upsellOfferLineFactory.build({ sku: 'FEMI-SERUM-30' })] }),
      'ineligible_cart',
    ],
  ] as const)('%s : le panier reçu, par identité, avec la raison', (_nom, selection, o, reason) => {
    const p = panier();
    const composed = composeCart(p, selection, o);
    expect(composed).not.toBeNull();
    expect(composed?.cart).toBe(p);
    expect(composed).toMatchObject({
      upsellApplied: false,
      reason,
      upsellCents: 0,
      mainSubtotalCents: 19900,
      units: 1,
    });
  });

  it('panier vide : empty_cart', () => {
    const p: CartSnapshot = { items: [], totalCents: 0, currency: 'MAD' };
    const composed = composeCart(p, coche(), offre());
    expect(composed?.cart).toBe(p);
    expect(composed?.reason).toBe('empty_cart');
  });

  it.each([
    ['aucune ligne', { lines: [] }],
    ['prix nul', { lines: [upsellOfferLineFactory.build({ unitPriceCents: 0 })] }],
    ['prix négatif', { lines: [upsellOfferLineFactory.build({ unitPriceCents: -100 })] }],
    ['quantité nulle', { lines: [upsellOfferLineFactory.build({ quantity: 0 })] }],
    ['quantité non entière', { lines: [upsellOfferLineFactory.build({ quantity: 1.5 })] }],
    ['prix avec code nul ou négatif', { lines: [upsellOfferLineFactory.build({ unitPriceWithCodeCents: 0 })] }],
    ['libellé vide', { crmLabel: '' }],
  ] as const)('offre mal formée (%s) : no_offer, panier inchangé', (_nom, overrides) => {
    const p = panier();
    const composed = composeCart(p, coche(), offre(overrides as Partial<UpsellOfferPublic>));
    expect(composed?.cart).toBe(p);
    expect(composed?.reason).toBe('no_offer');
  });

  it('entrées hors contrat : ne lève jamais', () => {
    const p = panier();
    const horsContrat = [
      [p, coche(), { offerId: 'x' }],
      [p, coche(), { ...offre(), lines: [null] }],
      [p, coche(), { ...offre(), lines: 'non' }],
      [p, {}, offre()],
      [{ totalCents: 1 }, coche(), offre()],
      [{ items: [null], totalCents: 1, currency: 'MAD' }, coche(), offre()],
      [p, 'oui', 12],
    ] as unknown as Array<[CartSnapshot, UpsellSelection, UpsellOfferPublic]>;
    for (const [c, s, o] of horsContrat) {
      expect(() => composeCart(c, s, o)).not.toThrow();
      expect(composeCart(c, s, o)?.upsellApplied).toBe(false);
    }
  });
});

describe('composeCart — ajout de la ligne d\'upsell', () => {
  it('avec code promo : 2 lignes, total +5900, 2 unités', () => {
    const p = panier();
    const composed = composeCart(p, coche({ promoCodeApplied: true }), offre());
    expect(composed).toMatchObject({
      upsellApplied: true,
      reason: null,
      upsellCents: 5900,
      mainSubtotalCents: 19900,
      units: 2,
    });
    expect(composed?.cart.items).toHaveLength(2);
    expect(composed?.cart.totalCents).toBe(19900 + 5900);
    expect(composed?.cart.items[1]).toEqual({
      sku: UPSELL_TEST_SKU,
      name: 'Kit duo',
      quantity: 1,
      unitPriceCents: 5900,
      kind: 'upsell',
      variantId: 'pvar_0c01jxc1yn4kjp3b',
    });
    expect(cartSnapshotSchema.safeParse(composed?.cart).success).toBe(true);
  });

  it('sans code promo : total +9900', () => {
    const composed = composeCart(panier(), coche({ promoCodeApplied: false }), offre());
    expect(composed?.upsellCents).toBe(9900);
    expect(composed?.cart.totalCents).toBe(29800);
    expect(composed?.cart.items[1]?.unitPriceCents).toBe(9900);
  });

  it('code promo appliqué mais offre sans prix avec code : total +9900', () => {
    const o = offre({ lines: [upsellOfferLineFactory.build({ unitPriceWithCodeCents: null })] });
    const composed = composeCart(panier(), coche({ promoCodeApplied: true }), o);
    expect(composed?.upsellCents).toBe(9900);
    expect(composed?.cart.totalCents).toBe(29800);
  });

  it('promoCodeApplied bascule : la ligne reste, seul son prix change', () => {
    const p = panier();
    const o = offre();
    const sans = composeCart(p, coche({ promoCodeApplied: false }), o);
    const avec = composeCart(p, coche({ promoCodeApplied: true }), o);
    expect(sans?.cart.items).toHaveLength(2);
    expect(avec?.cart.items).toHaveLength(2);
    expect({ ...sans?.cart.items[1], unitPriceCents: 0 }).toEqual({ ...avec?.cart.items[1], unitPriceCents: 0 });
    expect(sans?.cart.items[1]?.unitPriceCents).toBe(9900);
    expect(avec?.cart.items[1]?.unitPriceCents).toBe(5900);
  });

  it('les lignes principales sont les objets du panier du serveur, non copiés', () => {
    const p = panier();
    const composed = composeCart(p, coche(), offre());
    expect(composed?.cart).not.toBe(p);
    expect(composed?.cart.items[0]).toBe(p.items[0]);
    expect(composed?.cart.items[0]?.priceQuote).toBe(KIT_QUOTE);
    expect(p.items).toHaveLength(1);
    expect(p.totalCents).toBe(19900);
  });

  it('la ligne d\'upsell porte le devis d\'offre et la variante de l\'offre, jamais ceux du kit', () => {
    const o = offre({ lines: [upsellOfferLineFactory.build({ priceQuote: 'devis-de-l-offre' })] });
    const ligne = composeCart(panier(), coche(), o)?.cart.items[1];
    expect(ligne?.priceQuote).toBe('devis-de-l-offre');
    const sansDevis = composeCart(panier(), coche(), offre())?.cart.items[1];
    expect(sansDevis && 'priceQuote' in sansDevis).toBe(false);
  });

  it('ne pose ni discountCents ni couponCode, et garde ceux du panier reçu', () => {
    const nu = composeCart(panier(), coche({ promoCodeApplied: true }), offre())?.cart;
    expect(nu && 'discountCents' in nu).toBe(false);
    expect(nu && 'couponCode' in nu).toBe(false);
    const remise = composeCart(
      panier(19900, 1, { discountCents: 10000, couponCode: 'GLOW99' }),
      coche({ promoCodeApplied: true }),
      offre(),
    )?.cart;
    expect(remise?.discountCents).toBe(10000);
    expect(remise?.couponCode).toBe('GLOW99');
  });

  it('autre produit éligible : ligne ajoutée au prix sans code quand l\'offre n\'en a qu\'un (P22)', () => {
    const o = offre({
      type: 'other_product',
      mainSkus: [UPSELL_TEST_SKU],
      lines: [
        {
          sku: 'FEMI-SERUM-30',
          quantity: 1,
          unitPriceCents: 8900,
          unitPriceWithCodeCents: null,
          compareAtUnitPriceCents: null,
          compareAtSource: 'fixed',
        },
      ],
    });
    const composed = composeCart(panier(), coche({ promoCodeApplied: true }), o);
    expect(composed?.upsellCents).toBe(8900);
    expect(composed?.cart.items[1]).toEqual({
      sku: 'FEMI-SERUM-30',
      name: 'Kit duo',
      quantity: 1,
      unitPriceCents: 8900,
      kind: 'upsell',
    });
  });

  it('plusieurs lignes d\'offre : une ligne chacune, après les lignes principales', () => {
    const o = offre({
      lines: [
        upsellOfferLineFactory.build(),
        upsellOfferLineFactory.build({ quantity: 2, unitPriceCents: 4000, unitPriceWithCodeCents: null }),
      ],
    });
    const composed = composeCart(panier(), coche(), o);
    expect(composed?.cart.items.map((i) => i.kind)).toEqual([undefined, 'upsell', 'upsell']);
    expect(composed?.upsellCents).toBe(9900 + 8000);
    expect(composed?.units).toBe(4);
  });
});

describe('composeCart — prix de référence du panier composé', () => {
  it('source fixed : compareAtPriceCents si strictement supérieur au prix', () => {
    const ligne = (compareAtUnitPriceCents: number | null): UpsellOfferLine =>
      upsellOfferLineFactory.build({ compareAtSource: 'fixed', compareAtUnitPriceCents });
    const avec = composeCart(panier(), coche({ promoCodeApplied: true }), offre({ lines: [ligne(9900)] }));
    expect(avec?.cart.items[1]?.compareAtPriceCents).toBe(9900);
    // 19900 (pas de référence du panier) + 9900 > 19900 + 5900
    expect(avec?.cart.compareAtTotalCents).toBe(29800);
    const egal = composeCart(panier(), coche({ promoCodeApplied: false }), offre({ lines: [ligne(9900)] }));
    expect(egal?.cart.items[1] && 'compareAtPriceCents' in egal.cart.items[1]).toBe(false);
    expect(egal?.cart && 'compareAtTotalCents' in egal.cart).toBe(false);
  });

  it('source main_net : calculée seulement quand le panier porte sa remise', () => {
    const inconnu = composeCart(panier(), coche({ promoCodeApplied: true }), offre());
    expect(inconnu?.cart.items[1] && 'compareAtPriceCents' in inconnu.cart.items[1]).toBe(false);
    const avecCode = composeCart(
      panier(19900, 1, { discountCents: 10000, couponCode: 'GLOW99' }),
      coche({ promoCodeApplied: true }),
      offre(),
    );
    expect(avecCode?.cart.items[1]?.compareAtPriceCents).toBe(9900);
    const sansCode = composeCart(panier(19900, 1, { discountCents: 0 }), coche(), offre());
    expect(sansCode?.cart.items[1]?.compareAtPriceCents).toBe(19900);
  });

  it('la référence du panier du serveur est gardée et augmentée', () => {
    const p = panier(19900, 1, { compareAtTotalCents: 29900 });
    const composed = composeCart(p, coche({ promoCodeApplied: true }), offre());
    expect(composed?.cart.totalCents).toBe(25800);
    expect(composed?.cart.compareAtTotalCents).toBe(29900 + 5900);
  });
});

describe('composeCart — idempotence et entrées gelées', () => {
  const cas: Array<[string, CartSnapshot, UpsellSelection | null, UpsellOfferPublic | null]> = [
    ['avec code', panier(), coche({ promoCodeApplied: true }), offre()],
    ['sans code', panier(), coche(), offre()],
    ['référence du panier', panier(19900, 1, { compareAtTotalCents: 29900 }), coche(), offre()],
    ['remise portée par le panier', panier(19900, 1, { discountCents: 10000 }), coche({ promoCodeApplied: true }), offre()],
    [
      'référence fixe',
      panier(19900, 2),
      coche({ promoCodeApplied: true }),
      offre({ lines: [upsellOfferLineFactory.build({ compareAtSource: 'fixed', compareAtUnitPriceCents: 12000 })] }),
    ],
  ];

  it.each(cas)('%s : composeCart(composeCart(x).cart) = composeCart(x)', (_nom, p, s, o) => {
    const une = composeCart(p, s, o);
    const deux = composeCart(une?.cart ?? null, s, o);
    expect(deux).toEqual(une);
    expect(deux?.cart.items.filter((i) => i.kind === 'upsell')).toHaveLength(1);
  });

  it('panier déjà composé, case décochée ensuite : la ligne d\'upsell est retirée et le total revient', () => {
    const p = panier(19900, 1, { compareAtTotalCents: 29900 });
    const compose = composeCart(p, coche({ promoCodeApplied: true }), offre());
    const decoche = composeCart(compose?.cart ?? null, upsellSelectionFactory.build(), offre());
    expect(decoche?.cart).toEqual(p);
    expect(decoche).toMatchObject({ upsellApplied: false, reason: 'not_selected', upsellCents: 0, units: 1 });
  });

  it('panier déjà composé puis prix du cas changé : une seule ligne, au nouveau prix', () => {
    const avec = composeCart(panier(), coche({ promoCodeApplied: true }), offre());
    const sans = composeCart(avec?.cart ?? null, coche({ promoCodeApplied: false }), offre());
    expect(sans).toEqual(composeCart(panier(), coche({ promoCodeApplied: false }), offre()));
  });

  it('entrées gelées en profondeur : aucune exception, rien n\'est modifié', () => {
    const p = deepFreeze(panier(19900, 1, { discountCents: 10000, compareAtTotalCents: 29900 }));
    const s = deepFreeze(coche({ promoCodeApplied: true }));
    const o = deepFreeze(offre());
    const avant = JSON.stringify([p, s, o]);
    let une: ReturnType<typeof composeCart> = null;
    expect(() => {
      une = composeCart(p, s, o);
    }).not.toThrow();
    const figee = deepFreeze(une as ReturnType<typeof composeCart>);
    expect(figee?.upsellApplied).toBe(true);
    expect(() => composeCart(figee?.cart ?? null, s, o)).not.toThrow();
    expect(() => composeCart(figee?.cart ?? null, deepFreeze(upsellSelectionFactory.build()), o)).not.toThrow();
    expect(() => composeCart(p, null, null)).not.toThrow();
    expect(JSON.stringify([p, s, o])).toBe(avant);
  });

  it('mêmes entrées, même sortie', () => {
    const args = [panier(), coche({ promoCodeApplied: true }), offre()] as const;
    expect(composeCart(...args)).toEqual(composeCart(...args));
  });
});

describe('upsellUnitPriceCents (AR28)', () => {
  const ligne = upsellOfferLineFactory.build();
  it('avec code : 5900 ; sans code : 9900 ; prix avec code nul : 9900', () => {
    expect(upsellUnitPriceCents(ligne, true)).toBe(5900);
    expect(upsellUnitPriceCents(ligne, false)).toBe(9900);
    expect(upsellUnitPriceCents({ ...ligne, unitPriceWithCodeCents: null }, true)).toBe(9900);
  });
});

describe('resolveUpsellReference', () => {
  const ligne = upsellOfferLineFactory.build();
  const o = offre();
  const base = (s: UpsellSelection | null, p = panier()) => {
    const composed = composeCart(p, s, o);
    if (composed === null) throw new Error('panier nul');
    return composed;
  };

  // Tableau de regles-de-prix.md §3.
  it.each([
    ['GLOW99 (code promo)', true, 10000, 9900],
    ['sans code', false, 0, 19900],
    ['crédit de fidélité 20 MAD seul', false, 2000, 17900],
    ['crédit 250 MAD supérieur au kit : rien de barré', false, 25000, null],
    ['GLOW99 + crédit 20 MAD', true, 12000, 7900],
  ] as const)('main_net — %s', (_nom, promoCodeApplied, creditCents, reference) => {
    const s = coche({ promoCodeApplied });
    expect(resolveUpsellReference(base(s), ligne, creditCents)).toBe(reference);
    // Carte non cochée : même réponse, à condition de dire le cas en cours.
    const decoche = upsellSelectionFactory.build({ promoCodeApplied });
    expect(resolveUpsellReference(base(decoche), ligne, creditCents, promoCodeApplied)).toBe(reference);
  });

  it('main_net — référence égale au prix : rien de barré', () => {
    // Kit net à 99, offre sans prix avec code (99) : pas strictement supérieur.
    const sansPrixCode = upsellOfferLineFactory.build({ unitPriceWithCodeCents: null });
    expect(resolveUpsellReference(base(coche({ promoCodeApplied: true })), sansPrixCode, 10000, true)).toBeNull();
  });

  it('main_net — deux kits principaux : prix net par kit, arrondi au centime inférieur', () => {
    const composed = base(coche({ promoCodeApplied: true }), panier(19900, 2));
    expect(resolveUpsellReference(composed, ligne, 10000)).toBe(14900);
    expect(resolveUpsellReference(composed, ligne, 10001)).toBe(14899);
  });

  it('fixed — la valeur de l\'offre, si strictement supérieure au prix du cas', () => {
    const fixe = upsellOfferLineFactory.build({ compareAtSource: 'fixed', compareAtUnitPriceCents: 9900 });
    const avecCode = base(coche({ promoCodeApplied: true }));
    expect(resolveUpsellReference(avecCode, fixe, 10000, true)).toBe(9900);
    expect(resolveUpsellReference(avecCode, fixe, 0, false)).toBeNull();
    expect(resolveUpsellReference(avecCode, { ...fixe, compareAtUnitPriceCents: null }, 0, true)).toBeNull();
  });

  it('crédit négatif ou non numérique : lu comme 0 ; ligne mal formée : null ; ne lève jamais', () => {
    const composed = base(coche());
    expect(resolveUpsellReference(composed, ligne, -500)).toBe(19900);
    expect(resolveUpsellReference(composed, ligne, Number.NaN)).toBe(19900);
    expect(resolveUpsellReference(composed, { ...ligne, unitPriceCents: 0 }, 0)).toBeNull();
    expect(() =>
      resolveUpsellReference(null as unknown as ReturnType<typeof base>, null as unknown as UpsellOfferLine, 0),
    ).not.toThrow();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Les 36 cas de 07-prix-commande/cas-de-prix.csv
// ─────────────────────────────────────────────────────────────────────────────

const CAS = loadUpsellPriceCases();

/** Un code promo (pas un crédit de fidélité) est-il validé pour ce cas ? (AR28, AR31) */
const promoValide = (cas: UpsellPriceCase): boolean => cas.natureCode.split('+').includes('promo');

/**
 * Offre que le navigateur a reçue. P15 (`valide_ancien_prix`) : la page a servi
 * l'ancien prix avec code, celui du devis encore valide, qui fixe le prix
 * (D04, revue I6) ; l'offre en base a changé depuis.
 */
function offreDuCas(cas: UpsellPriceCase): UpsellOfferPublic {
  const avecCode = cas.devisOffre === 'valide_ancien_prix' ? cas.prixUpsellEnvoyeCents : cas.prixOffreAvecCodeCents;
  return offre({
    lines: [
      upsellOfferLineFactory.build({
        unitPriceCents: cas.prixOffreSansCodeCents ?? 9900,
        unitPriceWithCodeCents: avecCode,
      }),
    ],
  });
}

/** Ce que la fonction calcule avec les prix de l'offre en base et le code réellement validé. */
function composeCas(cas: UpsellPriceCase, selected = cas.upsellEnvoye) {
  const p = panier(cas.prixKitCents, cas.qteKit);
  const selection = selected
    ? coche({ promoCodeApplied: promoValide(cas) })
    : upsellSelectionFactory.build({ promoCodeApplied: promoValide(cas) });
  const composed = composeCart(deepFreeze(p), deepFreeze(selection), deepFreeze(offreDuCas(cas)));
  if (composed === null) throw new Error(`${cas.id} : panier nul`);
  return composed;
}

describe('cas-de-prix.csv — les 36 cas', () => {
  const couverts = new Set<string>();
  const cas201 = CAS.filter((c) => c.httpAttendu === 201);
  const casRecalcules = CAS.filter((c) => c.httpAttendu !== 201 && c.attenduCalculeCents !== null);
  const casRenvoyes = CAS.filter((c) => c.totalApresRenvoiSansUpsellCents !== null);
  const parId = (id: string): UpsellPriceCase => {
    const found = CAS.find((c) => c.id === id);
    if (!found) throw new Error(`cas ${id} absent`);
    return found;
  };

  it('le fichier porte 36 cas, dont 23 en 201 (P15 depuis la revue I6)', () => {
    expect(CAS).toHaveLength(36);
    expect(cas201).toHaveLength(23);
  });

  it.each(cas201.map((c) => [c.id, c.description, c] as const))(
    '%s (201) — %s',
    (_id, _description, cas) => {
      couverts.add(cas.id);
      const composed = composeCas(cas);
      expect(composed.upsellApplied).toBe(cas.upsellEnvoye);
      expect(composed.mainSubtotalCents).toBe(cas.prixKitCents * cas.qteKit);
      expect(composed.upsellCents).toBe(cas.upsellCents);
      expect(Math.min(cas.valeurCodeCents, composed.mainSubtotalCents)).toBe(cas.discountCents);
      // Critère de la tâche : principal − min(code, principal) + upsell = expected_envoye_cents.
      expect(attendu(composed, cas.valeurCodeCents)).toBe(cas.expectedEnvoyeCents);
      expect(attendu(composed, cas.valeurCodeCents)).toBe(cas.attenduCalculeCents);
      expect(attendu(composed, cas.valeurCodeCents) + cas.livraisonCents).toBe(cas.totalCents);
      expect(composed.units).toBe(cas.qteKit + (cas.upsellEnvoye ? 1 : 0));
      if (cas.upsellEnvoye) expect(composed.cart.items.at(-1)?.unitPriceCents).toBe(cas.prixUpsellEnvoyeCents);
      else expect(composed.cart.items).toHaveLength(1);
    },
  );

  it.each(casRecalcules.map((c) => [c.id, c.description, c] as const))(
    '%s (422) — %s : le calcul depuis l\'offre et le code validé donne attendu_calcule, pas le montant envoyé',
    (_id, _description, cas) => {
      couverts.add(cas.id);
      expect(cas.httpAttendu).toBe(422);
      const composed = composeCas(cas);
      expect(attendu(composed, cas.valeurCodeCents)).toBe(cas.attenduCalculeCents);
      expect(attendu(composed, cas.valeurCodeCents)).not.toBe(cas.expectedEnvoyeCents);
    },
  );

  it.each(casRenvoyes.map((c) => [c.id, c.description, c] as const))(
    '%s — %s : renvoi sans le 2e kit, la commande d\'un kit garde son total',
    (_id, _description, cas) => {
      couverts.add(cas.id);
      const composed = composeCas(cas, false);
      expect(composed.upsellApplied).toBe(false);
      expect(composed.upsellCents).toBe(0);
      expect(attendu(composed, cas.valeurCodeCents) + cas.livraisonCents).toBe(cas.totalApresRenvoiSansUpsellCents);
    },
  );

  it('P18 — la quantité de la ligne d\'upsell est toujours celle de l\'offre, jamais 2', () => {
    const cas = parId('P18');
    couverts.add(cas.id);
    const composed = composeCas(cas);
    const lignes = composed.cart.items.filter((i) => i.kind === 'upsell');
    expect(lignes).toHaveLength(1);
    expect(lignes[0]?.quantity).toBe(1);
    expect(attendu(composed, cas.valeurCodeCents)).toBe(15800);
    expect(attendu(composed, cas.valeurCodeCents)).not.toBe(cas.expectedEnvoyeCents);
  });

  it('P19 — jamais deux lignes d\'upsell pour la même ligne d\'offre, même recomposé', () => {
    const cas = parId('P19');
    couverts.add(cas.id);
    const une = composeCas(cas);
    const deux = composeCart(une.cart, coche({ promoCodeApplied: true }), offreDuCas(cas));
    const trois = composeCart(deux?.cart ?? null, coche({ promoCodeApplied: true }), offreDuCas(cas));
    expect(trois?.cart.items.filter((i) => i.kind === 'upsell')).toHaveLength(1);
    expect(trois).toEqual(une);
  });

  it('P20 — un panier sans ligne principale ne reçoit pas de ligne d\'upsell', () => {
    const cas = parId('P20');
    couverts.add(cas.id);
    const seul: CartSnapshot = {
      items: [{ sku: UPSELL_TEST_SKU, name: 'Kit duo', quantity: 1, unitPriceCents: 9900, kind: 'upsell' }],
      totalCents: 9900,
      currency: 'MAD',
    };
    const composed = composeCart(seul, coche(), offreDuCas(cas));
    expect(composed).toMatchObject({ upsellApplied: false, reason: 'empty_cart', upsellCents: 0, mainSubtotalCents: 0 });
    expect(composed?.cart.items).toHaveLength(0);
  });

  it('P26 et P27 — doublons : le navigateur envoie bien le montant du cas ; la suite relève du serveur', () => {
    for (const id of ['P26', 'P27']) {
      const cas = parId(id);
      couverts.add(cas.id);
      expect(cas.httpAttendu).toBe(200);
      expect(attendu(composeCas(cas), cas.valeurCodeCents)).toBe(cas.expectedEnvoyeCents);
    }
  });

  it('chacun des 36 cas est couvert par au moins une vérification', () => {
    expect(CAS.map((c) => c.id).filter((id) => !couverts.has(id))).toEqual([]);
  });
});
