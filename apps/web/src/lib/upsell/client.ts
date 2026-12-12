/**
 * Côté navigateur de l'upsell « 2e kit » (UPS-036) : l'appel de la route de la
 * coche, l'état de la visite, et la règle unique du panier composé.
 *
 * Quatre pièces, sans React (sauf le contexte, créé ici pour que le hook de la
 * cliente et l'envoi de la commande lisent la même chose) :
 *
 *  1. `patchUpsellState` — `PATCH /api/checkout/lead/[leadId]/upsell`, avec un
 *     délai et `keepalive`. NE LÈVE JAMAIS : l'échec de l'upsell ne bloque rien
 *     (R1, G6). Aucun prix ne part du navigateur (D04).
 *  2. `UpsellStateSync` — un seul appel à la fois ; un état arrivé pendant un
 *     appel en vol attend, et seul le dernier part. Échec : 2 nouveaux essais
 *     (1 s, 3 s), puis abandon silencieux.
 *  3. La visite (`getUpsellSession`…) : ce qui ne peut pas vivre dans le store
 *     du formulaire — le bras reçu du serveur, témoin compris (le store ne
 *     range qu'un bras qui porte une offre), l'issue du tirage (AR01, AR24),
 *     le refus de la ligne à la commande (AR10), une carte qui n'a pas pu être
 *     rendue. En mémoire, par fiche, jamais persisté.
 *  4. `composeLiveCart` — LA règle du panier composé côté navigateur : le hook
 *     `useComposedCart()` (tous les totaux affichés, AR15) et l'envoi de la
 *     commande passent par elle. Elle ne compose que si la carte peut être
 *     affichée : une case que la cliente ne voit pas ne lui est jamais facturée.
 *
 * Ce fichier n'écrit jamais `cartSnapshot` (D05) et ne lit aucun prix ailleurs
 * que dans l'offre servie par la page.
 */
import { createContext } from 'react';

import type { CartSnapshot } from '@/lib/checkout/schemas/common';

import { composeCart } from './compose-cart';
import { UPSELL_REQUIRED_BLOCKS, upsellContentLocale } from './content';
import {
  UPSELL_LOG,
  UPSELL_TEMPLATES,
  upsellStateResultSchema,
  type ComposedCart,
  type UpsellLogName,
  type UpsellOfferPublic,
  type UpsellOrderRef,
  type UpsellPlacement,
  type UpsellPresentation,
  type UpsellSelection,
  type UpsellServed,
  type UpsellServedArm,
  type UpsellStateInput,
  type UpsellStateResult,
} from './contracts';

// ─────────────────────────────────────────────────────────────────────────────
// 0. Journal du navigateur
// ─────────────────────────────────────────────────────────────────────────────

type UpsellClientLogLevel = 'warn' | 'error';

/**
 * Journal nommé, côté navigateur. Le formulaire n'a pas de canal de journaux
 * dans le navigateur : la console est le seul endroit où écrire sans réseau,
 * et le dépôt n'y admet que deux niveaux (avertissement, erreur).
 * Identifiants et codes seulement — jamais un téléphone, un prénom, une adresse.
 */
