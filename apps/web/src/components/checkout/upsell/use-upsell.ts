/**
 * use-upsell — état de la carte du 2e kit côté cliente (UPS-036).
 * docs/upsell-duo/04-experience-cliente/composants.md §3.
 *
 * Deux hooks :
 *   - `useUpsell(placement)` : ce que `UpsellSlot` affiche — bras reçu du
 *     serveur, coche, enregistrement, exposition, valeurs des variables ;
 *   - `useComposedCart(base?)` : LE panier de tous les totaux affichés (AR15).
 *     Sans 2e kit coché, ou carte absente : le panier reçu, par identité.
 *
 * Règles tenues ici :
 *   - le bras vient du SERVEUR (`PATCH …/upsell`, action `assign`, une fois par
 *     fiche). Sans réponse en 1,5 s : pas de carte, même si la réponse arrive
 *     ensuite (AR01, AR24) ;
 *   - la sélection vit à part dans le store ; `cartSnapshot` n'est jamais
 *     écrit (D05). Aucune case n'est cochée d'avance (D01) ;
 *   - la coche met l'écran à jour tout de suite ; UN `PATCH` part 400 ms après
 *     le dernier appui, avec l'état final. Son échec est silencieux : 2 nouveaux
 *     essais (1 s, 3 s), puis `sync: failed` et un journal. Jamais d'exception,
 *     jamais de bandeau, jamais d'attente pour la commande (R1, G6) ;
 *   - `upsell_view` part quand `exposed` passe de faux à vrai : carte visible à
 *     50 % pendant 1 s, une fois par fiche (CO-01) ;
 *   - un code promo saisi ou retiré change le prix et le total aussitôt, la
 *     case reste cochée (AR28, AR31).
 */
'use client';

import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefCallback,
} from 'react';

import { useWizardTranslation } from '@/lib/checkout/i18n/use-wizard-translation';
import type { CartSnapshot } from '@/lib/checkout/schemas/common';
import { checkoutTotalCents, shippingCentsFromPrice } from '@/lib/checkout/shipping-fee';
import { isOptimisticWizardClientEnabled } from '@/lib/checkout/flags';
import { shouldResetUpsellSelection } from '@/lib/checkout/state/form-context-sync';
import { getLeadSyncQueue } from '@/lib/checkout/state/lead-sync-singleton';
import { selectAppliedCoupon } from '@/lib/checkout/state/use-applied-coupon';
import { selectLanguage, useWizardStore, type WizardState } from '@/lib/checkout/state/wizard-store';
import { useShippingConfig } from '@/lib/checkout/use-shipping-config';
import { getAnonymousId } from '@/lib/tracking/identity';
import { useTracking } from '@/lib/tracking/use-tracking';
import {
  UPSELL_ASSIGN_TIMEOUT_MS,
  UPSELL_STATE_DEBOUNCE_MS,
  UpsellServedContext,
  UpsellStateSync,
  composeLiveCart,
  getServerUpsellSession,
  getUpsellSession,
  logUpsellClient,
  markUpsellAssignOff,
  markUpsellAssignPending,
  markUpsellAssigned,
  patchUpsellState,
  resolveLiveUpsell,
  resolveUpsellTarget,
  subscribeUpsellSession,
  upsellSessionFor,
  type UpsellSession,
  type UpsellSyncStatus,
} from '@/lib/upsell/client';
import { composeCart, resolveUpsellReference } from '@/lib/upsell/compose-cart';
import {
  UPSELL_LOG,
  type UpsellDevice,
  type UpsellOfferPublic,
  type UpsellPresentation,
  type UpsellPriceCase,
  type UpsellSelection,
  type UpsellServed,
  type UpsellStateInput,
  type UpsellStateResult,
  type UpsellStateSkipReason,
  type UpsellVariables,
} from '@/lib/upsell/contracts';
import {
  UPSELL_EVENTS,
  buildUpsellSelectParams,
  buildUpsellUnselectParams,
  buildUpsellViewParams,
  type UpsellEventContext,
} from '@/lib/upsell/tracking-events';

import { formatUpsellAmount } from './UpsellPrice';

/** Seul emplacement de la version 1. */
export type UpsellSlotPlacement = 'step2_inline';

