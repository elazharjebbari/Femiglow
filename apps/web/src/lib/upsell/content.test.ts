// @vitest-environment node
/**
 * Résolution du contenu (UPS-014) — CONT-01, CONT-02 ; remplacement, variable
 * absente, isolement des montants en arabe (editeur-presentation.md §13).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { upsellContentFixture } from '@/test/factories/upsell.factory';

import { loadUpsellExamples } from './__fixtures__';
import {
  UPSELL_REQUIRED_BLOCKS,
  extractVariableNames,
  resolveBlock,
  resolveContent,
  resolvedBlockToText,
  upsellContentLocale,
  type UpsellResolvedContent,
} from './content';
import {
  UPSELL_BLOCK_KEYS,
  UPSELL_TEMPLATES,
  UPSELL_TEMPLATE_BLOCKS,
  type UpsellContent,
  type UpsellVariables,
} from './contracts';

/** Cas « avec code promo » du référentiel : 99 + 59 = 158, économie 40. */
const AVEC_CODE: UpsellVariables = {
  prix: 5900,
  prix_reference: 9900,
  economie: 4000,
  total: 15800,
  prix_par_kit: 7900,
  nb_kits: 2,
  ville: 'Casablanca',
  prenom: 'Salma',
  taux_prise: null,
};
/** Cas « sans code promo » : 199 + 99 = 298, économie 100. */
const SANS_CODE: UpsellVariables = { ...AVEC_CODE, prix: 9900, prix_reference: 19900, economie: 10000, total: 29800, prix_par_kit: 14900 };

function ok(result: UpsellResolvedContent) {
  if (!result.ok) throw new Error(`contenu manquant : ${result.missingBlocks.join(', ')}`);
  return result;
}

/** Formateur de test : il ne sert qu'à lire les segments, il n'est pas celui du site. */
const lire = (cents: number) => `<${cents}>`;

describe('resolveBlock — variables', () => {
  it('texte sans variable : un seul segment de texte', () => {
    expect(resolveBlock('Même colis, même livraison.', AVEC_CODE)).toEqual({
      segments: [{ type: 'text', text: 'Même colis, même livraison.' }],
      empty: false,
      missingVariables: [],
      unknownVariables: [],
    });
  });

  it('un montant reste un nombre de centimes : ni format, ni devise', () => {
    const block = resolveBlock('+{{prix}}', AVEC_CODE);
    expect(block.segments).toEqual([
      { type: 'text', text: '+' },
      { type: 'amount', variable: 'prix', cents: 5900 },
    ]);
    expect(JSON.stringify(block)).not.toMatch(/MAD|درهم|59[,.]|"59"/u);
  });

  it.each([
    ['prix', 5900],
    ['prix_reference', 9900],
    ['economie', 4000],
    ['total', 15800],
    ['prix_par_kit', 7900],
  ] as const)('{{%s}} : segment de montant en centimes', (variable, cents) => {
    expect(resolveBlock(`{{${variable}}}`, AVEC_CODE).segments).toEqual([{ type: 'amount', variable, cents }]);
  });

  it('les valeurs suivent le cas en cours (AR30) : aucun texte ne suppose 59', () => {
    const texte = '2e kit ajouté · vous économisez {{economie}}';
    expect(resolveBlock(texte, AVEC_CODE).segments.at(-1)).toEqual({ type: 'amount', variable: 'economie', cents: 4000 });
    expect(resolveBlock(texte, SANS_CODE).segments.at(-1)).toEqual({ type: 'amount', variable: 'economie', cents: 10000 });
  });

  it('ville, prénom, nombre de kits : segments de texte à isoler', () => {
    expect(resolveBlock('{{prenom}}, {{nb_kits}} kits pour {{ville}}', AVEC_CODE).segments).toEqual([
      { type: 'value', variable: 'prenom', text: 'Salma' },
      { type: 'text', text: ', ' },
      { type: 'value', variable: 'nb_kits', text: '2' },
      { type: 'text', text: ' kits pour ' },
      { type: 'value', variable: 'ville', text: 'Casablanca' },
    ]);
  });

  it('espaces dans les accolades admis ; accolades non fermées : du texte', () => {
    expect(resolveBlock('+{{ prix }}', AVEC_CODE).segments[1]).toEqual({ type: 'amount', variable: 'prix', cents: 5900 });
    expect(resolveBlock('+{{prix', AVEC_CODE).segments).toEqual([{ type: 'text', text: '+{{prix' }]);
  });

  it('variable inconnue : laissée visible telle quelle, et signalée', () => {
    const block = resolveBlock('Avec {{remise}} et {{Prix}}', AVEC_CODE);
    expect(block.unknownVariables).toEqual(['remise', 'Prix']);
    expect(resolvedBlockToText(block, lire)).toBe('Avec {{remise}} et {{Prix}}');
    expect(block.segments[1]).toEqual({ type: 'unknown', raw: '{{remise}}', name: 'remise' });
  });
});

