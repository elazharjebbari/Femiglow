/**
 * CO-38 — une seule définition du rendu d'un bloc et du panier composé.
 *
 *  1. `renderBlock` : un montant passe par `UpsellPrice`, le « + » écrit devant
 *     lui entre dans son `<bdi>`, une valeur (ville, prénom) est isolée.
 *  2. `UpsellSlot` et l'aperçu de l'atelier importent CE module : aucune copie.
 *  3. `use-upsell` ré-exporte `useComposedCart` de `use-composed-cart` : même
 *     fonction, par identité.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { UpsellResolvedBlock } from '@/lib/upsell/content';

import { referencePrefix, renderBlock } from './render-block';
import { useComposedCart as fromComposedCart } from './use-composed-cart';
import { useComposedCart as fromUseUpsell } from './use-upsell';

const HERE = dirname(fileURLToPath(import.meta.url));
const source = (relativePath: string): string => readFileSync(resolve(HERE, relativePath), 'utf8');

const block = (segments: UpsellResolvedBlock['segments']): UpsellResolvedBlock => ({ segments, empty: false, missingVariables: [], unknownVariables: [] });
const FR = { currency: 'MAD', language: 'fr' } as const;
const AR = { currency: 'درهم', language: 'ar' } as const;

describe('renderBlock', () => {
  it('le « + » écrit devant un montant entre dans son <bdi> ; le texte autour reste du texte', () => {
    const { container } = render(
      <p>{renderBlock(block([{ type: 'text', text: 'Ajouter pour +' }, { type: 'amount', variable: 'prix', cents: 5900 }, { type: 'text', text: ' seulement' }] as UpsellResolvedBlock['segments']), 'prix', FR)}</p>,
    );
    const bdi = container.querySelector('bdi');
    expect(bdi?.getAttribute('dir')).toBe('ltr');
    expect(bdi?.textContent?.startsWith('+')).toBe(true);
    expect(bdi?.textContent).toContain('59');
    expect(container.textContent?.startsWith('Ajouter pour ')).toBe(true);
    expect(container.textContent?.endsWith(' seulement')).toBe(true);
    // Le signe n'est écrit qu'une fois.
    expect(container.textContent?.match(/\+/gu)).toHaveLength(1);
  });

  it('en arabe : devise du formulaire, montant toujours isolé de gauche à droite', () => {
    const { container } = render(<p>{renderBlock(block([{ type: 'amount', variable: 'prix', cents: 9900 }] as UpsellResolvedBlock['segments']), 'prix', AR)}</p>);
    expect(container.querySelector('bdi[dir="ltr"]')).not.toBeNull();
    expect(container.textContent).toContain('درهم');
  });

  it('une valeur (ville) est isolée par <bdi> ; un bloc sans segment ne rend rien', () => {
    const { container } = render(<p>{renderBlock(block([{ type: 'text', text: 'Livré à ' }, { type: 'value', variable: 'ville', text: 'Casablanca' }] as UpsellResolvedBlock['segments']), 'assurance', FR)}</p>);
    expect(container.querySelector('bdi')?.textContent).toBe('Casablanca');
    expect(renderBlock(block([]), 'titre', FR)).toBeNull();
  });

  it('referencePrefix : les mots du prix de référence, sans le montant', () => {
    expect(referencePrefix(block([{ type: 'text', text: ' au lieu  de ' }, { type: 'amount', variable: 'prix_reference', cents: 9900 }] as UpsellResolvedBlock['segments']))).toBe('au lieu de');
    expect(referencePrefix(undefined)).toBe('');
  });
});

describe('une seule définition (CO-38)', () => {
  it.each([
    ['UpsellSlot', './UpsellSlot.tsx', './render-block'],
    ['PhonePreview', '../../admin/upsell/PhonePreview.tsx', '@/components/checkout/upsell/render-block'],
  ])('%s importe le rendu partagé et n\'en garde aucune copie', (_name, file, specifier) => {
    const text = source(file);
    expect(text).toContain(`from '${specifier}'`);
    expect(text).not.toMatch(/function\s+renderBlock\b/u);
    expect(text).not.toMatch(/function\s+referencePrefix\b/u);
  });

  it('use-upsell ré-exporte useComposedCart : la même fonction, pas une copie', () => {
    expect(fromUseUpsell).toBe(fromComposedCart);
    expect(source('./use-upsell.ts')).not.toMatch(/function\s+useComposedCart\b/u);
  });
});
