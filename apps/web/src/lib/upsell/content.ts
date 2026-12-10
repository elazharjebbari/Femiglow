/**
 * Résolution du contenu d'une présentation (UPS-014, D18).
 *
 * Entrée : les blocs de texte par langue (`upsell_presentation.content`), la
 * langue de la fiche, les valeurs des variables du cas en cours (AR30).
 * Sortie : pour chaque bloc, une suite de SEGMENTS — du texte, un montant en
 * centimes, une valeur de texte — que le rendu assemble.
 *
 * Règles :
 *   - les montants restent des CENTIMES jusqu'au rendu : ce fichier ne formate
 *     aucun prix et n'écrit aucune devise (AR12) ; `UpsellPrice` s'en charge ;
 *   - un bloc obligatoire vide pour la langue donne le résultat « contenu
 *     manquant » (`content_missing`), jamais une exception ;
 *   - `{{taux_prise}}` n'est résolue que si une valeur mesurée est fournie (C9) ;
 *   - une variable inconnue reste visible telle quelle et est signalée ;
 *   - une valeur indisponible ne laisse pas de phrase trouée : la proposition
 *     qui la porte est retirée (montant, taux), ou la variable est retirée avec
 *     sa ponctuation orpheline (prénom, ville).
 *
 * Fonction pure, sans horloge ni hasard, utilisable telle quelle dans le
 * navigateur et sur le serveur (BO-05) : elle n'importe que `contracts.ts`.
 */
import {
  UPSELL_AMOUNT_VARIABLES,
  UPSELL_BLOCK_KEYS,
  UPSELL_TEXT_VARIABLES,
  type UpsellAmountVariable,
  type UpsellBlockKey,
  type UpsellContent,
  type UpsellContentLocale,
  type UpsellLocale,
  type UpsellTemplate,
  type UpsellTextVariable,
  type UpsellVariables,
} from './contracts';

/** Blocs obligatoires de chaque gabarit (04-experience-cliente/gabarits.md §7). Les autres sont facultatifs. */
export const UPSELL_REQUIRED_BLOCKS: Readonly<Record<UpsellTemplate, readonly UpsellBlockKey[]>> = {
  carte_case: ['titre', 'prix', 'assurance', 'titre_coche', 'detail_coche'],
  carte_photo: ['titre', 'prix', 'assurance', 'titre_coche', 'detail_coche'],
  bascule_duo: ['option_un', 'option_deux', 'option_un_detail', 'option_deux_detail', 'option_legende', 'prix'],
  ligne_discrete: ['titre', 'prix', 'titre_coche'],
};

/** Variables rendues comme du texte (dans un `<bdi>`), par opposition aux montants. */
export type UpsellValueVariable = Exclude<UpsellTextVariable, UpsellAmountVariable>;

export type UpsellContentSegment =
  | { type: 'text'; text: string }
  /** Montant en centimes : à rendre par le formateur de prix du formulaire. */
  | { type: 'amount'; variable: UpsellAmountVariable; cents: number }
  /** Valeur de texte (ville, prénom, nombre de kits, taux mesuré). */
  | { type: 'value'; variable: UpsellValueVariable; text: string }
  /** Variable inconnue, laissée visible telle qu'elle est écrite. */
  | { type: 'unknown'; raw: string; name: string };

export interface UpsellResolvedBlock {
  segments: UpsellContentSegment[];
  /** Vrai quand il ne reste rien à afficher (toutes les propositions portaient une valeur indisponible). */
  empty: boolean;
  /** Variables connues dont la valeur manquait pour ce cas. */
  missingVariables: UpsellTextVariable[];
  /** Noms de variables inconnues rencontrés dans ce bloc. */
  unknownVariables: string[];
}

export type UpsellResolvedBlocks = Partial<Record<UpsellBlockKey, UpsellResolvedBlock>>;

export type UpsellResolvedContent =
  | {
      ok: true;
      /** Langue de contenu réellement utilisée (`en` affiche le français). */
      locale: UpsellContentLocale;
      blocks: UpsellResolvedBlocks;
      unknownVariables: string[];
    }
  | {
      ok: false;
      /** « Contenu manquant » : journal `upsell.content_missing`, carte non affichée. */
      reason: 'content_missing';
      locale: UpsellContentLocale;
      missingBlocks: UpsellBlockKey[];
    };

const VARIABLE_PATTERN = /\{\{\s*([^{}\s]+)\s*\}\}/gu;
const KNOWN_VARIABLES: ReadonlySet<string> = new Set(UPSELL_TEXT_VARIABLES);
const AMOUNT_VARIABLES: ReadonlySet<string> = new Set(UPSELL_AMOUNT_VARIABLES);
/** Séparateur de propositions des textes : le point médian entouré d'espaces. */
const CLAUSE_SEPARATOR = /\s+·\s+/u;
const CLAUSE_JOIN = ' · ';
const LEADING_ORPHANS = /^[\s,،;:.·\-–—]+/u;
const TRAILING_ORPHANS = /[\s,،;:·\-–—]+$/u;

