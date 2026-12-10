/**
 * Gabarit `ligne_discrete` — une seule ligne avec case, sans cadre ni fond
 * (UPS-026). docs/upsell-duo/04-experience-cliente/gabarits.md §6.
 *
 * Rendu pur : des props, du HTML. Aucun état, aucun texte ni prix du code.
 * Le style est forcé : fond ivoire, aucune bordure ; seul l'accent est lu.
 * La rangée entière est le libellé de la case : zone tactile de 56 px.
 * Aucun signe de ponctuation n'est écrit ici : il vient des textes.
 */
import type { KeyboardEvent } from 'react';

import { UpsellPrice } from '../UpsellPrice';

import type { UpsellTemplateProps } from './types';

/** Entrée ne coche pas et n'envoie pas le formulaire. */
function ignoreEnter(event: KeyboardEvent<HTMLInputElement>): void {
  if (event.key === 'Enter') event.preventDefault();
}

export function LigneDiscrete({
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
  const hasCheckedTitle = blocks.titre_coche != null;
  const showReference = amounts.referenceCents !== null && amounts.referenceCents > amounts.offerCents;

  const start = (
    <>
      {blocks.titre}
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
    </>
  );

  return (
    <label
      ref={viewRef}
      htmlFor={inputId}
      className={['upsell-card', 'upsell-card--ligne', selected ? 'is-selected' : '', disabled ? 'is-disabled' : '']
        .filter(Boolean)
        .join(' ')}
      data-fond="ivoire"
      data-bordure="aucune"
      data-accent={style.accent}
    >
      <input
        id={inputId}
        type="checkbox"
        className="upsell-input"
        checked={selected}
        disabled={disabled}
        onChange={(event) => onToggle(event.target.checked)}
        onKeyDown={ignoreEnter}
      />
      <span className="upsell-box" aria-hidden="true">
        <svg viewBox="0 0 16 16" focusable="false">
          <path d="M3.5 8.5l3 3 6-6.5" />
        </svg>
      </span>

      {hasCheckedTitle ? (
        <span className="upsell-line upsell-swap">
          <span className="upsell-swap-off" aria-hidden={selected ? true : undefined}>
            {start}
          </span>
          <span className="upsell-swap-on" aria-hidden={selected ? undefined : true}>
            {blocks.titre_coche}
          </span>
        </span>
      ) : (
        <span className="upsell-line">{start}</span>
      )}
    </label>
  );
}
