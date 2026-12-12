'use client';

/**
 * Coquille de l'atelier de l'upsell (UPS-048) — 05-back-office/navigation.md §3 et §4.
 *
 *   - `UpsellTabs` : la barre d'onglets, en haut de chaque page de l'atelier ;
 *   - `UpsellBreadcrumb` : le fil d'Ariane (il remplace le lien « Retour ») ;
 *   - `UpsellConfirm` : la confirmation en place des actions qui changent ce
 *     que voient les clientes (jamais de fenêtre du navigateur) ;
 *   - formats communs des montants et des dates.
 *
 * Style de `AdminShell` (stone), pas la palette de `CouponsManager` (BO-01).
 * Aucun libellé en dur : `texts.ts`.
 */
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

import { upsellText, type UpsellTextKey } from './texts';

export const UPSELL_ADMIN_ROOT = '/admin/upsell';

interface TabDef {
  key: 'vue' | 'offres' | 'presentations' | 'experiences' | 'reglages';
  href: string;
  label: UpsellTextKey;
}

export const UPSELL_TABS: readonly TabDef[] = [
  { key: 'vue', href: UPSELL_ADMIN_ROOT, label: 'upsell.commun.onglet.vue' },
  { key: 'offres', href: `${UPSELL_ADMIN_ROOT}/offers`, label: 'upsell.commun.onglet.offres' },
  { key: 'presentations', href: `${UPSELL_ADMIN_ROOT}/presentations`, label: 'upsell.commun.onglet.presentations' },
  { key: 'experiences', href: `${UPSELL_ADMIN_ROOT}/experiments`, label: 'upsell.commun.onglet.experiences' },
  { key: 'reglages', href: `${UPSELL_ADMIN_ROOT}/settings`, label: 'upsell.commun.onglet.reglages' },
];

/** Onglet d'un chemin ; nul pour la mise en place guidée (aucun onglet souligné). */
export function upsellTabOf(pathname: string | null): TabDef['key'] | null {
  if (!pathname) return null;
  const path = pathname.replace(/\/+$/u, '');
  if (path === UPSELL_ADMIN_ROOT) return 'vue';
  const found = UPSELL_TABS.find((tab) => tab.key !== 'vue' && (path === tab.href || path.startsWith(`${tab.href}/`)));
  return found ? found.key : null;
}

export interface UpsellTabsProps {
  /** Droit `upsell: write` : le bouton « Mise en place guidée » n'apparaît qu'avec lui. */
  canWrite: boolean;
  /** Aucune expérience n'a jamais été lancée : le bouton est mis en avant ; ensuite, lien discret. */
  highlightSetup: boolean;
}

