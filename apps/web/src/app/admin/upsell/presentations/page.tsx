/**
 * /admin/upsell/presentations — liste des présentations (UPS-050).
 *
 * La coquille (`../layout.tsx`) a déjà vérifié la session et le droit
 * `upsell: read`. Ici : les droits d'écriture du rôle, pour ne montrer que les
 * gestes permis. Le serveur reste seul juge à chaque appel.
 */
import { PresentationsList } from '@/components/admin/upsell/PresentationsList';
import type { RbacAction } from '@/lib/admin-config/types';
import { requireUpsell } from '@/lib/upsell/admin/guard';

export const dynamic = 'force-dynamic';

const ROUTE = '/admin/upsell/presentations';

async function can(action: RbacAction): Promise<boolean> {
  try {
    await requireUpsell(action, ROUTE);
    return true;
  } catch {
    return false;
  }
}

export default async function AdminUpsellPresentationsPage() {
  const [write, publish, remove] = await Promise.all([can('write'), can('publish'), can('delete')]);
  return <PresentationsList rights={{ write, publish, delete: remove }} />;
}
