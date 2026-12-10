/**
 * UPS-026 — gabarit bascule_duo, testé seul : groupe de deux boutons radio,
 * « 1 kit » choisi au départ, flèches, prix par kit non arrondi, jest-axe, RTL.
 * docs/upsell-duo/04-experience-cliente/{gabarits,composants,accessibilite}.md.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { expectNoAxeViolations } from '@/test/axe';

import { UpsellPrice, type UpsellPriceFormat } from '../UpsellPrice';

import { BasculeDuo } from './BasculeDuo';
import type { ResolvedBlocks, UpsellTemplateProps } from './types';

const SOURCE = readFileSync(resolve(__dirname, 'BasculeDuo.tsx'), 'utf8');
/** Source sans commentaires : le code seulement. */
const CODE = SOURCE.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^\s*\/\/.*$/gmu, '');
const CSS = readFileSync(resolve(__dirname, '../upsell.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '');

const FR: UpsellPriceFormat = { currency: 'MAD', language: 'fr' };
const AR: UpsellPriceFormat = { currency: 'درهم', language: 'ar' };

/** Cas « avec code » du référentiel : 2e kit 59, référence 99, économie 40, total 158. */
const AVEC_CODE = { offerCents: 5900, referenceCents: 9900 };
/** Cas « sans code » : 2e kit 99, référence 199, total 298. */
const SANS_CODE = { offerCents: 9900, referenceCents: 19900 };

type Props = UpsellTemplateProps;

/** Rend le gabarit avec un état tenu par l'appelant, comme le fera UpsellSlot. */
function Harness({ initial = false, spy, ...props }: Omit<Props, 'selected' | 'onToggle'> & {
  initial?: boolean;
  spy?: (next: boolean) => void;
}) {
  const [selected, setSelected] = useState(initial);
  return (
    <BasculeDuo
      {...props}
      selected={selected}
      onToggle={(next) => {
        spy?.(next);
        setSelected(next);
      }}
    />
  );
}

/** Texte rendu, espaces réduits. */
const text = (node: Element | null) => (node?.textContent ?? '').replace(/\s+/gu, ' ').trim();

function blocksFr(amounts = AVEC_CODE): ResolvedBlocks {
  const total = amounts.offerCents + (amounts.referenceCents ?? 0);
  return {
    option_legende: 'Nombre de kits',
    option_un: '1 kit',
    option_un_detail: 'Ma commande',
    option_deux: '2 kits',
    option_deux_detail: (
      <>
        <UpsellPrice cents={total / 2} format={FR} /> le kit
      </>
    ),
    prix: <UpsellPrice cents={amounts.offerCents} format={FR} sign="+" />,
  };
}

function blocksAr(): ResolvedBlocks {
  return {
    option_legende: 'عدد الكيتات',
    option_un: 'كيت واحد',
    option_un_detail: 'طلبي',
    option_deux: 'كيتان',
    option_deux_detail: (
      <>
        <UpsellPrice cents={15800 / 2} format={AR} /> للكيت الواحد
      </>
    ),
    prix: <UpsellPrice cents={5900} format={AR} sign="+" />,
  };
}

function base(over: Partial<Omit<Props, 'selected' | 'onToggle'>> = {}): Omit<Props, 'selected' | 'onToggle'> {
  return {
    blocks: blocksFr(),
    srReferencePrefix: 'au lieu de',
    amounts: AVEC_CODE,
    priceFormat: FR,
    style: { fond: 'sable', bordure: 'aucune', accent: 'sauge_profond' },
    media: null,
    disabled: false,
    inputId: 'ups-test',
    ...over,
  };
}

const arabic = (over: Partial<Omit<Props, 'selected' | 'onToggle'>> = {}) =>
  base({ blocks: blocksAr(), srReferencePrefix: 'بدل', priceFormat: AR, ...over });

function inRtl(children: ReactNode) {
  return (
    <div dir="rtl" lang="ar">
      {children}
    </div>
  );
}

const un = () => screen.getByRole('radio', { name: /^1 kit/u });
const deux = () => screen.getByRole('radio', { name: /^2 kits/u });

describe('BasculeDuo — groupe de deux boutons radio', () => {
  it('« 1 kit » est l\'option choisie au départ : rien n\'est coché d\'avance (D01)', () => {
    const { container } = render(<Harness {...base()} />);
    expect(un()).toBeChecked();
    expect(deux()).not.toBeChecked();
    expect(container.querySelectorAll('.upsell-pill')[0]).toHaveClass('is-checked');
    expect(container.querySelectorAll('.upsell-pill')[1]).not.toHaveClass('is-checked');
    // Aucun réglage ne permet de partir sur « 2 kits » : seul selected, tenu par l'appelant.
    expect(CODE).not.toMatch(/defaultChecked|defaultSelected|defaultValue/u);
    expect(CODE).toMatch(/checked=\{!selected\}/u);
    expect(CODE).toMatch(/checked=\{selected\}/u);
  });

  it('vrai groupe natif : fieldset, légende lue seulement, deux radios du même nom', () => {
    const { container } = render(<Harness {...base()} />);
    const group = screen.getByRole('group', { name: 'Nombre de kits' });
    expect(group.tagName).toBe('FIELDSET');
    expect(container.querySelector('legend')).toHaveClass('sr-only');
    const radios = within(group).getAllByRole('radio');
    expect(radios).toHaveLength(2);
    expect(radios.map((r) => r.getAttribute('type'))).toEqual(['radio', 'radio']);
    expect(new Set(radios.map((r) => r.getAttribute('name')))).toEqual(new Set(['ups-test']));
    expect(radios.map((r) => r.id)).toEqual(['ups-test-un', 'ups-test-deux']);
    for (const radio of radios) {
      expect(radio).not.toHaveAttribute('role');
      expect(radio).not.toHaveAttribute('aria-checked');
      expect(radio).not.toBeRequired();
    }
    // Ni case à cocher, ni lien, ni bouton dans le groupe.
    expect(container.querySelector('input[type="checkbox"], a, button, select, img')).toBeNull();
  });

  it('noms des options : « 1 kit » et son détail ; « 2 kits », le prix, la référence, le prix par kit', () => {
    render(<Harness {...base()} />);
    expect(un()).toHaveAccessibleName('1 kit Ma commande');
    expect(deux()).toHaveAccessibleName('2 kits +59 MAD au lieu de 99 MAD 79 MAD le kit');
  });

  it('prix par kit exact, jamais arrondi : 158 ÷ 2 = 79, 298 ÷ 2 = 149', () => {
    const { container, rerender } = render(<BasculeDuo {...base()} selected={false} onToggle={() => undefined} />);
    expect(text(container.querySelector('.upsell-pill-detail'))).toBe('79 MAD le kit');
    rerender(<BasculeDuo {...base({ blocks: blocksFr(SANS_CODE), amounts: SANS_CODE })} selected={false} onToggle={() => undefined} />);
    expect(text(container.querySelector('.upsell-pill-detail'))).toBe('149 MAD le kit');
    expect(deux()).toHaveAccessibleName('2 kits +99 MAD au lieu de 199 MAD 149 MAD le kit');
    // Le gabarit ne calcule ni ne formate aucun prix.
    expect(CODE).not.toMatch(/toFixed|Math\.|\/ 2|\/ 100|\* 2/u);
  });

  it('prix et prix de référence sont deux éléments distincts (AR11) ; référence barrée dans <bdi dir="ltr">', () => {
    const { container } = render(<Harness {...base()} />);
    expect(text(container.querySelector('.upsell-offer'))).toBe('+59 MAD');
    const struck = container.querySelectorAll('s');
    expect(struck).toHaveLength(1);
    expect(struck[0]?.querySelector('.sr-only')?.textContent).toBe('au lieu de ');
    expect(struck[0]?.querySelector('bdi[dir="ltr"]')?.textContent).toBe('99 MAD');
  });

  it('pas de référence, ou référence qui ne dépasse pas le prix : rien de barré', () => {
    for (const referenceCents of [null, 5900]) {
      const { container, unmount } = render(<Harness {...base({ amounts: { offerCents: 5900, referenceCents } })} />);
      expect(container.querySelector('s')).toBeNull();
      expect(deux()).toHaveAccessibleName('2 kits +59 MAD 79 MAD le kit');
      unmount();
    }
  });

  it('« 2 kits » choisi : pas de texte de remplacement, l\'état se lit au rond et au contour', () => {
    const off = render(<BasculeDuo {...base()} selected={false} onToggle={() => undefined} />);
    const offText = text(off.container);
    const offShape = [...off.container.querySelectorAll('*')].map((el) => `${el.tagName}.${el.className}`.replace(' is-checked', ''));
    off.unmount();
    const on = render(<BasculeDuo {...base()} selected onToggle={() => undefined} />);
    expect(text(on.container)).toBe(offText);
    expect([...on.container.querySelectorAll('*')].map((el) => `${el.tagName}.${el.className}`.replace(' is-checked', ''))).toEqual(offShape);
    expect(deux()).toBeChecked();
    expect(un()).not.toBeChecked();
    expect(on.container.querySelectorAll('.upsell-pill')[1]).toHaveClass('is-checked');
    expect(on.container.querySelectorAll('.upsell-pill')[0]).not.toHaveClass('is-checked');
    // Même fond pour les deux pastilles ; rond plein et contour épaissi pour la choisie.
    expect(CSS).toMatch(/\.upsell-pill\.is-checked\s*\{\s*box-shadow:\s*inset 0 0 0 1\.5px var\(--ups-accent\)/u);
    expect(CSS).toMatch(/\.upsell-input:checked \+ \.upsell-box--round::after\s*\{\s*transform:\s*scale\(1\)/u);
    expect(CSS.match(/\.upsell-pill\.is-checked\s*\{([^}]*)\}/u)?.[1]).not.toMatch(/background/u);
    for (const round of on.container.querySelectorAll('.upsell-box--round')) expect(round).toHaveAttribute('aria-hidden', 'true');
  });

  it('pose les attributs de style sur le groupe, sans couleur dans le composant', () => {
    const { container } = render(<Harness {...base({ style: { fond: 'rose_poudre', bordure: 'aucune', accent: 'or_poudre' } })} />);
    const group = container.querySelector('fieldset');
    expect(group).toHaveAttribute('data-fond', 'rose_poudre');
    expect(group).toHaveAttribute('data-accent', 'or_poudre');
    expect(container.querySelector('[style]')).toBeNull();
    expect(CODE).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|style=\{\{/u);
  });

  it('viewRef reçoit la racine du groupe', () => {
    const viewRef = vi.fn();
    const { container } = render(<Harness {...base({ viewRef })} />);
    expect(viewRef).toHaveBeenCalledWith(container.querySelector('fieldset'));
  });
});

describe('BasculeDuo — souris et clavier', () => {
  it('un appui n\'importe où sur une pastille la choisit', async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    const { container } = render(<Harness {...base()} spy={spy} />);
    await user.click(container.querySelector('.upsell-pill-detail') as Element);
    expect(spy).toHaveBeenLastCalledWith(true);
    expect(deux()).toBeChecked();
    await user.click(container.querySelectorAll('.upsell-pill')[0] as Element);
    expect(spy).toHaveBeenLastCalledWith(false);
    expect(un()).toBeChecked();
    // Appuyer sur la pastille déjà choisie ne rappelle pas.
    await user.click(container.querySelectorAll('.upsell-pill')[0] as Element);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('Tab entre sur le bouton choisi (un seul arrêt) ; les flèches passent de l\'un à l\'autre et choisissent', async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    render(
      <>
        <input aria-label="avant" />
        <Harness {...base()} spy={spy} />
        <button type="button">après</button>
      </>,
    );
    await user.tab();
    await user.tab();
    expect(un()).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(deux()).toHaveFocus();
    expect(deux()).toBeChecked();
    expect(spy).toHaveBeenLastCalledWith(true);
    await user.keyboard('{ArrowLeft}');
    expect(un()).toHaveFocus();
    expect(un()).toBeChecked();
    expect(spy).toHaveBeenLastCalledWith(false);
    await user.keyboard('{ArrowDown}');
    expect(deux()).toBeChecked();
    await user.tab();
    expect(screen.getByRole('button', { name: 'après' })).toHaveFocus();
  });

  it('Espace choisit le bouton qui a le focus', async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    render(<Harness {...base()} spy={spy} />);
    deux().focus();
    await user.keyboard(' ');
    expect(deux()).toBeChecked();
    expect(spy).toHaveBeenLastCalledWith(true);
  });

  it('Entrée ne choisit rien et n\'envoie pas le formulaire ; le groupe ne bloque jamais l\'envoi', async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    const onSubmit = vi.fn((event: { preventDefault(): void }) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Harness {...base()} spy={spy} />
        <button type="submit">Confirmer</button>
      </form>,
    );
    un().focus();
    await user.keyboard('{Enter}');
    deux().focus();
    await user.keyboard('{Enter}');
    expect(spy).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(un()).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Confirmer' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('disabled : groupe figé, hors de l\'ordre de tabulation, aucun appel', async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    const { container } = render(
      <>
        <Harness {...base({ disabled: true })} spy={spy} />
        <button type="button">après</button>
      </>,
    );
    expect(container.querySelector('fieldset')).toBeDisabled();
    expect(un()).toBeDisabled();
    expect(deux()).toBeDisabled();
    expect(container.querySelector('fieldset')).toHaveClass('is-disabled');
    await user.click(container.querySelectorAll('.upsell-pill')[1] as Element);
    await user.tab();
    expect(screen.getByRole('button', { name: 'après' })).toHaveFocus();
    expect(spy).not.toHaveBeenCalled();
    expect(un()).toBeChecked();
  });
});

describe('BasculeDuo — zone tactile', () => {
  it('chaque pastille est le libellé de son bouton : 56 px de haut au moins (≥ 44), même largeur', () => {
    const { container } = render(<Harness {...base()} />);
    const pills = [...container.querySelectorAll('label.upsell-pill')];
    expect(pills).toHaveLength(2);
    expect(pills[0]).toHaveAttribute('for', 'ups-test-un');
    expect(pills[1]).toHaveAttribute('for', 'ups-test-deux');
    expect(pills[0]?.contains(un())).toBe(true);
    expect(pills[1]?.contains(deux())).toBe(true);
    const min = Number(CSS.match(/\.upsell-pill\s*\{[^}]*min-block-size:\s*(\d+)px/u)?.[1]);
    expect(min).toBeGreaterThanOrEqual(44);
    expect(min).toBe(56);
    expect(CSS).toMatch(/\.upsell-duo-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) minmax\(0, 1fr\);\s*gap:\s*8px;\s*align-items:\s*stretch/u);
    // Le contour est une ombre intérieure : il ne prend pas de hauteur. 8 + 24 + 1 + 17 + 1 + 15 + 8 = 74 ≤ 76.
    expect(CSS).toMatch(/\.upsell-pill\s*\{[^}]*padding:\s*8px[^}]*box-shadow:\s*inset 0 0 0 1px var\(--color-border\)/u);
    expect(8 + 24 + 1 + 17 + 1 + 15 + 8).toBeLessThanOrEqual(76);
  });
});