export function UpsellTabs({ canWrite, highlightSetup }: UpsellTabsProps) {
  const active = upsellTabOf(usePathname());
  return (
    <div className="flex items-end justify-between gap-4 border-b border-stone-200" data-testid="upsell-tabs">
      <nav aria-label={upsellText('upsell.commun.menu')} className="min-w-0 overflow-x-auto">
        <ul className="flex gap-1 whitespace-nowrap">
          {UPSELL_TABS.map((tab) => {
            const isActive = tab.key === active;
            return (
              <li key={tab.key}>
                <Link
                  href={tab.href}
                  data-testid={`upsell-tab-${tab.key}`}
                  aria-current={isActive ? 'page' : undefined}
                  className={`-mb-px block border-b-2 px-3 py-2 text-sm transition ${
                    isActive ? 'border-stone-900 font-medium text-stone-900' : 'border-transparent text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {upsellText(tab.label)}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {canWrite ? (
        <Link
          href={`${UPSELL_ADMIN_ROOT}/setup`}
          data-testid="upsell-setup-link"
          className={
            highlightSetup
              ? 'mb-2 shrink-0 rounded-md bg-stone-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-stone-800'
              : 'mb-2 shrink-0 text-sm text-stone-600 underline-offset-2 hover:text-stone-900 hover:underline'
          }
        >
          {upsellText('upsell.commun.bouton.assistant')}
        </Link>
      ) : null}
    </div>
  );
}

export interface UpsellCrumb {
  label: string;
  /** Absent sur le dernier maillon. */
  href?: string;
}

/** Fil d'Ariane : « Upsell › Offres › Duo maman ». La racine est ajoutée ici. */
export function UpsellBreadcrumb({ items = [] }: { items?: readonly UpsellCrumb[] }) {
  const root = upsellText('upsell.commun.fil.racine');
  const crumbs: UpsellCrumb[] = [{ label: root, href: items.length > 0 ? UPSELL_ADMIN_ROOT : undefined }, ...items];
  return (
    <nav aria-label={upsellText('upsell.commun.fil.racine')} data-testid="upsell-breadcrumb">
      <ol className="flex flex-wrap items-center gap-2 text-sm text-stone-500">
        {crumbs.map((crumb, index) => {
          const last = index === crumbs.length - 1;
          return (
            <li key={`${index}-${crumb.label}`} className="flex items-center gap-2">
              {index > 0 ? <span aria-hidden="true">›</span> : null}
              {crumb.href && !last ? (
                <Link href={crumb.href} className="underline-offset-2 hover:text-stone-900 hover:underline">
                  {crumb.label}
                </Link>
              ) : (
                <span aria-current={last ? 'page' : undefined} className={last ? 'text-lg font-semibold tracking-tight text-stone-900' : undefined}>
                  {crumb.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export interface UpsellConfirmProps {
  /** Ce que l'action change, dit en clair. */
  message: string;
  /** Précision facultative sous le message. */
  detail?: string;
  confirmLabel: string;
  busy?: boolean;
  /** Geste qui coupe ou supprime : bouton rose. */
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;
}

/** Confirmation en place, dans la page : rien ne part tant que le bouton n'est pas pressé. */
export function UpsellConfirm({ message, detail, confirmLabel, busy = false, danger = false, onConfirm, onCancel, children }: UpsellConfirmProps) {
  return (
    <div
      role="alertdialog"
      aria-label={confirmLabel}
      data-testid="upsell-confirm"
      className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
    >
      <p>{message}</p>
      {detail ? <p className="mt-1">{detail}</p> : null}
      {children}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy}
          data-testid="upsell-confirm-ok"
          className={`rounded-md px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50 ${danger ? 'bg-rose-700 hover:bg-rose-800' : 'bg-stone-900 hover:bg-stone-800'}`}
        >
          {busy ? upsellText('upsell.commun.action.en_cours') : confirmLabel}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          data-testid="upsell-confirm-cancel"
          className="rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm text-stone-700 hover:bg-stone-100 disabled:opacity-50"
        >
          {upsellText('upsell.commun.action.annuler')}
        </button>
      </div>
    </div>
  );
}

// ─── Formats ─────────────────────────────────────────────────────────────────

const NBSP = ' ';
const amountFormat = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const wholeFormat = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const pointFormat = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const dateFormat = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Africa/Casablanca', day: '2-digit', month: '2-digit', year: 'numeric' });
const dateTimeFormat = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Africa/Casablanca',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Espaces de `Intl` (fines, insécables) ramenées à l'espace insécable : texte stable à l'écran et dans les tests. */
const plainSpaces = (text: string): string => text.replace(/[  ]/gu, NBSP);

/** Montant en centimes → « 41,20 » (sans devise). */
export function formatUpsellAmount(cents: number): string {
  return plainSpaces(amountFormat.format(cents / 100));
}

/** Montant en centimes → « 41,20 MAD ». Les centimes nuls sont omis pour un prix rond : « 59 MAD ». */
export function formatUpsellMad(cents: number, options: { round?: boolean } = {}): string {
  const text = options.round && cents % 100 === 0 ? plainSpaces(wholeFormat.format(cents / 100)) : formatUpsellAmount(cents);
  return `${text}${NBSP}${upsellText('upsell.commun.devise')}`;
}

/** Entier → « 1 240 ». */
export function formatUpsellCount(value: number): string {
  return plainSpaces(wholeFormat.format(value));
}

/** Proportion (0,389) → « 38,9 » (sans le signe %). */
export function formatUpsellRate(ratio: number): string {
  return pointFormat.format(ratio * 100);
}

/** Écart signé à une décimale : « +2,6 », « −0,4 ». */
export function formatUpsellSigned(value: number, digits: 1 | 2 = 1): string {
  const body = (digits === 2 ? amountFormat : pointFormat).format(Math.abs(value));
  const zero = Math.abs(value) < (digits === 2 ? 0.005 : 0.05);
  return `${zero ? '' : value > 0 ? '+' : '−'}${plainSpaces(body)}`;
}

/** « 05/12/2026 » (heure du Maroc). */
export function formatUpsellDate(value: string | Date): string {
  return dateFormat.format(typeof value === 'string' ? new Date(value) : value);
}

/** « 05/12 09:10 » (heure du Maroc). */
export function formatUpsellDateTime(value: string | Date): string {
  return dateTimeFormat.format(typeof value === 'string' ? new Date(value) : value).replace(',', '');
}