/** Carte visible à 50 % pendant 1 s. */
export const UPSELL_VIEW_THRESHOLD = 0.5;
export const UPSELL_VIEW_DWELL_MS = 1000;
/** L'annonce au lecteur d'écran s'efface après 2 s. */
export const UPSELL_ANNOUNCEMENT_CLEAR_MS = 2000;

const ACTION_BAR_SELECTOR = '[data-testid="wizard-action-bar"]';

/** Raisons pour lesquelles le serveur retire l'encadré : la sélection est effacée (erreurs.csv). */
const CLEARING_SKIP_REASONS: ReadonlySet<UpsellStateSkipReason> = new Set<UpsellStateSkipReason>([
  'upsell_off',
  'experiment_not_running',
  'unknown_arm',
  'offer_unavailable',
  'not_eligible',
]);

export interface UpsellViewMeta {
  experimentId: string;
  armId: string;
  offerId: string;
  presentationId: string;
}

export type UpsellView =
  | { status: 'off' }
  | {
      status: 'ready' | 'unavailable';
      /** Gabarit, contenu, style, média. */
      presentation: UpsellPresentation;
      selected: boolean;
      sync: UpsellSyncStatus;
      /** Valeurs des `{{…}}` du cas en cours, en centimes et en texte brut. */
      variables: UpsellVariables;
      /** Cas de prix en cours (AR28) : `data-upsell-price`. */
      priceCase: UpsellPriceCase;
      /** Vrai une fois la carte vue (`data-upsell-viewed`). */
      exposed: boolean;
      /** Texte de la zone `aria-live` ; `''` au repos. */
      announcement: string;
      toggle(next?: boolean): void;
      /** À poser sur la carte, pour mesurer l'exposition. */
      viewRef: RefCallback<HTMLElement>;
      meta: UpsellViewMeta;
    };

