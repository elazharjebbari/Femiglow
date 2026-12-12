/**
 * Affectation côté serveur (UPS-032) — `assignLead` tire le bras d'une fiche à
 * l'entrée de l'étape 2 (AR01), `recordUpsellState` enregistre l'exposition et
 * la coche (09-experimentation/moteur.md §3 et §5).
 *
 * Règles :
 *   - coupe-circuit d'abord (D16) : coupé, rien n'est lu d'autre ni écrit ;
 *   - le tirage est fait par le SERVEUR, avec une graine cryptographique tirée
 *     ici et passée à `allocate`, qui reste pur (CO-11). Les tests injectent
 *     leur source ;
 *   - collant par fiche : la première écriture gagne, deux appels simultanés
 *     rendent la même ligne et le même bras ;
 *   - le bras écrit sur la fiche fait autorité : l'écho du navigateur ne sert
 *     qu'à refuser un bras étranger ; une fiche du témoin ne coche jamais ;
 *   - une fiche affectée dont le navigateur n'a pas attendu la réponse reste
 *     comptée dans son bras, sans exposition (AR24) : rien ici ne dépend de ce
 *     que le navigateur a reçu ;
 *   - recette (AR21) : `?upsell=<clé de bras>` impose le bras, ligne marquée
 *     `forced`, hors statistiques ; sans expérience servie, la clé désigne un
 *     bras du brouillon le plus récent (ML-1) ;
 *   - aucune exception ne sort : tout échec donne « pas d'encadré » ;
 *   - journaux `upsell.assignment.*` : identifiants et comptes seulement, ni
 *     téléphone, ni prénom, ni adresse.
 *
 * Le panier de la fiche n'est pas composé ici : la route le fait avec ce que
 * `recordUpsellState` rend (offre relue en base).
 */
import { randomUUID } from 'node:crypto';

import { logger } from '@/lib/logging/logger';

import {
  UPSELL_LOG,
  UPSELL_PLACEMENT_V1,
  UPSELL_REVIEW_LOG,
  type UpsellDevice,
  type UpsellLeadState,
  type UpsellLocale,
  type UpsellOfferLine,
  type UpsellPlacement,
  type UpsellStateSkipReason,
} from './contracts';
import { upsellAssignmentsRepo, type UpsellLeadSnapshot } from './db/repos/assignments';
import { upsellExperimentsRepo, type UpsellExperimentWithArms } from './db/repos/experiments';
import type { UpsellArmRow, UpsellAssignmentRow, UpsellOfferRow } from './db/schema';
import { checkUpsellEligibility } from './eligibility';
import { allocate } from './experiment/allocate';
import {
  loadArmMaterials,
  readForcedArmKey,
  readUpsellServiceState,
  readUpsellStock,
  resolveSignedForcedArm,
  resolveUpsellExperiment,
  type UpsellArmMaterial,
} from './serve';

export interface AssignInput {
  leadId: string;
  /** Identifiant visiteur envoyé dans le corps de la requête. */
  anonymousId: string | null;
  /** Cookie `fg_aid` lu par le serveur dans la requête. */
  cookieAid: string | null;
  locale: UpsellLocale;
  device: UpsellDevice | null;
  /** Un code promo valide est appliqué (AR28, AR31). Inconnu à l'entrée de l'étape 2 : faux. */
  promoCodeApplied?: boolean;
  /** Étape 2 servie ; `control` (ancienne étape 2) est hors périmètre de la version 1. */
  step2Variant?: 'v2' | 'control';
  /** Recette : valeur brute de `?upsell=` (clé de bras ou `off`). Une clé de bras ne force rien sans jeton valide (revue I3). */
  forcedArmKey?: string | null;
  /** Recette : jeton `k` du lien de recette, HMAC de la clé de bras dans son expérience. */
  forcedArmToken?: string | null;
  placement?: UpsellPlacement;
  now: Date;
}

export interface AssignDeps {
  /** Graine du tirage. Production : hasard cryptographique (CO-11). Tests : source à graine fixe. */
  randomSeed?: () => string;
}

export type AssignSkipReason =
  | 'env_off'
  | 'settings_off'
  | 'no_experiment'
  | 'experiment_paused'
  | 'out_of_scope'
  | 'not_eligible'
  | 'lead_not_found'
  | 'lead_already_purchased'
  | 'weights_invalid'
  /** `?upsell=off` : pas de carte, rien d'écrit. */
  | 'forced_off'
  /** Lecture ou écriture en base échouée. */
  | 'storage_error';

