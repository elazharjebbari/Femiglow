/**
 * Liste des présentations de l'upsell (UPS-050).
 * docs/upsell-duo/05-back-office/ecrans/presentations-liste.md.
 *
 * « Comment c'est montré » : chaque présentation avec une vignette de son
 * rendu (le vrai gabarit), sa version, sa conformité (`content-lint` exécuté à
 * l'affichage) et l'endroit où elle sert. Les versions d'une même présentation
 * (même offre, même nom) sont regroupées : la ligne montre la dernière.
 *
 * Les filtres vivent dans l'URL (`offer`, `status`, `template`). Le serveur
 * décide des droits ; l'écran ne montre que les gestes que le rôle permet.
 */
'use client';

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';

import { UPSELL_REQUIRED_BLOCKS } from '@/lib/upsell/content';
import { lintPresentation } from '@/lib/upsell/content-lint';
import {
  UPSELL_CONTENT_LOCALES,
  UPSELL_ERROR_CODES,
  UPSELL_PRESENTATION_STATUSES,
  UPSELL_TEMPLATES,
  type UpsellContentLocale,
  type UpsellPresentationStatus,
  type UpsellTemplate,
} from '@/lib/upsell/contracts';

import { isUpsellApiError, upsellApi, type OfferWire, type PresentationWire, type ServingExperimentWire } from './api';
import { countComplianceIssues } from './CompliancePanel';
import { UpsellPreviewThumbnail } from './PhonePreview';
import {
  UPSELL_DEFAULT_STYLE,
  UPSELL_PRESENTATIONS_PATH,
  UPSELL_STARTING_CONTENT,
  completeStyle,
  loadUpsellEditorMedia,
  type UpsellEditorMedia,
  type UpsellRights,
} from './PresentationEditor';
import { upsellExtraText, upsellErrorTextKey, upsellText } from './texts';
import { UPSELL_ADMIN_ROOT, UpsellBreadcrumb, UpsellConfirm } from './UpsellTabs';

export interface PresentationsListProps {
  rights: UpsellRights;
  /** Ouvre l'éditeur. Défaut : navigation du navigateur. */
  onOpen?(presentationId: string): void;
  /** Lecture d'un média (vignette de `carte_photo`) ; remplaçable dans les tests. */
  loadMedia?(mediaId: string): Promise<UpsellEditorMedia | null>;
}

interface Filters {
  offer: string;
  status: UpsellPresentationStatus | '';
  template: UpsellTemplate | '';
}

type RowAction =
  | { kind: 'archive'; row: PresentationWire }
  | { kind: 'delete'; row: PresentationWire }
  | { kind: 'variant'; row: PresentationWire }
  | null;

function readFilters(): Filters {
  const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
  const status = UPSELL_PRESENTATION_STATUSES.find((value) => value === params.get('status')) ?? '';
  const template = UPSELL_TEMPLATES.find((value) => value === params.get('template')) ?? '';
  return { offer: params.get('offer') ?? '', status, template };
}

function writeFilters(filters: Filters): void {
  const params = new URLSearchParams();
  if (filters.offer !== '') params.set('offer', filters.offer);
  if (filters.status !== '') params.set('status', filters.status);
  if (filters.template !== '') params.set('template', filters.template);
  const query = params.toString();
  window.history.replaceState(null, '', `${window.location.pathname}${query === '' ? '' : `?${query}`}`);
}

const statusLabel = (status: UpsellPresentationStatus): string =>
  upsellText(status === 'published' ? 'upsell.commun.etat.publiee' : status === 'archived' ? 'upsell.commun.etat.archivee' : 'upsell.commun.etat.brouillon');

const missingIn = (row: PresentationWire, locale: UpsellContentLocale): boolean =>
  UPSELL_REQUIRED_BLOCKS[row.template].some((key) => (row.content?.[locale]?.[key] ?? '').trim() === '');

