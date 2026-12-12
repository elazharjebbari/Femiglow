/**
 * Masque téléphone live FR (`06 12 34 56 78`).
 *
 * Convertit toute séquence de chiffres en groupes de 2 séparés par
 * espace standard. Max 10 digits enforcé (formats marocains 06… / 07…
 * ou français 06… / 07…).
 *
 * Idempotent : `formatPhoneFR(formatPhoneFR(x)) === formatPhoneFR(x)`
 * (les espaces sont retirés à chaque appel avant re-formatage).
 */
export function formatPhoneFR(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 10);
  if (digits.length === 0) return '';
  return digits.replace(/(\d{2})(?=\d)/g, '$1 ').trim();
}

/**
 * Inverse de `formatPhoneFR` — retourne uniquement les chiffres.
 * Utile pour passer la valeur RAW au schema Zod existant
 * (`phoneMaroc9DigitsSchema`).
 */
export function parsePhoneFR(masked: string): string {
  return masked.replace(/\D/g, '');
}

/**
 * Normalise un numéro marocain saisi/auto-complété vers sa forme **locale
 * d'affichage** (`0` + 9 chiffres nationaux, ex. `0612345678`), **sans
 * tronquer** les formats internationaux. Indispensable au masque : sinon
 * `+212…` / `00212…` (12–14 chiffres) seraient coupés à 10 → numéro illisible.
 *
 * Couvre : `+212XXXXXXXXX`, `00212XXXXXXXXX`, local `0XXXXXXXXX`, national
 * `XXXXXXXXX`, et ce que seuls l'autofill et les contacts envoient : le zéro
 * conservé après l'indicatif (`+212 (0)6…`), les chiffres arabes. Tolère la
 * **saisie progressive** : ne strippe pas le `0` local (l'utilisateur qui tape
 * « 0 » le voit rester). Max 10 chiffres en sortie.
 *
 * Idempotent : `f(f(x)) === f(x)`.
 *
 * NB : les indicatifs non marocains (ex. France `+33` / `0033`) ne sont pas
 * convertis — ils restent tels quels et seront rejetés par la validation Maroc.
 */
export function toLocalMoroccanDigits(input: string): string {
  let d = toLatinDigits(input).replace(/\D/g, '');
  const international = /^(?:00)?212(.*)$/u.exec(d); // `+212…` (le `+` est retiré par le strip)
  if (international) d = `0${(international[1] ?? '').replace(/^0+/u, '')}`;
  else if (/^[5-7]\d{8}$/u.test(d)) d = `0${d}`;
  return d.slice(0, 10);
}

/** Chiffres arabes et persans vers chiffres latins : `\d` ne les voit pas. */
function toLatinDigits(input: string): string {
  return input.replace(/[\u0660-\u0669\u06F0-\u06F9]/gu, (c) =>
    String(c.charCodeAt(0) % 16),
  );
}

/**
 * Numéro de l'étape 1 tel qu'on le redonne à lire à la cliente
 * (`06 12 34 56 78`). `null` si ce n'est pas un mobile ou fixe marocain
 * complet : mieux vaut ne rien afficher qu'un numéro tronqué.
 */
