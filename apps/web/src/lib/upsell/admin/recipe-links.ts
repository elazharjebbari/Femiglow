/**
 * Liens de recette d'une expérience, signés par le serveur (revue indépendante, I3).
 *
 * Un lien = l'adresse publique de `/kit` + `?upsell=<clé de bras>&k=<jeton>`.
 * Appelé par la page du détail d'une expérience, pour un compte qui a le droit
 * `upsell: write` seulement ; le secret ne quitte pas le serveur. Ne lève
 * jamais : une lecture en échec rend `null`, la page s'affiche sans les liens.
 */
import { env } from '@/lib/env';
import { logger } from '@/lib/logging/logger';

import { UPSELL_LOG } from '../contracts';
import { upsellExperimentsRepo } from '../db/repos/experiments';
import { upsellRecipeQuery } from '../force-token';

export interface UpsellRecipeLink {
  armKey: string;
  armLabel: string;
  isControl: boolean;
  /** Adresse complète de `/kit` avec `upsell` et `k`. */
  url: string;
}

export interface UpsellRecipeLinks {
  links: UpsellRecipeLink[];
  /** Vrai : pas de secret de signature sur ce serveur, aucun forçage possible. */
  unavailable: boolean;
}

export async function loadRecipeLinks(experimentId: string, siteUrl: string = env.NEXT_PUBLIC_SITE_URL): Promise<UpsellRecipeLinks | null> {
  try {
    const found = await upsellExperimentsRepo.getById(experimentId);
    if (!found) return null;
    const base = siteUrl.replace(/\/+$/u, '');
    const links: UpsellRecipeLink[] = [];
    for (const arm of found.arms) {
      const query = upsellRecipeQuery({ experimentId: found.experiment.id, armKey: arm.key });
      if (query === null) return { links: [], unavailable: true };
      links.push({ armKey: arm.key, armLabel: arm.label, isControl: arm.isControl, url: `${base}/kit?${query}` });
    }
    return { links, unavailable: false };
  } catch (error) {
    logger.error(UPSELL_LOG.adminStatsFailed, {
      screen: 'experiment_detail',
      step: 'recipe_links',
      experiment_id: experimentId,
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}
