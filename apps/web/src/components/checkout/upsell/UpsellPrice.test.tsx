/**
 * UPS-024 — UpsellPrice, feuille de style de la carte, types des gabarits.
 * docs/upsell-duo/04-experience-cliente/composants.md §4, gabarits.md §2,
 * accessibilite.md §3 ; arbitrages AR12, AR13, AR14, AR17, AR29.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { formatUpsellAmount, UpsellPrice, type UpsellPriceFormat } from './UpsellPrice';

const FR: UpsellPriceFormat = { currency: 'MAD', language: 'fr' };
const AR: UpsellPriceFormat = { currency: 'درهم', language: 'ar' };
const EN: UpsellPriceFormat = { currency: 'MAD', language: 'en' };

const DIR = __dirname;
const read = (file: string) => readFileSync(resolve(DIR, file), 'utf8');
const CSS = read('upsell.css');
const TOKENS = read('../../../styles/tokens.css');
/** Feuille sans ses commentaires : les règles seulement. */
const RULES = CSS.replace(/\/\*[\s\S]*?\*\//gu, '');

describe('formatUpsellAmount — jamais d\'arrondi', () => {
  it.each([
    [5900, '59'],
    [9900, '99'],
    [19900, '199'],
    [0, '0'],
    [100000, '1000'],
  ])('%i centimes → « %s » (montant rond, sans décimales)', (cents, attendu) => {
    expect(formatUpsellAmount(cents, 'fr')).toBe(attendu);
    expect(formatUpsellAmount(cents, 'ar')).toBe(attendu);
    expect(formatUpsellAmount(cents, 'en')).toBe(attendu);
  });

  it('prix par kit : 15800 ÷ 2 s\'affiche 79, 29800 ÷ 2 s\'affiche 149', () => {
    expect(formatUpsellAmount(15800 / 2, 'fr')).toBe('79');
    expect(formatUpsellAmount(29800 / 2, 'fr')).toBe('149');
  });

  it('montant non rond : deux décimales, virgule en fr et ar, point en en', () => {
    expect(formatUpsellAmount(6450, 'fr')).toBe('64,50');
    expect(formatUpsellAmount(6450, 'ar')).toBe('64,50');
    expect(formatUpsellAmount(6450, 'en')).toBe('64.50');
    expect(formatUpsellAmount(15900 / 2, 'fr')).toBe('79,50');
    expect(formatUpsellAmount(6405, 'fr')).toBe('64,05');
    expect(formatUpsellAmount(5, 'en')).toBe('0.05');
    expect(formatUpsellAmount(7999, 'fr')).toBe('79,99');
  });

  it('un montant qui ne tombe pas sur un centime n\'est pas écrit (ni arrondi, ni tronqué)', () => {
    expect(formatUpsellAmount(15800 / 3, 'fr')).toBeNull();
    expect(formatUpsellAmount(7900.5, 'fr')).toBeNull();
    expect(formatUpsellAmount(Number.NaN, 'fr')).toBeNull();
    expect(formatUpsellAmount(Number.POSITIVE_INFINITY, 'fr')).toBeNull();
    expect(formatUpsellAmount(-5900, 'fr')).toBeNull();
  });
});

describe('UpsellPrice — rendu', () => {
  it('rend le nombre et la devise du formulaire dans <bdi dir="ltr">', () => {
    const { container } = render(<UpsellPrice cents={5900} format={FR} />);
    const bdi = container.querySelector('bdi');
    expect(bdi).not.toBeNull();
    expect(bdi).toHaveAttribute('dir', 'ltr');
    expect(bdi).toHaveTextContent(/^59 MAD$/u);
    expect(container.textContent).toBe('59 MAD');
    expect(container.querySelector('s')).toBeNull();
  });

  it('la devise est celle reçue, jamais une devise du code', () => {
    const { container } = render(<UpsellPrice cents={5900} format={AR} />);
    expect(container.textContent).toBe('59 درهم');
    const autre = render(<UpsellPrice cents={5900} format={{ currency: 'XYZ', language: 'fr' }} />);
    expect(autre.container.textContent).toBe('59 XYZ');
    const sans = render(<UpsellPrice cents={5900} format={{ currency: '', language: 'fr' }} />);
    expect(sans.container.textContent).toBe('59');
    // Le composant n'écrit aucune devise lui-même.
    expect(read('UpsellPrice.tsx').replace(/\/\*[\s\S]*?\*\//gu, '')).not.toMatch(/MAD|DH|درهم/u);
  });

  it('chiffres latins en arabe, devise plus petite que le nombre', () => {
    const { container } = render(<UpsellPrice cents={9900} format={AR} />);
    expect(container.textContent).toMatch(/^99 /u);
    expect(container.textContent).not.toMatch(/[٠-٩۰-۹]/u);
    const currency = container.querySelector('.upsell-currency');
    expect(currency).toHaveTextContent('درهم');
    expect(RULES).toMatch(/\.upsell-currency\s*\{[^}]*font-size:\s*0\.78em[^}]*line-height:\s*0/u);
  });

  it('sign="+" : le signe est dans le même <bdi>, devant le nombre', () => {
    const { container } = render(<UpsellPrice cents={5900} format={AR} sign="+" />);
    expect(container.querySelector('bdi')?.textContent).toBe('+59 درهم');
  });

  it('struck : <s>, préfixe lu par le lecteur d\'écran seulement, montant dans <bdi>', () => {
    const { container } = render(
      <UpsellPrice cents={9900} format={FR} struck srPrefix="au lieu de" size="reference" />,
    );
    const s = container.querySelector('s');
    expect(s).not.toBeNull();
    const sr = s?.querySelector('.sr-only');
    expect(sr?.textContent).toBe('au lieu de ');
    expect(s?.querySelector('bdi[dir="ltr"]')?.textContent).toBe('99 MAD');
    expect(s?.textContent).toBe('au lieu de 99 MAD');
    expect(s?.querySelector('bdi')).toHaveAttribute('data-size', 'reference');
  });

  // Décision CO-20 : le prix de référence est un prix barré seul ; les mots du
  // bloc prix_reference sont lus, jamais affichés, dans les trois langues.
  it.each([
    ['fr', 'au lieu de', 19900, '199 MAD'],
    ['ar', 'بدل', 19900, '199 درهم'],
    ['en', 'instead of', 9900, '99 MAD'],
  ] as const)('prix barré seul en %s : « %s » en sr-only, seul le montant est visible [CO-20]', (language, prefix, cents, visible) => {
    const format: UpsellPriceFormat = { currency: language === 'ar' ? 'درهم' : 'MAD', language };
    const { container } = render(<UpsellPrice cents={cents} format={format} struck srPrefix={prefix} size="reference" />);
    const s = container.querySelector('s') as HTMLElement;
    const shown = [...s.childNodes].filter((node) => !(node instanceof HTMLElement && node.classList.contains('sr-only')));
    expect(shown.map((node) => node.textContent).join('')).toBe(visible);
    expect(s.querySelectorAll('.sr-only')).toHaveLength(1);
    expect(s.querySelector('.sr-only')?.textContent).toBe(`${prefix} `);
    // Lu en entier par un lecteur d'écran : les mots, puis le montant.
    expect(s.textContent).toBe(`${prefix} ${visible}`);
  });

  it('struck sans préfixe : aucun mot ajouté', () => {
    const { container } = render(<UpsellPrice cents={9900} format={FR} struck />);
    expect(container.querySelector('.sr-only')).toBeNull();
    expect(container.textContent).toBe('99 MAD');
    const vide = render(<UpsellPrice cents={9900} format={FR} struck srPrefix="   " />);
    expect(vide.container.querySelector('.sr-only')).toBeNull();
  });

  it('taille : inline par défaut, offer et reference sur demande', () => {
    expect(render(<UpsellPrice cents={100} format={FR} />).container.querySelector('bdi')).toHaveAttribute('data-size', 'inline');
    expect(render(<UpsellPrice cents={100} format={FR} size="offer" />).container.querySelector('bdi')).toHaveAttribute('data-size', 'offer');
  });

  it('montant impossible à écrire exactement : rien n\'est rendu', () => {
    const { container } = render(<UpsellPrice cents={15800 / 3} format={FR} sign="+" struck srPrefix="au lieu de" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('point décimal en anglais', () => {
    expect(render(<UpsellPrice cents={6450} format={EN} />).container.textContent).toBe('64.50 MAD');
  });

  it('chiffres alignés : tabular-nums, montant jamais coupé', () => {
    expect(RULES).toMatch(/\.upsell-amount\s*\{[^}]*font-variant-numeric:\s*tabular-nums[^}]*white-space:\s*nowrap/u);
  });
});

describe('upsell.css — couleurs (AR13, AR17)', () => {
  const declared = new Set([...TOKENS.matchAll(/(--color-[a-z-]+)\s*:/gu)].map((m) => m[1]));
  const used = [...new Set([...RULES.matchAll(/var\((--color-[a-z-]+)\)/gu)].map((m) => m[1]))];

  it('chaque couleur est un jeton déclaré dans src/styles/tokens.css', () => {
    expect(used.length).toBeGreaterThanOrEqual(8);
    for (const token of used) expect(declared.has(token as string), token).toBe(true);
  });

  it('aucun code couleur dans la feuille : ni hexadécimal, ni rgb(), ni hsl()', () => {
    expect(RULES).not.toMatch(/#[0-9a-fA-F]{3,8}\b/u);
    expect(RULES).not.toMatch(/\b(?:rgba?|hsla?|oklch|lab|lch)\(/u);
    // color-mix ne compose que des jetons, avec la transparence.
    const mixes = [...RULES.matchAll(/--ups-[a-z-]+:\s*(color-mix\([^;]*\));/gu)].map((m) => String(m[1]));
    expect(mixes.length).toBe(3);
    for (const mix of mixes) {
      expect(mix).toMatch(/^color-mix\(in srgb, var\(--color-encre\) (?:60|70|80)%, transparent\)$/u);
    }
  });

  it('seules les couleurs de la charte de la carte ; pas de grenat, pas de rouge', () => {
    expect([...used].sort()).toEqual(
      [
        '--color-border',
        '--color-champagne',
        '--color-creme',
        '--color-creme-warm',
        '--color-encre',
        '--color-encre-soft',
        '--color-petale',
        '--color-sauge-dark',
        '--color-sauge-soft',
      ].sort(),
    );
    expect(RULES).not.toMatch(/--color-action|--color-error|--color-petale-dark|terracotta|grenat/u);
  });

  it('les quatre fonds et les trois accents de la charte sont couverts', () => {
    for (const fond of ['ivoire', 'sable', 'sauge_pale', 'rose_poudre']) {
      expect(RULES).toContain(`[data-fond='${fond}']`);
    }
    for (const accent of ['sauge_profond', 'or_poudre', 'encre']) {
      expect(RULES).toContain(`[data-accent='${accent}']`);
    }
  });

  it('un seul trait distinctif : une bordure n\'est dessinée que sur le fond ivoire', () => {
    const selectors = [...RULES.matchAll(/([^{}]+)\{[^}]*--ups-trait:\s*var\(--color-border\)/gu)].map((m) => String(m[1]).trim());
    expect(selectors.length).toBe(2);
    for (const selector of selectors) {
      expect(selector).toContain("[data-fond='ivoire']");
      expect(selector).toMatch(/\[data-bordure='(?:fine|pointilles)'\]/u);
    }
    // Sans ces attributs, le trait est transparent.
    expect(RULES).toMatch(/--ups-trait:\s*transparent/u);
  });

  it('or poudré : décor seulement (filet, anneau), jamais un texte ni la case', () => {
    const champagne = [...RULES.matchAll(/(--[a-z-]+):\s*var\(--color-champagne\)/gu)].map((m) => m[1]);
    expect(champagne.sort()).toEqual(['--ups-anneau', '--ups-filet']);
    expect(RULES).not.toMatch(/(?:^|[\s;{])color:\s*var\(--ups-(?:filet|anneau)\)/u);
    const orPoudre = RULES.match(/\[data-accent='or_poudre'\]\.upsell-card,\s*\[data-accent='or_poudre'\]\.upsell-duo\s*\{([^}]*)\}/u)?.[1] ?? '';
    expect(orPoudre).toMatch(/--ups-case-plein:\s*var\(--color-encre\)/u);
    expect(orPoudre).toMatch(/--ups-eco:\s*var\(--color-encre\)/u);
    expect(orPoudre).toMatch(/--ups-case-contour:\s*var\(--color-encre\)/u);
  });

  it('sauge profond sur rose poudré : le texte d\'économie passe en encre', () => {
    expect(RULES).toMatch(
      /\[data-fond='rose_poudre'\]\[data-accent='sauge_profond'\]\.upsell-card,[^{]*\{\s*--ups-eco:\s*var\(--color-encre\)/u,
    );
  });

  it('le prix barré et le sous-texte ne sont jamais de la couleur de la bordure', () => {
    expect(RULES).toMatch(/\.upsell-ref\s*\{[^}]*color:\s*var\(--ups-doux\)/u);
    expect(RULES).toMatch(/\.upsell-sub\s*\{[^}]*color:\s*var\(--ups-doux\)/u);
    expect(RULES).not.toMatch(/--ups-doux:\s*var\(--color-border/u);
    expect(RULES).not.toMatch(/(?:^|[\s;{])color:\s*var\(--color-border/u);
  });

  it('aucun code couleur dans les fichiers .tsx du dossier (hors tests)', () => {
    const files = [
      ...readdirSync(DIR).map((f) => f),
      ...readdirSync(resolve(DIR, 'templates')).map((f) => `templates/${f}`),
    ].filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx'));
    expect(files).toContain('UpsellPrice.tsx');
    for (const file of files) {
      const source = read(file);
      expect(source, file).not.toMatch(/#[0-9a-fA-F]{3,8}\b/u);
      expect(source, file).not.toMatch(/\b(?:rgba?|hsla?)\(/u);
      expect(source, file).not.toMatch(/\b(?:text|bg|border|ring|fill|stroke)-action\b/u);
    }
  });
});

describe('upsell.css — animation (AR14) et mouvement réduit', () => {
  it('prefers-reduced-motion : aucune transition, aucune animation', () => {
    const start = RULES.indexOf('@media (prefers-reduced-motion: reduce)');
    expect(start).toBeGreaterThan(-1);
    const block = RULES.slice(start);
    expect(block).toMatch(/transition:\s*none\s*!important/u);
    expect(block).toMatch(/animation:\s*none\s*!important/u);
    for (const selector of ['.upsell-card', '.upsell-card *', '.upsell-card *::before', '.upsell-card *::after', '.upsell-duo', '.upsell-duo *']) {
      expect(block).toContain(selector);
    }
    // L'appui et le glissement du texte ne déplacent plus rien.
    expect(block).toMatch(/\.upsell-card:active,\s*\.upsell-pill:active\s*\{\s*transform:\s*none/u);
    expect(block).toMatch(/\.upsell-swap > span\s*\{\s*transform:\s*none/u);
  });

  it('chaque élément animé est couvert par la règle de mouvement réduit', () => {
    const before = RULES.slice(0, RULES.indexOf('@media (prefers-reduced-motion: reduce)'));
    const animated = [...before.matchAll(/([^{}]+)\{[^{}]*\btransition(?:-delay)?:/gu)].map((m) => String(m[1]).trim());
    expect(animated.length).toBeGreaterThan(4);
    for (const selector of animated) {
      // Tout sélecteur animé vise la carte, le groupe de pastilles ou un de leurs descendants.
      expect(selector, selector).toMatch(/\.upsell-(?:card|duo|pill|box|swap|input)/u);
    }
  });

  it('durées : fondu simple et court du texte (sans recouvrement), 200 à 400 ms ailleurs, rien ne boucle, rien ne pulse', () => {
    // Fondu simple du texte (12658b07) : règles `.upsell-swap …`, jugées à part.
    const blocks = [...RULES.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].map((m) => ({ selector: String(m[1]).trim(), body: String(m[2]) }));
    const swap = blocks.filter((b) => b.selector.includes('.upsell-swap'));
    const others = blocks.filter((b) => !b.selector.includes('.upsell-swap'));

    // Ailleurs : 200 à 400 ms ; 100 ms seulement pour le délai du tracé de la coche.
    const durations = others.flatMap((b) => [...b.body.matchAll(/(\d+)ms/gu)].map((m) => Number(m[1])));
    expect(durations.length).toBeGreaterThan(5);
    for (const ms of durations) {
      expect(ms === 100 || (ms >= 200 && ms <= 400), `${ms} ms`).toBe(true);
    }
    expect(RULES).toMatch(/transition-delay:\s*100ms/u);

    // Fondu : une seule durée, courte (au plus 200 ms).
    const fade = swap.flatMap((b) => [...b.body.matchAll(/(?:opacity|transform)\s+(\d+)ms/gu)].map((m) => Number(m[1])));
    expect(fade.length).toBeGreaterThan(0);
    const fadeMs = fade[0] ?? 0;
    expect(new Set(fade)).toEqual(new Set([fadeMs]));
    expect(fadeMs).toBeGreaterThan(0);
    expect(fadeMs).toBeLessThanOrEqual(200);

    // Pas de recouvrement, dans les deux sens : le texte qui part s'efface sans
    // attendre (délai 0), celui qui arrive attend au moins la durée du fondu.
    const delayOf = (selector: string): number => {
      const block = swap.find((b) => b.selector === selector);
      const match = block?.body.match(/transition-delay:\s*(\d+)ms/u);
      if (!match) throw new Error(`délai absent : ${selector}`);
      return Number(match[1]);
    };
    // Décoché : « off » visible (arrive), « on » caché (part).
    expect(delayOf('.upsell-swap > span')).toBeGreaterThanOrEqual(fadeMs);
    expect(delayOf('.upsell-swap > .upsell-swap-on')).toBe(0);
    // Coché : « off » part, « on » arrive.
    expect(delayOf('.is-selected .upsell-swap > .upsell-swap-off')).toBe(0);
    expect(delayOf('.is-selected .upsell-swap > .upsell-swap-on')).toBeGreaterThanOrEqual(fadeMs);
    // Le texte caché est entièrement transparent.
    expect(swap.find((b) => b.selector === '.upsell-swap > .upsell-swap-on')?.body).toMatch(/opacity:\s*0;/u);
    expect(swap.find((b) => b.selector === '.is-selected .upsell-swap > .upsell-swap-off')?.body).toMatch(/opacity:\s*0;/u);

    expect(RULES).not.toMatch(/@keyframes|animation-iteration-count|infinite/u);
    expect(RULES).not.toMatch(/animation:(?!\s*none)/u);
  });

  it('la feuille ne vise que la carte : aucun sélecteur hors .upsell-*', () => {
    const selectors = [...RULES.matchAll(/(?:^|\})\s*([^{}@]+)\{/gu)].flatMap((m) => String(m[1]).split(','));
    for (const selector of selectors) {
      expect(selector.trim(), selector).toMatch(/\.upsell-|\.is-selected \.upsell-/u);
    }
  });
});

describe('upsell.css — RTL, zone tactile, hauteur', () => {
  it('propriétés logiques seulement : aucun left / right', () => {
    expect(RULES).not.toMatch(/(?:margin|padding|border)-(?:left|right)\b/u);
    expect(RULES).not.toMatch(/(?:^|[\s;{])(?:left|right)\s*:/u);
    expect(RULES).not.toMatch(/text-align:\s*(?:left|right)/u);
    expect(RULES).not.toMatch(/float:\s*(?:left|right)/u);
    expect(RULES).toMatch(/inset-inline-start:\s*0/u);
    expect(RULES).toMatch(/text-align:\s*start/u);
  });

  it('zone tactile : 56 px au moins pour la carte et pour chaque pastille', () => {
    expect(RULES).toMatch(/\.upsell-card\s*\{[^}]*min-block-size:\s*56px/u);
    expect(RULES).toMatch(/\.upsell-pill\s*\{[^}]*min-block-size:\s*56px/u);
  });

  it('case visible de 24 × 24 px, vraie case de la même taille posée dessus', () => {
    expect(RULES).toMatch(/\.upsell-box\s*\{[^}]*inline-size:\s*24px;\s*block-size:\s*24px/u);
    expect(RULES).toMatch(/\.upsell-input\s*\{[^}]*grid-area:\s*1 \/ 1[^}]*inline-size:\s*24px;\s*block-size:\s*24px[^}]*opacity:\s*0/u);
  });

  it('les deux textes d\'un état partagent une cellule : la coche ne change pas la hauteur', () => {
    expect(RULES).toMatch(/\.upsell-swap\s*\{\s*display:\s*grid/u);
    expect(RULES).toMatch(/\.upsell-swap > span\s*\{[^}]*grid-area:\s*1 \/ 1/u);
    // L'état coché ne touche ni aux marges ni à la taille de la carte.
    const selected = [...RULES.matchAll(/([^{}]*\.is-selected[^{}]*)\{([^}]*)\}/gu)].map((m) => String(m[2]));
    expect(selected.length).toBeGreaterThan(0);
    for (const body of selected) {
      expect(body).not.toMatch(/padding|margin|block-size|height|font-size|line-height|display|border/u);
    }
  });

  it('anneau de focus en encre autour de la carte entière', () => {
    expect(RULES).toMatch(/\.upsell-card:focus-within,\s*\.upsell-pill:focus-within\s*\{\s*outline:\s*2px solid var\(--ups-encre\);\s*outline-offset:\s*2px/u);
  });
});

describe('types des gabarits', () => {
  it('aucune prop ne permet de cocher d\'avance (D01)', () => {
    const types = read('templates/types.ts');
    expect(types).not.toMatch(/defaultSelected|defaultChecked|preselect|precoch/iu);
    expect(types).toMatch(/selected: boolean;/u);
    expect(types).toMatch(/onToggle\(next: boolean\): void;/u);
  });

  it('types.ts n\'importe que React, les contrats et UpsellPrice (types seulement)', () => {
    const imports = [...read('templates/types.ts').matchAll(/^import (type )?[^;]*from '([^']+)';/gmu)].map((m) => ({
      typeOnly: Boolean(m[1]),
      from: m[2],
    }));
    expect(imports).toEqual([
      { typeOnly: true, from: 'react' },
      { typeOnly: true, from: '@/lib/upsell/contracts' },
      { typeOnly: true, from: '../UpsellPrice' },
    ]);
  });
});