export function formatLeadPhoneForDisplay(raw: string | null | undefined): string | null {
  const local = toLocalMoroccanDigits(raw ?? '');
  return /^0[5-7]\d{8}$/u.test(local) ? formatPhoneFR(local) : null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Saisie robuste : formats nationaux et internationaux (12/12/2026)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Ce que le champ téléphone a compris de la saisie.
 *  - `empty`   : rien de lisible.
 *  - `partial` : début d'indicatif (« + », « 00 », « +2 », « +21 ») : on attend la suite.
 *  - `morocco` : numéro marocain (complet ou en cours) ; `value` = forme locale `0XXXXXXXXX`.
 *  - `foreign` : indicatif étranger (+33, +34…) ; `value` = forme E.164 `+CCXXXX`, jamais tronquée.
 */
export type PhoneInputKind = 'empty' | 'partial' | 'morocco' | 'foreign';

export interface ParsedPhoneInput {
  kind: PhoneInputKind;
  /** Valeur transmise au formulaire : chiffres locaux marocains, ou `+CC…` pour un numéro étranger. */
  value: string;
  /** Ce que la cliente voit dans le champ. */
  display: string;
  /** Indicatif lu (`212`, `33`…) quand la saisie est internationale. */
  countryCode: string | null;
  /** Vrai quand la saisie était internationale : l'affichage garde alors la forme `+…`. */
  international: boolean;
}

/** Longueur maximale d'un numéro E.164, indicatif compris. */
const E164_MAX_DIGITS = 15;

/**
 * Longueur de l'indicatif d'un numéro international (règle des zones E.164) :
 * 1 chiffre pour les zones 1 et 7, 2 chiffres pour les indicatifs « courts »
 * (20, 27, 30–34, 36, 39, 40–49 sauf 42, 51–58, 60–66, 81, 82, 84, 86, 90–95, 98),
 * 3 chiffres sinon (212 Maroc, 213 Algérie, 971 Émirats…).
 */
export function countryCodeLength(digits: string): number {
  const d1 = digits.charAt(0);
  if (d1 === '1' || d1 === '7') return 1;
  const two = Number(digits.slice(0, 2));
  const shortCodes = new Set([
    20, 27, 30, 31, 32, 33, 34, 36, 39, 40, 41, 43, 44, 45, 46, 47, 48, 49, 51, 52, 53, 54, 55, 56, 57,
    58, 60, 61, 62, 63, 64, 65, 66, 81, 82, 84, 86, 90, 91, 92, 93, 94, 95, 98,
  ]);
  return shortCodes.has(two) ? 2 : 3;
}

/** Groupe un reste de numéro : un chiffre seul en tête si la longueur est impaire, puis des paires. */
function groupPairs(rest: string): string {
  if (!rest) return '';
  const head = rest.length % 2 === 1 ? rest.slice(0, 1) : '';
  const tail = rest.slice(head.length).replace(/(\d{2})(?=\d)/g, '$1 ');
  return [head, tail].filter(Boolean).join(' ');
}

/** Numéro marocain à 9 chiffres nationaux (ou moins, en cours de saisie) affiché en `+212 6 12 34 56 78`. */
function formatMoroccoInternational(national: string): string {
  return national ? `+212 ${groupPairs(national)}` : '+212';
}

/**
 * Lit une saisie de téléphone, tapée, collée ou remplie par le navigateur, et dit ce qu'elle est.
 *
 * Règles :
 *  - chiffres arabes et persans convertis ; tout ce qui n'est pas un chiffre est ignoré, sauf
 *    le `+` placé avant le premier chiffre ;
 *  - `+…` ou `00…` = international. `212` = Maroc : le `0` éventuel après l'indicatif est retiré
 *    (`+212 (0)6…`), 9 chiffres nationaux au plus, affichage `+212 6 12 34 56 78` (la forme que la
 *    cliente a choisie est gardée) ;
 *  - un autre indicatif = numéro étranger : affiché en entier (`+33 6 12 34 56 78`), jamais tronqué
 *    au-delà de 15 chiffres, et refusé par la validation (livraison et appel au Maroc) ;
 *  - sans `+` ni `00` : `212` suivi de 8 chiffres ou plus = Maroc sans le `+` ; 9 chiffres
 *    commençant par 5, 6 ou 7 = national sans le `0` ; plus de 10 chiffres qui ne commencent pas
 *    par 0 = international sans le `+` ; sinon numéro local, 10 chiffres au plus.
 *
 * Idempotente sur son affichage : `parse(parse(x).display).value === parse(x).value`.
 */
export function parsePhoneInput(raw: string): ParsedPhoneInput {
  const s = toLatinDigits(raw ?? '');
  const digits = s.replace(/\D/g, '');
  const plus = /^[^\d]*\+/u.test(s);

  let international = plus || digits.startsWith('00');
  let intl = plus ? digits : international ? digits.slice(2) : '';
  if (!international) {
    if (/^212\d{8,}$/u.test(digits)) {
      international = true;
      intl = digits;
    } else if (digits.length > 10 && !digits.startsWith('0')) {
      international = true;
      intl = digits;
    }
  }

  if (international) {
    const prefixShown = plus ? '+' : '00';
    if (!intl) return { kind: 'partial', value: '', display: prefixShown, countryCode: null, international: true };
    if ('212'.startsWith(intl) && intl.length < 3) {
      return { kind: 'partial', value: '', display: `+${intl}`, countryCode: null, international: true };
    }
    if (intl.startsWith('212')) {
      const national = intl.slice(3).replace(/^0+/u, '').slice(0, 9);
      return {
        kind: 'morocco',
        value: national ? `0${national}` : '',
        display: formatMoroccoInternational(national),
        countryCode: '212',
        international: true,
      };
    }
    const capped = intl.slice(0, E164_MAX_DIGITS);
    const ccLen = Math.min(countryCodeLength(capped), capped.length);
    const cc = capped.slice(0, ccLen);
    const rest = capped.slice(ccLen);
    return {
      kind: 'foreign',
      value: `+${capped}`,
      display: rest ? `+${cc} ${groupPairs(rest)}` : `+${cc}`,
      countryCode: cc,
      international: true,
    };
  }

  if (!digits) return { kind: 'empty', value: '', display: '', countryCode: null, international: false };
  const local = /^[5-7]\d{8}$/u.test(digits) ? `0${digits}` : digits.slice(0, 10);
  return { kind: 'morocco', value: local, display: formatPhoneFR(local), countryCode: null, international: false };
}

/** Raisons de refus d'un numéro, à traduire par le formulaire. */
export type PhoneIssue = 'required' | 'incomplete' | 'invalid' | 'foreign';

/**
 * Valide une saisie pour la commande (Maroc seulement) : `null` si le numéro est un mobile ou un
 * fixe marocain complet (`0[5-7]` + 8 chiffres), sinon la raison du refus.
 */
export function phoneIssue(raw: string): { issue: PhoneIssue; countryCode: string | null } | null {
  const parsed = parsePhoneInput(raw);
  if (parsed.kind === 'empty') return { issue: 'required', countryCode: null };
  if (parsed.kind === 'foreign') return { issue: 'foreign', countryCode: parsed.countryCode };
  if (parsed.kind === 'partial') return { issue: 'incomplete', countryCode: null };
  if (/^0[5-7]\d{8}$/u.test(parsed.value)) return null;
  if (parsed.value.length < 10) return { issue: 'incomplete', countryCode: null };
  return { issue: 'invalid', countryCode: null };
}

/**
 * Position du curseur après reformatage : on garde le même nombre de chiffres à gauche du curseur.
 * `digitsBefore` = chiffres (latins ou arabes) avant le curseur dans la saisie brute.
 */
export function caretAfterDigits(display: string, digitsBefore: number): number {
  if (digitsBefore <= 0) return display.startsWith('+') ? 1 : 0;
  let seen = 0;
  for (let i = 0; i < display.length; i += 1) {
    if (/\d/u.test(display.charAt(i))) {
      seen += 1;
      if (seen === digitsBefore) return i + 1;
    }
  }
  return display.length;
}

/** Nombre de chiffres dans une chaîne, chiffres arabes et persans compris. */
export function countDigits(input: string): number {
  return toLatinDigits(input).replace(/\D/g, '').length;
}