const isKnownVariable = (name: string): name is UpsellTextVariable => KNOWN_VARIABLES.has(name);
const isAmountVariable = (name: UpsellTextVariable): name is UpsellAmountVariable => AMOUNT_VARIABLES.has(name);

/** Langue de contenu d'une langue d'affichage : l'anglais affiche le français (périmètre v1). */
export function upsellContentLocale(locale: UpsellLocale | string): UpsellContentLocale {
  return locale === 'ar' ? 'ar' : 'fr';
}

/** Noms des variables `{{…}}` d'un texte, dans l'ordre, doublons compris, connus ou non. */
export function extractVariableNames(text: string): string[] {
  if (typeof text !== 'string') return [];
  return Array.from(text.matchAll(VARIABLE_PATTERN), (match) => match[1] ?? '');
}

const isBlank = (text: unknown): boolean => typeof text !== 'string' || text.trim() === '';

type Token =
  | { kind: 'text'; text: string }
  | { kind: 'segment'; segment: UpsellContentSegment }
  /** Prénom ou ville sans valeur : retirée avec sa ponctuation orpheline. */
  | { kind: 'dropped' };

interface ClauseResult {
  tokens: Token[];
  /** Vrai si un montant ou le taux manquait : la proposition entière tombe. */
  unavailable: boolean;
}

