/**
 * Contrôle de conformité du contenu d'une présentation (UPS-015, D18, D22).
 *
 * Applique les règles de `docs/upsell-duo/02-principes/regles.yaml` (sections
 * `contenu` et `forme`) qui se jugent sur les textes et le style choisis :
 * `lintPresentation` rend une liste `{ id, niveau, bloc, langue, message }`.
 * `bloquant` = publication refusée (422 `upsell_content_lint_failed`) ;
 * `avertissement` = signalé, publication possible.
 *
 * Fonction pure, la même dans le navigateur (éditeur) et sur le serveur
 * (publication) : BO-05. Elle n'importe que `contracts.ts` et `content.ts`.
 *
 * Règles NON traitées ici, parce qu'elles demandent une mesure du rendu ou du
 * média et non du texte : `D3-cible`, `D4-contraste`, `A3-hauteur`, `D9-image`.
 * `D2-grenat` est couverte par la liste fermée du style (`D1-style`) : aucune
 * couleur libre ne peut être rangée.
 */
import { UPSELL_REQUIRED_BLOCKS, extractVariableNames } from './content';
import {
  UPSELL_AMOUNT_VARIABLES,
  UPSELL_BLOCK_KEYS,
  UPSELL_CONTENT_LOCALES,
  UPSELL_STYLE_ACCENTS,
  UPSELL_STYLE_BORDURES,
  UPSELL_STYLE_FONDS,
  UPSELL_TEXT_VARIABLES,
  type UpsellBlockKey,
  type UpsellLocale,
  type UpsellTemplate,
} from './contracts';

export const UPSELL_LINT_LEVELS = ['bloquant', 'avertissement'] as const;
export type UpsellLintLevel = (typeof UPSELL_LINT_LEVELS)[number];

/** Identifiants et niveaux de `regles.yaml` traités par ce fichier. */
export const UPSELL_LINT_RULES = {
  'C6-exclamation': 'bloquant',
  'C6-emoji': 'bloquant',
  'C6-majuscules': 'bloquant',
  'AR12-devise': 'bloquant',
  'C6-mots-interdits': 'bloquant',
  'C3-cadeau-remise': 'avertissement',
  'C5-negatif': 'bloquant',
  'C7-longueur-titre': 'bloquant',
  'C7-longueur-sous-texte': 'bloquant',
  'B1-supplement': 'avertissement',
  'B2-reference': 'avertissement',
  'B9-assurances': 'avertissement',
  'C9-preuve-sociale': 'bloquant',
  'R3-rarete': 'bloquant',
  LANGUES: 'bloquant',
  VARIABLES: 'bloquant',
  'D1-style': 'bloquant',
} as const satisfies Record<string, UpsellLintLevel>;
export type UpsellLintRuleId = keyof typeof UPSELL_LINT_RULES;

export interface UpsellLintIssue {
  id: UpsellLintRuleId;
  niveau: UpsellLintLevel;
  /** Bloc fautif, `style` pour une règle de forme, nul pour une règle de la présentation entière. */
  bloc: string | null;
  langue: UpsellLocale | null;
  message: string;
}

/** Seuils de la règle C9 : taux mesuré sur 30 jours ≥ 20 %, sur 200 commandes au moins. */
export const UPSELL_TAKE_RATE_MIN_PCT = 20;
export const UPSELL_TAKE_RATE_MIN_ORDERS = 200;
/** Limites de la règle C7 (variables remplacées par des valeurs d'exemple). */
export const UPSELL_TITLE_MAX_LENGTH = 60;
export const UPSELL_SUBTEXT_MAX_LENGTH = 70;

