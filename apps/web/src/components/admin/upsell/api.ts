/**
 * Client des routes `/api/admin/upsell/*` (UPS-042).
 *
 * Tous les écrans de l'atelier passent par ici. Une réponse en erreur devient
 * une `UpsellApiError` qui porte le CODE rendu par le serveur (`upsell_*`,
 * `unauthorized`, `validation_failed`…), son code HTTP et ses détails : jamais
 * un message générique. Le texte à afficher se choisit avec
 * `upsellErrorTextKey(code)` de `texts.ts`.
 *
 * Aucune logique de droit ici : le serveur décide (roles.md §5).
 */
import type {
  UpsellContent,
  UpsellContentLocale,
  UpsellDevice,
  UpsellEligibility,
  UpsellLocale,
  UpsellOfferLine,
  UpsellOfferStatus,
  UpsellOfferType,
  UpsellPlacement,
  UpsellPresentationStatus,
  UpsellPriceCase,
  UpsellStrategy,
  UpsellStyle,
  UpsellTemplate,
  UpsellExperimentStatus,
  UpsellArmStatus,
} from '@/lib/upsell/contracts';
import type { UpsellLintIssue } from '@/lib/upsell/content-lint';
import type { UpsellResolvedContent } from '@/lib/upsell/content';
import type {
  UpsellArmRow,
  UpsellDecisionLogRow,
  UpsellExperimentRow,
  UpsellOfferRow,
  UpsellPresentationRow,
  UpsellSettingsRow,
} from '@/lib/upsell/db/schema';
import type { UpsellArmStats, UpsellCounts, UpsellIndicators, UpsellStatsExclusions } from '@/lib/upsell/stats/queries';

export const UPSELL_API_BASE = '/api/admin/upsell';

/** Codes posés par le client quand le serveur n'a rien dit de lisible. */
export const UPSELL_API_CLIENT_CODES = {
  /** L'appel n'est pas parti ou n'a pas eu de réponse. */
  network: 'network_error',
  /** Réponse en erreur sans corps `{ error: { code } }`. */
  unreadable: 'unreadable_response',
} as const;

/** Une ligne de la base telle qu'elle arrive en JSON : les dates sont des chaînes ISO. */
export type Wire<T> = T extends Date
  ? string
  : T extends Map<unknown, unknown>
    ? never
    : T extends readonly (infer U)[]
      ? Wire<U>[]
      : T extends object
        ? { [K in keyof T]: Wire<T[K]> }
        : T;

export class UpsellApiError extends Error {
  /** Code du serveur (`upsell_stale_version`, `unauthorized`…) ou code du client. */
  readonly code: string;
  /** Code HTTP ; 0 si l'appel n'a pas eu de réponse. */
  readonly status: number;
  readonly details: unknown;

  constructor(code: string, status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'UpsellApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function isUpsellApiError(error: unknown): error is UpsellApiError {
  return error instanceof UpsellApiError;
}

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
type Query = Readonly<Record<string, string | number | boolean | null | undefined>>;

function withQuery(path: string, query?: Query): string {
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const text = params.toString();
  return text === '' ? path : `${path}?${text}`;
}

function readError(payload: unknown): { code: string; message: string; details?: unknown } | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const error = (payload as { error?: unknown }).error;
  if (typeof error !== 'object' || error === null) return null;
  const { code, message, details } = error as { code?: unknown; message?: unknown; details?: unknown };
  if (typeof code !== 'string' || code === '') return null;
  return { code, message: typeof message === 'string' ? message : code, details };
}

/**
 * Appelle une route de l'atelier. Rend le corps JSON d'une réponse 2xx ; lève
 * une `UpsellApiError` sinon.
 */