describe('resolveBlock — valeurs indisponibles', () => {
  it('{{taux_prise}} n\'est résolue que si une valeur mesurée est fournie (C9)', () => {
    const texte = 'Un 2e kit pour maman · {{taux_prise}} % des clientes l\'ajoutent';
    const sans = resolveBlock(texte, AVEC_CODE);
    expect(resolvedBlockToText(sans, lire)).toBe('Un 2e kit pour maman');
    expect(sans.missingVariables).toEqual(['taux_prise']);
    expect(JSON.stringify(sans.segments)).not.toContain('taux_prise');

    const seul = resolveBlock('{{taux_prise}} % des clientes l\'ajoutent', AVEC_CODE);
    expect(seul).toMatchObject({ segments: [], empty: true, missingVariables: ['taux_prise'] });

    const mesure = resolveBlock(texte, { ...AVEC_CODE, taux_prise: 25 });
    expect(resolvedBlockToText(mesure, lire)).toBe('Un 2e kit pour maman · 25 % des clientes l\'ajoutent');
    expect(mesure.missingVariables).toEqual([]);
  });

  it('montant indisponible : la proposition qui le porte est retirée, pas de phrase trouée', () => {
    const rienABarrer: UpsellVariables = { ...SANS_CODE, prix_reference: null, economie: null };
    const titre = resolveBlock('2e kit ajouté · vous économisez {{economie}}', rienABarrer);
    expect(titre.segments).toEqual([{ type: 'text', text: '2e kit ajouté' }]);
    expect(titre.missingVariables).toEqual(['economie']);

    const reference = resolveBlock('au lieu de {{prix_reference}}', rienABarrer);
    expect(reference).toMatchObject({ segments: [], empty: true, missingVariables: ['prix_reference'] });

    const milieu = resolveBlock('{{nb_kits}} kits · {{prix_par_kit}} le kit · {{total}} + livraison', {
      ...rienABarrer,
      prix_par_kit: null,
    });
    expect(resolvedBlockToText(milieu, lire)).toBe('2 kits · <29800> + livraison');
  });

  it('prénom inconnu : la variable part avec sa ponctuation orpheline', () => {
    const inconnue = { ...AVEC_CODE, prenom: null, ville: '  ' };
    const texte = (t: string) => resolvedBlockToText(resolveBlock(t, inconnue), lire);
    expect(texte('{{prenom}}, un 2e kit pour votre maman')).toBe('un 2e kit pour votre maman');
    expect(texte('{{prenom}}، كيت ثانٍ لوالدتكِ')).toBe('كيت ثانٍ لوالدتكِ');
    expect(texte('Bonjour {{prenom}}, un 2e kit')).toBe('Bonjour, un 2e kit');
    expect(texte('Un 2e kit pour vous, {{prenom}}')).toBe('Un 2e kit pour vous');
    expect(texte('Livré à {{ville}} · même colis')).toBe('Livré à · même colis');
    expect(resolveBlock('{{prenom}}', inconnue)).toMatchObject({ empty: true, missingVariables: ['prenom'] });
    expect(resolveBlock('{{prenom}}, un kit', inconnue).missingVariables).toEqual(['prenom']);
  });

  it('texte vide ou hors contrat : bloc vide, jamais d\'exception', () => {
    for (const texte of ['', '   ', null, undefined, 12, {}] as unknown as string[]) {
      expect(() => resolveBlock(texte, AVEC_CODE)).not.toThrow();
      expect(resolveBlock(texte, AVEC_CODE)).toMatchObject({ segments: [], empty: true });
    }
  });
});

