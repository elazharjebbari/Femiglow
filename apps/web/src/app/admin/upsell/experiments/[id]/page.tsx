/**
 * /admin/upsell/experiments/[id] — détail d'une expérience (UPS-051).
 *
 * Garde côté serveur : session, puis `upsell: read` (sinon /admin). Les droits
 * sont lus par `canUpsell` (CO-33) : aucun journal de refus pour un bouton
 * simplement masqué.
 *
 * Les chiffres du MOTEUR ne sont pas calculés ici (décision CO-34) : la page
 * les LIT dans `loadExperimentEngine` (`experiment/readings.ts`), la lecture
 * commune à la tâche planifiée et à `GET /api/admin/upsell/stats` — mêmes
 * requêtes, même graine de l'heure, même `decide`. Elle ne rejoue aucun
 * tirage : l'intervalle de l'écart au témoin (95 %) vient des diagnostics de
 * `decide`. Ce premier jeu sert au premier affichage ; le composant le
 * remplace ensuite par celui que rend la route à chaque lecture des chiffres.
 * Rien n'est écrit par cette page.
 *
 * Si la lecture échoue, la page s'affiche sans le moteur (`engine = null`).
 *
 * Liens de recette (revue indépendante, I3) : pour un compte qui a `upsell:
 * write`, la page signe ici, côté serveur, un lien `/kit?upsell=<clé>&k=<jeton>`
 * par bras (`admin/recipe-links.ts`, `force-token.ts`). Le secret ne quitte pas le serveur ; un compte
 * sans `write` ne reçoit aucun lien.
 */
import { redirect } from 'next/navigation';

import { ExperimentDetail, type ExperimentEngineView } from '@/components/admin/upsell/ExperimentDetail';
import { requireAdmin } from '@/lib/auth/require-admin';
import { logger } from '@/lib/logging/logger';
import { canUpsell } from '@/lib/upsell/admin/guard';
import { loadRecipeLinks } from '@/lib/upsell/admin/recipe-links';
import { UPSELL_LOG } from '@/lib/upsell/contracts';
import { upsellExperimentsRepo } from '@/lib/upsell/db/repos/experiments';
import { loadExperimentEngine } from '@/lib/upsell/experiment/readings';

export const dynamic = 'force-dynamic';

const ROUTE = '/admin/upsell/experiments/[id]';

async function loadEngine(id: string, now: Date): Promise<ExperimentEngineView | null> {
  try {
    const found = await upsellExperimentsRepo.getById(id);
    return found ? await loadExperimentEngine(found, now) : null;
  } catch (error) {
    logger.error(UPSELL_LOG.adminStatsFailed, { screen: 'experiment_detail', experiment_id: id, message: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

export default async function AdminUpsellExperimentPage({ params }: { params: { id: string } }) {
  await requireAdmin(ROUTE);
  if (!(await canUpsell('read'))) redirect('/admin');
  const [canWrite, canPublish, canDelete, engine] = await Promise.all([canUpsell('write'), canUpsell('publish'), canUpsell('delete'), loadEngine(params.id, new Date())]);

  // Les liens de recette ne sont signés que pour un compte qui peut écrire (revue I3).
  const recipe = canWrite ? await loadRecipeLinks(params.id) : null;

  return (
    <ExperimentDetail
      experimentId={params.id}
      canWrite={canWrite}
      canPublish={canPublish}
      // Répartition anormale : déclarer un gagnant est réservé à qui a aussi `delete` (matrice-droits.csv).
      canOverrideSrm={canDelete}
      engine={engine}
      recipeLinks={recipe}
    />
  );
}
