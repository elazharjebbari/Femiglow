/**
 * /admin/upsell/presentations/[id] — éditeur de présentation avec aperçu (UPS-050).
 *
 * La coquille (`../../layout.tsx`) a déjà vérifié la session et le droit
 * `upsell: read`. Ici : les droits du rôle, lus sans journal (`canUpsell`, CO-33). Sans `publish`, le bouton
 * « Publier » est désactivé et dit pourquoi ; le serveur refuse de toute façon.
 */
import { PresentationEditor } from '@/components/admin/upsell/PresentationEditor';
import { canUpsell } from '@/lib/upsell/admin/guard';

export const dynamic = 'force-dynamic';

export default async function AdminUpsellPresentationEditorPage({ params }: { params: { id: string } }) {
  const [write, publish, remove] = await Promise.all([canUpsell('write'), canUpsell('publish'), canUpsell('delete')]);
  return <PresentationEditor presentationId={params.id} rights={{ write, publish, delete: remove }} />;
}
