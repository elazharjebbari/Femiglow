/**
 * CheckoutUpsellSteps — ce que l'upsell « 2e kit » ajoute à l'onglet Checkout (UPS-053).
 * cf. docs/upsell-duo/05-back-office/ecrans/analytique-formulaire.md
 *     docs/upsell-duo/08-suivi-analytique/tableaux-de-bord.md §1
 *
 * - deux tuiles lues en base : panier moyen hors livraison, unités par commande ;
 * - deux marches « Encadré vu » et « Encadré coché », dessinées EN DÉRIVATION de
 *   l'entonnoir : ce ne sont pas des passages obligés (témoin, encadré jamais
 *   vu), elles n'entrent donc pas dans `CHECKOUT_STAGES` ;
 * - la ligne « Commandes avec 2e kit » et le lien vers l'atelier.
 *
 * Sans le champ `upsell` (données d'avant, panne de l'ajout) : rien n'est rendu,
 * l'écran est celui d'avant. Cet écran ne sert pas à juger une expérience : les
 * chiffres qui décident sont dans l'atelier, lus en base.
 */
'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import type { CheckoutUpsellBlock } from '@/lib/analytics/queries/checkout';
import { formatNumber, formatPercent } from '@/lib/analytics/format';

import { upsellApi } from '../../upsell/api';
import { upsellText } from '../../upsell/texts';

/** Mentions fixées par tableaux-de-bord.md §1, « telles quelles ». */
const MENTION_STEPS = 'Sessions qui acceptent les cookies, tous bras confondus, témoin compris au dénominateur. Pour comparer les bras : Upsell.';
const MENTION_TILES = 'Toutes les commandes de la période, lues en base. Les filtres appareil et trafic ne s\'appliquent pas.';

interface CheckoutUpsellStepsProps {
  /** Absent : rien n'est rendu. */
  upsell?: CheckoutUpsellBlock;
  loading?: boolean;
  /**
   * Le rôle a-t-il `upsell: read` ? Sans réponse de la page, le composant le
   * demande au serveur (GET des réglages de l'upsell, gardé par ce droit) :
   * le lien vers l'atelier ne s'affiche qu'avec ce droit.
   */
  canReadUpsell?: boolean;
}

const ratio = (part: number, whole: number): number | null => (whole > 0 ? part / whole : null);

/** « 138,50 » : montant en unités, deux décimales. Nul : « — ». */
function formatCents(cents: number | null): string {
  if (cents === null || Number.isNaN(cents)) return '—';
  return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100).replace(/ /g, ' ');
}

function formatUnits(value: number | null): string {
  if (value === null || Number.isNaN(value)) return '—';
  return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}

function Tile({ label, value, unit, loading, testId }: { label: string; value: string; unit?: string; loading: boolean; testId: string }) {
  return (
    <article
      role="group"
      aria-label={label}
      data-testid={testId}
      className="flex flex-col gap-1.5 rounded-lg border border-stone-200 bg-white p-5"
    >
      <p className="text-xs font-medium uppercase tracking-wider text-stone-500">{label}</p>
      {loading ? (
        <div className="h-8 w-24 animate-pulse rounded bg-stone-200" />
      ) : (
        <p className="font-display text-3xl font-medium tabular-nums text-stone-900">
          {value}
          {unit && value !== '—' ? <span className="ml-1 text-base font-normal text-stone-500">{unit}</span> : null}
        </p>
      )}
    </article>
  );
}

/** Le lien vers l'atelier, seulement pour un rôle qui peut le lire. */
function WorkshopLink({ canReadUpsell }: { canReadUpsell?: boolean }) {
  const [allowed, setAllowed] = useState(canReadUpsell === true);
  useEffect(() => {
    if (canReadUpsell !== undefined) {
      setAllowed(canReadUpsell);
      return undefined;
    }
    let cancelled = false;
    upsellApi.settings
      .get()
      .then(() => {
        if (!cancelled) setAllowed(true);
      })
      .catch(() => {
        // 401, 403 ou panne : pas de lien. L'écran n'affiche aucune erreur pour cela.
        if (!cancelled) setAllowed(false);
      });
    return () => {
      cancelled = true;
    };
  }, [canReadUpsell]);
  if (!allowed) return null;
  return (
    <Link
      href="/admin/upsell"
      data-testid="checkout-upsell-link"
      className="text-sm text-stone-800 underline underline-offset-2 hover:text-stone-950"
    >
      {upsellText('upsell.analytique.lien')} ›
    </Link>
  );
}

