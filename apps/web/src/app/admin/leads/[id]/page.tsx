import { notFound } from 'next/navigation';
import { requireAdmin } from '@/lib/auth/require-admin';
import { AdminShell } from '@/components/admin/AdminShell';
import { LeadSourceBadge } from '@/components/admin/leads/LeadSourceBadge';
import { UPSELL_ADMIN_TEXTS, upsellText, type UpsellTextKey } from '@/components/admin/upsell/texts';
import { getLeadById, nextValidStatuses, sourceOf, type LeadUpsellDetail } from '@/lib/db/queries/leads';
import { canUpsell } from '@/lib/upsell/admin/guard';
import { listLeadEvents } from '@/lib/db/queries/lead-events';
import { LeadStatusMenu } from '@/components/admin/LeadStatusMenu';
import { LeadNoteForm } from '@/components/admin/LeadNoteForm';

export const dynamic = 'force-dynamic';

export default async function AdminLeadDetailPage({ params }: { params: { id: string } }) {
  const session = await requireAdmin(`/admin/leads/${params.id}`);
  const data = await getLeadById(params.id);
  if (!data) notFound();
  const events = await listLeadEvents(params.id);
  const transitions = nextValidStatuses(data.lead.status);
  // UPS-053 — l'upsell de la fiche ; nul sans trace d'upsell (écran d'avant).
  const upsell = data.upsell;
  const orderUpsell = upsell?.order && upsell.order.upsellCents > 0 ? upsell.order : null;
  // Les liens vers l'atelier ne s'affichent qu'avec le droit upsell:read, lu
  // sans journal (CO-33) : un rôle sans ce droit ne fait rien d'interdit ici.
  const workshop = upsell ? await canReadUpsell() : false;

  return (
    <AdminShell adminEmail={session.email} active="leads">
      <nav aria-label="Fil d'Ariane" className="mb-4 text-xs text-stone-500">
        <a href="/admin/leads" className="underline-offset-2 hover:underline">
          Leads
        </a>{' '}
        / <span className="text-stone-700">{data.lead.email ?? data.lead.phone ?? data.lead.id}</span>
      </nav>
      <header className="mb-6 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
            {data.lead.name ?? data.lead.email ?? data.lead.phone ?? '—'}
          </h1>
          {data.lead.email ? (
            <p className="mt-1 text-sm text-stone-600">{data.lead.email}</p>
          ) : null}
          {data.lead.phone ? (
            <p className="text-sm text-stone-600">{data.lead.phone}</p>
          ) : null}
          {data.lead.source ? (
            <p className="mt-1 text-xs text-stone-500">
              Source : <span className="font-mono">{data.lead.source}</span>
            </p>
          ) : null}
        </div>
        {/* Pour une row chat_lead (chat ou wizard), le statut est dérivé
            de chat_lead.outcome ; on désactive le menu de transition
            jusqu'à la mise en place de la passerelle d'écriture admin. */}
        {data.lead.id.startsWith('cl_') ? (
          <span className="rounded-full bg-stone-100 px-3 py-1 text-xs font-medium text-stone-600">
            statut : {data.lead.status} ({labelForSource(data.lead.source)})
          </span>
        ) : (
          <LeadStatusMenu
            leadId={data.lead.id}
            current={data.lead.status}
            options={transitions}
          />
        )}
      </header>
      <section aria-label="Source du lead" className="mb-8 rounded-md border border-stone-200 bg-white p-4">
        <h2 className="text-sm font-medium uppercase tracking-wide text-stone-500">Source</h2>
        <div className="mt-3 grid gap-4 text-sm sm:grid-cols-[auto_1fr]">
          <LeadSourceBadge source={sourceOf(data.lead)} />
          <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[max-content_1fr]">
            {[
              ['Site d’origine', data.lead.referrer],
              ['Clic Google', data.lead.gclid ? 'Enregistré' : null],
              ...Object.entries(data.lead.utm ?? {}),
            ]
              .filter((entry): entry is [string, string] => Boolean(entry[1]))
              .map(([label, value]) => (
                <div key={label} className="contents">
                  <dt className="text-stone-500">{label}</dt>
                  <dd className="break-all text-stone-800">{value}</dd>
                </div>
              ))}
          </dl>
        </div>
      </section>
      <section aria-label="Parcours lead" className="mb-8 rounded-md border border-stone-200 bg-white p-4">
        <h2 className="text-sm font-medium uppercase tracking-wide text-stone-500">Parcours</h2>
        <div className="mt-3 grid gap-3 text-sm sm:grid-cols-4">
          <div>
            <p className="text-xs uppercase tracking-wide text-stone-500">Étape</p>
            <p className="mt-1 font-medium text-stone-900">{labelForJourney(data.lead.journeyStage)}</p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-stone-500">Données</p>
            <p className="mt-1 font-medium text-stone-900">
              {typeof data.lead.dataPct === 'number' ? `${data.lead.dataPct}%` : '—'}
            </p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-stone-500">Webhook</p>
            <p className="mt-1 font-medium text-stone-900">{labelForWebhook(data.lead.webhookSummary)}</p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-stone-500">Ville</p>
            <p className="mt-1 font-medium text-stone-900">{data.lead.city ?? '—'}</p>
          </div>
        </div>
        {data.lead.addressLine1 || data.lead.addressLine2 ? (
          <div className="mt-4 border-t border-stone-100 pt-3 text-sm">
            <p className="text-xs uppercase tracking-wide text-stone-500">Adresse</p>
            <p className="mt-1 text-stone-800">
              {[data.lead.addressLine1, data.lead.addressLine2, data.lead.country]
                .filter(Boolean)
                .join(', ')}
            </p>
          </div>
        ) : null}
      </section>
      <section aria-label="Commande" className="mb-8 rounded-md border border-stone-200 bg-white p-4">
        <h2 className="text-sm font-medium uppercase tracking-wide text-stone-500">Commande</h2>
        {data.order ? (
          <div className="mt-3 space-y-2 text-sm">
            <p className="text-stone-700">
              Total :{' '}
              <span className="font-medium tabular-nums">
                {(data.order.totalCents / 100).toFixed(2)} {data.order.currency}
              </span>
              {orderUpsell ? (
                <span className="ml-4 text-stone-600" data-testid="lead-order-upsell-summary">
                  {upsellText('upsell.leads.fiche.dont', {
                    montant: `${(orderUpsell.upsellCents / 100).toFixed(2)} ${data.order.currency}`,
                  })}
                  {' · '}
                  {upsellText('upsell.leads.fiche.unites', { n: orderUpsell.units })}
                </span>
              ) : null}
            </p>
            <ul className="divide-y divide-stone-100">
              {data.items.map((it) => {
                // CO-36 — fiche sans trace d'upsell : la ligne d'avant, nœud pour nœud.
                if (!upsell) {
                  return (
                    <li key={it.id} className="flex justify-between py-2">
                      <span>
                        {it.name} ×{it.quantity}
                      </span>
                      <span className="tabular-nums text-stone-600">
                        {((it.unitPriceCents * it.quantity) / 100).toFixed(2)}
                      </span>
                    </li>
                  );
                }
                const line = upsell.order?.lines[it.id];
                const isUpsell = line?.kind === 'upsell';
                const compareAt = isUpsell ? line.compareAtUnitPriceCents : null;
                return (
                  <li key={it.id} className="py-2" data-testid={isUpsell ? 'lead-order-upsell-line' : undefined}>
                    <div className="flex justify-between gap-3">
                      <span>
                        {it.name} ×{it.quantity}
                        {isUpsell ? (
                          <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800">
                            {upsellText('upsell.leads.pastille.upsell')}
                          </span>
                        ) : null}
                      </span>
                      <span className="tabular-nums text-stone-600">
                        {((it.unitPriceCents * it.quantity) / 100).toFixed(2)}
                        {compareAt !== null && compareAt > it.unitPriceCents ? (
                          <s className="ml-2 text-stone-400">
                            <span className="sr-only">au lieu de </span>
                            {((compareAt * it.quantity) / 100).toFixed(2)}
                          </s>
                        ) : null}
                      </span>
                    </div>
                    {isUpsell && upsell ? (
                      <p className="mt-1 pl-4 text-xs text-stone-500">
                        <UpsellOrigin upsell={upsell} offer={line.offer} links={workshop} />
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {orderUpsell ? (
              <div className="rounded-md border border-stone-200 bg-stone-50 px-3 py-2" data-testid="lead-order-upsell-call">
                <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
                  {upsellText('upsell.leads.fiche.appel.titre')}
                </p>
                <p className="mt-1 text-stone-700">
                  {upsellText('upsell.leads.fiche.appel', {
                    n: orderUpsell.units,
                    total: formatUnits(orderUpsell.netCents),
                  })}
                </p>
              </div>
            ) : null}
          </div>
        ) : (
          <>
            <p className="mt-2 text-sm text-stone-500">Aucune commande liée.</p>
            {upsell?.state ? <AbandonUpsell upsell={upsell} /> : null}
          </>
        )}
      </section>
      <section aria-label="Historique" className="mb-8">
        <h2 className="text-sm font-medium uppercase tracking-wide text-stone-500">Historique</h2>
        {events.length === 0 ? (
          <p className="mt-2 text-sm text-stone-500">Aucun événement enregistré.</p>
        ) : (
          <ol className="mt-3 space-y-3">
            {events.map((ev) => (
              <li
                key={ev.id}
                className="rounded-md border border-stone-200 bg-white px-4 py-3 text-sm"
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium text-stone-800">{labelForEventType(ev.type)}</span>
                  <time className="text-xs text-stone-500" dateTime={ev.createdAt.toISOString()}>
                    {ev.createdAt.toLocaleString('fr-FR')}
                  </time>
                </div>
                {ev.payload && Object.keys(ev.payload).length > 0 ? (
                  <pre className="mt-2 overflow-x-auto rounded bg-stone-50 px-3 py-2 text-xs text-stone-700">
                    {JSON.stringify(ev.payload, null, 2)}
                  </pre>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </section>
      <section aria-label="Ajouter une note">
        <h2 className="text-sm font-medium uppercase tracking-wide text-stone-500">
          Ajouter une note
        </h2>
        <LeadNoteForm leadId={data.lead.id} />
      </section>
    </AdminShell>
  );
}

/** Le rôle a-t-il `upsell: read` ? Jamais d'exception : sans le droit, pas de lien, la fiche reste lisible. */
async function canReadUpsell(): Promise<boolean> {
  try {
    return await canUpsell('read');
  } catch {
    return false;
  }
}

/** « 158 » ou « 158,50 » : montant en unités, pour une phrase qui écrit déjà la devise. */
function formatUnits(cents: number): string {
  return (cents / 100).toLocaleString('fr-FR', { minimumFractionDigits: cents % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 });
}

/** « a — Maman ou sœur » ; bras introuvable (supprimé) : son identifiant. */
function armName(arm: LeadUpsellDetail['arm']): string {
  if (!arm) return '—';
  if (arm.key === null) return arm.id;
  return arm.label && arm.label !== arm.key ? `${arm.key} — ${arm.label}` : arm.key;
}

/** Un texte de l'atelier dont les variables sont des nœuds (liens). */
function textWithNodes(key: UpsellTextKey, nodes: Record<string, React.ReactNode>): React.ReactNode[] {
  const template: string = UPSELL_ADMIN_TEXTS[key];
  return template.split(/(\{[a-z_]+\})/u).map((part, index) => {
    const name = /^\{([a-z_]+)\}$/u.exec(part)?.[1];
    return <span key={index}>{name && name in nodes ? nodes[name] : part}</span>;
  });
}

/**
 * « Offre : Duo maman · Bras a — Maman ou sœur · Expérience : Premier test duo ».
 * Un nom introuvable est remplacé par l'identifiant, sans lien. Les liens vers
 * l'atelier ne sont posés qu'avec le droit `upsell: read`.
 */
function UpsellOrigin({
  upsell,
  offer,
  links,
}: {
  upsell: LeadUpsellDetail;
  offer: { id: string; name: string | null } | null;
  links: boolean;
}) {
  const linked = (label: string, href: string | null) =>
    links && href ? (
      <a href={href} className="text-stone-700 underline underline-offset-2">
        {label}
      </a>
    ) : (
      <span className="text-stone-700">{label}</span>
    );
  const experimentHref = upsell.experiment?.name ? `/admin/upsell/experiments/${upsell.experiment.id}` : null;
  return (
    <span data-testid="lead-upsell-origin">
      {textWithNodes('upsell.leads.fiche.origine', {
        offre: offer ? linked(offer.name ?? offer.id, offer.name ? `/admin/upsell/offers/${offer.id}` : null) : '—',
        bras: linked(armName(upsell.arm), upsell.arm?.key ? experimentHref : null),
        experience: upsell.experiment ? linked(upsell.experiment.name ?? upsell.experiment.id, experimentHref) : '—',
      })}
    </span>
  );
}

/** Fiche sans commande : ce que la cliente a vu et fait de l'encadré (`chat_lead.upsell_state`). */
function AbandonUpsell({ upsell }: { upsell: LeadUpsellDetail }) {
  const state = upsell.state;
  if (!state) return null;
  const bras = armName(upsell.arm);
  let text: string | null = null;
  if (upsell.arm?.isControl) text = upsellText('upsell.leads.fiche.temoin');
  else if (state.selected) {
    text = upsellText('upsell.leads.fiche.abandon.coche', { total: upsell.cartNetCents === null ? '—' : formatUnits(upsell.cartNetCents), bras });
  } else if (state.exposed) text = upsellText('upsell.leads.fiche.abandon.vu', { bras });
  if (!text) return null;
  return (
    <div className="mt-3 border-t border-stone-100 pt-3 text-sm" data-testid="lead-abandon-upsell">
      <p className="text-xs uppercase tracking-wide text-stone-500">{upsellText('upsell.leads.pastille.upsell')}</p>
      <p className="mt-1 text-stone-800">{text}</p>
    </div>
  );
}

function labelForSource(source?: string | null): string {
  if (!source) return 'source inconnue';
  if (source.startsWith('chat:')) return 'chat';
  if (source.startsWith('wizard')) return 'wizard checkout';
  return source;
}

function labelForJourney(stage?: string | null): string {
  switch (stage) {
    case 'lead':
      return 'Lead capturé';
    case 'address':
      return 'Adresse complétée';
    case 'payment':
      return 'Paiement sélectionné';
    case 'purchased':
      return 'Achat finalisé';
    case 'abandoned_step1':
      return 'Abandon step 1 envoyé';
    default:
      return '—';
  }
}

function labelForWebhook(status?: string | null): string {
  switch (status) {
    case 'step2_sent':
      return 'lead.step2_completed envoyé';
    case 'step1_abandoned_sent':
      return 'lead.step1_abandoned envoyé';
    case 'sent':
      return 'chat_lead.created envoyé';
    case 'failed':
      return 'Échec webhook';
    case 'disabled':
      return 'Webhook désactivé';
    case 'skipped':
      return 'Webhook ignoré';
    case 'pending':
      return 'En attente';
    default:
      return '—';
  }
}

function labelForEventType(type: string): string {
  switch (type) {
    case 'created':
      return 'Lead créé';
    case 'status_changed':
      return 'Statut modifié';
    case 'note_added':
      return 'Note ajoutée';
    case 'order_linked':
      return 'Commande liée';
    case 'webhook_dispatched':
      return 'Webhook envoyé';
    default:
      return type;
  }
}
