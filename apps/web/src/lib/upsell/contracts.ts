/**
 * Contrats de l'upsell « 2e kit » — types, schémas Zod, codes d'erreur et noms
 * de journaux partagés par tout le module (UPS-003).
 *
 * Fait foi pour les noms : `docs/upsell-duo/00-cadrage/referentiel.yaml`
 * (section `arbitrages` d'abord, AR01 à AR31).
 *
 * Règles de ce fichier (qualite-code.md, D10) :
 *   - il n'importe que `zod` et les TYPES du schéma de panier du tunnel ;
 *   - il ne dépend d'aucun autre fichier de `src/lib/upsell/` ;
 *   - après le lot 0, toute modification passe par le chef d'orchestre ;
 *   - aucun champ ne permet une case cochée d'avance (D01) : la sélection
 *     n'a ni valeur par défaut « vraie », ni réglage qui la pose ;
 *   - argent en centimes entiers (`…Cents`), jamais de devise dans un texte.
 */
import { z } from 'zod';

import type { CartSnapshot } from '@/lib/checkout/schemas/common';

// ─────────────────────────────────────────────────────────────────────────────
// 1. Listes fermées — les mêmes que les contraintes CHECK de la migration 0089
// ─────────────────────────────────────────────────────────────────────────────

/** Préfixes d'identifiants (préfixe + nanoid, comme le reste du projet). */
export const UPSELL_ID_PREFIXES = {
  offer: 'uof_',
  presentation: 'upr_',
  experiment: 'uex_',
  arm: 'uar_',
  assignment: 'uas_',
  decisionLog: 'udl_',
} as const;

/** Identifiant de la seule ligne de `upsell_settings`. */
export const UPSELL_SETTINGS_ID = 'default';

export const UPSELL_OFFER_TYPES = ['extra_unit', 'other_product'] as const;
export type UpsellOfferType = (typeof UPSELL_OFFER_TYPES)[number];

export const UPSELL_OFFER_STATUSES = ['draft', 'active', 'archived'] as const;
export type UpsellOfferStatus = (typeof UPSELL_OFFER_STATUSES)[number];

export const UPSELL_PRESENTATION_STATUSES = ['draft', 'published', 'archived'] as const;
export type UpsellPresentationStatus = (typeof UPSELL_PRESENTATION_STATUSES)[number];

/** Gabarits (`upsell_presentation.template`). */
export const UPSELL_TEMPLATES = ['carte_case', 'carte_photo', 'bascule_duo', 'ligne_discrete'] as const;
export type UpsellTemplate = (typeof UPSELL_TEMPLATES)[number];

/** Emplacements. Seul `step2_inline` est servi en version 1. */
export const UPSELL_PLACEMENTS = ['step2_inline', 'after_confirm', 'thank_you'] as const;
export type UpsellPlacement = (typeof UPSELL_PLACEMENTS)[number];
export const UPSELL_PLACEMENT_V1: UpsellPlacement = 'step2_inline';

export const UPSELL_EXPERIMENT_STATUSES = ['draft', 'running', 'paused', 'completed'] as const;
export type UpsellExperimentStatus = (typeof UPSELL_EXPERIMENT_STATUSES)[number];

/** Stratégies de trafic (D10). */
export const UPSELL_STRATEGIES = ['fixed', 'test_and_roll', 'thompson'] as const;
export type UpsellStrategy = (typeof UPSELL_STRATEGIES)[number];

export const UPSELL_ARM_STATUSES = ['active', 'paused', 'winner', 'stopped'] as const;
export type UpsellArmStatus = (typeof UPSELL_ARM_STATUSES)[number];

/** `upsell_decision_log.kind` — `alert` ajoutée par le référentiel (noms_ajoutes). */
export const UPSELL_DECISION_KINDS = ['weights', 'pause_arm', 'winner', 'manual', 'rollback', 'alert'] as const;
export type UpsellDecisionKind = (typeof UPSELL_DECISION_KINDS)[number];

/** Langue d'affichage enregistrée sur une affectation. */
export const UPSELL_LOCALES = ['fr', 'ar', 'en'] as const;
export type UpsellLocale = (typeof UPSELL_LOCALES)[number];

/** Langues de contenu d'une présentation (l'anglais affiche le français). */
export const UPSELL_CONTENT_LOCALES = ['fr', 'ar'] as const;
export type UpsellContentLocale = (typeof UPSELL_CONTENT_LOCALES)[number];

export const UPSELL_DEVICES = ['mobile', 'tablet', 'desktop'] as const;
export type UpsellDevice = (typeof UPSELL_DEVICES)[number];

/** Nature d'une ligne de commande (`order_items.line_kind`, `items[].kind`). Absent = `main`. */
export const UPSELL_LINE_KINDS = ['main', 'upsell'] as const;
export type UpsellLineKind = (typeof UPSELL_LINE_KINDS)[number];

/** Origine du prix de référence d'une ligne d'offre (AR19). */
export const UPSELL_COMPARE_AT_SOURCES = ['fixed', 'main_net'] as const;
export type UpsellCompareAtSource = (typeof UPSELL_COMPARE_AT_SOURCES)[number];

export const UPSELL_ELIGIBILITY_COUPON_MODES = ['any', 'with', 'without'] as const;
export type UpsellEligibilityCouponMode = (typeof UPSELL_ELIGIBILITY_COUPON_MODES)[number];

