/**
 * UPS-054 — panneau de commande à 360 × 640 : la carte du 2e kit doit être
 * visible sans défilement dès que la ville est choisie.
 *
 * La place est reprise par `upsell-panel.css` seulement, feuille chargée avec
 * la carte (aucun composant du formulaire ne change). jsdom ne met rien en page : la mesure elle-même est
 * faite dans un vrai navigateur par `e2e/upsell-step2.spec.ts` (« A3 —
 * panneau »). Ce fichier tient ce que le navigateur ne dit pas :
 *   1. chaque règle exige la carte OUVERTE dans le panneau — sans carte
 *      (service coupé, témoin, tirage sans réponse), ou carte repliée, rien ne
 *      s'applique ;
 *   2. les accroches (attributs) existent toujours dans les composants visés,
 *      et les classes que ces règles neutralisent sont toujours celles du code ;
 *   3. le compte y est, d'après les mesures relevées dans le navigateur ;
 *   4. rien n'est retiré du formulaire, rien ne défile tout seul.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const read = (relative: string) => readFileSync(resolve(__dirname, relative), 'utf8');
const stripComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//gu, '');

const CSS = stripComments(read('upsell-panel.css'));
/** La feuille de la carte : elle ne doit rien savoir du panneau. */
const CARD_CSS = stripComments(read('upsell.css'));

interface Rule {
  media: string;
  selector: string;
  body: string;
}

/** Règles de la feuille, avec leur `@media` (un seul niveau d'imbrication dans cette feuille). */
function parse(css: string): Rule[] {
  const rules: Rule[] = [];
  const blocks = /@media([^{]+)\{((?:[^{}]*\{[^{}]*\})*)\s*\}|([^{}@]+)\{([^{}]*)\}/gu;
  for (const match of css.matchAll(blocks)) {
    if (match[1] !== undefined) {
      for (const inner of (match[2] ?? '').matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
        rules.push({ media: match[1].trim(), selector: inner[1]!.replace(/\s+/gu, ' ').trim(), body: inner[2]!.trim() });
      }
    } else {
      rules.push({ media: '', selector: match[3]!.replace(/\s+/gu, ' ').trim(), body: match[4]!.trim() });
    }
  }
  return rules;
}

const RULES = parse(CSS);
/** Toutes les règles de la feuille du panneau : chacune vise le panneau ou le formulaire. */
const OUTSIDE = RULES;
/** La seule condition : la carte est OUVERTE (décochée ou cochée) dans le corps du panneau. */
const PANEL = "[data-bottom-sheet-body]:has([data-testid='wizard-upsell']:is([data-upsell-state='idle'], [data-upsell-state='selected']))";
const PANEL_RE = PANEL.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

const declarations = (rule: Rule) =>
  Object.fromEntries(
    rule.body
      .split(';')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const index = line.indexOf(':');
        return [line.slice(0, index).trim(), line.slice(index + 1).trim()] as const;
      }),
  );

function only(media: RegExp, selector: RegExp): Record<string, string> {
  const found = OUTSIDE.filter((rule) => media.test(rule.media) && selector.test(rule.selector));
  expect(found, `${media} ${selector}`).toHaveLength(1);
  return declarations(found[0]!);
}

const PHONE = /^\(max-width: 639px\)$/u;
const SHORT = /^\(max-width: 639px\) and \(max-height: 689px\)$/u;

