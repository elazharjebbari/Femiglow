/**
 * /admin/upsell/presentations/[id] — éditeur de présentation avec aperçu (UPS-050).
 *
 * La coquille (`../../layout.tsx`) a déjà vérifié la session et le droit
 * `upsell: read`. Ici : les droits du rôle. Sans `publish`, le bouton
 * « Publier » est désactivé et dit pourquoi ; le serveur refuse de toute façon.
 */
import { PresentationEditor } from '@/components/admin/upsell/PresentationEditor';
import type { RbacAction } from '@/lib/admin-config/types';
import { requireUpsell } from '@/lib/upsell/admin/guard';

export const dynamic = 'force-dynamic';

const ROUTE = '/admin/upsell/presentations/[id]';

async function can(action: RbacAction): Promise<boolean> {
  try {
    await requireUpsell(action, ROUTE);
    return true;
  } catch {
    return false;
  }
}

export default async function AdminUpsellPresentationEditorPage({ params }: { params: { id: string } }) {
  const [write, publish, remove] = await Promise.all([can('write'), can('publish'), can('delete')]);
  return <PresentationEditor presentationId={params.id} rights={{ write, publish, delete: remove }} />;
}
