/**
 * Éditeur d'une présentation de l'upsell (UPS-050, D18).
 * docs/upsell-duo/05-back-office/editeur-presentation.md et
 * ecrans/presentation-editeur.md.
 *
 * Trois colonnes : ce que j'écris, ce que la cliente voit, ce que les
 * principes en disent. L'aperçu et la conformité réagissent à chaque frappe.
 *
 *  - L'aperçu rend les gabarits du formulaire (`PhonePreview`), pas une copie.
 *  - La conformité tourne ici avec `content-lint.ts`, le même fichier que le
 *    serveur ; c'est le serveur qui décide à la publication (422 affiché dans
 *    le même panneau).
 *  - Hauteur (A3) et image (D9) : mesurées ici, sur l'aperçu réel et sur le
 *    média choisi (décision CO-15).
 *  - Une présentation publiée est figée : « Créer la version N + 1 » en fait un
 *    brouillon lié à sa source ; « Dupliquer en variante » en fait une autre.
 *  - Aucun réglage ne coche la case d'avance (D01) : il n'y a ni champ, ni
 *    donnée, ni prop pour cela.
 *  - Le style se choisit dans la liste fermée de la charte (AR17) : aucun champ
 *    de couleur libre.
 */
'use client';

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';

import { MediaPickerDrawer } from '@/components/admin/components/MediaPickerDrawer';
import { UPSELL_REQUIRED_BLOCKS } from '@/lib/upsell/content';
import {
  UPSELL_SUBTEXT_MAX_LENGTH,
  UPSELL_TITLE_MAX_LENGTH,
  lintPresentation,
  type UpsellLintIssue,
} from '@/lib/upsell/content-lint';
import {
  UPSELL_AMOUNT_VARIABLES,
  UPSELL_BLOCK_KEYS,
  UPSELL_CONTENT_LOCALES,
  UPSELL_ERROR_CODES,
  UPSELL_STYLE_ACCENTS,
  UPSELL_STYLE_BORDURES,
  UPSELL_STYLE_FONDS,
  UPSELL_TEMPLATES,
  UPSELL_TEMPLATE_BLOCKS,
  UPSELL_TEXT_VARIABLES,
  type UpsellBlockKey,
  type UpsellContent,
  type UpsellContentBlocks,
  type UpsellContentLocale,
  type UpsellStyle,
  type UpsellTemplate,
  type UpsellTextVariable,
} from '@/lib/upsell/contracts';

import {
  isUpsellApiError,
  upsellApi,
  type OfferWire,
  type PresentationDetail,
  type PresentationWire,
  type ServingExperimentWire,
} from './api';
import {
  CompliancePanel,
  UPSELL_REVIEW_RULE,
  countComplianceIssues,
  type UpsellComplianceIssue,
} from './CompliancePanel';
import {
  PhonePreview,
  UPSELL_PREVIEW_EXAMPLE,
  type UpsellPreviewMeasure,
  type UpsellPreviewPresentation,
} from './PhonePreview';
import { upsellExtraText, upsellErrorTextKey, upsellText } from './texts';
import { UPSELL_ADMIN_ROOT, UpsellBreadcrumb, UpsellConfirm } from './UpsellTabs';

// ─── Constantes de l'éditeur ─────────────────────────────────────────────────

export const UPSELL_PRESENTATIONS_PATH = `${UPSELL_ADMIN_ROOT}/presentations`;

/** Style de départ d'un brouillon sans style : celui de la feuille de la carte. */
export const UPSELL_DEFAULT_STYLE: UpsellStyle = { fond: 'sable', bordure: 'aucune', accent: 'sauge_profond' };

/**
 * Textes de départ d'une présentation neuve (03-propositions/proposition-finale.md §2.3,
 * 04-experience-cliente/gabarits.md) : on part d'un encadré conforme et on le modifie.
 * Aucun texte n'écrit la devise (AR12) ni ne suppose un prix (AR30).
 */
const STARTING_CARD: UpsellContent = {
  fr: {
    titre: 'Un 2e kit pour maman ou ma sœur',
    prix: '+{{prix}}',
    prix_reference: 'au lieu de {{prix_reference}}',
    assurance: 'Même colis, même livraison.',
    titre_coche: '2e kit ajouté · vous économisez {{economie}}',
    detail_coche: '{{nb_kits}} kits · {{total}} + livraison',
  },
  ar: {
    titre: 'كيت ثانٍ لوالدتكِ أو لأختكِ',
    prix: '+{{prix}}',
    prix_reference: 'بدل {{prix_reference}}',
    assurance: 'في نفس الطلب، بنفس التوصيل.',
    titre_coche: 'أُضيف الكيت الثاني · وفّرتِ {{economie}}',
    detail_coche: 'كيتان · {{total}} + التوصيل',
  },
};
export const UPSELL_STARTING_CONTENT: Readonly<Record<UpsellTemplate, UpsellContent>> = {
  carte_case: STARTING_CARD,
  carte_photo: STARTING_CARD,
  bascule_duo: {
    fr: {
      option_legende: 'Nombre de kits',
      option_un: '1 kit',
      option_un_detail: 'Ma commande',
      option_deux: '2 kits',
      option_deux_detail: '{{prix_par_kit}} le kit',
      prix: '+{{prix}}',
      prix_reference: 'au lieu de {{prix_reference}}',
    },
    ar: {
      option_legende: 'عدد الكيتات',
      option_un: 'كيت واحد',
      option_un_detail: 'طلبي',
      option_deux: 'كيتان',
      option_deux_detail: '{{prix_par_kit}} للكيت الواحد',
      prix: '+{{prix}}',
      prix_reference: 'بدل {{prix_reference}}',
    },
  },
  ligne_discrete: {
    fr: {
      titre: 'J\'ajoute un 2e kit',
      prix: '+{{prix}}',
      prix_reference: 'au lieu de {{prix_reference}}',
      titre_coche: '2e kit ajouté · {{total}} + livraison',
    },
    ar: {
      titre: 'أضيف كيتًا ثانيًا',
      prix: '+{{prix}}',
      prix_reference: 'بدل {{prix_reference}}',
      titre_coche: 'أُضيف الكيت الثاني · {{total}} + التوصيل',
    },
  },
};

/** Limites affichées sous les champs. Titre et sous-texte : règle C7. Les autres : propres à l'éditeur. */
export const UPSELL_BLOCK_LIMITS: Readonly<Partial<Record<UpsellBlockKey, number>>> = {
  titre: UPSELL_TITLE_MAX_LENGTH,
  titre_coche: UPSELL_TITLE_MAX_LENGTH,
  assurance: UPSELL_SUBTEXT_MAX_LENGTH,
  detail_coche: UPSELL_SUBTEXT_MAX_LENGTH,
  prix: 40,
  prix_reference: 40,
  option_un: 14,
  option_deux: 14,
};

/** Image de `carte_photo` (règle D9) : carrée, 168 px de côté au moins, 40 Ko au plus. */
export const UPSELL_IMAGE_MIN_SIDE = 168;
export const UPSELL_IMAGE_MAX_BYTES = 40 * 1024;

const AUTOSAVE_DELAY_MS = 2000;
const RETRY_DELAY_MS = 10_000;
const LINT_DELAY_MS = 150;
const VARIABLE_PATTERN = /\{\{\s*([^{}\s]+)\s*\}\}/gu;
const AMOUNTS: ReadonlySet<string> = new Set(UPSELL_AMOUNT_VARIABLES);
/** Variables proposées en pastilles ; `taux_prise` reste grisée tant que la règle C9 n'est pas remplie. */
const OFFERED_VARIABLES = UPSELL_TEXT_VARIABLES.filter(
  (name): name is Exclude<UpsellTextVariable, 'taux_prise'> => name !== 'taux_prise',
);
/** La médiathèque ne propose que des images à l'éditeur. */
const IMAGE_ONLY = ['image'] as const;
const SERVER_CHECK_TEXT = {
  same: 'upsell.plus.editeur.apercu.serveur.identique',
  different: 'upsell.plus.editeur.apercu.serveur.different',
  unavailable: 'upsell.plus.editeur.apercu.serveur.indisponible',
} as const;

// ─── Outils purs ─────────────────────────────────────────────────────────────

/**
 * Longueur d'un texte une fois ses variables remplacées par des valeurs
 * d'exemple : le compteur compte comme la règle C7 de `content-lint` (montant
 * à trois chiffres et sa devise, « Casablanca », « Salma », « 2 »).
 */