describe('resolveContent — blocs par langue', () => {
  const contenu = upsellContentFixture();

  it('français : les six blocs de la carte, variables résolues', () => {
    const result = ok(resolveContent(contenu, 'fr', AVEC_CODE, 'carte_case'));
    expect(result.locale).toBe('fr');
    expect(Object.keys(result.blocks).sort()).toEqual(
      ['assurance', 'detail_coche', 'prix', 'prix_reference', 'titre', 'titre_coche'].sort(),
    );
    expect(result.unknownVariables).toEqual([]);
    const texte = (key: keyof typeof result.blocks) => {
      const block = result.blocks[key];
      if (!block) throw new Error(`bloc ${key} absent`);
      return resolvedBlockToText(block, lire);
    };
    expect(texte('titre')).toBe('Un 2e kit pour maman ou ma sœur');
    expect(texte('prix')).toBe('+<5900>');
    expect(texte('prix_reference')).toBe('au lieu de <9900>');
    expect(texte('titre_coche')).toBe('2e kit ajouté · vous économisez <4000>');
    expect(texte('detail_coche')).toBe('2 kits · <15800> + livraison');
  });

  it('arabe : mêmes segments de montant, isolés du texte (jamais de chiffre ni de devise dans le texte)', () => {
    const result = ok(resolveContent(contenu, 'ar', AVEC_CODE, 'carte_case'));
    expect(result.locale).toBe('ar');
    expect(result.blocks.prix_reference?.segments).toEqual([
      { type: 'text', text: 'بدل ' },
      { type: 'amount', variable: 'prix_reference', cents: 9900 },
    ]);
    expect(result.blocks.detail_coche?.segments).toEqual([
      { type: 'text', text: 'كيتان · ' },
      { type: 'amount', variable: 'total', cents: 15800 },
      { type: 'text', text: ' + التوصيل' },
    ]);
    for (const block of Object.values(result.blocks)) {
      for (const segment of block.segments) {
        if (segment.type === 'text') expect(segment.text).not.toMatch(/\d{2,}|درهم|MAD/u);
      }
    }
  });

  it('anglais : affiche le français (périmètre v1)', () => {
    expect(upsellContentLocale('en')).toBe('fr');
    expect(upsellContentLocale('ar')).toBe('ar');
    expect(upsellContentLocale('xx')).toBe('fr');
    expect(resolveContent(contenu, 'en', AVEC_CODE, 'carte_case')).toEqual(
      resolveContent(contenu, 'fr', AVEC_CODE, 'carte_case'),
    );
  });

  it('bloc obligatoire vide pour la langue : « contenu manquant », aucune exception', () => {
    const troue: UpsellContent = { ...contenu, ar: { ...contenu.ar, titre_coche: '   ', assurance: undefined } };
    expect(resolveContent(troue, 'ar', AVEC_CODE, 'carte_case')).toEqual({
      ok: false,
      reason: 'content_missing',
      locale: 'ar',
      missingBlocks: ['assurance', 'titre_coche'],
    });
    // L'autre langue n'est pas touchée.
    expect(resolveContent(troue, 'fr', AVEC_CODE, 'carte_case').ok).toBe(true);
    // ligne_discrete ne demande ni assurance ni detail_coche.
    const ligne: UpsellContent = { fr: { titre: 'J\'ajoute un 2e kit', prix: '+{{prix}}', titre_coche: '2e kit ajouté' } };
    expect(resolveContent(ligne, 'fr', AVEC_CODE, 'ligne_discrete').ok).toBe(true);
    expect(resolveContent(ligne, 'fr', AVEC_CODE, 'carte_case')).toMatchObject({
      ok: false,
      missingBlocks: ['assurance', 'detail_coche'],
    });
  });

  it('bloc facultatif vide : pas un manque ; il est simplement absent du résultat', () => {
    const sansReference: UpsellContent = { fr: { ...contenu.fr, prix_reference: '' } };
    const result = ok(resolveContent(sansReference, 'fr', AVEC_CODE, 'carte_case'));
    expect('prix_reference' in result.blocks).toBe(false);
  });

  it('bloc obligatoire rempli mais sans valeur à montrer : rendu vide, pas « contenu manquant »', () => {
    const result = ok(resolveContent(contenu, 'fr', { ...SANS_CODE, prix_reference: null, economie: null }, 'carte_case'));
    expect(result.blocks.prix_reference).toMatchObject({ empty: true });
    expect(result.blocks.titre_coche?.segments).toEqual([{ type: 'text', text: '2e kit ajouté' }]);
  });

  it('langue absente, contenu nul ou hors contrat : « contenu manquant », aucune exception', () => {
    const horsContrat = [null, undefined, {}, { fr: {} }, { fr: null }, { fr: 'texte' }, { fr: { titre: 12 } }, 'texte', 7];
    for (const c of horsContrat as unknown as UpsellContent[]) {
      expect(() => resolveContent(c, 'fr', AVEC_CODE, 'carte_case')).not.toThrow();
      expect(resolveContent(c, 'fr', AVEC_CODE, 'carte_case')).toMatchObject({ ok: false, reason: 'content_missing' });
      expect(resolveContent(c, 'fr', AVEC_CODE)).toMatchObject({ ok: false, reason: 'content_missing' });
    }
    expect(() => resolveContent(contenu, 'fr', null as unknown as UpsellVariables, 'carte_case')).not.toThrow();
  });

  it('sans gabarit : tous les blocs remplis sont résolus, rien n\'est exigé', () => {
    const result = ok(resolveContent({ fr: { titre: 'Un 2e kit' } }, 'fr', AVEC_CODE));
    expect(Object.keys(result.blocks)).toEqual(['titre']);
  });

  it('variable inconnue : résolue quand même, signalée au niveau du contenu', () => {
    const result = ok(resolveContent({ fr: { ...contenu.fr, titre: 'Un kit {{remise}}' } }, 'fr', AVEC_CODE, 'carte_case'));
    expect(result.unknownVariables).toEqual(['remise']);
  });

  it('la marque de relecture (_relu) n\'est pas un bloc', () => {
    const relu: UpsellContent = { ar: { ...contenu.ar, _relu: { par: 'Relectrice', le: '2026-12-10' } } };
    const result = ok(resolveContent(relu, 'ar', AVEC_CODE, 'carte_case'));
    expect(Object.keys(result.blocks)).not.toContain('_relu');
  });

  it('les présentations du jeu d\'exemple se résolvent dans les deux langues et les deux cas de prix', () => {
    for (const presentation of loadUpsellExamples().upsell_presentation) {
      for (const locale of ['fr', 'ar'] as const) {
        for (const variables of [AVEC_CODE, SANS_CODE]) {
          const result = ok(resolveContent(presentation.content, locale, variables, presentation.template));
          expect(result.unknownVariables).toEqual([]);
          expect(Object.values(result.blocks).every((block) => !block.empty)).toBe(true);
        }
      }
    }
  });
});