export interface AssignedArm {
  assignmentId: string;
  experimentId: string;
  armId: string;
  isControl: boolean;
  presentationId: string | null;
  offerId: string | null;
  /** État de la case déjà enregistré sur la fiche (faux à la première affectation). */
  selected: boolean;
}

export type AssignOutcome =
  | ({ status: 'assigned' | 'existing' | 'reused' | 'forced' } & AssignedArm)
  | { status: 'skipped'; reason: AssignSkipReason };

/** Raison de `PATCH …/upsell` pour une affectation sautée (moteur.md, « Non vérifié »). */
export function toStateSkipReason(reason: AssignSkipReason): UpsellStateSkipReason {
  switch (reason) {
    case 'env_off':
    case 'settings_off':
    case 'forced_off':
      return 'upsell_off';
    case 'no_experiment':
    case 'experiment_paused':
    case 'out_of_scope':
    case 'weights_invalid':
      return 'experiment_not_running';
    case 'lead_already_purchased':
      return 'lead_frozen';
    case 'lead_not_found':
      return 'lead_not_found';
    case 'not_eligible':
      return 'not_eligible';
    case 'storage_error':
      return 'storage_error';
  }
}

const skipped = (reason: AssignSkipReason, fields: Record<string, unknown> = {}): AssignOutcome => {
  logger.debug(UPSELL_LOG.assignmentSkipped, { reason, ...fields });
  return { status: 'skipped', reason };
};

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function describeArm(
  row: UpsellAssignmentRow,
  arm: UpsellArmRow,
  material: UpsellArmMaterial | undefined,
): AssignedArm {
  return {
    assignmentId: row.id,
    experimentId: row.experimentId,
    armId: arm.id,
    isControl: arm.isControl,
    presentationId: arm.isControl ? null : (material?.presentation?.id ?? arm.presentationId),
    offerId: arm.isControl ? null : (material?.offer?.id ?? null),
    selected: arm.isControl ? false : row.selectedFinal,
  };
}

/** Lignes principales du panier de la fiche (les lignes d'upsell sont ignorées par l'éligibilité). */
function leadCartItems(lead: UpsellLeadSnapshot): Array<{ sku: string; quantity: number; kind?: 'main' | 'upsell' }> {
  const items: ReadonlyArray<{ sku: string; quantity: number; kind?: 'main' | 'upsell' }> = lead.cartSnapshot?.items ?? [];
  return items.map((item) => (item.kind === undefined ? { sku: item.sku, quantity: item.quantity } : { sku: item.sku, quantity: item.quantity, kind: item.kind }));
}

interface EligibilityFacts {
  locale: UpsellLocale;
  device: UpsellDevice | null;
  promoCodeApplied: boolean;
}

/** La fiche est-elle éligible à l'offre de ce bras, sur ce qui est connu (la ville ne l'est pas) ? */
async function isEligibleFor(material: UpsellArmMaterial, lead: UpsellLeadSnapshot, facts: EligibilityFacts): Promise<boolean> {
  if (!material.servable || !material.offer) return false;
  const stock = await readUpsellStock(material.lines.map((line) => line.sku));
  return checkUpsellEligibility(
    { type: material.offer.type, lines: material.lines, eligibility: material.offer.eligibility },
    { locale: facts.locale, device: facts.device, promoCodeApplied: facts.promoCodeApplied, cartItems: leadCartItems(lead), stock },
  ).eligible;
}

const freshLeadState = (described: AssignedArm): UpsellLeadState => ({
  experimentId: described.experimentId,
  armId: described.armId,
  offerId: described.offerId,
  presentationId: described.presentationId,
  exposed: false,
  selected: false,
  upsellCents: 0,
});

