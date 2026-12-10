// @vitest-environment node
/**
 * Contrôle de conformité du contenu (UPS-015) — CONT-03 à CONT-07.
 * Chaque règle : un texte conforme, un texte refusé, en français et en arabe.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { upsellContentFixture, upsellStyleFixture } from '@/test/factories/upsell.factory';

import { loadUpsellExamples, parseCsv } from './__fixtures__';
import textesDepart from './__fixtures__/textes-depart.json';
import {
  UPSELL_LINT_RULES,
  hasBlockingLintIssue,
  lintBlockText,
  lintPresentation,
  type UpsellLintIssue,
  type UpsellLintRuleId,
} from './content-lint';
import {
  UPSELL_STYLE_ACCENTS,
  UPSELL_STYLE_BORDURES,
  UPSELL_STYLE_FONDS,
  UPSELL_TEMPLATES,
  upsellPresentationSchema,
  type UpsellContent,
  type UpsellLocale,
  type UpsellTemplate,
} from './contracts';

const ids = (issues: UpsellLintIssue[]): UpsellLintRuleId[] => issues.map((entry) => entry.id);
const texte = (bloc: string, langue: UpsellLocale, t: string, options = {}) => ids(lintBlockText(bloc, langue, t, options));
const bloquantes = (issues: UpsellLintIssue[]) => issues.filter((entry) => entry.niveau === 'bloquant');

const carte = (content: UpsellContent = upsellContentFixture(), style: unknown = upsellStyleFixture(), template: UpsellTemplate = 'carte_case') =>
  lintPresentation({ template, content, style });

describe('présentation de départ', () => {
  it('la carte de départ : aucune erreur, aucun avertissement', () => {
    expect(carte()).toEqual([]);
  });

  it('chaque résultat a la forme { id, niveau, bloc, langue, message }, niveau conforme à regles.yaml', () => {
    const issues = carte({ fr: { titre: 'VITE !' } });
    expect(issues.length).toBeGreaterThan(0);
    for (const entry of issues) {
      expect(Object.keys(entry).sort()).toEqual(['bloc', 'id', 'langue', 'message', 'niveau']);
      expect(entry.niveau).toBe(UPSELL_LINT_RULES[entry.id]);
      expect(entry.message.length).toBeGreaterThan(5);
    }
  });

  it('les niveaux sont ceux de regles.yaml', () => {
    const yaml = readFileSync(resolve(__dirname, '../../../../../docs/upsell-duo/02-principes/regles.yaml'), 'utf8');
    for (const [id, niveau] of Object.entries(UPSELL_LINT_RULES)) {
      const match = new RegExp(`- id: ${id}\\n\\s+niveau: (\\w+)`, 'u').exec(yaml);
      expect(match?.[1], id).toBe(niveau);
    }
  });
});

describe('C6 — voix de la maison (bloquant)', () => {
  it.each([
    ['fr', 'Un 2e kit pour maman !'],
    ['fr', 'Un 2e kit pour maman！'],
    ['ar', 'كيت ثانٍ لوالدتكِ!'],
  ] as const)('point d\'exclamation (%s) : refusé', (langue, t) => {
    expect(texte('titre', langue, t)).toContain('C6-exclamation');
  });

  it.each([
    ['fr', 'Un 2e kit pour maman 🎁'],
    ['fr', 'Un 2e kit ❤ pour maman'],
    ['fr', 'Un 2e kit → pour maman'],
    ['fr', '✓ Même colis'],
    ['ar', 'كيت ثانٍ لوالدتكِ 💝'],
    ['ar', '★ كيت ثانٍ'],
  ] as const)('emoji ou pictogramme (%s) : refusé — %s', (langue, t) => {
    expect(texte('titre', langue, t)).toContain('C6-emoji');
  });

  it('majuscules continues : refusées à partir de 4 lettres', () => {
    expect(texte('titre', 'fr', 'Un 2e kit OFFERT pour maman')).toContain('C6-majuscules');
    expect(texte('titre', 'fr', 'ÉCONOMISEZ sur le 2e kit')).toContain('C6-majuscules');
    expect(lintBlockText('titre', 'fr', 'Un 2e kit OFFERT')[0]?.message).toContain('OFFERT');
    expect(texte('titre', 'fr', 'Un 2e kit FemiGlow, le SPF en plus')).not.toContain('C6-majuscules');
    expect(texte('titre', 'ar', 'كيت ثانٍ لوالدتكِ أو لأختكِ')).not.toContain('C6-majuscules');
    // Le nom d'une variable n'est pas un mot du texte.
    expect(texte('titre', 'fr', 'Un 2e kit pour {{PRENOM}}')).not.toContain('C6-majuscules');
  });

  it.each([
    ['fr', 'La promo du 2e kit', 'promo'],
    ['fr', 'Un deal pour maman', 'deal'],
    ['fr', 'Offre exclusive : un 2e kit', 'exclusive'],
    ['fr', 'Prix VIP sur le 2e kit', 'vip'],
    ['fr', 'Dernière chance pour le 2e kit', 'dernière chance'],
    ['fr', 'Vite, un 2e kit', 'vite'],
    ['fr', 'Offre limitée sur le 2e kit', 'offre limitée'],
    ['fr', 'Un 2e kit gratuit', 'gratuit'],
    ['ar', 'عرض محدود على الكيت الثاني', 'عرض محدود'],
    ['ar', 'آخر فرصة للكيت الثاني', 'آخر فرصة'],
    ['ar', 'سارعي بإضافة كيت ثانٍ', 'سارعي'],
    ['ar', 'كيت ثانٍ بلاش', 'بلاش'],
  ] as const)('mot interdit (%s) : « %s » refusé', (langue, t, mot) => {
    const issues = lintBlockText('titre', langue, t);
    const found = issues.find((entry) => entry.id === 'C6-mots-interdits');
    expect(found?.niveau).toBe('bloquant');
    expect(found?.message.toLowerCase()).toContain(mot);
  });

  it('un mot interdit n\'est pas cherché à l\'intérieur d\'un autre mot', () => {
    expect(texte('titre', 'fr', 'Une promotrice vous conseille, évitez les idéals')).not.toContain('C6-mots-interdits');
    expect(texte('assurance', 'fr', 'Livraison du 2e kit gratuite.')).not.toContain('C6-mots-interdits');
    expect(texte('assurance', 'ar', 'توصيل الكيت الثاني بلاش.')).not.toContain('C6-mots-interdits');
  });

  it('textes conformes : aucune erreur', () => {
    expect(texte('titre', 'fr', 'Un 2e kit pour maman ou ma sœur')).toEqual([]);
    expect(texte('titre', 'ar', 'كيت ثانٍ لوالدتكِ أو لأختكِ')).toEqual([]);
    expect(texte('titre', 'ar', 'زيدي كيت تاني لماماك ولا ختك')).toEqual([]);
  });
});

describe('R3 et C9 — rien de faux (bloquant)', () => {
  it.each([
    ['fr', 'Aujourd\'hui seulement : un 2e kit'],
    ['fr', 'Plus que 3 kits à ce prix'],
    ['fr', 'Il reste 2 kits'],
    ['fr', 'Offre valable encore 10 min'],
    ['fr', 'Fin de l\'offre dans 09:59'],
    ['fr', 'Jusqu\'à minuit, un 2e kit'],
    ['fr', 'Stock presque épuisé'],
    ['fr', 'Quantité limitée'],
    ['fr', 'Derniers jours pour le 2e kit'],
    ['ar', 'اليوم فقط: كيت ثانٍ'],
    ['ar', 'الكمية محدودة'],
    ['ar', 'لم يبقَ إلا 3 كيتات'],
    ['ar', 'ينتهي العرض الليلة'],
    ['en', 'Today only: a 2nd kit'],
    ['en', 'Only 3 left'],
  ] as const)('compte à rebours ou fausse rareté (%s) : refusé — %s', (langue, t) => {
    expect(texte('titre', langue, t)).toContain('R3-rarete');
  });

  it('textes conformes : pas de rareté', () => {
    expect(texte('assurance', 'fr', 'Même colis, même livraison.')).toEqual([]);
    expect(texte('merci', 'fr', '1 kit. Le 2e n\'était plus disponible.')).toEqual([]);
    expect(texte('merci', 'ar', 'كيت واحد. الكيت الثاني لم يعد متوفرًا.')).toEqual([]);
    expect(texte('titre', 'fr', 'Un 2e kit à garder ou à offrir')).toEqual([]);
  });

  it('{{taux_prise}} sans mesure, ou sous le seuil : refusé', () => {
    const t = '{{taux_prise}} % des clientes ajoutent un 2e kit';
    expect(texte('assurance', 'fr', t)).toContain('C9-preuve-sociale');
    expect(texte('assurance', 'fr', t, { takeRate: null })).toContain('C9-preuve-sociale');
    expect(texte('assurance', 'fr', t, { takeRate: { ratePct: 11, orders: 900 } })).toContain('C9-preuve-sociale');
    expect(texte('assurance', 'fr', t, { takeRate: { ratePct: 25, orders: 199 } })).toContain('C9-preuve-sociale');
    expect(texte('assurance', 'ar', '{{taux_prise}} % يضفن كيتًا ثانيًا')).toContain('C9-preuve-sociale');
  });

  it('{{taux_prise}} avec un taux mesuré ≥ 20 % sur 200 commandes : admis', () => {
    const t = '{{taux_prise}} % l\'ajoutent à leur commande';
    expect(texte('assurance', 'fr', t, { takeRate: { ratePct: 20, orders: 200 } })).toEqual([]);
    expect(texte('assurance', 'ar', '{{taux_prise}} % يضفن كيتًا ثانيًا', { takeRate: { ratePct: 31, orders: 450 } })).toEqual([]);
  });

  it('preuve sociale écrite en dur : refusée, mesure ou non', () => {
    const mesure = { takeRate: { ratePct: 40, orders: 900 } };
    expect(texte('assurance', 'fr', '25 % des clientes ajoutent un 2e kit', mesure)).toContain('C9-preuve-sociale');
    expect(texte('assurance', 'fr', '1 cliente sur 4 ajoute un 2e kit', mesure)).toContain('C9-preuve-sociale');
  });
});

describe('AR12 — devise en dur (bloquant)', () => {
  it.each([
    ['fr', '+{{prix}} MAD'],
    ['fr', 'Un 2e kit pour 59 mad'],
    ['fr', '+59 DH'],
    ['fr', 'Seulement 59 dirhams'],
    ['fr', '+59DH'],
    ['ar', '+{{prix}} درهم'],
    ['ar', 'كيت ثانٍ بـ 59 دراهم'],
    ['en', 'A 2nd kit for 59 MAD'],
  ] as const)('devise écrite (%s) : refusé — %s', (langue, t) => {
    expect(texte('prix', langue, t)).toContain('AR12-devise');
  });

  it('le montant vient de la variable : admis ; « Madame » n\'est pas une devise', () => {
    expect(texte('prix', 'fr', '+{{prix}}')).toEqual([]);
    expect(texte('prix', 'ar', '+{{prix}}')).toEqual([]);
    expect(texte('titre', 'fr', 'Madame, un 2e kit pour votre maman')).toEqual([]);
  });
});

describe('VARIABLES (bloquant)', () => {
  it('variable inconnue : refusée, nommée dans le message', () => {
    const issues = lintBlockText('titre', 'fr', 'Un 2e kit avec {{remise}} et {{Prix}}');
    expect(ids(issues)).toEqual(['VARIABLES', 'VARIABLES']);
    expect(issues[0]?.message).toContain('{{remise}}');
    expect(texte('titre', 'ar', 'كيت ثانٍ {{خصم}}')).toContain('VARIABLES');
  });

  it('accolades mal fermées : refusées', () => {
    expect(texte('prix', 'fr', '+{{prix}')).toContain('VARIABLES');
    expect(texte('prix', 'fr', '+{{ prix reference }}')).toContain('VARIABLES');
  });

  it('les neuf variables du référentiel : admises', () => {
    const toutes = '{{prix}} {{prix_reference}} {{economie}} {{prix_par_kit}} {{ville}} {{prenom}} {{nb_kits}}';
    expect(texte('assurance', 'fr', toutes)).toEqual([]);
    expect(texte('detail_coche', 'fr', '{{total}}')).toEqual([]);
    expect(texte('assurance', 'fr', '{{taux_prise}}', { takeRate: { ratePct: 30, orders: 300 } })).toEqual([]);
  });
});

describe('C7 — longueur (bloquant), variables remplacées par des valeurs d\'exemple', () => {
  const long = (n: number) => 'a'.repeat(n);

  it('titre et titre coché : 60 au plus', () => {
    expect(texte('titre', 'fr', long(60))).toEqual([]);
    expect(texte('titre', 'fr', long(61))).toEqual(['C7-longueur-titre']);
    expect(texte('titre_coche', 'fr', long(61))).toEqual(['C7-longueur-titre']);
    expect(lintBlockText('titre', 'fr', long(64))[0]?.message).toBe('64 caractères ; 60 au plus.');
    expect(texte('titre', 'ar', 'ك'.repeat(61))).toEqual(['C7-longueur-titre']);
    expect(texte('titre', 'ar', 'ك'.repeat(60))).toEqual([]);
  });

  it('assurance et détail coché : 70 au plus', () => {
    expect(texte('assurance', 'fr', long(70))).toEqual([]);
    expect(texte('assurance', 'fr', long(71))).toEqual(['C7-longueur-sous-texte']);
    expect(texte('detail_coche', 'ar', 'ك'.repeat(71))).toEqual(['C7-longueur-sous-texte']);
  });

  it('la longueur compte la valeur d\'exemple, pas le nom de la variable', () => {
    // 53 lettres + « {{prix}} » : 62 caractères écrits, 60 rendus avec un montant d'exemple de 7 caractères.
    expect(texte('titre', 'fr', `${long(53)}{{prix}}`)).toEqual([]);
    expect(texte('titre', 'fr', `${long(54)}{{prix}}`)).toEqual(['C7-longueur-titre']);
    // Le formateur de l'éditeur fait foi quand il est fourni.
    const court = { formatExampleAmount: () => '59' };
    expect(texte('titre', 'fr', `${long(58)}{{prix}}`, court)).toEqual([]);
    expect(texte('titre', 'fr', `${long(50)}{{prenom}}`, { exampleValues: { prenom: 'Fatima-Zahra' } })).toEqual([
      'C7-longueur-titre',
    ]);
  });
});

describe('C5 et C3 — tournure du libellé', () => {
  it.each([
    ['fr', 'Non merci, un seul kit'],
    ['fr', 'Ne pas ajouter de 2e kit'],
    ['fr', 'Je ne veux pas de 2e kit'],
    ['ar', 'لا أريد كيتًا ثانيًا'],
  ] as const)('libellé négatif (%s) : refusé', (langue, t) => {
    expect(lintBlockText('titre', langue, t).find((entry) => entry.id === 'C5-negatif')?.niveau).toBe('bloquant');
  });

  it('libellé affirmatif : admis ; la règle ne vise que le libellé de la case', () => {
    expect(texte('titre', 'fr', 'J\'ajoute un 2e kit')).toEqual([]);
    expect(texte('titre', 'ar', 'أضيف كيتًا ثانيًا')).toEqual([]);
    expect(texte('titre', 'fr', 'Nonchalante ou pressée, un 2e kit')).toEqual([]);
    expect(texte('assurance', 'fr', 'Non modifié : même colis, même livraison.')).toEqual([]);
  });

  it('cadeau et remise dans le même titre : avertissement', () => {
    const fr = lintBlockText('titre', 'fr', 'Un cadeau à moitié prix pour maman');
    expect(fr.map((entry) => [entry.id, entry.niveau])).toEqual([['C3-cadeau-remise', 'avertissement']]);
    expect(texte('titre', 'fr', 'Un 2e kit à offrir, -40 %')).toContain('C3-cadeau-remise');
    expect(texte('titre', 'ar', 'هدية بنصف الثمن لوالدتكِ')).toContain('C3-cadeau-remise');
    expect(texte('titre', 'fr', 'Un 2e kit, pour vous ou pour offrir')).toEqual([]);
    expect(texte('titre', 'ar', 'هدية لوالدتكِ')).toEqual([]);
  });
});

describe('règles de la présentation entière', () => {
  const base = upsellContentFixture();

  it('LANGUES : bloc obligatoire vide en français ou en arabe — bloquant, bloc et langue nommés', () => {
    const issues = carte({ fr: base.fr, ar: { ...base.ar, titre_coche: ' ' } });
    expect(issues).toEqual([
      { id: 'LANGUES', niveau: 'bloquant', bloc: 'titre_coche', langue: 'ar', message: 'Le bloc titre coché est vide en arabe.' },
    ]);
    const sansArabe = carte({ fr: base.fr });
    expect(sansArabe.filter((entry) => entry.id === 'LANGUES').map((entry) => [entry.bloc, entry.langue])).toEqual([
      ['titre', 'ar'],
      ['prix', 'ar'],
      ['assurance', 'ar'],
      ['titre_coche', 'ar'],
      ['detail_coche', 'ar'],
    ]);
    expect(carte({ ar: base.ar }).some((entry) => entry.id === 'LANGUES' && entry.langue === 'fr')).toBe(true);
  });

  it('LANGUES : le bloc facultatif prix_reference peut rester vide', () => {
    const sans = { fr: { ...base.fr, prix_reference: '' }, ar: { ...base.ar, prix_reference: '' } };
    expect(ids(carte(sans))).not.toContain('LANGUES');
  });

  it('B1 : {{prix}} dans le titre OU dans le bloc prix', () => {
    // Dans le bloc prix (texte de départ) : rien à signaler.
    expect(ids(carte())).not.toContain('B1-supplement');
    // Dans le titre seulement : admis aussi.
    const dansLeTitre = {
      fr: { ...base.fr, titre: 'J\'ajoute un 2e kit pour {{prix}}', prix: '{{prix_par_kit}} le kit' },
      ar: { ...base.ar, titre: 'أضيف كيتًا ثانيًا بـ {{prix}}', prix: '{{prix_par_kit}} للكيت الواحد' },
    };
    expect(ids(carte(dansLeTitre))).not.toContain('B1-supplement');
    // Ni dans l'un ni dans l'autre : avertissement, par langue.
    const nullePart = { fr: { ...base.fr, prix: '{{prix_par_kit}} le kit' }, ar: base.ar };
    expect(carte(nullePart)).toEqual([
      {
        id: 'B1-supplement',
        niveau: 'avertissement',
        bloc: 'prix',
        langue: 'fr',
        message: 'Le titre ou le bloc prix n\'affiche pas le supplément ({{prix}}).',
      },
    ]);
    expect(hasBlockingLintIssue(carte(nullePart))).toBe(false);
  });

  it('B1 : {{total}} seulement dans les blocs de l\'état coché', () => {
    const totalDansLeTitre = { fr: { ...base.fr, titre: 'Deux kits pour {{total}}' }, ar: base.ar };
    const issues = carte(totalDansLeTitre);
    expect(issues.map((entry) => [entry.id, entry.bloc, entry.langue])).toEqual([['B1-supplement', 'titre', 'fr']]);
  });

  it('B2 : offre avec prix de référence, ni {{prix_reference}} ni {{economie}} — avertissement', () => {
    const sobre = {
      fr: { ...base.fr, prix_reference: '', titre_coche: '2e kit ajouté à votre commande' },
      ar: { ...base.ar, prix_reference: '', titre_coche: 'أُضيف الكيت الثاني إلى طلبكِ' },
    };
    expect(carte(sobre).map((entry) => [entry.id, entry.niveau, entry.langue])).toEqual([
      ['B2-reference', 'avertissement', 'fr'],
      ['B2-reference', 'avertissement', 'ar'],
    ]);
    expect(lintPresentation({ template: 'carte_case', content: sobre, style: upsellStyleFixture() }, { offerHasReference: false })).toEqual([]);
  });

  it('B9 : sous-texte sans assurance — avertissement ; attendu pour ligne_discrete', () => {
    const vague = { fr: { ...base.fr, assurance: 'Un geste simple.' }, ar: { ...base.ar, assurance: 'لفتة بسيطة.' } };
    expect(carte(vague).map((entry) => [entry.id, entry.niveau, entry.bloc, entry.langue])).toEqual([
      ['B9-assurances', 'avertissement', 'assurance', 'fr'],
      ['B9-assurances', 'avertissement', 'assurance', 'ar'],
    ]);
    const ligne: UpsellContent = {
      fr: { titre: 'J\'ajoute un 2e kit', prix: '+{{prix}}', prix_reference: 'au lieu de {{prix_reference}}', titre_coche: '2e kit ajouté · {{total}} + livraison' },
      ar: { titre: 'أضيف كيتًا ثانيًا', prix: '+{{prix}}', prix_reference: 'بدل {{prix_reference}}', titre_coche: 'أُضيف الكيت الثاني · {{total}} + التوصيل' },
    };
    const issues = lintPresentation({ template: 'ligne_discrete', content: ligne, style: { fond: 'ivoire', bordure: 'aucune', accent: 'sauge_profond' } });
    expect(ids(issues)).toEqual(['B9-assurances', 'B9-assurances']);
    expect(hasBlockingLintIssue(issues)).toBe(false);
  });

  it('une erreur de texte dans un bloc est rapportée avec son bloc et sa langue', () => {
    const issues = carte({ fr: base.fr, ar: { ...base.ar, assurance: 'في نفس الطلب، بنفس التوصيل!' } });
    expect(issues).toEqual([
      { id: 'C6-exclamation', niveau: 'bloquant', bloc: 'assurance', langue: 'ar', message: 'Pas de point d\'exclamation.' },
    ]);
  });

  it('entrées hors contrat : des erreurs, jamais d\'exception', () => {
    const horsContrat = [null, undefined, 'texte', 12, { fr: null }, { fr: { titre: 12 } }, []];
    for (const content of horsContrat) {
      expect(() => lintPresentation({ template: 'carte_case', content, style: upsellStyleFixture() })).not.toThrow();
      expect(hasBlockingLintIssue(lintPresentation({ template: 'carte_case', content, style: upsellStyleFixture() }))).toBe(true);
    }
    expect(() => lintPresentation(null as never)).not.toThrow();
    expect(hasBlockingLintIssue(lintPresentation(null as never))).toBe(true);
    expect(() => lintBlockText('titre', 'fr', null as never)).not.toThrow();
  });
});

describe('D1-style — forme (bloquant)', () => {
  const style = (s: unknown) => carte(upsellContentFixture(), s);

  it('toutes les combinaisons de la charte : fond teinté sans bordure, ou fond ivoire avec ou sans bordure', () => {
    for (const fond of UPSELL_STYLE_FONDS) {
      for (const bordure of UPSELL_STYLE_BORDURES) {
        for (const accent of UPSELL_STYLE_ACCENTS) {
          const admis = fond === 'ivoire' || bordure === 'aucune';
          expect(ids(style({ fond, bordure, accent })), `${fond} ${bordure} ${accent}`).toEqual(admis ? [] : ['D1-style']);
        }
      }
    }
  });

  it('fond teinté + bordure (AR17) : refusé, un seul trait suffit', () => {
    const issues = style({ fond: 'sable', bordure: 'fine', accent: 'sauge_profond' });
    expect(issues).toEqual([
      { id: 'D1-style', niveau: 'bloquant', bloc: 'style', langue: null, message: 'Style hors de la charte. Fond et bordure ensemble : un seul trait suffit.' },
    ]);
    expect(ids(style({ fond: 'rose_poudre', bordure: 'pointilles', accent: 'encre' }))).toEqual(['D1-style']);
  });

  it('or_poudre comme texte : refusé ; comme accent (décor) : admis', () => {
    expect(style({ fond: 'ivoire', bordure: 'fine', accent: 'or_poudre' })).toEqual([]);
    for (const horsCharte of [
      { fond: 'ivoire', bordure: 'fine', accent: 'encre', texte: 'or_poudre' },
      { fond: 'ivoire', bordure: 'fine', accent: 'or_poudre', couleur_texte: 'or_poudre' },
      { fond: 'or_poudre', bordure: 'aucune', accent: 'encre' },
    ]) {
      const issues = style(horsCharte);
      expect(ids(issues)).toEqual(['D1-style']);
      expect(issues[0]?.message).toContain('jamais du texte');
    }
  });

  it('prix barré en gris-sauge, couleur libre, grenat, valeur manquante : refusés', () => {
    expect(style({ fond: 'ivoire', bordure: 'fine', accent: 'encre', prix_barre: 'gris_sauge' })[0]?.message).toContain('gris-sauge');
    for (const horsCharte of [
      { fond: '#7A1F2B', bordure: 'aucune', accent: 'encre' },
      { fond: 'ivoire', bordure: 'aucune', accent: 'grenat' },
      { fond: 'ivoire', bordure: 'epaisse', accent: 'encre' },
      { fond: 'ivoire', bordure: 'aucune' },
      { fond: 'ivoire', bordure: 'aucune', accent: 'encre', ombre: 'forte' },
      null,
      'sable',
      [],
    ]) {
      const issues = style(horsCharte);
      expect(ids(issues), JSON.stringify(horsCharte)).toEqual(['D1-style']);
      expect(issues[0]?.niveau).toBe('bloquant');
    }
  });
});

describe('textes de départ (CONT-07) : 0 erreur bloquante', () => {
  type Texte = { cle: string; langue: UpsellLocale; registre: string; bloc: string; source: string; texte: string };
  const TEXTES = textesDepart.textes as Texte[];

  it('la copie est conforme à 04-experience-cliente/textes.csv', () => {
    const csv = readFileSync(resolve(__dirname, '../../../../../docs/upsell-duo/04-experience-cliente/textes.csv'), 'utf8');
    const [header, ...lines] = parseCsv(csv);
    const colonne = (nom: string) => header?.indexOf(nom) ?? -1;
    const attendu = lines.map((cells) => ({
      cle: cells[colonne('cle')],
      langue: cells[colonne('langue')],
      registre: cells[colonne('registre')],
      bloc: cells[colonne('bloc')],
      source: cells[colonne('source')],
      texte: cells[colonne('texte')],
    }));
    expect(TEXTES).toEqual(attendu);
    expect(TEXTES).toHaveLength(102);
    expect(new Set(TEXTES.map((t) => t.langue))).toEqual(new Set(['fr', 'ar', 'en']));
  });

  it.each(TEXTES.map((t) => [t.cle, t.langue, t] as const))('%s (%s) : aucune erreur bloquante', (_cle, _langue, t) => {
    expect(bloquantes(lintBlockText(t.bloc, t.langue, t.texte))).toEqual([]);
  });

  const depart = (langue: 'fr' | 'ar', cles: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(cles).map(([bloc, cle]) => {
        const found = TEXTES.find((t) => t.cle === cle && t.langue === langue);
        if (!found) throw new Error(`texte ${cle} (${langue}) absent`);
        return [bloc, found.texte];
      }),
    );

  const GABARITS: Record<UpsellTemplate, Record<string, string>> = {
    carte_case: {
      titre: 'titre.depart',
      prix: 'prix.depart',
      prix_reference: 'prix_reference.depart',
      assurance: 'assurance.depart',
      titre_coche: 'titre_coche.depart',
      detail_coche: 'detail_coche.depart',
    },
    carte_photo: {
      titre: 'titre.ouvert',
      prix: 'prix.depart',
      prix_reference: 'prix_reference.depart',
      assurance: 'assurance.paiement',
      titre_coche: 'titre_coche.depart',
      detail_coche: 'detail_coche.prix_par_kit',
      image_alt: 'image_alt.depart',
    },
    bascule_duo: {
      option_legende: 'bascule.legende',
      option_un: 'bascule.un_titre',
      option_un_detail: 'bascule.un_detail',
      option_deux: 'bascule.duo_titre',
      option_deux_detail: 'bascule.duo_detail',
      prix: 'prix.depart',
      prix_reference: 'prix_reference.depart',
    },
    ligne_discrete: {
      titre: 'ligne.depart',
      prix: 'prix.depart',
      prix_reference: 'prix_reference.depart',
      titre_coche: 'ligne_coche.depart',
    },
  };

  it.each(UPSELL_TEMPLATES.map((template) => [template] as const))(
    'gabarit %s monté avec ses textes de départ : 0 erreur bloquante',
    (template) => {
      const content = { fr: depart('fr', GABARITS[template]), ar: depart('ar', GABARITS[template]) };
      const style = { fond: 'ivoire', bordure: template === 'ligne_discrete' ? 'aucune' : 'fine', accent: 'sauge_profond' };
      expect(upsellPresentationSchema.shape.content.safeParse(content).success).toBe(true);
      const issues = lintPresentation({ template, content, style });
      expect(bloquantes(issues)).toEqual([]);
      // Seul avertissement attendu : B9 pour les gabarits sans sous-texte d'assurance.
      const attendus = template === 'bascule_duo' || template === 'ligne_discrete' ? ['B9-assurances', 'B9-assurances'] : [];
      expect(ids(issues)).toEqual(attendus);
    },
  );

  it('variante « prix par kit » dans le titre : avertissement B1 attendu, pas de blocage (textes.csv)', () => {
    const content = {
      fr: { ...depart('fr', GABARITS.carte_case), titre: depart('fr', { titre: 'titre.prix_par_kit' }).titre, prix: '{{prix_par_kit}}' },
      ar: depart('ar', GABARITS.carte_case),
    };
    const issues = lintPresentation({ template: 'carte_case', content, style: upsellStyleFixture() });
    expect(issues.map((entry) => [entry.id, entry.niveau, entry.langue])).toEqual([['B1-supplement', 'avertissement', 'fr']]);
  });

  it('les présentations du jeu d\'exemple : 0 erreur bloquante', () => {
    for (const presentation of loadUpsellExamples().upsell_presentation) {
      const issues = lintPresentation({ template: presentation.template, content: presentation.content, style: presentation.style });
      expect(bloquantes(issues), presentation.name).toEqual([]);
    }
  });
});

describe('content-lint.ts — contrat du module (BO-05)', () => {
  it('même fichier pour le navigateur et le serveur : il n\'importe que contracts.ts et content.ts', () => {
    const source = readFileSync(resolve(__dirname, 'content-lint.ts'), 'utf8');
    const imports = Array.from(source.matchAll(/from\s+'([^']+)'/gu), (match) => match[1]).sort();
    expect(imports).toEqual(['./content', './contracts']);
    expect(source).not.toMatch(/server-only|node:|process\.env|window\.|document\.|Date\.now|new Date|Math\.random/u);
  });

  it('pure : mêmes entrées, même sortie, entrées gelées intactes', () => {
    const content = upsellContentFixture();
    Object.freeze(content);
    Object.freeze(content.fr);
    Object.freeze(content.ar);
    const style = Object.freeze({ fond: 'sable', bordure: 'fine', accent: 'or_poudre' });
    const avant = JSON.stringify([content, style]);
    const une = lintPresentation({ template: 'carte_case', content, style });
    expect(lintPresentation({ template: 'carte_case', content, style })).toEqual(une);
    expect(JSON.stringify([content, style])).toBe(avant);
  });
});
