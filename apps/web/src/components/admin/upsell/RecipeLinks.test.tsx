/**
 * Liens de recette dans le détail d'une expérience [revue I3] : un bouton
 * « Copier le lien de recette » par bras ; le composant ne signe rien, il
 * affiche et copie ce que le serveur lui a donné.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RECIPE_LINKS_TEXT, RecipeLinks, type RecipeLink } from './RecipeLinks';

const LINKS: RecipeLink[] = [
  { armKey: 'temoin', armLabel: 'Témoin', isControl: true, url: 'https://exemple.test/kit?upsell=temoin&k=jeton-temoin' },
  { armKey: 'a', armLabel: 'Carte', isControl: false, url: 'https://exemple.test/kit?upsell=a&k=jeton-a' },
];

afterEach(cleanup);

describe('RecipeLinks', () => {
  it('un bouton « Copier le lien de recette » par bras, et le lien lisible à côté', () => {
    render(<RecipeLinks links={LINKS} copy={vi.fn()} />);
    expect(screen.getByTestId('experiment-recipe-links')).toBeInTheDocument();
    for (const link of LINKS) {
      expect(screen.getByTestId(`experiment-recipe-copy-${link.armKey}`)).toHaveTextContent('Copier le lien de recette');
      expect(screen.getByTestId(`experiment-recipe-url-${link.armKey}`)).toHaveValue(link.url);
    }
    expect(screen.getByTestId('experiment-recipe-link-temoin')).toHaveTextContent(RECIPE_LINKS_TEXT.control);
  });

  it('le bouton copie le lien du bras, et le dit', async () => {
    const copy = vi.fn().mockResolvedValue(undefined);
    render(<RecipeLinks links={LINKS} copy={copy} />);
    fireEvent.click(screen.getByTestId('experiment-recipe-copy-a'));
    await waitFor(() => expect(screen.getByTestId('experiment-recipe-state-a')).toHaveTextContent(RECIPE_LINKS_TEXT.copied));
    expect(copy).toHaveBeenCalledTimes(1);
    expect(copy).toHaveBeenCalledWith('https://exemple.test/kit?upsell=a&k=jeton-a');
    expect(screen.queryByTestId('experiment-recipe-state-temoin')).toBeNull();
  });

  it('presse-papiers refusé : le message dit de copier à la main, le lien reste affiché', async () => {
    render(<RecipeLinks links={LINKS} copy={vi.fn().mockRejectedValue(new Error('refusé'))} />);
    fireEvent.click(screen.getByTestId('experiment-recipe-copy-a'));
    await waitFor(() => expect(screen.getByTestId('experiment-recipe-state-a')).toHaveTextContent(RECIPE_LINKS_TEXT.failed));
    expect(screen.getByTestId('experiment-recipe-url-a')).toHaveValue(LINKS[1]!.url);
  });

  it('sans secret de signature : un message, aucun bouton ; sans bras : rien', () => {
    const { unmount } = render(<RecipeLinks links={[]} unavailable />);
    expect(screen.getByTestId('experiment-recipe-links-unavailable')).toHaveTextContent(RECIPE_LINKS_TEXT.unavailable);
    expect(screen.queryByRole('button')).toBeNull();
    unmount();
    const { container } = render(<RecipeLinks links={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('les libellés ne portent ni point d\'exclamation ni emoji', () => {
    for (const text of Object.values(RECIPE_LINKS_TEXT)) {
      expect(text).not.toMatch(/!|\p{Extended_Pictographic}/u);
    }
  });
});

describe('ExperimentDetail — où les liens s\'affichent', () => {
  it('le détail ne rend les liens que si la page les a passés ET que le compte peut écrire', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const source = readFileSync(resolve(__dirname, 'ExperimentDetail.tsx'), 'utf8');
    expect(source).toContain('{canWrite && recipeLinks ? <RecipeLinks links={recipeLinks.links} unavailable={recipeLinks.unavailable} /> : null}');
    // Aucun secret, aucune signature dans le navigateur.
    const component = readFileSync(resolve(__dirname, 'RecipeLinks.tsx'), 'utf8');
    expect(component).not.toMatch(/force-token|node:crypto|PRICE_QUOTE_SECRET\b.*process/u);
  });
});