export function exampleLength(text: string, locale: UpsellContentLocale): number {
  const amount = locale === 'ar' ? '000 0000' : '000 000';
  const rendered = text.replace(VARIABLE_PATTERN, (raw: string, name: string) => {
    if (AMOUNTS.has(name)) return amount;
    if (name === 'ville') return UPSELL_PREVIEW_EXAMPLE.ville;
    if (name === 'prenom') return UPSELL_PREVIEW_EXAMPLE.prenom;
    if (name === 'nb_kits') return '2';
    if (name === 'taux_prise') return '25';
    return raw;
  });
  return Array.from(rendered.trim()).length;
}

/** Insère une variable à la place de la sélection. Rend le texte et la position du curseur. */
export function insertVariable(text: string, start: number, end: number, name: UpsellTextVariable): { text: string; caret: number } {
  const from = Math.max(0, Math.min(start, text.length));
  const to = Math.max(from, Math.min(end, text.length));
  const token = `{{${name}}}`;
  return { text: `${text.slice(0, from)}${token}${text.slice(to)}`, caret: from + token.length };
}

/** Style complet : les valeurs rangées quand elles sont dans la liste, celles de départ sinon. */
export function completeStyle(style: Partial<UpsellStyle> | null | undefined): UpsellStyle {
  const fond = UPSELL_STYLE_FONDS.find((value) => value === style?.fond) ?? UPSELL_DEFAULT_STYLE.fond;
  const bordure = UPSELL_STYLE_BORDURES.find((value) => value === style?.bordure) ?? UPSELL_DEFAULT_STYLE.bordure;
  const accent = UPSELL_STYLE_ACCENTS.find((value) => value === style?.accent) ?? UPSELL_DEFAULT_STYLE.accent;
  return { fond, bordure, accent };
}

const isCompleteStyle = (style: Partial<UpsellStyle> | null | undefined): boolean =>
  style !== null && style !== undefined && style.fond !== undefined && style.bordure !== undefined && style.accent !== undefined;

/** Ce que la médiathèque sait de l'image choisie. */
export interface UpsellEditorMedia {
  id: string;
  /** Adresse servie à la cliente (`media.original_url`) ; nulle si le média ne peut pas être servi. */
  src: string | null;
  alt: string;
  width: number | null;
  height: number | null;
  sizeBytes: number | null;
}

/** Lit un média de la médiathèque. Nul : introuvable, supprimé, ou pas prêt — la page ne le servirait pas. */
export async function loadUpsellEditorMedia(mediaId: string): Promise<UpsellEditorMedia | null> {
  try {
    const response = await fetch(`/api/admin/media/${encodeURIComponent(mediaId)}`, {
      credentials: 'include',
      headers: { accept: 'application/json' },
    });
    if (!response.ok) return null;
    const row = (await response.json()) as {
      id?: unknown;
      kind?: unknown;
      status?: unknown;
      deletedAt?: unknown;
      originalUrl?: unknown;
      alt?: unknown;
      originalWidth?: unknown;
      originalHeight?: unknown;
      originalSizeBytes?: unknown;
    };
    const usable = row.kind === 'image' && row.status === 'ready' && (row.deletedAt === null || row.deletedAt === undefined);
    const src = typeof row.originalUrl === 'string' && row.originalUrl !== '' ? row.originalUrl : null;
    if (!usable || src === null) return null;
    const positive = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);
    return {
      id: typeof row.id === 'string' ? row.id : mediaId,
      src,
      alt: typeof row.alt === 'string' ? row.alt : '',
      width: positive(row.originalWidth),
      height: positive(row.originalHeight),
      sizeBytes: positive(row.originalSizeBytes),
    };
  } catch {
    return null;
  }
}

/** Contrôle de l'image (D9) : carrée, 168 px au moins, 40 Ko au plus. Rend les écarts, en clair. */
export function checkUpsellImage(media: UpsellEditorMedia): string[] {
  const problems: string[] = [];
  if (media.width === null || media.height === null) {
    problems.push(upsellExtraText('upsell.plus.editeur.image.dimensions_inconnues'));
  } else {
    if (media.width !== media.height) {
      problems.push(upsellExtraText('upsell.plus.editeur.image.pas_carree', { l: media.width, h: media.height }));
    }
    if (Math.min(media.width, media.height) < UPSELL_IMAGE_MIN_SIDE) {
      problems.push(upsellExtraText('upsell.plus.editeur.image.trop_petite', { n: Math.min(media.width, media.height), min: UPSELL_IMAGE_MIN_SIDE }));
    }
  }
  if (media.sizeBytes === null) {
    problems.push(upsellExtraText('upsell.plus.editeur.image.poids_inconnu'));
  } else if (media.sizeBytes > UPSELL_IMAGE_MAX_BYTES) {
    problems.push(upsellExtraText('upsell.plus.editeur.image.trop_lourde', { k: Math.ceil(media.sizeBytes / 1024), max: UPSELL_IMAGE_MAX_BYTES / 1024 }));
  }
  return problems;
}

// ─── Types de l'éditeur ──────────────────────────────────────────────────────

/** Droits de l'utilisateur sur la ressource `upsell`. Le serveur reste seul juge. */
export interface UpsellRights {
  write: boolean;
  publish: boolean;
  delete: boolean;
}

interface Draft {
  name: string;
  template: UpsellTemplate;
  content: UpsellContent;
  style: UpsellStyle;
  mediaId: string | null;
}

type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved'; at: string }
  | { kind: 'failed'; message: string }
  | { kind: 'stale' };

export interface PresentationEditorProps {
  presentationId: string;
  rights: UpsellRights;
  /** Ouvre une autre présentation (nouvelle version, variante). Défaut : navigation du navigateur. */
  onNavigate?(presentationId: string): void;
  /** Appelé après une publication réussie. */
  onPublished?(presentation: PresentationWire): void;
  /** Masque le fil d'Ariane (éditeur repris dans la mise en place guidée). */
  embedded?: boolean;
  /** Délai de l'enregistrement automatique (défaut : 2 s après la dernière frappe). */
  autosaveDelayMs?: number;
  /** Lecture d'un média ; remplaçable dans les tests. */
  loadMedia?(mediaId: string): Promise<UpsellEditorMedia | null>;
  /** Mesure d'un élément de l'aperçu ; remplaçable dans les tests. */
  measureElement?(element: HTMLElement): number;
}

function toDraft(presentation: PresentationWire): Draft {
  return {
    name: presentation.name,
    template: presentation.template,
    content: presentation.content ?? {},
    style: completeStyle(presentation.style),
    mediaId: presentation.mediaId,
  };
}

const localKey = (presentationId: string): string => `upsell.presentation.${presentationId}`;

/**
 * Copie locale d'une saisie que le serveur n'a pas reçue. Elle n'est reprise
 * que si la présentation n'a pas changé depuis (`base` = version lue) : une
 * copie ancienne n'écrase jamais une version plus récente.
 */
function readLocalCopy(presentationId: string, updatedAt: string): Draft | null {
  try {
    const raw = window.localStorage.getItem(localKey(presentationId));
    if (raw === null) return null;
    const stored = JSON.parse(raw) as { base?: unknown; draft?: Partial<Draft> | null } | null;
    if (stored === null || typeof stored !== 'object' || stored.base !== updatedAt) return null;
    const value = stored.draft;
    if (value === null || value === undefined || typeof value !== 'object' || typeof value.name !== 'string') return null;
    const template = UPSELL_TEMPLATES.find((entry) => entry === value.template);
    if (template === undefined || typeof value.content !== 'object' || value.content === null) return null;
    return {
      name: value.name,
      template,
      content: value.content,
      style: completeStyle(value.style),
      mediaId: typeof value.mediaId === 'string' ? value.mediaId : null,
    };
  } catch {
    return null;
  }
}

function writeLocalCopy(presentationId: string, draft: Draft | null, updatedAt: string | null = null): void {
  try {
    if (draft === null) window.localStorage.removeItem(localKey(presentationId));
    else window.localStorage.setItem(localKey(presentationId), JSON.stringify({ base: updatedAt, draft }));
  } catch {
    // Stockage indisponible : la saisie reste à l'écran.
  }
}

function errorText(error: unknown): string {
  if (isUpsellApiError(error)) {
    if (error.code === UPSELL_ERROR_CODES.presentationFrozen) return upsellText('upsell.editeur.figee');
    const key = upsellErrorTextKey(error.code);
    return key ? upsellText(key) : `${error.message} (${error.code})`;
  }
  return error instanceof Error ? error.message : String(error);
}

function useDebounced<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}

const timeFormat = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const statusLabel = (status: PresentationWire['status']): string =>
  upsellText(status === 'published' ? 'upsell.commun.etat.publiee' : status === 'archived' ? 'upsell.commun.etat.archivee' : 'upsell.commun.etat.brouillon');

const fieldKey = (locale: UpsellContentLocale, key: UpsellBlockKey): string => `${locale}:${key}`;