export function CheckoutUpsellSteps({ upsell, loading = false, canReadUpsell }: CheckoutUpsellStepsProps) {
  if (!upsell) return null;

  const hasEvents = upsell.viewed > 0 || upsell.selected > 0;
  // « Upsell jamais en service sur la période » : ni événement, ni commande à 2e kit, ni service ouvert.
  const showBranch = hasEvents || upsell.inService || (upsell.ordersWithUpsellInDb ?? 0) > 0;
  const viewedRate = ratio(upsell.viewed, upsell.step2Views);
  const selectedRate = ratio(upsell.selected, upsell.viewed);
  const duoShare = upsell.ordersInDb !== null && upsell.ordersWithUpsellInDb !== null ? ratio(upsell.ordersWithUpsellInDb, upsell.ordersInDb) : null;

  return (
    <section data-testid="checkout-upsell" aria-label={upsellText('upsell.commun.menu')} className="flex flex-col gap-4">
      <div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Tile
            testId="checkout-upsell-basket"
            label={upsellText('upsell.analytique.tuile.panier')}
            value={formatCents(upsell.avgBasketNetCents)}
            unit={upsellText('upsell.commun.devise')}
            loading={loading}
          />
          <Tile
            testId="checkout-upsell-units"
            label={upsellText('upsell.analytique.tuile.unites')}
            value={formatUnits(upsell.unitsPerOrder)}
            loading={loading}
          />
        </div>
        <p className="mt-2 text-xs text-stone-500">{MENTION_TILES}</p>
      </div>

      {showBranch ? (
        <div data-testid="checkout-upsell-branch" className="rounded-lg border border-stone-200 bg-white p-5">
          <ol className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-stone-800">
            <li className="text-xs uppercase tracking-wide text-stone-500" aria-hidden="true">
              Begin Checkout └─►
            </li>
            <li data-testid="checkout-upsell-step-upsell_view" className="rounded-md bg-stone-100 px-3 py-1.5">
              <span className="font-medium">{upsellText('upsell.analytique.marche.vu')}</span>{' '}
              <span className="tabular-nums">{formatNumber(upsell.viewed)}</span>
              {viewedRate !== null ? <span className="ml-2 tabular-nums text-stone-600">{formatPercent(viewedRate, 0)}</span> : null}
            </li>
            <li aria-hidden="true" className="text-stone-400">
              ─►
            </li>
            <li data-testid="checkout-upsell-step-upsell_select" className="rounded-md bg-stone-100 px-3 py-1.5">
              <span className="font-medium">{upsellText('upsell.analytique.marche.coche')}</span>{' '}
              <span className="tabular-nums">{formatNumber(upsell.selected)}</span>
              {selectedRate !== null ? <span className="ml-2 tabular-nums text-stone-600">{formatPercent(selectedRate, 0)}</span> : null}
            </li>
          </ol>
          {!hasEvents ? (
            <p data-testid="checkout-upsell-empty" className="mt-3 text-sm text-stone-600">
              {upsellText('upsell.analytique.vide')}
            </p>
          ) : null}
          <p className="mt-3 text-xs text-stone-500">{upsellText('upsell.analytique.avertissement')}</p>
          <p className="mt-1 text-xs text-stone-500">{MENTION_STEPS}</p>
          {upsell.ordersInDb !== null && upsell.ordersWithUpsellInDb !== null ? (
            <p data-testid="checkout-upsell-orders" className="mt-3 text-sm tabular-nums text-stone-800">
              {upsellText('upsell.analytique.ligne.duo', { n: formatNumber(upsell.ordersWithUpsellInDb), total: formatNumber(upsell.ordersInDb) })}
              {duoShare !== null ? ` (${formatPercent(duoShare, 1)})` : ''}
            </p>
          ) : null}
          <p className="mt-3">
            <WorkshopLink canReadUpsell={canReadUpsell} />
          </p>
        </div>
      ) : null}
    </section>
  );
}