export function logUpsellClient(
  level: UpsellClientLogLevel,
  name: UpsellLogName,
  fields: Record<string, string | number | boolean | null | undefined> = {},
): void {
  try {
    if (typeof console === 'undefined') return;
    if (level === 'error') console.error(name, fields);
    else console.warn(name, fields);
  } catch {
    // Console indisponible ou verrouillée : un journal ne casse jamais le formulaire.
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. Appel de la route de la coche
// ─────────────────────────────────────────────────────────────────────────────

/** Délai du tirage (AR01, AR24) : sans réponse en 1,5 s, pas de carte. */
export const UPSELL_ASSIGN_TIMEOUT_MS = 1500;
/** Délai d'un enregistrement d'état : au-delà, c'est un échec comme un autre. */
export const UPSELL_STATE_TIMEOUT_MS = 8000;
/** Un seul envoi, 400 ms après le dernier changement. */
export const UPSELL_STATE_DEBOUNCE_MS = 400;
/** Attentes avant les 2 nouveaux essais. */
export const UPSELL_STATE_RETRY_DELAYS_MS: readonly number[] = [1000, 3000];

export type UpsellPatchFailure = 'network' | 'timeout' | 'http' | 'invalid_response';

export type UpsellPatchOutcome =
  | { ok: true; result: UpsellStateResult }
  | { ok: false; failure: UpsellPatchFailure; httpStatus: number | null };

export interface UpsellPatchOptions {
  /** Abandon au bout de ce délai (ms). */
  timeoutMs?: number;
  /** Sortie de page : l'appel survit à la fermeture de l'onglet. */
  keepalive?: boolean;
  /** Doublure pour les tests. */
  fetchImpl?: typeof fetch;
}

export function upsellStatePath(leadId: string): string {
  return `/api/checkout/lead/${encodeURIComponent(leadId)}/upsell`;
}

/**
 * Envoie un état (ou la demande de tirage) à la route de la coche. Rend
 * toujours un résultat : réseau coupé, délai dépassé, code HTTP d'erreur ou
 * réponse illisible donnent `{ ok: false }`, jamais une exception.
 */
export async function patchUpsellState(
  leadId: string,
  body: UpsellStateInput,
  options: UpsellPatchOptions = {},
): Promise<UpsellPatchOutcome> {
  const timeoutMs = options.timeoutMs ?? UPSELL_STATE_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let timedOut = false;
  try {
    const fetchFn = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn) return { ok: false, failure: 'network', httpStatus: null };

    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller?.abort();
        resolve('timeout');
      }, timeoutMs);
    });
    const call = fetchFn(upsellStatePath(leadId), {
      method: 'PATCH',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      keepalive: options.keepalive === true,
      signal: controller?.signal,
    });
    // L'appel abandonné peut se rejeter plus tard : rien ne doit remonter.
    call.catch(() => undefined);

    const response = await Promise.race([call, timeout]);
    if (response === 'timeout') return { ok: false, failure: 'timeout', httpStatus: null };
    if (!response.ok) return { ok: false, failure: 'http', httpStatus: response.status };

    const json: unknown = await response.json();
    const parsed = upsellStateResultSchema.safeParse(json);
    if (!parsed.success) return { ok: false, failure: 'invalid_response', httpStatus: response.status };
    return { ok: true, result: parsed.data };
  } catch {
    // Réseau coupé, appel abandonné, corps illisible : un échec, pas une exception.
    return { ok: false, failure: timedOut ? 'timeout' : 'network', httpStatus: null };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Enregistrement de l'état : un appel à la fois, le dernier état gagne
// ─────────────────────────────────────────────────────────────────────────────

export type UpsellSyncStatus = 'idle' | 'pending' | 'ok' | 'failed';

export interface UpsellStateSyncOptions {
  /** Envoie l'état COURANT (lu au moment de l'envoi). `null` : rien à envoyer. */
  send(options: { keepalive: boolean }): Promise<UpsellPatchOutcome> | null;
  /** Suivi pour les tests et le débogage (`data-upsell-sync`). */
  onStatus(status: UpsellSyncStatus): void;
  /** Réponse 200 du serveur, appliquée ou non. */
  onResult(result: UpsellStateResult): void;
  /** Les 3 essais ont échoué : journal, et rien d'autre. */
  onGiveUp(outcome: Extract<UpsellPatchOutcome, { ok: false }>): void;
  debounceMs?: number;
  retryDelaysMs?: readonly number[];
}

/**
 * File d'un seul élément. `schedule()` : un envoi 400 ms après le dernier
 * appel. Pendant un appel en vol, un nouvel état attend la fin de l'appel puis
 * part seul. Échec : 2 nouveaux essais (1 s, 3 s) avec l'état du moment, puis
 * `failed`. Ne lève jamais, ne retient jamais l'écran.
 */
export class UpsellStateSync {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private inFlight = false;
  private dirty = false;
  private attempt = 0;
  private disposed = false;

  constructor(private readonly options: UpsellStateSyncOptions) {}

  /** Vrai s'il reste un état à envoyer (minuterie, essai en attente, état arrivé pendant un vol). */
  hasPending(): boolean {
    return this.timer !== null || this.retryTimer !== null || this.dirty;
  }

  schedule(delayMs: number = this.options.debounceMs ?? UPSELL_STATE_DEBOUNCE_MS): void {
    if (this.disposed) return;
    this.clearTimer();
    if (delayMs <= 0) {
      void this.run(false);
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.run(false);
    }, delayMs);
  }

  /** Sortie de page : ce qui attend part tout de suite, avec `keepalive`. */
  flush(): void {
    if (this.disposed || !this.hasPending()) return;
    this.clearTimer();
    this.clearRetryTimer();
    if (this.inFlight) {
      this.dirty = true;
      return;
    }
    void this.run(true);
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimer();
    this.clearRetryTimer();
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private async run(keepalive: boolean): Promise<void> {
    if (this.inFlight) {
      this.dirty = true;
      return;
    }
    // Un nouvel état remplace l'essai qui attendait : on repart de zéro.
    if (this.retryTimer !== null) {
      this.clearRetryTimer();
      this.attempt = 0;
    }
    let outcome: UpsellPatchOutcome | null = null;
    this.inFlight = true;
    try {
      const sending = this.options.send({ keepalive });
      if (sending === null) return;
      this.options.onStatus('pending');
      outcome = await sending;
    } catch {
      // `send` ne doit pas lever ; si cela arrive, c'est un échec réseau.
      outcome = { ok: false, failure: 'network', httpStatus: null };
    } finally {
      this.inFlight = false;
    }
    if (this.disposed || outcome === null) return;

    if (this.dirty) {
      // Un état plus récent attend : c'est lui qui compte, il part seul.
      this.dirty = false;
      this.attempt = 0;
      if (outcome.ok) this.options.onResult(outcome.result);
      void this.run(keepalive);
      return;
    }
    if (outcome.ok) {
      this.attempt = 0;
      this.options.onStatus('ok');
      this.options.onResult(outcome.result);
      return;
    }
    const delays = this.options.retryDelaysMs ?? UPSELL_STATE_RETRY_DELAYS_MS;
    const delay = delays[this.attempt];
    if (delay === undefined) {
      this.attempt = 0;
      this.options.onStatus('failed');
      this.options.onGiveUp(outcome);
      return;
    }
    this.attempt += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.run(false);
    }, delay);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. La visite : bras reçu, issue du tirage, refus, carte bloquée
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Issue du tirage pour la fiche :
 *   - `idle`    : pas encore demandé ;
 *   - `pending` : demandé, réponse attendue ;
 *   - `ready`   : le serveur a répondu avec un bras (témoin compris) ;
 *   - `off`     : pas de réponse en 1,5 s, ou le serveur n'a rien affecté.
 */
export type UpsellAssignStatus = 'idle' | 'pending' | 'ready' | 'off';

export interface UpsellSessionAssignment {
  experimentId: string;
  armId: string;
  isControl: boolean;
}

/** Ligne d'upsell refusée à la commande (AR10) : code du serveur, pour le remerciement. */
export interface UpsellLineRefusal {
  code: string;
  reason: string | null;
}

/**
 * Ce que le serveur a répondu à la commande (décision CO-27) : montant des
 * lignes d'upsell réellement commandées et nombre d'unités. `null` quand la
 * réponse ne porte pas le champ. Le remerciement lit ceci, pas le panier
 * composé : une commande reconnue comme doublon d'une commande à un kit rend
 * `upsellCents: 0`, même case cochée.
 */
export interface UpsellOrderOutcome {
  upsellCents: number | null;
  itemsCount: number | null;
}

export interface UpsellSession {
  leadId: string | null;
  assign: UpsellAssignStatus;
  assignment: UpsellSessionAssignment | null;
  refusal: UpsellLineRefusal | null;
  /** Réponse de la commande, une fois passée ; `null` avant. */
  order: UpsellOrderOutcome | null;
  /** La carte n'a pas pu être rendue : nom du journal écrit. Rien n'est composé. */
  blocked: UpsellLogName | null;
}

const EMPTY_SESSION: UpsellSession = Object.freeze({
  leadId: null,
  assign: 'idle',
  assignment: null,
  refusal: null,
  order: null,
  blocked: null,
});

let session: UpsellSession = EMPTY_SESSION;
const sessionListeners = new Set<() => void>();

function setSession(next: UpsellSession): void {
  session = next;
  for (const listener of sessionListeners) listener();
}

/** État de la visite. Même référence tant que rien ne change (`useSyncExternalStore`). */
export function getUpsellSession(): UpsellSession {
  return session;
}

/** État vu par le rendu serveur : toujours vide. */
export function getServerUpsellSession(): UpsellSession {
  return EMPTY_SESSION;
}

export function subscribeUpsellSession(listener: () => void): () => void {
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
}

/** État de la visite POUR cette fiche : une autre fiche repart de zéro. */
export function upsellSessionFor(current: UpsellSession, leadId: string | null): UpsellSession {
  return leadId !== null && current.leadId === leadId ? current : EMPTY_SESSION;
}

function patchSession(leadId: string, patch: Partial<Omit<UpsellSession, 'leadId'>>): void {
  setSession({ ...upsellSessionFor(session, leadId), leadId, ...patch });
}

export function markUpsellAssignPending(leadId: string): void {
  patchSession(leadId, { assign: 'pending' });
}

export function markUpsellAssigned(leadId: string, assignment: UpsellSessionAssignment): void {
  patchSession(leadId, { assign: 'ready', assignment });
}

/** Pas de réponse en 1,5 s, ou rien d'affecté : pas de carte pour cette fiche (AR24). */
export function markUpsellAssignOff(leadId: string): void {
  patchSession(leadId, { assign: 'off', assignment: null });
}

/** La carte n'a pas pu être rendue (gabarit inconnu, erreur de rendu) : rien n'est composé. */
export function blockUpsell(leadId: string, log: UpsellLogName): void {
  if (upsellSessionFor(session, leadId).blocked === log) return;
  patchSession(leadId, { blocked: log });
}

/**
 * La commande a refusé la ligne d'upsell (409 `upsell_unavailable`, ou 422 avec
 * un 2e kit) : la carte se replie, plus rien n'est composé pour cette fiche, et
 * le remerciement saura dire « 1 kit. Le 2e n'était plus disponible. » (AR10).
 */
export function signalUpsellLineRefused(input: {
  leadId: string;
  code: string;
  reason?: string | null;
  offerId?: string | null;
  armId?: string | null;
}): void {
  patchSession(input.leadId, { refusal: { code: input.code, reason: input.reason ?? null } });
  logUpsellClient('warn', UPSELL_LOG.lineRefused, {
    leadId: input.leadId,
    code: input.code,
    reason: input.reason ?? null,
    offerId: input.offerId ?? null,
    armId: input.armId ?? null,
  });
}

/**
 * La commande est passée : garde ce que le serveur a compté (CO-27). Une valeur
 * absente ou qui n'est pas un entier positif ou nul est rangée à `null`.
 */
export function recordUpsellOrderResult(
  leadId: string,
  response: { upsellCents?: number | null; itemsCount?: number | null },
): void {
  const count = (value: number | null | undefined) =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
  patchSession(leadId, {
    order: { upsellCents: count(response.upsellCents), itemsCount: count(response.itemsCount) },
  });
}

/** Tests, et « Nouvelle commande ». */
export function resetUpsellSession(): void {
  setSession(EMPTY_SESSION);
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. Ce que la page a servi, et le panier composé
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Ce que la page a chargé (`loadServedUpsell`, CO-08) et passe au formulaire.
 * `null` par défaut : sans fournisseur, le formulaire est celui d'aujourd'hui.
 */
export const UpsellServedContext = createContext<UpsellServed | null>(null);

export interface UpsellTarget {
  arm: UpsellServedArm;
  presentation: UpsellPresentation;
  offer: UpsellOfferPublic;
}

const KNOWN_TEMPLATES: ReadonlySet<string> = new Set(UPSELL_TEMPLATES);

/** Vrai si tous les blocs obligatoires du gabarit sont remplis pour la langue. */
export function hasRequiredUpsellContent(presentation: UpsellPresentation, language: string): boolean {
  const required = UPSELL_REQUIRED_BLOCKS[presentation.template];
  if (!required) return false;
  const blocks = presentation.content?.[upsellContentLocale(language)];
  if (blocks === null || blocks === undefined || typeof blocks !== 'object') return false;
  return required.every((key) => {
    const text = blocks[key];
    return typeof text === 'string' && text.trim() !== '';
  });
}

/**
 * La carte de la sélection, si la page la sert encore : même expérience, bras
 * non témoin, présentation et offre présentes et concordantes. Ne regarde ni
 * la langue ni l'issue du tirage.
 */
export function resolveUpsellTarget(
  served: UpsellServed | null,
  selection: UpsellSelection | null,
  placement: UpsellPlacement,
): UpsellTarget | null {
  if (!served || !selection) return null;
  if (served.placement !== placement || served.experimentId !== selection.experimentId) return null;
  const arm = served.arms.find((candidate) => candidate.armId === selection.armId);
  if (!arm || arm.isControl || arm.presentationId !== selection.presentationId) return null;
  const presentation = served.presentations.find(
    (candidate) => candidate.presentationId === selection.presentationId,
  );
  if (!presentation || presentation.placement !== placement || presentation.offerId !== selection.offerId) {
    return null;
  }
  const offer = served.offers.find((candidate) => candidate.offerId === selection.offerId);
  if (!offer) return null;
  return { arm, presentation, offer };
}

export interface UpsellLiveInput {
  served: UpsellServed | null;
  selection: UpsellSelection | null;
  leadId: string | null;
  /** Langue d'affichage du formulaire (`fr`, `ar`, `en`). */
  language: string;
  placement?: UpsellPlacement;
  /** État de la visite ; par défaut, celui du moment. */
  session?: UpsellSession;
}

/**
 * La carte que la cliente peut VOIR et cocher, ou `null`. `null` dès que
 * quelque chose manque : service coupé, fiche du témoin, tirage sans réponse,
 * gabarit inconnu, texte manquant pour la langue, ligne refusée, rendu en échec.
 * C'est la seule condition de composition du panier.
 */
export function resolveLiveUpsell(input: UpsellLiveInput): UpsellTarget | null {
  const target = resolveUpsellTarget(input.served, input.selection, input.placement ?? 'step2_inline');
  if (!target || input.leadId === null) return null;
  const visit = upsellSessionFor(input.session ?? session, input.leadId);
  if (visit.assign === 'off' || visit.refusal !== null || visit.blocked !== null) return null;
  // Le serveur a répondu avec un autre bras que celui de la sélection : la sélection est périmée.
  if (visit.assignment !== null && visit.assignment.armId !== target.arm.armId) return null;
  if (!KNOWN_TEMPLATES.has(target.presentation.template)) return null;
  if (!hasRequiredUpsellContent(target.presentation, input.language)) return null;
  return target;
}

/**
 * Panier composé de la visite : `null` quand il n'y a rien à composer (le
 * panier reçu sert alors tel quel, par identité), sinon le résultat de
 * `composeCart`. Le prix de la ligne suit le code promo réellement appliqué au
 * moment de l'appel (`promoCodeApplied`, AR28, AR31), pas une valeur mémorisée.
 */
export function composeLiveCart(
  input: UpsellLiveInput & { base: CartSnapshot | null; promoCodeApplied: boolean },
): ComposedCart | null {
  if (input.base === null || !input.selection || input.selection.selected !== true) return null;
  const target = resolveLiveUpsell(input);
  if (!target) return null;
  // La commande est passée et le serveur dit qu'elle ne porte pas de 2e kit
  // (doublon d'une commande à un kit) : plus rien n'est composé pour la fiche.
  if (input.leadId !== null && upsellSessionFor(input.session ?? session, input.leadId).order?.upsellCents === 0) {
    return null;
  }
  const composed = composeCart(
    input.base,
    { ...input.selection, promoCodeApplied: input.promoCodeApplied },
    target.offer,
  );
  return composed !== null && composed.upsellApplied ? composed : null;
}

/**
 * Bras de la fiche à joindre à la commande (`upsell { experimentId, armId }`) et
 * à l'événement d'achat, témoin compris. `null` : la fiche n'est dans aucune
 * expérience connue du navigateur — la commande part alors exactement comme
 * aujourd'hui.
 */
export function readUpsellOrderRef(input: UpsellLiveInput): UpsellOrderRef | null {
  if (!input.served || input.leadId === null) return null;
  const visit = upsellSessionFor(input.session ?? session, input.leadId);
  if (visit.assign === 'ready' && visit.assignment !== null) {
    return visit.assignment.experimentId === input.served.experimentId
      ? { experimentId: visit.assignment.experimentId, armId: visit.assignment.armId }
      : null;
  }
  if (visit.assign === 'off') return null;
  // Rechargement : le bras reçu à une visite précédente est dans la sélection.
  const target = resolveUpsellTarget(input.served, input.selection, input.placement ?? 'step2_inline');
  return target && input.selection
    ? { experimentId: input.selection.experimentId, armId: input.selection.armId }
    : null;
}