describe('upsell-panel.css — panneau : rien ne s’applique sans la carte', () => {
  it('le relevé voit bien les règles du panneau', () => {
    expect(RULES).toHaveLength(5);
    expect(CSS.match(/\{/gu)).toHaveLength(5 + 2);
  });

  it('la feuille de la carte ne sait rien du panneau ni du formulaire', () => {
    expect(CARD_CSS).not.toMatch(/data-testid|data-bottom-sheet-body|wizard-/u);
  });

  it('la feuille du panneau n’est chargée qu’avec la carte', () => {
    expect(read('./UpsellSlot.tsx')).toContain("import './upsell-panel.css';");
    for (const file of ['../wizard/steps/AddressStepV2.tsx', '../wizard/WizardShell.tsx', '../wizard/StepActionBar.tsx', '../../ui/BottomSheet.tsx', '../../sections/KitCommanderSection.tsx']) {
      expect(read(file), file).not.toMatch(/upsell-panel|upsell\.css/u);
    }
  });

  it('chaque sélecteur commence par « le corps du panneau qui contient la carte OUVERTE » : repliée, refusée ou absente, rien ne s’applique', () => {
    for (const rule of OUTSIDE) {
      expect(rule.selector.startsWith(PANEL), rule.selector).toBe(true);
      // Un seul sélecteur par règle : pas de liste où une branche échapperait à la condition.
      expect(rule.selector.slice(PANEL.length)).not.toContain(',');
      expect(rule.selector).not.toMatch(/'hidden'|'unavailable'/u);
    }
  });

  it('téléphone seulement : chaque règle est sous 640 px de large', () => {
    for (const rule of OUTSIDE) expect(rule.media, rule.selector).toMatch(/^\(max-width: 639px\)/u);
  });

  it('aucune règle hors `:has()` ne touche le formulaire : un navigateur sans `:has()` garde le panneau d’aujourd’hui', () => {
    const loose = RULES.filter((rule) => /wizard-(?!upsell)|data-bottom-sheet-body/u.test(rule.selector) && !rule.selector.includes(':has('));
    expect(loose).toEqual([]);
  });

  it('la feuille ne vise le formulaire par aucune classe utilitaire (elles changent sans prévenir)', () => {
    for (const rule of OUTSIDE) expect(rule.selector).not.toMatch(/\.(?!upsell-)[a-z]/u);
  });
});

describe('upsell-panel.css — panneau : les accroches existent dans les composants', () => {
  const sheet = read('../../ui/BottomSheet.tsx');
  const bar = read('../wizard/StepActionBar.tsx');
  const button = read('../wizard/ConfirmOrderButton.tsx');
  const recap = read('../wizard/WizardCartRecap.tsx');
  const announcer = read('../wizard/WizardStepAnnouncer.tsx');
  const shell = read('../wizard/WizardShell.tsx');
  const step = read('../wizard/steps/AddressStepV2.tsx');
  const slot = read('./UpsellSlot.tsx');
  const section = read('../../sections/KitCommanderSection.tsx');

  it('attributs visés', () => {
    expect(sheet).toContain('data-bottom-sheet-body=""');
    expect(bar).toContain('data-testid="wizard-action-bar"');
    expect(button).toContain('data-testid="wizard-address-submit"');
    expect(recap).toContain('data-testid="wizard-cart-recap"');
    expect(announcer).toContain('data-testid="wizard-step-announcer"');
    expect(step).toContain('data-testid="wizard-step-address"');
    expect(slot).toContain('data-testid="wizard-upsell"');
    expect(slot).toContain('data-upsell-state={state}');
    expect(slot).toMatch(/'unavailable' : !isOpen \? 'hidden' : view\.selected \? 'selected' : 'idle'/u);
  });

  it('ce que les règles neutralisent est toujours ce que le code pose', () => {
    // Corps du panneau : 24 px en haut, 40 px en bas sous 640 px.
    expect(section).toContain('bodyClassName="px-6 pb-10 pt-6 sm:p-8"');
    // Barre collante : marge négative égale à la marge basse du corps, 12 px en haut.
    expect(bar).toContain("'sticky bottom-0 -mx-6 -mb-10 sm:-mx-8 sm:-mb-8 sm:px-8'");
    expect(bar).toMatch(/bg-creme px-4 pt-3 /u);
    // Coquille : écart de 24 px entre ses enfants ; récapitulatif masqué sur téléphone à l'étape 2.
    expect(shell).toContain('<div className="space-y-6" data-testid="wizard-shell"');
    expect(shell).toContain("className={compactAddress ? 'max-sm:hidden' : undefined}");
    // L'annonce d'étape précède l'étape, sans rien entre les deux.
    expect(shell).toMatch(/<WizardStepAnnouncer[^\n]*\/>\s*<Suspense[^\n]*>\s*\{stepView\}/u);
    // La réassurance est le seul paragraphe qui suit le bouton dans la barre, et le clavier la retire déjà.
    expect(step).toMatch(/\{!keyboardOpen && \(\s*<p className="text-center text-xs text-encre-soft">\{copy\.reassurance\}<\/p>\s*\)\}/u);
    expect(bar).toContain('<div className="mx-auto max-w-2xl space-y-2.5">{children({ keyboardOpen })}</div>');
  });
});

describe('upsell-panel.css — panneau : ce qui est repris', () => {
  it('toute hauteur : les 40 px vides sous la barre et la marge haute du corps', () => {
    const body = only(PHONE, new RegExp(`^${PANEL_RE}$`, 'u'));
    expect(body).toEqual({ 'padding-block': '0' });
    const bar = only(PHONE, /\) \[data-testid='wizard-action-bar'\]$/u);
    expect(bar).toEqual({ 'margin-block-end': '0' });
  });

  it('écran court : écart du haut à 8 px, haut de la barre à 8 px', () => {
    const step = only(
      SHORT,
      /\[data-testid='wizard-cart-recap'\] \+ \[data-testid='wizard-step-announcer'\] \+ section\[data-testid='wizard-step-address'\]$/u,
    );
    expect(step['margin-block-start']).toBe('8px');
    const bar = only(SHORT, /\) \[data-testid='wizard-action-bar'\]$/u);
    expect(bar).toEqual({ 'padding-block-start': '8px' });
  });

  it('écran court : la réassurance de la barre est la seule chose masquée, et seulement sur écran court', () => {
    const hidden = OUTSIDE.filter((rule) => /display:\s*none/u.test(rule.body));
    expect(hidden).toHaveLength(1);
    const rule = hidden[0]!;
    expect(rule.media).toMatch(SHORT);
    expect(rule.selector).toBe(`${PANEL} [data-testid='wizard-action-bar'] > div > [data-testid='wizard-address-submit'] ~ p`);
  });

  it('le compte y est à 360 × 640, pour les quatre gabarits, en français et en arabe', () => {
    // Relevé dans Chromium avant la correction : px de carte cachés sous la barre, ville choisie.
    const hiddenBefore = { 'fr carte_case': 93.1, 'fr carte_photo': 98.1, 'fr ligne_discrete': 73.1, 'fr bascule_duo': 92.1, 'ar carte_case': 98.9, 'ar carte_photo': 105.9, 'ar ligne_discrete': 80.9, 'ar bascule_duo': 99.9 };
    const deadStrip = 40; // marge basse du corps, sous la barre collante
    const top = 24 + (24 - 8); // marge haute du corps, puis écart ramené à 8 px
    const barTop = 12 - 8;
    const reassurance = 16 + 10; // une ligne de 12 px (interligne 16) et l'écart de 10 px de la barre
    const regained = deadStrip + top + barTop + reassurance;
    expect(regained).toBe(110);
    for (const [label, hidden] of Object.entries(hiddenBefore)) expect(regained, label).toBeGreaterThan(hidden);
  });
});