export interface UpsellLintOptions {
  /** Taux de prise mesuré sur 30 jours, en pourcentage, et nombre de commandes de la mesure. Absent : non mesuré. */
  takeRate?: { ratePct: number; orders: number } | null;
  /** L'offre a-t-elle un prix de référence à montrer (règle B2) ? Défaut : oui. */
  offerHasReference?: boolean;
  /**
   * Texte d'exemple d'un montant, pour compter la longueur (C7) : l'éditeur
   * passe le formateur de prix du formulaire. Défaut : un gabarit de la
   * longueur d'un montant à trois chiffres suivi de sa devise.
   */
  formatExampleAmount?: (variable: string, langue: UpsellLocale) => string;
  /** Valeurs d'exemple des variables de texte (défaut : celles de l'éditeur). */
  exampleValues?: Partial<Record<'ville' | 'prenom' | 'nb_kits' | 'taux_prise', string>>;
}

const KNOWN_VARIABLES: ReadonlySet<string> = new Set(UPSELL_TEXT_VARIABLES);
const AMOUNT_VARIABLES: ReadonlySet<string> = new Set(UPSELL_AMOUNT_VARIABLES);
const VARIABLE_PATTERN = /\{\{\s*([^{}\s]+)\s*\}\}/gu;

const DEFAULT_EXAMPLE_VALUES = { ville: 'Casablanca', prenom: 'Salma', nb_kits: '2', taux_prise: '25' } as const;
/** Longueur d'exemple d'un montant : « 158 » + espace + libellé de devise du formulaire (3 lettres, 4 en arabe). */
const defaultExampleAmount = (_variable: string, langue: UpsellLocale): string => (langue === 'ar' ? '000 0000' : '000 000');

const TITLE_BLOCKS: ReadonlySet<string> = new Set(['titre', 'titre_coche']);
const SUBTEXT_BLOCKS: ReadonlySet<string> = new Set(['assurance', 'detail_coche']);
/** Blocs qui servent de libellé à la case ou au choix (règle C5). */
const LABEL_BLOCKS: ReadonlySet<string> = new Set(['titre', 'titre_coche', 'option_un', 'option_deux']);
/** Blocs de l'état coché, seuls à pouvoir montrer `{{total}}` (règle B1). */
const SELECTED_STATE_BLOCKS: ReadonlySet<string> = new Set(['titre_coche', 'detail_coche']);

// ─── Motifs ──────────────────────────────────────────────────────────────────

const EXCLAMATION = /[!！‼⁉¡]/u;
const PICTOGRAM =
  /[\p{Extended_Pictographic}\p{Regional_Indicator}←-⇿⌀-⏿①-⓿─-➿⤀-⥿⬀-⯿️⃣]/u;
const WORD = /\p{L}+/gu;
/** Devise en dur : sigle du formulaire, ancien sigle du brief, nom de la monnaie (AR12, AR29). */
const CURRENCY_LATIN = /(?<!\p{L})(?:mad|dhs?|dirhams?)(?!\p{L})/iu;
const CURRENCY_ARABIC = /درهم|دراهم|د\.\s?م/u;

const FORBIDDEN_WORDS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  ...['promo', 'deal', 'discount', 'exclusif', 'exclusive', 'vip', 'dernière chance', 'vite', 'dépêchez', 'offre limitée', 'stock limité', 'plus que'].map(
    (label) => ({ label, pattern: new RegExp(`(?<!\\p{L})${label.replace(/ /gu, '\\s+')}(?!\\p{L})`, 'iu') }),
  ),
  ...['عرض محدود', 'آخر فرصة', 'سارعي'].map((label) => ({ label, pattern: new RegExp(label.replace(/ /gu, '\\s+'), 'u') })),
];
/** « gratuit* », « بلاش* » : admis seulement quand le bloc parle de la livraison. */
const FREE_WORD = /(?<!\p{L})gratuit\p{L}*|بلاش/iu;
const DELIVERY_WORD = /livraison|التوصيل|توصيل/iu;

const GIFT_WORD = /(?<!\p{L})(?:cadeaux?|offrir)(?!\p{L})|هدية/iu;
const DISCOUNT_WORD = /moitié\s+prix|réduction|[-−–]\s?\d+\s?%|نصف\s+(?:الثمن|السعر)|تخفيض/iu;