describe('content.ts — contrat du module', () => {
  it('blocs obligatoires : un sous-ensemble des blocs lus par le gabarit', () => {
    expect(Object.keys(UPSELL_REQUIRED_BLOCKS).sort()).toEqual([...UPSELL_TEMPLATES].sort());
    for (const template of UPSELL_TEMPLATES) {
      for (const key of UPSELL_REQUIRED_BLOCKS[template]) {
        expect(UPSELL_TEMPLATE_BLOCKS[template]).toContain(key);
        expect(UPSELL_BLOCK_KEYS).toContain(key);
      }
      expect(UPSELL_REQUIRED_BLOCKS[template]).not.toContain('prix_reference');
    }
  });

  it('extractVariableNames : dans l\'ordre, connues ou non', () => {
    expect(extractVariableNames('{{nb_kits}} kits · {{total}} + {{remise}} {{total}}')).toEqual([
      'nb_kits',
      'total',
      'remise',
      'total',
    ]);
    expect(extractVariableNames('Sans variable')).toEqual([]);
  });

  it('pure : mêmes entrées, même sortie ; entrées gelées intactes', () => {
    const contenu = upsellContentFixture();
    Object.freeze(contenu);
    Object.freeze(contenu.fr);
    const variables = Object.freeze({ ...AVEC_CODE });
    const avant = JSON.stringify([contenu, variables]);
    expect(resolveContent(contenu, 'fr', variables, 'carte_case')).toEqual(
      resolveContent(contenu, 'fr', variables, 'carte_case'),
    );
    expect(JSON.stringify([contenu, variables])).toBe(avant);
  });

  it('BO-05 — même fichier pour le navigateur et le serveur : il n\'importe que contracts.ts', () => {
    const source = readFileSync(resolve(__dirname, 'content.ts'), 'utf8');
    const imports = Array.from(source.matchAll(/from\s+'([^']+)'/gu), (match) => match[1]);
    expect(imports).toEqual(['./contracts']);
    expect(source).not.toMatch(/server-only|node:|process\.env|window\.|document\.|Date\.now|new Date|Math\.random/u);
  });

  it('ne formate aucun prix et n\'écrit aucune devise', () => {
    const code = readFileSync(resolve(__dirname, 'content.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//gu, '')
      .replace(/^\s*\/\/.*$/gmu, '');
    expect(code).not.toMatch(/toFixed|\/\s*100|Intl\.|toLocaleString|MAD|درهم|dirham/iu);
  });
});
