/**
 * PATCH /api/checkout/lead/[leadId]/upsell (UPS-033, contrat-api.yaml)
 *
 * Deux actions (AR01) :
 *   - `assign` : la fiche entre à l'étape 2, le SERVEUR tire son bras et le rend ;
 *   - `state`  : exposition et état de la case ; le panier de la fiche est
 *     recomposé (`composeCart`, offre relue en base) et rangé avec `upsell_state`
 *     en une seule écriture (D14).
 *
 * Appel secondaire, sur le modèle de `…/address/draft` : répond 200 même quand
 * rien n'est écrit (`applied: false` et une raison de erreurs.csv), avec un
 * journal nommé. Aucun prix n'est accepté du navigateur ; aucune clé
 * d'idempotence (le corps décrit un état) ; cette route ne peut pas faire
 * échouer une commande.
 *
 * Service coupé (variable `CHECKOUT_UPSELL`, puis réglage de l'admin) : aucune
 * autre lecture, rien d'écrit, `upsell_off`.
 */
import { type NextRequest, NextResponse } from 'next/server';

import { checkoutRateLimit } from '@/lib/checkout/api/rate-limit-guard';
import { errorResponse, zodErrorResponse } from '@/lib/checkout/api/response';
import {
  composeLeadUpsellCart,
  isPromoCodeApplied,
  stripLeadUpsellLines,
  wizardLeadRepo,
} from '@/lib/checkout/repos/lead-repo';
import { logger } from '@/lib/logging/logger';
import { assignLead, recordUpsellState, toStateSkipReason, type RecordStateOutcome } from '@/lib/upsell/assignment';
import {
  UPSELL_LOG,
  UPSELL_RATE_LIMIT_SCOPE,
  upsellStateInputSchema,
  type UpsellStateInput,
  type UpsellStateResult,
  type UpsellStateSkipReason,
} from '@/lib/upsell/contracts';
import { upsellAssignmentsRepo } from '@/lib/upsell/db/repos/assignments';
import { readUpsellServiceState } from '@/lib/upsell/serve';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Cookie de l'identifiant visiteur, lu par le serveur (moteur.md §2). */
const VISITOR_COOKIE = 'fg_aid';

/** Raisons journalisées en avertissement (erreurs.csv) ; les autres en information. */
const WARN_REASONS: ReadonlySet<UpsellStateSkipReason> = new Set(['unknown_arm', 'offer_unavailable']);

interface SkipContext {
  experimentId?: string | null;
  armId?: string | null;
  offerId?: string | null;
  error?: string;
}

