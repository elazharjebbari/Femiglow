// @vitest-environment node
/**
 * Jeux d'exemple de l'upsell (UPS-006) : ils se chargent, passent les schémas
 * de contracts.ts, et sont identiques aux fichiers du dossier de conception.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { beforeEach, describe, expect, it } from 'vitest';

import {
  UPSELL_STRATEGY_CONFIG_SCHEMAS,
  upsellLeadStateSchema,
  upsellOfferLineSchema,
  upsellOfferPublicSchema,
  upsellPresentationSchema,
  upsellSelectionSchema,
  upsellStateInputSchema,
  upsellStateResultSchema,
} from '@/lib/upsell/contracts';
import {
  UPSELL_TEST_IDS,
  resetUpsellFactories,
  upsellArmRowFactory,
  upsellAssignmentRowFactory,
  upsellExperimentRowFactory,
  upsellLeadStateFactory,
  upsellOfferLineFactory,
  upsellOfferPublicFactory,
  upsellOfferRowFactory,
  upsellPresentationFactory,
  upsellPresentationRowFactory,
  upsellSelectionFactory,
  upsellStateInputFactory,
  upsellStateResultFactory,
} from '@/test/factories/upsell.factory';

import {
  UPSELL_EXAMPLES_FILE,
  UPSELL_PRICE_CASES_FILE,
  UPSELL_PRICE_CASE_COLUMNS,
  loadUpsellExamples,
  loadUpsellPriceCases,
  loadUpsellPriceCasesRaw,
  parseCsv,
  upsellArmRecordSchema,
  upsellAssignmentRecordSchema,
  upsellDecisionLogRecordSchema,
  upsellExamplesSchema,
  upsellExperimentRecordSchema,
  upsellLeadExtractSchema,
  upsellOfferRecordSchema,
  upsellOrderExampleSchema,
  upsellPresentationRecordSchema,
  upsellSettingsRecordSchema,
} from './index';

const DOSSIER = resolve(__dirname, '../../../../../../docs/upsell-duo');
const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

describe('copies conformes au dossier (empreinte)', () => {
  it('exemples.json est identique à 06-donnees/exemples.json', () => {
    expect(sha256(UPSELL_EXAMPLES_FILE)).toBe(sha256(resolve(DOSSIER, '06-donnees/exemples.json')));
  });

  it('cas-de-prix.csv est identique à 07-prix-commande/cas-de-prix.csv', () => {
    expect(sha256(UPSELL_PRICE_CASES_FILE)).toBe(sha256(resolve(DOSSIER, '07-prix-commande/cas-de-prix.csv')));
  });
});

describe('exemples.json', () => {
  const brut = JSON.parse(readFileSync(UPSELL_EXAMPLES_FILE, 'utf8')) as Record<string, unknown>;

  it('le jeu entier passe, sans clé inconnue', () => {
    expect(upsellExamplesSchema.safeParse(brut).error?.issues ?? []).toEqual([]);
    expect(Object.keys(loadUpsellExamples())).toHaveLength(Object.keys(brut).length);
  });

  it.each([
    ['upsell_settings', upsellSettingsRecordSchema],
    ['upsell_offer', upsellOfferRecordSchema],
    ['upsell_experiment', upsellExperimentRecordSchema],
    ['chat_lead_extrait', upsellLeadExtractSchema],
    ['commande_a_deux_lignes', upsellOrderExampleSchema],
  ] as const)('%s passe son schéma', (cle, schema) => {
    expect(schema.safeParse(brut[cle]).error?.issues ?? []).toEqual([]);
  });

  it.each([
    ['upsell_presentation', upsellPresentationRecordSchema, 3],
    ['upsell_arm', upsellArmRecordSchema, 4],
    ['upsell_assignment', upsellAssignmentRecordSchema, 4],
    ['upsell_decision_log', upsellDecisionLogRecordSchema, 1],
  ] as const)('chaque objet de %s passe son schéma', (cle, schema, attendu) => {
    const liste = brut[cle] as unknown[];
    expect(liste).toHaveLength(attendu);
    for (const objet of liste) {
      expect(schema.safeParse(objet).error?.issues ?? []).toEqual([]);
    }
  });

  it('les colonnes jsonb passent les schémas de contracts.ts', () => {
    const exemples = loadUpsellExamples();
    for (const line of exemples.upsell_offer.lines) {
      expect(upsellOfferLineSchema.safeParse(line).success).toBe(true);
    }
    expect(upsellLeadStateSchema.safeParse(exemples.chat_lead_extrait.upsell_state).success).toBe(true);
    const { strategy, strategy_config: config } = exemples.upsell_experiment;
    expect(UPSELL_STRATEGY_CONFIG_SCHEMAS[strategy].safeParse(config).success).toBe(true);
  });

  it('le jeu est cohérent : deux prix, un témoin, parts à 10 000, 99 + 59 = 158', () => {
    const exemples = loadUpsellExamples();
    expect(exemples.upsell_offer.lines[0]).toMatchObject({ unitPriceCents: 9900, unitPriceWithCodeCents: 5900 });
    expect(exemples.upsell_arm.filter((arm) => arm.is_control)).toHaveLength(1);
    expect(exemples.upsell_arm.reduce((sum, arm) => sum + arm.weight_bp, 0)).toBe(10000);
    const { orders, order_items: items } = exemples.commande_a_deux_lignes;
    const main = items.filter((i) => i.line_kind === 'main').reduce((s, i) => s + i.unit_price_cents * i.quantity, 0);
    const upsell = items.filter((i) => i.line_kind === 'upsell').reduce((s, i) => s + i.unit_price_cents * i.quantity, 0);
    expect(upsell).toBe(orders.upsell_cents);
    expect(main - orders.discount_cents + upsell).toBe(15800);
    expect(main - orders.discount_cents + upsell + orders.shipping_cents).toBe(orders.total_cents);
    const lie = exemples.upsell_assignment.find((a) => a.order_id === orders.id);
    expect(lie).toMatchObject({ order_net_cents: 15800, upsell_cents: 5900, selected_final: true });
  });
});

describe('cas-de-prix.csv', () => {
  it('36 cas, 24 colonnes chacun', () => {
    const lignes = parseCsv(readFileSync(UPSELL_PRICE_CASES_FILE, 'utf8'));
    expect(lignes).toHaveLength(37);
    for (const ligne of lignes) expect(ligne).toHaveLength(24);
    expect(lignes[0]).toEqual([...UPSELL_PRICE_CASE_COLUMNS]);
    expect(UPSELL_PRICE_CASE_COLUMNS).toHaveLength(24);

    const bruts = loadUpsellPriceCasesRaw();
    expect(bruts).toHaveLength(36);
    for (const brut of bruts) expect(Object.keys(brut)).toHaveLength(24);
    expect(bruts.map((b) => b.id)).toEqual(Array.from({ length: 36 }, (_, i) => `P${String(i + 1).padStart(2, '0')}`));
  });

  it('les 36 cas se chargent typés', () => {
    const cas = loadUpsellPriceCases();
    expect(cas).toHaveLength(36);
    for (const c of cas) {
      expect(Number.isInteger(c.prixKitCents)).toBe(true);
      expect(Number.isInteger(c.expectedEnvoyeCents)).toBe(true);
      expect([200, 201, 400, 409, 422]).toContain(c.httpAttendu);
      expect(c.codeErreur === null).toBe(c.httpAttendu === 200 || c.httpAttendu === 201);
    }
    expect(cas.filter((c) => c.upsellEnvoye)).toHaveLength(31);
    // 23 depuis la revue I6 : P15 (devis valable, prix changé) est honoré au prix du devis.
    expect(cas.filter((c) => c.httpAttendu === 201)).toHaveLength(23);
  });

  it('les cas du brief : P03 (99 + 59 = 158) et P04 (199 + 99 = 298)', () => {
    const cas = new Map(loadUpsellPriceCases().map((c) => [c.id, c]));
    expect(cas.get('P03')).toMatchObject({
      code: 'GLOW99',
      valeurCodeCents: 10000,
      prixUpsellEnvoyeCents: 5900,
      expectedEnvoyeCents: 15800,
      upsellCents: 5900,
      totalCents: 19300,
    });
    expect(cas.get('P04')).toMatchObject({ code: null, expectedEnvoyeCents: 29800, upsellCents: 9900, totalCents: 33300 });
    expect(cas.get('P36')).toMatchObject({ prixOffreAvecCodeCents: null, upsellCents: 9900, expectedEnvoyeCents: 19800 });
  });

  it('chaque cas créé (201) tient l\'égalité du total hors livraison', () => {
    for (const c of loadUpsellPriceCases().filter((k) => k.httpAttendu === 201)) {
      const main = c.prixKitCents * c.qteKit;
      const net = main - (c.discountCents ?? 0) + (c.upsellCents ?? 0);
      expect(net, c.id).toBe(c.attenduCalculeCents);
      expect(net + c.livraisonCents, c.id).toBe(c.totalCents);
    }
  });

  it('parseCsv lit les guillemets, les virgules et les guillemets doublés', () => {
    expect(parseCsv('a,b\n"x, y","il dit ""oui"""\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'il dit "oui"'],
    ]);
  });
});

describe('fabriques de test', () => {
  beforeEach(() => resetUpsellFactories());

  it('les valeurs par défaut passent les schémas de contracts.ts', () => {
    expect(upsellOfferLineSchema.safeParse(upsellOfferLineFactory.build()).success).toBe(true);
    expect(upsellOfferPublicSchema.safeParse(upsellOfferPublicFactory.build()).success).toBe(true);
    expect(upsellSelectionSchema.safeParse(upsellSelectionFactory.build()).success).toBe(true);
    expect(upsellSelectionSchema.safeParse(upsellSelectionFactory.checked()).success).toBe(true);
    expect(upsellPresentationSchema.safeParse(upsellPresentationFactory.build()).success).toBe(true);
    expect(upsellLeadStateSchema.safeParse(upsellLeadStateFactory.build()).success).toBe(true);
    expect(upsellStateInputSchema.safeParse(upsellStateInputFactory.assign()).success).toBe(true);
    expect(upsellStateInputSchema.safeParse(upsellStateInputFactory.state()).success).toBe(true);
    expect(upsellStateResultSchema.safeParse(upsellStateResultFactory.build()).success).toBe(true);
  });

  it('la sélection sort décochée ; seule checked() coche (D01)', () => {
    expect(upsellSelectionFactory.build()).toMatchObject({ selected: false, exposed: false, promoCodeApplied: false });
    expect(upsellSelectionFactory.checked()).toMatchObject({ selected: true, exposed: true });
    expect(upsellStateInputFactory.state().selected).toBe(false);
    expect(upsellLeadStateFactory.build().selected).toBe(false);
  });

  it('les fabriques reprennent l\'offre du dossier', () => {
    const exemples = loadUpsellExamples();
    expect(upsellOfferPublicFactory.build().lines[0]).toEqual(exemples.upsell_offer.lines[0]);
    expect(upsellOfferPublicFactory.build()).toMatchObject({
      offerId: exemples.upsell_offer.id,
      key: exemples.upsell_offer.key,
      crmLabel: exemples.upsell_offer.crm_label,
    });
    expect(UPSELL_TEST_IDS.experiment).toBe(exemples.upsell_experiment.id);
  });

  it('les lignes de base ont des identifiants distincts et le bon préfixe', () => {
    const offres = upsellOfferRowFactory.buildMany(3);
    expect(new Set(offres.map((o) => o.id)).size).toBe(3);
    expect(new Set(offres.map((o) => o.key)).size).toBe(3);
    for (const offre of offres) expect(offre.id).toMatch(/^uof_\d{20}$/u);
    expect(upsellPresentationRowFactory.build().id).toMatch(/^upr_/u);
    expect(upsellExperimentRowFactory.build().id).toMatch(/^uex_/u);
    expect(upsellAssignmentRowFactory.build().id).toMatch(/^uas_/u);
    expect(upsellArmRowFactory.build()).toMatchObject({ isControl: false });
    expect(upsellArmRowFactory.build().presentationId).not.toBeNull();
    expect(upsellArmRowFactory.control()).toMatchObject({ isControl: true, presentationId: null, key: 'temoin' });
  });
});
