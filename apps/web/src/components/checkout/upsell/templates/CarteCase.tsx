/**
 * Gabarit `carte_case` — carte avec case à cocher, titre, prix, ligne
 * d'assurance (UPS-025). docs/upsell-duo/04-experience-cliente/gabarits.md §3.
 *
 * Rendu pur : des props, du HTML. Aucun état, aucun texte ni prix du code.
 *  - Toute la carte est le libellé d'une vraie case native : un appui
 *    n'importe où coche ; Espace coche ; Entrée ne fait rien.
 *  - Les deux textes d'un même emplacement (départ, coché) partagent une
 *    cellule : la coche ne change pas la hauteur de la carte.
 *  - Couleurs : trois attributs de style, la feuille de la carte fait le reste.
 */
import type { KeyboardEvent } from 'react';

import { UpsellPrice } from '../UpsellPrice';

import type { UpsellTemplateProps } from './types';

/** Entrée ne coche pas et n'envoie pas le formulaire. */
function ignoreEnter(event: KeyboardEvent<HTMLInputElement>): void {
  if (event.key === 'Enter') event.preventDefault();
}

export function CarteCase({
  blocks,
  srReferencePrefix,
  amounts,
  priceFormat,
  style,
  selected,
  disabled,
  onToggle,
  inputId,
  viewRef,
}: UpsellTemplateProps) {
  // Sous-texte : description de la case (`aria-describedby`), donc hors de son nom.
  // Il est caché à la lecture du libellé et lu une seule fois, comme description.
  const subId = `${inputId}-sub`;
  const hasCheckedTitle = blocks.titre_coche != null;
  const hasCheckedDetail = blocks.detail_coche != null;
  const hasSub = blocks.assurance != null || hasCheckedDetail;
  const showReference = amounts.referenceCents !== null && amounts.referenceCents > amounts.offerCents;

  return (
    <label
      ref={viewRef}
      htmlFor={inputId}
      className={['upsell-card', 'upsell-card--case', selected ? 'is-selected' : '', disabled ? 'is-disabled' : '']
        .filter(Boolean)
        .join(' ')}
      data-fond={style.fond}
      data-bordure={style.bordure}
      data-accent={style.accent}
    >
      <input
        id={inputId}
        type="checkbox"
        className="upsell-input"
        checked={selected}
        disabled={disabled}
        aria-describedby={hasSub ? subId : undefined}
        onChange={(event) => onToggle(event.target.checked)}
        onKeyDown={ignoreEnter}
      />
      <span className="upsell-box" aria-hidden="true">
        <svg viewBox="0 0 16 16" focusable="false">
          <path d="M3.5 8.5l3 3 6-6.5" />
        </svg>
      </span>

      {hasCheckedTitle ? (
        <span className="upsell-title upsell-swap">
          <span className="upsell-swap-off" aria-hidden={selected ? true : undefined}>
            {blocks.titre}
          </span>
          <span className="upsell-swap-on" aria-hidden={selected ? undefined : true}>
            {blocks.titre_coche}
          </span>
        </span>
      ) : (
        <span className="upsell-title">{blocks.titre}</span>
      )}

      <span className="upsell-price">
        {blocks.prix != null ? <span className="upsell-offer">{blocks.prix}</span> : null}
        {showReference && amounts.referenceCents !== null ? (
          <UpsellPrice
            cents={amounts.referenceCents}
            format={priceFormat}
            struck
            srPrefix={srReferencePrefix}
            size="reference"
          />
        ) : null}
      </span>

      {hasSub ? (
        hasCheckedDetail ? (
          <span className="upsell-sub upsell-swap">
            <span className="upsell-swap-off" id={selected ? undefined : subId} aria-hidden="true">
              {blocks.assurance}
            </span>
            <span className="upsell-swap-on" id={selected ? subId : undefined} aria-hidden="true">
              {blocks.detail_coche}
            </span>
          </span>
        ) : (
          <span id={subId} className="upsell-sub" aria-hidden="true">
            {blocks.assurance}
          </span>
        )
      ) : null}
    </label>
  );
}
