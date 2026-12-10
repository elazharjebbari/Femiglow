'use client';

/**
 * Édition d'une offre (UPS-049) — 05-back-office/ecrans/offre-edition.md.
 *
 * Ce qui est ajouté à la commande, à quel prix, pour qui. Aucun texte destiné
 * à la cliente ici : c'est le rôle de la présentation.
 *
 *   - les prix se saisissent en dirhams et s'enregistrent en centimes ;
 *   - prix avec code : vide (= même prix) ou entre 1 centime et le prix sans code ;
 *   - prix de référence fixe : vide ou strictement supérieur au prix ;
 *   - le prix d'une offre servie est verrouillé (on duplique pour tester un autre prix) ;
 *   - activer, archiver, changer les conditions d'une offre servie : confirmation ;
 *   - le serveur décide : chaque refus rend un code, affiché avec son texte.
 *
 * L'assistant de mise en place (UPS-052) réutilise ce composant tel quel :
 * `defaults` pour les valeurs du brief, `onSaved` pour enchaîner, `embedded`
 * pour ne garder que l'enregistrement du brouillon.
 */
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';

import type { UpsellCompareAtSource, UpsellDevice, UpsellEligibility, UpsellOfferType } from '@/lib/upsell/contracts';
import type { UpsellStockState } from '@/lib/upsell/eligibility';

import { isUpsellApiError, upsellApi, type OfferDetail, type OfferInput, type OfferWire } from './api';
import { upsellErrorTextKey, upsellExtraText, upsellText, type UpsellExtraTextKey, type UpsellTextKey } from './texts';
import { formatUpsellCount, formatUpsellMad, UPSELL_ADMIN_ROOT, UpsellConfirm } from './UpsellTabs';

/** Une variante que l'offre peut viser, lue en base par la page. */
export interface OfferVariantOption {
  sku: string;
  label: string;
  /** Prix affiché de la variante (promotion comprise), en centimes. */
  priceCents: number;
  /** Nul : pas de compteur de stock ; absent : stock non lu. */
  stock?: UpsellStockState | null;
  /** CO-39 — la variante du produit `le-kit` lue en base, celle que `/kit` vend. */
  isKit?: boolean;
}

/**
 * Variante proposée d'office pour une offre neuve (CO-39) : le kit lu en base.
 * Kit introuvable (produit absent ou non publié) : rien — le champ reste à
 * choisir, on ne devine pas un autre produit et aucun SKU n'est écrit en dur.
 */
export function defaultOfferSku(variants: readonly OfferVariantOption[]): string {
  return variants.find((option) => option.isKit === true)?.sku ?? '';
}

/** Valeurs du formulaire : des chaînes, telles que saisies. */
export interface OfferFormValues {
  name: string;
  key: string;
  type: UpsellOfferType;
  sku: string;
  quantity: string;
  /** Prix sans code promo, en dirhams. */
  price: string;
  /** Prix avec code promo, en dirhams ; vide = même prix. */
  priceWithCode: string;
  compareAtSource: UpsellCompareAtSource;
  /** Prix de référence, en dirhams ; vide = aucun. */
  compareAt: string;
  crmLabel: string;
  maxPerOrder: string;
  locales: { fr: boolean; ar: boolean };
  devices: { mobile: boolean; desktop: boolean };
  cityMode: UpsellEligibility['cities']['mode'];
  citySlugs: string;
  coupon: UpsellEligibility['coupon'];
}

export type OfferFormField = 'name' | 'key' | 'sku' | 'quantity' | 'price' | 'priceWithCode' | 'compareAt' | 'crmLabel' | 'maxPerOrder';
type FieldError = { extra: UpsellExtraTextKey } | { text: UpsellTextKey };
export type OfferFormErrors = Partial<Record<OfferFormField, FieldError>>;

const KEY_PATTERN = /^[a-z0-9][a-z0-9-]{1,39}$/u;
const MAD_PATTERN = /^\d{1,7}(?:[.,]\d{1,2})?$/u;
const FIELD_ORDER: readonly OfferFormField[] = ['name', 'key', 'sku', 'quantity', 'price', 'priceWithCode', 'compareAt', 'crmLabel', 'maxPerOrder'];

/** « 59 », « 59,5 », « 59.50 » → centimes. Vide, négatif, plus de deux décimales : nul. */
export function parseMadToCents(text: string): number | null {
  const trimmed = text.trim().replace(/\s/gu, '');
  if (!MAD_PATTERN.test(trimmed)) return null;
  const [whole = '0', decimals = ''] = trimmed.replace(',', '.').split('.');
  return Number.parseInt(whole, 10) * 100 + Number.parseInt(decimals.padEnd(2, '0') || '0', 10);
}

/** Centimes → saisie en dirhams : 5900 → « 59 », 5950 → « 59,50 ». */
export function centsToMadInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '';
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2).replace('.', ',');
}

const parseWhole = (text: string): number | null => (/^\d{1,3}$/u.test(text.trim()) ? Number.parseInt(text.trim(), 10) : null);

export const OFFER_FORM_EMPTY: OfferFormValues = {
  name: '',
  key: '',
  type: 'extra_unit',
  sku: '',
  quantity: '1',
  price: '',
  priceWithCode: '',
  compareAtSource: 'main_net',
  compareAt: '',
  crmLabel: '',
  maxPerOrder: '1',
  locales: { fr: true, ar: true },
  devices: { mobile: true, desktop: true },
  cityMode: 'all',
  citySlugs: '',
  coupon: 'any',
};