describe('BasculeDuo — rendu pur, aucun texte en dur', () => {
  it('n\'importe que React, UpsellPrice et ses types', () => {
    const imports = [...SOURCE.matchAll(/^import\s[^;]*?from '([^']+)';/gmu)].map((m) => m[1]);
    expect(imports).toEqual(['react', '../UpsellPrice', './types']);
    expect(CODE).not.toMatch(/\bwindow\b|\bdocument\b|localStorage|navigator\.|XMLHttpRequest|sendBeacon|console\./u);
    expect(CODE).not.toMatch(/dangerouslySetInnerHTML|useState|useEffect/u);
  });

  it('aucun texte hors des blocs : ni « 1 kit », ni « 2 kits », ni devise, ni prix du code', () => {
    const blocks: ResolvedBlocks = {
      option_legende: '§option_legende§',
      option_un: '§option_un§',
      option_un_detail: '§option_un_detail§',
      option_deux: '§option_deux§',
      option_deux_detail: '§option_deux_detail§',
      prix: '§prix§',
    };
    const format: UpsellPriceFormat = { currency: '§devise§', language: 'fr' };
    for (const selected of [false, true]) {
      const { container, unmount } = render(
        <BasculeDuo
          {...base({ blocks, srReferencePrefix: '§prefixe§', priceFormat: format, amounts: { offerCents: 1100, referenceCents: 2300 } })}
          selected={selected}
          onToggle={() => undefined}
        />,
      );
      const rest = text(container)
        .replace(/§[a-z_]+§/gu, '')
        .replace('23', '')
        .replace(/\s+/gu, '');
      expect(rest).toBe('');
      expect(container.querySelectorAll('[title], [aria-label], [placeholder]')).toHaveLength(0);
      unmount();
    }
    expect(CODE).not.toMatch(/>[^<>{}=()]*[A-Za-zÀ-ÿ؀-ۿ][^<>{}=()]*<\//u);
    expect(CODE).not.toMatch(/\bMAD\b|\bDH\b|درهم|5900|9900|19900|\bkits?\b/u);
  });

  it('un bloc absent n\'est pas remplacé par un texte', () => {
    const { container } = render(
      <BasculeDuo
        {...base({ blocks: { option_legende: 'Groupe', option_un: 'Un', option_deux: 'Deux' }, amounts: { offerCents: 5900, referenceCents: null } })}
        selected={false}
        onToggle={() => undefined}
      />,
    );
    expect(text(container)).toBe('GroupeUnDeux');
    expect(container.querySelector('.upsell-pill-line, .upsell-pill-detail')).toBeNull();
  });
});

describe('BasculeDuo — arabe, de droite à gauche', () => {
  it('rendu sous dir="rtl" : « كيت واحد » d\'abord, montants isolés dans <bdi dir="ltr">', async () => {
    const user = userEvent.setup();
    const { container } = render(inRtl(<Harness {...arabic()} />));
    const group = screen.getByRole('group', { name: 'عدد الكيتات' });
    const radios = within(group).getAllByRole('radio');
    // Même ordre DOM dans les deux sens : l'option « un kit » est au début de la ligne.
    expect(radios[0]).toHaveAccessibleName('كيت واحد طلبي');
    expect(radios[1]).toHaveAccessibleName('كيتان +59 درهم بدل 99 درهم 79 درهم للكيت الواحد');
    expect(radios[0]).toBeChecked();
    for (const amount of container.querySelectorAll('bdi')) expect(amount).toHaveAttribute('dir', 'ltr');
    expect([...container.querySelectorAll('bdi')].map((a) => a.textContent)).toEqual(['+59 درهم', '99 درهم', '79 درهم']);
    const outside = container.cloneNode(true) as HTMLElement;
    for (const bdi of outside.querySelectorAll('bdi')) bdi.remove();
    expect(outside.textContent).not.toMatch(/[0-9٠-٩]/u);
    expect(group).not.toHaveAttribute('dir');
    await user.click(container.querySelectorAll('.upsell-pill')[1] as Element);
    expect(radios[1]).toBeChecked();
  });

  it('aucune propriété physique : ni left ni right', () => {
    expect(CODE).not.toMatch(/\b(?:left|right)\b/iu);
    expect(CODE).not.toMatch(/\b(?:ml|mr|pl|pr)-\d|\btext-(?:left|right)\b/u);
    expect(CSS).not.toMatch(/(?:margin|padding|border)-(?:left|right)\b/u);
    expect(CSS).not.toMatch(/(?:^|[\s;{])(?:left|right)\s*:/u);
    expect(CSS).not.toMatch(/text-align:\s*(?:left|right)/u);
  });
});

describe('BasculeDuo — accessibilité (jest-axe)', () => {
  it.each([
    ['français, 1 kit', false, false],
    ['français, 2 kits', false, true],
    ['arabe (rtl), 1 kit', true, false],
    ['arabe (rtl), 2 kits', true, true],
  ])('aucune violation — %s', async (_cas, rtl, selected) => {
    const card = <Harness {...(rtl ? arabic() : base())} initial={selected} />;
    const { container } = render(<main lang={rtl ? 'ar' : 'fr'}>{rtl ? inRtl(card) : card}</main>);
    await expectNoAxeViolations(container);
  });

  it('aucune violation — désactivé, sans prix de référence', async () => {
    const { container } = render(
      <main lang="fr">
        <Harness {...base({ disabled: true, amounts: { offerCents: 5900, referenceCents: null } })} />
      </main>,
    );
    await expectNoAxeViolations(container);
  });
});
