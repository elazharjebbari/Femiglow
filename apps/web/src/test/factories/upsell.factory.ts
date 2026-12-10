/**
 * Fabriques de test de l'upsell « 2e kit » (UPS-006).
 *
 * Valeurs par défaut : celles du dossier (06-donnees/exemples.json) — offre
 * « duo-maman », 9900 sans code promo et 5900 avec (AR27, AR28). Toutes
 * passent les schémas de `contracts.ts`. La sélection sort décochée : cocher
 * est toujours un geste explicite du test (D01).
 */
import type {
  UpsellContent,
  UpsellLeadState,
  UpsellOfferLine,
  UpsellOfferPublic,
  UpsellPresentation,
  UpsellSelection,
  UpsellStateInput,
  UpsellStateResult,
  UpsellStyle,
} from '@/lib/upsell/contracts';
import type {
  UpsellArmInsert,
  UpsellAssignmentInsert,
  UpsellExperimentInsert,
  UpsellOfferInsert,
  UpsellPresentationInsert,
} from '@/lib/upsell/db/schema';

import { createCounter, defineFactory } from './base';

const counter = createCounter();

/** Identifiant déterministe : préfixe + compteur sur 20 chiffres. */
const id = (prefix: string): string => `${prefix}${String(counter.next()).padStart(20, '0')}`;

export const UPSELL_TEST_SKU = 'FEMI-KIT-100';
export const UPSELL_TEST_VARIANT_ID = 'pvar_0c01jxc1yn4kjp3b';
export const UPSELL_TEST_IDS = {
  offer: 'uof_duomaman000000000001',
  presentation: 'upr_cartecasea0000000001',
  experiment: 'uex_duolancement00000001',
  controlArm: 'uar_temoin00000000000001',
  arm: 'uar_brasa000000000000001',
  lead: 'cl_exemple0000000000002',
} as const;

export const upsellOfferLineFactory = defineFactory<UpsellOfferLine>(() => ({
  sku: UPSELL_TEST_SKU,
  variantId: UPSELL_TEST_VARIANT_ID,
  quantity: 1,
  unitPriceCents: 9900,
  unitPriceWithCodeCents: 5900,
  compareAtUnitPriceCents: 9900,
  compareAtSource: 'main_net',
}));

export const upsellOfferPublicFactory = defineFactory<UpsellOfferPublic>(() => ({
  offerId: UPSELL_TEST_IDS.offer,
  key: 'duo-maman',
  type: 'extra_unit',
  crmLabel: 'Kit duo',
  currency: 'MAD',
  maxPerOrder: 1,
  lines: [upsellOfferLineFactory.build()],
  mainSkus: [],
}));

export const upsellSelectionFactory = {
  ...defineFactory<UpsellSelection>(() => ({
    experimentId: UPSELL_TEST_IDS.experiment,
    armId: UPSELL_TEST_IDS.arm,
    offerId: UPSELL_TEST_IDS.offer,
    presentationId: UPSELL_TEST_IDS.presentation,
    exposed: false,
    selected: false,
    promoCodeApplied: false,
  })),

  /** Trait — carte vue puis cochée par la cliente. */
  checked(overrides: Partial<UpsellSelection> = {}): UpsellSelection {
    return this.build({ exposed: true, selected: true, ...overrides });
  },
};

export const upsellContentFixture = (): UpsellContent => ({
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
});

export const upsellStyleFixture = (): UpsellStyle => ({ fond: 'sable', bordure: 'aucune', accent: 'sauge_profond' });

export const upsellPresentationFactory = defineFactory<UpsellPresentation>(() => ({
  presentationId: UPSELL_TEST_IDS.presentation,
  offerId: UPSELL_TEST_IDS.offer,
  template: 'carte_case',
  placement: 'step2_inline',
  content: upsellContentFixture(),
  style: upsellStyleFixture(),
  media: null,
}));

