/**
 * /admin/upsell/experiments — liste des expériences (UPS-051).
 *
 * Garde côté serveur : session, puis `upsell: read` (sinon /admin). La coquille
 * de l'atelier (onglets) vient de `layout.tsx`. La page ne modifie rien.
 */
import { redirect } from 'next/navigation';

import { ExperimentsList } from '@/components/admin/upsell/ExperimentsList';
import type { RbacAction } from '@/lib/admin-config/types';
import { requireAdmin } from '@/lib/auth/require-admin';
import { requireUpsell } from '@/lib/upsell/admin/guard';

export const dynamic = 'force-dynamic';

const ROUTE = '/admin/upsell/experiments';

async function can(action: RbacAction): Promise<boolean> {
  try {
    await requireUpsell(action, ROUTE);
    return true;
  } catch {
    return false;
  }
}

export default async function AdminUpsellExperimentsPage() {
  await requireAdmin(ROUTE);
  if (!(await can('read'))) redirect('/admin');
  return <ExperimentsList canWrite={await can('write')} />;
}