describe('upsell-panel.css — panneau : rien n’est retiré du formulaire, rien ne défile tout seul', () => {
  it('aucun champ, libellé ou bouton masqué : la seule chose masquée suit le bouton de la barre', () => {
    for (const rule of OUTSIDE) {
      if (/display|visibility|opacity|block-size|height|overflow|clip/u.test(rule.body)) {
        expect(rule.selector).toMatch(/\[data-testid='wizard-address-submit'\] ~ p$/u);
      }
    }
  });

  it('aucune règle de défilement, et la carte ne fait défiler personne', () => {
    for (const rule of OUTSIDE) expect(rule.body).not.toMatch(/scroll|overflow-anchor/u);
    const slot = stripComments(read('./UpsellSlot.tsx'));
    const hook = stripComments(read('./use-upsell.ts'));
    for (const code of [slot, hook]) expect(code).not.toMatch(/scrollIntoView|scrollTo\(|scrollTop\s*=|scrollBy\(/u);
  });

  it('rien ne s’anime hors de la carte (AR14) : ni transition, ni animation dans la feuille du panneau', () => {
    expect(CSS).not.toMatch(/transition|animation|@keyframes|\d+m?s\b/u);
  });

  it('propriétés logiques seulement (arabe) : aucun left / right / top / bottom', () => {
    expect(CSS).not.toMatch(/(?:margin|padding|border)-(?:left|right|top|bottom)\b/u);
  });
});