/** Une offre rangée → valeurs du formulaire. Liste de langues ou d'appareils vide : pas de condition, tout est coché. */
export function offerToFormValues(offer: OfferWire): OfferFormValues {
  const [line] = offer.lines;
  const eligibility = offer.eligibility;
  const locales = eligibility.locales ?? [];
  const devices: readonly UpsellDevice[] = eligibility.devices ?? [];
  return {
    name: offer.name,
    key: offer.key,
    type: offer.type,
    sku: line?.sku ?? '',
    quantity: String(line?.quantity ?? 1),
    price: centsToMadInput(line?.unitPriceCents),
    priceWithCode: centsToMadInput(line?.unitPriceWithCodeCents),
    compareAtSource: line?.compareAtSource ?? 'main_net',
    compareAt: centsToMadInput(line?.compareAtUnitPriceCents),
    crmLabel: offer.crmLabel,
    maxPerOrder: String(offer.maxPerOrder),
    locales: { fr: locales.length === 0 || locales.includes('fr'), ar: locales.length === 0 || locales.includes('ar') },
    devices: { mobile: devices.length === 0 || devices.includes('mobile'), desktop: devices.length === 0 || devices.includes('desktop') },
    cityMode: eligibility.cities?.mode ?? 'all',
    citySlugs: (eligibility.cities?.slugs ?? []).join('\n'),
    coupon: eligibility.coupon ?? 'any',
  };
}

/** Contrôle de la saisie, avant l'envoi. Les mêmes règles sont refaites par le serveur. */
export function validateOfferForm(values: OfferFormValues): OfferFormErrors {
  const errors: OfferFormErrors = {};
  const name = values.name.trim();
  if (name === '') errors.name = { extra: 'upsell.plus.commun.obligatoire' };
  else if (name.length > 60) errors.name = { extra: 'upsell.plus.offre.nom.longueur' };
  if (!KEY_PATTERN.test(values.key.trim())) errors.key = { extra: 'upsell.plus.offre.cle.format' };
  if (values.sku.trim() === '') errors.sku = { extra: 'upsell.plus.commun.obligatoire' };
  const quantity = parseWhole(values.quantity);
  if (quantity === null || quantity < 1) errors.quantity = { extra: 'upsell.plus.offre.quantite.bornes' };

  const price = parseMadToCents(values.price);
  if (price === null || price <= 0) errors.price = { extra: 'upsell.plus.offre.prix.positif' };
  if (values.priceWithCode.trim() !== '') {
    const withCode = parseMadToCents(values.priceWithCode);
    if (withCode === null || withCode < 1 || (price !== null && withCode > price)) errors.priceWithCode = { extra: 'upsell.plus.offre.prix_avec_code.bornes' };
  }
  if (values.compareAt.trim() !== '') {
    const compareAt = parseMadToCents(values.compareAt);
    if (compareAt === null) errors.compareAt = { extra: 'upsell.plus.offre.prix.positif' };
    // En « prix net du kit payé », le montant n'est qu'un exemple pour l'aperçu : il n'est pas comparé (CO-04).
    else if (values.compareAtSource === 'fixed' && price !== null && compareAt <= price) errors.compareAt = { text: 'upsell.offre.erreur.prix' };
  }
  const crmLabel = values.crmLabel.trim();
  if (crmLabel === '') errors.crmLabel = { extra: 'upsell.plus.commun.obligatoire' };
  else if (crmLabel.length > 60) errors.crmLabel = { extra: 'upsell.plus.offre.nom.longueur' };
  const max = parseWhole(values.maxPerOrder);
  if (max === null || max < 1 || max > 5) errors.maxPerOrder = { extra: 'upsell.plus.offre.max.bornes' };
  return errors;
}

/** Valeurs valides → corps de la route : les prix partent en centimes. */
export function offerFormToInput(values: OfferFormValues, base?: OfferWire): OfferInput {
  const locales: Array<'fr' | 'ar'> = values.locales.fr && values.locales.ar ? [] : [...(values.locales.fr ? (['fr'] as const) : []), ...(values.locales.ar ? (['ar'] as const) : [])];
  // « Ordinateur » décoché : mobile et tablette restent admis ; tout coché : pas de condition.
  const devices: UpsellDevice[] =
    values.devices.mobile && values.devices.desktop ? [] : [...(values.devices.mobile ? (['mobile', 'tablet'] as const) : []), ...(values.devices.desktop ? (['desktop'] as const) : [])];
  const slugs = values.cityMode === 'all' ? [] : [...new Set(values.citySlugs.split(/[\n,]/u).map((slug) => slug.trim()).filter((slug) => slug !== ''))];
  const withCode = values.priceWithCode.trim() === '' ? null : parseMadToCents(values.priceWithCode);
  const compareAt = values.compareAt.trim() === '' ? null : parseMadToCents(values.compareAt);
  const previous = base?.lines[0];
  return {
    key: values.key.trim(),
    name: values.name.trim(),
    type: values.type,
    lines: [
      {
        sku: values.sku.trim(),
        ...(previous?.variantId && previous.sku === values.sku.trim() ? { variantId: previous.variantId } : {}),
        quantity: parseWhole(values.quantity) ?? 1,
        unitPriceCents: parseMadToCents(values.price) ?? 0,
        unitPriceWithCodeCents: withCode,
        compareAtUnitPriceCents: compareAt,
        compareAtSource: values.compareAtSource,
      },
      // Les lignes suivantes d'une offre à plusieurs lignes ne sont pas éditées ici : elles sont gardées.
      ...(base?.lines.slice(1).map(({ priceQuote: _quote, ...line }) => line) ?? []),
    ],
    eligibility: { locales, devices, coupon: values.coupon, cities: { mode: values.cityMode, slugs }, mainSkus: base?.eligibility.mainSkus ?? [] },
    crmLabel: values.crmLabel.trim(),
    maxPerOrder: parseWhole(values.maxPerOrder) ?? 1,
  };
}

