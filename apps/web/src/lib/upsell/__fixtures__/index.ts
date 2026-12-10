/**
 * Jeux d'exemple de l'upsell, pour les tests (UPS-006).
 *
 * Deux copies conformes du dossier de conception :
 *   - `exemples.json`   ← docs/upsell-duo/06-donnees/exemples.json
 *   - `cas-de-prix.csv` ← docs/upsell-duo/07-prix-commande/cas-de-prix.csv (36 cas, 24 colonnes)
 * `fixtures.test.ts` vérifie par empreinte qu'elles n'ont pas divergé.
 *
 * Les schémas `…RecordSchema` décrivent une ligne de table telle que le jeu
 * l'écrit (noms de colonnes de la base, dates en ISO). Ils sont bâtis sur les
 * schémas et les listes fermées de `contracts.ts`.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

import {
  UPSELL_ARM_STATUSES,
  UPSELL_DECISION_KINDS,
  UPSELL_DEVICES,
  UPSELL_EXPERIMENT_STATUSES,
  UPSELL_LINE_KINDS,
  UPSELL_LOCALES,
  UPSELL_OFFER_STATUSES,
  UPSELL_OFFER_TYPES,
  UPSELL_PLACEMENTS,
  UPSELL_PRESENTATION_STATUSES,
  UPSELL_STRATEGIES,
  UPSELL_TEMPLATES,
  upsellArmKeySchema,
  upsellContentSchema,
  upsellEligibilitySchema,
  upsellKeySchema,
  upsellLeadStateSchema,
  upsellOfferLinesSchema,
  upsellStyleSchema,
} from '../contracts';

const HERE = dirname(fileURLToPath(import.meta.url));

export const UPSELL_EXAMPLES_FILE = resolve(HERE, 'exemples.json');
export const UPSELL_PRICE_CASES_FILE = resolve(HERE, 'cas-de-prix.csv');

// ─────────────────────────────────────────────────────────────────────────────
// exemples.json
// ─────────────────────────────────────────────────────────────────────────────

const iso = z.string().datetime();
const cents = z.number().int().nonnegative();

export const upsellSettingsRecordSchema = z
  .object({
    id: z.literal('default'),
    enabled: z.boolean(),
    holdout_default_pct: z.number().int().min(5).max(50),
    guardrail_drop_bp: z.number().int().min(0).max(10000),
    updated_at: iso,
    updated_by: z.string().nullable(),
  })
  .strict();

export const upsellOfferRecordSchema = z
  .object({
    id: z.string().startsWith('uof_'),
    key: upsellKeySchema,
    name: z.string().min(1),
    type: z.enum(UPSELL_OFFER_TYPES),
    status: z.enum(UPSELL_OFFER_STATUSES),
    lines: upsellOfferLinesSchema,
    eligibility: upsellEligibilitySchema,
    crm_label: z.string().trim().min(1).max(60),
    max_per_order: z.number().int().min(1).max(5),
    created_at: iso,
    updated_at: iso,
    created_by: z.string().nullable(),
  })
  .strict();

export const upsellPresentationRecordSchema = z
  .object({
    id: z.string().startsWith('upr_'),
    offer_id: z.string().startsWith('uof_'),
    name: z.string().min(1),
    template: z.enum(UPSELL_TEMPLATES),
    placement: z.enum(UPSELL_PLACEMENTS),
    content: upsellContentSchema,
    style: upsellStyleSchema,
    media_id: z.string().nullable(),
    status: z.enum(UPSELL_PRESENTATION_STATUSES),
    version: z.number().int().min(1),
    published_at: iso.nullable(),
  })
  .strict();

export const upsellExperimentRecordSchema = z
  .object({
    id: z.string().startsWith('uex_'),
    key: upsellKeySchema,
    name: z.string().min(1),
    status: z.enum(UPSELL_EXPERIMENT_STATUSES),
    placement: z.enum(UPSELL_PLACEMENTS),
    strategy: z.enum(UPSELL_STRATEGIES),
    strategy_config: z.record(z.unknown()),
    holdout_pct: z.number().int().min(5).max(50),
    auto_switch: z.boolean(),
    min_days: z.number().int().min(1),
    min_per_arm: z.number().int().min(1),
    started_at: iso.nullable(),
    ended_at: iso.nullable(),
    winner_arm_id: z.string().nullable(),
    weights_updated_at: iso.nullable(),
  })
  .strict();

export const upsellArmRecordSchema = z
  .object({
    id: z.string().startsWith('uar_'),
    experiment_id: z.string().startsWith('uex_'),
    key: upsellArmKeySchema,
    label: z.string().min(1),
    is_control: z.boolean(),
    presentation_id: z.string().startsWith('upr_').nullable(),
    base_weight_bp: z.number().int().min(0).max(10000),
    weight_bp: z.number().int().min(0).max(10000),
    status: z.enum(UPSELL_ARM_STATUSES),
  })
  .strict()
  .refine((arm) => arm.is_control === (arm.presentation_id === null), {
    message: 'Le témoin n\'a pas de présentation ; les autres bras en ont une.',
  });

export const upsellAssignmentRecordSchema = z
  .object({
    _cas: z.string(),
    id: z.string().startsWith('uas_'),
    experiment_id: z.string().startsWith('uex_'),
    arm_id: z.string().startsWith('uar_'),
    chat_lead_id: z.string().min(8),
    anonymous_id: z.string().nullable(),
    locale: z.enum(UPSELL_LOCALES),
    device: z.enum(UPSELL_DEVICES).nullable(),
    assigned_at: iso,
    exposed_at: iso.nullable(),
    selected_at: iso.nullable(),
    unselected_at: iso.nullable(),
    selected_final: z.boolean(),
    order_id: z.string().nullable(),
    order_net_cents: cents.nullable(),
    upsell_cents: cents,
    forced: z.boolean(),
  })
  .strict()
  .refine((a) => (a.order_id === null) === (a.order_net_cents === null), {
    message: 'order_id et order_net_cents vont par paire.',
  });

export const upsellDecisionLogRecordSchema = z
  .object({
    id: z.string().startsWith('udl_'),
    experiment_id: z.string().startsWith('uex_'),
    at: iso,
    kind: z.enum(UPSELL_DECISION_KINDS),
    detail: z.record(z.unknown()),
    actor: z.string().min(1),
  })
  .strict();

const cartLineRecordSchema = z
  .object({
    sku: z.string().min(1),
    name: z.string().min(1),
    quantity: z.number().int().min(1),
    unitPriceCents: cents,
    kind: z.enum(UPSELL_LINE_KINDS).optional(),
  })
  .strict();

export const upsellLeadExtractSchema = z
  .object({
    _cas: z.string(),
    id: z.string().min(8),
    cart_snapshot: z
      .object({
        items: z.array(cartLineRecordSchema).min(1),
        totalCents: cents,
        discountCents: cents.optional(),
        couponCode: z.string().optional(),
        currency: z.string().length(3),
      })
      .strict(),
    cart_total_cents: cents,
    upsell_state: upsellLeadStateSchema,
  })
  .strict();

export const upsellOrderExampleSchema = z
  .object({
    _calcul: z.string(),
    orders: z
      .object({
        id: z.string().min(1),
        chat_lead_id: z.string().min(8),
        total_cents: cents,
        currency: z.string().length(3),
        coupon_code: z.string().nullable(),
        discount_cents: cents,
        shipping_cents: cents,
        shipping_mode: z.string(),
        payment_method: z.string(),
        form_id: z.string(),
        form_mode: z.string(),
        variant_key: z.string(),
        upsell_cents: cents,
        upsell_arm_id: z.string().startsWith('uar_').nullable(),
        created_at: iso,
      })
      .strict(),
    order_items: z
      .array(
        z
          .object({
            id: z.string().min(1),
            order_id: z.string().min(1),
            sku: z.string().min(1),
            name: z.string().min(1),
            quantity: z.number().int().min(1),
            unit_price_cents: cents,
            line_kind: z.enum(UPSELL_LINE_KINDS),
            upsell_offer_id: z.string().startsWith('uof_').nullable(),
            compare_at_unit_price_cents: z.number().int().positive().nullable(),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export const upsellExamplesSchema = z
  .object({
    _lisezmoi: z.string(),
    upsell_settings: upsellSettingsRecordSchema,
    upsell_offer: upsellOfferRecordSchema,
    upsell_presentation: z.array(upsellPresentationRecordSchema).min(1),
    upsell_experiment: upsellExperimentRecordSchema,
    upsell_arm: z.array(upsellArmRecordSchema).min(2),
    upsell_assignment: z.array(upsellAssignmentRecordSchema).min(1),
    chat_lead_extrait: upsellLeadExtractSchema,
    commande_a_deux_lignes: upsellOrderExampleSchema,
    upsell_decision_log: z.array(upsellDecisionLogRecordSchema).min(1),
  })
  .strict();
export type UpsellExamples = z.infer<typeof upsellExamplesSchema>;

/** Le jeu d'exemple, lu et validé. Lève si la copie ne passe plus les schémas. */
export function loadUpsellExamples(): UpsellExamples {
  return upsellExamplesSchema.parse(JSON.parse(readFileSync(UPSELL_EXAMPLES_FILE, 'utf8')));
}

