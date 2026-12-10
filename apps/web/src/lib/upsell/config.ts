/**
 * Coupe-circuit serveur de l'upsell « 2e kit » et constantes du module (UPS-005).
 *
 * Deux interrupteurs (D16) ; l'upsell n'est servi que si LES DEUX l'autorisent :
 *   1. la variable serveur `CHECKOUT_UPSELL` — lue ici, sans aucune requête ;
 *   2. `upsell_settings.enabled` — lu en base par le dépôt des réglages.
 * Ordre de lecture côté serveur : la variable d'abord, la base ensuite.
 *
 * Ce fichier n'importe ni la base, ni le journal du serveur (`logging/logger`
 * dépend de `node:async_hooks`) : il reste importable par tout le tunnel. Le
 * journal d'une valeur inconnue part sur le même canal (`console.warn`, une
 * ligne JSON), une seule fois par valeur.
 *
 * Aucune variable `NEXT_PUBLIC_` : le navigateur apprend l'état par ce que la
 * page lui passe.
 */
import { env } from '@/lib/env';

import { UPSELL_LOG } from './contracts';

/** Nom de la variable serveur. */
export const UPSELL_ENV_VAR = 'CHECKOUT_UPSELL';

/** Paramètre d'URL de recette : `?upsell=<clé de bras>` ou `?upsell=off` (AR21). Ignoré service coupé. */
export const UPSELL_FORCE_QUERY_PARAM = 'upsell';
export const UPSELL_FORCE_OFF_VALUE = 'off';

/** Sans réponse du tirage dans ce délai, la carte n'est pas affichée (AR01, AR24). */
export const UPSELL_ASSIGN_TIMEOUT_MS = 1500;
/** Un seul PATCH, ce délai après le dernier appui sur la case. */
export const UPSELL_PATCH_DEBOUNCE_MS = 400;
/** Nouveaux essais d'un PATCH en échec, puis abandon silencieux. */
export const UPSELL_PATCH_RETRY_DELAYS_MS = [1000, 3000] as const;
/** Exposition : carte visible à 50 % pendant 1 s. */
export const UPSELL_VIEW_THRESHOLD = 0.5;
export const UPSELL_VIEW_DWELL_MS = 1000;
/** La tâche planifiée travaille au plus une fois par heure et par expérience. */
export const UPSELL_TICK_MIN_INTERVAL_MS = 60 * 60 * 1000;
/** Budget de temps de la tâche planifiée dans `/api/cron/tick`. */
export const UPSELL_TICK_BUDGET_MS = 8000;

export type UpsellEnvSwitch = 'on' | 'off';

export interface UpsellEnvReading {
  value: UpsellEnvSwitch;
  /** Faux quand la variable porte autre chose qu'une valeur connue, `on` ou rien. */
  recognized: boolean;
}

/** Valeurs qui coupent (décision CO-03), comparées sans casse ni espaces. */
export const UPSELL_ENV_OFF_VALUES = ['off', 'false', '0', 'no'] as const;

const OFF_VALUES: ReadonlySet<string> = new Set(UPSELL_ENV_OFF_VALUES);

/**
 * Lecture pure de la variable. `off`, `false`, `0` ou `no` (casse et espaces
 * ignorés) coupent ; absente, vide ou `on` : ouvert ; toute autre valeur :
 * ouvert, non reconnue (journal `upsell.config.unknown_value`).
 */
export function readUpsellEnvSwitch(raw: unknown): UpsellEnvReading {
  if (raw === undefined || raw === null) return { value: 'on', recognized: true };
  if (typeof raw !== 'string') return { value: 'on', recognized: false };
  const normalized = raw.trim().toLowerCase();
  if (OFF_VALUES.has(normalized)) return { value: 'off', recognized: true };
  if (normalized === '' || normalized === 'on') return { value: 'on', recognized: true };
  return { value: 'on', recognized: false };
}

const reported = new Set<string>();

function reportUnknownValue(raw: unknown): void {
  const key = typeof raw === 'string' ? raw : typeof raw;
  if (reported.has(key)) return;
  reported.add(key);
  // La valeur elle-même n'est pas journalisée : seulement sa longueur.
  console.warn(
    JSON.stringify({
      level: 'warn',
      event: UPSELL_LOG.configUnknownValue,
      variable: UPSELL_ENV_VAR,
      length: typeof raw === 'string' ? raw.length : null,
      readAs: 'on',
    }),
  );
}

/**
 * Vrai si la variable serveur autorise l'upsell. Ne lit jamais la base.
 * `raw` ne sert qu'aux tests ; par défaut, la valeur déclarée dans `lib/env.ts`.
 */
export function isUpsellEnvOn(raw: unknown = env.CHECKOUT_UPSELL): boolean {
  const reading = readUpsellEnvSwitch(raw);
  if (!reading.recognized) reportUnknownValue(raw);
  return reading.value === 'on';
}

/** Tests seulement : oublie les valeurs inconnues déjà signalées. */
export function __resetUpsellConfigForTests(): void {
  reported.clear();
}
