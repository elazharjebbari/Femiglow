'use client';

/**
 * Liens de recette d'une expérience (revue indépendante, constat I3).
 *
 * `?upsell=<clé de bras>` seul ne force plus rien : pour voir un bras précis
 * sur `/kit`, il faut un lien signé `?upsell=<clé>&k=<jeton>`. Les jetons sont
 * calculés par le SERVEUR (page du détail de l'expérience, droit `write`) et
 * arrivent ici tout faits : ce composant ne connaît aucun secret, il affiche
 * et copie.
 *
 * Une fiche ouverte par un lien de recette est marquée « forcée » : elle sort
 * des statistiques. Un lien de recette ne change jamais le bras d'une fiche
 * déjà tirée au sort.
 *
 * Libellés : écrits ici en attendant d'être versés dans `texts.ts` (fichier
 * tenu par une autre voie au moment de ce correctif).
 */
import { useState } from 'react';

export interface RecipeLink {
  armKey: string;
  armLabel: string;
  isControl: boolean;
  /** Adresse complète de `/kit` avec `upsell` et `k`. */
  url: string;
}

export interface RecipeLinksProps {
  links: readonly RecipeLink[];
  /** Vrai : aucun secret de signature sur ce serveur, aucun lien ne peut être fait. */
  unavailable?: boolean;
  /** Tests : remplace le presse-papiers du navigateur. */
  copy?: (text: string) => Promise<void>;
}

export const RECIPE_LINKS_TEXT = {
  title: 'Liens de recette',
  help: 'Un lien de recette ouvre /kit sur le bras choisi. La fiche est marquée « forcée » et sort des statistiques. Sans le jeton du lien, « ?upsell=<clé> » ne force rien. Une fiche déjà tirée au sort garde son bras. À ne pas diffuser hors de l\'équipe.',
  copy: 'Copier le lien de recette',
  copied: 'Lien copié',
  failed: 'Copie impossible : sélectionnez le lien et copiez-le à la main.',
  control: 'témoin : aucune carte',
  unavailable: 'Liens de recette indisponibles : le secret de signature du serveur (celui des devis de prix) n\'est pas configuré.',
} as const;

const CARD = 'rounded-lg border border-stone-200 bg-white p-4';
const BUTTON = 'rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm font-medium text-stone-800 hover:bg-stone-50';

async function copyToClipboard(text: string): Promise<void> {
  await navigator.clipboard.writeText(text);
}

export function RecipeLinks({ links, unavailable = false, copy = copyToClipboard }: RecipeLinksProps) {
  const [state, setState] = useState<{ armKey: string; ok: boolean } | null>(null);

  if (unavailable) {
    return (
      <section className={`${CARD} text-sm text-stone-700`} data-testid="experiment-recipe-links-unavailable">
        <h2 className="font-semibold text-stone-900">{RECIPE_LINKS_TEXT.title}</h2>
        <p className="mt-1">{RECIPE_LINKS_TEXT.unavailable}</p>
      </section>
    );
  }
  if (links.length === 0) return null;

  const onCopy = async (link: RecipeLink) => {
    try {
      await copy(link.url);
      setState({ armKey: link.armKey, ok: true });
    } catch {
      setState({ armKey: link.armKey, ok: false });
    }
  };

  return (
    <section className={`${CARD} text-sm text-stone-700`} data-testid="experiment-recipe-links">
      <h2 className="font-semibold text-stone-900">{RECIPE_LINKS_TEXT.title}</h2>
      <p className="mt-1 text-stone-600">{RECIPE_LINKS_TEXT.help}</p>
      <ul className="mt-3 space-y-3">
        {links.map((link) => (
          <li key={link.armKey} data-testid={`experiment-recipe-link-${link.armKey}`}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-stone-900">
                {link.armLabel} <span className="font-mono text-xs text-stone-500">({link.armKey})</span>
              </span>
              {link.isControl ? <span className="text-xs text-stone-500">{RECIPE_LINKS_TEXT.control}</span> : null}
              <button type="button" className={BUTTON} onClick={() => void onCopy(link)} data-testid={`experiment-recipe-copy-${link.armKey}`}>
                {RECIPE_LINKS_TEXT.copy}
              </button>
              {state?.armKey === link.armKey ? (
                <span role="status" className={state.ok ? 'text-xs text-emerald-800' : 'text-xs text-rose-800'} data-testid={`experiment-recipe-state-${link.armKey}`}>
                  {state.ok ? RECIPE_LINKS_TEXT.copied : RECIPE_LINKS_TEXT.failed}
                </span>
              ) : null}
            </div>
            <input
              readOnly
              value={link.url}
              onFocus={(event) => event.currentTarget.select()}
              aria-label={`${RECIPE_LINKS_TEXT.title} — ${link.armLabel}`}
              className="mt-1 w-full rounded-md border border-stone-200 bg-stone-50 px-2 py-1 font-mono text-xs text-stone-700"
              data-testid={`experiment-recipe-url-${link.armKey}`}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
