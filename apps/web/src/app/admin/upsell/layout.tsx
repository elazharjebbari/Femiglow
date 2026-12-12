/**
 * /admin/upsell — coquille de l'atelier (UPS-048).
 *
 * Garde côté serveur : session, puis droit `upsell: read` ; sans lui, renvoi
 * vers /admin (05-back-office/navigation.md §1). `AdminShell` actif sur
 * « Upsell », barre d'onglets au-dessus de chaque page.
 */
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';

import { AdminShell } from '@/components/admin/AdminShell';
import { UpsellTabs } from '@/components/admin/upsell/UpsellTabs';
import { requireAdmin } from '@/lib/auth/require-admin';
import type { RbacAction } from '@/lib/admin-config/types';
import { canUpsell, requireUpsell } from '@/lib/upsell/admin/guard';
import { upsellExperimentsRepo } from '@/lib/upsell/db/repos/experiments';

export const dynamic = 'force-dynamic';

const ROUTE = '/admin/upsell';

/**
 * Garde d'entrée de la page : `requireUpsell` journalise le refus. Ce que la
 * page affiche ou grise se lit par `canUpsell`, sans journal (CO-33).
 */
async function mayEnter(action: RbacAction): Promise<boolean> {
  try {
    await requireUpsell(action, ROUTE);
    return true;
  } catch {
    return false;
  }
}

/** Une expérience a-t-elle déjà été lancée ? Lecture impossible : on ne met pas l'assistant en avant. */
async function everLaunched(): Promise<boolean> {
  try {
    const rows = await upsellExperimentsRepo.list();
    return rows.some((row) => row.status !== 'draft');
  } catch {
    return true;
  }
}

export default async function AdminUpsellLayout({ children }: { children: ReactNode }) {
  const session = await requireAdmin(ROUTE);
  if (!(await mayEnter('read'))) redirect('/admin');
  const [canWrite, launched] = await Promise.all([canUpsell('write'), everLaunched()]);

  return (
    <AdminShell adminEmail={session.email} active="upsell">
      <div className="space-y-6">
        <UpsellTabs canWrite={canWrite} highlightSetup={!launched} />
        {children}
      </div>
    </AdminShell>
  );
}
