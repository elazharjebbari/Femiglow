/**
 * Tests du masque téléphone FR — helper pur.
 */
import { describe, it, expect } from 'vitest';

import { formatPhoneFR, parsePhoneFR, toLocalMoroccanDigits } from './phone-mask';

describe('formatPhoneFR', () => {
  it('retourne vide pour string vide', () => {
    expect(formatPhoneFR('')).toBe('');
  });

  it('retourne 1 chiffre tel quel', () => {
    expect(formatPhoneFR('0')).toBe('0');
  });

  it('groupe par 2 dès 3 chiffres', () => {
    expect(formatPhoneFR('06')).toBe('06');
    expect(formatPhoneFR('061')).toBe('06 1');
  });

  it('formate 10 chiffres en 5 paires', () => {
    expect(formatPhoneFR('0612345678')).toBe('06 12 34 56 78');
  });

  it('tronque à 10 digits (input 11)', () => {
    expect(formatPhoneFR('06123456789')).toBe('06 12 34 56 78');
  });

  it('strip caractères non-numériques', () => {
    expect(formatPhoneFR('06-12.34/56 78')).toBe('06 12 34 56 78');
  });

  it('masque brut : +212 NON normalisé est tronqué (rôle de toLocalMoroccanDigits en amont)', () => {
    // `formatPhoneFR` reste un masque « bête » : il prend les 10 premiers digits.
    // La normalisation international→local est faite EN AMONT par
    // `toLocalMoroccanDigits` (cf. PhoneMaskInput). Ce test fige ce contrat.
    expect(formatPhoneFR('+212612345678')).toBe('21 26 12 34 56');
    expect(formatPhoneFR(toLocalMoroccanDigits('+212612345678'))).toBe('06 12 34 56 78');
  });

  it('idempotence : format(format(x)) === format(x)', () => {
    const v = '0612345678';
    expect(formatPhoneFR(formatPhoneFR(v))).toBe(formatPhoneFR(v));
  });
});

describe('parsePhoneFR', () => {
  it('retourne uniquement les chiffres', () => {
    expect(parsePhoneFR('06 12 34 56 78')).toBe('0612345678');
  });

  it('strip espaces et tirets', () => {
    expect(parsePhoneFR('06-12 34.56/78')).toBe('0612345678');
  });

  it('retourne vide si pas de digit', () => {
    expect(parsePhoneFR('abc')).toBe('');
  });
});

describe('toLocalMoroccanDigits', () => {
  it('international +212 → local 0XXXXXXXXX', () => {
    expect(toLocalMoroccanDigits('+212612345678')).toBe('0612345678');
    expect(toLocalMoroccanDigits('+212 6 12 34 56 78')).toBe('0612345678');
  });

  it('international 00212 → local 0XXXXXXXXX', () => {
    expect(toLocalMoroccanDigits('00212612345678')).toBe('0612345678');
    expect(toLocalMoroccanDigits('00212 612 345 678')).toBe('0612345678');
  });

  it('local 0XXXXXXXXX inchangé', () => {
    expect(toLocalMoroccanDigits('0612345678')).toBe('0612345678');
    expect(toLocalMoroccanDigits('06 12 34 56 78')).toBe('0612345678');
  });

  it('national 9 chiffres (sans 0) : complété en local', () => {
    expect(toLocalMoroccanDigits('612345678')).toBe('0612345678');
  });

  it('préserve la saisie progressive (ne strippe pas le 0 local)', () => {
    expect(toLocalMoroccanDigits('0')).toBe('0');
    expect(toLocalMoroccanDigits('06')).toBe('06');
    expect(toLocalMoroccanDigits('061')).toBe('061');
  });

  it('idempotent : f(f(x)) === f(x)', () => {
    const cases = ['+212612345678', '00212612345678', '0612345678', '612345678'];
    for (const c of cases) {
      expect(toLocalMoroccanDigits(toLocalMoroccanDigits(c))).toBe(toLocalMoroccanDigits(c));
    }
  });

  it('borne à 10 chiffres après normalisation', () => {
    // +212 + 9 digits = 0 + 9 digits = 10 (pas de surplus).
    expect(toLocalMoroccanDigits('+2126123456789999')).toHaveLength(10);
  });

  it('indicatif non marocain laissé tel quel (rejeté plus tard par la validation)', () => {
    // France +33 : pas de conversion → reste non-local, donc invalide côté Zod Maroc.
    expect(toLocalMoroccanDigits('+33612345678')).toBe('3361234567');
  });
});

