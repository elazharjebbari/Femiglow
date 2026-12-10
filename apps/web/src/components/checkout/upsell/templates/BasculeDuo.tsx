/**
 * Gabarit `bascule_duo` — deux pastilles côte à côte, « 1 kit » et « 2 kits »
 * (UPS-026). docs/upsell-duo/04-experience-cliente/gabarits.md §5.
 *
 * Rendu pur : des props, du HTML. Aucun état, aucun texte ni prix du code.
 *  - Un groupe de deux boutons radio natifs dans un `<fieldset>` : les flèches
 *    passent de l'un à l'autre, Espace choisit, Entrée ne fait rien.
 *  - « 1 kit » est l'option choisie tant que `selected` est faux : rien n'est
 *    coché d'avance (D01), et aucune prop ne le permet.
 *  - L'état se lit au rond plein et au contour épaissi, pas à la couleur.
 *  - Le groupe n'est jamais obligatoire : il ne bloque pas l'envoi.
 */
import type { KeyboardEvent } from 'react';

import { UpsellPrice } from '../UpsellPrice';

import type { UpsellTemplateProps } from './types';

/** Entrée ne choisit pas et n'envoie pas le formulaire. */
function ignoreEnter(event: KeyboardEvent<HTMLInputElement>): void {
  if (event.key === 'Enter') event.preventDefault();
}

export function BasculeDuo({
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
  const showReference = amounts.referenceCents !== null && amounts.referenceCents > amounts.offerCents;
  const hasPriceLine = blocks.prix != null || showReference;

  return (
    <fieldset
      ref={viewRef}
      className={['upsell-duo', disabled ? 'is-disabled' : ''].filter(Boolean).join(' ')}
      data-fond={style.fond}
      data-bordure={style.bordure}
      data-accent={style.accent}
      disabled={disabled}
    >
      {blocks.option_legende != null ? <legend className="sr-only">{blocks.option_legende}</legend> : null}
      <div className="upsell-duo-grid">
        <label htmlFor={`${inputId}-un`} className={selected ? 'upsell-pill' : 'upsell-pill is-checked'}>
          <input
            id={`${inputId}-un`}
            type="radio"
            name={inputId}
            value="1"
            className="upsell-input"
            checked={!selected}
            onChange={() => onToggle(false)}
            onKeyDown={ignoreEnter}
          />
          <span className="upsell-box upsell-box--round" aria-hidden="true" />
          <span className="upsell-pill-title">{blocks.option_un}</span>
          {blocks.option_un_detail != null ? (
            <span className="upsell-pill-line">{blocks.option_un_detail}</span>
          ) : null}
        </label>

        <label htmlFor={`${inputId}-deux`} className={selected ? 'upsell-pill is-checked' : 'upsell-pill'}>
          <input
            id={`${inputId}-deux`}
            type="radio"
            name={inputId}
            value="2"
            className="upsell-input"
            checked={selected}
            onChange={() => onToggle(true)}
            onKeyDown={ignoreEnter}
          />
          <span className="upsell-box upsell-box--round" aria-hidden="true" />
          <span className="upsell-pill-title">{blocks.option_deux}</span>
          {hasPriceLine ? (
            <span className="upsell-pill-line">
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
          ) : null}
          {blocks.option_deux_detail != null ? (
            <span className="upsell-pill-detail">{blocks.option_deux_detail}</span>
          ) : null}
        </label>
      </div>
    </fieldset>
  );
}
