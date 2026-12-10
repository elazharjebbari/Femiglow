import Link from 'next/link';
import type { ReactNode } from 'react';

import { upsellText } from '@/components/admin/upsell/texts';

/**
 * Entrée « Upsell » du menu (05-back-office/navigation.md §1).
 *
 * Elle n'est PAS dans `NAV` : elle ne s'affiche qu'aux rôles qui ont
 * `upsell: read`. Deux façons de le savoir :
 *   - la page le dit (`upsellNav`), comme la coquille de l'atelier ;
 *   - sinon la coquille lit elle-même le rôle et la matrice enregistrée, côté
 *     serveur. En cas d'échec de cette lecture : pas d'entrée, aucune erreur —
 *     le menu ne doit jamais casser l'admin (interface-proactive.md §6).
 */
export interface AdminShellUpsellNav {
  /** Le rôle a `upsell: read`. */
  visible: boolean;
  /** Au moins une alerte A-UPS-* ouverte : point ambre. */
  alert?: boolean;
}

interface AdminShellProps {
  adminEmail: string;
  active:
    | 'dashboard'
    | 'leads'
    | 'webhooks'
    | 'media'
    | 'stories'
    | 'tracking'
    | 'analytics'
    | 'components'
    | 'i18n'
    | 'settings'
    | 'audit'
    | 'seo'
    | 'products'
    | 'coupons'
    | 'content-studio'
    | 'chat'
    | 'rituals'
    | 'legal'
    | 'emails'
    | 'upsell';
  /** Absent : la coquille lit le droit elle-même (rendu serveur seulement). */
  upsellNav?: AdminShellUpsellNav;
  children: ReactNode;
}

const NAV: Array<{ href: string; key: AdminShellProps['active']; label: string }> = [
  { href: '/admin', key: 'dashboard', label: 'Tableau de bord' },
  { href: '/admin/leads', key: 'leads', label: 'Leads' },
  { href: '/admin/rituals/queue', key: 'rituals', label: 'Rituels partagés' },
  { href: '/admin/media', key: 'media', label: 'Médias' },
  { href: '/admin/stories', key: 'stories', label: 'Stories' },
  { href: '/admin/components', key: 'components', label: 'Composants' },
  { href: '/admin/i18n', key: 'i18n', label: 'Traductions / i18n' },
  { href: '/admin/seo', key: 'seo', label: 'SEO' },
  { href: '/admin/legal', key: 'legal', label: 'Pages légales' },
  { href: '/admin/products', key: 'products', label: 'Produits' },
  { href: '/admin/content-studio', key: 'content-studio', label: 'Studio contenu' },
  { href: '/admin/chat', key: 'chat', label: 'Chat' },
  { href: '/admin/emails', key: 'emails', label: 'Emails' },
  { href: '/admin/webhooks', key: 'webhooks', label: 'Webhooks' },
  { href: '/admin/tracking', key: 'tracking', label: 'Tracking' },
  { href: '/admin/analytics', key: 'analytics', label: 'Analytics' },
  { href: '/admin/coupons', key: 'coupons', label: 'Coupons' },
  { href: '/admin/audit', key: 'audit', label: 'Audit' },
  { href: '/admin/settings', key: 'settings', label: 'Réglages' },
];

/** L'entrée « Upsell » se place juste après celle-ci, avant « Audit ». */
const UPSELL_NAV_AFTER: AdminShellProps['active'] = 'coupons';
const UPSELL_NAV_HREF = '/admin/upsell';
/** Durée de garde du compte des alertes lu pour la pastille. */
const UPSELL_NAV_ALERT_CACHE_SECONDS = 60;

function UpsellNavEntry({ isActive, alert }: { isActive: boolean; alert: boolean }) {
  return (
    <li>
      <Link
        href={UPSELL_NAV_HREF}
        data-testid="admin-nav-upsell"
        className={`flex items-center justify-between gap-2 rounded-md px-3 py-2 text-sm transition ${
          isActive ? 'bg-stone-900 text-white' : 'text-stone-700 hover:bg-stone-100'
        }`}
        aria-current={isActive ? 'page' : undefined}
      >
        <span>{upsellText('upsell.commun.menu')}</span>
        {alert ? (
          <span data-testid="admin-nav-upsell-alert" className="inline-flex items-center">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-amber-500" />
            <span className="sr-only">{upsellText('upsell.vue.alertes')}</span>
          </span>
        ) : null}
      </Link>
    </li>
  );
}

/** Le rôle de la session a-t-il `upsell: read` dans la matrice enregistrée ? Jamais d'exception. */
async function readUpsellNavRight(): Promise<boolean> {
  try {
    const [{ getAdminSession }, { getAdminRole }, { getSection }] = await Promise.all([
      import('@/lib/auth/require-admin'),
      import('@/lib/legal/permissions'),
      import('@/lib/admin-config/resolve'),
    ]);
    const session = await getAdminSession();
    if (!session) return false;
    const role = await getAdminRole(session.adminId);
    if (role === 'superadmin') return true;
    const { payload } = await getSection('rbac');
    const actions: unknown = payload.matrix[role]?.upsell;
    return Array.isArray(actions) && actions.includes('read');
  } catch {
    return false;
  }
}