export interface OfferPricePanel {
  /** Nul : prix du kit inconnu dans ce cas. */
  withCode: { kit: number; offer: number; total: number; saving: number } | null;
  withoutCode: { kit: number; offer: number; total: number; saving: number } | null;
  /** B10-seuil : totaux qui franchissent une centaine de plus que le kit seul. */
  thresholdCrossed: number[];
}

/**
 * Ce que la cliente paiera, dans les deux cas de prix. Sans code : le kit au
 * prix de sa variante. Avec code : le kit au prix de référence saisi (en
 * « prix net du kit payé », c'est l'exemple du kit avec le code).
 */
export function computeOfferPricePanel(values: OfferFormValues, variant: OfferVariantOption | null): OfferPricePanel {
  const price = parseMadToCents(values.price);
  const quantity = parseWhole(values.quantity) ?? 1;
  const withCodePrice = values.priceWithCode.trim() === '' ? price : parseMadToCents(values.priceWithCode);
  const reference = values.compareAt.trim() === '' ? null : parseMadToCents(values.compareAt);
  const fixed = values.compareAtSource === 'fixed';
  const caseOf = (kit: number | null, unit: number | null, compareAt: number | null) => {
    if (kit === null || unit === null || unit <= 0) return null;
    const offer = unit * quantity;
    return { kit, offer, total: kit + offer, saving: compareAt !== null && compareAt > unit ? (compareAt - unit) * quantity : 0 };
  };
  const kitPrice = variant?.priceCents ?? null;
  const withoutCode = caseOf(kitPrice, price, fixed ? reference : kitPrice);
  const withCode = fixed ? null : caseOf(reference, withCodePrice, reference);
  const crossed = [withCode, withoutCode]
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    .filter((entry) => entry.total >= (Math.floor(entry.kit / 10_000) + 2) * 10_000)
    .map((entry) => entry.total);
  return { withCode, withoutCode, thresholdCrossed: crossed };
}

/** Rupture au sens de l'éligibilité : il faut un kit principal plus la quantité de l'offre. */
export function isOfferOutOfStock(stock: UpsellStockState | null | undefined, quantity: number): boolean | null {
  if (stock === undefined) return null;
  if (stock === null) return true;
  return !stock.sellWhenOut && stock.available - stock.reserved < 1 + quantity;
}

export interface OfferFormProps {
  /** Identifiant de l'offre à éditer ; absent : création d'un brouillon. */
  offerId?: string;
  canWrite: boolean;
  canPublish: boolean;
  canDelete: boolean;
  variants: readonly OfferVariantOption[];
  /** Valeurs de départ d'une création (assistant : valeurs du brief). */
  defaults?: Partial<OfferFormValues>;
  /** Appelé après un enregistrement réussi (création ou modification). */
  onSaved?: (offer: OfferWire) => void;
  /** Dans l'assistant : seulement l'enregistrement du brouillon, pas d'activation ni de suppression. */
  embedded?: boolean;
  /** Libellé du bouton d'enregistrement (assistant : « Continuer »). */
  saveLabel?: string;
}

type Pending = 'activate' | 'archive' | 'delete' | 'conditions' | null;
type Load = { status: 'loading' } | { status: 'error'; notFound: boolean } | { status: 'ready'; detail: OfferDetail | null };

const INPUT = 'w-full rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm text-stone-900 disabled:bg-stone-100 disabled:text-stone-500';
const CARD = 'rounded-lg border border-stone-200 bg-white p-4';
const CARD_TITLE = 'text-xs font-medium uppercase tracking-wide text-stone-500';
const PRIMARY = 'rounded-md bg-stone-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-stone-800 disabled:opacity-50';
const SECONDARY = 'rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm text-stone-700 hover:bg-stone-100 disabled:opacity-50';

const STATUS_LABEL: Record<OfferWire['status'], UpsellTextKey> = {
  draft: 'upsell.commun.etat.brouillon',
  active: 'upsell.commun.etat.active',
  archived: 'upsell.commun.etat.archivee',
};
const PRESENTATION_STATUS_LABEL: Record<string, UpsellTextKey> = {
  draft: 'upsell.commun.etat.brouillon',
  published: 'upsell.commun.etat.publiee',
  archived: 'upsell.commun.etat.archivee',
};
const EXPERIMENT_STATUS_LABEL: Record<string, UpsellTextKey> = {
  draft: 'upsell.commun.etat.brouillon',
  running: 'upsell.commun.etat.en_cours',
  paused: 'upsell.commun.etat.en_pause',
  completed: 'upsell.commun.etat.terminee',
};

const errorText = (error: FieldError): string => ('extra' in error ? upsellExtraText(error.extra) : upsellText(error.text));