// ─────────────────────────────────────────────────────────────────────────────
// cas-de-prix.csv
// ─────────────────────────────────────────────────────────────────────────────

export const UPSELL_PRICE_CASE_COLUMNS = [
  'id',
  'description',
  'prix_kit_cents',
  'qte_kit',
  'code',
  'nature_code',
  'valeur_code_cents',
  'upsell_envoye',
  'offre_etat',
  'prix_offre_sans_code_cents',
  'prix_offre_avec_code_cents',
  'qte_upsell_envoyee',
  'devis_offre',
  'prix_upsell_envoye_cents',
  'livraison_cents',
  'expected_envoye_cents',
  'http_attendu',
  'code_erreur',
  'attendu_calcule_cents',
  'discount_cents',
  'upsell_cents',
  'total_cents',
  'total_apres_renvoi_sans_upsell_cents',
  'remarque',
] as const;
export type UpsellPriceCaseColumn = (typeof UPSELL_PRICE_CASE_COLUMNS)[number];

/** Un cas tel qu'il est écrit : 24 colonnes de texte, vide = non renseigné. */
export type UpsellPriceCaseRaw = Record<UpsellPriceCaseColumn, string>;

/** Un cas lu : nombres en centimes, `null` pour une colonne vide. */
export interface UpsellPriceCase {
  id: string;
  description: string;
  prixKitCents: number;
  qteKit: number;
  code: string | null;
  natureCode: string;
  valeurCodeCents: number;
  upsellEnvoye: boolean;
  offreEtat: string | null;
  prixOffreSansCodeCents: number | null;
  prixOffreAvecCodeCents: number | null;
  qteUpsellEnvoyee: number | null;
  devisOffre: string | null;
  prixUpsellEnvoyeCents: number | null;
  livraisonCents: number;
  expectedEnvoyeCents: number;
  httpAttendu: number;
  codeErreur: string | null;
  attenduCalculeCents: number | null;
  discountCents: number | null;
  upsellCents: number | null;
  totalCents: number | null;
  totalApresRenvoiSansUpsellCents: number | null;
  remarque: string | null;
  raw: UpsellPriceCaseRaw;
}