export const UPSELL_ELIGIBILITY_CITY_MODES = ['all', 'include', 'exclude'] as const;
export type UpsellEligibilityCityMode = (typeof UPSELL_ELIGIBILITY_CITY_MODES)[number];

/** Cas de prix en cours (AR28) : un code promo valide est appliqué, ou non. */
export const UPSELL_PRICE_CASES = ['with_code', 'no_code'] as const;
export type UpsellPriceCase = (typeof UPSELL_PRICE_CASES)[number];

// ─────────────────────────────────────────────────────────────────────────────
// 2. Contenu d'une présentation : blocs, variables, style
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Clés de `upsell_presentation.content.<langue>` (référentiel > blocs_de_contenu,
 * AR11 : `prix` et `prix_reference` sont deux blocs distincts). Les quatre
 * dernières sont propres à un gabarit (`bascule_duo`, `carte_photo`).
 */
export const UPSELL_BLOCK_KEYS = [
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
] as const;
export type UpsellBlockKey = (typeof UPSELL_BLOCK_KEYS)[number];

/** Blocs lus par chaque gabarit (04-experience-cliente/composants.md §5). */
export const UPSELL_TEMPLATE_BLOCKS: Readonly<Record<UpsellTemplate, readonly UpsellBlockKey[]>> = {
  carte_case: ['titre', 'prix', 'prix_reference', 'assurance', 'titre_coche', 'detail_coche'],
  carte_photo: ['titre', 'prix', 'prix_reference', 'assurance', 'titre_coche', 'detail_coche', 'image_alt'],
  bascule_duo: [
    'option_legende',
    'option_un',
    'option_un_detail',
    'option_deux',
    'option_deux_detail',
    'prix',
    'prix_reference',
  ],
  ligne_discrete: ['titre', 'prix', 'prix_reference', 'titre_coche'],
};

/** Variables de texte, sans les accolades : `{{prix}}` s'écrit `prix`. */
export const UPSELL_TEXT_VARIABLES = [
  'prix',
  'prix_reference',
  'economie',
  'total',
  'prix_par_kit',
  'ville',
  'prenom',
  'nb_kits',
  'taux_prise',
] as const;
export type UpsellTextVariable = (typeof UPSELL_TEXT_VARIABLES)[number];

/** Variables qui sont des montants : rendues par le formateur de prix, jamais en dur (AR12). */
export const UPSELL_AMOUNT_VARIABLES = ['prix', 'prix_reference', 'economie', 'total', 'prix_par_kit'] as const;
export type UpsellAmountVariable = (typeof UPSELL_AMOUNT_VARIABLES)[number];

/**
 * Valeurs des variables pour le cas en cours (AR30). Montants en centimes ;
 * `null` = valeur indisponible (rien à barrer, taux non mesuré, champ non saisi).
 */
export interface UpsellVariables {
  prix: number;
  prix_reference: number | null;
  economie: number | null;
  total: number;
  prix_par_kit: number | null;
  nb_kits: number;
  ville: string | null;
  prenom: string | null;
  taux_prise: number | null;
}

/** Longueur maximale d'un bloc rangé. Les limites éditoriales (60, 70…) sont celles de `content-lint`. */
export const UPSELL_BLOCK_MAX_LENGTH = 300;

const blockTextSchema = z.string().max(UPSELL_BLOCK_MAX_LENGTH);

/** Marque « relu par une personne native » (`content.ar._relu`). */
export const upsellContentReviewSchema = z.object({ par: z.string().min(1).max(120), le: z.string().min(1).max(40) }).strict();
export type UpsellContentReview = z.infer<typeof upsellContentReviewSchema>;

/** Blocs d'une langue. Tous facultatifs : un brouillon peut être incomplet ; la publication contrôle. */
export const upsellContentBlocksSchema = z
  .object({
    titre: blockTextSchema.optional(),
    prix: blockTextSchema.optional(),
    prix_reference: blockTextSchema.optional(),
    assurance: blockTextSchema.optional(),
    titre_coche: blockTextSchema.optional(),
    detail_coche: blockTextSchema.optional(),
    option_un: blockTextSchema.optional(),
    option_deux: blockTextSchema.optional(),
    option_un_detail: blockTextSchema.optional(),
    option_deux_detail: blockTextSchema.optional(),
    option_legende: blockTextSchema.optional(),
    image_alt: blockTextSchema.optional(),
    _relu: upsellContentReviewSchema.optional(),
  })
  .strict();
export type UpsellContentBlocks = z.infer<typeof upsellContentBlocksSchema>;

/** `upsell_presentation.content` : blocs par langue. */
export const upsellContentSchema = z
  .object({
    fr: upsellContentBlocksSchema.optional(),
    ar: upsellContentBlocksSchema.optional(),
  })
  .strict();
export type UpsellContent = z.infer<typeof upsellContentSchema>;

/** Style : liste fermée de la charte (regles.yaml > D1-style, AR17). */
export const UPSELL_STYLE_FONDS = ['ivoire', 'sable', 'sauge_pale', 'rose_poudre'] as const;
export type UpsellStyleFond = (typeof UPSELL_STYLE_FONDS)[number];

export const UPSELL_STYLE_BORDURES = ['aucune', 'fine', 'pointilles'] as const;
export type UpsellStyleBordure = (typeof UPSELL_STYLE_BORDURES)[number];

export const UPSELL_STYLE_ACCENTS = ['sauge_profond', 'or_poudre', 'encre'] as const;
export type UpsellStyleAccent = (typeof UPSELL_STYLE_ACCENTS)[number];