function Field({
  id,
  label,
  error,
  help,
  children,
}: {
  id: string;
  label: string;
  error?: FieldError;
  help?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-stone-800">
        {label}
      </label>
      {children}
      {help ? (
        <p id={`${id}-aide`} className="mt-1 text-xs text-stone-500">
          {help}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-erreur`} role="alert" className="mt-1 text-xs text-rose-700" data-testid={`${id}-erreur`}>
          {errorText(error)}
        </p>
      ) : null}
    </div>
  );
}

export function OfferForm({ offerId, canWrite, canPublish, canDelete, variants, defaults, onSaved, embedded = false, saveLabel }: OfferFormProps) {
  const [load, setLoad] = useState<Load>(offerId ? { status: 'loading' } : { status: 'ready', detail: null });
  const [attempt, setAttempt] = useState(0);
  const [values, setValues] = useState<OfferFormValues>(() => ({ ...OFFER_FORM_EMPTY, sku: defaultOfferSku(variants), ...defaults }));
  const [saved, setSaved] = useState<OfferFormValues | null>(null);
  const [errors, setErrors] = useState<OfferFormErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [gone, setGone] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!offerId) return undefined;
    let cancelled = false;
    setLoad({ status: 'loading' });
    upsellApi.offers.get(offerId).then(
      (detail) => {
        if (cancelled) return;
        setLoad({ status: 'ready', detail });
        const next = offerToFormValues(detail.offer);
        setValues(next);
        setSaved(next);
      },
      (error: unknown) => {
        if (!cancelled) setLoad({ status: 'error', notFound: isUpsellApiError(error) && error.status === 404 });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [offerId, attempt]);

  const detail = load.status === 'ready' ? load.detail : null;
  const offer = detail?.offer ?? null;
  const status = offer?.status ?? 'draft';
  const served = detail?.served === true;
  const servingName = detail?.servedBy[0]?.name ?? '';
  const editable = canWrite && status !== 'archived' && (status !== 'active' || canPublish);
  const keyFrozen = status !== 'draft';
  const priceLocked = served;
  const dirty = saved === null ? offerId === undefined : JSON.stringify(saved) !== JSON.stringify(values);

  // Quitter avec des changements non enregistrés : confirmation du navigateur.
  useEffect(() => {
    if (!dirty || !editable || embedded) return undefined;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, editable, embedded]);

  const set = useCallback(<K extends keyof OfferFormValues>(key: K, value: OfferFormValues[K]) => {
    setValues((current) => ({ ...current, [key]: value }));
    setNotice(null);
  }, []);

  const variant = useMemo(() => variants.find((option) => option.sku === values.sku) ?? null, [variants, values.sku]);
  const panel = useMemo(() => computeOfferPricePanel(values, variant), [values, variant]);
  const liveErrors = useMemo(() => validateOfferForm(values), [values]);
  const outOfStock = isOfferOutOfStock(variant?.stock, parseWhole(values.quantity) ?? 1);

  /** Texte d'un refus du serveur : celui de son code, jamais un message générique quand le code est connu. */
  const describeFailure = useCallback(
    (error: unknown): string => {
      if (!isUpsellApiError(error)) return upsellExtraText('upsell.plus.commun.erreur.enregistrement');
      const details = (error.details ?? {}) as { rules?: unknown; reason?: unknown; servedBy?: Array<{ name?: string }> };
      const rules = Array.isArray(details.rules) ? details.rules : [];
      if (error.code === 'upsell_key_taken') {
        setErrors((current) => ({ ...current, key: { extra: 'upsell.plus.offre.cle.prise' } }));
        return upsellExtraText('upsell.plus.offre.cle.prise');
      }
      if (error.code === 'upsell_offer_in_use') {
        if (details.reason === 'key_frozen') return upsellExtraText('upsell.plus.offre.erreur.cle_figee');
        return upsellText('upsell.offre.erreur.prix_verrouille', { experience: details.servedBy?.[0]?.name ?? servingName });
      }
      if (rules.includes('SKU-EXISTE')) return upsellText('upsell.offre.erreur.variante');
      if (rules.includes('DC4')) return upsellExtraText('upsell.plus.offre.erreur.crm');
      const key = upsellErrorTextKey(error.code);
      return key ? upsellText(key) : upsellExtraText('upsell.plus.commun.erreur.enregistrement');
    },
    [servingName],
  );

  const save = useCallback(async () => {
    setBusy(true);
    setFailure(null);
    setNotice(null);
    try {
      const input = offerFormToInput(values, offer ?? undefined);
      let next: OfferWire;
      if (offer) {
        // Le prix d'une offre servie est verrouillé : les lignes ne sont pas renvoyées.
        const { key, lines, ...rest } = input;
        const result = await upsellApi.offers.update(offer.id, {
          ...rest,
          ...(keyFrozen ? {} : { key }),
          ...(priceLocked ? {} : { lines }),
          expectedUpdatedAt: offer.updatedAt,
        });
        next = result.offer;
      } else {
        next = (await upsellApi.offers.create(input)).offer;
      }
      const nextValues = offerToFormValues(next);
      setValues(nextValues);
      setSaved(nextValues);
      setLoad((current) =>
        current.status === 'ready' ? { status: 'ready', detail: { offer: next, served: current.detail?.served ?? false, servedBy: current.detail?.servedBy ?? [], presentations: current.detail?.presentations ?? [] } } : current,
      );
      setNotice(upsellExtraText('upsell.plus.offre.enregistree'));
      onSaved?.(next);
    } catch (error) {
      setFailure(describeFailure(error));
    } finally {
      setBusy(false);
      setPending(null);
    }
  }, [values, offer, keyFrozen, priceLocked, onSaved, describeFailure]);

  const submit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const found = validateOfferForm(values);
      setErrors(found);
      const first = FIELD_ORDER.find((field) => found[field] !== undefined);
      if (first) {
        // Focus sur le premier champ fautif ; le bouton reste actif : on corrige et on renvoie.
        formRef.current?.querySelector<HTMLElement>(`#offre-${first}`)?.focus();
        return;
      }
      const conditionsChanged =
        saved !== null &&
        JSON.stringify([saved.locales, saved.devices, saved.cityMode, saved.citySlugs, saved.coupon]) !==
          JSON.stringify([values.locales, values.devices, values.cityMode, values.citySlugs, values.coupon]);
      if (served && conditionsChanged) {
        setPending('conditions');
        return;
      }
      void save();
    },
    [values, saved, served, save],
  );

  const changeStatus = useCallback(
    async (next: 'active' | 'archived') => {
      if (!offer) return;
      setBusy(true);
      setFailure(null);
      try {
        const result = await upsellApi.offers.update(offer.id, { status: next, expectedUpdatedAt: offer.updatedAt });
        setLoad((current) => (current.status === 'ready' && current.detail ? { status: 'ready', detail: { ...current.detail, offer: result.offer } } : current));
        onSaved?.(result.offer);
      } catch (error) {
        if (isUpsellApiError(error) && error.code === 'upsell_offer_in_use') {
          const details = (error.details ?? {}) as { servedBy?: Array<{ name?: string }> };
          setFailure(upsellText('upsell.offres.erreur.utilisee', { experience: details.servedBy?.[0]?.name ?? servingName }));
        } else setFailure(describeFailure(error));
      } finally {
        setBusy(false);
        setPending(null);
      }
    },
    [offer, onSaved, describeFailure, servingName],
  );

  const remove = useCallback(async () => {
    if (!offer) return;
    setBusy(true);
    setFailure(null);
    try {
      await upsellApi.offers.remove(offer.id);
      setGone(true);
    } catch (error) {
      if (isUpsellApiError(error) && error.code === 'upsell_offer_in_use') setFailure(upsellText('upsell.offres.erreur.utilisee', { experience: servingName }));
      else setFailure(describeFailure(error));
    } finally {
      setBusy(false);
      setPending(null);
    }
  }, [offer, describeFailure, servingName]);

  if (load.status === 'loading') {
    return (
      <p role="status" className="text-sm text-stone-500" data-testid="offre-chargement">
        {upsellText('upsell.commun.action.en_cours')}
      </p>
    );
  }
  if (load.status === 'error') {
    return (
      <div role="alert" className={`${CARD} flex flex-wrap items-center justify-between gap-3`} data-testid="offre-erreur-chargement">
        <p className="text-sm text-stone-700">{upsellText(load.notFound ? 'upsell.commun.erreur.introuvable' : 'upsell.commun.erreur.chargement')}</p>
        {load.notFound ? (
          <Link href={`${UPSELL_ADMIN_ROOT}/offers`} className={SECONDARY}>
            {upsellText('upsell.commun.onglet.offres')}
          </Link>
        ) : (
          <button type="button" className={PRIMARY} onClick={() => setAttempt((value) => value + 1)}>
            {upsellText('upsell.commun.action.reessayer')}
          </button>
        )}
      </div>
    );
  }
  if (gone) {
    return (
      <div className={CARD} data-testid="offre-supprimee">
        <p className="text-sm text-stone-700">{upsellText('upsell.commun.erreur.introuvable')}</p>
        <Link href={`${UPSELL_ADMIN_ROOT}/offers`} className={`${SECONDARY} mt-3 inline-block`}>
          {upsellText('upsell.commun.onglet.offres')}
        </Link>
      </div>
    );
  }

  const shownErrors = errors;
  const fieldProps = (field: OfferFormField) => ({
    id: `offre-${field}`,
    'aria-invalid': shownErrors[field] ? (true as const) : undefined,
    'aria-describedby': shownErrors[field] ? `offre-${field}-erreur` : undefined,
  });
  const money = (cents: number) => formatUpsellMad(cents, { round: true });
  const check = (ok: boolean, label: string, detailText?: string) => (
    <li className="flex gap-2">
      <span aria-hidden="true">{ok ? '✓' : '✕'}</span>
      <span>
        {label}
        {detailText ? <span className="block text-xs text-stone-500">{detailText}</span> : null}
      </span>
    </li>
  );
  const pricesOk = !liveErrors.price && !liveErrors.priceWithCode && !liveErrors.compareAt;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" data-testid="offre-formulaire">
      <form ref={formRef} onSubmit={submit} noValidate className="space-y-4">
        {offer && !embedded ? (
          <p className="text-sm text-stone-600" data-testid="offre-etat">
            <span className="rounded-full border border-stone-300 bg-white px-2 py-0.5 text-xs font-medium text-stone-700">{upsellText(STATUS_LABEL[status])}</span>
          </p>
        ) : null}

        {priceLocked ? (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" data-testid="offre-prix-verrouille">
            {upsellText('upsell.offre.erreur.prix_verrouille', { experience: servingName })}
          </p>
        ) : null}

        <fieldset className={`${CARD} space-y-3`} disabled={!editable || busy}>
          <legend className={CARD_TITLE}>{upsellExtraText('upsell.plus.offre.bloc.offre')}</legend>
          <Field id="offre-name" label={upsellText('upsell.offre.champ.nom')} error={shownErrors.name}>
            <input {...fieldProps('name')} className={INPUT} value={values.name} maxLength={60} onChange={(event) => set('name', event.target.value)} />
          </Field>
          <Field
            id="offre-key"
            label={keyFrozen ? `${upsellText('upsell.offre.champ.cle')} (${upsellExtraText('upsell.plus.offre.cle.figee')})` : upsellText('upsell.offre.champ.cle')}
            error={shownErrors.key}
            help={upsellText('upsell.offre.champ.cle.aide')}
          >
            <input {...fieldProps('key')} className={INPUT} value={values.key} disabled={keyFrozen} onChange={(event) => set('key', event.target.value)} />
          </Field>
          <div role="radiogroup" aria-label={upsellText('upsell.offre.champ.type')} className="space-y-1">
            <p className="text-sm font-medium text-stone-800">{upsellText('upsell.offre.champ.type')}</p>
            {(['extra_unit', 'other_product'] as const).map((type) => (
              <label key={type} className="flex items-center gap-2 text-sm text-stone-700">
                <input type="radio" name="offre-type" checked={values.type === type} disabled={priceLocked} onChange={() => set('type', type)} />
                {upsellText(`upsell.offres.type.${type}`)}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className={`${CARD} space-y-3`} disabled={!editable || busy}>
          <legend className={CARD_TITLE}>{upsellExtraText('upsell.plus.offre.bloc.ligne')}</legend>
          <Field
            id="offre-sku"
            label={priceLocked ? `${upsellText('upsell.offre.champ.variante')} (${upsellExtraText('upsell.plus.offre.verrouille')})` : upsellText('upsell.offre.champ.variante')}
            error={shownErrors.sku}
          >
            <select {...fieldProps('sku')} className={INPUT} value={values.sku} disabled={priceLocked} onChange={(event) => set('sku', event.target.value)}>
              {values.sku !== '' && !variant ? <option value={values.sku}>{values.sku}</option> : null}
              {values.sku === '' ? <option value="" /> : null}
              {variants.map((option) => (
                <option key={option.sku} value={option.sku}>
                  {option.label} · {option.sku}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field id="offre-quantity" label={upsellText('upsell.offre.champ.quantite')} error={shownErrors.quantity}>
              <input {...fieldProps('quantity')} className={INPUT} inputMode="numeric" value={values.quantity} disabled={priceLocked} onChange={(event) => set('quantity', event.target.value)} />
            </Field>
            <Field id="offre-price" label={`${upsellText('upsell.offre.champ.prix')} (${upsellText('upsell.commun.devise')})`} error={shownErrors.price}>
              <input {...fieldProps('price')} className={INPUT} inputMode="decimal" value={values.price} disabled={priceLocked} onChange={(event) => set('price', event.target.value)} />
            </Field>
            <Field
              id="offre-priceWithCode"
              label={`${upsellText('upsell.offre.champ.prix_avec_code')} (${upsellText('upsell.commun.devise')})`}
              error={shownErrors.priceWithCode}
              help={upsellText('upsell.offre.champ.prix_avec_code.aide')}
            >
              <input
                {...fieldProps('priceWithCode')}
                className={INPUT}
                inputMode="decimal"
                value={values.priceWithCode}
                disabled={priceLocked}
                onChange={(event) => set('priceWithCode', event.target.value)}
              />
            </Field>
          </div>
          <div role="radiogroup" aria-label={upsellText('upsell.offre.champ.prix_reference')} className="space-y-1">
            <p className="text-sm font-medium text-stone-800">{upsellText('upsell.offre.champ.prix_reference')}</p>
            {(['main_net', 'fixed'] as const).map((source) => (
              <label key={source} className="flex items-center gap-2 text-sm text-stone-700">
                <input type="radio" name="offre-reference" checked={values.compareAtSource === source} disabled={priceLocked} onChange={() => set('compareAtSource', source)} />
                {upsellExtraText(`upsell.plus.offre.reference.${source}`)}
              </label>
            ))}
          </div>
          <Field
            id="offre-compareAt"
            label={`${upsellText('upsell.offre.champ.prix_reference')} (${upsellText('upsell.commun.devise')})`}
            error={shownErrors.compareAt}
            help={values.compareAtSource === 'main_net' ? upsellExtraText('upsell.plus.offre.reference.exemple') : undefined}
          >
            <input {...fieldProps('compareAt')} className={INPUT} inputMode="decimal" value={values.compareAt} disabled={priceLocked} onChange={(event) => set('compareAt', event.target.value)} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="offre-crmLabel" label={upsellText('upsell.offre.champ.crm')} error={shownErrors.crmLabel}>
              <input {...fieldProps('crmLabel')} className={INPUT} value={values.crmLabel} maxLength={60} onChange={(event) => set('crmLabel', event.target.value)} />
            </Field>
            <Field id="offre-maxPerOrder" label={upsellText('upsell.offre.champ.max')} error={shownErrors.maxPerOrder}>
              <input {...fieldProps('maxPerOrder')} className={INPUT} inputMode="numeric" value={values.maxPerOrder} onChange={(event) => set('maxPerOrder', event.target.value)} />
            </Field>
          </div>
        </fieldset>

        <fieldset className={`${CARD} space-y-3`} disabled={!editable || busy}>
          <legend className={CARD_TITLE}>{upsellText('upsell.offre.conditions')}</legend>
          <div role="group" aria-label={upsellText('upsell.offre.conditions.langues')} className="flex flex-wrap items-center gap-4 text-sm text-stone-700">
            <span className="font-medium text-stone-800">{upsellText('upsell.offre.conditions.langues')}</span>
            {(['fr', 'ar'] as const).map((locale) => (
              <label key={locale} className="flex items-center gap-2">
                <input type="checkbox" checked={values.locales[locale]} onChange={(event) => set('locales', { ...values.locales, [locale]: event.target.checked })} />
                {upsellText(`upsell.editeur.langue.${locale}`)}
              </label>
            ))}
          </div>
          <div role="group" aria-label={upsellText('upsell.offre.conditions.appareils')} className="flex flex-wrap items-center gap-4 text-sm text-stone-700">
            <span className="font-medium text-stone-800">{upsellText('upsell.offre.conditions.appareils')}</span>
            {(['mobile', 'desktop'] as const).map((device) => (
              <label key={device} className="flex items-center gap-2">
                <input type="checkbox" checked={values.devices[device]} onChange={(event) => set('devices', { ...values.devices, [device]: event.target.checked })} />
                {upsellExtraText(`upsell.plus.offre.appareil.${device}`)}
              </label>
            ))}
          </div>
          <div role="radiogroup" aria-label={upsellText('upsell.offre.conditions.villes')} className="flex flex-wrap items-center gap-4 text-sm text-stone-700">
            <span className="font-medium text-stone-800">{upsellText('upsell.offre.conditions.villes')}</span>
            {(['all', 'include', 'exclude'] as const).map((mode) => (
              <label key={mode} className="flex items-center gap-2">
                <input type="radio" name="offre-villes" checked={values.cityMode === mode} onChange={() => set('cityMode', mode)} />
                {upsellExtraText(`upsell.plus.offre.villes.${mode}`)}
              </label>
            ))}
          </div>
          {values.cityMode !== 'all' ? (
            <div>
              <label htmlFor="offre-citySlugs" className="mb-1 block text-sm font-medium text-stone-800">
                {upsellExtraText('upsell.plus.offre.villes.liste')}
              </label>
              <textarea id="offre-citySlugs" className={INPUT} rows={3} value={values.citySlugs} onChange={(event) => set('citySlugs', event.target.value)} />
            </div>
          ) : null}
          <div role="radiogroup" aria-label={upsellText('upsell.offre.conditions.code')} className="flex flex-wrap items-center gap-4 text-sm text-stone-700">
            <span className="font-medium text-stone-800">{upsellText('upsell.offre.conditions.code')}</span>
            {(
              [
                ['any', 'upsell.offre.conditions.code.indifferent'],
                ['with', 'upsell.offre.conditions.code.avec'],
                ['without', 'upsell.offre.conditions.code.sans'],
              ] as const
            ).map(([mode, label]) => (
              <label key={mode} className="flex items-center gap-2">
                <input type="radio" name="offre-code" checked={values.coupon === mode} onChange={() => set('coupon', mode)} />
                {upsellText(label)}
              </label>
            ))}
          </div>
        </fieldset>

        {failure ? (
          <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" data-testid="offre-echec">
            {failure}
          </p>
        ) : null}
        {notice ? (
          <p role="status" className="text-sm text-stone-600" data-testid="offre-note">
            {notice}
          </p>
        ) : dirty && editable ? (
          <p className="text-sm text-stone-500" data-testid="offre-non-enregistre">
            {upsellText('upsell.commun.non_enregistre')}
          </p>
        ) : null}

        {pending === 'conditions' ? (
          <UpsellConfirm
            message={upsellExtraText('upsell.plus.offre.confirmer.conditions', { experience: servingName })}
            confirmLabel={upsellText('upsell.commun.action.enregistrer')}
            busy={busy}
            onConfirm={() => void save()}
            onCancel={() => setPending(null)}
          />
        ) : null}
        {pending === 'activate' && offer ? (
          <UpsellConfirm
            message={upsellText('upsell.offre.confirmer.activer', { nom: offer.name })}
            confirmLabel={upsellText('upsell.offre.activer')}
            busy={busy}
            onConfirm={() => void changeStatus('active')}
            onCancel={() => setPending(null)}
          />
        ) : null}
        {pending === 'archive' && offer ? (
          <UpsellConfirm
            message={upsellText('upsell.offres.confirmer.archiver', { nom: offer.name })}
            confirmLabel={upsellText('upsell.commun.action.archiver')}
            busy={busy}
            danger
            onConfirm={() => void changeStatus('archived')}
            onCancel={() => setPending(null)}
          />
        ) : null}
        {pending === 'delete' && offer ? (
          <UpsellConfirm
            message={upsellText('upsell.offres.confirmer.supprimer', { nom: offer.name })}
            confirmLabel={upsellText('upsell.commun.action.supprimer')}
            busy={busy}
            danger
            onConfirm={() => void remove()}
            onCancel={() => setPending(null)}
          />
        ) : null}

        <div className="flex flex-wrap gap-2">
          {editable ? (
            <button type="submit" className={PRIMARY} disabled={busy} data-testid="offre-enregistrer">
              {busy ? upsellText('upsell.commun.action.en_cours') : (saveLabel ?? upsellText('upsell.commun.action.enregistrer'))}
            </button>
          ) : null}
          {!embedded && offer && status === 'draft' && canPublish ? (
            <button type="button" className={SECONDARY} disabled={busy || dirty} onClick={() => setPending('activate')} data-testid="offre-activer">
              {upsellText('upsell.offre.activer')}
            </button>
          ) : null}
          {!embedded && offer && status !== 'archived' && (status === 'active' ? canPublish : canWrite) ? (
            <button type="button" className={SECONDARY} disabled={busy} onClick={() => setPending('archive')} data-testid="offre-archiver">
              {upsellText('upsell.commun.action.archiver')}
            </button>
          ) : null}
          {!embedded && offer && status === 'draft' && canDelete ? (
            <button type="button" className={SECONDARY} disabled={busy} onClick={() => setPending('delete')} data-testid="offre-supprimer">
              {upsellText('upsell.commun.action.supprimer')}
            </button>
          ) : null}
        </div>
      </form>

      <aside className="space-y-4 text-sm text-stone-700">
        <section className={CARD} data-testid="offre-panneau-paiera" aria-label={upsellText('upsell.offre.panneau.paiera')}>
          <h2 className={CARD_TITLE}>{upsellText('upsell.offre.panneau.paiera')}</h2>
          <ul className="mt-2 space-y-1">
            {panel.withCode ? (
              <li>{upsellExtraText('upsell.plus.offre.paiera.avec_code', { kit: money(panel.withCode.kit), offre: money(panel.withCode.offer), total: money(panel.withCode.total) })}</li>
            ) : null}
            {panel.withoutCode ? (
              <li>
                {upsellExtraText('upsell.plus.offre.paiera.sans_code', { kit: money(panel.withoutCode.kit), offre: money(panel.withoutCode.offer), total: money(panel.withoutCode.total) })}
              </li>
            ) : null}
            {!panel.withCode && !panel.withoutCode ? <li className="text-stone-500">{upsellExtraText('upsell.plus.offre.paiera.inconnu')}</li> : null}
          </ul>
          {panel.withCode && panel.withoutCode ? (
            <p className="mt-2" data-testid="offre-panneau-economie">
              {upsellText('upsell.offre.panneau.economie')} : {upsellExtraText('upsell.plus.offre.economie', { avec: money(panel.withCode.saving), sans: money(panel.withoutCode.saving) })}
            </p>
          ) : null}
        </section>

        <section className={CARD} data-testid="offre-panneau-controles" aria-label={upsellText('upsell.offre.panneau.controles')}>
          <h2 className={CARD_TITLE}>{upsellText('upsell.offre.panneau.controles')}</h2>
          <ul className="mt-2 space-y-1">
            {check(pricesOk, upsellText('upsell.offre.controle.prix'))}
            {check(variant !== null, upsellText('upsell.offre.controle.variante'), variant === null && values.sku !== '' ? upsellText('upsell.offre.erreur.variante') : undefined)}
            {check(
              panel.thresholdCrossed.length === 0,
              upsellText('upsell.offre.controle.seuil'),
              panel.thresholdCrossed.length > 0 ? upsellExtraText('upsell.plus.offre.controle.seuil.franchi', { total: panel.thresholdCrossed.map(money).join(', ') }) : undefined,
            )}
          </ul>
        </section>

        <section className={CARD} data-testid="offre-panneau-stock" aria-label={upsellText('upsell.offre.panneau.stock')}>
          <h2 className={CARD_TITLE}>{upsellText('upsell.offre.panneau.stock')}</h2>
          <p className="mt-2">
            {variant?.stock ? upsellExtraText('upsell.plus.offre.stock.unites', { n: formatUpsellCount(variant.stock.available - variant.stock.reserved) }) : null}
            {outOfStock === null ? upsellExtraText('upsell.plus.offre.stock.inconnu') : null}
          </p>
          {outOfStock ? (
            <p className="mt-1 font-medium text-rose-800" data-testid="offre-rupture">
              <span aria-hidden="true">✕ </span>
              {upsellText('upsell.offres.rupture')}
            </p>
          ) : null}
        </section>

        {!embedded ? (
          <>
            <section className={CARD} data-testid="offre-panneau-presentations" aria-label={upsellText('upsell.offre.panneau.presentations')}>
              <h2 className={CARD_TITLE}>{upsellText('upsell.offre.panneau.presentations')}</h2>
              {detail && detail.presentations.length > 0 ? (
                <ul className="mt-2 space-y-1">
                  {detail.presentations.map((presentation) => (
                    <li key={presentation.id}>
                      <Link href={`${UPSELL_ADMIN_ROOT}/presentations/${encodeURIComponent(presentation.id)}`} className="underline underline-offset-2 hover:text-stone-900">
                        {presentation.name} · v{presentation.version}
                      </Link>{' '}
                      · {upsellText(PRESENTATION_STATUS_LABEL[presentation.status] ?? 'upsell.commun.etat.brouillon')}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-stone-500">{upsellText('upsell.offre.panneau.aucune')}</p>
              )}
              {offer && canWrite ? (
                <Link href={`${UPSELL_ADMIN_ROOT}/presentations?offer=${encodeURIComponent(offer.id)}`} className={`${SECONDARY} mt-3 inline-block`}>
                  {upsellText('upsell.presentations.nouvelle')}
                </Link>
              ) : null}
            </section>

            <section className={CARD} data-testid="offre-panneau-experiences" aria-label={upsellText('upsell.offre.panneau.experiences')}>
              <h2 className={CARD_TITLE}>{upsellText('upsell.offre.panneau.experiences')}</h2>
              {detail && detail.servedBy.length > 0 ? (
                <ul className="mt-2 space-y-1">
                  {detail.servedBy.map((entry) => (
                    <li key={`${entry.experimentId}-${entry.armKey}`}>
                      <Link href={`${UPSELL_ADMIN_ROOT}/experiments/${encodeURIComponent(entry.experimentId)}`} className="underline underline-offset-2 hover:text-stone-900">
                        {entry.name}
                      </Link>{' '}
                      · {upsellText(EXPERIMENT_STATUS_LABEL[entry.status] ?? 'upsell.commun.etat.brouillon')}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-stone-500">{upsellText('upsell.offre.panneau.aucune')}</p>
              )}
            </section>
          </>
        ) : null}
      </aside>
    </div>
  );
}