function skip(leadId: string, action: UpsellStateInput['action'], reason: UpsellStateSkipReason, context: SkipContext = {}): NextResponse {
  const fields = { leadId, action, reason, ...context };
  if (reason === 'storage_error') logger.error(UPSELL_LOG.stateFailed, fields);
  else if (WARN_REASONS.has(reason)) logger.warn(UPSELL_LOG.stateSkipped, fields);
  else logger.info(UPSELL_LOG.stateSkipped, fields);
  const body: UpsellStateResult = {
    applied: false,
    reason,
    experimentId: null,
    armId: null,
    isControl: false,
    selected: false,
    upsellCents: 0,
    cartTotalCents: null,
  };
  return NextResponse.json(body);
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

async function handleAssign(req: NextRequest, leadId: string, input: UpsellStateInput): Promise<NextResponse> {
  const outcome = await assignLead({
    leadId,
    anonymousId: input.anonymousId ?? null,
    cookieAid: req.cookies.get(VISITOR_COOKIE)?.value || null,
    locale: input.locale,
    device: input.device ?? null,
    forcedArmKey: input.forcedArmKey ?? null,
    // Le forçage n'existe que par un lien de recette signé : le jeton est revérifié ici (revue I3).
    forcedArmToken: input.forcedArmToken ?? null,
    now: new Date(),
  });
  if (outcome.status === 'skipped') return skip(leadId, 'assign', toStateSkipReason(outcome.reason));

  // État déjà enregistré sur la fiche (retour sur une fiche affectée) : la case et le total suivent.
  const lead = await upsellAssignmentsRepo.getLead(leadId);
  const state = lead?.upsellState && lead.upsellState.armId === outcome.armId ? lead.upsellState : null;
  const selected = !outcome.isControl && state?.selected === true;
  const body: UpsellStateResult = {
    applied: true,
    experimentId: outcome.experimentId,
    armId: outcome.armId,
    isControl: outcome.isControl,
    selected,
    upsellCents: selected ? (state?.upsellCents ?? 0) : 0,
    cartTotalCents: lead?.cartTotalCents ?? lead?.cartSnapshot?.totalCents ?? null,
  };
  logger.info(UPSELL_LOG.stateSaved, { leadId, action: 'assign', experimentId: body.experimentId, armId: body.armId, status: outcome.status });
  return NextResponse.json(body);
}

/**
 * La case ne peut pas rester cochée (offre retirée, fiche non éligible, bras
 * étranger, expérience plus servie) : la ligne d'upsell quitte le panier de la
 * fiche, pour que l'abandon n'annonce pas un 2e kit qu'on ne vend plus.
 */
async function clearLeadSelection(leadId: string, outcome: Extract<RecordStateOutcome, { status: 'skipped' }>): Promise<void> {
  const lead = outcome.lead;
  const state = lead?.upsellState;
  if (!lead || !state || !state.selected) return;
  await wizardLeadRepo.patchUpsell(leadId, {
    upsellState: { ...state, selected: false, upsellCents: 0 },
    ...(lead.cartSnapshot ? { cartSnapshot: stripLeadUpsellLines(lead.cartSnapshot) } : {}),
  });
  await upsellAssignmentsRepo.recordState(leadId, state.experimentId, { exposed: false, selected: false, now: new Date() });
}

async function handleState(leadId: string, input: UpsellStateInput): Promise<NextResponse> {
  const now = new Date();
  const selected = input.selected === true;
  // Le code est revalidé par le serveur : il choisit entre les deux prix de l'offre (AR28).
  let promoCodeApplied = false;
  if (selected && input.couponCode) {
    try {
      promoCodeApplied = await isPromoCodeApplied(input.couponCode, now);
    } catch (error) {
      // Code non vérifiable : la fiche est rangée au prix sans code ; la commande, elle, revalide le code.
      logger.warn(UPSELL_LOG.stateFailed, { leadId, action: 'state', step: 'coupon', error: errorText(error) });
    }
  }

  const outcome = await recordUpsellState({
    leadId,
    experimentId: input.experimentId ?? null,
    armId: input.armId ?? null,
    exposed: input.exposed === true,
    selected,
    locale: input.locale,
    device: input.device ?? null,
    promoCodeApplied,
    now,
  });
  if (outcome.status === 'skipped') {
    if (outcome.reason !== 'storage_error' && outcome.reason !== 'upsell_off') await clearLeadSelection(leadId, outcome);
    return skip(leadId, 'state', outcome.reason, {
      experimentId: outcome.experimentId ?? null,
      armId: outcome.armId ?? null,
      offerId: outcome.offerId ?? null,
    });
  }

  const cartInput = {
    experimentId: outcome.experimentId,
    armId: outcome.armId,
    presentationId: outcome.presentationId,
    exposed: outcome.exposed,
    selected: outcome.selected,
    offer: outcome.offer,
    lines: outcome.lines,
    promoCodeApplied,
  };
  const cart = outcome.lead.cartSnapshot;
  const composed = cart ? composeLeadUpsellCart(cart, cartInput) : null;
  const upsellState = composed
    ? composed.upsellState
    : {
        experimentId: outcome.experimentId,
        armId: outcome.armId,
        offerId: outcome.offer?.id ?? null,
        presentationId: outcome.presentationId,
        exposed: outcome.exposed,
        // Sans panier sur la fiche, aucune ligne ne peut être rangée : la case n'est pas retenue.
        selected: false,
        upsellCents: 0,
      };
  const written = await wizardLeadRepo.patchUpsell(leadId, {
    upsellState,
    ...(composed ? { cartSnapshot: composed.cartSnapshot } : {}),
    now,
  });
  if (!written) return skip(leadId, 'state', 'lead_frozen', { experimentId: outcome.experimentId, armId: outcome.armId });

  if (outcome.selected && !upsellState.selected) {
    // Le panier de la fiche ne peut pas porter la ligne (panier absent, autre devise, SKU absent) : la coche est retirée.
    await upsellAssignmentsRepo.recordState(leadId, outcome.experimentId, { exposed: false, selected: false, now });
    return skip(leadId, 'state', 'not_eligible', { experimentId: outcome.experimentId, armId: outcome.armId, offerId: outcome.offer?.id ?? null });
  }

  const body: UpsellStateResult = {
    applied: true,
    experimentId: outcome.experimentId,
    armId: outcome.armId,
    isControl: outcome.isControl,
    selected: upsellState.selected,
    upsellCents: upsellState.upsellCents,
    cartTotalCents: composed ? composed.cartTotalCents : null,
  };
  logger.info(UPSELL_LOG.stateSaved, {
    leadId,
    action: 'state',
    experimentId: body.experimentId,
    armId: body.armId,
    exposed: upsellState.exposed,
    selected: body.selected,
    upsellCents: body.upsellCents,
  });
  return NextResponse.json(body);
}

export async function PATCH(req: NextRequest, context: { params: { leadId: string } }): Promise<Response> {
  const limited = await checkoutRateLimit(req, UPSELL_RATE_LIMIT_SCOPE);
  if (limited) return limited;

  const leadId = context.params.leadId;
  if (!leadId || leadId.length < 8 || leadId.length > 120) {
    return errorResponse('invalid_input', 'leadId invalide.');
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return errorResponse('invalid_json', 'JSON invalide.');
  }
  const parsed = upsellStateInputSchema.safeParse(raw);
  if (!parsed.success) return zodErrorResponse(parsed.error);
  const input = parsed.data;

  try {
    // Coupe-circuit d'abord : coupé, rien d'autre n'est lu ni écrit.
    if ((await readUpsellServiceState()) !== 'on') return skip(leadId, input.action, 'upsell_off');
    return input.action === 'assign' ? await handleAssign(req, leadId, input) : await handleState(leadId, input);
  } catch (error) {
    return skip(leadId, input.action, 'storage_error', { error: errorText(error) });
  }
}