const NEGATIVE_START = /^\s*(?:non(?!\p{L})|ne\s+pas(?!\p{L})|je\s+ne(?!\p{L})|je\s+n['’]|لا\s|لن\s)/iu;

const SCARCITY: readonly RegExp[] = [
  // Durée
  /aujourd['’]hui\s+seulement|seulement\s+aujourd['’]hui|ce\s+soir\s+seulement/iu,
  /(?:jusqu['’]à|avant)\s+(?:ce\s+soir|minuit|demain)/iu,
  /(?:temps|durée|offre|quantités?|stocks?|places?)\s+limitée?s?/iu,
  /derni(?:er|ère)s?\s+(?:jours?|heures?|minutes?|pièces?|unités?|kits?|exemplaires?|chance)/iu,
  /\d+\s?(?:h|min|heures?|minutes?|jours?|secondes?)\s+restant/iu,
  /encore\s+\d+\s?(?:h|min|heures?|minutes?|jours?)(?!\p{L})/iu,
  /(?<!\p{L})(?:expire\p{L}*|se\s+termine\p{L}*|compte\s+à\s+rebours)/iu,
  /\b\d{1,2}\s?:\s?\d{2}(?:\s?:\s?\d{2})?\b/u,
  /\b\d{1,2}\s?h\s?\d{2}\b/iu,
  // Quantité restante
  /plus\s+que\s+\d+/iu,
  /(?:il\s+(?:n['’]en\s+|ne\s+)?reste|restante?s?)(?!\p{L})/iu,
  /(?<!\p{L})(?:stocks?|rupture|épuisée?s?)(?!\p{L})/iu,
  // Arabe
  /اليوم\s+فقط|فقط\s+اليوم|الليلة\s+فقط/u,
  /لم\s+يبق|بقي(?:ت)?\s|تبقّ?ى|المتبقي/u,
  /(?:الكمية|لفترة|لمدة|عرض)\s+محدود/u,
  /ينتهي|قبل\s+منتصف\s+الليل|آخر\s+(?:يوم|قطعة|قطع|فرصة)/u,
  // Anglais
  /today\s+only|only\s+today|tonight\s+only/iu,
  /only\s+\d+\s+left|left\s+in\s+stock|(?<!\p{L})in\s+stock(?!\p{L})|sold\s+out/iu,
  /limited\s+(?:time|stock|offer|quantity)|last\s+chance|hurry|ends\s+(?:today|tonight|soon)/iu,
];

/** Preuve sociale écrite en dur : elle n'est jamais mesurée (R3, C9). */
const HARD_SOCIAL_PROOF: readonly RegExp[] = [
  /\d+\s?%\s+des\s+(?:clientes|femmes|acheteuses)/iu,
  /\d+\s+(?:clientes?|femmes?)\s+sur\s+\d+/iu,
  /\d+\s?%\s+(?:من\s+)?(?:الزبونات|العميلات|النساء)/u,
  /\d+\s+(?:out\s+)?of\s+\d+\s+(?:customers|women)|\d+\s?%\s+of\s+(?:customers|women)/iu,
];

const REASSURANCE = /colis|livraison|paiement|payée?s?\s+à|الطلب|التوصيل|الدفع|الاستلام|parcel|delivery|paid\s+on/iu;

// ─── Outils ──────────────────────────────────────────────────────────────────

const issue = (id: UpsellLintRuleId, bloc: string | null, langue: UpsellLocale | null, message: string): UpsellLintIssue => ({
  id,
  niveau: UPSELL_LINT_RULES[id],
  bloc,
  langue,
  message,
});

/** Le texte sans ses variables : ce que l'auteur a écrit lui-même. */
const withoutVariables = (text: string): string => text.replace(VARIABLE_PATTERN, ' ');

/** Le texte tel qu'il sera lu, variables remplacées par des valeurs d'exemple (règle C7). */
function renderExample(text: string, langue: UpsellLocale, options: UpsellLintOptions): string {
  const formatAmount = options.formatExampleAmount ?? defaultExampleAmount;
  const values = { ...DEFAULT_EXAMPLE_VALUES, ...(options.exampleValues ?? {}) };
  return text.replace(VARIABLE_PATTERN, (raw: string, name: string) => {
    if (AMOUNT_VARIABLES.has(name)) return formatAmount(name, langue);
    if (name === 'ville' || name === 'prenom' || name === 'nb_kits' || name === 'taux_prise') return values[name];
    return raw;
  });
}

function takeRateAllowed(options: UpsellLintOptions): boolean {
  const measure = options.takeRate;
  if (measure === null || measure === undefined) return false;
  return (
    Number.isFinite(measure.ratePct) &&
    Number.isFinite(measure.orders) &&
    measure.ratePct >= UPSELL_TAKE_RATE_MIN_PCT &&
    measure.orders >= UPSELL_TAKE_RATE_MIN_ORDERS
  );
}

// ─── Règles d'un texte ───────────────────────────────────────────────────────

/**
 * Règles qui se jugent sur un seul texte : voix (C6), devise (AR12), rareté
 * (R3), preuve sociale (C9), variables, tournure (C5), longueur (C7), cadeau et
 * remise (C3). Sert aussi aux textes du dictionnaire (annonces, remerciement),
 * dont `bloc` n'est pas un bloc de présentation. Ne lève jamais.
 */
export function lintBlockText(
  bloc: string,
  langue: UpsellLocale,
  texte: string,
  options: UpsellLintOptions = {},
): UpsellLintIssue[] {
  if (typeof texte !== 'string' || texte.trim() === '') return [];
  const issues: UpsellLintIssue[] = [];
  const add = (id: UpsellLintRuleId, message: string) => issues.push(issue(id, bloc, langue, message));
  const written = withoutVariables(texte);

  if (EXCLAMATION.test(written)) add('C6-exclamation', 'Pas de point d\'exclamation.');
  if (PICTOGRAM.test(written)) add('C6-emoji', 'Pas d\'emoji ni de pictogramme.');

  for (const word of written.match(WORD) ?? []) {
    if (word.length >= 4 && word === word.toUpperCase() && word !== word.toLowerCase()) {
      add('C6-majuscules', `Pas de mot entier en majuscules (« ${word} »).`);
      break;
    }
  }

  if (CURRENCY_LATIN.test(written) || CURRENCY_ARABIC.test(written)) {
    add('AR12-devise', 'N\'écrivez pas la devise : elle vient avec le montant.');
  }

  for (const { label, pattern } of FORBIDDEN_WORDS) {
    if (pattern.test(written)) add('C6-mots-interdits', `Le mot « ${label} » n'est pas dans la voix de la maison.`);
  }
  const free = FREE_WORD.exec(written);
  if (free !== null && !DELIVERY_WORD.test(written)) {
    add('C6-mots-interdits', `Le mot « ${free[0]} » n'est pas dans la voix de la maison.`);
  }

  if (SCARCITY.some((pattern) => pattern.test(written))) add('R3-rarete', 'Pas de durée ni de quantité restante.');

  const names = extractVariableNames(texte);
  const usesTakeRate = names.includes('taux_prise');
  if ((usesTakeRate && !takeRateAllowed(options)) || HARD_SOCIAL_PROOF.some((pattern) => pattern.test(written))) {
    add('C9-preuve-sociale', 'Le taux de prise mesuré ne permet pas encore de l\'afficher.');
  }

  const unknown = [...new Set(names.filter((name) => !KNOWN_VARIABLES.has(name)))];
  for (const name of unknown) add('VARIABLES', `La variable {{${name}}} n'existe pas.`);
  if (/\{\{|\}\}/u.test(written)) add('VARIABLES', 'Une variable est mal écrite : accolades {{ }} non fermées.');

  if (LABEL_BLOCKS.has(bloc) && NEGATIVE_START.test(written)) {
    add('C5-negatif', 'Le libellé de la case doit être affirmatif.');
  }

  const length = Array.from(renderExample(texte, langue, options).trim()).length;
  if (TITLE_BLOCKS.has(bloc) && length > UPSELL_TITLE_MAX_LENGTH) {
    add('C7-longueur-titre', `${length} caractères ; ${UPSELL_TITLE_MAX_LENGTH} au plus.`);
  }
  if (SUBTEXT_BLOCKS.has(bloc) && length > UPSELL_SUBTEXT_MAX_LENGTH) {
    add('C7-longueur-sous-texte', `${length} caractères ; ${UPSELL_SUBTEXT_MAX_LENGTH} au plus.`);
  }

  if (bloc === 'titre' && GIFT_WORD.test(written) && DISCOUNT_WORD.test(written)) {
    add('C3-cadeau-remise', 'Le titre parle à la fois de cadeau et de remise : la remise dévalue le geste.');
  }

  return issues;
}

// ─── Style ───────────────────────────────────────────────────────────────────

const STYLE_MESSAGE = 'Style hors de la charte.';

function lintStyle(style: unknown): UpsellLintIssue[] {
  const refuse = (detail: string) => [issue('D1-style', 'style', null, `${STYLE_MESSAGE} ${detail}`)];
  if (style === null || typeof style !== 'object' || Array.isArray(style)) return refuse('Fond, bordure et accent sont requis.');
  const entries = Object.entries(style as Record<string, unknown>);
  const issues: UpsellLintIssue[] = [];

  // L'or poudré est un décor : il ne peut être que l'accent, jamais un texte (AR17).
  if (entries.some(([key, value]) => key !== 'accent' && value === 'or_poudre')) {
    issues.push(...refuse('L\'or poudré est un décor, jamais du texte.'));
  }
  if (entries.some(([, value]) => value === 'gris_sauge')) {
    issues.push(...refuse('Le prix barré n\'est jamais en gris-sauge.'));
  }
  const allowed: Record<string, readonly string[]> = {
    fond: UPSELL_STYLE_FONDS,
    bordure: UPSELL_STYLE_BORDURES,
    accent: UPSELL_STYLE_ACCENTS,
  };
  const outside = entries.some(([key, value]) => {
    const list = allowed[key];
    return list === undefined || typeof value !== 'string' || !list.includes(value);
  });
  const missing = Object.keys(allowed).some((key) => !entries.some(([name]) => name === key));
  if ((outside || missing) && issues.length === 0) {
    issues.push(...refuse('Fond, bordure et accent se choisissent dans la liste de la charte.'));
  }
  const values = style as { fond?: unknown; bordure?: unknown };
  if (
    typeof values.fond === 'string' &&
    typeof values.bordure === 'string' &&
    values.fond !== 'ivoire' &&
    values.bordure !== 'aucune'
  ) {
    issues.push(...refuse('Fond et bordure ensemble : un seul trait suffit.'));
  }
  return issues;
}

// ─── Présentation entière ────────────────────────────────────────────────────

export interface UpsellLintInput {
  template: UpsellTemplate;
  /** `upsell_presentation.content`, tel que rangé ou tel que saisi. */
  content: unknown;
  /** `upsell_presentation.style`, tel que rangé ou tel que reçu de l'API. */
  style: unknown;
}

const BLOCK_LABELS: Readonly<Record<UpsellBlockKey, string>> = {
  titre: 'titre',
  prix: 'prix',
  prix_reference: 'prix de référence',
  assurance: 'assurance',
  titre_coche: 'titre coché',
  detail_coche: 'détail coché',
  option_un: 'option 1',
  option_deux: 'option 2',
  option_un_detail: 'détail de l\'option 1',
  option_deux_detail: 'détail de l\'option 2',
  option_legende: 'légende des options',
  image_alt: 'texte de l\'image',
};
const LOCALE_LABELS: Readonly<Record<UpsellLocale, string>> = { fr: 'français', ar: 'arabe', en: 'anglais' };

function blocksOf(content: unknown, langue: 'fr' | 'ar'): Partial<Record<UpsellBlockKey, string>> {
  const out: Partial<Record<UpsellBlockKey, string>> = {};
  if (content === null || typeof content !== 'object') return out;
  const source = (content as Record<string, unknown>)[langue];
  if (source === null || typeof source !== 'object') return out;
  for (const key of UPSELL_BLOCK_KEYS) {
    const value = (source as Record<string, unknown>)[key];
    if (typeof value === 'string' && value.trim() !== '') out[key] = value;
  }
  return out;
}

function lint(input: UpsellLintInput, options: UpsellLintOptions): UpsellLintIssue[] {
  const issues: UpsellLintIssue[] = [];
  const required = UPSELL_REQUIRED_BLOCKS[input.template] ?? [];

  for (const langue of UPSELL_CONTENT_LOCALES) {
    const blocks = blocksOf(input.content, langue);

    for (const key of required) {
      if (blocks[key] === undefined) {
        issues.push(issue('LANGUES', key, langue, `Le bloc ${BLOCK_LABELS[key]} est vide en ${LOCALE_LABELS[langue]}.`));
      }
    }

    const variablesByBlock = new Map<UpsellBlockKey, string[]>();
    for (const key of UPSELL_BLOCK_KEYS) {
      const text = blocks[key];
      if (text === undefined) continue;
      issues.push(...lintBlockText(key, langue, text, options));
      variablesByBlock.set(key, extractVariableNames(text));
    }
    if (variablesByBlock.size === 0) continue;
    const uses = (key: UpsellBlockKey, variable: string) => variablesByBlock.get(key)?.includes(variable) === true;
    const usedAnywhere = (variable: string) => [...variablesByBlock.values()].some((names) => names.includes(variable));

    // B1 : le supplément dans le titre OU dans le bloc prix ; le total seulement dans l'état coché.
    if (!uses('titre', 'prix') && !uses('prix', 'prix')) {
      issues.push(
        issue('B1-supplement', blocks.prix === undefined ? 'titre' : 'prix', langue, 'Le titre ou le bloc prix n\'affiche pas le supplément ({{prix}}).'),
      );
    }
    for (const [key, names] of variablesByBlock) {
      if (names.includes('total') && !SELECTED_STATE_BLOCKS.has(key)) {
        issues.push(issue('B1-supplement', key, langue, 'Le total ({{total}}) ne se montre qu\'une fois la case cochée.'));
      }
    }

    if (options.offerHasReference !== false && !usedAnywhere('prix_reference') && !usedAnywhere('economie')) {
      issues.push(issue('B2-reference', 'prix_reference', langue, 'L\'offre a un prix de référence : montrez-le ou montrez l\'économie.'));
    }

    if (blocks.assurance === undefined || !REASSURANCE.test(blocks.assurance)) {
      issues.push(issue('B9-assurances', 'assurance', langue, 'Citez le colis, la livraison ou le paiement à la livraison.'));
    }
  }

  issues.push(...lintStyle(input.style));
  return issues;
}

/**
 * Contrôle une présentation : textes des deux langues, variables, style.
 * Ne lève jamais : une entrée hors contrat rend les erreurs `LANGUES` et
 * `D1-style` correspondantes.
 */
export function lintPresentation(input: UpsellLintInput, options: UpsellLintOptions = {}): UpsellLintIssue[] {
  try {
    return lint(input, options ?? {});
  } catch {
    // Entrée illisible : la publication est refusée, sans exception.
    return [issue('LANGUES', null, null, 'Le contenu de la présentation est illisible.')];
  }
}

/** Vrai si au moins une règle bloquante est en échec : la publication est refusée. */
export function hasBlockingLintIssue(issues: readonly UpsellLintIssue[]): boolean {
  return issues.some((entry) => entry.niveau === 'bloquant');
}