/**
 * `upsell_presentation.style`. Les trois listes sont fermées ici ; la règle
 * croisée « bordure = aucune si le fond n'est pas ivoire » (AR17) est une règle
 * bloquante de publication (`D1-style`, content-lint), pas un refus du schéma :
 * un brouillon peut la franchir.
 */
export const upsellStyleSchema = z
  .object({
    fond: z.enum(UPSELL_STYLE_FONDS),
    bordure: z.enum(UPSELL_STYLE_BORDURES),
    accent: z.enum(UPSELL_STYLE_ACCENTS),
  })
  .strict();
export type UpsellStyle = z.infer<typeof upsellStyleSchema>;

/** Présentation telle que la page la passe au formulaire (gabarit, contenu, style, média). */
export const upsellPresentationSchema = z
  .object({
    presentationId: z.string().min(8).max(60),
    offerId: z.string().min(8).max(60),
    template: z.enum(UPSELL_TEMPLATES),
    placement: z.enum(UPSELL_PLACEMENTS),
    content: upsellContentSchema,
    style: upsellStyleSchema,
    media: z.object({ src: z.string().min(1).max(2000), alt: z.string().max(UPSELL_BLOCK_MAX_LENGTH) }).strict().nullable(),
  })
  .strict();
export type UpsellPresentation = z.infer<typeof upsellPresentationSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// 3. Offre : lignes, éligibilité, offre publique
// ─────────────────────────────────────────────────────────────────────────────

const centsPositive = z.number().int().positive();

/**
 * Une ligne de `upsell_offer.lines` (06-donnees/schema.md §3.1), avec le devis
 * signé quand la page la sert. Deux prix (AR28) : `unitPriceCents` SANS code
 * promo, `unitPriceWithCodeCents` AVEC un code promo valide (nul = même prix).
 */
/**
 * Plancher d'un prix d'offre, en centimes (revue indépendante, constat I5) :
 * 100 = 1,00 MAD. Une faute de frappe (59 au lieu de 5900) est refusée par le
 * serveur, à l'écriture de l'offre (routes d'admin) comme à sa lecture (page
 * servie, commande) : ce schéma est le même partout.
 */
export const UPSELL_MIN_UNIT_PRICE_CENTS = 100;

export const upsellOfferLineSchema = z
  .object({
    sku: z.string().min(1).max(80),
    variantId: z.string().min(8).max(120).optional(),
    quantity: z.number().int().min(1).max(99),
    unitPriceCents: centsPositive,
    unitPriceWithCodeCents: centsPositive.nullable(),
    compareAtUnitPriceCents: centsPositive.nullable(),
    compareAtSource: z.enum(UPSELL_COMPARE_AT_SOURCES),
    priceQuote: z.string().min(10).max(1000).optional(),
  })
  .strict()
  .superRefine((line, ctx) => {
    // Plancher (I5) : les deux prix sont des entiers d'au moins 100 centimes.
    for (const key of ['unitPriceCents', 'unitPriceWithCodeCents'] as const) {
      const value = line[key];
      if (value !== null && value < UPSELL_MIN_UNIT_PRICE_CENTS) {
        ctx.addIssue({
          code: z.ZodIssueCode.too_small,
          minimum: UPSELL_MIN_UNIT_PRICE_CENTS,
          type: 'number',
          inclusive: true,
          path: [key],
          message: `Le prix doit être d'au moins ${UPSELL_MIN_UNIT_PRICE_CENTS} centimes (1,00). Un prix se saisit en centimes : 5900 pour 59,00.`,
        });
      }
    }
    if (line.unitPriceWithCodeCents !== null && line.unitPriceWithCodeCents > line.unitPriceCents) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['unitPriceWithCodeCents'],
        message: 'Le prix avec code doit être compris entre 1 et le prix sans code.',
      });
    }
    // Prix de référence fixe : strictement au-dessus du prix. En `main_net`, la
    // valeur n'est qu'un exemple pour l'aperçu de l'admin : elle n'est pas comparée.
    if (
      line.compareAtSource === 'fixed' &&
      line.compareAtUnitPriceCents !== null &&
      line.compareAtUnitPriceCents <= line.unitPriceCents
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['compareAtUnitPriceCents'],
        message: 'Le prix de référence fixe doit être strictement supérieur au prix.',
      });
    }
  });
export interface UpsellOfferLine {
  sku: string;
  variantId?: string;
  /** ≥ 1 */
  quantity: number;
  /** > 0 — prix SANS code promo (9900). */
  unitPriceCents: number;
  /** Prix AVEC code promo (5900) ; nul = même prix (AR28). */
  unitPriceWithCodeCents: number | null;
  compareAtUnitPriceCents: number | null;
  compareAtSource: UpsellCompareAtSource;
  /** Devis d'offre signé (porte les deux prix), absent sans secret. */
  priceQuote?: string;
}

/** `upsell_offer.lines` : au moins une ligne. */
export const upsellOfferLinesSchema = z.array(upsellOfferLineSchema).min(1).max(5);

/**
 * `upsell_offer.eligibility` (06-donnees/schema.md §3.2). Une clé absente ou une
 * liste vide veut dire « pas de condition ».
 */
