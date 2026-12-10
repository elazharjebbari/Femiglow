/**
 * Rendu d'un bloc de texte résolu de la carte du 2e kit (décision CO-38).
 *
 * Module partagé par la carte de la cliente (`UpsellSlot`) et par l'aperçu de
 * l'atelier (`src/components/admin/upsell/PhonePreview.tsx`) : l'aperçu rend ce
 * que la cliente verra parce qu'il passe par le même code, pas par une copie.
 *
 * Ce module n'est importé ni par l'étape 2 ni par la coquille : il appartient
 * à la carte, chargée à la demande (test du graphe d'imports de l'étape 2).
 */
import { Fragment, type ReactNode } from 'react';

import type { UpsellResolvedBlock } from '@/lib/upsell/content';
import type { UpsellBlockKey } from '@/lib/upsell/contracts';

import { UpsellPrice, type UpsellPriceFormat } from './UpsellPrice';

const SIGN = '+';

/**
 * Un bloc résolu → nœuds React. Un montant devient un `<UpsellPrice>` ; un
 * « + » écrit juste devant lui entre dans le même `<bdi>` (il reste devant en
 * arabe). Ville, prénom, nombre : texte isolé par `<bdi>`.
 */
export function renderBlock(block: UpsellResolvedBlock, key: UpsellBlockKey, format: UpsellPriceFormat): ReactNode {
  const size = key === 'prix' ? 'offer' : 'inline';
  const nodes: ReactNode[] = [];
  block.segments.forEach((segment, index) => {
    const next = block.segments[index + 1];
    if (segment.type === 'text') {
      const signed = next?.type === 'amount' && segment.text.endsWith(SIGN);
      const text = signed ? segment.text.slice(0, -SIGN.length) : segment.text;
      if (text !== '') nodes.push(<Fragment key={index}>{text}</Fragment>);
      return;
    }
    if (segment.type === 'amount') {
      const previous = block.segments[index - 1];
      const signed = previous?.type === 'text' && previous.text.endsWith(SIGN);
      nodes.push(
        <UpsellPrice key={index} cents={segment.cents} format={format} sign={signed ? SIGN : null} size={size} />,
      );
      return;
    }
    if (segment.type === 'value') {
      nodes.push(<bdi key={index}>{segment.text}</bdi>);
      return;
    }
    nodes.push(<Fragment key={index}>{segment.raw}</Fragment>);
  });
  return nodes.length === 0 ? null : nodes;
}

/** Mots du bloc `prix_reference` sans le montant (« au lieu de ») : lus, non affichés. */
export function referencePrefix(block: UpsellResolvedBlock | undefined): string {
  if (!block) return '';
  return block.segments
    .map((segment) => (segment.type === 'text' ? segment.text : ''))
    .join(' ')
    .replace(/\s+/gu, ' ')
    .trim();
}