export interface UseUpsellOptions {
  /** La carte est dépliée (la ville est connue). Repliée, elle n'est jamais comptée comme vue. */
  open?: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// Lectures partagées
// ─────────────────────────────────────────────────────────────────────────────

/** Un code PROMO valide est appliqué (saisi, ou venu du lien). Un crédit de fidélité ne compte pas (AR28, AR31). */
function selectPromoCodeApplied(state: WizardState): boolean {
  const coupon = selectAppliedCoupon(state);
  return coupon.hasDiscount && coupon.isPromo;
}

function useUpsellSession(leadId: string | null): UpsellSession {
  const current = useSyncExternalStore(subscribeUpsellSession, getUpsellSession, getServerUpsellSession);
  return upsellSessionFor(current, leadId);
}

/**
 * Le panier de tous les totaux affichés : récapitulatif, barre d'action, bouton
 * du formulaire, annonce (AR15). `base` omis : le panier du store. Sans 2e kit
 * coché, ou quand la carte ne peut pas être affichée : `base` par identité.
 */
export function useComposedCart(base?: CartSnapshot | null): CartSnapshot | null {
  const served = useContext(UpsellServedContext);
  const stored = useWizardStore((state) => state.cartSnapshot);
  const selection = useWizardStore((state) => state.upsell);
  const leadId = useWizardStore((state) => state.leadId);
  const language = useWizardStore(selectLanguage);
  const promoCodeApplied = useWizardStore(selectPromoCodeApplied);
  const session = useUpsellSession(leadId);
  const cart = base === undefined ? stored : base;

  const composed = useMemo(
    () => composeLiveCart({ base: cart, served, selection, leadId, language, session, promoCodeApplied }),
    [cart, served, selection, leadId, language, session, promoCodeApplied],
  );
  return composed === null ? cart : composed.cart;
}

// ─────────────────────────────────────────────────────────────────────────────
// Tirage du bras (AR01) — une fois par fiche, hors du cycle de vie du composant
// ─────────────────────────────────────────────────────────────────────────────

function detectDevice(): UpsellDevice | undefined {
  if (typeof window === 'undefined' || typeof window.innerWidth !== 'number') return undefined;
  if (window.innerWidth < 640) return 'mobile';
  return window.innerWidth < 1024 ? 'tablet' : 'desktop';
}

/** La fiche créée en tâche de fond doit exister avant le tirage ; on ne l'attend pas plus de 1,5 s. */
async function waitForLeadWrite(): Promise<void> {
  if (!isOptimisticWizardClientEnabled()) return;
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    await Promise.race([
      getLeadSyncQueue().flush(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, UPSELL_ASSIGN_TIMEOUT_MS);
      }),
    ]);
  } catch {
    // La file a échoué : le tirage dira `lead_not_found`, sans carte. Rien à faire ici.
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/**
 * Applique un bras reçu du serveur : il fait autorité (AR01). Témoin : pas de
 * carte, sélection effacée. Autre bras que celui de la sélection : la sélection
 * repart décochée sur le bras du serveur.
 */
function adoptServerArm(leadId: string, served: UpsellServed, result: UpsellStateResult): void {
  const store = useWizardStore.getState();
  if (store.leadId !== leadId) return;
  const armId = result.armId;
  const experimentId = result.experimentId ?? served.experimentId;
  if (!armId || experimentId !== served.experimentId) {
    if (store.upsell) store.clearUpsell();
    markUpsellAssignOff(leadId);
    return;
  }
  const arm = served.arms.find((candidate) => candidate.armId === armId);
  const isControl = result.isControl === true || arm?.isControl === true;
  markUpsellAssigned(leadId, { experimentId, armId, isControl });

  const presentation =
    !isControl && arm?.presentationId
      ? served.presentations.find((candidate) => candidate.presentationId === arm.presentationId)
      : undefined;
  if (!presentation) {
    // Témoin, ou bras dont la présentation n'est pas servie : aucune carte.
    if (store.upsell) store.clearUpsell();
    return;
  }
  const incoming = { experimentId, armId, offerId: presentation.offerId };
  const current = store.upsell;
  if (
    !current ||
    current.presentationId !== presentation.presentationId ||
    shouldResetUpsellSelection(current, incoming)
  ) {
    store.setUpsellAssignment({ ...incoming, presentationId: presentation.presentationId });
  }
}

/** Réponse `applied: false` : l'encadré disparaît quand le serveur le demande. */
function applySkip(leadId: string, reason: UpsellStateSkipReason | undefined): void {
  if (reason === undefined || !CLEARING_SKIP_REASONS.has(reason)) return;
  const store = useWizardStore.getState();
  if (store.leadId !== leadId) return;
  if (store.upsell) store.clearUpsell();
  markUpsellAssignOff(leadId);
}

async function requestAssignment(leadId: string, served: UpsellServed, locale: 'fr' | 'ar' | 'en'): Promise<void> {
  if (upsellSessionFor(getUpsellSession(), leadId).assign !== 'idle') return;
  markUpsellAssignPending(leadId);
  try {
    await waitForLeadWrite();
    const body: UpsellStateInput = { action: 'assign', locale };
    const device = detectDevice();
    if (device) body.device = device;
    const anonymousId = getAnonymousId();
    if (anonymousId) body.anonymousId = anonymousId.slice(0, 120);
    if (served.forcedArmKey) body.forcedArmKey = served.forcedArmKey;

    const outcome = await patchUpsellState(leadId, body, { timeoutMs: UPSELL_ASSIGN_TIMEOUT_MS });
    if (outcome.ok && outcome.result.applied) {
      adoptServerArm(leadId, served, outcome.result);
      return;
    }
    if (outcome.ok) {
      const store = useWizardStore.getState();
      if (store.leadId === leadId && store.upsell && CLEARING_SKIP_REASONS.has(outcome.result.reason ?? 'upsell_off')) {
        store.clearUpsell();
      }
      markUpsellAssignOff(leadId);
      return;
    }
    // Pas de réponse en 1,5 s (AR24). Une sélection d'une visite précédente porte
    // déjà un bras reçu du serveur : elle reste affichée. Sinon : pas de carte.
    const store = useWizardStore.getState();
    const known = store.leadId === leadId ? resolveUpsellTarget(served, store.upsell, served.placement) : null;
    if (known && store.upsell) {
      markUpsellAssigned(leadId, {
        experimentId: store.upsell.experimentId,
        armId: store.upsell.armId,
        isControl: false,
      });
    } else {
      markUpsellAssignOff(leadId);
    }
  } catch {
    // Rien ne remonte vers le formulaire : pas de carte, et c'est tout.
    markUpsellAssignOff(leadId);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Valeurs des variables
// ─────────────────────────────────────────────────────────────────────────────

interface UpsellNumbers {
  variables: UpsellVariables;
  /** Total hors livraison du panier tel qu'il est (avec le 2e kit s'il est coché), avant remise. */
  cartTotalCents: number;
  /** Base du plafond de la remise : lignes principales (AR06). */
  mainSubtotalCents: number;
}

function computeNumbers(input: {
  base: CartSnapshot | null;
  selection: UpsellSelection;
  offer: UpsellOfferPublic;
  promoCodeApplied: boolean;
  creditCents: number;
  city: string | null;
  firstName: string | null;
}): UpsellNumbers | null {
  // Le panier « 2e kit coché », que la case le soit ou non : c'est lui que la carte décrit.
  const withUpsell = composeCart(
    input.base,
    { ...input.selection, selected: true, promoCodeApplied: input.promoCodeApplied },
    input.offer,
  );
  if (withUpsell === null || !withUpsell.upsellApplied) return null;

  let reference: number | null = 0;
  for (const line of input.offer.lines) {
    const unit = resolveUpsellReference(withUpsell, line, input.creditCents, input.promoCodeApplied);
    reference = unit === null || reference === null ? null : reference + unit * line.quantity;
  }
  const prix = withUpsell.upsellCents;
  const prixReference = reference !== null && reference > prix ? reference : null;
  const credit = Math.max(0, Math.min(input.creditCents, withUpsell.mainSubtotalCents));
  const total = withUpsell.mainSubtotalCents - credit + prix;
  const units = withUpsell.units;

  return {
    variables: {
      prix,
      prix_reference: prixReference,
      economie: prixReference === null ? null : prixReference - prix,
      total,
      // Jamais d'arrondi : un prix par kit qui ne tombe pas juste n'est pas affiché (CO-21).
      prix_par_kit: units > 0 && total % units === 0 ? total / units : null,
      nb_kits: units,
      ville: input.city,
      prenom: input.firstName,
      taux_prise: null,
    },
    cartTotalCents: input.selection.selected ? withUpsell.cart.totalCents : (input.base?.totalCents ?? 0),
    mainSubtotalCents: withUpsell.mainSubtotalCents,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Exposition
// ─────────────────────────────────────────────────────────────────────────────

/** Hauteur masquée en bas de la fenêtre : barre d'action visible (fixe ou collante) + clavier. */
function bottomInsetPx(): number {
  let inset = 0;
  try {
    const bar = document.querySelector<HTMLElement>(ACTION_BAR_SELECTOR);
    if (bar && bar.getAttribute('data-visible') !== 'false') {
      const position = window.getComputedStyle(bar).position;
      if (position === 'fixed' || position === 'sticky') inset += Math.max(0, bar.getBoundingClientRect().height);
    }
    const viewport = window.visualViewport;
    if (viewport) inset += Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
  } catch {
    // Mesure impossible : pas de marge, la règle des 50 % reste appliquée.
  }
  return Math.round(inset);
}

/** La moitié de la carte au moins est dans la fenêtre, au-dessus de la barre et du clavier. */
function isHalfVisible(element: HTMLElement, insetPx: number): boolean {
  const rect = element.getBoundingClientRect();
  if (rect.height <= 0) return false;
  const top = Math.max(rect.top, 0);
  const bottom = Math.min(rect.bottom, window.innerHeight - insetPx);
  return (bottom - top) / rect.height >= UPSELL_VIEW_THRESHOLD;
}

// ─────────────────────────────────────────────────────────────────────────────
// Le hook de la carte
// ─────────────────────────────────────────────────────────────────────────────

type AnnouncementKind = 'toggle' | 'price';

interface Latest {
  leadId: string | null;
  live: boolean;
  language: 'fr' | 'ar' | 'en';
  promoCode: string | null;
  eventContext: UpsellEventContext | null;
  announce(kind: AnnouncementKind, selected: boolean): string;
}

export function useUpsell(placement: UpsellSlotPlacement, options: UseUpsellOptions = {}): UpsellView {
  const open = options.open !== false;
  const served = useContext(UpsellServedContext);
  const { t, language } = useWizardTranslation();
  const { emit } = useTracking();
  const { freeShipping } = useShippingConfig();

  const leadId = useWizardStore((state) => state.leadId);
  const selection = useWizardStore((state) => state.upsell);
  const base = useWizardStore((state) => state.cartSnapshot);
  const couponCode = useWizardStore((state) => state.couponCode);
  const creditCentsRaw = useWizardStore((state) => state.creditCents);
  const couponKind = useWizardStore((state) => state.couponKind);
  const firstName = useWizardStore((state) => state.leadDraft.firstName);
  const city = useWizardStore((state) => state.addressDraft.city);
  const cityNameAr = useWizardStore((state) => state.addressDraft.cityNameAr);
  const cityDeliveryPriceMad = useWizardStore((state) => state.addressDraft.cityDeliveryPriceMad);
  const session = useUpsellSession(leadId);

  const coupon = useMemo(
    () => selectAppliedCoupon({ couponCode, creditCents: creditCentsRaw, couponKind }),
    [couponCode, creditCentsRaw, couponKind],
  );
  const promoCodeApplied = coupon.hasDiscount && coupon.isPromo;
  const priceCase: UpsellPriceCase = promoCodeApplied ? 'with_code' : 'no_code';

  const target = useMemo(() => resolveUpsellTarget(served, selection, placement), [served, selection, placement]);
  const live = useMemo(
    () => resolveLiveUpsell({ served, selection, leadId, language, placement, session }) !== null,
    [served, selection, leadId, language, placement, session],
  );
  const refused = session.refusal !== null;

  const numbers = useMemo(() => {
    if (!target || !selection) return null;
    const ville = (language === 'ar' && cityNameAr ? cityNameAr : city).trim();
    return computeNumbers({
      base,
      selection,
      offer: target.offer,
      promoCodeApplied,
      creditCents: coupon.creditCents,
      city: ville === '' ? null : ville,
      firstName: firstName.trim() === '' ? null : firstName.trim(),
    });
  }, [target, selection, base, promoCodeApplied, coupon.creditCents, language, city, cityNameAr, firstName]);

  const [sync, setSync] = useState<UpsellSyncStatus>('idle');
  const [announcement, setAnnouncement] = useState('');
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [mountedAt] = useState(() => Date.now());
  const viewRef = useCallback<RefCallback<HTMLElement>>((node) => setElement(node), []);

  const servedRef = useRef(served);
  servedRef.current = served;
  const syncRef = useRef<UpsellStateSync | null>(null);
  const toggleCount = useRef(0);
  const viewedAt = useRef<number | null>(null);
  const selectedAt = useRef<number | null>(null);
  const announceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingAnnouncement = useRef<AnnouncementKind | null>(null);
  const previousCase = useRef<UpsellPriceCase | null>(null);

  // Ce que les minuteries et les écouteurs liront au moment d'agir.
  const latest = useRef<Latest>({
    leadId: null,
    live: false,
    language,
    promoCode: null,
    eventContext: null,
    announce: () => '',
  });
  const shippingCents = shippingCentsFromPrice(cityDeliveryPriceMad, freeShipping);
  latest.current = {
    leadId,
    live: live && numbers !== null,
    language,
    promoCode: promoCodeApplied ? coupon.code : null,
    eventContext:
      target && selection && numbers
        ? {
            experimentId: selection.experimentId,
            armId: selection.armId,
            offerId: selection.offerId,
            presentationId: selection.presentationId,
            placement,
            priceCents: numbers.variables.prix,
            locale: language,
          }
        : null,
    announce: (kind, selected) => {
      if (!numbers) return '';
      const head =
        kind === 'price'
          ? t.upsell.announcePriceChanged
          : selected
            ? t.upsell.announceAdded
            : t.upsell.announceRemoved;
      const delivered = checkoutTotalCents({
        cartTotalCents: numbers.cartTotalCents,
        creditCents: coupon.creditCents,
        shippingCents,
        creditBaseCents: numbers.mainSubtotalCents,
      });
      const amount = formatUpsellAmount(delivered, language);
      if (amount === null) return head;
      const separator = language === 'fr' ? ' : ' : ': ';
      return `${head} ${t.addressV2.totalLabel}${separator}${amount} ${t.cartRecap.currency}.`;
    },
  };

  // ── Tirage : une fois par fiche, à l'entrée de l'étape 2 ─────────────────
  useEffect(() => {
    if (!served || !leadId || served.placement !== placement) return;
    void requestAssignment(leadId, served, language);
    // La langue du tirage est celle de l'entrée à l'étape 2 : pas de nouveau tirage si elle change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [served, leadId, placement]);

  // ── Le store garde le cas de prix en cours (AR28) ────────────────────────
  useEffect(() => {
    if (selection && selection.promoCodeApplied !== promoCodeApplied) {
      useWizardStore.getState().setUpsellPromoCodeApplied(promoCodeApplied);
    }
  }, [selection, promoCodeApplied]);

  // ── Enregistrement de l'état ─────────────────────────────────────────────
  useEffect(() => {
    const instance = new UpsellStateSync({
      send: ({ keepalive }) => {
        const now = latest.current;
        const current = useWizardStore.getState().upsell;
        if (!now.leadId || !now.live || !current) return null;
        const body: UpsellStateInput = {
          action: 'state',
          experimentId: current.experimentId,
          armId: current.armId,
          exposed: current.exposed,
          selected: current.selected,
          couponCode: now.promoCode,
          locale: now.language,
        };
        const device = detectDevice();
        if (device) body.device = device;
        return patchUpsellState(now.leadId, body, { keepalive });
      },
      onStatus: setSync,
      onResult: (result) => {
        const now = latest.current;
        if (!now.leadId) return;
        if (!result.applied) {
          applySkip(now.leadId, result.reason);
          return;
        }
        const current = useWizardStore.getState().upsell;
        const servedNow = servedRef.current;
        if (servedNow && current && result.armId && result.armId !== current.armId) {
          adoptServerArm(now.leadId, servedNow, result);
        }
      },
      onGiveUp: (outcome) => {
        const current = useWizardStore.getState().upsell;
        logUpsellClient('warn', UPSELL_LOG.patchFailed, {
          leadId: latest.current.leadId,
          armId: current?.armId ?? null,
          selected: current?.selected ?? null,
          httpStatus: outcome.httpStatus,
          failure: outcome.failure,
        });
      },
    });
    syncRef.current = instance;

    // Sortie de page : l'état en attente part tout de suite, avec `keepalive`.
    const onPageHide = () => instance.flush();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') instance.flush();
    };
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
      instance.flush();
      instance.dispose();
      if (syncRef.current === instance) syncRef.current = null;
    };
  }, []);
  // ── Annonce : une seule, 400 ms après le dernier changement ──────────────
  const scheduleAnnouncement = useCallback((kind: AnnouncementKind) => {
    pendingAnnouncement.current = kind;
    if (announceTimer.current !== null) clearTimeout(announceTimer.current);
    announceTimer.current = setTimeout(() => {
      announceTimer.current = null;
      const pending = pendingAnnouncement.current;
      pendingAnnouncement.current = null;
      const current = useWizardStore.getState().upsell;
      if (pending === null || !current || !latest.current.live) return;
      // Un changement de prix n'est annoncé que case cochée.
      if (pending === 'price' && !current.selected) return;
      setAnnouncement(latest.current.announce(pending, current.selected));
      if (clearTimer.current !== null) clearTimeout(clearTimer.current);
      clearTimer.current = setTimeout(() => {
        clearTimer.current = null;
        setAnnouncement('');
      }, UPSELL_ANNOUNCEMENT_CLEAR_MS);
    }, UPSELL_STATE_DEBOUNCE_MS);
  }, []);
  useEffect(
    () => () => {
      if (announceTimer.current !== null) clearTimeout(announceTimer.current);
      if (clearTimer.current !== null) clearTimeout(clearTimer.current);
    },
    [],
  );

  // ── Code promo saisi ou retiré : prix et total changent aussitôt (AR28) ──
  const liveNow = live && numbers !== null;
  useEffect(() => {
    if (!liveNow) {
      previousCase.current = null;
      return;
    }
    const previous = previousCase.current;
    previousCase.current = priceCase;
    if (previous === null || previous === priceCase) return;
    // Le serveur réécrit le panier de la fiche au prix du cas en cours.
    syncRef.current?.schedule();
    // Un appui en cours d'annonce garde la main : son annonce porte déjà le nouveau total.
    if (pendingAnnouncement.current !== 'toggle') scheduleAnnouncement('price');
  }, [liveNow, priceCase, scheduleAnnouncement]);

  // ── Coche ────────────────────────────────────────────────────────────────
  const toggle = useCallback(
    (next?: boolean) => {
      const store = useWizardStore.getState();
      const current = store.upsell;
      const now = latest.current;
      if (!current || !now.live) return;
      const wanted = next ?? !current.selected;
      if (wanted === current.selected) return;
      store.setUpsellSelected(wanted);

      toggleCount.current += 1;
      const at = Date.now();
      if (now.eventContext) {
        if (wanted) {
          emit(
            UPSELL_EVENTS.select,
            buildUpsellSelectParams(
              now.eventContext,
              toggleCount.current,
              viewedAt.current === null ? undefined : at - viewedAt.current,
            ),
          );
        } else {
          emit(
            UPSELL_EVENTS.unselect,
            buildUpsellUnselectParams(
              now.eventContext,
              toggleCount.current,
              selectedAt.current === null ? undefined : at - selectedAt.current,
            ),
          );
        }
      }
      if (wanted) selectedAt.current = at;
      syncRef.current?.schedule();
      scheduleAnnouncement('toggle');
    },
    [emit, scheduleAnnouncement],
  );

  // ── Exposition : 50 % pendant 1 s, une fois par fiche ────────────────────
  const exposed = selection?.exposed === true;
  useEffect(() => {
    if (!element || !open || !liveNow || exposed) return;

    const expose = () => {
      const store = useWizardStore.getState();
      if (!store.upsell || store.upsell.exposed) return;
      store.markUpsellExposed();
      const at = Date.now();
      viewedAt.current = at;
      // `exposed` vient de passer de faux à vrai : c'est le seul moment où la vue part (CO-01).
      const context = latest.current.eventContext;
      if (context) emit(UPSELL_EVENTS.view, buildUpsellViewParams(context, at - mountedAt));
      syncRef.current?.schedule(0);
    };

    // Sans IntersectionObserver : l'exposition est comptée à l'ouverture.
    if (typeof IntersectionObserver === 'undefined') {
      expose();
      return;
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    let observer: IntersectionObserver | null = null;
    let margin = -1;
    let ratio = 0;
    let stopped = false;

    const visible = () => ratio >= UPSELL_VIEW_THRESHOLD && isHalfVisible(element, bottomInsetPx());
    const stopTimer = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };
    const evaluate = () => {
      if (stopped) return;
      const inset = bottomInsetPx();
      if (inset !== margin) {
        // La barre ou le clavier a changé de hauteur : nouvelle marge basse.
        observe(inset);
        return;
      }
      if (!visible()) {
        stopTimer();
        return;
      }
      if (timer === null) {
        timer = setTimeout(() => {
          timer = null;
          if (!stopped && visible()) expose();
        }, UPSELL_VIEW_DWELL_MS);
      }
    };
    function observe(inset: number): void {
      observer?.disconnect();
      margin = inset;
      ratio = 0;
      stopTimer();
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[entries.length - 1];
          if (entry) ratio = entry.isIntersecting ? entry.intersectionRatio : 0;
          evaluate();
        },
        { threshold: [0, UPSELL_VIEW_THRESHOLD, 1], rootMargin: `0px 0px -${inset}px 0px` },
      );
      observer.observe(element as HTMLElement);
    }

    observe(bottomInsetPx());
    const viewport = window.visualViewport ?? null;
    window.addEventListener('resize', evaluate);
    window.addEventListener('scroll', evaluate, { passive: true, capture: true });
    viewport?.addEventListener('resize', evaluate);
    viewport?.addEventListener('scroll', evaluate);
    return () => {
      stopped = true;
      stopTimer();
      observer?.disconnect();
      window.removeEventListener('resize', evaluate);
      window.removeEventListener('scroll', evaluate, { capture: true });
      viewport?.removeEventListener('resize', evaluate);
      viewport?.removeEventListener('scroll', evaluate);
    };
  }, [element, open, liveNow, exposed, emit, mountedAt]);

  // ── Ce que la carte reçoit ───────────────────────────────────────────────
  return useMemo<UpsellView>(() => {
    if (!target || !selection || !numbers) return { status: 'off' };
    if (!refused && !live) return { status: 'off' };
    return {
      status: refused ? 'unavailable' : 'ready',
      presentation: target.presentation,
      selected: refused ? false : selection.selected,
      sync,
      variables: numbers.variables,
      priceCase,
      exposed: selection.exposed,
      announcement: refused ? '' : announcement,
      toggle,
      viewRef,
      meta: {
        experimentId: selection.experimentId,
        armId: selection.armId,
        offerId: selection.offerId,
        presentationId: selection.presentationId,
      },
    };
  }, [target, selection, numbers, refused, live, sync, priceCase, announcement, toggle, viewRef]);
}
