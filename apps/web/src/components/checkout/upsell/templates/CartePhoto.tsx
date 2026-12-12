/**
 * Gabarit `carte_photo` — `carte_case` avec une vignette (UPS-025).
 * docs/upsell-duo/04-experience-cliente/gabarits.md §4.
 *
 * Rendu pur : des props, du HTML. Aucun texte ni prix du code. Un seul état,
 * prévu par le contrat : la vignette n'a pas chargé. La colonne se referme
 * alors et la carte reste utilisable ; l'appelant est prévenu (`onMediaError`).
 * La vignette n'est jamais chargée en différé : elle doit être là quand la
 * carte s'ouvre.
 */
import { useState, type KeyboardEvent } from 'react';

import { UpsellPrice } from '../UpsellPrice';

import type { UpsellTemplateProps } from './types';

/** Entrée ne coche pas et n'envoie pas le formulaire. */
function ignoreEnter(event: KeyboardEvent<HTMLInputElement>): void {
  if (event.key === 'Enter') event.preventDefault();
}

export function CartePhoto({
  blocks,
  srReferencePrefix,
  amounts,
  priceFormat,
  style,
  media,
  selected,
  disabled,
  onToggle,
  inputId,
  viewRef,
  onMediaError,
}: UpsellTemplateProps) {
  // Adresse de la vignette en échec : une autre adresse est essayée à nouveau.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  // Sous-texte : description de la case (`aria-describedby`), donc hors de son nom.
  // Il est caché à la lecture du libellé et lu une seule fois, comme description.
  const subId = `${inputId}-sub`;
  const hasCheckedTitle = blocks.titre_coche != null;
  const hasCheckedDetail = blocks.detail_coche != null;
  const hasSub = blocks.assurance != null || hasCheckedDetail;
  const showReference = amounts.referenceCents !== null && amounts.referenceCents > amounts.offerCents;
  const showMedia = media !== null && media.src !== '' && media.src !== failedSrc;

  return (
    <label
      ref={viewRef}
      htmlFor={inputId}
      className={['upsell-card', 'upsell-card--photo', selected ? 'is-selected' : '', disabled ? 'is-disabled' : '']
        .filter(Boolean)
        .join(' ')}
      data-fond={style.fond}
      data-bordure={style.bordure}
      data-accent={style.accent}
      data-media={showMedia ? 'image' : 'none'}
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

      <span className="upsell-main">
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
      </span>

      {showMedia && media !== null ? (
        // Vignette de 56 px servie telle quelle par la médiathèque : pas d'optimiseur d'image ici.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          className="upsell-thumb"
          src={media.src}
          alt={media.alt}
          width={56}
          height={56}
          decoding="async"
          draggable={false}
          onError={() => {
            setFailedSrc(media.src);
            onMediaError?.();
          }}
        />
      ) : null}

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
