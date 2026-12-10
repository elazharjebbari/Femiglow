/**
 * Garde des routes d'administration de l'upsell (ressource de droits `upsell`).
 *
 * Chaque route `/api/admin/upsell/*` commence par `await requireUpsell(action)`.
 * Sur le modèle de `src/lib/coupons/permissions.ts`, avec deux différences
 * voulues (docs/upsell-duo/05-back-office/roles.md §4 et §7) :
 *  - la garde lit elle-même la session et la rend ;
 *  - elle lit la matrice ENREGISTRÉE (section `rbac` de la configuration), pas
 *    seulement les valeurs par défaut. Une matrice enregistrée avant l'upsell
 *    n'a pas la clé `upsell` : aucun droit, sauf pour `superadmin`.
 *
 * `superadmin` a toujours tous les droits : c'est la règle du schéma
 * (`rbacSchema`) et de l'éditeur, qui verrouille ce rôle.
 */
import { getSection } from '@/lib/admin-config/resolve';
import type { RbacAction } from '@/lib/admin-config/types';
import { getAdminSession } from '@/lib/auth/require-admin';
import type { AdminSession } from '@/lib/auth/session';
import { HttpError } from '@/lib/errors/http-error';
import { getAdminRole } from '@/lib/legal/permissions';
import { logger } from '@/lib/logging/logger';

/** Code d'erreur rendu avec le 403 (roles.md §4). */
export const UPSELL_FORBIDDEN_CODE = 'upsell_forbidden';

/** Nom du journal d'un refus (qualite-code.md §4). */
export const UPSELL_ADMIN_FORBIDDEN_LOG = 'upsell.admin.forbidden';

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
    logger.error('upsell.admin.rbac_unreadable', {
      role,
      message: err instanceof Error ? err.message : String(err),
    });
    return [];
  }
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
    logger.warn(UPSELL_ADMIN_FORBIDDEN_LOG, { role, action, route: route ?? null });
    throw new HttpError('forbidden', UPSELL_FORBIDDEN_CODE, {
      code: UPSELL_FORBIDDEN_CODE,
      role,
      action,
    });
  }
  return session;
}