const blockText = (content: UpsellContent, locale: UpsellContentLocale, key: UpsellBlockKey): string => content[locale]?.[key] ?? '';

// ─── Sous-composants ─────────────────────────────────────────────────────────

interface ChoiceProps<T extends string> {
  legend: string;
  name: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string; hint?: string; disabled?: boolean }>;
  disabled?: boolean;
  onChange(next: T): void;
  columns?: 2 | 3 | 4;
}

/** Groupe de boutons radio : flèches du clavier, libellé écrit sous chaque choix. */
function Choice<T extends string>({ legend, name, value, options, disabled = false, onChange, columns = 2 }: ChoiceProps<T>) {
  const grid = columns === 4 ? 'grid-cols-2 sm:grid-cols-4' : columns === 3 ? 'grid-cols-3' : 'grid-cols-2';
  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className="mb-1.5 text-xs font-medium text-stone-600">{legend}</legend>
      <div className={`grid gap-2 ${grid}`}>
        {options.map((option) => {
          const checked = option.value === value;
          const off = disabled || option.disabled === true;
          return (
            <label
              key={option.value}
              className={`block cursor-pointer rounded-md border px-2.5 py-2 text-xs ${
                checked ? 'border-stone-900 bg-stone-50 font-medium text-stone-900' : 'border-stone-200 bg-white text-stone-700'
              } ${off ? 'cursor-not-allowed opacity-50' : 'hover:border-stone-400'} focus-within:ring-2 focus-within:ring-stone-900`}
            >
              <input
                type="radio"
                className="sr-only"
                name={name}
                value={option.value}
                checked={checked}
                disabled={off}
                onChange={() => onChange(option.value)}
              />
              <span className="block">{option.label}</span>
              {option.hint ? <span className="mt-0.5 block font-normal text-stone-500">{option.hint}</span> : null}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

interface BlockFieldProps {
  id: string;
  blockKey: UpsellBlockKey;
  locale: UpsellContentLocale;
  value: string;
  readOnly: boolean;
  required: boolean;
  showLocale: boolean;
  issue: UpsellComplianceIssue | null;
  original: string | null;
  register(element: HTMLTextAreaElement | null): void;
  onFocus(): void;
  onBlur(): void;
  onChange(next: string): void;
}

function BlockField({ id, blockKey, locale, value, readOnly, required, showLocale, issue, original, register, onFocus, onBlur, onChange }: BlockFieldProps) {
  const limit = UPSELL_BLOCK_LIMITS[blockKey];
  const length = exampleLength(value, locale);
  const over = limit !== undefined && length > limit;
  const counterId = `${id}-count`;
  const messageId = `${id}-message`;
  const tone = issue === null ? 'border-stone-300' : issue.niveau === 'bloquant' ? 'border-rose-500' : 'border-amber-500';
  const changed = original !== null && original !== value;
  return (
    <div data-testid={`upsell-field-${locale}-${blockKey}`} data-level={issue?.niveau ?? 'ok'}>
      <div className="flex items-baseline justify-between gap-2 text-xs text-stone-700">
        <span>
          <label htmlFor={id} className="font-medium">
            {upsellText(`upsell.editeur.bloc.${blockKey}`)}
            {showLocale ? ` (${locale.toUpperCase()})` : ''}
          </label>
          {required ? null : <span className="ms-1 text-stone-500">{upsellExtraText('upsell.plus.editeur.facultatif')}</span>}
          {changed ? (
            <span className="ms-1.5 text-amber-700" data-testid="upsell-field-changed">
              <span aria-hidden="true">● </span>
              {upsellExtraText('upsell.plus.editeur.variante.modifie')}
            </span>
          ) : null}
        </span>
        <span id={counterId} className={over ? 'font-semibold text-rose-700' : 'text-stone-500'} data-testid="upsell-field-count">
          {limit === undefined ? length : `${length} / ${limit}`}
        </span>
      </div>
      <textarea
        id={id}
        ref={register}
        rows={blockKey === 'assurance' ? 2 : 1}
        dir={locale === 'ar' ? 'rtl' : 'ltr'}
        lang={locale}
        value={value}
        readOnly={readOnly}
        spellCheck={false}
        autoComplete="off"
        aria-describedby={issue === null ? counterId : `${counterId} ${messageId}`}
        aria-invalid={issue?.niveau === 'bloquant' ? true : undefined}
        onFocus={onFocus}
        onBlur={onBlur}
        onChange={(event) => onChange(event.target.value.replace(/[\r\n]+/gu, ' '))}
        onKeyDown={(event) => {
          // Un bloc tient sur une ligne : Entrée ne crée pas de saut de ligne.
          if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) event.preventDefault();
        }}
        className={`mt-1 block w-full resize-none rounded-md border bg-white px-2.5 py-1.5 text-sm text-stone-900 focus:border-stone-900 focus:outline-none focus:ring-1 focus:ring-stone-900 read-only:bg-stone-50 read-only:text-stone-600 ${tone}`}
      />
      {issue !== null ? (
        <p id={messageId} className={`mt-1 text-xs ${issue.niveau === 'bloquant' ? 'text-rose-700' : 'text-amber-800'}`} data-testid="upsell-field-message">
          <span aria-hidden="true">{issue.niveau === 'bloquant' ? '✕ ' : '▲ '}</span>
          {issue.message}
        </p>
      ) : null}
      {changed && original !== null ? (
        <p className="mt-1 text-xs text-stone-500" dir={locale === 'ar' ? 'rtl' : 'ltr'}>
          <span dir="ltr">{upsellExtraText('upsell.plus.editeur.variante.original')} </span>
          <bdi>{original === '' ? '—' : original}</bdi>
        </p>
      ) : null}
    </div>
  );
}

// ─── Éditeur ─────────────────────────────────────────────────────────────────

type Pending =
  | { kind: 'publish' }
  | { kind: 'variant' }
  | { kind: 'archive' }
  | { kind: 'delete' }
  | null;

export function PresentationEditor({
  presentationId,
  rights,
  onNavigate,
  onPublished,
  embedded = false,
  autosaveDelayMs = AUTOSAVE_DELAY_MS,
  loadMedia = loadUpsellEditorMedia,
  measureElement,
}: PresentationEditorProps) {
  const baseId = useId();

  const [detail, setDetail] = useState<PresentationDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [offer, setOffer] = useState<OfferWire | null>(null);
  const [offers, setOffers] = useState<OfferWire[]>([]);
  const [source, setSource] = useState<PresentationWire | null>(null);
  const [kitCents, setKitCents] = useState<number | undefined>(undefined);
  const [reloadCount, setReloadCount] = useState(0);

  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [editCount, setEditCount] = useState(0);
  const [save, setSave] = useState<SaveState>({ kind: 'idle' });

  const [locale, setLocale] = useState<UpsellContentLocale>('fr');
  const [bothLocales, setBothLocales] = useState(false);
  const [activeField, setActiveField] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<'contenu' | 'apercu' | 'conformite'>('contenu');

  const [media, setMedia] = useState<UpsellEditorMedia | null>(null);
  const [mediaState, setMediaState] = useState<'none' | 'loading' | 'ready' | 'missing'>('none');
  const [pickerOpen, setPickerOpen] = useState(false);

  const [measure, setMeasure] = useState<UpsellPreviewMeasure | null>(null);
  const [serverIssues, setServerIssues] = useState<UpsellLintIssue[] | null>(null);
  const [serverCheck, setServerCheck] = useState<'idle' | 'running' | 'same' | 'different' | 'unavailable'>('idle');

  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [variantName, setVariantName] = useState('');
  const [variantOfferId, setVariantOfferId] = useState('');

  const presentation = detail?.presentation ?? null;
  const readOnly = presentation === null || presentation.status !== 'draft' || !rights.write;

  // Références lues par les enregistrements différés.
  const draftRef = useRef<Draft | null>(null);
  draftRef.current = draft;
  const dirtyRef = useRef(false);
  const editRef = useRef(0);
  const updatedAtRef = useRef<string | null>(null);
  const inFlight = useRef<Promise<boolean> | null>(null);
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const fields = useRef(new Map<string, HTMLTextAreaElement>());
  const pendingCaret = useRef<{ field: string; caret: number } | null>(null);
  const pendingFocus = useRef<string | null>(null);

  // ── Chargement ──
  useEffect(() => {
    let alive = true;
    setLoadError(null);
    void (async () => {
      try {
        const loaded = await upsellApi.presentations.get(presentationId);
        if (!alive) return;
        const stored = loaded.presentation;
        updatedAtRef.current = stored.updatedAt;
        let next = toDraft(stored);
        let restored = false;
        if (stored.status === 'draft' && rights.write) {
          const local = readLocalCopy(presentationId, stored.updatedAt);
          if (local !== null && JSON.stringify(local) !== JSON.stringify(next)) {
            next = local;
            restored = true;
          }
        }
        // Brouillon sans style complet : le style de départ est enregistré, pour que le
        // serveur contrôle à la publication ce que l'éditeur montre.
        const needsStyle = stored.status === 'draft' && rights.write && !isCompleteStyle(stored.style);
        setDetail(loaded);
        setDraft(next);
        dirtyRef.current = restored || needsStyle;
        setDirty(restored || needsStyle);
        if (restored || needsStyle) {
          editRef.current += 1;
          setEditCount((count) => count + 1);
        }
        setSave({ kind: 'idle' });
        setServerIssues(null);
        setServerCheck('idle');

        // Le reste nourrit l'écran sans le bloquer : chaque lecture peut manquer.
        void upsellApi.offers.get(stored.offerId).then(
          (result) => alive && setOffer(result.offer),
          () => alive && setOffer(null),
        );
        void upsellApi.offers.list().then(
          (result) => alive && setOffers(result.items),
          () => alive && setOffers([]),
        );
        if (stored.sourcePresentationId) {
          void upsellApi.presentations.get(stored.sourcePresentationId).then(
            (result) => alive && setSource(result.presentation),
            () => alive && setSource(null),
          );
        } else {
          setSource(null);
        }
        // Prix affiché du kit : lu par le serveur, pour que « sans code » montre le vrai prix barré.
        void upsellApi.presentations.preview({ presentationId, priceCase: 'no_code' }).then(
          (result) => {
            const { total, prix } = result.variables;
            if (alive && typeof total === 'number' && typeof prix === 'number' && total > prix) setKitCents(total - prix);
          },
          () => undefined,
        );
      } catch (error) {
        if (alive) setLoadError(errorText(error));
      }
    })();
    return () => {
      alive = false;
    };
  }, [presentationId, rights.write, reloadCount]);

  // ── Image ──
  const mediaId = draft?.mediaId ?? null;
  useEffect(() => {
    if (mediaId === null) {
      setMedia(null);
      setMediaState('none');
      return undefined;
    }
    let alive = true;
    setMediaState('loading');
    void loadMedia(mediaId).then((result) => {
      if (!alive) return;
      setMedia(result);
      setMediaState(result === null ? 'missing' : 'ready');
    });
    return () => {
      alive = false;
    };
  }, [mediaId, loadMedia]);

  // ── Saisie ──
  const edit = useCallback((change: (current: Draft) => Draft) => {
    if (readOnlyRef.current) return;
    setDraft((current) => (current === null ? current : change(current)));
    editRef.current += 1;
    dirtyRef.current = true;
    setDirty(true);
    setEditCount((count) => count + 1);
    setServerIssues(null);
    setServerCheck('idle');
  }, []);

  const setBlock = useCallback(
    (blockLocale: UpsellContentLocale, key: UpsellBlockKey, text: string) => {
      edit((current) => {
        const blocks: UpsellContentBlocks = { ...(current.content[blockLocale] ?? {}) };
        if (text === '') delete blocks[key];
        else blocks[key] = text;
        return { ...current, content: { ...current.content, [blockLocale]: blocks } };
      });
    },
    [edit],
  );

  // ── Enregistrement ──
  const saveNow = useCallback((): Promise<boolean> => {
    if (inFlight.current) return inFlight.current;
    const run = (async (): Promise<boolean> => {
      const current = draftRef.current;
      if (current === null || readOnlyRef.current || !dirtyRef.current) return true;
      const mark = editRef.current;
      setSave({ kind: 'saving' });
      try {
        const result = await upsellApi.presentations.update(presentationId, {
          name: current.name.trim() === '' ? undefined : current.name.trim(),
          template: current.template,
          content: current.content,
          style: current.style,
          mediaId: current.mediaId,
          expectedUpdatedAt: updatedAtRef.current ?? undefined,
        });
        updatedAtRef.current = result.presentation.updatedAt;
        setDetail((previous) => (previous === null ? previous : { ...previous, presentation: result.presentation }));
        if (editRef.current === mark) {
          dirtyRef.current = false;
          setDirty(false);
        }
        writeLocalCopy(presentationId, null);
        setSave({ kind: 'saved', at: timeFormat.format(new Date()) });
        // Une frappe est arrivée pendant l'envoi : l'enregistrement automatique repart pour elle.
        if (editRef.current !== mark) setEditCount((count) => count + 1);
        return editRef.current === mark;
      } catch (error) {
        // La saisie n'est jamais perdue : copie locale, reprise à la prochaine ouverture.
        writeLocalCopy(presentationId, draftRef.current, updatedAtRef.current);
        if (isUpsellApiError(error) && error.code === UPSELL_ERROR_CODES.staleVersion) {
          setSave({ kind: 'stale' });
        } else if (isUpsellApiError(error) && error.code === UPSELL_ERROR_CODES.presentationFrozen) {
          writeLocalCopy(presentationId, null);
          setSave({ kind: 'failed', message: upsellText('upsell.editeur.figee') });
          setReloadCount((count) => count + 1);
        } else {
          setSave({ kind: 'failed', message: errorText(error) });
        }
        return false;
      }
    })();
    inFlight.current = run;
    void run.finally(() => {
      if (inFlight.current === run) inFlight.current = null;
    });
    return run;
  }, [presentationId]);

  /** Enregistre jusqu'à ce qu'il ne reste rien à envoyer. Faux : l'enregistrement a échoué. */
  const flush = useCallback(async (): Promise<boolean> => {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (inFlight.current) await inFlight.current;
      if (!dirtyRef.current) return true;
      await saveNow();
    }
    return !dirtyRef.current;
  }, [saveNow]);

  // Automatique : 2 s après la dernière frappe.
  useEffect(() => {
    if (editCount === 0 || readOnly) return undefined;
    const timer = window.setTimeout(() => void saveNow(), autosaveDelayMs);
    return () => window.clearTimeout(timer);
  }, [editCount, readOnly, autosaveDelayMs, saveNow]);

  // Échec : nouvel essai dans 10 s.
  useEffect(() => {
    if (save.kind !== 'failed' || readOnly) return undefined;
    const timer = window.setTimeout(() => void saveNow(), RETRY_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [save, readOnly, saveNow]);

  // Quitter sans enregistrer : seulement si l'enregistrement automatique a échoué.
  useEffect(() => {
    if (save.kind !== 'failed' && save.kind !== 'stale') return undefined;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [save.kind]);

  // ── Conformité ──
  // 150 ms après la dernière frappe ; le premier contrôle, lui, n'attend pas.
  const linted = useDebounced(draft, LINT_DELAY_MS) ?? draft;
  const offerHasReference = offer ? offer.lines.some((line) => line.compareAtSource === 'main_net' || line.compareAtUnitPriceCents !== null) : true;
  const lintIssues = useMemo<UpsellLintIssue[]>(
    () => (linted === null ? [] : lintPresentation({ template: linted.template, content: linted.content, style: linted.style }, { offerHasReference })),
    [linted, offerHasReference],
  );

  const template = draft?.template ?? null;
  const reviewed = draft?.content.ar?._relu !== undefined;
  const presentationName = draft?.name ?? '';
  const measuredIssues = useMemo<UpsellComplianceIssue[]>(() => {
    const out: UpsellComplianceIssue[] = [];
    if (template === null) return out;
    if (measure !== null && measure.template === template && measure.maxHeight !== null && measure.maxHeight > measure.limit) {
      out.push({
        id: 'A3-hauteur',
        niveau: 'avertissement',
        bloc: null,
        langue: null,
        message: upsellExtraText('upsell.plus.editeur.regle.A3-hauteur.mesure', { n: measure.maxHeight, max: measure.limit }),
      });
    }
    if (template === 'carte_photo') {
      if (mediaState === 'none' || mediaState === 'missing') {
        out.push({
          id: 'D9-image',
          niveau: 'bloquant',
          bloc: 'image',
          langue: null,
          message: upsellExtraText(mediaState === 'none' ? 'upsell.plus.editeur.image.requise' : 'upsell.plus.editeur.image.introuvable'),
        });
      } else if (media !== null) {
        const problems = checkUpsellImage(media);
        if (problems.length > 0) {
          out.push({
            id: 'D9-image',
            niveau: 'avertissement',
            bloc: 'image',
            langue: null,
            message: `${problems.join(' ')} ${upsellText('upsell.editeur.regle.D9-image')}`,
          });
        }
      }
    }
    if (!reviewed) {
      out.push({
        id: UPSELL_REVIEW_RULE,
        niveau: 'avertissement',
        bloc: null,
        langue: 'ar',
        message: upsellText('upsell.alerte.A-UPS-06b', { nom: presentationName }),
      });
    }
    return out;
  }, [template, measure, mediaState, media, reviewed, presentationName]);

  const issues = useMemo<UpsellComplianceIssue[]>(
    () => [...(serverIssues ?? lintIssues), ...measuredIssues],
    [serverIssues, lintIssues, measuredIssues],
  );
  const counts = countComplianceIssues(issues);

  const issueOf = useCallback(
    (blockLocale: UpsellContentLocale, key: UpsellBlockKey): UpsellComplianceIssue | null => {
      const own = issues.filter((issue) => issue.bloc === key && issue.langue === blockLocale);
      return own.find((issue) => issue.niveau === 'bloquant') ?? own[0] ?? null;
    },
    [issues],
  );

  // ── Curseur ──
  useLayoutEffect(() => {
    const caret = pendingCaret.current;
    if (caret !== null) {
      pendingCaret.current = null;
      const element = fields.current.get(caret.field);
      if (element) {
        element.focus();
        element.setSelectionRange(caret.caret, caret.caret);
      }
    }
    const focus = pendingFocus.current;
    if (focus !== null) {
      const element = fields.current.get(focus);
      if (element) {
        pendingFocus.current = null;
        element.focus();
        element.setSelectionRange(element.value.length, element.value.length);
      }
    }
  });

  const insert = (name: UpsellTextVariable) => {
    if (draft === null || readOnly) return;
    const visible = UPSELL_TEMPLATE_BLOCKS[draft.template];
    const fallback = visible[0] === undefined ? null : fieldKey(locale, visible[0]);
    const target = activeField !== null && fields.current.has(activeField) ? activeField : fallback;
    if (target === null) return;
    const [targetLocale, targetKey] = target.split(':') as [UpsellContentLocale, UpsellBlockKey];
    const element = fields.current.get(target);
    const text = blockText(draft.content, targetLocale, targetKey);
    const start = element?.selectionStart ?? text.length;
    const end = element?.selectionEnd ?? start;
    const next = insertVariable(text, start, end, name);
    pendingCaret.current = { field: target, caret: next.caret };
    setActiveField(target);
    setBlock(targetLocale, targetKey, next.text);
  };

  const goToField = (bloc: string, langue: UpsellContentLocale) => {
    const key = fieldKey(langue, bloc as UpsellBlockKey);
    if (!bothLocales) setLocale(langue);
    setMobileTab('contenu');
    pendingFocus.current = key;
    setActiveField(key);
  };

  // ── Actions ──
  const navigate = (id: string) => {
    if (onNavigate) onNavigate(id);
    else window.location.assign(`${UPSELL_PRESENTATIONS_PATH}/${encodeURIComponent(id)}`);
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setActionError(null);
    try {
      await action();
    } catch (error) {
      setActionError(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  const publishBlockedReason =
    presentation === null || presentation.status !== 'draft'
      ? null
      : !rights.publish
        ? upsellText('upsell.commun.erreur.droit')
        : counts.blocking > 0
          ? upsellText('upsell.editeur.publier.bloque', { n: counts.blocking })
          : null;

  const askPublish = () => {
    if (presentation === null || presentation.status !== 'draft' || publishBlockedReason !== null) return;
    setActionError(null);
    setPending({ kind: 'publish' });
  };

  const publish = () =>
    run(async () => {
      if (!(await flush())) {
        setPending(null);
        return;
      }
      try {
        const result = await upsellApi.presentations.publish(presentationId, { expectedUpdatedAt: updatedAtRef.current ?? undefined });
        updatedAtRef.current = result.presentation.updatedAt;
        setDetail((previous) => (previous === null ? previous : { ...previous, presentation: result.presentation }));
        setDraft(toDraft(result.presentation));
        setPending(null);
        onPublished?.(result.presentation);
      } catch (error) {
        setPending(null);
        // Le serveur décide : ses refus s'affichent dans le même panneau.
        if (isUpsellApiError(error) && error.code === UPSELL_ERROR_CODES.contentLintFailed) {
          const received = (error.details as { issues?: unknown } | null | undefined)?.issues;
          setServerIssues(Array.isArray(received) ? (received as UpsellLintIssue[]) : []);
          setMobileTab('conformite');
          return;
        }
        if (isUpsellApiError(error) && error.code === UPSELL_ERROR_CODES.staleVersion) {
          setSave({ kind: 'stale' });
          return;
        }
        throw error;
      }
    });

  const createVersion = () =>
    run(async () => {
      const result = await upsellApi.presentations.create({ duplicateFrom: presentationId, asNewVersion: true });
      navigate(result.presentation.id);
    });

  const askVariant = () => {
    if (presentation === null || draft === null) return;
    setVariantName(upsellExtraText('upsell.plus.editeur.variante.nom_defaut', { nom: draft.name }).slice(0, 80));
    setVariantOfferId(presentation.offerId);
    setActionError(null);
    setPending({ kind: 'variant' });
  };

  const createVariant = () =>
    run(async () => {
      if (presentation === null) return;
      if (!(await flush())) return;
      const name = variantName.trim();
      const result = await upsellApi.presentations.create({
        duplicateFrom: presentationId,
        name: name === '' ? undefined : name,
        offerId: variantOfferId !== '' && variantOfferId !== presentation.offerId ? variantOfferId : undefined,
      });
      setPending(null);
      navigate(result.presentation.id);
    });

  const archive = () =>
    run(async () => {
      try {
        const result = await upsellApi.presentations.update(presentationId, { status: 'archived', expectedUpdatedAt: updatedAtRef.current ?? undefined });
        updatedAtRef.current = result.presentation.updatedAt;
        setDetail((previous) => (previous === null ? previous : { ...previous, presentation: result.presentation }));
      } finally {
        setPending(null);
      }
    });

  const remove = () =>
    run(async () => {
      try {
        await upsellApi.presentations.remove(presentationId);
        writeLocalCopy(presentationId, null);
        window.location.assign(UPSELL_PRESENTATIONS_PATH);
      } finally {
        setPending(null);
      }
    });

  const keepMine = () =>
    run(async () => {
      const fresh = await upsellApi.presentations.get(presentationId);
      updatedAtRef.current = fresh.presentation.updatedAt;
      dirtyRef.current = true;
      await saveNow();
    });

  const seeOther = () => {
    writeLocalCopy(presentationId, null);
    setReloadCount((count) => count + 1);
  };

  const checkWithServer = async () => {
    if (draft === null || presentation === null) return;
    setServerCheck('running');
    try {
      const result = await upsellApi.presentations.preview({
        template: draft.template,
        content: draft.content,
        style: draft.style,
        offerId: presentation.offerId,
        locale,
        priceCase: 'with_code',
      });
      const local = lintPresentation({ template: draft.template, content: draft.content, style: draft.style }, { offerHasReference });
      const signature = (list: readonly UpsellLintIssue[]) =>
        list
          .map((issue) => `${issue.id}|${issue.bloc ?? ''}|${issue.langue ?? ''}|${issue.message}`)
          .sort()
          .join('\n');
      if (signature(result.lint) === signature(local)) {
        setServerCheck('same');
      } else {
        // Une différence est un défaut à signaler, pas un cas normal : le serveur fait foi.
        setServerCheck('different');
        setServerIssues(result.lint);
      }
    } catch {
      setServerCheck('unavailable');
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!(event.metaKey || event.ctrlKey)) return;
    if (event.key === 's' || event.key === 'S') {
      event.preventDefault();
      void saveNow();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      askPublish();
    }
  };

  // ── Rendu ──
  if (loadError !== null) {
    return (
      <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800" data-testid="upsell-editor-error">
        <p>{loadError}</p>
        <button
          type="button"
          onClick={() => setReloadCount((count) => count + 1)}
          className="mt-2 rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm text-stone-700 hover:bg-stone-50"
        >
          {upsellText('upsell.commun.action.reessayer')}
        </button>
      </div>
    );
  }
  if (detail === null || draft === null || presentation === null) {
    return (
      <p className="text-sm text-stone-500" data-testid="upsell-editor-loading">
        {upsellText('upsell.commun.action.en_cours')}
      </p>
    );
  }

  const visibleBlocks = UPSELL_TEMPLATE_BLOCKS[draft.template];
  const requiredBlocks = UPSELL_REQUIRED_BLOCKS[draft.template];
  const shownLocales: readonly UpsellContentLocale[] = bothLocales ? UPSELL_CONTENT_LOCALES : [locale];
  // Blocs remplis que le gabarit choisi n'affiche pas : conservés en base, signalés ici.
  const keptBlocks = UPSELL_BLOCK_KEYS.filter(
    (key) => !visibleBlocks.includes(key) && UPSELL_CONTENT_LOCALES.some((entry) => blockText(draft.content, entry, key).trim() !== ''),
  );
  /** Variante : brouillon de version 1 issu d'une autre présentation. */
  const isVariant = source !== null && presentation.version === 1;
  const missingIn = (entry: UpsellContentLocale): boolean => requiredBlocks.some((key) => blockText(draft.content, entry, key).trim() === '');
  const isLine = draft.template === 'ligne_discrete';
  const borderLocked = isLine || draft.style.fond !== 'ivoire';
  const offerLine = offer?.lines[0] ?? null;
  const previewPresentation: UpsellPreviewPresentation = {
    template: draft.template,
    content: draft.content,
    style: draft.style,
    media: draft.template === 'carte_photo' && media !== null && media.src !== null ? { src: media.src, alt: media.alt } : null,
  };
  const servedBy: ServingExperimentWire[] = detail.servedBy;
  const title = `${draft.name} · v${presentation.version}`;
  const sameTypeOffers = offers.filter((entry) => entry.status !== 'archived' && (offer === null || entry.type === offer.type));
  const warnings = issues.filter((issue) => issue.niveau !== 'bloquant');
  const columnClass = (tab: typeof mobileTab): string => (mobileTab === tab ? 'block' : 'hidden md:block');

  return (
    <div className="space-y-4" data-testid="upsell-presentation-editor" data-status={presentation.status} onKeyDown={onKeyDown}>
      {embedded ? null : (
        <UpsellBreadcrumb items={[{ label: upsellText('upsell.presentations.titre'), href: UPSELL_PRESENTATIONS_PATH }, { label: title }]} />
      )}

      {/* En-tête : état, offre, emplacement, utilisation, actions */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1 text-sm text-stone-600">
          <p>
            <span
              data-testid="upsell-editor-status"
              className={`me-2 inline-block rounded-full px-2 py-0.5 text-xs font-medium ${
                presentation.status === 'published' ? 'bg-emerald-100 text-emerald-900' : 'bg-stone-200 text-stone-800'
              }`}
            >
              {statusLabel(presentation.status)}
            </span>
            {upsellText('upsell.presentations.col.offre')} :{' '}
            <a href={`${UPSELL_ADMIN_ROOT}/offers/${encodeURIComponent(presentation.offerId)}`} className="font-medium text-stone-900 underline underline-offset-2">
              {offer?.name ?? presentation.offerId}
            </a>
            <span className="mx-2" aria-hidden="true">
              ·
            </span>
            {upsellText('upsell.editeur.emplacement')}
          </p>
          <p>
            {upsellText('upsell.presentations.col.utilisee')} :{' '}
            {servedBy.length === 0
              ? '—'
              : servedBy.map((entry, index) => (
                  <span key={`${entry.experimentId}:${entry.armKey}`}>
                    {index > 0 ? ', ' : ''}
                    <a href={`${UPSELL_ADMIN_ROOT}/experiments/${encodeURIComponent(entry.experimentId)}`} className="underline underline-offset-2">
                      {entry.name}
                    </a>{' '}
                    ({upsellExtraText('upsell.plus.editeur.bras', { bras: entry.armKey })})
                  </span>
                ))}
          </p>
          {source !== null || detail.derived.length > 0 ? (
            <details className="text-xs" data-testid="upsell-editor-versions">
              <summary className="cursor-pointer font-medium text-stone-700">{upsellText('upsell.editeur.versions')}</summary>
              <ul className="mt-1 space-y-0.5">
                {[...(source ? [source] : []), ...detail.derived].map((entry) => (
                  <li key={entry.id}>
                    <a href={`${UPSELL_PRESENTATIONS_PATH}/${encodeURIComponent(entry.id)}`} className="underline underline-offset-2">
                      {entry.name} · v{entry.version}
                    </a>{' '}
                    — {statusLabel(entry.status)}
                    {source !== null && entry.id === source.id ? ` — ${upsellExtraText('upsell.plus.editeur.versions.source')}` : ''}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {rights.write ? (
            <button
              type="button"
              onClick={askVariant}
              disabled={busy}
              data-testid="upsell-editor-variant"
              className="rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm text-stone-700 hover:bg-stone-50 disabled:opacity-50"
            >
              {upsellText('upsell.editeur.dupliquer_variante')}
            </button>
          ) : null}
          {presentation.status === 'published' && rights.write ? (
            <button
              type="button"
              onClick={() => void createVersion()}
              disabled={busy}
              data-testid="upsell-editor-new-version"
              className="rounded-md bg-stone-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-stone-800 disabled:opacity-50"
            >
              {upsellText('upsell.editeur.nouvelle_version', { n: presentation.version + 1 })}
            </button>
          ) : null}
          {presentation.status !== 'archived' && (presentation.status === 'published' ? rights.publish : rights.write) ? (
            <button
              type="button"
              onClick={() => setPending({ kind: 'archive' })}
              disabled={busy}
              data-testid="upsell-editor-archive"
              className="rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm text-stone-700 hover:bg-stone-50 disabled:opacity-50"
            >
              {upsellText('upsell.commun.action.archiver')}
            </button>
          ) : null}
          {presentation.status === 'draft' && rights.delete ? (
            <button
              type="button"
              onClick={() => setPending({ kind: 'delete' })}
              disabled={busy}
              data-testid="upsell-editor-delete"
              className="rounded-md border border-rose-200 bg-white px-3 py-1.5 text-sm text-rose-800 hover:bg-rose-50 disabled:opacity-50"
            >
              {upsellText('upsell.commun.action.supprimer')}
            </button>
          ) : null}
        </div>
      </div>

      {presentation.status === 'published' ? (
        <p className="rounded-md border border-stone-200 bg-stone-50 px-3 py-2 text-sm text-stone-700" data-testid="upsell-editor-frozen">
          {upsellText('upsell.editeur.figee')}
          {servedBy.length > 0 ? ` ${upsellText('upsell.editeur.non_remplacee', { n: presentation.version })}` : ''}
        </p>
      ) : null}
      {presentation.status === 'draft' && !rights.write ? (
        <p className="rounded-md border border-stone-200 bg-stone-50 px-3 py-2 text-sm text-stone-700">{upsellText('upsell.commun.erreur.droit')}</p>
      ) : null}
      {source !== null && isVariant && presentation.status === 'draft' ? (
        <div className="rounded-md border border-stone-200 bg-stone-50 px-3 py-2 text-sm text-stone-700" data-testid="upsell-editor-variant-banner">
          <p>{upsellText('upsell.editeur.variante.bandeau', { nom: source.name, n: source.version })}</p>
          <p className="text-xs text-stone-500">{upsellText('upsell.editeur.variante.conseil')}</p>
        </div>
      ) : null}
      {actionError !== null ? (
        <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800" data-testid="upsell-editor-action-error">
          {actionError}
        </p>
      ) : null}

      {pending?.kind === 'publish' ? (
        <UpsellConfirm
          message={upsellText('upsell.editeur.confirmer.publier', { nom: draft.name, n: presentation.version })}
          confirmLabel={upsellText('upsell.editeur.publier')}
          busy={busy}
          onConfirm={() => void publish()}
          onCancel={() => setPending(null)}
        >
          {warnings.length > 0 ? (
            <ul className="mt-2 list-disc space-y-0.5 ps-5 text-xs" data-testid="upsell-publish-warnings">
              {warnings.map((issue, index) => (
                <li key={`${issue.id}:${index}`}>
                  <span className="font-mono">{issue.id}</span> — {issue.message}
                </li>
              ))}
            </ul>
          ) : null}
        </UpsellConfirm>
      ) : null}
      {pending?.kind === 'archive' ? (
        <UpsellConfirm
          message={upsellExtraText('upsell.plus.presentations.confirmer.archiver', { nom: draft.name, n: presentation.version })}
          confirmLabel={upsellText('upsell.commun.action.archiver')}
          busy={busy}
          danger
          onConfirm={() => void archive()}
          onCancel={() => setPending(null)}
        />
      ) : null}
      {pending?.kind === 'delete' ? (
        <UpsellConfirm
          message={upsellExtraText('upsell.plus.presentations.confirmer.supprimer', { nom: draft.name })}
          confirmLabel={upsellText('upsell.commun.action.supprimer')}
          busy={busy}
          danger
          onConfirm={() => void remove()}
          onCancel={() => setPending(null)}
        />
      ) : null}
      {pending?.kind === 'variant' ? (
        <UpsellConfirm
          message={upsellText('upsell.editeur.variante.conseil')}
          confirmLabel={upsellText('upsell.editeur.dupliquer_variante')}
          busy={busy}
          onConfirm={() => void createVariant()}
          onCancel={() => setPending(null)}
        >
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <label className="block text-xs font-medium text-stone-700">
              {upsellExtraText('upsell.plus.editeur.variante.nom')}
              <input
                type="text"
                value={variantName}
                maxLength={80}
                onChange={(event) => setVariantName(event.target.value)}
                data-testid="upsell-variant-name"
                className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-sm text-stone-900"
              />
            </label>
            {sameTypeOffers.length > 1 ? (
              <label className="block text-xs font-medium text-stone-700">
                {upsellText('upsell.presentations.col.offre')}
                <select
                  value={variantOfferId}
                  onChange={(event) => setVariantOfferId(event.target.value)}
                  className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-sm text-stone-900"
                >
                  {sameTypeOffers.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
        </UpsellConfirm>
      ) : null}

      {/* Sous 768 px : trois onglets, avec le compte d'erreurs sur le troisième */}
      <div role="group" aria-label={upsellText('upsell.presentations.col.presentation')} className="flex gap-1 border-b border-stone-200 md:hidden">
        {(
          [
            ['contenu', upsellText('upsell.editeur.contenu')],
            ['apercu', upsellText('upsell.editeur.apercu')],
            ['conformite', counts.blocking > 0 ? `${upsellText('upsell.editeur.conformite')} (${counts.blocking})` : upsellText('upsell.editeur.conformite')],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={mobileTab === key}
            onClick={() => setMobileTab(key)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${mobileTab === key ? 'border-stone-900 font-medium text-stone-900' : 'border-transparent text-stone-600'}`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="grid gap-4 md:grid-cols-[380px_minmax(0,1fr)] xl:grid-cols-[380px_minmax(0,1fr)_300px]">
        {/* ── Contenu ── */}
        <section
          aria-label={upsellText('upsell.editeur.contenu')}
          className={`${columnClass('contenu')} space-y-5 rounded-lg border border-stone-200 bg-white p-4`}
          data-testid="upsell-editor-content"
        >
          <label className="block text-xs font-medium text-stone-700">
            {upsellExtraText('upsell.plus.editeur.nom')}
            <input
              type="text"
              value={draft.name}
              maxLength={80}
              readOnly={readOnly}
              onChange={(event) => edit((current) => ({ ...current, name: event.target.value }))}
              onBlur={() => void saveNow()}
              data-testid="upsell-editor-name"
              className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-sm text-stone-900 read-only:bg-stone-50 read-only:text-stone-600"
            />
          </label>

          <div data-testid="upsell-editor-templates">
            <Choice
              legend={upsellText('upsell.editeur.gabarit')}
              name={`${baseId}-template`}
              value={draft.template}
              disabled={readOnly}
              onChange={(next) => edit((current) => ({ ...current, template: next }))}
              options={UPSELL_TEMPLATES.map((value) => ({
                value,
                label: upsellText(`upsell.editeur.gabarit.${value}`),
                hint: upsellText(`upsell.editeur.gabarit.${value}.aide`),
              }))}
            />
            {keptBlocks.length > 0 ? (
              <p className="mt-2 text-xs text-stone-500" data-testid="upsell-editor-kept">
                {upsellExtraText('upsell.plus.editeur.gabarit.conserves', {
                  gabarit: upsellText(`upsell.editeur.gabarit.${draft.template}`),
                  blocs: keptBlocks.map((key) => upsellText(`upsell.editeur.bloc.${key}`)).join(', '),
                })}
              </p>
            ) : null}
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-stone-500">{upsellText('upsell.editeur.textes')}</h2>
              <label className="flex items-center gap-1.5 text-xs text-stone-700">
                <input type="checkbox" checked={bothLocales} onChange={(event) => setBothLocales(event.target.checked)} data-testid="upsell-editor-both" />
                {upsellText('upsell.editeur.deux_langues')}
              </label>
            </div>
            {bothLocales ? null : (
              <div role="group" aria-label={upsellText('upsell.editeur.apercu.langue')} className="inline-flex overflow-hidden rounded-md border border-stone-300">
                {UPSELL_CONTENT_LOCALES.map((entry) => (
                  <button
                    key={entry}
                    type="button"
                    aria-pressed={locale === entry}
                    onClick={() => setLocale(entry)}
                    data-testid={`upsell-editor-locale-${entry}`}
                    lang={entry}
                    className={`px-3 py-1 text-xs font-medium ${locale === entry ? 'bg-stone-900 text-white' : 'bg-white text-stone-700 hover:bg-stone-50'}`}
                  >
                    {upsellText(`upsell.editeur.langue.${entry}`)}
                    {missingIn(entry) ? (
                      <span className="ms-1 text-amber-500" data-testid={`upsell-editor-locale-missing-${entry}`} title={upsellText('upsell.presentations.erreurs', { n: 1 })}>
                        ●
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
            )}
            {bothLocales || locale === 'ar' ? (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-900">
                <p>{upsellText('upsell.editeur.darija.rappel')}</p>
                <label className="mt-1 flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={reviewed}
                    disabled={readOnly}
                    data-testid="upsell-editor-reviewed"
                    onChange={(event) => {
                      const checked = event.target.checked;
                      edit((current) => {
                        const blocks: UpsellContentBlocks = { ...(current.content.ar ?? {}) };
                        if (checked) blocks._relu = { par: upsellExtraText('upsell.plus.editeur.darija.relu_par'), le: new Date().toISOString().slice(0, 10) };
                        else delete blocks._relu;
                        return { ...current, content: { ...current.content, ar: blocks } };
                      });
                    }}
                  />
                  {upsellText('upsell.editeur.darija.relu')}
                </label>
              </div>
            ) : null}

            {visibleBlocks.map((key) => (
              <div key={key} className={bothLocales ? 'grid gap-2 sm:grid-cols-2' : undefined}>
                {shownLocales.map((entry) => {
                  const id = fieldKey(entry, key);
                  return (
                    <BlockField
                      key={id}
                      id={`${baseId}-${entry}-${key}`}
                      blockKey={key}
                      locale={entry}
                      value={blockText(draft.content, entry, key)}
                      readOnly={readOnly}
                      required={requiredBlocks.includes(key)}
                      showLocale={bothLocales}
                      issue={issueOf(entry, key)}
                      original={isVariant && source !== null ? blockText(source.content ?? {}, entry, key) : null}
                      register={(element) => {
                        if (element) fields.current.set(id, element);
                        else fields.current.delete(id);
                      }}
                      onFocus={() => setActiveField(id)}
                      onBlur={() => void saveNow()}
                      onChange={(text) => setBlock(entry, key, text)}
                    />
                  );
                })}
              </div>
            ))}

            <div data-testid="upsell-editor-variables">
              <p className="mb-1.5 text-xs font-medium text-stone-600">{upsellText('upsell.editeur.variables')}</p>
              <div className="flex flex-wrap gap-1.5">
                {OFFERED_VARIABLES.map((name) => (
                  <button
                    key={name}
                    type="button"
                    disabled={readOnly}
                    // Le champ garde le curseur : l'appui sur la pastille ne le lui prend pas.
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => insert(name)}
                    data-testid={`upsell-variable-${name}`}
                    title={`{{${name}}}`}
                    className="rounded-full border border-stone-300 bg-stone-100 px-2 py-0.5 text-xs text-stone-800 hover:border-stone-500 disabled:opacity-50"
                  >
                    {upsellText(`upsell.editeur.variable.${name}`)} <span className="font-mono text-[11px] text-stone-500">{`{{${name}}}`}</span>
                  </button>
                ))}
                <button
                  type="button"
                  disabled
                  title={upsellExtraText('upsell.plus.editeur.variable.taux_prise.non_mesure')}
                  className="rounded-full border border-stone-200 bg-stone-50 px-2 py-0.5 font-mono text-[11px] text-stone-400"
                >
                  {'{{taux_prise}}'}
                </button>
              </div>
              <p className="mt-1 text-[11px] text-stone-500">{upsellExtraText('upsell.plus.editeur.variable.taux_prise.non_mesure')}</p>
            </div>
          </div>

          {draft.template === 'carte_photo' ? (
            <div className="space-y-2" data-testid="upsell-editor-image" data-media-state={mediaState}>
              <h2 className="text-xs font-semibold uppercase tracking-wide text-stone-500">{upsellText('upsell.editeur.image')}</h2>
              <div className="flex items-center gap-3">
                {media !== null && media.src !== null ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={media.src} alt="" width={56} height={56} className="h-14 w-14 rounded-lg border border-stone-200 object-cover" />
                ) : (
                  <div className="flex h-14 w-14 items-center justify-center rounded-lg border border-dashed border-stone-300 bg-stone-100 text-center text-[10px] text-stone-500">
                    {mediaState === 'missing' ? upsellExtraText('upsell.plus.editeur.image.introuvable') : '—'}
                  </div>
                )}
                <div className="space-y-1">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() => setPickerOpen(true)}
                      data-testid="upsell-editor-pick-media"
                      className="rounded-md border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
                    >
                      {upsellText('upsell.editeur.image.choisir')}
                    </button>
                    {draft.mediaId !== null && !readOnly ? (
                      <button
                        type="button"
                        onClick={() => {
                          edit((current) => ({ ...current, mediaId: null }));
                          void saveNow();
                        }}
                        className="rounded-md border border-stone-300 bg-white px-3 py-1.5 text-xs text-stone-700 hover:bg-stone-50"
                      >
                        {upsellExtraText('upsell.plus.editeur.image.retirer')}
                      </button>
                    ) : null}
                  </div>
                  {media !== null ? (
                    <p className="text-[11px] text-stone-500" data-testid="upsell-editor-image-facts">
                      {upsellExtraText('upsell.plus.editeur.image.mesure', {
                        l: media.width ?? '?',
                        h: media.height ?? '?',
                        k: media.sizeBytes === null ? '?' : Math.ceil(media.sizeBytes / 1024),
                      })}
                    </p>
                  ) : null}
                </div>
              </div>
              <p className="text-xs text-stone-500">{upsellText('upsell.editeur.image.aide')}</p>
              {issues
                .filter((issue) => issue.id === 'D9-image')
                .map((issue) => (
                  <p
                    key={issue.message}
                    className={`text-xs ${issue.niveau === 'bloquant' ? 'text-rose-700' : 'text-amber-800'}`}
                    data-testid="upsell-editor-image-issue"
                    data-level={issue.niveau}
                  >
                    <span aria-hidden="true">{issue.niveau === 'bloquant' ? '✕ ' : '▲ '}</span>
                    {issue.message}
                  </p>
                ))}
            </div>
          ) : null}

          <div className="space-y-3" data-testid="upsell-editor-style">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-stone-500">{upsellText('upsell.editeur.style')}</h2>
            <Choice
              legend={upsellText('upsell.editeur.style.fond')}
              name={`${baseId}-fond`}
              value={isLine ? 'ivoire' : draft.style.fond}
              disabled={readOnly || isLine}
              columns={4}
              // Un seul trait distinctif (AR17) : un fond autre que l'ivoire retire la bordure.
              onChange={(next) => edit((current) => ({ ...current, style: { ...current.style, fond: next, bordure: next === 'ivoire' ? current.style.bordure : 'aucune' } }))}
              options={UPSELL_STYLE_FONDS.map((value) => ({ value, label: upsellText(`upsell.editeur.style.fond.${value}`) }))}
            />
            <Choice
              legend={upsellText('upsell.editeur.style.bordure')}
              name={`${baseId}-bordure`}
              value={borderLocked ? 'aucune' : draft.style.bordure}
              disabled={readOnly || borderLocked}
              columns={3}
              onChange={(next) => edit((current) => ({ ...current, style: { ...current.style, bordure: next } }))}
              options={UPSELL_STYLE_BORDURES.map((value) => ({ value, label: upsellText(`upsell.editeur.style.bordure.${value}`) }))}
            />
            {borderLocked && !isLine ? (
              <p className="text-xs text-stone-500" data-testid="upsell-editor-one-trait">
                {upsellText('upsell.editeur.style.un_trait')}
              </p>
            ) : null}
            <Choice
              legend={upsellText('upsell.editeur.style.accent')}
              name={`${baseId}-accent`}
              value={draft.style.accent}
              disabled={readOnly}
              columns={3}
              onChange={(next) => edit((current) => ({ ...current, style: { ...current.style, accent: next } }))}
              options={UPSELL_STYLE_ACCENTS.map((value) => ({ value, label: upsellText(`upsell.editeur.style.accent.${value}`) }))}
            />
            <p className="text-xs text-stone-500">{upsellExtraText('upsell.plus.editeur.style.liste_fermee')}</p>
          </div>
        </section>

        {/* ── Aperçu ── */}
        <section
          aria-label={upsellText('upsell.editeur.apercu')}
          className={`${columnClass('apercu')} min-w-0 space-y-3 rounded-lg border border-stone-200 bg-stone-50 p-4`}
          data-testid="upsell-editor-preview"
        >
          <h2 className="text-xs font-semibold uppercase tracking-wide text-stone-500">{upsellText('upsell.editeur.apercu')}</h2>
          <PhonePreview
            presentation={previewPresentation}
            offerLine={offerLine}
            kitCents={kitCents}
            onMeasure={setMeasure}
            measureElement={measureElement}
            initialLocale={locale}
          />
          <div className="text-center">
            <button
              type="button"
              onClick={() => void checkWithServer()}
              disabled={serverCheck === 'running'}
              data-testid="upsell-editor-server-check"
              className="rounded-md border border-stone-300 bg-white px-3 py-1.5 text-xs text-stone-700 hover:bg-stone-50 disabled:opacity-50"
            >
              {upsellText('upsell.editeur.apercu.serveur')}
            </button>
            {serverCheck === 'same' || serverCheck === 'different' || serverCheck === 'unavailable' ? (
              <p className="mt-1 text-xs text-stone-600" data-testid="upsell-editor-server-result" data-result={serverCheck}>
                {upsellExtraText(SERVER_CHECK_TEXT[serverCheck])}
              </p>
            ) : null}
          </div>
        </section>

        {/* ── Conformité ── */}
        <div className={`${columnClass('conformite')} md:col-span-2 xl:col-span-1`}>
          <CompliancePanel issues={issues} measure={measure} fromServer={serverIssues !== null} onGoToField={goToField} />
        </div>
      </div>

      {/* Pied : état de l'enregistrement, enregistrer, publier */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 pt-3">
        <div className="text-sm" data-testid="upsell-editor-save-state" data-state={save.kind} aria-live="polite">
          {save.kind === 'stale' ? (
            <span className="text-rose-800">
              {upsellText('upsell.commun.erreur.modifie_ailleurs')}{' '}
              <button type="button" onClick={seeOther} disabled={busy} className="underline underline-offset-2" data-testid="upsell-editor-see-other">
                {upsellExtraText('upsell.plus.editeur.conflit.voir')}
              </button>{' '}
              <button type="button" onClick={() => void keepMine()} disabled={busy} className="underline underline-offset-2" data-testid="upsell-editor-keep-mine">
                {upsellExtraText('upsell.plus.editeur.conflit.garder')}
              </button>
            </span>
          ) : save.kind === 'failed' ? (
            <span className="text-rose-800">
              {upsellText('upsell.editeur.echec_auto')} <span className="text-xs">({save.message})</span>{' '}
              <button type="button" onClick={() => void saveNow()} className="underline underline-offset-2">
                {upsellText('upsell.commun.action.reessayer')}
              </button>
            </span>
          ) : save.kind === 'saving' ? (
            <span className="text-stone-500">{upsellText('upsell.commun.action.en_cours')}</span>
          ) : dirty ? (
            <span className="text-stone-600">{upsellText('upsell.commun.non_enregistre')}</span>
          ) : save.kind === 'saved' ? (
            <span className="text-stone-500">{upsellText('upsell.commun.enregistre_a', { heure: save.at })}</span>
          ) : null}
        </div>
        {presentation.status === 'draft' ? (
          <div className="flex flex-wrap items-center gap-2">
            {publishBlockedReason !== null ? (
              <span className="text-xs text-stone-600" id={`${baseId}-publish-reason`} data-testid="upsell-editor-publish-reason">
                {publishBlockedReason}
              </span>
            ) : null}
            {rights.write ? (
              <button
                type="button"
                onClick={() => void saveNow()}
                disabled={!dirty || save.kind === 'saving'}
                data-testid="upsell-editor-save"
                className="rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm text-stone-700 hover:bg-stone-50 disabled:opacity-50"
              >
                {upsellText('upsell.commun.action.enregistrer')}
              </button>
            ) : null}
            <button
              type="button"
              onClick={askPublish}
              disabled={publishBlockedReason !== null || busy}
              aria-describedby={publishBlockedReason !== null ? `${baseId}-publish-reason` : undefined}
              data-testid="upsell-editor-publish"
              className="rounded-md bg-stone-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {upsellText('upsell.editeur.publier')}
            </button>
          </div>
        ) : null}
      </div>

      {pickerOpen ? (
        <MediaPickerDrawer
          slotKey="upsell"
          slotLabel={draft.name}
          acceptKinds={IMAGE_ONLY}
          onClose={() => setPickerOpen(false)}
          onPick={(pickedId) => {
            setPickerOpen(false);
            edit((current) => ({ ...current, mediaId: pickedId }));
          }}
        />
      ) : null}
    </div>
  );
}
