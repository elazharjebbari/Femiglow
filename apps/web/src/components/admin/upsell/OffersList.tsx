'use client';

/**
 * Liste des offres (UPS-049) — 05-back-office/ecrans/offres-liste.md.
 *
 * « Quoi et combien » : toutes les offres, leur état, ce qui en dépend. Le
 * filtre d'état vit dans l'URL (`?status=`). Activer, archiver, supprimer :
 * confirmation en place. Un bouton interdit est masqué ; le serveur décide.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';

import { UPSELL_OFFER_STATUSES, type UpsellOfferStatus } from '@/lib/upsell/contracts';
import type { UpsellStockState } from '@/lib/upsell/eligibility';

import { isUpsellApiError, upsellApi, type OfferDetail, type OfferWire } from './api';
import { isOfferOutOfStock } from './OfferForm';
import { upsellErrorTextKey, upsellExtraText, upsellText, type UpsellTextKey } from './texts';
import { formatUpsellMad, UPSELL_ADMIN_ROOT, UpsellBreadcrumb, UpsellConfirm } from './UpsellTabs';

/** Filtre lu dans l'URL ; valeur inconnue : pas de filtre. */
export function parseUpsellOfferStatus(raw: string | string[] | undefined): UpsellOfferStatus | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return (UPSELL_OFFER_STATUSES as readonly string[]).includes(value ?? '') ? (value as UpsellOfferStatus) : null;
}

export interface OffersListProps {
  status: UpsellOfferStatus | null;
  canWrite: boolean;
  canPublish: boolean;
  canDelete: boolean;
  /** Stock par SKU lu par la page ; nul : non lu, aucune pastille de rupture. */
  stock?: Readonly<Record<string, UpsellStockState | null>> | null;
}

const STATUS_LABEL: Record<UpsellOfferStatus, UpsellTextKey> = {
  draft: 'upsell.commun.etat.brouillon',
  active: 'upsell.commun.etat.active',
  archived: 'upsell.commun.etat.archivee',
};
const STATUS_ORDER: Record<UpsellOfferStatus, number> = { active: 0, draft: 1, archived: 2 };
const STATUS_PILL: Record<UpsellOfferStatus, string> = {
  active: 'border-stone-900 bg-stone-900 text-white',
  draft: 'border-stone-300 bg-white text-stone-700',
  archived: 'border-stone-200 bg-stone-100 text-stone-500',
};

const CARD = 'rounded-lg border border-stone-200 bg-white';
const PRIMARY = 'rounded-md bg-stone-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-stone-800 disabled:opacity-50';
const SECONDARY = 'rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm text-stone-700 hover:bg-stone-100 disabled:opacity-50';
const ROW_ACTION = 'text-sm text-stone-700 underline underline-offset-2 hover:text-stone-900 disabled:opacity-50';
const DASH = '—';

/** Actives, puis brouillons, puis archivées ; à état égal, l'ordre du serveur (la plus récente d'abord). */
export function sortUpsellOffers(offers: readonly OfferWire[]): OfferWire[] {
  return offers.map((offer, index) => ({ offer, index })).sort((a, b) => STATUS_ORDER[a.offer.status] - STATUS_ORDER[b.offer.status] || a.index - b.index).map((entry) => entry.offer);
}

/** « Toutes », ou le résumé des conditions posées. */
export function summarizeOfferConditions(offer: OfferWire): string {
  const eligibility = offer.eligibility;
  const parts: string[] = [];
  const locales = (eligibility.locales ?? []).filter((locale) => locale === 'fr' || locale === 'ar');
  if (locales.length > 0) parts.push(locales.map((locale) => upsellText(`upsell.editeur.langue.${locale as 'fr' | 'ar'}`)).join(', '));
  const devices = eligibility.devices ?? [];
  if (devices.length > 0) {
    const names = new Set(devices.map((device) => upsellExtraText(device === 'desktop' ? 'upsell.plus.offre.appareil.desktop' : 'upsell.plus.offre.appareil.mobile')));
    parts.push([...names].join(', '));
  }
  const cityMode = eligibility.cities?.mode ?? 'all';
  if (cityMode !== 'all') parts.push(`${upsellExtraText(`upsell.plus.offre.villes.${cityMode}`)} (${eligibility.cities?.slugs.length ?? 0})`);
  if (eligibility.coupon === 'with') parts.push(upsellText('upsell.offre.conditions.code.avec'));
  if (eligibility.coupon === 'without') parts.push(upsellText('upsell.offre.conditions.code.sans'));
  return parts.length === 0 ? upsellText('upsell.offres.conditions.toutes') : parts.join(' · ');
}