export const upsellEligibilitySchema = z
  .object({
    locales: z.array(z.enum(UPSELL_LOCALES)).max(UPSELL_LOCALES.length).default([]),
    devices: z.array(z.enum(UPSELL_DEVICES)).max(UPSELL_DEVICES.length).default([]),
    coupon: z.enum(UPSELL_ELIGIBILITY_COUPON_MODES).default('any'),
    cities: z
      .object({
        mode: z.enum(UPSELL_ELIGIBILITY_CITY_MODES).default('all'),
        slugs: z.array(z.string().min(1).max(120)).max(500).default([]),
      })
      .strict()
      .default({}),
    mainSkus: z.array(z.string().min(1).max(80)).max(50).default([]),
  })
  .strict();
export type UpsellEligibility = z.infer<typeof upsellEligibilitySchema>;

/** Clé lisible d'une offre ou d'une expérience : minuscules, chiffres, tirets, 2 à 40 caractères (même règle que le CHECK). */
export const upsellKeySchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{1,39}$/u, 'Clé invalide : minuscules, chiffres, tirets, 2 à 40 caractères.');

/** Clé d'un bras (`temoin`, `a`, `b`) : 1 à 40 caractères (même règle que le CHECK). */
export const upsellArmKeySchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,39}$/u, 'Clé de bras invalide : minuscules, chiffres, tirets, 1 à 40 caractères.');

/** Offre telle que la page la sert au navigateur. Aucun champ de précochage (D01). */
export const upsellOfferPublicSchema = z
  .object({
    offerId: z.string().min(8).max(60),
    key: upsellKeySchema,
    type: z.enum(UPSELL_OFFER_TYPES),
    crmLabel: z.string().min(1).max(60),
    currency: z.string().length(3),
    maxPerOrder: z.number().int().min(1).max(5),
    lines: upsellOfferLinesSchema,
    mainSkus: z.array(z.string().min(1).max(80)).max(50),
  })
  .strict();
export interface UpsellOfferPublic {
  offerId: string;
  key: string;
  type: UpsellOfferType;
  /** « Kit duo » */
  crmLabel: string;
  /** « MAD » */
  currency: string;
  maxPerOrder: number;
  lines: UpsellOfferLine[];
  /** Vide = pas de condition sur le panier. */
  mainSkus: string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. Sélection (store version 4), état de la fiche, panier composé
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Sélection rangée à part dans le store (D05). Identifiants et booléens
 * seulement : aucun prix n'est persisté. `selected` n'a aucune valeur par
 * défaut : elle est posée à `false` par l'affectation, puis par la cliente.
 */
export const upsellSelectionSchema = z
  .object({
    experimentId: z.string().min(1).max(60),
    armId: z.string().min(1).max(60),
    offerId: z.string().min(1).max(60),
    presentationId: z.string().min(1).max(60),
    exposed: z.boolean(),
    selected: z.boolean(),
    promoCodeApplied: z.boolean(),
  })
  .strict();
export interface UpsellSelection {
  experimentId: string;
  armId: string;
  /** Offre du bras au moment de la coche. */
  offerId: string;
  presentationId: string;
  exposed: boolean;
  selected: boolean;
  /**
   * AR28 : vrai quand un code promo valide est appliqué (saisi, ou venu du lien
   * d'accès : AR31). Un crédit de fidélité le laisse à faux.
   */
  promoCodeApplied: boolean;
}

/** `chat_lead.upsell_state` (06-donnees/schema.md §3.3). `offerId` et `presentationId` nuls pour le témoin. */
export const upsellLeadStateSchema = z
  .object({
    experimentId: z.string().min(8).max(60),
    armId: z.string().min(8).max(60),
    offerId: z.string().min(8).max(60).nullable(),
    presentationId: z.string().min(8).max(60).nullable(),
    exposed: z.boolean(),
    selected: z.boolean(),
    upsellCents: z.number().int().nonnegative(),
  })
  .strict();
export type UpsellLeadState = z.infer<typeof upsellLeadStateSchema>;

/** Pourquoi `composeCart` n'a rien ajouté. */
export const COMPOSE_REASONS = [
  'no_selection',
  'not_selected',
  'no_offer',
  'offer_mismatch',
  'empty_cart',
  'currency_mismatch',
  'ineligible_cart',
] as const;
export type ComposeReason = (typeof COMPOSE_REASONS)[number];

/** Résultat de `composeCart(panierServeur, selection, offre)` (07-prix-commande/compose-cart.md). */
export interface ComposedCart {
  /** Lignes principales puis lignes d'upsell (`kind: 'upsell'`). */
  cart: CartSnapshot;
  /** Σ lignes principales — base du plafond de remise (AR06). */
  mainSubtotalCents: number;
  /** 0 si rien n'est ajouté. */
  upsellCents: number;
  /** Σ quantités, toutes lignes. */
  units: number;
  upsellApplied: boolean;
  /** Pourquoi rien n'a été ajouté ; nul si ajouté. */
  reason: ComposeReason | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. Routes publiques : PATCH …/upsell et champs ajoutés à la commande
// ─────────────────────────────────────────────────────────────────────────────

export const UPSELL_STATE_ACTIONS = ['assign', 'state'] as const;
export type UpsellStateAction = (typeof UPSELL_STATE_ACTIONS)[number];

/**
 * Corps de `PATCH /api/checkout/lead/[leadId]/upsell` (contrat-api.yaml).
 *   - `assign` : entrée à l'étape 2, le SERVEUR tire le bras (AR01) ;
 *   - `state`  : exposition et coche ; `exposed` et `selected` sont requis.
 * Aucun prix n'est accepté du navigateur.
 */
export const upsellStateInputSchema = z
  .object({
    action: z.enum(UPSELL_STATE_ACTIONS),
    experimentId: z.string().min(8).max(60).optional(),
    armId: z.string().min(8).max(60).optional(),
    exposed: z.boolean().optional(),
    selected: z.boolean().optional(),
    /** Code promo appliqué dans le navigateur, ou nul. Le serveur le revalide (AR28). */
    couponCode: z.string().trim().min(3).max(40).nullable().optional(),
    /** Recette seulement (AR21) : clé de bras de `?upsell=<clé de bras>`. Sans `forcedArmToken` valide, elle ne force rien (revue I3). */
    forcedArmKey: z.string().min(1).max(40).optional(),
    /** Recette seulement : jeton `k` du lien de recette, vérifié par le serveur (HMAC, revue I3). */
    forcedArmToken: z.string().min(1).max(64).optional(),
    locale: z.enum(UPSELL_LOCALES),
    device: z.enum(UPSELL_DEVICES).optional(),
    anonymousId: z.string().min(1).max(120).optional(),
  })
  .strict()
  .superRefine((input, ctx) => {
    if (input.action !== 'state') return;
    for (const key of ['exposed', 'selected'] as const) {
      if (typeof input[key] !== 'boolean') {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: 'Requis pour l\'action « state ».' });
      }
    }
  });