/**
 * Lecture légère pour la pastille : les alertes que le journal des décisions
 * suffit à ouvrir (bras mis en pause, gagnant déclaré, répartition anormale,
 * rappel de livraison). Gardée 60 s. Jamais d'exception.
 */
async function readUpsellNavAlert(): Promise<boolean> {
  try {
    const [{ unstable_cache }, { upsellExperimentsRepo }, { upsellDecisionLogRepo }, { computeUpsellAlerts }] = await Promise.all([
      import('next/cache'),
      import('@/lib/upsell/db/repos/experiments'),
      import('@/lib/upsell/db/repos/decision-log'),
      import('@/lib/upsell/admin/alerts'),
    ]);
    const cached = unstable_cache(
      async (): Promise<boolean> => {
        const rows = [...(await upsellExperimentsRepo.list({ status: 'running' })), ...(await upsellExperimentsRepo.list({ status: 'completed' })).slice(0, 3)];
        const experiments = [];
        for (const row of rows) {
          const found = await upsellExperimentsRepo.getById(row.id);
          if (!found) continue;
          const log = await upsellDecisionLogRepo.list(row.id, { limit: 100 });
          experiments.push({
            id: found.experiment.id,
            name: found.experiment.name,
            status: found.experiment.status,
            autoSwitch: found.experiment.autoSwitch,
            minDays: found.experiment.minDays,
            minPerArm: found.experiment.minPerArm,
            startedAt: found.experiment.startedAt,
            winnerArmId: found.experiment.winnerArmId,
            arms: found.arms.map((arm) => ({ armId: arm.id, key: arm.key, isControl: arm.isControl, status: arm.status, weightBp: arm.weightBp, n: 0, orders: 0 })),
            log: log.map((line) => ({ at: line.at, kind: line.kind, detail: line.detail, actor: line.actor })),
          });
        }
        return computeUpsellAlerts({ experiments }, new Date()).length > 0;
      },
      ['upsell-nav-alert'],
      { revalidate: UPSELL_NAV_ALERT_CACHE_SECONDS },
    );
    return await cached();
  } catch {
    return false;
  }
}

/** Composant serveur asynchrone : ne se rend que sur le serveur (voir `AdminShell`). */
async function UpsellNavAuto({ isActive }: { isActive: boolean }) {
  if (!(await readUpsellNavRight())) return null;
  return <UpsellNavEntry isActive={isActive} alert={await readUpsellNavAlert()} />;
}

/**
 * Un composant asynchrone n'existe que dans le rendu serveur de Next. Dans un
 * navigateur (ou jsdom, pour les tests de rendu), la lecture automatique est
 * sautée : l'entrée n'apparaît alors que si la page passe `upsellNav`.
 */
const canRenderServerNav = (): boolean => typeof window === 'undefined';

export function AdminShell({ adminEmail, active, upsellNav, children }: AdminShellProps) {
  const upsellActive = active === 'upsell';
  const upsellEntry =
    upsellNav !== undefined ? (
      upsellNav.visible ? (
        <UpsellNavEntry key="upsell" isActive={upsellActive} alert={upsellNav.alert === true} />
      ) : null
    ) : canRenderServerNav() ? (
      <UpsellNavAuto key="upsell" isActive={upsellActive} />
    ) : null;

  return (
    <div className="flex min-h-screen flex-col bg-stone-50 lg:flex-row">
      <aside className="border-b border-stone-200 bg-white px-6 py-4 lg:w-60 lg:border-b-0 lg:border-r">
        <div className="flex items-center justify-between lg:block">
          <p className="text-sm font-semibold tracking-tight text-stone-900">
            FemiGlow Admin
          </p>
          <p className="text-xs text-stone-500 lg:mt-1">{adminEmail}</p>
        </div>
        <nav aria-label="Navigation principale" className="mt-4 lg:mt-8">
          <ul className="flex gap-2 lg:flex-col lg:gap-1">
            {NAV.flatMap((item) => {
              const isActive = item.key === active;
              return [
                <li key={item.key}>
                  <Link
                    href={item.href}
                    data-testid={`admin-nav-${item.key}`}
                    className={`block rounded-md px-3 py-2 text-sm transition ${
                      isActive
                        ? 'bg-stone-900 text-white'
                        : 'text-stone-700 hover:bg-stone-100'
                    }`}
                    aria-current={isActive ? 'page' : undefined}
                  >
                    {item.label}
                  </Link>
                </li>,
                item.key === UPSELL_NAV_AFTER ? upsellEntry : null,
              ];
            })}
          </ul>
        </nav>
        <form action="/api/admin/logout" method="post" className="mt-6 hidden lg:block">
          <button
            type="submit"
            className="text-xs text-stone-500 underline-offset-2 hover:text-stone-900 hover:underline"
          >
            Se déconnecter
          </button>
        </form>
      </aside>
      {/* min-w-0 + overflow-x-hidden : sans ça, un enfant à contenu
          large (pre JSON, table dense…) empêche le flex item `main` de
          rétrécir sous viewport, ce qui crée du scroll horizontal au
          niveau de la page. Les conteneurs internes qui *veulent*
          défiler horizontalement (ex. <pre overflow-auto>) le font
          dans leur propre boîte sans déborder. */}
      <main className="min-w-0 flex-1 overflow-x-hidden px-6 py-8 lg:px-10">{children}</main>
    </div>
  );
}
