// @vitest-environment node
/**
 * UPS-010 — section `upsell` du dictionnaire du formulaire.
 *
 * Les textes font foi dans docs/upsell-duo/04-experience-cliente/textes.csv
 * (lignes `source = dictionnaire`). Ce test relit le fichier : un texte réécrit
 * dans le code, ou changé dans le dossier sans le code, le fait échouer.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { getWizardDictionary, type DictionaryLanguage, type WizardDictionary } from './dictionary';

const CSV_PATH = path.resolve(
  __dirname,
  '../../../../../../docs/upsell-duo/04-experience-cliente/textes.csv',
);

const LANGUAGES = ['fr', 'ar', 'en'] as const satisfies readonly DictionaryLanguage[];

/** Valeurs d'essai : aucune ne ressemble à un texte du dictionnaire. */
const TOTAL = '§TOTAL§';
const PRICE = '§PRIX§';
const KITS = 2;

type UpsellTexts = WizardDictionary['upsell'];

/** Clé de textes.csv → texte du dictionnaire, variables remplacées par les valeurs d'essai. */
const RENDER: Record<string, (t: UpsellTexts) => string> = {
  'annonce.ajout': (t) => t.announceAdded,
  'annonce.retrait': (t) => t.announceRemoved,
  'annonce.prix_change': (t) => t.announcePriceChanged,
  'merci.contenu': (t) => t.thankYouContent(KITS, TOTAL),
  'merci.indisponible': (t) => t.thankYouUnavailable,
  'recap.ligne_duo': (t) => t.recapDuoLine(PRICE),
};

/** Lecteur CSV minimal : champs entre guillemets, guillemets doublés. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

interface SourceText {
  key: string;
  language: DictionaryLanguage;
  text: string;
}

function dictionaryRows(): SourceText[] {
  const [header, ...rows] = parseCsv(readFileSync(CSV_PATH, 'utf8'));
  const col = (name: string) => {
    const index = header!.indexOf(name);
    if (index < 0) throw new Error(`colonne absente de textes.csv : ${name}`);
    return index;
  };
  const [cle, langue, source, texte] = [col('cle'), col('langue'), col('source'), col('texte')];
  return rows
    .filter((r) => r[source] === 'dictionnaire')
    .map((r) => ({
      key: r[cle]!,
      language: r[langue] as DictionaryLanguage,
      text: r[texte]!,
    }));
}

function fillVariables(text: string): string {
  return text
    .replaceAll('{{nb_kits}}', String(KITS))
    .replaceAll('{{total}}', TOTAL)
    .replaceAll('{{prix}}', PRICE);
}

/** Tous les textes rendus d'une langue, variables remplies. */
function renderedTexts(language: DictionaryLanguage): string[] {
  const t = getWizardDictionary(language).upsell;
  return Object.values(RENDER).map((render) => render(t));
}

describe('section upsell du dictionnaire — reprise de textes.csv', () => {
  const source = dictionaryRows();

  it('textes.csv porte 6 textes de dictionnaire en 3 langues', () => {
    expect(source).toHaveLength(18);
    expect([...new Set(source.map((s) => s.key))].sort()).toEqual(Object.keys(RENDER).sort());
    for (const language of LANGUAGES) {
      expect(source.filter((s) => s.language === language)).toHaveLength(6);
    }
  });

  it.each(source.map((s) => ({ ...s, id: `${s.key} [${s.language}]` })))(
    '$id est repris sans réécriture',
    ({ key, language, text }) => {
      const render = RENDER[key];
      expect(render, `clé sans correspondance : ${key}`).toBeDefined();
      expect(render!(getWizardDictionary(language).upsell)).toBe(fillVariables(text));
    },
  );

  it.each(LANGUAGES)('%s : la section ne porte aucune clé hors de textes.csv', (language) => {
    expect(Object.keys(getWizardDictionary(language).upsell)).toHaveLength(
      Object.keys(RENDER).length,
    );
  });
});

describe('section upsell du dictionnaire — règles de texte', () => {
  it.each(LANGUAGES)('%s : aucune devise écrite en dur (AR12, AR29)', (language) => {
    for (const text of renderedTexts(language)) {
      expect(text).not.toMatch(/MAD|DHS?\b|dirham/i);
      expect(text).not.toMatch(/درهم|دراهم|د\.م/);
    }
  });

  it.each(LANGUAGES)('%s : le montant reçu est rendu tel quel, sans chiffre ajouté', (language) => {
    const t = getWizardDictionary(language).upsell;
    expect(t.thankYouContent(KITS, '158 MAD')).toContain('158 MAD');
    expect(t.recapDuoLine('99 MAD')).toContain('99 MAD');
    // aucun texte ne suppose un prix (AR30) : pas de 59, 99, 158, 199, 298 en dur
    for (const text of renderedTexts(language)) {
      expect(text).not.toMatch(/59|99|158|298/);
    }
  });

  it.each(LANGUAGES)("%s : ni point d'exclamation, ni emoji (C1–C9, D22)", (language) => {
    for (const text of renderedTexts(language)) {
      expect(text).not.toMatch(/[!！]/);
      expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });

  it('fr : vouvoiement, aucun tutoiement', () => {
    for (const text of renderedTexts('fr')) {
      expect(text).not.toMatch(/\b(tu|te|toi|ton|ta|tes)\b/i);
      expect(text).not.toMatch(/\bt['’]/i);
    }
  });

  it.each(LANGUAGES)('%s : ni urgence ni rareté', (language) => {
    for (const text of renderedTexts(language)) {
      expect(text).not.toMatch(/vite|dernière chance|plus que|hurry|only \d|last chance|سارعي|فرصة أخيرة/i);
    }
  });
});