async function assign(input: AssignInput, deps: AssignDeps): Promise<AssignOutcome> {
  // 1. Coupe-circuit : la variable, puis le réglage. Coupé : rien d'autre n'est lu, rien n'est écrit.
  const service = await readUpsellServiceState();
  if (service !== 'on') return skipped(service);

  // 2. Périmètre de la version 1 : l'étape 2 V2.
  if (input.step2Variant === 'control') return skipped('out_of_scope');

  const forced = readForcedArmKey(input.forcedArmKey);
  if (forced.off) return skipped('forced_off');

  // 3. Expérience servie sur l'emplacement ; à défaut, brouillon de recette (ML-1).
  const placement = input.placement ?? UPSELL_PLACEMENT_V1;
  const forcedToken = typeof input.forcedArmToken === 'string' && input.forcedArmToken !== '' ? input.forcedArmToken : null;
  const resolved = await resolveUpsellExperiment(placement, forced.key, forcedToken);
  if (!resolved) {
    const paused = await upsellExperimentsRepo.list({ status: 'paused', placement });
    return skipped(paused.length > 0 ? 'experiment_paused' : 'no_experiment');
  }
  const { experiment, arms } = resolved.found;

  // 4. La fiche existe et n'a pas commandé.
  const lead = await upsellAssignmentsRepo.getLead(input.leadId);
  if (!lead) return skipped('lead_not_found', { experiment: experiment.id });
  if (lead.purchasedAt !== null) return skipped('lead_already_purchased', { experiment: experiment.id });

  const materials = await loadArmMaterials(arms);
  const materialOf = (armId: string) => materials.find((material) => material.arm.id === armId);
  const visitorId = input.cookieAid ?? input.anonymousId ?? null;
  const facts: EligibilityFacts = { locale: input.locale, device: input.device, promoCodeApplied: input.promoCodeApplied === true };

  // 5. Bras forcé pour la recette (AR21) : ligne marquée `forced`, hors statistiques.
  //    Seulement par un lien de recette signé (revue I3) : la clé seule, ou un jeton faux, ne force rien —
  //    la fiche suit alors le chemin de toutes les fiches (bras déjà écrit, sinon tirage).
  const forcedArm = resolveSignedForcedArm(resolved.found, forced.key, forcedToken);
  if (forced.key !== null && !forcedArm) {
    logger.info(UPSELL_REVIEW_LOG.forceRefused, { experiment: experiment.id, leadId: input.leadId, token: forcedToken === null ? 'absent' : 'invalid' });
  }
  if (resolved.draft && !forcedArm) return skipped('no_experiment');
  if (forcedArm) {
    const material = materialOf(forcedArm.id);
    // Un encadré ne se force que s'il peut être montré : présentation publiée, offre active (ML-1).
    if (!forcedArm.isControl && !material?.servable) return skipped('not_eligible', { experiment: experiment.id, arm: forcedArm.id });
    const written = await upsellAssignmentsRepo.upsertForced({
      experimentId: experiment.id,
      armId: forcedArm.id,
      chatLeadId: input.leadId,
      anonymousId: visitorId,
      locale: input.locale,
      device: input.device,
      now: input.now,
    });
    const arm = arms.find((candidate) => candidate.id === written.assignment.armId) ?? forcedArm;
    const described = describeArm(written.assignment, arm, materialOf(arm.id));
    // Fiche déjà affectée par tirage : son bras n'est JAMAIS réécrit par un forçage (revue I3).
    // Elle garde son bras, reste dans les statistiques, et l'état de la fiche n'est pas touché.
    if (!written.assignment.forced) {
      logger.info(UPSELL_REVIEW_LOG.forceKept, { experiment: experiment.id, arm: described.armId, leadId: input.leadId });
      return { status: 'existing', ...described };
    }
    if (written.created || lead.upsellState?.armId !== described.armId) {
      await upsellAssignmentsRepo.writeLeadState(input.leadId, { upsellState: freshLeadState(described), now: input.now });
      described.selected = false;
    }
    logger.info(UPSELL_LOG.assignmentCreated, { experiment: experiment.id, arm: described.armId, status: 'forced', leadId: input.leadId });
    return { status: 'forced', ...described };
  }

  // 6. Déjà affectée : le bras écrit fait autorité, même en pause.
  const existing = await upsellAssignmentsRepo.getByLeadAndExperiment(input.leadId, experiment.id);
  if (existing) {
    const arm = arms.find((candidate) => candidate.id === existing.armId);
    if (!arm) return skipped('no_experiment', { experiment: experiment.id });
    return { status: 'existing', ...describeArm(existing, arm, materialOf(arm.id)) };
  }

  // 7. Éligible aux offres de TOUS les bras qui reçoivent du trafic ; sinon la fiche n'entre pas dans l'expérience.
  const drawable = arms.filter((arm) => !arm.isControl && arm.weightBp > 0);
  for (const arm of drawable) {
    const material = materialOf(arm.id);
    if (!material || !(await isEligibleFor(material, lead, facts))) {
      return skipped('not_eligible', { experiment: experiment.id, arm: arm.id });
    }
  }

  // 8. Même visiteuse, nouvelle fiche : elle reprend son bras s'il reçoit encore du trafic.
  let chosen: UpsellArmRow | null = null;
  let reused = false;
  let bucket: number | null = null;
  if (visitorId !== null) {
    const previous = await upsellAssignmentsRepo.findBySeed(experiment.id, visitorId);
    const previousArm = previous ? arms.find((arm) => arm.id === previous.armId) : undefined;
    if (previousArm && previousArm.weightBp > 0 && (previousArm.status === 'active' || previousArm.status === 'winner')) {
      chosen = previousArm;
      reused = true;
    }
  }

  // 9. Sinon tirage avec les poids courants, graine cryptographique (CO-11).
  if (!chosen) {
    const seed = (deps.randomSeed ?? randomUUID)();
    const drawn = allocate(
      experiment.key,
      seed,
      arms.map((arm) => ({ id: arm.id, key: arm.key, isControl: arm.isControl, weightBp: arm.weightBp })),
    );
    if (!drawn.ok) {
      logger.error(UPSELL_LOG.assignmentWeightsInvalid, {
        experiment: experiment.id,
        sum_bp: arms.reduce((sum, arm) => sum + arm.weightBp, 0),
        code: drawn.reason,
      });
      return { status: 'skipped', reason: 'weights_invalid' };
    }
    chosen = arms.find((arm) => arm.id === drawn.armId) ?? null;
    bucket = drawn.bucket;
    if (!chosen) return skipped('weights_invalid', { experiment: experiment.id });
  }

  // 10. La première écriture gagne : deux appels simultanés rendent la même ligne.
  const written = await upsellAssignmentsRepo.insertIfAbsent({
    experimentId: experiment.id,
    armId: chosen.id,
    chatLeadId: input.leadId,
    anonymousId: visitorId,
    locale: input.locale,
    device: input.device,
    now: input.now,
  });
  const arm = arms.find((candidate) => candidate.id === written.assignment.armId) ?? chosen;
  const described = describeArm(written.assignment, arm, materialOf(arm.id));
  if (!written.created) return { status: 'existing', ...described };

  // 11. État de la fiche (colonne de confort : la mesure se lit dans `upsell_assignment`).
  try {
    await upsellAssignmentsRepo.writeLeadState(input.leadId, { upsellState: freshLeadState(described), now: input.now });
  } catch (error) {
    // L'affectation est écrite : la fiche reste comptée dans son bras.
    logger.error(UPSELL_LOG.assignmentFailed, { code: 'lead_state', experiment: experiment.id, leadId: input.leadId, error: errorText(error) });
  }
  const status = reused ? 'reused' : 'assigned';
  logger.info(UPSELL_LOG.assignmentCreated, { experiment: experiment.id, arm: described.armId, bucket, status, leadId: input.leadId });
  return { status, ...described };
}