/** Lecteur CSV minimal : virgule, guillemets doubles, guillemet doublé dans un champ. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell !== ''));
}

const text = (value: string): string | null => (value === '' ? null : value);

function int(value: string, column: string, id: string): number | null {
  if (value === '') return null;
  if (!/^-?\d+$/u.test(value)) throw new Error(`[cas de prix] ${id}.${column} : « ${value} » n'est pas un entier.`);
  return Number(value);
}

function required(value: number | null, column: string, id: string): number {
  if (value === null) throw new Error(`[cas de prix] ${id}.${column} : valeur requise.`);
  return value;
}

/** Les lignes brutes du fichier, en-tête contrôlé. Lève si une ligne n'a pas 24 colonnes. */
export function loadUpsellPriceCasesRaw(): UpsellPriceCaseRaw[] {
  const [header, ...lines] = parseCsv(readFileSync(UPSELL_PRICE_CASES_FILE, 'utf8'));
  if (header === undefined || header.join(',') !== UPSELL_PRICE_CASE_COLUMNS.join(',')) {
    throw new Error('[cas de prix] en-tête inattendu.');
  }
  return lines.map((cells, index) => {
    if (cells.length !== UPSELL_PRICE_CASE_COLUMNS.length) {
      throw new Error(`[cas de prix] ligne ${index + 2} : ${cells.length} colonnes au lieu de 24.`);
    }
    return Object.fromEntries(UPSELL_PRICE_CASE_COLUMNS.map((column, i) => [column, cells[i] ?? ''])) as UpsellPriceCaseRaw;
  });
}

/** Les 36 cas de prix, typés. */
export function loadUpsellPriceCases(): UpsellPriceCase[] {
  return loadUpsellPriceCasesRaw().map((raw) => {
    const n = (column: UpsellPriceCaseColumn) => int(raw[column], column, raw.id);
    const must = (column: UpsellPriceCaseColumn) => required(n(column), column, raw.id);
    return {
      id: raw.id,
      description: raw.description,
      prixKitCents: must('prix_kit_cents'),
      qteKit: must('qte_kit'),
      code: text(raw.code),
      natureCode: raw.nature_code,
      valeurCodeCents: must('valeur_code_cents'),
      upsellEnvoye: raw.upsell_envoye === 'oui',
      offreEtat: text(raw.offre_etat),
      prixOffreSansCodeCents: n('prix_offre_sans_code_cents'),
      prixOffreAvecCodeCents: n('prix_offre_avec_code_cents'),
      qteUpsellEnvoyee: n('qte_upsell_envoyee'),
      devisOffre: text(raw.devis_offre),
      prixUpsellEnvoyeCents: n('prix_upsell_envoye_cents'),
      livraisonCents: must('livraison_cents'),
      expectedEnvoyeCents: must('expected_envoye_cents'),
      httpAttendu: must('http_attendu'),
      codeErreur: text(raw.code_erreur),
      attenduCalculeCents: n('attendu_calcule_cents'),
      discountCents: n('discount_cents'),
      upsellCents: n('upsell_cents'),
      totalCents: n('total_cents'),
      totalApresRenvoiSansUpsellCents: n('total_apres_renvoi_sans_upsell_cents'),
      remarque: text(raw.remarque),
      raw,
    };
  });
}