export type UpsellStateInput = z.infer<typeof upsellStateInputSchema>;

/** Raisons d'un `applied: false` (toujours en 200). */
export const UPSELL_STATE_SKIP_REASONS = [
  'upsell_off',
  'lead_not_found',
  'lead_frozen',
  'experiment_not_running',
  'unknown_arm',
  'offer_unavailable',
  'not_eligible',
  'storage_error',
] as const;
export type UpsellStateSkipReason = (typeof UPSELL_STATE_SKIP_REASONS)[number];

/** Réponse de `PATCH …/upsell`. Le bras renvoyé fait autorité (AR01). */
export const upsellStateResultSchema = z.object({
  applied: z.boolean(),
  experimentId: z.string().nullable().optional(),
  isControl: z.boolean().optional(),
  reason: z.enum(UPSELL_STATE_SKIP_REASONS).optional(),
  armId: z.string().nullable(),
  selected: z.boolean(),
  upsellCents: z.number().int().nonnegative(),
  cartTotalCents: z.number().int().nonnegative().nullable(),
});
export type UpsellStateResult = z.infer<typeof upsellStateResultSchema>;

/** `items[].kind` de la commande. Absent = `main`. */
export const upsellLineKindSchema = z.enum(UPSELL_LINE_KINDS);

/** Champ `upsell` de `POST /api/checkout/order` : bras de la fiche tel que reçu du serveur. */
export const upsellOrderRefSchema = z.object({
  experimentId: z.string().min(8).max(60),
  armId: z.string().min(8).max(60),
});
export type UpsellOrderRef = z.infer<typeof upsellOrderRefSchema>;

/**
 * Contenu du devis signé d'une ligne d'offre (07-prix-commande/devis-offre.md §2).
 * Il porte les DEUX prix ; il ne dit pas lequel s'applique.
 */
export const upsellQuoteSchema = z
  .object({
    v: z.literal(1),
    k: z.literal('upsell'),
    off: z.string().min(8).max(60),
    sku: z.string().min(1).max(80),
    unit: centsPositive,
    unitc: centsPositive.nullable(),
    qty: z.number().int().min(1).max(99),
    cmp: centsPositive.nullable(),
    cur: z.string().length(3),
    exp: z.number().int().positive(),
  })
  .strict();
export type UpsellQuote = z.infer<typeof upsellQuoteSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// 6. Expérience : `strategy_config`, un schéma strict par stratégie
//    (09-experimentation/configuration.yaml ; clé inconnue = refus)
// ─────────────────────────────────────────────────────────────────────────────

const probability = z.number().gt(0).lt(1);

const strategyDecisionSchema = z
  .object({
    prob_best_min: z.number().gt(0.5).lt(1).default(0.95),
    max_expected_loss_pct: z.number().gt(0).max(10).nullable().default(1.0),
    max_days: z.number().int().positive().nullable().default(42),
    cooldown_hours: z.number().int().nonnegative().default(24),
  })
  .strict();

const strategyGuardrailSchema = z
  .object({
    alert_prob: probability.default(0.9),
    pause_prob: probability.default(0.975),
    min_per_arm: z.number().int().positive().default(400),
    pooled_alert_prob: probability.default(0.975),
  })
  .strict()
  .refine((g) => g.alert_prob <= g.pause_prob, {
    path: ['alert_prob'],
    message: 'alert_prob doit être inférieur ou égal à pause_prob.',
  });

const strategySrmSchema = z
  .object({
    p_threshold: probability.default(0.0005),
    min_total: z.number().int().positive().default(200),
    min_expected_per_arm: z.number().int().positive().default(5),
  })
  .strict();

const strategyPosteriorSchema = z
  .object({
    draws: z.number().int().min(1000).max(50000).default(10000),
    prior_pseudo_count: z.number().positive().default(2),
    max_distinct_amounts: z.number().int().positive().default(30),
  })
  .strict();

