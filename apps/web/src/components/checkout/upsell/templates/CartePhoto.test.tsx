/**
 * UPS-025 — gabarit carte_photo, testé seul : comme carte_case, plus la
 * vignette et son échec de chargement.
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

import { CartePhoto } from './CartePhoto';
import type { ResolvedBlocks, UpsellTemplateProps } from './types';

const SOURCE = readFileSync(resolve(__dirname, 'CartePhoto.tsx'), 'utf8');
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
    <CartePhoto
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
  const economie = (amounts.referenceCents ?? 0) - amounts.offerCents;
  return {
    titre: 'Un 2e kit pour maman ou ma sœur',
    prix: <UpsellPrice cents={amounts.offerCents} format={FR} sign="+" size="offer" />,
    assurance: 'Même colis, même livraison.',
    titre_coche: (
      <>
        2e kit ajouté · vous économisez <UpsellPrice cents={economie} format={FR} />
      </>
    ),
    detail_coche: (
      <>
        2 kits · <UpsellPrice cents={amounts.offerCents + (amounts.referenceCents ?? 0)} format={FR} /> + livraison
      </>
    ),
  };
}

function blocksAr(): ResolvedBlocks {
  return {
    titre: 'كيت ثانٍ لوالدتكِ أو لأختكِ',
    prix: <UpsellPrice cents={5900} format={AR} sign="+" size="offer" />,
    assurance: 'في نفس الطلب، بنفس التوصيل.',
    titre_coche: (
      <>
        أُضيف الكيت الثاني · وفّرتِ <UpsellPrice cents={4000} format={AR} />
      </>
    ),
    detail_coche: (
      <>
        كيتان · <UpsellPrice cents={15800} format={AR} /> + التوصيل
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
    style: { fond: 'sable', bordure: 'aucune', accent: 'sauge_profond' },
    media: { src: '/media/deux-kits.webp', alt: '' },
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

describe('CartePhoto — rendu des deux états', () => {
  it('décochée : vraie case native, nom = titre + prix + prix de référence, description = assurance', () => {
    const { container } = render(<Harness {...base()} />);
    const box = screen.getByRole('checkbox');
    expect(box).toBe(container.querySelector('input[type="checkbox"]'));
    expect(box).not.toBeChecked();
    expect(box).toHaveAccessibleName('Un 2e kit pour maman ou ma sœur +59 MAD au lieu de 99 MAD');
    expect(box).toHaveAccessibleDescription('Même colis, même livraison.');
    // Aucun rôle ni état écrit à la main : la case native les porte.
    expect(box).not.toHaveAttribute('role');
    expect(box).not.toHaveAttribute('aria-checked');
    expect(box).not.toHaveAttribute('aria-label');
    expect(container.querySelectorAll('input')).toHaveLength(1);
    expect(container.querySelector('a, button, select, textarea')).toBeNull();
  });

  it('jamais cochée d\'avance : seul selected coche, et le code n\'a aucun réglage pour cela (D01)', () => {
    render(<CartePhoto {...base()} selected={false} onToggle={() => undefined} />);
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(CODE).not.toMatch(/defaultChecked|defaultSelected/u);
    expect(CODE).toMatch(/checked=\{selected\}/u);
  });

  it('cochée : titre et détail remplacés, prix toujours visible', () => {
    const { container } = render(<Harness {...base()} initial />);
    const box = screen.getByRole('checkbox');
    expect(box).toBeChecked();
    expect(box).toHaveAccessibleName('2e kit ajouté · vous économisez 40 MAD +59 MAD au lieu de 99 MAD');
    expect(box).toHaveAccessibleDescription('2 kits · 158 MAD + livraison');
    expect(text(container.querySelector('.upsell-price .upsell-offer'))).toBe('+59 MAD');
    expect(text(container.querySelector('.upsell-price s'))).toBe('au lieu de 99 MAD');
    expect(container.querySelector('label')).toHaveClass('is-selected');
  });

  it('cas sans code : les montants suivent ce qui est reçu, rien ne suppose 59', () => {
    render(<Harness {...base({ blocks: blocksFr(SANS_CODE), amounts: SANS_CODE })} initial />);
    const box = screen.getByRole('checkbox');
    expect(box).toHaveAccessibleName('2e kit ajouté · vous économisez 100 MAD +99 MAD au lieu de 199 MAD');
    expect(box).toHaveAccessibleDescription('2 kits · 298 MAD + livraison');
  });

  it('prix de référence : <s>, mots lus seulement, montant dans <bdi dir="ltr"> ; distinct du bloc prix (AR11)', () => {
    const { container } = render(<Harness {...base()} />);
    const struck = container.querySelectorAll('s');
    expect(struck).toHaveLength(1);
    expect(struck[0]?.querySelector('.sr-only')?.textContent).toBe('au lieu de ');
    expect(struck[0]?.querySelector('bdi[dir="ltr"]')?.textContent).toBe('99 MAD');
    const offer = container.querySelector('.upsell-offer');
    expect(text(offer)).toBe('+59 MAD');
    expect(offer?.contains(struck[0] ?? null)).toBe(false);
  });

  it('pas de référence, ou référence qui ne dépasse pas le prix : rien de barré', () => {
    for (const referenceCents of [null, 5900, 4000]) {
      const { container, unmount } = render(
        <Harness {...base({ amounts: { offerCents: 5900, referenceCents } })} />,
      );
      expect(container.querySelector('s')).toBeNull();
      expect(screen.getByRole('checkbox')).toHaveAccessibleName('Un 2e kit pour maman ou ma sœur +59 MAD');
      unmount();
    }
  });

  it('pose les trois attributs de style, sans aucune couleur dans le composant', () => {
    const { container } = render(
      <Harness {...base({ style: { fond: 'ivoire', bordure: 'pointilles', accent: 'or_poudre' } })} />,
    );
    const card = container.querySelector('label');
    expect(card).toHaveAttribute('data-fond', 'ivoire');
    expect(card).toHaveAttribute('data-bordure', 'pointilles');
    expect(card).toHaveAttribute('data-accent', 'or_poudre');
    expect(container.querySelector('[style]')).toBeNull();
    expect(CODE).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|style=\{\{/u);
  });

  it('case dessinée et coche : décor caché au lecteur d\'écran', () => {
    const { container } = render(<Harness {...base()} />);
    const drawn = container.querySelector('.upsell-box');
    expect(drawn).toHaveAttribute('aria-hidden', 'true');
    expect(drawn?.querySelector('svg path')).not.toBeNull();
    // La case dessinée suit immédiatement la vraie case : c'est elle que la feuille remplit.
    expect(container.querySelector('input')?.nextElementSibling).toBe(drawn);
  });

  it('viewRef reçoit la racine de la carte', () => {
    const viewRef = vi.fn();
    const { container } = render(<Harness {...base({ viewRef })} />);
    expect(viewRef).toHaveBeenCalledWith(container.querySelector('label'));
  });
});

describe('CartePhoto — la coche ne change pas la hauteur', () => {
  it('les deux textes de chaque emplacement sont rendus dans les deux états, dans la même cellule', () => {
    const off = render(<CartePhoto {...base()} selected={false} onToggle={() => undefined} />);
    const offShape = [...off.container.querySelectorAll('*')].map((el) => `${el.tagName}.${el.className}`.replace(' is-selected', ''));
    const offText = text(off.container);
    off.unmount();
    const on = render(<CartePhoto {...base()} selected onToggle={() => undefined} />);
    const onShape = [...on.container.querySelectorAll('*')].map((el) => `${el.tagName}.${el.className}`.replace(' is-selected', ''));
    // Même arbre, mêmes classes, mêmes textes : seuls l'état et ce qui est lu changent.
    expect(onShape).toEqual(offShape);
    expect(text(on.container)).toBe(offText);
    expect(on.container.querySelectorAll('.upsell-swap')).toHaveLength(2);
    for (const swap of on.container.querySelectorAll('.upsell-swap')) {
      expect(swap.children).toHaveLength(2);
      expect(swap.children[0]).toHaveClass('upsell-swap-off');
      expect(swap.children[1]).toHaveClass('upsell-swap-on');
    }
    expect(CSS).toMatch(/\.upsell-swap > span\s*\{[^}]*grid-area:\s*1 \/ 1/u);
  });

  it('le texte de l\'état qui n\'est pas affiché est caché au lecteur d\'écran', () => {
    const { container, rerender } = render(<CartePhoto {...base()} selected={false} onToggle={() => undefined} />);
    const title = () => container.querySelector('.upsell-title') as HTMLElement;
    const sub = () => container.querySelector('.upsell-sub') as HTMLElement;
    expect(title().querySelector('.upsell-swap-on')).toHaveAttribute('aria-hidden', 'true');
    expect(title().querySelector('.upsell-swap-off')).not.toHaveAttribute('aria-hidden');
    expect(sub().querySelector('.upsell-swap-off')).toHaveAttribute('id', 'ups-test-sub');
    expect(sub().querySelector('.upsell-swap-on')).not.toHaveAttribute('id');
    rerender(<CartePhoto {...base()} selected onToggle={() => undefined} />);
    expect(title().querySelector('.upsell-swap-off')).toHaveAttribute('aria-hidden', 'true');
    expect(title().querySelector('.upsell-swap-on')).not.toHaveAttribute('aria-hidden');
    expect(sub().querySelector('.upsell-swap-on')).toHaveAttribute('id', 'ups-test-sub');
    expect(sub().querySelector('.upsell-swap-off')).not.toHaveAttribute('id');
  });

  it('le sous-texte est la description de la case, pas une partie de son nom : il est lu une fois', () => {
    const { container } = render(<CartePhoto {...base()} selected={false} onToggle={() => undefined} />);
    const box = screen.getByRole('checkbox');
    expect(box).toHaveAttribute('aria-describedby', 'ups-test-sub');
    expect(container.querySelectorAll('#ups-test-sub')).toHaveLength(1);
    for (const part of container.querySelectorAll('.upsell-sub > span')) expect(part).toHaveAttribute('aria-hidden', 'true');
    expect(box.getAttribute('aria-describedby')).not.toBeNull();
    expect(box).toHaveAccessibleName(expect.not.stringContaining('Même colis'));
  });

  it('sans bloc d\'état coché : le texte de départ reste, rien n\'est inventé', () => {
    const { titre_coche: _t, detail_coche: _d, ...sansCoche } = blocksFr();
    const { container } = render(<Harness {...base({ blocks: sansCoche })} initial />);
    expect(container.querySelector('.upsell-swap')).toBeNull();
    expect(screen.getByRole('checkbox')).toHaveAccessibleName('Un 2e kit pour maman ou ma sœur +59 MAD au lieu de 99 MAD');
    expect(screen.getByRole('checkbox')).toHaveAccessibleDescription('Même colis, même livraison.');
  });

  it('hauteur repliée : 76 px au plus (88 pour carte_photo) d\'après les marges de la feuille', () => {
    // 2 lignes de titre (19 px), 2 px d'écart, 1 ligne de sous-texte (16 px), marges et bordure.
    expect(CSS).toMatch(/\.upsell-title\s*\{[^}]*font-size:\s*15px;\s*line-height:\s*19px/u);
    expect(CSS).toMatch(/\.upsell-sub\s*\{[^}]*font-size:\s*12\.5px;\s*line-height:\s*16px/u);
    // carte_photo : 3 + 1 (bordure) en haut et en bas → 4 + 56 (vignette) + 1 + 16 + 4 = 81 ≤ 88.
    const rule = CSS.match(/\.upsell-card--photo\s*\{([^}]*)\}/u)?.[1] ?? '';
    expect(rule).toMatch(/padding-block:\s*3px/u);
    expect(rule).toMatch(/row-gap:\s*1px/u);
    expect(rule).toMatch(/grid-template-columns:\s*24px minmax\(0, 1fr\) 56px/u);
    expect(CSS).toMatch(/\.upsell-card--photo \.upsell-main\s*\{[^}]*min-block-size:\s*56px/u);
    expect(2 * (3 + 1) + 56 + 1 + 16).toBeLessThanOrEqual(88);
  });

  it('arabe à 360 × 640 : la carte rend au moins 3,2 px à l\'étape 2, sans toucher la vignette, la zone tactile ni les couleurs', () => {
    // Mesure du parcours navigateur (lot 4) : en arabe, de la ligne d'avancement au bas d'une
    // carte de 86 px, 410,3 px pour 407,1 px de place. La carte doit donc tenir en 82,8 px au plus.
    const rule = CSS.match(/\.upsell-card--photo\s*\{([^}]*)\}/u)?.[1] ?? '';
    const px = (property: string) => Number(rule.match(new RegExp(`${property}:\\s*(\\d+)px`, 'u'))?.[1] ?? Number.NaN);
    const height = 2 * (px('padding-block') + 1) + 56 + px('row-gap') + 16;
    expect(height).toBeLessThanOrEqual(86 - 3.2);
    expect(410.3 - (86 - height)).toBeLessThanOrEqual(407.1);
    // Ce qui ne bouge pas : vignette et colonne de 56 px, zone tactile de 56 px au moins (toute la carte),
    // corps du titre et du sous-texte ; aucune couleur dans les règles du gabarit.
    expect(CSS).toMatch(/\.upsell-card\s*\{[^}]*min-block-size:\s*56px/u);
    expect(CSS).toMatch(/\.upsell-card--photo \.upsell-thumb\s*\{[^}]*inline-size:\s*56px;\s*block-size:\s*56px/u);
    expect(rule).not.toMatch(/color|background|opacity/u);
    // Même règle dans les deux sens d'écriture : pas de cas particulier pour l'arabe.
    expect(CSS).not.toMatch(/\[dir=['"]?rtl['"]?\][^{]*\.upsell-card--photo\s*\{/u);
  });
});

describe('CartePhoto — souris et clavier', () => {
  it('un appui n\'importe où sur la carte coche, un second décoche', async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    const { container } = render(<Harness {...base()} spy={spy} />);
    await user.click(container.querySelector('.upsell-sub') as Element);
    expect(spy).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole('checkbox')).toBeChecked();
    await user.click(container.querySelector('.upsell-price') as Element);
    expect(spy).toHaveBeenLastCalledWith(false);
    await user.click(container.querySelector('.upsell-title') as Element);
    await user.click(container.querySelector('label') as Element);
    expect(spy.mock.calls.map((call) => call[0])).toEqual([true, false, true, false]);
  });

  it('Tab entre sur la case (un seul arrêt), Espace coche puis décoche', async () => {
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
    expect(spy).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole('checkbox')).toBeChecked();
    await user.keyboard(' ');
    expect(spy).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole('checkbox')).not.toBeChecked();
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
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    // Le bouton, lui, envoie toujours : la carte ne bloque rien.
    await user.click(screen.getByRole('button', { name: 'Confirmer' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('disabled : case figée, hors de l\'ordre de tabulation, aucun appel', async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    const { container } = render(
      <>
        <Harness {...base({ disabled: true })} spy={spy} initial />
        <button type="button">après</button>
      </>,
    );
    expect(screen.getByRole('checkbox')).toBeDisabled();
    expect(screen.getByRole('checkbox')).toBeChecked();
    expect(container.querySelector('label')).toHaveClass('is-disabled');
    await user.click(container.querySelector('.upsell-title') as Element);
    await user.tab();
    expect(screen.getByRole('button', { name: 'après' })).toHaveFocus();
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('CartePhoto — rendu pur', () => {
  it('n\'importe que React, UpsellPrice et ses types : ni store, ni traduction, ni réseau, ni mesure', () => {
    const imports = [...SOURCE.matchAll(/^import\s[^;]*?from '([^']+)';/gmu)].map((m) => m[1]);
    expect(imports).toEqual(['react', '../UpsellPrice', './types']);
    expect(CODE).not.toMatch(/\bwindow\b|\bdocument\b|localStorage|navigator\.|XMLHttpRequest|sendBeacon|console\./u);
    expect(CODE).not.toMatch(/dangerouslySetInnerHTML/u);
  });

  it('aucun texte hors des blocs : ni mot, ni devise, ni prix du code', () => {
    const blocks: ResolvedBlocks = {
      titre: '§titre§',
      prix: '§prix§',
      assurance: '§assurance§',
      titre_coche: '§titre_coche§',
      detail_coche: '§detail_coche§',
    };
    const format: UpsellPriceFormat = { currency: '§devise§', language: 'fr' };
    for (const selected of [false, true]) {
      const { container, unmount } = render(
        <CartePhoto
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
    // Aucune chaîne de texte dans le JSX, aucun prix, aucune devise, aucun formatage.
    expect(CODE).not.toMatch(/>[^<>{}=()]*[A-Za-zÀ-ÿ\u0600-\u06FF][^<>{}=()]*<\//u);
    expect(CODE).not.toMatch(/\bMAD\b|\bDH\b|درهم|5900|9900|19900|toFixed|\/ 100/u);
  });

  it('un bloc absent n\'est pas remplacé par un texte', () => {
    const { container } = render(
      <CartePhoto {...base({ blocks: { titre: 'Titre seul' }, amounts: { offerCents: 5900, referenceCents: null } })} selected={false} onToggle={() => undefined} />,
    );
    expect(text(container)).toBe('Titre seul');
    expect(screen.getByRole('checkbox')).not.toHaveAttribute('aria-describedby');
    expect(container.querySelector('.upsell-sub')).toBeNull();
  });
});

describe('CartePhoto — arabe, de droite à gauche', () => {
  it('rendu sous dir="rtl" : même ordre de lecture, montants isolés dans <bdi dir="ltr">', () => {
    const { container } = render(inRtl(<Harness {...arabic()} />));
    const box = screen.getByRole('checkbox');
    expect(box).toHaveAccessibleName('كيت ثانٍ لوالدتكِ أو لأختكِ +59 درهم بدل 99 درهم');
    expect(box).toHaveAccessibleDescription('في نفس الطلب، بنفس التوصيل.');
    const amounts = [...container.querySelectorAll('bdi')];
    expect(amounts.length).toBeGreaterThanOrEqual(4);
    for (const amount of amounts) expect(amount).toHaveAttribute('dir', 'ltr');
    expect(amounts.map((a) => a.textContent)).toContain('+59 درهم');
    // Chiffres latins, aucun montant hors d'un <bdi>.
    const outside = container.cloneNode(true) as HTMLElement;
    for (const bdi of outside.querySelectorAll('bdi')) bdi.remove();
    expect(outside.textContent).not.toMatch(/[0-9٠-٩]/u);
    // La carte ne pose aucune direction : elle hérite celle du formulaire.
    expect(container.querySelector('label')).not.toHaveAttribute('dir');
    expect(container.querySelectorAll('[dir]:not(bdi)')).toHaveLength(1);
  });

  it('cochée en arabe : textes de l\'état coché, coche identique', async () => {
    const user = userEvent.setup();
    const { container } = render(inRtl(<Harness {...arabic()} />));
    await user.click(container.querySelector('label') as Element);
    const box = screen.getByRole('checkbox');
    expect(box).toBeChecked();
    expect(box).toHaveAccessibleName('أُضيف الكيت الثاني · وفّرتِ 40 درهم +59 درهم بدل 99 درهم');
    expect(box).toHaveAccessibleDescription('كيتان · 158 درهم + التوصيل');
  });

  it('aucune propriété physique : ni left ni right, dans le composant comme dans la feuille', () => {
    expect(CODE).not.toMatch(/\b(?:left|right)\b/iu);
    expect(CODE).not.toMatch(/\b(?:ml|mr|pl|pr)-\d|\btext-(?:left|right)\b/u);
    expect(CSS).not.toMatch(/(?:margin|padding|border)-(?:left|right)\b/u);
    expect(CSS).not.toMatch(/(?:^|[\s;{])(?:left|right)\s*:/u);
    expect(CSS).not.toMatch(/text-align:\s*(?:left|right)/u);
  });
});

describe('CartePhoto — accessibilité (jest-axe)', () => {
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

  it('aucune violation — désactivée, et sans prix de référence', async () => {
    const { container } = render(
      <main lang="fr">
        <Harness {...base({ disabled: true, amounts: { offerCents: 5900, referenceCents: null } })} />
      </main>,
    );
    await expectNoAxeViolations(container);
  });

  it('zone tactile : la carte entière est le libellé, 56 px de haut au moins', () => {
    const { container } = render(<Harness {...base()} />);
    const label = container.querySelector('label');
    expect(label).toHaveAttribute('for', 'ups-test');
    expect(label?.contains(screen.getByRole('checkbox'))).toBe(true);
    expect(within(label as HTMLElement).getByRole('checkbox')).toHaveAttribute('id', 'ups-test');
    expect(label).toHaveClass('upsell-card');
    expect(CSS).toMatch(/\.upsell-card\s*\{[^}]*min-block-size:\s*56px/u);
  });
});

describe('CartePhoto — vignette', () => {
  const MEDIA = { src: '/media/deux-kits.webp', alt: '' };

  it('vignette décorative de 56 px, jamais chargée en différé', () => {
    const { container } = render(<Harness {...base()} />);
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img).toHaveAttribute('src', MEDIA.src);
    expect(img).toHaveAttribute('alt', '');
    expect(img).toHaveAttribute('width', '56');
    expect(img).toHaveAttribute('height', '56');
    expect(img).not.toHaveAttribute('loading');
    expect(container.querySelector('label')).toHaveAttribute('data-media', 'image');
    // Décor : elle n'entre pas dans le nom de la case.
    expect(screen.getByRole('checkbox')).toHaveAccessibleName('Un 2e kit pour maman ou ma sœur +59 MAD au lieu de 99 MAD');
    expect(CSS).toMatch(/\.upsell-thumb\s*\{[^}]*inline-size:\s*56px;\s*block-size:\s*56px[^}]*object-fit:\s*cover/u);
  });

  it('texte de remplacement fourni : rendu tel quel', () => {
    const { container } = render(<Harness {...base({ media: { src: MEDIA.src, alt: 'Deux kits FemiGlow côte à côte' } })} />);
    expect(container.querySelector('img')).toHaveAttribute('alt', 'Deux kits FemiGlow côte à côte');
  });

  it('image en échec : la colonne se referme, la carte reste utilisable, l\'appelant est prévenu une fois', async () => {
    const user = userEvent.setup();
    const onMediaError = vi.fn();
    const spy = vi.fn();
    const { container } = render(<Harness {...base({ onMediaError })} spy={spy} />);
    const { fireEvent } = await import('@testing-library/react');
    fireEvent.error(container.querySelector('img') as Element);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('label')).toHaveAttribute('data-media', 'none');
    expect(onMediaError).toHaveBeenCalledTimes(1);
    expect(CSS).toMatch(/\.upsell-card--photo\[data-media='none'\]\s*\{\s*grid-template-columns:\s*24px minmax\(0, 1fr\);/u);
    await user.click(container.querySelector('label') as Element);
    expect(spy).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole('checkbox')).toBeChecked();
    // L'échec ne revient pas à chaque rendu.
    expect(onMediaError).toHaveBeenCalledTimes(1);
  });

  it('sans média, ou adresse vide : pas d\'image, pas d\'erreur', () => {
    for (const media of [null, { src: '', alt: '' }]) {
      const { container, unmount } = render(<Harness {...base({ media })} />);
      expect(container.querySelector('img')).toBeNull();
      expect(container.querySelector('label')).toHaveAttribute('data-media', 'none');
      expect(screen.getByRole('checkbox')).toBeInTheDocument();
      unmount();
    }
  });

  it('une autre adresse après un échec est essayée à nouveau', async () => {
    const { fireEvent } = await import('@testing-library/react');
    const { container, rerender } = render(<CartePhoto {...base()} selected={false} onToggle={() => undefined} />);
    fireEvent.error(container.querySelector('img') as Element);
    expect(container.querySelector('img')).toBeNull();
    rerender(<CartePhoto {...base({ media: { src: '/media/autre.webp', alt: '' } })} selected={false} onToggle={() => undefined} />);
    expect(container.querySelector('img')).toHaveAttribute('src', '/media/autre.webp');
  });

  it('anneau de la vignette : bordure fine, ou or poudré quand c\'est l\'accent (décor)', () => {
    expect(CSS).toMatch(/\.upsell-thumb\s*\{[^}]*box-shadow:\s*0 0 0 1px var\(--ups-anneau\)/u);
    expect(CSS).toMatch(/--ups-anneau:\s*var\(--color-border\)/u);
    expect(CSS).toMatch(/--ups-anneau:\s*var\(--color-champagne\)/u);
  });

  it('aucune violation axe avec un texte de remplacement et après un échec d\'image', async () => {
    const { fireEvent } = await import('@testing-library/react');
    const { container } = render(
      <main lang="fr">
        <Harness {...base({ media: { src: MEDIA.src, alt: 'Deux kits FemiGlow côte à côte' } })} />
      </main>,
    );
    await expectNoAxeViolations(container);
    fireEvent.error(container.querySelector('img') as Element);
    await expectNoAxeViolations(container);
  });
});