export const upsellLeadStateFactory = defineFactory<UpsellLeadState>(() => ({
  experimentId: UPSELL_TEST_IDS.experiment,
  armId: UPSELL_TEST_IDS.arm,
  offerId: UPSELL_TEST_IDS.offer,
  presentationId: UPSELL_TEST_IDS.presentation,
  exposed: false,
  selected: false,
  upsellCents: 0,
}));

export const upsellStateInputFactory = {
  /** Entrée à l'étape 2 : le serveur tire le bras (AR01). */
  assign(overrides: Partial<UpsellStateInput> = {}): UpsellStateInput {
    return { action: 'assign', locale: 'fr', device: 'mobile', ...overrides };
  },
  /** État courant : exposition et case. */
  state(overrides: Partial<UpsellStateInput> = {}): UpsellStateInput {
    return {
      action: 'state',
      experimentId: UPSELL_TEST_IDS.experiment,
      armId: UPSELL_TEST_IDS.arm,
      exposed: true,
      selected: false,
      locale: 'fr',
      device: 'mobile',
      ...overrides,
    };
  },
};

export const upsellStateResultFactory = defineFactory<UpsellStateResult>(() => ({
  applied: true,
  experimentId: UPSELL_TEST_IDS.experiment,
  armId: UPSELL_TEST_IDS.arm,
  isControl: false,
  selected: false,
  upsellCents: 0,
  cartTotalCents: 19900,
}));

// ── Lignes de base (bancs PGlite) ────────────────────────────────────────────

export const upsellOfferRowFactory = defineFactory<UpsellOfferInsert>(() => {
  const n = counter.next();
  return {
    id: id('uof_'),
    key: `offre-${n}`,
    name: `Offre ${n}`,
    type: 'extra_unit',
    status: 'active',
    lines: [upsellOfferLineFactory.build()],
    eligibility: {},
    crmLabel: 'Kit duo',
    maxPerOrder: 1,
  };
});

export const upsellPresentationRowFactory = defineFactory<UpsellPresentationInsert>(() => ({
  id: id('upr_'),
  offerId: UPSELL_TEST_IDS.offer,
  name: 'A — carte, maman ou ma sœur',
  template: 'carte_case',
  placement: 'step2_inline',
  content: upsellContentFixture(),
  style: upsellStyleFixture(),
  status: 'published',
  version: 1,
}));

export const upsellExperimentRowFactory = defineFactory<UpsellExperimentInsert>(() => {
  const n = counter.next();
  return {
    id: id('uex_'),
    key: `experience-${n}`,
    name: `Expérience ${n}`,
    status: 'draft',
    placement: 'step2_inline',
    strategy: 'fixed',
    strategyConfig: {},
    holdoutPct: 10,
    autoSwitch: false,
    minDays: 7,
    minPerArm: 400,
  };
});

export const upsellArmRowFactory = {
  ...defineFactory<UpsellArmInsert>(() => ({
    id: id('uar_'),
    experimentId: UPSELL_TEST_IDS.experiment,
    key: `bras-${counter.next()}`,
    label: 'Bras',
    isControl: false,
    presentationId: UPSELL_TEST_IDS.presentation,
    baseWeightBp: 5000,
    weightBp: 5000,
    status: 'active',
  })),

  /** Trait — bras témoin : aucune présentation. */
  control(overrides: Partial<UpsellArmInsert> = {}): UpsellArmInsert {
    return this.build({ key: 'temoin', label: 'Témoin — aucun encadré', isControl: true, presentationId: null, ...overrides });
  },
};

export const upsellAssignmentRowFactory = defineFactory<UpsellAssignmentInsert>(() => ({
  id: id('uas_'),
  experimentId: UPSELL_TEST_IDS.experiment,
  armId: UPSELL_TEST_IDS.arm,
  chatLeadId: UPSELL_TEST_IDS.lead,
  locale: 'fr',
  device: 'mobile',
}));

/** Remet le compteur à zéro (à appeler dans `beforeEach` pour des identifiants stables). */
export function resetUpsellFactories(): void {
  counter.reset();
}