describe('toLocalMoroccanDigits — formats de l’autofill', () => {
  it.each([
    ['+212 (0)6 12 34 56 78', '0612345678'],
    ['+2120612345678', '0612345678'],
    ['002120612345678', '0612345678'],
    ['212 06 12 34 56 78', '0612345678'],
    ['612345678', '0612345678'],
    ['٠٦١٢٣٤٥٦٧٨', '0612345678'],
    ['۰۶۱۲۳۴۵۶۷۸', '0612345678'],
    ['+٢١٢٦١٢٣٤٥٦٧٨', '0612345678'],
  ])('%s', (input, expected) => {
    expect(toLocalMoroccanDigits(input)).toBe(expected);
    expect(toLocalMoroccanDigits(expected)).toBe(expected);
  });

  it('saisie progressive : rien ne saute pendant la frappe', () => {
    const typed = '+212612345678';
    let value = '';
    for (const char of typed) value = toLocalMoroccanDigits(value + char);
    expect(value).toBe('0612345678');
    expect(toLocalMoroccanDigits('0')).toBe('0');
    expect(toLocalMoroccanDigits('06')).toBe('06');
    expect(toLocalMoroccanDigits('61234')).toBe('61234');
  });

  it('ne transforme pas un numéro étranger en numéro marocain', () => {
    expect(toLocalMoroccanDigits('+33612345678')).not.toMatch(/^0[5-7]\d{8}$/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Saisie robuste : formats nationaux et internationaux (12/12/2026)
// ─────────────────────────────────────────────────────────────────────────────
import { caretAfterDigits, countryCodeLength, parsePhoneInput, phoneIssue } from './phone-mask';

describe('parsePhoneInput — Maroc, formes locales', () => {
  it.each([
    ['0612345678', '0612345678', '06 12 34 56 78'],
    ['06 12 34 56 78', '0612345678', '06 12 34 56 78'],
    ['06.12.34.56.78', '0612345678', '06 12 34 56 78'],
    ['06-12-34-56-78', '0612345678', '06 12 34 56 78'],
    ['612345678', '0612345678', '06 12 34 56 78'],
    ['0522123456', '0522123456', '05 22 12 34 56'],
    ['٠٦١٢٣٤٥٦٧٨', '0612345678', '06 12 34 56 78'],
    ['06123456789', '0612345678', '06 12 34 56 78'],
  ])('%s → valeur %s, affichage %s', (raw, value, display) => {
    const p = parsePhoneInput(raw);
    expect(p).toMatchObject({ kind: 'morocco', value, display, international: false });
  });

  it('saisie progressive : rien n’est réécrit avant 9 chiffres', () => {
    expect(parsePhoneInput('0').display).toBe('0');
    expect(parsePhoneInput('06').display).toBe('06');
    expect(parsePhoneInput('061').display).toBe('06 1');
    expect(parsePhoneInput('6').display).toBe('6');
    expect(parsePhoneInput('61234567').value).toBe('61234567');
  });
});

describe('parsePhoneInput — Maroc, formes internationales (rempli par le navigateur, collé)', () => {
  it.each([
    '+212612345678',
    '+212 6 12 34 56 78',
    '+212 (0)6 12 34 56 78',
    '+2120612345678',
    '00212612345678',
    '00 212 6 12 34 56 78',
    '212612345678',
    '2120612345678',
    'Tél : +212 6-12-34-56-78',
    '+٢١٢٦١٢٣٤٥٦٧٨',
  ])('%s → 0612345678, affiché +212 6 12 34 56 78', (raw) => {
    const p = parsePhoneInput(raw);
    expect(p.kind).toBe('morocco');
    expect(p.value).toBe('0612345678');
    expect(p.display).toBe('+212 6 12 34 56 78');
    expect(p.countryCode).toBe('212');
  });

  it('jamais tronqué en « 21 26 12 34 56 » (défaut de l’ancien masque)', () => {
    expect(parsePhoneInput('+212612345678').display).not.toContain('21 26');
  });

  it('début d’indicatif : on attend la suite', () => {
    expect(parsePhoneInput('+')).toMatchObject({ kind: 'partial', display: '+', value: '' });
    expect(parsePhoneInput('00')).toMatchObject({ kind: 'partial', display: '00', value: '' });
    expect(parsePhoneInput('+2')).toMatchObject({ kind: 'partial', display: '+2' });
    expect(parsePhoneInput('+21')).toMatchObject({ kind: 'partial', display: '+21' });
    expect(parsePhoneInput('+212')).toMatchObject({ kind: 'morocco', display: '+212', value: '' });
    expect(parsePhoneInput('+2126')).toMatchObject({ kind: 'morocco', display: '+212 6', value: '06' });
  });

  it('chiffres en trop après 9 chiffres nationaux : ignorés', () => {
    expect(parsePhoneInput('+2126123456789').value).toBe('0612345678');
  });
});

describe('parsePhoneInput — numéros étrangers, jamais tronqués', () => {
  it.each([
    ['+33 6 12 34 56 78', '+33612345678', '+33 6 12 34 56 78', '33'],
    ['0033612345678', '+33612345678', '+33 6 12 34 56 78', '33'],
    ['33612345678', '+33612345678', '+33 6 12 34 56 78', '33'],
    ['+34 612 345 678', '+34612345678', '+34 6 12 34 56 78', '34'],
    ['+1 415 555 0132', '+14155550132', '+1 41 55 55 01 32', '1'],
    ['+971 50 123 4567', '+971501234567', '', '971'],
    ['+213 551 23 45 67', '+213551234567', '+213 5 51 23 45 67', '213'],
  ])('%s → %s', (raw, value, _display, cc) => {
    const p = parsePhoneInput(raw);
    expect(p.kind).toBe('foreign');
    expect(p.value).toBe(value);
    expect(p.countryCode).toBe(cc);
    expect(p.display.replace(/\D/g, '')).toBe(value.replace(/\D/g, ''));
  });

  it('plafonné à 15 chiffres (E.164)', () => {
    expect(parsePhoneInput('+33 1234567890123456789').value).toBe('+331234567890123');
  });
});

describe('countryCodeLength', () => {
  it.each([
    ['1415', 1], ['7912', 1], ['33612', 2], ['44207', 2], ['212612', 3], ['213551', 3], ['971501', 3], ['351912', 3],
  ])('%s → %i', (digits, len) => {
    expect(countryCodeLength(digits)).toBe(len);
  });
});

describe('phoneIssue', () => {
  it('numéro marocain complet : aucun problème, sous toutes ses formes', () => {
    for (const raw of ['0612345678', '+212 6 12 34 56 78', '00212712345678', '0522123456', '612345678']) {
      expect(phoneIssue(raw)).toBeNull();
    }
  });
  it('vide : requis', () => expect(phoneIssue('')?.issue).toBe('required'));
  it('en cours : incomplet', () => {
    expect(phoneIssue('0612')?.issue).toBe('incomplete');
    expect(phoneIssue('+21')?.issue).toBe('incomplete');
    expect(phoneIssue('+212 6 12')?.issue).toBe('incomplete');
  });
  it('10 chiffres hors 05/06/07 : invalide', () => expect(phoneIssue('0812345678')?.issue).toBe('invalid'));
  it('étranger : refusé avec son indicatif', () => {
    expect(phoneIssue('+33 6 12 34 56 78')).toEqual({ issue: 'foreign', countryCode: '33' });
  });
});

describe('caretAfterDigits', () => {
  it('place le curseur après le n-ième chiffre', () => {
    expect(caretAfterDigits('06 12 34 56 78', 3)).toBe(4);
    expect(caretAfterDigits('06 12 34 56 78', 10)).toBe(14);
    expect(caretAfterDigits('+212 6 12', 4)).toBe(6);
  });
  it('aucun chiffre avant : début, ou après le +', () => {
    expect(caretAfterDigits('06 12', 0)).toBe(0);
    expect(caretAfterDigits('+212', 0)).toBe(1);
  });
});