/**
 * Affecte la fiche à un bras, ou rend pourquoi elle ne l'est pas. Ne lève
 * jamais : une panne donne `skipped` (`storage_error`) et un journal.
 */
export async function assignLead(input: AssignInput, deps: AssignDeps = {}): Promise<AssignOutcome> {
  try {
    return await assign(input, deps);
  } catch (error) {
    logger.error(UPSELL_LOG.assignmentFailed, { code: 'assign', leadId: input.leadId, error: errorText(error) });
    return { status: 'skipped', reason: 'storage_error' };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Exposition et coche (action `state` de la route)
// ─────────────────────────────────────────────────────────────────────────────

export interface RecordStateInput {
  leadId: string;
  /** Écho de l'expérience affichée par le navigateur. */
  experimentId?: string | null;
  /** Écho du bras reçu du serveur ; jamais un choix du navigateur. */
  armId?: string | null;
  exposed: boolean;
  selected: boolean;
  locale: UpsellLocale;
  device: UpsellDevice | null;
  /** Code promo revalidé par le serveur (AR28). */
  promoCodeApplied: boolean;
  now: Date;
}

export interface RecordedState {
  status: 'recorded';
  experimentId: string;
  armId: string;
  isControl: boolean;
  presentationId: string | null;
  /** État retenu : toujours faux pour le témoin. */
  selected: boolean;
  /** Vrai dès que l'exposition a été enregistrée une fois. */
  exposed: boolean;
  /** Offre du bras relue en base, et ses lignes validées ; nulles pour le témoin. */
  offer: UpsellOfferRow | null;
  lines: UpsellOfferLine[];
  /** La fiche telle que lue avant l'écriture (panier à recomposer). */
  lead: UpsellLeadSnapshot;
}

export type RecordStateOutcome =
  | RecordedState
  | {
      status: 'skipped';
      reason: UpsellStateSkipReason;
      /** Renseignés quand la fiche est connue : la route retire alors la ligne d'upsell du panier. */
      lead?: UpsellLeadSnapshot;
      experimentId?: string;
      armId?: string;
      offerId?: string | null;
    };

/** Une expérience encore servie aux fiches qui y sont déjà (AR05) ; un brouillon ne l'est qu'à une fiche forcée (ML-1). */
function stillServed({ experiment, arms }: UpsellExperimentWithArms, assignment: UpsellAssignmentRow | null): boolean {
  if (experiment.status === 'running') return true;
  if (experiment.status === 'completed') return arms.some((arm) => arm.status === 'winner' && arm.weightBp > 0);
  if (experiment.status === 'draft') return assignment?.forced === true;
  return false;
}

async function record(input: RecordStateInput): Promise<RecordStateOutcome> {
  const service = await readUpsellServiceState();
  if (service !== 'on') return { status: 'skipped', reason: 'upsell_off' };

  const lead = await upsellAssignmentsRepo.getLead(input.leadId);
  if (!lead) return { status: 'skipped', reason: 'lead_not_found' };
  if (lead.purchasedAt !== null) return { status: 'skipped', reason: 'lead_frozen' };

  const experimentId = input.experimentId ?? lead.upsellState?.experimentId ?? null;
  if (experimentId === null) return { status: 'skipped', reason: 'experiment_not_running', lead };
  const found = await upsellExperimentsRepo.getById(experimentId);
  if (!found) return { status: 'skipped', reason: 'experiment_not_running', lead, experimentId };

  const assignment = await upsellAssignmentsRepo.getByLeadAndExperiment(input.leadId, experimentId);
  if (!stillServed(found, assignment)) return { status: 'skipped', reason: 'experiment_not_running', lead, experimentId };

  if (input.armId && !found.arms.some((arm) => arm.id === input.armId)) {
    return { status: 'skipped', reason: 'unknown_arm', lead, experimentId, armId: input.armId };
  }
  // Rien n'a été écrit à l'affectation : la fiche n'est pas dans l'expérience (AR24).
  if (!assignment) return { status: 'skipped', reason: 'not_eligible', lead, experimentId };
  if (assignment.orderId !== null) return { status: 'skipped', reason: 'lead_frozen' };

  // Le bras écrit sur la fiche fait autorité, quel que soit l'écho.
  const arm = found.arms.find((candidate) => candidate.id === assignment.armId);
  if (!arm) return { status: 'skipped', reason: 'unknown_arm', lead, experimentId, armId: assignment.armId };

  let material: UpsellArmMaterial | undefined;
  if (!arm.isControl) {
    [material] = await loadArmMaterials([arm]);
    if (!material?.servable || !material.offer) {
      return { status: 'skipped', reason: 'offer_unavailable', lead, experimentId, armId: arm.id, offerId: material?.offer?.id ?? null };
    }
    if (input.selected && !(await isEligibleFor(material, lead, input))) {
      return { status: 'skipped', reason: 'not_eligible', lead, experimentId, armId: arm.id, offerId: material.offer.id };
    }
  }

  // Une fiche du témoin ne coche jamais ; son exposition (sentinelle) s'enregistre comme les autres.
  const selected = arm.isControl ? false : input.selected;
  const row = await upsellAssignmentsRepo.recordState(input.leadId, experimentId, { exposed: input.exposed, selected, now: input.now });
  if (!row) return { status: 'skipped', reason: 'lead_frozen' };

  return {
    status: 'recorded',
    experimentId,
    armId: arm.id,
    isControl: arm.isControl,
    presentationId: arm.isControl ? null : (material?.presentation?.id ?? null),
    selected,
    exposed: row.exposedAt !== null,
    offer: arm.isControl ? null : (material?.offer ?? null),
    lines: arm.isControl ? [] : (material?.lines ?? []),
    lead,
  };
}

/**
 * Enregistre l'exposition et l'état de la case sur l'affectation de la fiche.
 * Ne lève jamais : une panne donne `storage_error` et un journal.
 */
export async function recordUpsellState(input: RecordStateInput): Promise<RecordStateOutcome> {
  try {
    return await record(input);
  } catch (error) {
    logger.error(UPSELL_LOG.assignmentFailed, { code: 'state', leadId: input.leadId, error: errorText(error) });
    return { status: 'skipped', reason: 'storage_error' };
  }
}
