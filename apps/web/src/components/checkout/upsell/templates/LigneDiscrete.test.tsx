/**
 * UPS-026 — gabarit ligne_discrete, testé seul : deux états, zone tactile,
 * clavier, aucun texte en dur, jest-axe, RTL.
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

import { LigneDiscrete } from './LigneDiscrete';
import type { ResolvedBlocks, UpsellTemplateProps } from './types';

const SOURCE = readFileSync(resolve(__dirname, 'LigneDiscrete.tsx'), 'utf8');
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
    <LigneDiscrete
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
  return {
    titre: "J'ajoute un 2e kit",
    prix: <UpsellPrice cents={amounts.offerCents} format={FR} sign="+" />,
    titre_coche: (
      <>
        2e kit ajouté · <UpsellPrice cents={amounts.offerCents + (amounts.referenceCents ?? 0)} format={FR} /> + livraison
      </>
    ),
  };
}

function blocksAr(): ResolvedBlocks {
  return {
    titre: 'أضيف كيتًا ثانيًا',
    prix: <UpsellPrice cents={5900} format={AR} sign="+" />,
    titre_coche: (
      <>
        أُضيف الكيت الثاني · <UpsellPrice cents={15800} format={AR} /> + التوصيل
      </>
    ),
  };
}

function base(over: Partial<Omit<Props, 'selected' | 'onToggle'>> = {}): Omit<Props, 'selected' | 'onToggle'> {
  return {
    blocks: blocksFr(),
    srReferencePrefix: 'au lieu de',
    amounts: AVEC_CODE,
    priceFormat: FR,
    style: { fond: 'ivoire', bordure: 'aucune', accent: 'sauge_profond' },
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

describe('LigneDiscrete — rendu des deux états', () => {
  it('décochée : une vraie case, une seule ligne — libellé, prix, prix de référence', () => {
    const { container } = render(<Harness {...base()} />);
    const box = screen.getByRole('checkbox');
    expect(box).toBe(container.querySelector('input[type="checkbox"]'));
    expect(box).not.toBeChecked();
    expect(box).toHaveAccessibleName("J'ajoute un 2e kit +59 MAD au lieu de 99 MAD");
    // Pas de sous-texte d'assurance dans ce gabarit : aucune description.
    expect(box).not.toHaveAttribute('aria-describedby');
    expect(box).not.toHaveAttribute('role');
    expect(box).not.toHaveAttribute('aria-checked');
    expect(box).not.toHaveAttribute('aria-label');
    expect(container.querySelectorAll('input')).toHaveLength(1);
    expect(container.querySelector('a, button, select, textarea, img')).toBeNull();
  });

  it('jamais cochée d\'avance (D01)', () => {
    render(<LigneDiscrete {...base()} selected={false} onToggle={() => undefined} />);
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(CODE).not.toMatch(/defaultChecked|defaultSelected/u);
    expect(CODE).toMatch(/checked=\{selected\}/u);
  });

  it('cochée : le texte coché remplace le libellé et le prix', () => {
    const { container } = render(<Harness {...base()} initial />);
    const box = screen.getByRole('checkbox');
    expect(box).toBeChecked();
    expect(box).toHaveAccessibleName('2e kit ajouté · 158 MAD + livraison');
    expect(container.querySelector('label')).toHaveClass('is-selected');
  });

  it('cas sans code : 99 et 199, total 298', () => {
    const { rerender } = render(
      <LigneDiscrete {...base({ blocks: blocksFr(SANS_CODE), amounts: SANS_CODE })} selected={false} onToggle={() => undefined} />,
    );
    expect(screen.getByRole('checkbox')).toHaveAccessibleName("J'ajoute un 2e kit +99 MAD au lieu de 199 MAD");
    rerender(<LigneDiscrete {...base({ blocks: blocksFr(SANS_CODE), amounts: SANS_CODE })} selected onToggle={() => undefined} />);
    expect(screen.getByRole('checkbox')).toHaveAccessibleName('2e kit ajouté · 298 MAD + livraison');
  });

  it('prix et prix de référence sont deux éléments distincts (AR11) ; référence barrée dans <bdi dir="ltr">', () => {
    const { container } = render(<Harness {...base()} />);
    expect(text(container.querySelector('.upsell-offer'))).toBe('+59 MAD');
    const struck = container.querySelectorAll('s');
    expect(struck).toHaveLength(1);
    expect(struck[0]?.querySelector('.sr-only')?.textContent).toBe('au lieu de ');
    expect(struck[0]?.querySelector('bdi[dir="ltr"]')?.textContent).toBe('99 MAD');
    expect(container.querySelector('.upsell-offer')?.contains(struck[0] ?? null)).toBe(false);
  });

  it('pas de référence, ou référence qui ne dépasse pas le prix : rien de barré', () => {
    for (const referenceCents of [null, 5900, 100]) {
      const { container, unmount } = render(<Harness {...base({ amounts: { offerCents: 5900, referenceCents } })} />);
      expect(container.querySelector('s')).toBeNull();
      expect(screen.getByRole('checkbox')).toHaveAccessibleName("J'ajoute un 2e kit +59 MAD");
      unmount();
    }
  });

  it('style forcé : ni cadre ni fond, quel que soit le style reçu ; seul l\'accent est lu', () => {
    const { container } = render(
      <Harness {...base({ style: { fond: 'rose_poudre', bordure: 'pointilles', accent: 'encre' } })} />,
    );
    const card = container.querySelector('label');
    expect(card).toHaveAttribute('data-fond', 'ivoire');
    expect(card).toHaveAttribute('data-bordure', 'aucune');
    expect(card).toHaveAttribute('data-accent', 'encre');
    expect(card).toHaveClass('upsell-card--ligne');
    const rule = CSS.match(/\.upsell-card--ligne\s*\{([^}]*)\}/u)?.[1] ?? '';
    expect(rule).toMatch(/border:\s*0/u);
    expect(rule).toMatch(/background:\s*transparent/u);
    expect(container.querySelector('[style]')).toBeNull();
    expect(CODE).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|style=\{\{/u);
  });

  it('les deux textes partagent une cellule : la coche ne change pas la hauteur', () => {
    const off = render(<LigneDiscrete {...base()} selected={false} onToggle={() => undefined} />);
    const offShape = [...off.container.querySelectorAll('*')].map((el) => `${el.tagName}.${el.className}`.replace(' is-selected', ''));
    const offText = text(off.container);
    expect(off.container.querySelector('.upsell-swap-on')).toHaveAttribute('aria-hidden', 'true');
    expect(off.container.querySelector('.upsell-swap-off')).not.toHaveAttribute('aria-hidden');
    off.unmount();
    const on = render(<LigneDiscrete {...base()} selected onToggle={() => undefined} />);
    const onShape = [...on.container.querySelectorAll('*')].map((el) => `${el.tagName}.${el.className}`.replace(' is-selected', ''));
    expect(onShape).toEqual(offShape);
    expect(text(on.container)).toBe(offText);
    expect(on.container.querySelector('.upsell-swap-off')).toHaveAttribute('aria-hidden', 'true');
    expect(on.container.querySelector('.upsell-swap-on')).not.toHaveAttribute('aria-hidden');
    expect(CSS).toMatch(/\.upsell-swap > span\s*\{[^}]*grid-area:\s*1 \/ 1/u);
  });

  it('sans texte coché : le libellé de départ reste', () => {
    const { titre_coche: _t, ...sansCoche } = blocksFr();
    const { container } = render(<Harness {...base({ blocks: sansCoche })} initial />);
    expect(container.querySelector('.upsell-swap')).toBeNull();
    expect(screen.getByRole('checkbox')).toHaveAccessibleName("J'ajoute un 2e kit +59 MAD au lieu de 99 MAD");
  });

  it('viewRef reçoit la racine', () => {
    const viewRef = vi.fn();
    const { container } = render(<Harness {...base({ viewRef })} />);
    expect(viewRef).toHaveBeenCalledWith(container.querySelector('label'));
  });
});

describe('LigneDiscrete — zone tactile', () => {
  it('toute la rangée est le libellé de la case : 56 px de haut (≥ 44), toute la largeur', () => {
    const { container } = render(<Harness {...base()} />);
    const label = container.querySelector('label');
    expect(label).toHaveAttribute('for', 'ups-test');
    expect(within(label as HTMLElement).getByRole('checkbox')).toHaveAttribute('id', 'ups-test');
    expect(label).toHaveClass('upsell-card');
    const min = Number(CSS.match(/\.upsell-card\s*\{[^}]*min-block-size:\s*(\d+)px/u)?.[1]);
    expect(min).toBe(56);
    expect(min).toBeGreaterThanOrEqual(44);
    expect(CSS).toMatch(/\.upsell-card\s*\{[^}]*inline-size:\s*100%/u);
    // La rangée ne redéfinit pas la hauteur minimale de la carte.
    expect(CSS.match(/\.upsell-card--ligne\s*\{([^}]*)\}/u)?.[1]).not.toMatch(/block-size|height/u);
    // Case visible de 24 px, vraie case de la même taille posée dessus.
    expect(CSS).toMatch(/\.upsell-input\s*\{[^}]*inline-size:\s*24px;\s*block-size:\s*24px/u);
  });

  it('un appui n\'importe où sur la rangée coche, un second décoche', async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    const { container } = render(<Harness {...base()} spy={spy} />);
    await user.click(container.querySelector('.upsell-line') as Element);
    expect(spy).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole('checkbox')).toBeChecked();
    await user.click(container.querySelector('label') as Element);
    expect(spy.mock.calls.map((call) => call[0])).toEqual([true, false]);
  });
});

describe('LigneDiscrete — clavier', () => {
  it('un seul arrêt de tabulation ; Espace coche puis décoche', async () => {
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
    expect(screen.getByRole('checkbox')).toHaveFocus();
    await user.keyboard(' ');
    expect(screen.getByRole('checkbox')).toBeChecked();
    await user.keyboard(' ');
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(spy.mock.calls.map((call) => call[0])).toEqual([true, false]);
    await user.tab();
    expect(screen.getByRole('button', { name: 'après' })).toHaveFocus();
  });

  it('Entrée ne coche pas et n\'envoie pas le formulaire', async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    const onSubmit = vi.fn((event: { preventDefault(): void }) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Harness {...base()} spy={spy} />
        <button type="submit">Confirmer</button>
      </form>,
    );
    screen.getByRole('checkbox').focus();
    await user.keyboard('{Enter}');
    expect(spy).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Confirmer' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('disabled : case figée, hors de l\'ordre de tabulation, aucun appel', async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    const { container } = render(
      <>
        <Harness {...base({ disabled: true })} spy={spy} />
        <button type="button">après</button>
      </>,
    );
    expect(screen.getByRole('checkbox')).toBeDisabled();
    expect(container.querySelector('label')).toHaveClass('is-disabled');
    await user.click(container.querySelector('.upsell-line') as Element);
    await user.tab();
    expect(screen.getByRole('button', { name: 'après' })).toHaveFocus();
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('LigneDiscrete — rendu pur, aucun texte en dur', () => {
  it('n\'importe que React, UpsellPrice et ses types', () => {
    const imports = [...SOURCE.matchAll(/^import\s[^;]*?from '([^']+)';/gmu)].map((m) => m[1]);
    expect(imports).toEqual(['react', '../UpsellPrice', './types']);
    expect(CODE).not.toMatch(/\bwindow\b|\bdocument\b|localStorage|navigator\.|XMLHttpRequest|sendBeacon|console\./u);
    expect(CODE).not.toMatch(/dangerouslySetInnerHTML|useState|useEffect/u);
  });

  it('aucun texte hors des blocs : ni mot, ni ponctuation, ni devise, ni prix du code', () => {
    const blocks: ResolvedBlocks = { titre: '§titre§', prix: '§prix§', titre_coche: '§titre_coche§' };
    const format: UpsellPriceFormat = { currency: '§devise§', language: 'fr' };
    for (const selected of [false, true]) {
      const { container, unmount } = render(
        <LigneDiscrete
          {...base({ blocks, srReferencePrefix: '§prefixe§', priceFormat: format, amounts: { offerCents: 1100, referenceCents: 2300 } })}
          selected={selected}
          onToggle={() => undefined}
        />,
      );
      const rest = text(container)
        .replace(/§[a-z_]+§/gu, '')
        .replace('23', '')
        .replace(/\s+/gu, '');
      // Le point médian et la virgule arabe viennent des textes : le code n'en écrit aucun.
      expect(rest).toBe('');
      expect(container.querySelectorAll('[title], [aria-label], [placeholder]')).toHaveLength(0);
      unmount();
    }
    expect(CODE).not.toMatch(/>[^<>{}=()]*[A-Za-zÀ-ÿ؀-ۿ·،][^<>{}=()]*<\//u);
    expect(CODE).not.toMatch(/\bMAD\b|\bDH\b|درهم|5900|9900|19900|toFixed|\/ 100/u);
    expect(CSS).not.toMatch(/content:\s*['"][^'"]+['"]/u);
  });

  it('un bloc absent n\'est pas remplacé par un texte', () => {
    const { container } = render(
      <LigneDiscrete {...base({ blocks: { titre: 'Libellé seul' }, amounts: { offerCents: 5900, referenceCents: null } })} selected={false} onToggle={() => undefined} />,
    );
    expect(text(container)).toBe('Libellé seul');
  });
});

describe('LigneDiscrete — arabe, de droite à gauche', () => {
  it('rendu sous dir="rtl" : montants isolés dans <bdi dir="ltr">, chiffres latins', async () => {
    const user = userEvent.setup();
    const { container } = render(inRtl(<Harness {...arabic()} />));
    const box = screen.getByRole('checkbox');
    expect(box).toHaveAccessibleName('أضيف كيتًا ثانيًا +59 درهم بدل 99 درهم');
    for (const amount of container.querySelectorAll('bdi')) expect(amount).toHaveAttribute('dir', 'ltr');
    expect([...container.querySelectorAll('bdi')].map((a) => a.textContent)).toEqual(['+59 درهم', '99 درهم', '158 درهم']);
    const outside = container.cloneNode(true) as HTMLElement;
    for (const bdi of outside.querySelectorAll('bdi')) bdi.remove();
    expect(outside.textContent).not.toMatch(/[0-9٠-٩]/u);
    expect(container.querySelector('label')).not.toHaveAttribute('dir');
    await user.click(container.querySelector('label') as Element);
    expect(box).toBeChecked();
    expect(box).toHaveAccessibleName('أُضيف الكيت الثاني · 158 درهم + التوصيل');
  });

  it('aucune propriété physique : ni left ni right', () => {
    expect(CODE).not.toMatch(/\b(?:left|right)\b/iu);
    expect(CODE).not.toMatch(/\b(?:ml|mr|pl|pr)-\d|\btext-(?:left|right)\b/u);
    expect(CSS).not.toMatch(/(?:margin|padding|border)-(?:left|right)\b/u);
    expect(CSS).not.toMatch(/(?:^|[\s;{])(?:left|right)\s*:/u);
    expect(CSS).toMatch(/\.upsell-card--ligne \.upsell-offer,\s*\.upsell-card--ligne \.upsell-ref\s*\{\s*margin-inline-start:/u);
  });
});

describe('LigneDiscrete — accessibilité (jest-axe)', () => {
  it.each([
    ['français, décochée', false, false],
    ['français, cochée', false, true],
    ['arabe (rtl), décochée', true, false],
    ['arabe (rtl), cochée', true, true],
  ])('aucune violation — %s', async (_cas, rtl, selected) => {
    const card = <Harness {...(rtl ? arabic() : base())} initial={selected} />;
    const { container } = render(<main lang={rtl ? 'ar' : 'fr'}>{rtl ? inRtl(card) : card}</main>);
    await expectNoAxeViolations(container);
  });

  it('aucune violation — désactivée, sans prix de référence', async () => {
    const { container } = render(
      <main lang="fr">
        <Harness {...base({ disabled: true, amounts: { offerCents: 5900, referenceCents: null } })} />
      </main>,
    );
    await expectNoAxeViolations(container);
  });
});