export async function upsellApiCall<T>(method: Method, path: string, options: { query?: Query; body?: unknown } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(withQuery(`${UPSELL_API_BASE}${path}`, options.query), {
      method,
      credentials: 'include',
      headers: options.body === undefined ? undefined : { 'content-type': 'application/json' },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch (cause) {
    throw new UpsellApiError(UPSELL_API_CLIENT_CODES.network, 0, cause instanceof Error ? cause.message : 'Appel sans réponse');
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const error = readError(payload);
    if (error) throw new UpsellApiError(error.code, response.status, error.message, error.details);
    throw new UpsellApiError(UPSELL_API_CLIENT_CODES.unreadable, response.status, `HTTP ${response.status}`);
  }
  return payload as T;
}

// ─── Formes des corps et des réponses ────────────────────────────────────────

/** `updatedAt` lu avant l'écriture : un écart rend 409 `upsell_stale_version`. */
interface Versioned {
  expectedUpdatedAt?: string;
}

export type OfferWire = Wire<UpsellOfferRow>;
export type PresentationWire = Wire<UpsellPresentationRow>;
export type ExperimentWire = Wire<UpsellExperimentRow>;
export type ArmWire = Wire<UpsellArmRow>;
export type DecisionLogWire = Wire<UpsellDecisionLogRow>;
export type SettingsWire = Wire<UpsellSettingsRow>;

export interface OfferInput {
  key: string;
  name: string;
  type: UpsellOfferType;
  lines: UpsellOfferLine[];
  eligibility?: Partial<UpsellEligibility>;
  crmLabel: string;
  maxPerOrder?: number;
}
/** « Dupliquer » une offre : brouillon neuf aux mêmes lignes, sous une autre clé. */
export interface OfferDuplicateInput {
  duplicateFrom: string;
  key: string;
  name?: string;
}
export type OfferPatch = Partial<OfferInput> & Versioned & { status?: UpsellOfferStatus };

/** Expérience qui sert un objet (pour « utilisée par »). */
export interface ServingExperimentWire {
  experimentId: string;
  key: string;
  name: string;
  status: UpsellExperimentStatus;
  armKey: string;
}

export interface OfferDetail {
  offer: OfferWire;
  served: boolean;
  servedBy: ServingExperimentWire[];
  presentations: PresentationWire[];
}

export interface PresentationInput {
  offerId: string;
  name: string;
  template: UpsellTemplate;
  placement?: UpsellPlacement;
  content?: UpsellContent;
  style?: Partial<UpsellStyle>;
  mediaId?: string | null;
}
/** Dupliquer en variante, ou (avec `asNewVersion`) créer la version suivante d'une publiée. */
export interface PresentationDuplicateInput {
  duplicateFrom: string;
  asNewVersion?: boolean;
  name?: string;
  offerId?: string;
}
export type PresentationPatch = Partial<PresentationInput> & Versioned & { status?: Extract<UpsellPresentationStatus, 'archived'> };

export interface PresentationDetail {
  presentation: PresentationWire;
  served: boolean;
  servedBy: ServingExperimentWire[];
  derived: PresentationWire[];
  lint: UpsellLintIssue[];
}

export interface PreviewInput {
  /** Une présentation rangée, ou bien un contenu en cours de saisie (`template`, `content`, `style`). */
  presentationId?: string;
  template?: UpsellTemplate;
  content?: UpsellContent;
  style?: Partial<UpsellStyle>;
  offerId?: string;
  locale?: UpsellLocale;
  priceCase?: UpsellPriceCase;
}
export interface PreviewResult {
  template: UpsellTemplate;
  locale: UpsellContentLocale;
  priceCase: UpsellPriceCase;
  /** Valeurs d'exemple des variables, montants en centimes. */
  variables: Record<string, number | string | null>;
  resolved: UpsellResolvedContent;
  lint: UpsellLintIssue[];
  blocking: boolean;
}

export interface ArmInput {
  key: string;
  label: string;
  isControl: boolean;
  /** Identifiant `upr_…` d'une présentation ; nul pour le témoin. */
  presentationId: string | null;
  baseWeightBp: number;
}
export interface ExperimentInput {
  key: string;
  name: string;
  placement?: UpsellPlacement;
  strategy?: UpsellStrategy;
  strategyConfig?: Record<string, unknown>;
  holdoutPct?: number;
  autoSwitch?: boolean;
  minDays?: number;
  minPerArm?: number;
  arms: ArmInput[];
}
/** Brouillon : tout champ de `ExperimentInput`. Lancée : `armStatus` ou `deliveryCheck` (droit `publish`). */
export type ExperimentPatch = Partial<ExperimentInput> &
  Versioned & {
    armStatus?: { armId: string; status: Extract<UpsellArmStatus, 'active' | 'paused'>; reason?: string };
    deliveryCheck?: {
      deliveredTwoKitsPct: number;
      deliveredOneKitPct: number;
      removedAtCall: number;
      verdict: 'confirm' | 'rollback';
      note?: string;
    };
  };

export interface ExperimentDetail {
  experiment: ExperimentWire;
  arms: ArmWire[];
  log: DecisionLogWire[];
}

export const UPSELL_EXPERIMENT_ACTIONS = ['start', 'pause', 'resume', 'stop', 'declare-winner', 'rollback'] as const;
export type UpsellExperimentAction = (typeof UPSELL_EXPERIMENT_ACTIONS)[number];
export interface ExperimentActionInput extends Versioned {
  /** `declare-winner` : le bras retenu. */
  armId?: string;
  reason?: string;
  /** `declare-winner` avant les seuils : « en connaissance de cause ». */
  beforeThresholds?: boolean;
}

export interface StatsQuery {
  experiment: string;
  /** Bornes sur la date d'affectation, ISO. */
  from?: string;
  to?: string;
  locale?: UpsellLocale;
  device?: UpsellDevice;
  /** `all` compte aussi les fiches de moins de 60 minutes (défaut : fiches mûres). */
  maturity?: 'mature' | 'all';
}
export interface StatsResult {
  experimentId: string;
  generatedAt: string;
  mature: boolean;
  arms: UpsellArmStats[];
  total: UpsellCounts & UpsellIndicators;
  exclusions: UpsellStatsExclusions;
}

export interface SettingsResult {
  settings: SettingsWire;
  /** Coupe-circuit du serveur (`CHECKOUT_UPSELL`), en lecture seule. */
  serverSwitch: 'on' | 'off';
}
export interface SettingsPatch extends Versioned {
  enabled?: boolean;
  holdoutDefaultPct?: number;
  guardrailDropBp?: number;
}

// ─── Appels ──────────────────────────────────────────────────────────────────

const id = (value: string): string => encodeURIComponent(value);

export const upsellApi = {
  offers: {
    list: (query: { status?: UpsellOfferStatus } = {}) => upsellApiCall<{ items: OfferWire[]; total: number }>('GET', '/offers', { query }),
    get: (offerId: string) => upsellApiCall<OfferDetail>('GET', `/offers/${id(offerId)}`),
    create: (body: OfferInput | OfferDuplicateInput) => upsellApiCall<{ offer: OfferWire }>('POST', '/offers', { body }),
    update: (offerId: string, body: OfferPatch) => upsellApiCall<{ offer: OfferWire }>('PATCH', `/offers/${id(offerId)}`, { body }),
    remove: (offerId: string) => upsellApiCall<{ deleted: { id: string } }>('DELETE', `/offers/${id(offerId)}`),
  },
  presentations: {
    list: (query: { offer?: string; status?: UpsellPresentationStatus } = {}) =>
      upsellApiCall<{ items: PresentationWire[]; total: number }>('GET', '/presentations', { query }),
    get: (presentationId: string) => upsellApiCall<PresentationDetail>('GET', `/presentations/${id(presentationId)}`),
    create: (body: PresentationInput | PresentationDuplicateInput) =>
      upsellApiCall<{ presentation: PresentationWire }>('POST', '/presentations', { body }),
    update: (presentationId: string, body: PresentationPatch) =>
      upsellApiCall<{ presentation: PresentationWire }>('PATCH', `/presentations/${id(presentationId)}`, { body }),
    remove: (presentationId: string) => upsellApiCall<{ deleted: { id: string } }>('DELETE', `/presentations/${id(presentationId)}`),
    publish: (presentationId: string, body: Versioned = {}) =>
      upsellApiCall<{ presentation: PresentationWire; lint: UpsellLintIssue[] }>('POST', `/presentations/${id(presentationId)}/publish`, { body }),
    preview: (body: PreviewInput) => upsellApiCall<PreviewResult>('POST', '/preview', { body }),
  },
  experiments: {
    list: (query: { status?: UpsellExperimentStatus } = {}) =>
      upsellApiCall<{ items: ExperimentWire[]; total: number }>('GET', '/experiments', { query }),
    get: (experimentId: string) => upsellApiCall<ExperimentDetail>('GET', `/experiments/${id(experimentId)}`),
    create: (body: ExperimentInput) => upsellApiCall<ExperimentDetail>('POST', '/experiments', { body }),
    update: (experimentId: string, body: ExperimentPatch) => upsellApiCall<ExperimentDetail>('PATCH', `/experiments/${id(experimentId)}`, { body }),
    act: (experimentId: string, action: UpsellExperimentAction, body: ExperimentActionInput = {}) =>
      upsellApiCall<ExperimentDetail>('POST', `/experiments/${id(experimentId)}/${action}`, { body }),
  },
  stats: (query: StatsQuery) => upsellApiCall<StatsResult>('GET', '/stats', { query: { ...query } }),
  settings: {
    get: () => upsellApiCall<SettingsResult>('GET', '/settings'),
    update: (body: SettingsPatch) => upsellApiCall<SettingsResult>('PATCH', '/settings', { body }),
  },
} as const;

// ─── Statistiques : ce que le moteur rend (décision CO-34) ───────────────────
// Ajout en fin de fichier, sans rien renommer : `StatsResult` est complétée par fusion de
// déclaration. Types seulement : rien du serveur n'entre dans le navigateur.

/** Sortie de `decide` pour l'expérience entière : bras en tête, blocages, alertes, répartition. */
export type StatsEngine = import('@/lib/upsell/experiment/readings').UpsellExperimentEngine;
/** Par bras : probabilité d'être le meilleur, écart au témoin et son intervalle à 95 %, garde-fou. */
export type StatsEngineArm = import('@/lib/upsell/experiment/readings').UpsellExperimentEngineArm;

export interface StatsResult {
  /**
   * Chiffres du moteur, toujours sur l'expérience entière (les filtres de la requête ne s'y
   * appliquent pas). `null` : brouillon, expérience jamais lancée, ou calcul en échec.
   * Facultatif dans le type pour les réponses construites avant CO-34 ; la route le rend toujours.
   */
  engine?: StatsEngine | null;
}