function finiteCents(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function nonBlank(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function resolveClause(
  clause: string,
  variables: UpsellVariables,
  missing: Set<UpsellTextVariable>,
  unknown: Set<string>,
): ClauseResult {
  const tokens: Token[] = [];
  let unavailable = false;
  let cursor = 0;
  for (const match of clause.matchAll(VARIABLE_PATTERN)) {
    const start = match.index ?? 0;
    const raw = match[0];
    const name = match[1] ?? '';
    if (start > cursor) tokens.push({ kind: 'text', text: clause.slice(cursor, start) });
    cursor = start + raw.length;

    if (!isKnownVariable(name)) {
      unknown.add(name);
      tokens.push({ kind: 'segment', segment: { type: 'unknown', raw, name } });
      continue;
    }
    if (isAmountVariable(name)) {
      const cents = finiteCents(variables[name]);
      if (cents === null) {
        missing.add(name);
        unavailable = true;
      } else {
        tokens.push({ kind: 'segment', segment: { type: 'amount', variable: name, cents } });
      }
      continue;
    }
    if (name === 'ville' || name === 'prenom') {
      const text = nonBlank(variables[name]);
      if (text === null) {
        missing.add(name);
        tokens.push({ kind: 'dropped' });
      } else {
        tokens.push({ kind: 'segment', segment: { type: 'value', variable: name, text } });
      }
      continue;
    }
    // nb_kits, taux_prise : nombres rendus en texte. Le taux n'est résolu que mesuré (C9).
    const value = finiteCents(variables[name]);
    if (value === null) {
      missing.add(name);
      unavailable = true;
    } else {
      tokens.push({ kind: 'segment', segment: { type: 'value', variable: name, text: String(value) } });
    }
  }
  if (cursor < clause.length) tokens.push({ kind: 'text', text: clause.slice(cursor) });
  return { tokens, unavailable };
}

/** Retire les variables sans valeur et la ponctuation qu'elles laissent orpheline. */
function closeGaps(tokens: Token[]): UpsellContentSegment[] {
  const out: UpsellContentSegment[] = [];
  let stripNextLeading = false;
  tokens.forEach((token, index) => {
    if (token.kind === 'dropped') {
      const previous = out.at(-1);
      const isLast = index === tokens.length - 1;
      if (previous === undefined) {
        // En tête de bloc : « {{prenom}}, un 2e kit… » → « un 2e kit… ».
        stripNextLeading = true;
      } else if (previous.type === 'text') {
        // Au milieu : l'espace d'avant tombe ; en fin de bloc, la virgule d'avant aussi.
        previous.text = isLast ? previous.text.replace(TRAILING_ORPHANS, '') : previous.text.replace(/\s+$/u, '');
      }
      return;
    }
    if (token.kind === 'segment') {
      stripNextLeading = false;
      out.push(token.segment);
      return;
    }
    const text = stripNextLeading ? token.text.replace(LEADING_ORPHANS, '') : token.text;
    stripNextLeading = false;
    if (text === '') return;
    const previous = out.at(-1);
    if (previous?.type === 'text') previous.text += text;
    else out.push({ type: 'text', text });
  });
  return out.filter((segment) => segment.type !== 'text' || segment.text !== '');
}

/**
 * Résout un bloc de texte. Ne lève jamais. Un texte vide rend un bloc `empty`.
 */
export function resolveBlock(text: string, variables: UpsellVariables): UpsellResolvedBlock {
  const missing = new Set<UpsellTextVariable>();
  const unknown = new Set<string>();
  if (isBlank(text)) return { segments: [], empty: true, missingVariables: [], unknownVariables: [] };

  const segments: UpsellContentSegment[] = [];
  for (const clause of text.split(CLAUSE_SEPARATOR)) {
    const resolved = resolveClause(clause, variables, missing, unknown);
    if (resolved.unavailable) continue;
    const kept = closeGaps(resolved.tokens);
    if (kept.length === 0) continue;
    if (segments.length > 0) {
      const previous = segments.at(-1);
      if (previous?.type === 'text') previous.text += CLAUSE_JOIN;
      else segments.push({ type: 'text', text: CLAUSE_JOIN });
    }
    for (const segment of kept) {
      const previous = segments.at(-1);
      if (segment.type === 'text' && previous?.type === 'text') previous.text += segment.text;
      else segments.push(segment);
    }
  }
  const first = segments[0];
  if (first?.type === 'text') first.text = first.text.replace(/^\s+/u, '');
  const last = segments.at(-1);
  if (last?.type === 'text') last.text = last.text.replace(/\s+$/u, '');
  const cleaned = segments.filter((segment) => segment.type !== 'text' || segment.text !== '');

  return {
    segments: cleaned,
    empty: cleaned.length === 0,
    missingVariables: [...missing],
    unknownVariables: [...unknown],
  };
}

const EMPTY_VARIABLES: UpsellVariables = {
  prix: 0,
  prix_reference: null,
  economie: null,
  total: 0,
  prix_par_kit: null,
  nb_kits: 0,
  ville: null,
  prenom: null,
  taux_prise: null,
};

/**
 * Résout les blocs d'une présentation pour une langue.
 *
 * `template` donné : ses blocs obligatoires doivent être remplis pour la
 * langue, sinon le résultat est `content_missing` avec la liste des blocs
 * vides. Sans `template` : seul un contenu sans aucun bloc pour la langue est
 * « manquant ». Les blocs remplis sont tous résolus, lus par le gabarit ou non.
 */
export function resolveContent(
  content: UpsellContent | null | undefined,
  locale: UpsellLocale | string,
  variables: UpsellVariables,
  template?: UpsellTemplate,
): UpsellResolvedContent {
  const contentLocale = upsellContentLocale(locale);
  try {
    const source = content?.[contentLocale];
    const texts: Partial<Record<UpsellBlockKey, string>> = {};
    if (source !== null && typeof source === 'object') {
      for (const key of UPSELL_BLOCK_KEYS) {
        const value = source[key];
        if (!isBlank(value) && typeof value === 'string') texts[key] = value;
      }
    }

    const required = template === undefined ? [] : (UPSELL_REQUIRED_BLOCKS[template] ?? []);
    const missingBlocks = required.filter((key) => texts[key] === undefined);
    if (missingBlocks.length > 0) return { ok: false, reason: 'content_missing', locale: contentLocale, missingBlocks };
    if (Object.keys(texts).length === 0) {
      return { ok: false, reason: 'content_missing', locale: contentLocale, missingBlocks: [] };
    }

    const safeVariables: UpsellVariables = { ...EMPTY_VARIABLES, ...(variables ?? {}) };
    const blocks: UpsellResolvedBlocks = {};
    const unknown = new Set<string>();
    for (const key of UPSELL_BLOCK_KEYS) {
      const text = texts[key];
      if (text === undefined) continue;
      const block = resolveBlock(text, safeVariables);
      blocks[key] = block;
      for (const name of block.unknownVariables) unknown.add(name);
    }
    return { ok: true, locale: contentLocale, blocks, unknownVariables: [...unknown] };
  } catch {
    // Contenu hors contrat (bloc qui n'est pas un texte…) : traité comme un contenu manquant.
    return { ok: false, reason: 'content_missing', locale: contentLocale, missingBlocks: [] };
  }
}

/**
 * Texte brut d'un bloc résolu, pour un compteur de longueur ou une annonce.
 * Les montants sont écrits par `formatAmount`, fourni par l'appelant : ce
 * fichier ne connaît ni format de prix ni devise.
 */
export function resolvedBlockToText(
  block: UpsellResolvedBlock,
  formatAmount: (cents: number, variable: UpsellAmountVariable) => string,
): string {
  return block.segments
    .map((segment) => {
      if (segment.type === 'amount') return formatAmount(segment.cents, segment.variable);
      if (segment.type === 'unknown') return segment.raw;
      return segment.text;
    })
    .join('');
}