const strategyCommonShape = {
  decision: strategyDecisionSchema.default({}),
  guardrail: strategyGuardrailSchema.default({}),
  srm: strategySrmSchema.default({}),
  posterior: strategyPosteriorSchema.default({}),
  maturity_minutes: z.number().int().nonnegative().default(60),
  starved_hours: z.number().int().positive().default(48),
  delivery_reminder_days: z.number().int().positive().default(14),
};

export const upsellFixedConfigSchema = z.object(strategyCommonShape).strict();
export type UpsellFixedConfig = z.infer<typeof upsellFixedConfigSchema>;

export const upsellTestAndRollConfigSchema = z
  .object({
    ...strategyCommonShape,
    test_size_per_arm: z.number().int().positive().nullable().default(null),
    auto_size: z
      .object({
        population_days: z.number().int().positive().default(90),
        prior_sd_mad: z.number().positive().default(3.0),
        sd_fallback_mad: z.number().positive().default(62.5),
        traffic_lookback_days: z.number().int().positive().default(14),
      })
      .strict()
      .default({}),
  })
  .strict();
export type UpsellTestAndRollConfig = z.infer<typeof upsellTestAndRollConfigSchema>;

export const upsellThompsonConfigSchema = z
  .object({
    ...strategyCommonShape,
    floor_bp: z.number().int().min(0).max(10000).default(1000),
    control_weight_bp: z.number().int().min(0).max(10000).nullable().default(null),
    update_minutes: z.number().int().min(60).default(60),
    warmup_per_arm: z.number().int().nonnegative().default(100),
    min_change_bp: z.number().int().nonnegative().default(50),
  })
  .strict();
export type UpsellThompsonConfig = z.infer<typeof upsellThompsonConfigSchema>;

export const UPSELL_STRATEGY_CONFIG_SCHEMAS = {
  fixed: upsellFixedConfigSchema,
  test_and_roll: upsellTestAndRollConfigSchema,
  thompson: upsellThompsonConfigSchema,
} as const;

export type UpsellStrategyConfig = UpsellFixedConfig | UpsellTestAndRollConfig | UpsellThompsonConfig;

/** Bornes des colonnes réglables (mêmes bornes que les CHECK de la migration). */
export const UPSELL_BOUNDS = {
  holdoutPct: { min: 5, max: 50, default: 10 },
  guardrailDropBp: { min: 0, max: 10000, default: 150 },
  maxPerOrder: { min: 1, max: 5, default: 1 },
  weightBp: { min: 0, max: 10000, total: 10000 },
  minDays: { default: 7 },
  minPerArm: { default: 400 },
} as const;

/** Codes d'alerte de l'expérience (09-experimentation). */
export const UPSELL_ALERT_CODES = [
  'guardrail_warning',
  'srm',
  'arm_starved',
  'no_conclusion',
  'winner_guardrail',
  'delivery_check_due',
  'all_arms_paused',
] as const;
export type UpsellAlertCode = (typeof UPSELL_ALERT_CODES)[number];

// ─────────────────────────────────────────────────────────────────────────────
// 7. Codes d'erreur (07-prix-commande/erreurs.csv, 05-back-office/roles.md §4)
//    Aucun autre fichier ne les écrit en chaîne libre.
// ─────────────────────────────────────────────────────────────────────────────

export const UPSELL_ERROR_CODES = {
  /** 409 — POST /api/checkout/order : la ligne d'upsell ne peut pas être vendue (AR10). */
  unavailable: 'upsell_unavailable',
  /** 403 — rôle sans le droit demandé. */
  forbidden: 'upsell_forbidden',
  /** 404 — identifiant inconnu. */
  notFound: 'upsell_not_found',
  /** 409 — l'objet a changé depuis sa lecture. */
  staleVersion: 'upsell_stale_version',
  /** 409 — modification d'une présentation publiée. */
  presentationFrozen: 'upsell_presentation_frozen',
  /** 409 — suppression, archivage ou changement de prix d'une offre servie. */
  offerInUse: 'upsell_offer_in_use',
  /** 409 — idem pour une présentation visée par un bras. */
  presentationInUse: 'upsell_presentation_in_use',
  /** 409 — une autre expérience est en cours sur l'emplacement. */
  experimentConflict: 'upsell_experiment_conflict',
  /** 409 — action impossible dans l'état actuel. */
  badTransition: 'upsell_bad_transition',
  /** 422 — règles bloquantes en échec à la publication. */
  contentLintFailed: 'upsell_content_lint_failed',
  /** 422 — témoin, parts, seuils, strategy_config. */
  experimentInvalid: 'upsell_experiment_invalid',
} as const;
export type UpsellErrorCode = (typeof UPSELL_ERROR_CODES)[keyof typeof UPSELL_ERROR_CODES];

/** Code HTTP de chaque code d'erreur. */
export const UPSELL_ERROR_HTTP_STATUS: Readonly<Record<UpsellErrorCode, number>> = {
  upsell_unavailable: 409,
  upsell_forbidden: 403,
  upsell_not_found: 404,
  upsell_stale_version: 409,
  upsell_presentation_frozen: 409,
  upsell_offer_in_use: 409,
  upsell_presentation_in_use: 409,
  upsell_experiment_conflict: 409,
  upsell_bad_transition: 409,
  upsell_content_lint_failed: 422,
  upsell_experiment_invalid: 422,
};

