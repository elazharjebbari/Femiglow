/**
 * Types des quatre gabarits de la carte d'upsell (UPS-024).
 * docs/upsell-duo/04-experience-cliente/composants.md §5.
 *
 * Un gabarit est un composant de rendu pur : des props, du HTML. Il n'importe
 * que `UpsellPrice`, ce fichier et React. Il ne garde aucun état : `selected`
 * et `disabled` viennent des props. Aucune prop ne permet de cocher d'avance.
 */
import type { ReactNode, RefCallback } from 'react';

import type { UpsellBlockKey, UpsellStyle } from '@/lib/upsell/contracts';

import type { UpsellPriceFormat } from '../UpsellPrice';

/**
 * Blocs de contenu de la langue en cours, DÉJÀ résolus par `UpsellSlot` : du
 * texte, et un `<UpsellPrice>` à la place de chaque variable de montant. Un
 * gabarit ignore les blocs dont il n'a pas l'usage ; un bloc absent n'est pas
 * rendu, et jamais remplacé par un texte du code.
 */
export type ResolvedBlocks = Partial<Record<UpsellBlockKey, ReactNode>>;

/** Montants du cas en cours, en centimes (AR30). */
export interface UpsellTemplateAmounts {
  /** Prix du 2e kit. */
  offerCents: number;
  /**
   * Prix de référence à barrer. `null` : rien à barrer (pas de bloc
   * `prix_reference`, ou pas de référence). Une référence qui n'est pas
   * strictement supérieure au prix de l'offre n'est pas affichée.
   */
  referenceCents: number | null;
}

export interface UpsellTemplateMedia {
  src: string;
  /** Vide par défaut : la vignette est un décor, le titre dit déjà ce qu'elle montre. */
  alt: string;
}

/** Les quatre gabarits ont la même forme de props. */
export interface UpsellTemplateProps {
  blocks: ResolvedBlocks;
  /** Mots du bloc `prix_reference` sans le montant : lus par le lecteur d'écran, non affichés. */
  srReferencePrefix: string;
  amounts: UpsellTemplateAmounts;
  /** Devise et langue du formulaire, pour le prix de référence que le gabarit écrit lui-même. */
  priceFormat: UpsellPriceFormat;
  /** Fond, bordure, accent : posés en attributs, les couleurs sont dans `upsell.css`. */
  style: UpsellStyle;
  /** `carte_photo` seulement. */
  media: UpsellTemplateMedia | null;
  selected: boolean;
  disabled: boolean;
  onToggle(next: boolean): void;
  /** `useId()` de `UpsellSlot` : identifiant de la case, préfixe de ceux qui en dépendent. */
  inputId: string;
  /** Posée sur la racine du gabarit, pour mesurer l'exposition (fonction de rappel du hook). */
  viewRef?: RefCallback<HTMLElement>;
  /** `carte_photo` : la vignette n'a pas chargé. Le gabarit referme la colonne ; l'appelant journalise. */
  onMediaError?(): void;
}
