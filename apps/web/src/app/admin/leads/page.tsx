import Link from 'next/link';
import { requireAdmin } from '@/lib/auth/require-admin';
import { AdminShell } from '@/components/admin/AdminShell';
import { ConversationQuickView } from '@/components/admin/chat/ConversationQuickView';
import { LeadSourceBadge } from '@/components/admin/leads/LeadSourceBadge';
import { LeadSourceSummary } from '@/components/admin/leads/LeadSourceSummary';
import { upsellText } from '@/components/admin/upsell/texts';
import { LEAD_UPSELL_FILTERS, listLeads, type LeadBasket, type LeadUpsellFilter } from '@/lib/db/queries/leads';
import { LEAD_SOURCE_CHANNEL_LABELS, LEAD_SOURCE_CHANNELS } from '@/lib/leads/lead-source';
import { leadsHref } from '@/lib/leads/leads-url';
import { leadFiltersSchema } from '@/lib/schemas/admin/lead-filters';

export const dynamic = 'force-dynamic';

export default async function AdminLeadsPage({
  searchParams,
}: {
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const session = await requireAdmin('/admin/leads');
  const parsed = leadFiltersSchema.safeParse(searchParams);
  const filters = parsed.success ? parsed.data : leadFiltersSchema.parse({});
  const { period, ...listFilters } = filters;
  // UPS-053 — filtre « Upsell » et filtre de bras (posé par un lien de l'atelier).
  const askedUpsell = readUpsellFilter(searchParams.upsell);
  const askedArm = readArmFilter(searchParams.arm);
  const { rows, total, page, pageSize, sourceStats, upsellVisible } = await listLeads({
    ...listFilters,
    ...(period === 'all' ? {} : { from: new Date(Date.now() - Number(period) * 86_400_000) }),
    ...(askedUpsell ? { upsell: askedUpsell } : {}),
    ...(askedArm ? { arm: askedArm } : {}),
  });
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  // CO-36 — service coupé et aucune donnée d'upsell en base : l'écran est celui
  // d'avant (ni colonne « Panier », ni filtre, ni paramètre d'upsell dans les
  // liens) ; `listLeads` a ignoré les deux filtres.
  const upsell = upsellVisible ? askedUpsell : undefined;
  const arm = upsellVisible ? askedArm : undefined;
  const query = upsellVisible ? { ...filters, upsell, arm } : { ...filters };
  const filtered = Boolean(filters.channel || filters.kind);

  return (
    <AdminShell adminEmail={session.email} active="leads">
      <header className="mb-6 flex items-baseline justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-stone-900">Leads</h1>
          <p className="mt-1 text-sm text-stone-600">
            {total} prospect{total === 1 ? '' : 's'}
            {filtered ? ` sur ${sourceStats.total}` : ' au total'}.
            {filtered ? (
              <>
                {' '}
                <Link
                  href={leadsHref(query, { channel: undefined, kind: undefined })}
                  className="text-stone-800 underline underline-offset-2"
                >
                  Retirer le filtre de source
                </Link>
              </>
            ) : null}
          </p>
        </div>
      </header>
      <LeadSourceSummary
        stats={sourceStats}
        query={query}
        channel={filters.channel}
        kind={filters.kind}
      />
      {arm ? (
        <p className="mb-3 text-sm" data-testid="leads-arm-filter">
          <span className="inline-flex items-center gap-2 rounded-full border border-stone-300 bg-white px-3 py-1 text-xs text-stone-700">
            {upsellText('upsell.leads.filtre.bras', { bras: arm })}
            <Link
              href={leadsHref(query, { arm: undefined })}
              aria-label="Retirer le filtre de bras"
              className="text-stone-500 underline-offset-2 hover:text-stone-900 hover:underline"
            >
              Retirer
            </Link>
          </span>
        </p>
      ) : null}
      <form className={`mb-6 grid gap-3 sm:grid-cols-3 ${upsellVisible ? 'lg:grid-cols-6' : 'lg:grid-cols-5'}`} role="search">
        {filters.kind ? <input type="hidden" name="kind" value={filters.kind} /> : null}
        {arm ? <input type="hidden" name="arm" value={arm} /> : null}
        <label className="block">
          <span className="block text-xs font-medium text-stone-600">Recherche</span>
          <input
            type="search"
            name="search"
            defaultValue={filters.search ?? ''}
            placeholder="téléphone, prénom, email, ville"
            className="mt-1 block w-full rounded-md border border-stone-300 px-3 py-2 text-sm"
          />
        </label>
        <label className="block">
          <span className="block text-xs font-medium text-stone-600">Statut</span>
          <select
            name="status"
            defaultValue={filters.status ?? ''}
            className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">— Tous —</option>
            <option value="new">Nouveau</option>
            <option value="contacted">Contacté</option>
            <option value="qualified">Qualifié</option>
            <option value="converted">Converti</option>
            <option value="lost">Perdu</option>
            <option value="archived">Archivé</option>
          </select>
        </label>
        <label className="block">
          <span className="block text-xs font-medium text-stone-600">Période</span>
          <select
            name="period"
            defaultValue={filters.period}
            className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm"
          >
            <option value="7">7 derniers jours</option>
            <option value="30">30 derniers jours</option>
            <option value="90">90 derniers jours</option>
            <option value="all">Tout</option>
          </select>
        </label>
        <label className="block">
          <span className="block text-xs font-medium text-stone-600">Canal</span>
          <select
            name="channel"
            defaultValue={filters.channel ?? ''}
            className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">— Tous —</option>
            {LEAD_SOURCE_CHANNELS.map((channel) => (
              <option key={channel} value={channel}>
                {LEAD_SOURCE_CHANNEL_LABELS[channel]}
              </option>
            ))}
          </select>
        </label>
        {upsellVisible ? (
          <label className="block">
            <span className="block text-xs font-medium text-stone-600">{upsellText('upsell.leads.filtre')}</span>
            <select
              name="upsell"
              defaultValue={upsell ?? ''}
              className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">{upsellText('upsell.leads.filtre.tous')}</option>
              <option value="with">{upsellText('upsell.leads.filtre.with')}</option>
              <option value="checked">{upsellText('upsell.leads.filtre.checked')}</option>
            </select>
          </label>
        ) : null}
        <label className="block">
          <span className="block text-xs font-medium text-stone-600">Tri</span>
          <select
            name="sort"
            defaultValue={filters.sort}
            className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm"
          >
            <option value="created_desc">Plus récents d'abord</option>
            <option value="created_asc">Plus anciens d'abord</option>
          </select>
        </label>
        <button
          type="submit"
          className={`self-end rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800 sm:col-span-3 sm:w-fit ${upsellVisible ? 'lg:col-span-6' : 'lg:col-span-5'}`}
        >
          Appliquer
        </button>
      </form>
      {rows.length === 0 ? (
        <p className="rounded-md border border-dashed border-stone-300 bg-white px-4 py-8 text-center text-sm text-stone-500">
          Aucun lead ne correspond aux filtres.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border border-stone-200 bg-white">
          <table className="min-w-full divide-y divide-stone-200 text-sm">
            <thead className="bg-stone-50">
              <tr>
                <Th>Identité</Th>
                <Th>Source</Th>
                <Th>Contact</Th>
                <Th>Ville</Th>
                {upsellVisible ? <Th>{upsellText('upsell.leads.col.panier')}</Th> : null}
                <Th>Parcours</Th>
                <Th>Webhook</Th>
                <Th>Statut</Th>
                <Th>Créé</Th>
                <Th aria-label="Actions" />
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {rows.map((l) => (
                <tr key={l.id} className="hover:bg-stone-50">
                  <Td>{l.name ?? '—'}</Td>
                  <Td>
                    <LeadSourceBadge source={l.leadSource} />
                  </Td>
                  <Td>
                    <div className="space-y-1">
                      <p>{l.email ?? l.phone ?? '—'}</p>
                      {l.email && l.phone ? (
                        <p className="text-xs text-stone-500">{l.phone}</p>
                      ) : null}
                    </div>
                  </Td>
                  <Td>
                    <div className="space-y-1">
                      <p>{l.city ?? '—'}</p>
                      {l.addressLine1 ? (
                        <p className="max-w-40 truncate text-xs text-stone-500" title={l.addressLine1}>
                          {l.addressLine1}
                        </p>
                      ) : null}
                    </div>
                  </Td>
                  {upsellVisible ? (
                    <Td>
                      <BasketCell basket={l.basket} />
                    </Td>
                  ) : null}
                  <Td>
                    <div className="space-y-1">
                      <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-700">
                        {labelForJourney(l.journeyStage)}
                      </span>
                      {typeof l.dataPct === 'number' ? (
                        <div className="h-1.5 w-24 overflow-hidden rounded-full bg-stone-100">
                          <div
                            className="h-full rounded-full bg-emerald-500"
                            style={{ width: `${l.dataPct}%` }}
                          />
                        </div>
                      ) : null}
                    </div>
                  </Td>
                  <Td>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${webhookBadgeClass(l.webhookSummary)}`}>
                      {labelForWebhook(l.webhookSummary)}
                    </span>
                  </Td>
                  <Td>
                    <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-600">
                      {l.status}
                    </span>
                    {l.source ? (
                      <span
                        title={l.source}
                        className={`ml-2 inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide ${sourceBadgeClass(l.source)}`}
                      >
                        {labelForSource(l.source)}
                      </span>
                    ) : null}
                  </Td>
                  <Td>{l.createdAt.toLocaleDateString('fr-FR')}</Td>
                  <Td>
                    <div className="inline-flex items-center gap-3">
                      {/* CHA-229 — Uniquement les vrais leads chat. Les leads
                          wizard ont aussi un session_id technique mais ne
                          doivent pas être affichés comme conversations. */}
                      {l.chatSessionId ? (
                        <ConversationQuickView
                          sessionId={l.chatSessionId}
                          triggerLabel="Conversation"
                          subtitle={l.name ?? l.phone ?? null}
                        />
                      ) : null}
                      <Link
                        href={`/admin/leads/${l.id}`}
                        className="text-stone-700 underline-offset-2 hover:underline"
                      >
                        Détail
                      </Link>
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <nav aria-label="Pagination" className="mt-4 flex items-center justify-between text-sm">
        <p className="text-stone-500">
          Page {page} / {pageCount}
        </p>
        <div className="flex items-center gap-2">
          {page > 1 ? (
            <Link
              href={leadsHref(query, { page: page - 1 })}
              rel="prev"
              className="rounded-md border border-stone-300 bg-white px-3 py-2 text-stone-800 hover:border-stone-500"
            >
              Précédent
            </Link>
          ) : null}
          {page < pageCount ? (
            <Link
              href={leadsHref(query, { page: page + 1 })}
              rel="next"
              className="rounded-md border border-stone-300 bg-white px-3 py-2 text-stone-800 hover:border-stone-500"
            >
              Suivant
            </Link>
          ) : null}
        </div>
      </nav>
    </AdminShell>
  );
}

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** `?upsell=with|checked` ; toute autre valeur (dont « — Tous — », vide) : pas de filtre. */
function readUpsellFilter(value: string | string[] | undefined): LeadUpsellFilter | undefined {
  const raw = firstParam(value);
  return LEAD_UPSELL_FILTERS.find((entry) => entry === raw);
}

/** `?arm=uar_…` : identifiant de bras, forme contrôlée (il est réaffiché et remis dans les liens). */
function readArmFilter(value: string | string[] | undefined): string | undefined {
  const raw = firstParam(value)?.trim();
  return raw && /^uar_[A-Za-z0-9_-]{1,64}$/u.test(raw) ? raw : undefined;
}

/** Montant en unités : « 158 », « 158,50 ». */
function formatAmount(cents: number): string {
  return (cents / 100).toLocaleString('fr-FR', { minimumFractionDigits: cents % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 });
}

/**
 * Colonne « Panier » : montant hors livraison, et une pastille quand le 2e kit
 * est commandé (pleine) ou seulement coché (contour). La pastille porte un mot,
 * pas seulement une couleur. Sans panier : « — ».
 */
function BasketCell({ basket }: { basket: LeadBasket | null }) {
  if (!basket) return <span className="text-stone-400">—</span>;
  const upsell = basket.upsell;
  const other = upsell?.offer?.type === 'other_product';
  const label = !upsell
    ? null
    : upsell.state === 'checked' && !other
      ? upsellText('upsell.leads.pastille.duo_coche')
      : other
        ? upsellText('upsell.leads.pastille.autre')
        : upsellText('upsell.leads.pastille.duo');
  const title = upsell
    ? [`+${formatAmount(upsell.upsellCents)} ${basket.currency}`, upsell.offer?.name ?? upsell.offer?.id].filter(Boolean).join(' · ')
    : undefined;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="whitespace-nowrap tabular-nums">
        {formatAmount(basket.netCents)} {basket.currency}
      </span>
      {upsell && label ? (
        <span
          title={title}
          data-testid={`lead-upsell-${upsell.state}`}
          className={
            upsell.state === 'ordered'
              ? 'rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800'
              : 'rounded-full border border-stone-300 px-2 py-0.5 text-xs text-stone-700'
          }
        >
          {label}
        </span>
      ) : null}
    </div>
  );
}

function labelForSource(source: string): string {
  if (source.startsWith('chat:')) return 'chat';
  if (source.startsWith('wizard')) return 'wizard';
  return source;
}

function sourceBadgeClass(source: string): string {
  if (source.startsWith('chat:')) return 'bg-emerald-50 text-emerald-700';
  if (source.startsWith('wizard')) return 'bg-sky-50 text-sky-700';
  return 'bg-stone-100 text-stone-600';
}

function Th({ children }: { children?: React.ReactNode }) {
  return (
    <th
      scope="col"
      className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wide text-stone-500"
    >
      {children}
    </th>
  );
}

function Td({ children }: { children?: React.ReactNode }) {
  return <td className="px-4 py-3 align-top text-stone-800">{children}</td>;
}

function labelForJourney(stage?: string | null): string {
  switch (stage) {
    case 'lead':
      return 'Lead';
    case 'address':
      return 'Adresse';
    case 'payment':
      return 'Paiement';
    case 'purchased':
      return 'Achat';
    case 'abandoned_step1':
      return 'Abandon step 1';
    default:
      return '—';
  }
}

function labelForWebhook(status?: string | null): string {
  switch (status) {
    case 'step2_sent':
      return 'step2 envoyé';
    case 'step1_abandoned_sent':
      return 'abandon envoyé';
    case 'sent':
      return 'envoyé';
    case 'failed':
      return 'échec';
    case 'disabled':
      return 'désactivé';
    case 'skipped':
      return 'ignoré';
    case 'pending':
      return 'pending';
    default:
      return '—';
  }
}

function webhookBadgeClass(status?: string | null): string {
  if (status === 'failed') return 'bg-rose-100 text-rose-800';
  if (status === 'sent' || status === 'step2_sent' || status === 'step1_abandoned_sent') {
    return 'bg-emerald-100 text-emerald-800';
  }
  if (status === 'disabled' || status === 'skipped') return 'bg-amber-100 text-amber-800';
  return 'bg-stone-100 text-stone-600';
}