/** `details.reason` de 409 `upsell_unavailable`. */
export const UPSELL_UNAVAILABLE_REASONS = [
  'off',
  'offer_inactive',
  'offer_not_found',
  'not_eligible',
  'sku_unknown',
  'stock',
] as const;
export type UpsellUnavailableReason = (typeof UPSELL_UNAVAILABLE_REASONS)[number];

/** `details.reason` de 400 `invalid_input` quand la structure de l'upsell est invalide. */
export const UPSELL_INVALID_INPUT_REASONS = ['upsell_quantity', 'upsell_duplicate', 'upsell_without_main'] as const;
export type UpsellInvalidInputReason = (typeof UPSELL_INVALID_INPUT_REASONS)[number];

/** `details.reason` de 422 `upsell_experiment_invalid` et 409 `upsell_experiment_conflict` (09-experimentation). */
export const UPSELL_EXPERIMENT_ERROR_REASONS = ['invalid_strategy_config', 'experiment_superseded'] as const;
export type UpsellExperimentErrorReason = (typeof UPSELL_EXPERIMENT_ERROR_REASONS)[number];

/** Portée du limiteur de débit de `PATCH …/upsell`. */
export const UPSELL_RATE_LIMIT_SCOPE = 'upsell_state';

// ─────────────────────────────────────────────────────────────────────────────
// 8. Noms de journaux (qualite-code.md §4). Jamais de téléphone, de prénom ni
//    d'adresse dans un journal : les identifiants suffisent.
// ─────────────────────────────────────────────────────────────────────────────

export const UPSELL_LOG = {
  // Carte (navigateur)
  patchFailed: 'upsell.patch_failed',
  lineRefused: 'upsell.line_refused',
  templateUnknown: 'upsell.template_unknown',
  renderFailed: 'upsell.render_failed',
  contentMissing: 'upsell.content_missing',
  mediaFailed: 'upsell.media_failed',
  // Service
  hiddenStock: 'upsell.hidden_stock',
  /** `CHECKOUT_UPSELL` porte une valeur inconnue : lue comme « coupé » (CO-41 ; avant : lue comme `on`). */
  configUnknownValue: 'upsell.config.unknown_value',
  // État de la fiche
  stateSaved: 'upsell.state.saved',
  stateSkipped: 'upsell.state.skipped',
  stateFailed: 'upsell.state.failed',
  // Affectation
  assignmentCreated: 'upsell.assignment.created',
  assignmentSkipped: 'upsell.assignment.skipped',
  assignmentFailed: 'upsell.assignment.failed',
  assignmentWeightsInvalid: 'upsell.assignment.weights_invalid',
  // Tâche planifiée
  tickDone: 'upsell.tick.done',
  tickSkipped: 'upsell.tick.skipped',
  tickWeightsChanged: 'upsell.tick.weights_changed',
  tickArmPaused: 'upsell.tick.arm_paused',
  tickWinner: 'upsell.tick.winner',
  tickTimeout: 'upsell.tick.timeout',
  tickBudgetExceeded: 'upsell.tick.budget_exceeded',
  tickFailed: 'upsell.tick.failed',
  // Alertes
  alertSent: 'upsell.alert.sent',
  alertFailed: 'upsell.alert.failed',
  // Admin
  adminForbidden: 'upsell.admin.forbidden',
  adminStale: 'upsell.admin.stale',
  adminExperimentConflict: 'upsell.admin.experiment.conflict',
  adminExperimentInvalid: 'upsell.admin.experiment.invalid',
  adminPresentationLintFailed: 'upsell.admin.presentation.lint_failed',
  adminPresentationSave: 'upsell.admin.presentation.save',
  adminPresentationPublish: 'upsell.admin.presentation.publish',
  adminPresentationDuplicate: 'upsell.admin.presentation.duplicate',
  adminPresentationArchive: 'upsell.admin.presentation.archive',
  adminPresentationDelete: 'upsell.admin.presentation.delete',
  adminPreviewMismatch: 'upsell.admin.preview_mismatch',
  adminStatsFailed: 'upsell.admin.stats_failed',
  adminSetupStepFailed: 'upsell.admin.setup.step_failed',
} as const;
export type UpsellLogName = (typeof UPSELL_LOG)[keyof typeof UPSELL_LOG];

/** Journaux de la route de commande et de `order-repo.ts`. */
export const CHECKOUT_ORDER_UPSELL_LOG = {
  applied: 'checkout.order.upsell_applied',
  unavailable: 'checkout.order.upsell_unavailable',
  invalid: 'checkout.order.upsell_invalid',
  quoteStale: 'checkout.order.upsell_quote_stale',
  linkFailed: 'checkout.order.upsell_link_failed',
} as const;
export type CheckoutOrderUpsellLogName = (typeof CHECKOUT_ORDER_UPSELL_LOG)[keyof typeof CHECKOUT_ORDER_UPSELL_LOG];

/**
 * Ajout du lot 1 (décision CO-07) : journal de la garde `requireUpsell` quand la
 * matrice de droits enregistrée ne peut pas être lue. Écrit par `admin/guard.ts`.
 */
export const UPSELL_ADMIN_GUARD_LOG = {
  rbacUnreadable: 'upsell.admin.rbac_unreadable',
} as const;
export type UpsellAdminGuardLogName = (typeof UPSELL_ADMIN_GUARD_LOG)[keyof typeof UPSELL_ADMIN_GUARD_LOG];

