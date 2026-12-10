/**
 * /admin/upsell/presentations — liste des présentations (UPS-050).
 *
 * La coquille (`../layout.tsx`) a déjà vérifié la session et le droit
 * `upsell: read`. Ici : les droits d'écriture du rôle, lus sans journal
 * (`canUpsell`, CO-33), pour ne montrer que les gestes permis. Le serveur reste
 * seul juge à chaque appel.
 */
import { PresentationsList } from '@/components/admin/upsell/PresentationsList';
import { canUpsell } from '@/lib/upsell/admin/guard';

export const dynamic = 'force-dynamic';

export default async function AdminUpsellPresentationsPage() {
  const [write, publish, remove] = await Promise.all([canUpsell('write'), canUpsell('publish'), canUpsell('delete')]);
  return <PresentationsList rights={{ write, publish, delete: remove }} />;
}
