/**
 * Garde des routes d'administration de l'upsell (ressource de droits `upsell`).
 *
 * Chaque route `/api/admin/upsell/*` commence par `await requireUpsell(action)`.
 * Les pages qui veulent seulement savoir quoi afficher lisent `canUpsell(action)`.
 * Sur le modèle de `src/lib/coupons/permissions.ts`, avec deux différences
 * voulues (docs/upsell-duo/05-back-office/roles.md §4 et §7) :
 *  - la garde lit elle-même la session et la rend ;
 *  - elle lit la matrice ENREGISTRÉE (section `rbac` de la configuration), pas
 *    seulement les valeurs par défaut. Une matrice enregistrée avant l'upsell
 *    n'a pas la clé `upsell` : aucun droit, sauf pour `superadmin`.
 *
 * `superadmin` a toujours tous les droits : c'est la règle du schéma
 * (`rbacSchema`) et de l'éditeur, qui verrouille ce rôle.
 *
 * Le code d'erreur et les noms de journaux viennent de `contracts.ts`
 * (décision CO-07) : aucune constante locale.
 */
import { getSection } from '@/lib/admin-config/resolve';
import type { RbacAction } from '@/lib/admin-config/types';
import { getAdminSession } from '@/lib/auth/require-admin';
import type { AdminSession } from '@/lib/auth/session';
import { HttpError } from '@/lib/errors/http-error';
import { getAdminRole } from '@/lib/legal/permissions';
import { logger } from '@/lib/logging/logger';
import { UPSELL_ADMIN_GUARD_LOG, UPSELL_ERROR_CODES, UPSELL_LOG } from '@/lib/upsell/contracts';

/**
 * Actions accordées à un rôle sur `upsell` d'après la matrice enregistrée.
 * Rôle inconnu de la matrice, clé `upsell` absente ou matrice illisible : aucune.
 */
async function storedUpsellActions(role: string): Promise<readonly RbacAction[]> {
  try {
    const { payload } = await getSection('rbac');
    const actions: unknown = payload.matrix[role]?.upsell;
    return Array.isArray(actions) ? (actions as RbacAction[]) : [];
  } catch (err) {
    logger.error(UPSELL_ADMIN_GUARD_LOG.rbacUnreadable, {
      role,
      message: err instanceof Error ? err.message : String(err),
    });
    return [];
  }
}

/**
 * Lecture des droits pour l'AFFICHAGE (décision CO-33) : dit si la session en
 * cours a le droit `action` sur `upsell`, sans lever et sans écrire le journal
 * `upsell.admin.forbidden`. Sans session : `false`.
 *
 * Réservée aux pages et aux composants serveur qui montrent, masquent ou
 * grisent un élément. Elle ne protège rien : une route ou une action commence
 * toujours par `requireUpsell`, qui journalise le refus.
 *
 * Une matrice illisible écrit toujours `upsell.admin.rbac_unreadable` : c'est
 * une panne, pas un refus.
 */
export async function canUpsell(action: RbacAction): Promise<boolean> {
  const session = await getAdminSession();
  if (!session) return false;

  const role = await getAdminRole(session.adminId);
  if (role === 'superadmin') return true;

  const actions = await storedUpsellActions(role);
  return actions.includes(action);
}

/**
 * Rend la session si elle a le droit `action` sur `upsell`.
 * Lève `HttpError('unauthorized')` sans session (401) et
 * `HttpError('forbidden', 'upsell_forbidden')` sans le droit (403).
 *
 * @param route chemin de la route appelante, pour le journal seulement.
 */
export async function requireUpsell(action: RbacAction, route?: string): Promise<AdminSession> {
  const session = await getAdminSession();
  if (!session) {
    throw new HttpError('unauthorized', 'Session requise');
  }

  const role = await getAdminRole(session.adminId);
  if (role === 'superadmin') return session;

  const actions = await storedUpsellActions(role);
  if (!actions.includes(action)) {
    logger.warn(UPSELL_LOG.adminForbidden, { role, action, route: route ?? null });
    throw new HttpError('forbidden', UPSELL_ERROR_CODES.forbidden, {
      code: UPSELL_ERROR_CODES.forbidden,
      role,
      action,
    });
  }
  return session;
}