/**
 * Ajout du lot 2 (décision CO-08, UPS-031) : ce que la page passe au formulaire
 * — l'expérience servie sur l'emplacement, ses bras, les présentations
 * publiées et les offres publiques (lignes avec devis signé). Écrit par
 * `serve.ts` (`loadServedUpsell`), lu par `use-upsell.ts`.
 *
 * Aucun poids, aucun statut, aucun secret : le bras d'une fiche n'est pas ici,
 * il est tiré par le serveur et reçu en réponse de `PATCH …/upsell` (AR01).
 */
export const upsellServedArmSchema = z
  .object({
    armId: z.string().min(8).max(60),
    key: upsellArmKeySchema,
    isControl: z.boolean(),
    /** Nul pour le témoin, et pour un bras dont la présentation n'est pas servie. */
    presentationId: z.string().min(8).max(60).nullable(),
  })
  .strict();
export type UpsellServedArm = z.infer<typeof upsellServedArmSchema>;

export const upsellServedSchema = z
  .object({
    experimentId: z.string().min(8).max(60),
    experimentKey: upsellKeySchema,
    placement: z.enum(UPSELL_PLACEMENTS),
    /**
     * Recette (AR21) : clé de bras de `?upsell=<clé de bras>`, reconnue par le
     * serveur ; nul hors recette. Le formulaire la renvoie dans `forcedArmKey`.
     */
    forcedArmKey: upsellArmKeySchema.nullable(),
    /**
     * Recette (revue I3) : jeton `k` du lien de recette, présent seulement quand
     * le serveur l'a vérifié pour `forcedArmKey`, ou quand le navigateur l'a lu
     * dans l'URL. Le formulaire le renvoie dans `forcedArmToken` ; le serveur
     * le revérifie au tirage.
     */
    forcedArmToken: z.string().min(1).max(64).nullable().optional(),
    arms: z.array(upsellServedArmSchema).min(1).max(20),
    presentations: z.array(upsellPresentationSchema).max(20),
    offers: z.array(upsellOfferPublicSchema).max(20),
  })
  .strict();
export interface UpsellServed {
  experimentId: string;
  experimentKey: string;
  placement: UpsellPlacement;
  forcedArmKey: string | null;
  forcedArmToken?: string | null;
  arms: UpsellServedArm[];
  presentations: UpsellPresentation[];
  offers: UpsellOfferPublic[];
}

/**
 * Ajout du lot 2 (UPS-031) : journaux du chargement par la page (`serve.ts`).
 * `upsell.hidden_stock` (plus haut) reste le journal d'une rupture connue.
 */
export const UPSELL_SERVE_LOG = {
  /** Erreur ou base trop lente : rien n'est servi, la page se rend comme aujourd'hui. */
  failed: 'upsell.serve.failed',
  /** Une présentation n'est pas servie (non publiée, offre non active, forme illisible). */
  presentationSkipped: 'upsell.serve.presentation_skipped',
} as const;
export type UpsellServeLogName = (typeof UPSELL_SERVE_LOG)[keyof typeof UPSELL_SERVE_LOG];

/**
 * Ajout du lot 2, voie D (décision CO-16) : codes d'erreur des routes d'admin
 * qui ne sont pas rendus par un dépôt. Clé d'offre ou d'expérience déjà prise :
 * 409 `upsell_key_taken`. Rendus par `admin/respond.ts`.
 */
export const UPSELL_ADMIN_ERROR_CODES = {
  /** 409 — la clé demandée est déjà celle d'un autre objet. */
  keyTaken: 'upsell_key_taken',
} as const;
export type UpsellAdminErrorCode = (typeof UPSELL_ADMIN_ERROR_CODES)[keyof typeof UPSELL_ADMIN_ERROR_CODES];

export const UPSELL_ADMIN_ERROR_HTTP_STATUS: Readonly<Record<UpsellAdminErrorCode, number>> = {
  upsell_key_taken: 409,
};

/** Ajout du lot 2, voie D : journal d'une erreur inattendue dans une route `/api/admin/upsell/*`. */
export const UPSELL_ADMIN_ROUTE_LOG = {
  failed: 'upsell.admin.route_failed',
} as const;
export type UpsellAdminRouteLogName = (typeof UPSELL_ADMIN_ROUTE_LOG)[keyof typeof UPSELL_ADMIN_ROUTE_LOG];

/**
 * Ajout du lot 3 (décision CO-32) : journal d'un total refusé par la route de
 * commande (422 `price_mismatch`) quand la demande portait un 2e kit
 * (07-prix-commande/erreurs.csv). Jusque-là constante locale de la route.
 */
export const CHECKOUT_ORDER_PRICE_LOG = {
  mismatch: 'checkout.order.price_mismatch',
} as const;
export type CheckoutOrderPriceLogName = (typeof CHECKOUT_ORDER_PRICE_LOG)[keyof typeof CHECKOUT_ORDER_PRICE_LOG];

/**
 * Ajout après la revue indépendante (10/12/2026, constats I3 et I4).
 */
export const UPSELL_REVIEW_LOG = {
  /** `?upsell=<clé>` reçu sans jeton, ou avec un jeton qui ne vérifie pas : aucun forçage (I3). */
  forceRefused: 'upsell.assignment.force_refused',
  /** Lien de recette valide sur une fiche déjà affectée par tirage : son bras n'est pas réécrit (I3). */
  forceKept: 'upsell.assignment.force_kept',
} as const;
export type UpsellReviewLogName = (typeof UPSELL_REVIEW_LOG)[keyof typeof UPSELL_REVIEW_LOG];