function priceText(offer: OfferWire): string {
  const [line] = offer.lines;
  if (!line) return DASH;
  const without = formatUpsellMad(line.unitPriceCents, { round: true });
  if (line.unitPriceWithCodeCents === null || line.unitPriceWithCodeCents === line.unitPriceCents) return without;
  return upsellExtraText('upsell.plus.offres.prix', { avec: formatUpsellMad(line.unitPriceWithCodeCents, { round: true }), sans: without });
}

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; offers: OfferWire[]; details: Record<string, OfferDetail> };
type Pending = { action: 'activate' | 'archive' | 'delete'; offer: OfferWire } | null;

export function OffersList({ status, canWrite, canPublish, canDelete, stock = null }: OffersListProps) {
  const router = useRouter();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoad({ status: 'loading' });
    (async () => {
      try {
        const list = await upsellApi.offers.list(status ? { status } : {});
        // Ce qui dépend de chaque offre (présentations, expériences) : sans cette lecture, les colonnes restent à « — ».
        const entries = await Promise.all(
          list.items.map(async (offer) => {
            try {
              return [offer.id, await upsellApi.offers.get(offer.id)] as const;
            } catch {
              return null;
            }
          }),
        );
        const details = Object.fromEntries(entries.filter((entry): entry is readonly [string, OfferDetail] => entry !== null));
        if (!cancelled) setLoad({ status: 'ready', offers: sortUpsellOffers(list.items), details });
      } catch {
        if (!cancelled) setLoad({ status: 'error' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [status, attempt]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  const fail = useCallback((error: unknown, offer: OfferWire, servedName: string) => {
    if (isUpsellApiError(error) && error.code === 'upsell_offer_in_use') {
      const details = (error.details ?? {}) as { servedBy?: Array<{ name?: string }> };
      setFailure(upsellText('upsell.offres.erreur.utilisee', { experience: details.servedBy?.[0]?.name ?? servedName }));
      return;
    }
    if (isUpsellApiError(error) && error.code === 'upsell_key_taken') {
      setFailure(`${upsellExtraText('upsell.plus.offre.cle.prise')} (${upsellExtraText('upsell.plus.offres.cle_copie', { cle: offer.key })})`);
      return;
    }
    const key = isUpsellApiError(error) ? upsellErrorTextKey(error.code) : null;
    setFailure(key ? upsellText(key) : upsellExtraText('upsell.plus.commun.erreur.enregistrement'));
  }, []);

  const details = load.status === 'ready' ? load.details : {};
  const servedName = (offer: OfferWire): string => details[offer.id]?.servedBy[0]?.name ?? '';

  const duplicate = async (offer: OfferWire) => {
    setBusy(true);
    setFailure(null);
    try {
      const created = await upsellApi.offers.create({ duplicateFrom: offer.id, key: upsellExtraText('upsell.plus.offres.cle_copie', { cle: offer.key }).slice(0, 40) });
      router.push(`${UPSELL_ADMIN_ROOT}/offers/${encodeURIComponent(created.offer.id)}`);
    } catch (error) {
      fail(error, offer, servedName(offer));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!pending) return;
    const { action, offer } = pending;
    setBusy(true);
    setFailure(null);
    try {
      if (action === 'delete') await upsellApi.offers.remove(offer.id);
      else await upsellApi.offers.update(offer.id, { status: action === 'activate' ? 'active' : 'archived', expectedUpdatedAt: offer.updatedAt });
      reload();
    } catch (error) {
      fail(error, offer, servedName(offer));
    } finally {
      setBusy(false);
      setPending(null);
    }
  };

  const filterHref = (value: UpsellOfferStatus | null) => (value ? `${UPSELL_ADMIN_ROOT}/offers?status=${value}` : `${UPSELL_ADMIN_ROOT}/offers`);

  return (
    <div className="space-y-4" data-testid="offres-liste">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <UpsellBreadcrumb items={[{ label: upsellText('upsell.offres.titre') }]} />
        {canWrite ? (
          <Link href={`${UPSELL_ADMIN_ROOT}/offers/new`} className={PRIMARY} data-testid="offres-nouvelle">
            {upsellText('upsell.offres.nouvelle')}
          </Link>
        ) : null}
      </div>

      <div className="flex items-center gap-2 text-sm" data-testid="offres-filtre">
        <span className="text-stone-500">{upsellText('upsell.offres.col.etat')}</span>
        <div className="flex overflow-hidden rounded-md border border-stone-200 bg-white">
          {([null, ...UPSELL_OFFER_STATUSES] as const).map((value) => (
            <Link
              key={value ?? 'tous'}
              href={filterHref(value)}
              aria-current={value === status ? 'true' : undefined}
              className={`px-2.5 py-1 ${value === status ? 'bg-stone-900 text-white' : 'text-stone-700 hover:bg-stone-100'}`}
            >
              {value ? upsellText(STATUS_LABEL[value]) : upsellExtraText('upsell.plus.offres.filtre.tous')}
            </Link>
          ))}
        </div>
      </div>

      {failure ? (
        <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" data-testid="offres-echec">
          {failure}
        </p>
      ) : null}

      {pending ? (
        <UpsellConfirm
          message={
            pending.action === 'activate'
              ? upsellText('upsell.offre.confirmer.activer', { nom: pending.offer.name })
              : pending.action === 'archive'
                ? upsellText('upsell.offres.confirmer.archiver', { nom: pending.offer.name })
                : upsellText('upsell.offres.confirmer.supprimer', { nom: pending.offer.name })
          }
          confirmLabel={upsellText(pending.action === 'activate' ? 'upsell.offre.activer' : pending.action === 'archive' ? 'upsell.commun.action.archiver' : 'upsell.commun.action.supprimer')}
          danger={pending.action !== 'activate'}
          busy={busy}
          onConfirm={() => void confirm()}
          onCancel={() => setPending(null)}
        />
      ) : null}

      {load.status === 'loading' ? (
        <p role="status" className="text-sm text-stone-500" data-testid="offres-chargement">
          {upsellText('upsell.commun.action.en_cours')}
        </p>
      ) : null}

      {load.status === 'error' ? (
        <div role="alert" className={`${CARD} flex flex-wrap items-center justify-between gap-3 p-4`} data-testid="offres-erreur">
          <p className="text-sm text-stone-700">{upsellText('upsell.commun.erreur.chargement')}</p>
          <button type="button" className={PRIMARY} onClick={reload}>
            {upsellText('upsell.commun.action.reessayer')}
          </button>
        </div>
      ) : null}

      {load.status === 'ready' && load.offers.length === 0 ? (
        <div className={`${CARD} px-4 py-10 text-center`} data-testid="offres-vide">
          {status ? (
            <>
              <p className="text-sm text-stone-700">{upsellText('upsell.offres.vide.filtre')}</p>
              <Link href={filterHref(null)} className={`${SECONDARY} mt-4 inline-block`}>
                {upsellExtraText('upsell.plus.offres.filtre.effacer')}
              </Link>
            </>
          ) : (
            <>
              <p className="text-sm text-stone-700">{upsellText('upsell.offres.vide')}</p>
              {canWrite ? (
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <Link href={`${UPSELL_ADMIN_ROOT}/offers/new`} className={PRIMARY}>
                    {upsellText('upsell.offres.nouvelle')}
                  </Link>
                  <Link href={`${UPSELL_ADMIN_ROOT}/setup`} className={SECONDARY}>
                    {upsellText('upsell.commun.bouton.assistant')}
                  </Link>
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      {load.status === 'ready' && load.offers.length > 0 ? (
        <div className={`${CARD} overflow-x-auto`}>
          <table className="w-full min-w-[56rem] text-left text-sm">
            <thead className="border-b border-stone-200 text-xs uppercase tracking-wide text-stone-500">
              <tr>
                {(
                  [
                    'upsell.offres.col.offre',
                    'upsell.offres.col.type',
                    'upsell.offres.col.prix',
                    'upsell.offres.col.conditions',
                    'upsell.offres.col.presentations',
                    'upsell.offres.col.service',
                    'upsell.offres.col.etat',
                  ] as const
                ).map((key) => (
                  <th key={key} scope="col" className="px-4 py-2 font-medium">
                    {upsellText(key)}
                  </th>
                ))}
                <th scope="col" className="px-4 py-2">
                  <span className="sr-only">{upsellText('upsell.commun.action.ouvrir')}</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {load.offers.map((offer) => {
                const detail = load.details[offer.id];
                const [line] = offer.lines;
                const href = `${UPSELL_ADMIN_ROOT}/offers/${encodeURIComponent(offer.id)}`;
                const rupture = stock && line && Object.prototype.hasOwnProperty.call(stock, line.sku) ? isOfferOutOfStock(stock[line.sku], line.quantity) === true : false;
                const serving = detail?.servedBy.filter((entry) => entry.status === 'running' || entry.status === 'completed') ?? [];
                return (
                  <tr key={offer.id} data-testid={`offre-ligne-${offer.key}`} className="align-top text-stone-700">
                    <th scope="row" className="px-4 py-3 font-normal">
                      <Link href={href} className="font-medium text-stone-900 underline-offset-2 hover:underline">
                        {offer.name}
                      </Link>
                      <span className="block text-xs text-stone-500">{offer.key}</span>
                    </th>
                    <td className="px-4 py-3">
                      {upsellText(`upsell.offres.type.${offer.type}`)}
                      {line ? <span className="block text-xs text-stone-500">{upsellExtraText('upsell.plus.offres.contenu', { n: line.quantity, nom: offer.crmLabel })}</span> : null}
                    </td>
                    <td className="px-4 py-3">{priceText(offer)}</td>
                    <td className="px-4 py-3">{summarizeOfferConditions(offer)}</td>
                    <td className="px-4 py-3">
                      {detail ? (
                        <Link href={`${UPSELL_ADMIN_ROOT}/presentations?offer=${encodeURIComponent(offer.id)}`} className="underline underline-offset-2 hover:text-stone-900">
                          {detail.presentations.length}
                        </Link>
                      ) : (
                        DASH
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {serving.length > 0
                        ? serving.map((entry) => (
                            <Link
                              key={`${entry.experimentId}-${entry.armKey}`}
                              href={`${UPSELL_ADMIN_ROOT}/experiments/${encodeURIComponent(entry.experimentId)}`}
                              className="block underline underline-offset-2 hover:text-stone-900"
                            >
                              {entry.name}
                            </Link>
                          ))
                        : DASH}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-block rounded-full border px-2 py-0.5 text-xs font-medium ${STATUS_PILL[offer.status]}`}>{upsellText(STATUS_LABEL[offer.status])}</span>
                      {rupture ? (
                        <span className="mt-1 block text-xs font-medium text-rose-800" data-testid={`offre-rupture-${offer.key}`}>
                          <span aria-hidden="true">✕ </span>
                          {upsellText('upsell.offres.rupture')}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-x-3 gap-y-1">
                        <Link href={href} className={ROW_ACTION}>
                          {upsellText('upsell.commun.action.ouvrir')}
                        </Link>
                        {canWrite ? (
                          <button type="button" className={ROW_ACTION} disabled={busy} onClick={() => void duplicate(offer)}>
                            {upsellText('upsell.commun.action.dupliquer')}
                          </button>
                        ) : null}
                        {offer.status === 'draft' && canPublish ? (
                          <button type="button" className={ROW_ACTION} disabled={busy} onClick={() => setPending({ action: 'activate', offer })}>
                            {upsellText('upsell.offre.activer')}
                          </button>
                        ) : null}
                        {offer.status !== 'archived' && (offer.status === 'active' ? canPublish : canWrite) ? (
                          <button type="button" className={ROW_ACTION} disabled={busy} onClick={() => setPending({ action: 'archive', offer })}>
                            {upsellText('upsell.commun.action.archiver')}
                          </button>
                        ) : null}
                        {offer.status === 'draft' && canDelete ? (
                          <button type="button" className={ROW_ACTION} disabled={busy} onClick={() => setPending({ action: 'delete', offer })}>
                            {upsellText('upsell.commun.action.supprimer')}
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
