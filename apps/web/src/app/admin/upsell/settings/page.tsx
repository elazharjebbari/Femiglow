/**
 * /admin/upsell/settings — réglages de l'upsell (UPS-049).
 *
 * Garde côté serveur : session, puis `upsell: read` (sinon /admin). Voir
 * demande `read` ; modifier demande `publish` (BO-07), vérifié de nouveau par
 * la route à chaque écriture.
 */
import { redirect } from 'next/navigation';

import { SettingsForm } from '@/components/admin/upsell/SettingsForm';
import type { RbacAction } from '@/lib/admin-config/types';
import { requireAdmin } from '@/lib/auth/require-admin';
import { requireUpsell } from '@/lib/upsell/admin/guard';

export const dynamic = 'force-dynamic';

const ROUTE = '/admin/upsell/settings';

async function can(action: RbacAction): Promise<boolean> {
  try {
    await requireUpsell(action, ROUTE);
    return true;
  } catch {
    return false;
  }
}

export default async function AdminUpsellSettingsPage() {
  await requireAdmin(ROUTE);
  if (!(await can('read'))) redirect('/admin');
  return <SettingsForm canPublish={await can('publish')} />;
}