function errorText(error: unknown): string {
  if (isUpsellApiError(error)) {
    if (error.code === UPSELL_ERROR_CODES.presentationInUse) {
      const servedBy = (error.details as { servedBy?: ServingExperimentWire[] } | null | undefined)?.servedBy;
      const first = Array.isArray(servedBy) ? servedBy[0] : undefined;
      return upsellText('upsell.presentations.erreur.utilisee', { bras: first?.armKey ?? '—', experience: first?.name ?? '—' });
    }
    const key = upsellErrorTextKey(error.code);
    return key ? upsellText(key) : `${error.message} (${error.code})`;
  }
  return error instanceof Error ? error.message : String(error);
}

export function PresentationsList({ rights, onOpen, loadMedia = loadUpsellEditorMedia }: PresentationsListProps) {
  const [filters, setFilters] = useState<Filters>({ offer: '', status: '', template: '' });
  const [ready, setReady] = useState(false);
  const [offers, setOffers] = useState<OfferWire[] | null>(null);
  const [rows, setRows] = useState<PresentationWire[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);
  const [servedBy, setServedBy] = useState<Record<string, ServingExperimentWire[]>>({});
  const [medias, setMedias] = useState<Record<string, UpsellEditorMedia | null>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [creating, setCreating] = useState(false);
  const [newOfferId, setNewOfferId] = useState('');
  const [newName, setNewName] = useState('');
  const [action, setAction] = useState<RowAction>(null);
  const [variantName, setVariantName] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Les filtres se lisent dans l'URL une fois la page montée (pas au rendu du serveur).
  useEffect(() => {
    setFilters(readFilters());
    setReady(true);
  }, []);

  const changeFilters = (next: Filters) => {
    setFilters(next);
    writeFilters(next);
  };

  useEffect(() => {
    if (!ready) return undefined;
    let alive = true;
    setLoadFailed(false);
    void (async () => {
      try {
        const [offerList, list] = await Promise.all([
          upsellApi.offers.list(),
          upsellApi.presentations.list({ offer: filters.offer === '' ? undefined : filters.offer, status: filters.status === '' ? undefined : filters.status }),
        ]);
        if (!alive) return;
        setOffers(offerList.items);
        setRows(list.items);
        // « Utilisée par » : lu fiche par fiche ; une lecture manquée laisse « — ».
        for (const row of list.items) {
          void upsellApi.presentations.get(row.id).then(
            (detail) => alive && setServedBy((current) => ({ ...current, [row.id]: detail.servedBy })),
            () => undefined,
          );
          const mediaId = row.mediaId;
          if (row.template === 'carte_photo' && mediaId !== null) {
            void loadMedia(mediaId).then((media) => alive && setMedias((current) => ({ ...current, [mediaId]: media })));
          }
        }
      } catch {
        if (alive) setLoadFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [ready, filters.offer, filters.status, reloadCount, loadMedia]);

  const offerById = useMemo(() => new Map((offers ?? []).map((offer) => [offer.id, offer])), [offers]);

  /** Groupes : même offre, même nom ; la dernière version d'abord. */
  const groups = useMemo(() => {
    const shown = (rows ?? []).filter((row) => filters.template === '' || row.template === filters.template);
    const byKey = new Map<string, PresentationWire[]>();
    for (const row of shown) {
      const key = `${row.offerId}\u0000${row.name}`;
      byKey.set(key, [...(byKey.get(key) ?? []), row]);
    }
    return [...byKey.entries()].map(([key, members]) => ({ key, members: [...members].sort((a, b) => b.version - a.version) }));
  }, [rows, filters.template]);

  const open = useCallback(
    (id: string) => {
      if (onOpen) onOpen(id);
      else window.location.assign(`${UPSELL_PRESENTATIONS_PATH}/${encodeURIComponent(id)}`);
    },
    [onOpen],
  );

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setActionError(null);
    try {
      await work();
    } catch (error) {
      setActionError(errorText(error));
    } finally {
      setBusy(false);
      setAction(null);
    }
  };

  const create = (template: UpsellTemplate) =>
    run(async () => {
      const offerId = newOfferId !== '' ? newOfferId : filters.offer !== '' ? filters.offer : (offers?.find((offer) => offer.status !== 'archived')?.id ?? '');
      if (offerId === '') return;
      const name = newName.trim() !== '' ? newName.trim() : upsellText(`upsell.editeur.gabarit.${template}`);
      const result = await upsellApi.presentations.create({
        offerId,
        name,
        template,
        content: UPSELL_STARTING_CONTENT[template],
        style: template === 'ligne_discrete' ? { ...UPSELL_DEFAULT_STYLE, fond: 'ivoire' } : UPSELL_DEFAULT_STYLE,
      });
      open(result.presentation.id);
    });

  const confirmAction = () => {
    const current = action;
    if (current === null) return;
    void run(async () => {
      if (current.kind === 'archive') {
        await upsellApi.presentations.update(current.row.id, { status: 'archived', expectedUpdatedAt: current.row.updatedAt });
        setReloadCount((count) => count + 1);
      } else if (current.kind === 'delete') {
        await upsellApi.presentations.remove(current.row.id);
        setReloadCount((count) => count + 1);
      } else {
        const name = variantName.trim();
        const result = await upsellApi.presentations.create({ duplicateFrom: current.row.id, name: name === '' ? undefined : name });
        open(result.presentation.id);
      }
    });
  };

  const newVersion = (row: PresentationWire) =>
    run(async () => {
      const result = await upsellApi.presentations.create({ duplicateFrom: row.id, asNewVersion: true });
      open(result.presentation.id);
    });

  const templateCards = (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4" data-testid="upsell-presentations-templates">
      {UPSELL_TEMPLATES.map((template) => (
        <button
          key={template}
          type="button"
          disabled={busy || !rights.write}
          onClick={() => void create(template)}
          data-testid={`upsell-presentations-create-${template}`}
          className="rounded-md border border-stone-200 bg-white px-3 py-2 text-start text-sm text-stone-800 hover:border-stone-500 disabled:opacity-50"
        >
          <span className="block font-medium">{upsellText(`upsell.editeur.gabarit.${template}`)}</span>
          <span className="mt-0.5 block text-xs text-stone-500">{upsellText(`upsell.editeur.gabarit.${template}.aide`)}</span>
        </button>
      ))}
    </div>
  );

  const selectClass = 'rounded-md border border-stone-300 bg-white px-2 py-1.5 text-sm text-stone-900';
  const hasFilter = filters.offer !== '' || filters.status !== '' || filters.template !== '';
  const usableOffers = (offers ?? []).filter((offer) => offer.status !== 'archived');

  const renderRow = (row: PresentationWire, earlier: number, groupKey: string, nested: boolean) => {
    const offer = offerById.get(row.offerId);
    const lint = lintPresentation(
      { template: row.template, content: row.content, style: row.style },
      { offerHasReference: offer ? offer.lines.some((line) => line.compareAtSource === 'main_net' || line.compareAtUnitPriceCents !== null) : true },
    );
    const counts = countComplianceIssues(lint);
    const used = servedBy[row.id];
    const media = row.mediaId !== null ? medias[row.mediaId] : null;
    const label = `${row.name} · v${row.version}`;
    return (
      <tr key={row.id} data-testid="upsell-presentations-row" data-id={row.id} data-status={row.status} className={nested ? 'bg-stone-50' : undefined}>
        <td className="px-3 py-3 align-top">
          <UpsellPreviewThumbnail
            title={label}
            offerLine={offer?.lines[0] ?? null}
            presentation={{
              template: row.template,
              content: row.content ?? {},
              style: completeStyle(row.style),
              media: media && media.src !== null ? { src: media.src, alt: media.alt } : null,
            }}
          />
        </td>
        <td className="px-3 py-3 align-top text-sm">
          <a href={`${UPSELL_PRESENTATIONS_PATH}/${encodeURIComponent(row.id)}`} className="font-medium text-stone-900 underline-offset-2 hover:underline">
            {label}
          </a>
          {earlier > 0 ? (
            <button
              type="button"
              onClick={() => setExpanded((current) => ({ ...current, [groupKey]: !current[groupKey] }))}
              aria-expanded={expanded[groupKey] === true}
              data-testid="upsell-presentations-versions"
              className="mt-0.5 block text-xs text-stone-600 hover:text-stone-900"
            >
              <span aria-hidden="true">{expanded[groupKey] ? '▾ ' : '▸ '}</span>
              {upsellText('upsell.presentations.versions_precedentes', { n: earlier })}
            </button>
          ) : null}
        </td>
        <td className="px-3 py-3 align-top text-sm">
          <a href={`${UPSELL_ADMIN_ROOT}/offers/${encodeURIComponent(row.offerId)}`} className="text-stone-700 underline-offset-2 hover:underline">
            {offer?.name ?? row.offerId}
          </a>
        </td>
        <td className="px-3 py-3 align-top text-sm text-stone-700">
          {upsellText(`upsell.editeur.gabarit.${row.template}`)}
          <span className="block text-xs text-stone-500">{upsellExtraText('upsell.plus.presentations.emplacement')}</span>
        </td>
        <td className="px-3 py-3 align-top text-xs">
          {UPSELL_CONTENT_LOCALES.map((locale) => {
            const missing = missingIn(row, locale);
            return (
              <span
                key={locale}
                data-testid={`upsell-presentations-locale-${locale}`}
                data-missing={missing ? 'true' : 'false'}
                className={`me-1 inline-block rounded px-1.5 py-0.5 font-medium ${missing ? 'bg-amber-100 text-amber-900' : 'bg-stone-100 text-stone-700'}`}
              >
                {locale.toUpperCase()}
                {missing ? ` — ${upsellExtraText('upsell.plus.presentations.langue_incomplete')}` : ''}
              </span>
            );
          })}
        </td>
        <td className="px-3 py-3 align-top text-xs" data-testid="upsell-presentations-lint">
          {counts.blocking > 0 ? (
            <span className="font-medium text-rose-800">✕ {upsellText('upsell.presentations.erreurs', { n: counts.blocking })}</span>
          ) : counts.warnings > 0 ? (
            <span className="font-medium text-amber-800">▲ {upsellText('upsell.presentations.avertissements', { n: counts.warnings })}</span>
          ) : (
            <span className="font-medium text-emerald-800">✓ {upsellText('upsell.presentations.conforme')}</span>
          )}
        </td>
        <td className="px-3 py-3 align-top text-xs text-stone-700">
          {used === undefined || used.length === 0
            ? '—'
            : used.map((entry) => (
                <a
                  key={`${entry.experimentId}:${entry.armKey}`}
                  href={`${UPSELL_ADMIN_ROOT}/experiments/${encodeURIComponent(entry.experimentId)}`}
                  className="block underline-offset-2 hover:underline"
                >
                  {entry.name} ({upsellExtraText('upsell.plus.editeur.bras', { bras: entry.armKey })})
                </a>
              ))}
        </td>
        <td className="px-3 py-3 align-top text-xs">
          <span className={`inline-block rounded-full px-2 py-0.5 font-medium ${row.status === 'published' ? 'bg-emerald-100 text-emerald-900' : 'bg-stone-200 text-stone-800'}`}>
            {row.status === 'published' ? '● ' : ''}
            {statusLabel(row.status)}
          </span>
        </td>
        <td className="px-3 py-3 align-top text-xs">
          <div className="flex flex-col items-start gap-1">
            <button type="button" onClick={() => open(row.id)} className="font-medium text-stone-900 underline underline-offset-2" data-testid="upsell-presentations-open">
              {upsellText('upsell.commun.action.ouvrir')}
            </button>
            {rights.write ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setVariantName(upsellExtraText('upsell.plus.editeur.variante.nom_defaut', { nom: row.name }).slice(0, 80));
                  setActionError(null);
                  setAction({ kind: 'variant', row });
                }}
                className="text-stone-700 underline underline-offset-2"
                data-testid="upsell-presentations-variant"
              >
                {upsellText('upsell.editeur.dupliquer_variante')}
              </button>
            ) : null}
            {rights.write && row.status === 'published' ? (
              <button type="button" disabled={busy} onClick={() => void newVersion(row)} className="text-stone-700 underline underline-offset-2" data-testid="upsell-presentations-new-version">
                {upsellText('upsell.editeur.nouvelle_version', { n: row.version + 1 })}
              </button>
            ) : null}
            {row.status !== 'archived' && (row.status === 'published' ? rights.publish : rights.write) ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setActionError(null);
                  setAction({ kind: 'archive', row });
                }}
                className="text-stone-700 underline underline-offset-2"
                data-testid="upsell-presentations-archive"
              >
                {upsellText('upsell.commun.action.archiver')}
              </button>
            ) : null}
            {row.status === 'draft' && rights.delete ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setActionError(null);
                  setAction({ kind: 'delete', row });
                }}
                className="text-rose-800 underline underline-offset-2"
                data-testid="upsell-presentations-delete"
              >
                {upsellText('upsell.commun.action.supprimer')}
              </button>
            ) : null}
          </div>
        </td>
      </tr>
    );
  };

  return (
    <div className="space-y-4" data-testid="upsell-presentations-list">
      <UpsellBreadcrumb items={[{ label: upsellText('upsell.presentations.titre') }]} />

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="block text-xs font-medium text-stone-600">
            {upsellText('upsell.presentations.col.offre')}
            <select
              value={filters.offer}
              onChange={(event) => changeFilters({ ...filters, offer: event.target.value })}
              data-testid="upsell-presentations-filter-offer"
              className={`mt-1 block ${selectClass}`}
            >
              <option value="">{upsellExtraText('upsell.plus.presentations.filtre.toutes')}</option>
              {(offers ?? []).map((offer) => (
                <option key={offer.id} value={offer.id}>
                  {offer.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-medium text-stone-600">
            {upsellText('upsell.presentations.col.etat')}
            <select
              value={filters.status}
              onChange={(event) => changeFilters({ ...filters, status: UPSELL_PRESENTATION_STATUSES.find((value) => value === event.target.value) ?? '' })}
              data-testid="upsell-presentations-filter-status"
              className={`mt-1 block ${selectClass}`}
            >
              <option value="">{upsellExtraText('upsell.plus.presentations.filtre.tous')}</option>
              {UPSELL_PRESENTATION_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {statusLabel(status)}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-medium text-stone-600">
            {upsellText('upsell.presentations.col.gabarit')}
            <select
              value={filters.template}
              onChange={(event) => changeFilters({ ...filters, template: UPSELL_TEMPLATES.find((value) => value === event.target.value) ?? '' })}
              data-testid="upsell-presentations-filter-template"
              className={`mt-1 block ${selectClass}`}
            >
              <option value="">{upsellExtraText('upsell.plus.presentations.filtre.tous')}</option>
              {UPSELL_TEMPLATES.map((template) => (
                <option key={template} value={template}>
                  {upsellText(`upsell.editeur.gabarit.${template}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
        {rights.write && usableOffers.length > 0 ? (
          <button
            type="button"
            onClick={() => {
              setCreating((current) => !current);
              setNewOfferId(filters.offer !== '' ? filters.offer : (usableOffers[0]?.id ?? ''));
            }}
            aria-expanded={creating}
            data-testid="upsell-presentations-new"
            className="rounded-md bg-stone-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-stone-800"
          >
            {upsellText('upsell.presentations.nouvelle')}
          </button>
        ) : null}
      </div>

      {creating ? (
        <div className="space-y-3 rounded-lg border border-stone-200 bg-white p-4" data-testid="upsell-presentations-new-form">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-medium text-stone-600">
              {upsellText('upsell.presentations.col.offre')}
              <select value={newOfferId} onChange={(event) => setNewOfferId(event.target.value)} className={`mt-1 block w-full ${selectClass}`}>
                {usableOffers.map((offer) => (
                  <option key={offer.id} value={offer.id}>
                    {offer.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-medium text-stone-600">
              {upsellExtraText('upsell.plus.editeur.nom')}
              <input
                type="text"
                value={newName}
                maxLength={80}
                onChange={(event) => setNewName(event.target.value)}
                data-testid="upsell-presentations-new-name"
                className={`mt-1 block w-full ${selectClass}`}
              />
            </label>
          </div>
          <p className="text-xs font-medium text-stone-600">{upsellText('upsell.editeur.gabarit')}</p>
          {templateCards}
        </div>
      ) : null}

      {actionError !== null ? (
        <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800" data-testid="upsell-presentations-error">
          {actionError}
        </p>
      ) : null}

      {action !== null ? (
        <UpsellConfirm
          message={
            action.kind === 'archive'
              ? upsellExtraText('upsell.plus.presentations.confirmer.archiver', { nom: action.row.name, n: action.row.version })
              : action.kind === 'delete'
                ? upsellExtraText('upsell.plus.presentations.confirmer.supprimer', { nom: action.row.name })
                : upsellText('upsell.editeur.variante.conseil')
          }
          confirmLabel={upsellText(
            action.kind === 'archive' ? 'upsell.commun.action.archiver' : action.kind === 'delete' ? 'upsell.commun.action.supprimer' : 'upsell.editeur.dupliquer_variante',
          )}
          danger={action.kind !== 'variant'}
          busy={busy}
          onConfirm={confirmAction}
          onCancel={() => setAction(null)}
        >
          {action.kind === 'variant' ? (
            <label className="mt-2 block text-xs font-medium text-stone-700">
              {upsellExtraText('upsell.plus.editeur.variante.nom')}
              <input
                type="text"
                value={variantName}
                maxLength={80}
                onChange={(event) => setVariantName(event.target.value)}
                data-testid="upsell-presentations-variant-name"
                className={`mt-1 block w-full max-w-sm ${selectClass}`}
              />
            </label>
          ) : null}
        </UpsellConfirm>
      ) : null}

      {loadFailed ? (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800" data-testid="upsell-presentations-load-error">
          <p>{upsellText('upsell.commun.erreur.chargement')}</p>
          <button
            type="button"
            onClick={() => setReloadCount((count) => count + 1)}
            className="mt-2 rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm text-stone-700 hover:bg-stone-50"
          >
            {upsellText('upsell.commun.action.reessayer')}
          </button>
        </div>
      ) : rows === null || offers === null ? (
        <p className="text-sm text-stone-500">{upsellText('upsell.commun.action.en_cours')}</p>
      ) : offers.length === 0 ? (
        <p className="rounded-lg border border-dashed border-stone-300 bg-white p-6 text-sm text-stone-600" data-testid="upsell-presentations-empty-offers">
          {upsellText('upsell.presentations.vide.sans_offre')}{' '}
          <a href={`${UPSELL_ADMIN_ROOT}/offers`} className="font-medium text-stone-900 underline underline-offset-2">
            {upsellText('upsell.commun.onglet.offres')}
          </a>
        </p>
      ) : groups.length === 0 && hasFilter ? (
        <p className="rounded-lg border border-dashed border-stone-300 bg-white p-6 text-sm text-stone-600" data-testid="upsell-presentations-empty-filter">
          {upsellExtraText('upsell.plus.presentations.vide.filtre')}
        </p>
      ) : groups.length === 0 ? (
        <div className="space-y-3 rounded-lg border border-dashed border-stone-300 bg-white p-6" data-testid="upsell-presentations-empty">
          <p className="text-sm text-stone-600">{upsellText('upsell.presentations.vide')}</p>
          {templateCards}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-stone-200 bg-white">
          <table className="min-w-full text-start">
            <thead className="border-b border-stone-200 bg-stone-50 text-start text-xs font-semibold uppercase tracking-wide text-stone-500">
              <tr>
                {(
                  [
                    'upsell.presentations.col.apercu',
                    'upsell.presentations.col.presentation',
                    'upsell.presentations.col.offre',
                    'upsell.presentations.col.gabarit',
                    'upsell.presentations.col.langues',
                    'upsell.presentations.col.conformite',
                    'upsell.presentations.col.utilisee',
                    'upsell.presentations.col.etat',
                  ] as const
                ).map((key) => (
                  <th key={key} scope="col" className="px-3 py-2 text-start">
                    {upsellText(key)}
                  </th>
                ))}
                <th scope="col" className="px-3 py-2">
                  <span className="sr-only">{upsellText('upsell.commun.action.ouvrir')}</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {groups.map((group) => {
                const [latest, ...earlier] = group.members;
                if (latest === undefined) return null;
                return (
                  <Fragment key={group.key}>
                    {renderRow(latest, earlier.length, group.key, false)}
                    {expanded[group.key] ? earlier.map((row) => renderRow(row, 0, group.key, true)) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
