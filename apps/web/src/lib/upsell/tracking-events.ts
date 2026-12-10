/**
 * Événements internes de l'upsell « 2e kit » (UPS-008) — noms, listes fermées
 * et constructeurs de paramètres.
 *
 * Noms : `docs/upsell-duo/00-cadrage/referentiel.yaml` > evenements. Ne jamais
 * renommer un événement ni un paramètre après la mise en ligne : on ajoute.
 *
 * Calcul pur, sans dépendance : ce fichier est importé par le navigateur (via
 * `lib/tracking/first-party-events.ts`, donc par le client de suivi de toutes
 * les pages) et par `lib/tracking/schemas.ts`. Il n'importe volontairement ni
 * `contracts.ts` ni zod ; l'égalité de ses listes avec celles des contrats est
 * vérifiée par `tracking-events.test.ts`.
 *
 * D12 : ces quatre événements sont internes (stockés par `/api/track`, jamais
 * relayés à Meta, Google ou TikTok, jamais poussés dans le `dataLayer`).
 * Aucun texte saisi, aucun texte de présentation : identifiants et nombres.
 */

export const UPSELL_EVENTS = {
  /** L'encadré a été visible à 50 % pendant 1 s (une fois par fiche). */
  view: 'upsell_view',
  /** Coché. */
  select: 'upsell_select',
  /** Décoché. */
  unselect: 'upsell_unselect',
  /** Détail déplié (gabarits qui en ont un). */
  detailsOpen: 'upsell_details_open',
} as const;
export type UpsellEventName = (typeof UPSELL_EVENTS)[keyof typeof UPSELL_EVENTS];

/** Même liste que `UPSELL_PLACEMENTS` de `contracts.ts`. */
export const UPSELL_PLACEMENTS = ['step2_inline', 'after_confirm', 'thank_you'] as const;
/** Langue d'affichage. Même liste que `UPSELL_LOCALES` de `contracts.ts`. */
export const UPSELL_EVENT_LOCALES = ['fr', 'ar', 'en'] as const;

/** Préfixe + identifiant de `createId()` (20 caractères a-z0-9). Tolérance 8 à 32. */
export const UPSELL_ID_PATTERNS = {
  experiment: /^uex_[a-z0-9]{8,32}$/,
  arm: /^uar_[a-z0-9]{8,32}$/,
  offer: /^uof_[a-z0-9]{8,32}$/,
  presentation: /^upr_[a-z0-9]{8,32}$/,
} as const;

/** Bornes partagées avec les schémas stricts de `lib/tracking/schemas.ts`. */
export const UPSELL_EVENT_LIMITS = {
  /** `upsell_price` et `upsell_value`, en MAD. */
  maxPriceMad: 100_000,
  /** Durées `ms_since_*`. */
  maxMs: 3_600_000,
  minToggleCount: 1,
  maxToggleCount: 50,
} as const;

export interface UpsellEventContext {
  experimentId: string;
  armId: string;
  offerId: string;
  presentationId: string;
  placement: (typeof UPSELL_PLACEMENTS)[number];
  /** Prix du cas en cours, en centimes (5900 avec un code promo, 9900 sans : AR28). */
  priceCents: number;
  locale: (typeof UPSELL_EVENT_LOCALES)[number];
}

/**
 * Alias de type (pas une interface) : un alias est assignable au
 * `Record<string, unknown>` qu'attend l'émetteur d'événements.
 */
export type UpsellCommonParams = {
  upsell_experiment: string;
  upsell_arm: string;
  upsell_offer: string;
  upsell_presentation: string;
  upsell_placement: (typeof UPSELL_PLACEMENTS)[number];
  /** En MAD, pas en centimes — comme `value` partout ailleurs dans le suivi. */
  upsell_price: number;
  locale: (typeof UPSELL_EVENT_LOCALES)[number];
};
export type UpsellViewParams = UpsellCommonParams & { ms_since_step_view?: number };
export type UpsellSelectParams = UpsellCommonParams & { toggle_count: number; ms_since_view?: number };
export type UpsellUnselectParams = UpsellCommonParams & { toggle_count: number; ms_since_select?: number };

const CENTS_PER_MAD = 100;

/** Centimes → MAD, borné à ce que le schéma accepte. Une valeur illisible vaut 0. */
function priceMad(priceCents: number): number {
  if (!Number.isFinite(priceCents)) return 0;
  return Math.min(UPSELL_EVENT_LIMITS.maxPriceMad, Math.max(0, priceCents / CENTS_PER_MAD));
}

/** Durée en ms entière, bornée ; `undefined` si absente ou illisible (la clé n'est alors pas écrite). */
function clampMs(ms: number | undefined): number | undefined {
  return typeof ms === 'number' && Number.isFinite(ms)
    ? Math.min(UPSELL_EVENT_LIMITS.maxMs, Math.max(0, Math.round(ms)))
    : undefined;
}

/** Rang du changement sur la fiche, entier de 1 à 50. Une valeur illisible vaut 1. */
function clampToggleCount(toggleCount: number): number {
  if (!Number.isFinite(toggleCount)) return UPSELL_EVENT_LIMITS.minToggleCount;
  return Math.min(
    UPSELL_EVENT_LIMITS.maxToggleCount,
    Math.max(UPSELL_EVENT_LIMITS.minToggleCount, Math.round(toggleCount)),
  );
}

/**
 * Paramètres communs aux quatre événements. Règle des constructeurs : jamais
 * de clé à `undefined`, jamais de clé hors liste — c'est ce qui garantit que le
 * schéma strict accepte la sortie.
 */
export function buildUpsellCommonParams(ctx: UpsellEventContext): UpsellCommonParams {
  return {
    upsell_experiment: ctx.experimentId,
    upsell_arm: ctx.armId,
    upsell_offer: ctx.offerId,
    upsell_presentation: ctx.presentationId,
    upsell_placement: ctx.placement,
    upsell_price: priceMad(ctx.priceCents),
    locale: ctx.locale,
  };
}

/** `upsell_view` — `msSinceStepView` : temps entre l'arrivée à l'étape 2 et la vue. */
export function buildUpsellViewParams(ctx: UpsellEventContext, msSinceStepView?: number): UpsellViewParams {
  const ms = clampMs(msSinceStepView);
  return { ...buildUpsellCommonParams(ctx), ...(ms === undefined ? {} : { ms_since_step_view: ms }) };
}

/** `upsell_select` — `toggleCount` compte coches et décoches ensemble (1 = première coche). */
export function buildUpsellSelectParams(
  ctx: UpsellEventContext,
  toggleCount: number,
  msSinceView?: number,
): UpsellSelectParams {
  const ms = clampMs(msSinceView);
  return {
    ...buildUpsellCommonParams(ctx),
    toggle_count: clampToggleCount(toggleCount),
    ...(ms === undefined ? {} : { ms_since_view: ms }),
  };
}

/** `upsell_unselect` — `msSinceSelect` : temps resté coché. */
export function buildUpsellUnselectParams(
  ctx: UpsellEventContext,
  toggleCount: number,
  msSinceSelect?: number,
): UpsellUnselectParams {
  const ms = clampMs(msSinceSelect);
  return {
    ...buildUpsellCommonParams(ctx),
    toggle_count: clampToggleCount(toggleCount),
    ...(ms === undefined ? {} : { ms_since_select: ms }),
  };
}

/** `upsell_details_open` — paramètres communs seulement. */
export const buildUpsellDetailsOpenParams = buildUpsellCommonParams;
