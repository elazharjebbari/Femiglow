// @vitest-environment node
/**
 * Contrats de l'upsell (UPS-003) : les exemples du dossier passent les schémas,
 * les formes interdites sont refusées, les noms sont des constantes.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import * as contracts from './contracts';
import {
  UPSELL_MIN_UNIT_PRICE_CENTS,
  CHECKOUT_ORDER_UPSELL_LOG,
  COMPOSE_REASONS,
  UPSELL_BLOCK_KEYS,
  UPSELL_DECISION_KINDS,
  UPSELL_ERROR_CODES,
  UPSELL_ERROR_HTTP_STATUS,
  UPSELL_LOG,
  UPSELL_STATE_SKIP_REASONS,
  UPSELL_STRATEGIES,
  UPSELL_STRATEGY_CONFIG_SCHEMAS,
  UPSELL_STYLE_ACCENTS,
  UPSELL_STYLE_BORDURES,
  UPSELL_STYLE_FONDS,
  UPSELL_TEMPLATES,
  UPSELL_TEMPLATE_BLOCKS,
  UPSELL_TEXT_VARIABLES,
  upsellArmKeySchema,
  upsellContentSchema,
  upsellEligibilitySchema,
  upsellKeySchema,
  upsellLeadStateSchema,
  upsellOfferLineSchema,
  upsellOfferPublicSchema,
  upsellOrderRefSchema,
  upsellPresentationSchema,
  upsellQuoteSchema,
  upsellSelectionSchema,
  upsellStateInputSchema,
  upsellStateResultSchema,
  upsellStyleSchema,
  type ComposedCart,
  type ComposeReason,
  type UpsellOfferLine,
  type UpsellOfferPublic,
  type UpsellSelection,
  type UpsellStateInput,
  type UpsellStateResult,
} from './contracts';

const SOURCE = readFileSync(resolve(__dirname, 'contracts.ts'), 'utf8');

// Offre de départ du dossier (06-donnees/exemples.json, AR27 et AR28).
const ligneDuo: UpsellOfferLine = {
  sku: 'FEMI-KIT-100',
  variantId: 'pvar_0c01jxc1yn4kjp3b',
  quantity: 1,
  unitPriceCents: 9900,
  unitPriceWithCodeCents: 5900,
  compareAtUnitPriceCents: 9900,
  compareAtSource: 'main_net',
};

const offreDuo: UpsellOfferPublic = {
  offerId: 'uof_duomaman000000000001',
  key: 'duo-maman',
  type: 'extra_unit',
  crmLabel: 'Kit duo',
  currency: 'MAD',
  maxPerOrder: 1,
  lines: [ligneDuo],
  mainSkus: [],
};

const selection: UpsellSelection = {
  experimentId: 'uex_duolancement00000001',
  armId: 'uar_brasa000000000000001',
  offerId: 'uof_duomaman000000000001',
  presentationId: 'upr_cartecasea0000000001',
  exposed: true,
  selected: true,
  promoCodeApplied: true,
};

describe('contrats — offre et lignes', () => {
  it('accepte la ligne de départ : 9900 sans code, 5900 avec (AR27, AR28)', () => {
    expect(upsellOfferLineSchema.parse(ligneDuo)).toEqual(ligneDuo);
    expect(upsellOfferPublicSchema.parse(offreDuo)).toEqual(offreDuo);
  });

  it('accepte un prix avec code nul (même prix) et un devis signé', () => {
    const line = { ...ligneDuo, unitPriceWithCodeCents: null, priceQuote: 'eyJ2IjoxLCJrIjoidXBzZWxsIn0.exemple' };
    expect(upsellOfferLineSchema.safeParse(line).success).toBe(true);
  });

  it.each([
    ['prix nul', { unitPriceCents: 0 }],
    ['prix négatif', { unitPriceCents: -100 }],
    ['prix non entier', { unitPriceCents: 59.5 }],
    ['quantité nulle', { quantity: 0 }],
    ['prix avec code au-dessus du prix sans code', { unitPriceWithCodeCents: 12000 }],
    ['prix avec code à zéro', { unitPriceWithCodeCents: 0 }],
    ['origine de référence inconnue', { compareAtSource: 'autre' }],
    ['référence fixe pas au-dessus du prix', { compareAtSource: 'fixed', compareAtUnitPriceCents: 9900 }],
  ])('refuse une ligne : %s', (_nom, patch) => {
    expect(upsellOfferLineSchema.safeParse({ ...ligneDuo, ...patch }).success).toBe(false);
  });

  // Revue I5 — plancher et cohérence des prix, jugés par le serveur.
  it.each([
    ['faute de frappe : 59 au lieu de 5900 (prix sans code)', { unitPriceCents: 59, unitPriceWithCodeCents: null }, 'unitPriceCents'],
    ['99 centimes, juste sous le plancher', { unitPriceCents: 99, unitPriceWithCodeCents: null }, 'unitPriceCents'],
    ['faute de frappe sur le prix avec code : 59 au lieu de 5900', { unitPriceWithCodeCents: 59 }, 'unitPriceWithCodeCents'],
    ['prix avec code à 99 centimes', { unitPriceWithCodeCents: 99 }, 'unitPriceWithCodeCents'],
    ['prix avec code non entier', { unitPriceWithCodeCents: 5900.5 }, 'unitPriceWithCodeCents'],
    ['prix avec code au-dessus du prix sans code', { unitPriceWithCodeCents: 9901 }, 'unitPriceWithCodeCents'],
    ['prix en texte', { unitPriceCents: '9900' }, 'unitPriceCents'],
  ])('[revue I5] refuse : %s', (_nom, patch, field) => {
    const parsed = upsellOfferLineSchema.safeParse({ ...ligneDuo, ...patch });
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(parsed.error.issues.map((issue) => issue.path.join('.'))).toContain(field);
  });

  it('[revue I5] accepte le plancher lui-même (100 centimes), un prix avec code égal au prix sans code, et un prix avec code nul', () => {
    expect(UPSELL_MIN_UNIT_PRICE_CENTS).toBe(100);
    expect(upsellOfferLineSchema.safeParse({ ...ligneDuo, unitPriceCents: 100, unitPriceWithCodeCents: 100 }).success).toBe(true);
    expect(upsellOfferLineSchema.safeParse({ ...ligneDuo, unitPriceCents: 9900, unitPriceWithCodeCents: 9900 }).success).toBe(true);
    expect(upsellOfferLineSchema.safeParse({ ...ligneDuo, unitPriceCents: 100, unitPriceWithCodeCents: null }).success).toBe(true);
  });

  it('[revue I5] le même plancher vaut pour ce que la page sert : une offre sous le plancher n\'est pas une offre publique valide', () => {
    expect(upsellOfferPublicSchema.safeParse({ ...offreDuo, lines: [{ ...ligneDuo, unitPriceCents: 59, unitPriceWithCodeCents: null }] }).success).toBe(false);
  });

  it('accepte une référence fixe strictement au-dessus du prix', () => {
    const line = { ...ligneDuo, compareAtSource: 'fixed', compareAtUnitPriceCents: 19900 };
    expect(upsellOfferLineSchema.safeParse(line).success).toBe(true);
  });

  it('refuse une offre sans ligne, un type inconnu, une clé inconnue', () => {
    expect(upsellOfferPublicSchema.safeParse({ ...offreDuo, lines: [] }).success).toBe(false);
    expect(upsellOfferPublicSchema.safeParse({ ...offreDuo, type: 'bundle' }).success).toBe(false);
    expect(upsellOfferPublicSchema.safeParse({ ...offreDuo, surprise: 1 }).success).toBe(false);
  });

  it('éligibilité : une clé absente vaut « pas de condition »', () => {
    expect(upsellEligibilitySchema.parse({})).toEqual({
      locales: [],
      devices: [],
      coupon: 'any',
      cities: { mode: 'all', slugs: [] },
      mainSkus: [],
    });
    const exemple = {
      locales: ['fr', 'ar'],
      devices: [],
      coupon: 'any',
      cities: { mode: 'all', slugs: [] },
      mainSkus: [],
    };
    expect(upsellEligibilitySchema.parse(exemple)).toEqual(exemple);
    expect(upsellEligibilitySchema.safeParse({ coupon: 'peut-etre' }).success).toBe(false);
    expect(upsellEligibilitySchema.safeParse({ locales: ['de'] }).success).toBe(false);
  });

  it('clés : mêmes règles que les CHECK de la migration', () => {
    expect(upsellKeySchema.safeParse('duo-maman').success).toBe(true);
    expect(upsellKeySchema.safeParse('a').success).toBe(false);
    expect(upsellKeySchema.safeParse('Duo').success).toBe(false);
    expect(upsellKeySchema.safeParse('-duo').success).toBe(false);
    expect(upsellArmKeySchema.safeParse('a').success).toBe(true);
    expect(upsellArmKeySchema.safeParse('temoin').success).toBe(true);
    expect(upsellArmKeySchema.safeParse('').success).toBe(false);
  });
});

describe('contrats — pas de case cochée d\'avance (D01)', () => {
  it('aucun nom de précochage dans le fichier', () => {
    // Le commentaire d'en-tête cite la règle sans nommer de champ.
    expect(SOURCE).not.toMatch(/defaultSelected|preselected|preSelected|prechecked|defaultChecked/u);
  });

  it('la sélection n\'a pas de valeur par défaut : `selected` absent est refusé', () => {
    const { selected: _selected, ...sansChoix } = selection;
    expect(upsellSelectionSchema.safeParse(sansChoix).success).toBe(false);
  });

  it('la sélection refuse tout champ en plus, dont un prix', () => {
    expect(upsellSelectionSchema.parse(selection)).toEqual(selection);
    expect(upsellSelectionSchema.safeParse({ ...selection, defaultSelected: true }).success).toBe(false);
    expect(upsellSelectionSchema.safeParse({ ...selection, unitPriceCents: 5900 }).success).toBe(false);
    expect(upsellSelectionSchema.safeParse({ ...selection, armId: '' }).success).toBe(false);
  });

  it('l\'offre publique et la présentation refusent un champ de précochage', () => {
    expect(upsellOfferPublicSchema.safeParse({ ...offreDuo, preselected: true }).success).toBe(false);
    expect(upsellOfferPublicSchema.safeParse({ ...offreDuo, defaultSelected: true }).success).toBe(false);
  });
});

describe('contrats — contenu et style', () => {
  it('exporte les 12 blocs du référentiel', () => {
    expect([...UPSELL_BLOCK_KEYS].sort()).toEqual(
      [
        'titre',
        'prix',
        'prix_reference',
        'assurance',
        'titre_coche',
        'detail_coche',
        'option_un',
        'option_deux',
        'option_un_detail',
        'option_deux_detail',
        'option_legende',
        'image_alt',
      ].sort(),
    );
  });

  it('chaque gabarit ne lit que des blocs connus', () => {
    expect(Object.keys(UPSELL_TEMPLATE_BLOCKS).sort()).toEqual([...UPSELL_TEMPLATES].sort());
    for (const template of UPSELL_TEMPLATES) {
      for (const block of UPSELL_TEMPLATE_BLOCKS[template]) {
        expect(UPSELL_BLOCK_KEYS).toContain(block);
      }
    }
  });

  it('les 9 variables de texte du référentiel', () => {
    expect(UPSELL_TEXT_VARIABLES).toEqual([
      'prix',
      'prix_reference',
      'economie',
      'total',
      'prix_par_kit',
      'ville',
      'prenom',
      'nb_kits',
      'taux_prise',
    ]);
  });

  const contenu = {
    fr: {
      titre: 'Un 2e kit pour maman ou ma sœur',
      prix: '+{{prix}}',
      prix_reference: 'au lieu de {{prix_reference}}',
      assurance: 'Même colis, même livraison.',
      titre_coche: '2e kit ajouté · vous économisez {{economie}}',
      detail_coche: '{{nb_kits}} kits · {{total}} + livraison',
    },
    ar: {
      titre: 'كيت ثانٍ لوالدتكِ أو لأختكِ',
      prix: '+{{prix}}',
      prix_reference: 'بدل {{prix_reference}}',
      assurance: 'في نفس الطلب، بنفس التوصيل.',
      titre_coche: 'أُضيف الكيت الثاني · وفّرتِ {{economie}}',
      detail_coche: 'كيتان · {{total}} + التوصيل',
    },
  };

  it('accepte le contenu de départ, français et arabe', () => {
    expect(upsellContentSchema.parse(contenu)).toEqual(contenu);
  });

  it('accepte un brouillon vide et la marque de relecture de l\'arabe', () => {
    expect(upsellContentSchema.safeParse({}).success).toBe(true);
    const relu = { ...contenu, ar: { ...contenu.ar, _relu: { par: 'adm_exemple', le: '2026-12-12' } } };
    expect(upsellContentSchema.safeParse(relu).success).toBe(true);
  });

  it('refuse un bloc inconnu, une langue inconnue, un bloc qui n\'est pas du texte', () => {
    expect(upsellContentSchema.safeParse({ fr: { compte_a_rebours: '10:00' } }).success).toBe(false);
    expect(upsellContentSchema.safeParse({ en: { titre: 'A second kit' } }).success).toBe(false);
    expect(upsellContentSchema.safeParse({ fr: { titre: 42 } }).success).toBe(false);
  });

  it('style : trois listes fermées (fond, bordure, accent)', () => {
    expect(UPSELL_STYLE_FONDS).toEqual(['ivoire', 'sable', 'sauge_pale', 'rose_poudre']);
    expect(UPSELL_STYLE_BORDURES).toEqual(['aucune', 'fine', 'pointilles']);
    expect(UPSELL_STYLE_ACCENTS).toEqual(['sauge_profond', 'or_poudre', 'encre']);
    expect(upsellStyleSchema.safeParse({ fond: 'sable', bordure: 'aucune', accent: 'sauge_profond' }).success).toBe(true);
    expect(upsellStyleSchema.safeParse({ fond: 'ivoire', bordure: 'fine', accent: 'sauge_profond' }).success).toBe(true);
    expect(upsellStyleSchema.safeParse({ fond: 'grenat', bordure: 'aucune', accent: 'encre' }).success).toBe(false);
    expect(upsellStyleSchema.safeParse({ fond: 'sable', bordure: 'double', accent: 'encre' }).success).toBe(false);
    expect(upsellStyleSchema.safeParse({ fond: 'sable', bordure: 'aucune', accent: 'grenat' }).success).toBe(false);
    expect(upsellStyleSchema.safeParse({ fond: 'sable', bordure: 'aucune' }).success).toBe(false);
    expect(
      upsellStyleSchema.safeParse({ fond: 'sable', bordure: 'aucune', accent: 'encre', couleur: '#7a1f2b' }).success,
    ).toBe(false);
  });

  it('présentation servie : gabarit fermé, média facultatif', () => {
    const presentation = {
      presentationId: 'upr_cartecasea0000000001',
      offerId: 'uof_duomaman000000000001',
      template: 'carte_case',
      placement: 'step2_inline',
      content: contenu,
      style: { fond: 'sable', bordure: 'aucune', accent: 'sauge_profond' },
      media: null,
    };
    expect(upsellPresentationSchema.safeParse(presentation).success).toBe(true);
    expect(upsellPresentationSchema.safeParse({ ...presentation, template: 'carrousel' }).success).toBe(false);
    expect(upsellPresentationSchema.safeParse({ ...presentation, placement: 'popup' }).success).toBe(false);
  });
});

describe('contrats — PATCH …/upsell', () => {
  it('accepte les trois exemples du contrat d\'API', () => {
    const exemples: UpsellStateInput[] = [
      { action: 'assign', locale: 'fr', device: 'mobile', anonymousId: 'aid_exemple0002' },
      { action: 'assign', locale: 'fr', device: 'mobile', forcedArmKey: 'a' },
      {
        action: 'state',
        experimentId: 'uex_duolancement00000001',
        armId: 'uar_brasa000000000000001',
        exposed: true,
        selected: true,
        locale: 'fr',
        device: 'mobile',
      },
    ];
    for (const exemple of exemples) {
      expect(upsellStateInputSchema.parse(exemple)).toEqual(exemple);
    }
  });

  it('action « state » : exposed et selected sont requis', () => {
    expect(upsellStateInputSchema.safeParse({ action: 'state', locale: 'fr', exposed: true }).success).toBe(false);
    expect(upsellStateInputSchema.safeParse({ action: 'state', locale: 'fr', selected: false }).success).toBe(false);
    expect(
      upsellStateInputSchema.safeParse({ action: 'state', locale: 'ar', exposed: false, selected: false }).success,
    ).toBe(true);
  });

  it('accepte un code promo ou nul ; refuse un prix venu du navigateur (D04)', () => {
    const base = { action: 'state', locale: 'fr', exposed: true, selected: true } as const;
    expect(upsellStateInputSchema.safeParse({ ...base, couponCode: 'GLOW99' }).success).toBe(true);
    expect(upsellStateInputSchema.safeParse({ ...base, couponCode: null }).success).toBe(true);
    expect(upsellStateInputSchema.safeParse({ ...base, couponCode: 'G' }).success).toBe(false);
    expect(upsellStateInputSchema.safeParse({ ...base, unitPriceCents: 100 }).success).toBe(false);
    expect(upsellStateInputSchema.safeParse({ ...base, upsellCents: 100 }).success).toBe(false);
  });

  it('refuse une action, une langue ou un appareil inconnus, et un corps sans langue', () => {
    expect(upsellStateInputSchema.safeParse({ action: 'select', locale: 'fr' }).success).toBe(false);
    expect(upsellStateInputSchema.safeParse({ action: 'assign', locale: 'de' }).success).toBe(false);
    expect(upsellStateInputSchema.safeParse({ action: 'assign', locale: 'fr', device: 'tv' }).success).toBe(false);
    expect(upsellStateInputSchema.safeParse({ action: 'assign' }).success).toBe(false);
  });

  it('accepte les quatre réponses d\'exemple', () => {
    const exemples: UpsellStateResult[] = [
      {
        applied: true,
        experimentId: 'uex_duolancement00000001',
        armId: 'uar_brasa000000000000001',
        isControl: false,
        selected: false,
        upsellCents: 0,
        cartTotalCents: 19900,
      },
      {
        applied: true,
        experimentId: 'uex_duolancement00000001',
        armId: 'uar_brasa000000000000001',
        isControl: false,
        selected: true,
        upsellCents: 5900,
        cartTotalCents: 25800,
      },
      {
        applied: true,
        experimentId: 'uex_duolancement00000001',
        armId: 'uar_temoin00000000000001',
        isControl: true,
        selected: false,
        upsellCents: 0,
        cartTotalCents: 19900,
      },
      {
        applied: false,
        reason: 'upsell_off',
        experimentId: null,
        armId: null,
        isControl: false,
        selected: false,
        upsellCents: 0,
        cartTotalCents: null,
      },
    ];
    for (const exemple of exemples) {
      expect(upsellStateResultSchema.parse(exemple)).toEqual(exemple);
    }
  });

  it('refuse une raison inconnue et un montant négatif', () => {
    const base = { applied: false, armId: null, selected: false, upsellCents: 0, cartTotalCents: null };
    expect(upsellStateResultSchema.safeParse({ ...base, reason: 'mystere' }).success).toBe(false);
    expect(upsellStateResultSchema.safeParse({ ...base, upsellCents: -1 }).success).toBe(false);
    expect(UPSELL_STATE_SKIP_REASONS).toHaveLength(8);
  });
});

describe('contrats — fiche, commande, devis', () => {
  it('upsell_state de la fiche : forme du référentiel, témoin compris', () => {
    const etat = {
      experimentId: 'uex_duolancement00000001',
      armId: 'uar_brasa000000000000001',
      offerId: 'uof_duomaman000000000001',
      presentationId: 'upr_cartecasea0000000001',
      exposed: true,
      selected: true,
      upsellCents: 5900,
    };
    expect(upsellLeadStateSchema.parse(etat)).toEqual(etat);
    const temoin = { ...etat, armId: 'uar_temoin00000000000001', offerId: null, presentationId: null, exposed: false, selected: false, upsellCents: 0 };
    expect(upsellLeadStateSchema.safeParse(temoin).success).toBe(true);
    expect(upsellLeadStateSchema.safeParse({ ...etat, phone: '0600000000' }).success).toBe(false);
  });

  it('champ upsell de la commande : expérience et bras', () => {
    const ref = { experimentId: 'uex_duolancement00000001', armId: 'uar_brasa000000000000001' };
    expect(upsellOrderRefSchema.parse(ref)).toEqual(ref);
    expect(upsellOrderRefSchema.safeParse({ experimentId: 'uex_duolancement00000001' }).success).toBe(false);
    expect(upsellOrderRefSchema.safeParse({ ...ref, armId: 'court' }).success).toBe(false);
    expect(contracts.upsellLineKindSchema.safeParse('upsell').success).toBe(true);
    expect(contracts.upsellLineKindSchema.safeParse('bonus').success).toBe(false);
  });

  it('devis d\'offre : porte les deux prix, refuse un devis du kit', () => {
    const devis = {
      v: 1,
      k: 'upsell',
      off: 'uof_duomaman000000000001',
      sku: 'FEMI-KIT-100',
      unit: 9900,
      unitc: 5900,
      qty: 1,
      cmp: 9900,
      cur: 'MAD',
      exp: 1797242400000,
    };
    expect(upsellQuoteSchema.parse(devis)).toEqual(devis);
    expect(upsellQuoteSchema.safeParse({ ...devis, unitc: null, cmp: null }).success).toBe(true);
    const { k: _k, ...devisDuKit } = devis;
    expect(upsellQuoteSchema.safeParse(devisDuKit).success).toBe(false);
    expect(upsellQuoteSchema.safeParse({ ...devis, armId: 'uar_brasa000000000000001' }).success).toBe(false);
  });

  it('ComposedCart et ComposeReason : les sept raisons du dossier', () => {
    expect(COMPOSE_REASONS).toEqual([
      'no_selection',
      'not_selected',
      'no_offer',
      'offer_mismatch',
      'empty_cart',
      'currency_mismatch',
      'ineligible_cart',
    ]);
    const raison: ComposeReason = 'not_selected';
    const compose: ComposedCart = {
      cart: {
        items: [{ sku: 'FEMI-KIT-100', name: 'Pack FemiGlow', quantity: 1, unitPriceCents: 19900 }],
        totalCents: 19900,
        currency: 'MAD',
      },
      mainSubtotalCents: 19900,
      upsellCents: 0,
      units: 1,
      upsellApplied: false,
      reason: raison,
    };
    expect(compose.cart.totalCents).toBe(compose.mainSubtotalCents + compose.upsellCents);
  });
});

describe('contrats — strategy_config', () => {
  it('un schéma par stratégie', () => {
    expect(Object.keys(UPSELL_STRATEGY_CONFIG_SCHEMAS).sort()).toEqual([...UPSELL_STRATEGIES].sort());
  });

  it('un objet vide prend les valeurs des arbitrages (AR02, AR03)', () => {
    const fixed = UPSELL_STRATEGY_CONFIG_SCHEMAS.fixed.parse({});
    expect(fixed.decision).toEqual({ prob_best_min: 0.95, max_expected_loss_pct: 1, max_days: 42, cooldown_hours: 24 });
    expect(fixed.guardrail).toEqual({ alert_prob: 0.9, pause_prob: 0.975, min_per_arm: 400, pooled_alert_prob: 0.975 });
    expect(fixed.srm).toEqual({ p_threshold: 0.0005, min_total: 200, min_expected_per_arm: 5 });
    expect(fixed.posterior).toEqual({ draws: 10000, prior_pseudo_count: 2, max_distinct_amounts: 30 });
    expect(fixed.maturity_minutes).toBe(60);
    expect(fixed.starved_hours).toBe(48);
    expect(fixed.delivery_reminder_days).toBe(14);

    const essai = UPSELL_STRATEGY_CONFIG_SCHEMAS.test_and_roll.parse({});
    expect(essai.test_size_per_arm).toBeNull();
    expect(essai.auto_size).toEqual({ population_days: 90, prior_sd_mad: 3, sd_fallback_mad: 62.5, traffic_lookback_days: 14 });

    const bandit = UPSELL_STRATEGY_CONFIG_SCHEMAS.thompson.parse({});
    expect(bandit.floor_bp).toBe(1000);
    expect(bandit.control_weight_bp).toBeNull();
    expect(bandit.update_minutes).toBe(60);
    expect(bandit.warmup_per_arm).toBe(100);
    expect(bandit.min_change_bp).toBe(50);
  });

  it('une clé inconnue est refusée, y compris la clé d\'une autre stratégie', () => {
    expect(UPSELL_STRATEGY_CONFIG_SCHEMAS.fixed.safeParse({ floor_bp: 1000 }).success).toBe(false);
    expect(UPSELL_STRATEGY_CONFIG_SCHEMAS.thompson.safeParse({ test_size_per_arm: 500 }).success).toBe(false);
    expect(UPSELL_STRATEGY_CONFIG_SCHEMAS.fixed.safeParse({ decision: { surprise: 1 } }).success).toBe(false);
  });

  it.each([
    ['prob_best_min à 0.5', { decision: { prob_best_min: 0.5 } }],
    ['prob_best_min à 1', { decision: { prob_best_min: 1 } }],
    ['perte attendue au-dessus de 10', { decision: { max_expected_loss_pct: 11 } }],
    ['perte attendue à 0', { decision: { max_expected_loss_pct: 0 } }],
    ['alerte au-dessus de la pause', { guardrail: { alert_prob: 0.99, pause_prob: 0.95 } }],
    ['pause à 1', { guardrail: { pause_prob: 1 } }],
    ['trop peu de tirages', { posterior: { draws: 999 } }],
    ['trop de tirages', { posterior: { draws: 50001 } }],
  ])('refuse : %s', (_nom, config) => {
    expect(UPSELL_STRATEGY_CONFIG_SCHEMAS.fixed.safeParse(config).success).toBe(false);
  });

  it('accepte un critère de perte attendue coupé (null)', () => {
    const config = UPSELL_STRATEGY_CONFIG_SCHEMAS.thompson.parse({ decision: { max_expected_loss_pct: null, max_days: null } });
    expect(config.decision.max_expected_loss_pct).toBeNull();
    expect(config.decision.max_days).toBeNull();
    expect(config.decision.prob_best_min).toBe(0.95);
  });

  it('le journal des décisions accepte alert', () => {
    expect(UPSELL_DECISION_KINDS).toEqual(['weights', 'pause_arm', 'winner', 'manual', 'rollback', 'alert']);
  });
});

describe('contrats — codes d\'erreur et noms de journaux', () => {
  it('chaque code d\'erreur commence par upsell_ et a un code HTTP', () => {
    const codes = Object.values(UPSELL_ERROR_CODES);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) {
      expect(code).toMatch(/^upsell_[a-z_]+$/u);
      expect([403, 404, 409, 422]).toContain(UPSELL_ERROR_HTTP_STATUS[code]);
    }
    expect(Object.keys(UPSELL_ERROR_HTTP_STATUS).sort()).toEqual([...codes].sort());
    expect(UPSELL_ERROR_CODES.unavailable).toBe('upsell_unavailable');
    expect(UPSELL_ERROR_HTTP_STATUS.upsell_unavailable).toBe(409);
    expect(UPSELL_ERROR_HTTP_STATUS.upsell_forbidden).toBe(403);
  });

  it('chaque journal de l\'upsell commence par upsell. ; aucun doublon', () => {
    const noms = Object.values(UPSELL_LOG);
    expect(new Set(noms).size).toBe(noms.length);
    for (const nom of noms) {
      expect(nom).toMatch(/^upsell\.[a-z_.]+$/u);
    }
  });

  it('les journaux de qualite-code.md §4 sont tous présents', () => {
    const attendus = [
      'upsell.patch_failed',
      'upsell.line_refused',
      'upsell.template_unknown',
      'upsell.render_failed',
      'upsell.content_missing',
      'upsell.media_failed',
      'upsell.hidden_stock',
      'upsell.state.saved',
      'upsell.state.skipped',
      'upsell.state.failed',
      'upsell.assignment.created',
      'upsell.assignment.skipped',
      'upsell.assignment.failed',
      'upsell.assignment.weights_invalid',
      'upsell.tick.done',
      'upsell.tick.skipped',
      'upsell.tick.weights_changed',
      'upsell.tick.arm_paused',
      'upsell.tick.winner',
      'upsell.tick.timeout',
      'upsell.tick.budget_exceeded',
      'upsell.tick.failed',
      'upsell.alert.sent',
      'upsell.alert.failed',
      'upsell.admin.forbidden',
      'upsell.admin.stale',
      'upsell.admin.experiment.conflict',
      'upsell.admin.experiment.invalid',
      'upsell.admin.presentation.lint_failed',
    ];
    const noms: string[] = Object.values(UPSELL_LOG);
    for (const attendu of attendus) {
      expect(noms).toContain(attendu);
    }
  });

  it('les cinq journaux de la commande commencent par checkout.order.upsell_', () => {
    const noms = Object.values(CHECKOUT_ORDER_UPSELL_LOG);
    expect(noms.sort()).toEqual([
      'checkout.order.upsell_applied',
      'checkout.order.upsell_invalid',
      'checkout.order.upsell_link_failed',
      'checkout.order.upsell_quote_stale',
      'checkout.order.upsell_unavailable',
    ]);
  });
});

describe('contrats — dépendances du fichier', () => {
  it('n\'importe que zod et les types du schéma de panier', () => {
    const imports = [...SOURCE.matchAll(/^import\s+(type\s+)?[^;]*?from\s+'([^']+)';/gmu)].map((m) => ({
      typeOnly: Boolean(m[1]),
      from: m[2],
    }));
    expect(imports).toEqual([
      { typeOnly: false, from: 'zod' },
      { typeOnly: true, from: '@/lib/checkout/schemas/common' },
    ]);
    expect(SOURCE).not.toMatch(/\brequire\(|\bimport\(/u);
  });

  it('exporte les noms attendus par les autres tâches', () => {
    for (const nom of [
      'upsellSelectionSchema',
      'upsellOfferLineSchema',
      'upsellOfferPublicSchema',
      'upsellStateInputSchema',
      'upsellStateResultSchema',
      'upsellContentBlocksSchema',
      'upsellStyleSchema',
      'UPSELL_ERROR_CODES',
      'UPSELL_LOG',
      'CHECKOUT_ORDER_UPSELL_LOG',
    ]) {
      expect(contracts).toHaveProperty(nom);
    }
  });
});

describe('contrats — journal du total refusé (CO-32)', () => {
  it('checkout.order.price_mismatch est nommé ici, en fin de fichier, et la route de commande le lit ici', () => {
    expect(contracts.CHECKOUT_ORDER_PRICE_LOG).toEqual({ mismatch: 'checkout.order.price_mismatch' });
    // Ajouté sans toucher à l'existant : après le dernier bloc du lot 2.
    expect(SOURCE.indexOf('CHECKOUT_ORDER_PRICE_LOG')).toBeGreaterThan(SOURCE.indexOf('UPSELL_ADMIN_ROUTE_LOG'));
    const route = readFileSync(resolve(process.cwd(), 'src/app/api/checkout/order/route.ts'), 'utf8');
    expect(route).toContain('CHECKOUT_ORDER_PRICE_LOG.mismatch');
    expect(route).not.toContain("'checkout.order.price_mismatch'");
  });
});
