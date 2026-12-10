/**
 * UPS-050 — éditeur de présentation, aperçu, conformité, liste.
 * docs/upsell-duo/05-back-office/editeur-presentation.md §13.
 *
 *   - l'aperçu rend les gabarits du formulaire, pas une copie ;
 *   - une frappe met à jour l'aperçu et la conformité (`content-lint.ts`) ;
 *   - « Publier » est refusé tant qu'il reste un bloquant, et sans le droit
 *     `publish` ; le serveur décide (422 affiché dans le même panneau) ;
 *   - aperçu arabe en `dir="rtl"` ; avec code 59 / 99 barré, sans code 99 / 199 ;
 *   - hauteur (A3) et image (D9) mesurées par l'éditeur (CO-15) ;
 *   - une publiée est figée : version + 1, variante ;
 *   - aucun réglage ne coche la case d'avance (D01).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { lintPresentation } from '@/lib/upsell/content-lint';
import { expectNoAxeViolations } from '@/test/axe';
import { UPSELL_BLOCK_KEYS, type UpsellContent, type UpsellOfferLine, type UpsellStyle, type UpsellTemplate } from '@/lib/upsell/contracts';

import type { OfferWire, PresentationDetail, PresentationWire } from './api';

const api = vi.hoisted(() => ({
  presentations: {
    list: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    publish: vi.fn(),
    preview: vi.fn(),
  },
  offers: { list: vi.fn(), get: vi.fn() },
}));

vi.mock('./api', async (original) => ({ ...(await original<typeof import('./api')>()), upsellApi: api }));

// La médiathèque existante : un tiroir qui rend l'identifiant du média choisi.
vi.mock('@/components/admin/components/MediaPickerDrawer', () => ({
  MediaPickerDrawer: ({ onPick, acceptKinds }: { onPick(id: string, media: unknown): void; acceptKinds?: readonly string[] }) => (
    <div data-testid="media-drawer" data-kinds={(acceptKinds ?? []).join(',')}>
      <button type="button" onClick={() => onPick('med_choisi0001', { id: 'med_choisi0001', slug: 'deux-kits', thumbUrl: null, alt: null })}>
        Choisir deux-kits
      </button>
    </div>
  ),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { UpsellApiError } from './api';
import { PhonePreview, UPSELL_PREVIEW_WIDTH, previewVariables } from './PhonePreview';
import {
  PresentationEditor,
  UPSELL_DEFAULT_STYLE,
  UPSELL_STARTING_CONTENT,
  checkUpsellImage,
  exampleLength,
  insertVariable,
  type UpsellEditorMedia,
  type UpsellRights,
} from './PresentationEditor';
import { PresentationsList } from './PresentationsList';

const ALL: UpsellRights = { write: true, publish: true, delete: true };
const EDITOR_ROLE: UpsellRights = { write: true, publish: false, delete: false };

const LINE: UpsellOfferLine = {
  sku: 'KIT-FG',
  quantity: 1,
  unitPriceCents: 9900,
  unitPriceWithCodeCents: 5900,
  compareAtUnitPriceCents: null,
  compareAtSource: 'main_net',
};

const OFFER = {
  id: 'uof_duomaman00000001',
  key: 'duo-maman',
  name: 'Duo maman',
  type: 'extra_unit',
  status: 'active',
  lines: [LINE],
} as unknown as OfferWire;

function presentation(over: Partial<PresentationWire> = {}): PresentationWire {
  return {
    id: 'upr_mamanousoeur0001',
    offerId: OFFER.id,
    name: 'Maman ou sœur',
    template: 'carte_case',
    placement: 'step2_inline',
    content: UPSELL_STARTING_CONTENT.carte_case,
    style: UPSELL_DEFAULT_STYLE,
    mediaId: null,
    status: 'draft',
    version: 1,
    sourcePresentationId: null,
    publishedAt: null,
    createdAt: '2026-12-10T09:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
    createdBy: null,
    ...over,
  } as PresentationWire;
}

function detail(over: Partial<PresentationWire> = {}, extra: Partial<PresentationDetail> = {}): PresentationDetail {
  return { presentation: presentation(over), served: false, servedBy: [], derived: [], lint: [], ...extra };
}

const SQUARE: UpsellEditorMedia = { id: 'med_choisi0001', src: '/_media/deux-kits.webp', alt: '', width: 336, height: 336, sizeBytes: 21_000 };

/** Corps du document d'un cadre de l'aperçu. */
function frameBody(frame: HTMLElement): HTMLElement {
  const body = (frame as HTMLIFrameElement).contentDocument?.body;
  if (!body) throw new Error('cadre sans document');
  return body;
}
const previewBody = () => frameBody(screen.getByTestId('upsell-preview-frame'));
const text = (node: Element | null) => (node?.textContent ?? '').replace(/\s+/gu, ' ').trim();

/** Attend que l'éditeur soit chargé et que la carte soit rendue dans le cadre. */
async function editorReady() {
  await screen.findByTestId('upsell-presentation-editor');
  await waitFor(() => expect(previewBody().querySelector('[data-testid="upsell-preview-card"]')).not.toBeNull());
}

function field(locale: 'fr' | 'ar', key: string): HTMLTextAreaElement {
  const box = screen.getByTestId(`upsell-field-${locale}-${key}`).querySelector('textarea');
  if (!box) throw new Error(`champ ${locale}:${key} absent`);
  return box;
}

function renderEditor(props: Partial<Parameters<typeof PresentationEditor>[0]> = {}) {
  const onNavigate = vi.fn();
  const onPublished = vi.fn();
  const utils = render(
    <PresentationEditor
      presentationId="upr_mamanousoeur0001"
      rights={ALL}
      onNavigate={onNavigate}
      onPublished={onPublished}
      autosaveDelayMs={60_000}
      loadMedia={async () => SQUARE}
      measureElement={() => 76}
      {...props}
    />,
  );
  return { ...utils, onNavigate, onPublished };
}

beforeEach(() => {
  window.localStorage.clear();
  api.presentations.get.mockImplementation(async () => detail());
  api.presentations.update.mockImplementation(async (_id: string, body: Record<string, unknown>) => ({
    presentation: presentation({ ...(body as Partial<PresentationWire>), updatedAt: '2026-12-10T10:05:00.000Z' }),
  }));
  api.presentations.publish.mockImplementation(async () => ({
    presentation: presentation({ status: 'published', publishedAt: '2026-12-10T10:06:00.000Z', updatedAt: '2026-12-10T10:06:00.000Z' }),
    lint: [],
  }));
  api.presentations.create.mockImplementation(async () => ({ presentation: presentation({ id: 'upr_nouvelle00000001' }) }));
  api.presentations.preview.mockRejectedValue(new UpsellApiError('network_error', 0, 'hors ligne'));
  api.presentations.list.mockResolvedValue({ items: [], total: 0 });
  api.presentations.remove.mockResolvedValue({ deleted: { id: 'x' } });
  api.offers.get.mockResolvedValue({ offer: OFFER, served: false, servedBy: [], presentations: [] });
  api.offers.list.mockResolvedValue({ items: [OFFER], total: 1 });
});

afterEach(() => {
  vi.clearAllMocks();
});

// ─────────────────────────────────────────────────────────────────────────────

describe('aperçu — les vrais gabarits, dans un cadre de 270 px', () => {
  const SOURCE = readFileSync(resolve(__dirname, 'PhonePreview.tsx'), 'utf8');
  const CODE = SOURCE.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^\s*\/\/.*$/gmu, '');

  it('importe les quatre gabarits du formulaire et n\'écrit aucune carte lui-même', () => {
    for (const name of ['CarteCase', 'CartePhoto', 'BasculeDuo', 'LigneDiscrete']) {
      expect(CODE).toContain(`from '@/components/checkout/upsell/templates/${name}'`);
    }
    // Les classes de la carte ne sont écrites que dans les gabarits.
    expect(CODE).not.toMatch(/upsell-(?:card|duo|pill|box|title|offer|swap)/u);
    expect(CODE).toContain('resolveContent(');
  });

  it('rend la carte du gabarit choisi dans un cadre isolé de 270 px', async () => {
    renderEditor();
    await editorReady();
    const frame = screen.getByTestId('upsell-preview-frame') as HTMLIFrameElement;
    expect(frame.tagName).toBe('IFRAME');
    expect(frame.getAttribute('width')).toBe(String(UPSELL_PREVIEW_WIDTH));
    expect(UPSELL_PREVIEW_WIDTH).toBe(270);

    const card = previewBody().querySelector('label.upsell-card.upsell-card--case');
    expect(card).not.toBeNull();
    expect(card?.getAttribute('data-fond')).toBe('sable');
    expect(text(card?.querySelector('.upsell-swap-off') ?? null)).toBe('Un 2e kit pour maman ou ma sœur');
    // Avec code : +59 MAD, 99 MAD barré.
    expect(text(card?.querySelector('.upsell-offer') ?? null)).toBe('+59 MAD');
    expect(text(card?.querySelector('s.upsell-ref bdi') ?? null)).toBe('99 MAD');
    expect(within(previewBody()).getByRole('checkbox')).not.toBeChecked();
  });

  it.each<[UpsellTemplate, string]>([
    ['carte_photo', 'label.upsell-card--photo'],
    ['bascule_duo', 'fieldset.upsell-duo'],
    ['ligne_discrete', 'label.upsell-card--ligne'],
  ])('gabarit %s : son composant est rendu', async (template, selector) => {
    api.presentations.get.mockImplementation(async () => detail({ template, content: UPSELL_STARTING_CONTENT[template], mediaId: template === 'carte_photo' ? SQUARE.id : null }));
    renderEditor();
    await editorReady();
    await waitFor(() => expect(previewBody().querySelector(selector)).not.toBeNull());
  });

  it('sans code : +99 MAD et 199 MAD barré ; cochée : le total passe à 298 MAD', async () => {
    const user = userEvent.setup();
    renderEditor();
    await editorReady();
    await user.click(screen.getByRole('button', { name: 'Sans code' }));
    const body = previewBody();
    expect(text(body.querySelector('.upsell-offer'))).toBe('+99 MAD');
    expect(text(body.querySelector('s.upsell-ref bdi'))).toBe('199 MAD');
    expect(text(within(body).getByTestId('upsell-preview-total'))).toBe('199 MAD');

    await user.click(screen.getByRole('button', { name: 'Cochée' }));
    expect(within(previewBody()).getByRole('checkbox')).toBeChecked();
    expect(text(within(previewBody()).getByTestId('upsell-preview-total'))).toBe('298 MAD');
    expect(text(previewBody().querySelector('.upsell-title .upsell-swap-on'))).toBe('2e kit ajouté · vous économisez 100 MAD');
  });

  it('l\'aperçu est cliquable : toucher la carte la coche, la bascule « État » suit', async () => {
    renderEditor();
    await editorReady();
    fireEvent.click(within(previewBody()).getByRole('checkbox'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cochée' })).toHaveAttribute('aria-pressed', 'true'));
    expect(text(within(previewBody()).getByTestId('upsell-preview-total'))).toBe('158 MAD');
  });

  it('arabe : dir="rtl", devise « درهم », montants isolés de gauche à droite', async () => {
    const user = userEvent.setup();
    renderEditor();
    await editorReady();
    await user.click(screen.getByRole('button', { name: 'AR' }));
    const body = previewBody();
    const step = within(body).getByTestId('upsell-preview-step');
    expect(step).toHaveAttribute('dir', 'rtl');
    expect(step).toHaveAttribute('lang', 'ar');
    const card = within(body).getByTestId('upsell-preview-card');
    expect(card).toHaveAttribute('dir', 'rtl');
    expect(text(card.querySelector('.upsell-swap-off'))).toBe('كيت ثانٍ لوالدتكِ أو لأختكِ');
    const amount = card.querySelector('.upsell-offer bdi');
    expect(amount).toHaveAttribute('dir', 'ltr');
    expect(text(amount)).toBe('+59 درهم');
  });

  it('« Tout voir » : huit cartes — fr et ar, décochée et cochée, avec et sans code', async () => {
    const user = userEvent.setup();
    renderEditor();
    await editorReady();
    await user.click(screen.getByRole('button', { name: 'Tout voir' }));
    const frames = await screen.findAllByTestId('upsell-preview-board-frame');
    expect(frames).toHaveLength(8);
    await waitFor(() => expect(frames.every((frame) => frameBody(frame).querySelector('[data-testid="upsell-preview-card"]') !== null)).toBe(true));
    const cards = frames.map((frame) => frameBody(frame).querySelector('[data-testid="upsell-preview-card"]') as HTMLElement);
    expect(cards.filter((card) => card.getAttribute('dir') === 'rtl')).toHaveLength(4);
    expect(cards.filter((card) => card.getAttribute('data-selected') === 'true')).toHaveLength(4);
    const prices = cards.map((card) => text(card.querySelector('.upsell-offer')));
    expect(prices.filter((price) => price.startsWith('+59'))).toHaveLength(4);
    expect(prices.filter((price) => price.startsWith('+99'))).toHaveLength(4);
  });

  it('valeurs d\'exemple : celles de l\'offre (AR27, AR28), jamais un prix du code', () => {
    expect(previewVariables(LINE, 'with_code')).toMatchObject({ prix: 5900, prix_reference: 9900, economie: 4000, total: 15800, prix_par_kit: 7900, nb_kits: 2 });
    expect(previewVariables(LINE, 'no_code')).toMatchObject({ prix: 9900, prix_reference: 19900, economie: 10000, total: 29800, prix_par_kit: 14900 });
    // Une autre offre change l'aperçu.
    expect(previewVariables({ ...LINE, unitPriceWithCodeCents: 6000 }, 'with_code')).toMatchObject({ prix: 6000, total: 15900 });
    // Prénom inconnu : la phrase de repli.
    expect(previewVariables(LINE, 'with_code', { nameKnown: false })).toMatchObject({ prenom: null, ville: null });
  });
});

describe('saisie — l\'aperçu et la conformité réagissent à chaque frappe', () => {
  it('une frappe met à jour l\'aperçu et la conformité ; « Publier » est désactivé avec une erreur', async () => {
    const user = userEvent.setup();
    renderEditor();
    await editorReady();
    expect(screen.getByTestId('upsell-editor-publish')).toBeEnabled();

    await user.type(field('fr', 'titre'), ' !');
    expect(text(previewBody().querySelector('.upsell-title .upsell-swap-off'))).toBe('Un 2e kit pour maman ou ma sœur !');

    const panel = screen.getByTestId('upsell-compliance');
    await waitFor(() => expect(panel).toHaveAttribute('data-blocking', '1'));
    const issue = within(panel).getByText('Pas de point d\'exclamation.').closest('li');
    expect(issue).toHaveAttribute('data-rule', 'C6-exclamation');
    expect(issue).toHaveAttribute('data-level', 'bloquant');
    expect(within(panel).getByText(/1 erreur\(s\) — publication impossible/u)).toBeInTheDocument();

    expect(screen.getByTestId('upsell-editor-publish')).toBeDisabled();
    expect(screen.getByTestId('upsell-editor-publish-reason')).toHaveTextContent('1 erreur(s) à corriger');
    // Le champ fautif porte le message.
    expect(within(screen.getByTestId('upsell-field-fr-titre')).getByTestId('upsell-field-message')).toHaveTextContent('Pas de point d\'exclamation.');

    // Corrigé : la publication redevient possible.
    await user.type(field('fr', 'titre'), '{Backspace}{Backspace}');
    await waitFor(() => expect(panel).toHaveAttribute('data-blocking', '0'));
    expect(screen.getByTestId('upsell-editor-publish')).toBeEnabled();
  });

  it('la conformité affichée est celle de content-lint.ts, règle pour règle', async () => {
    const content: UpsellContent = {
      fr: { ...UPSELL_STARTING_CONTENT.carte_case.fr, titre: 'PROMO : dernière chance, 59 MAD !', assurance: 'Simple.' },
      ar: { titre: 'كيت ثانٍ' },
    };
    api.presentations.get.mockImplementation(async () => detail({ content }));
    renderEditor();
    await editorReady();
    const expected = lintPresentation({ template: 'carte_case', content, style: UPSELL_DEFAULT_STYLE }, { offerHasReference: true });
    expect(expected.length).toBeGreaterThan(5);
    const panel = screen.getByTestId('upsell-compliance');
    await waitFor(() => expect(panel).toHaveAttribute('data-blocking', String(expected.filter((entry) => entry.niveau === 'bloquant').length)));
    const shown = within(panel)
      .getAllByTestId('upsell-compliance-issue')
      .map((node) => node.getAttribute('data-rule'))
      .filter((id) => id !== 'A-UPS-06b');
    expect([...shown].sort()).toEqual(expected.map((entry) => entry.id).sort());
    // L'onglet arabe signale le bloc obligatoire vide.
    expect(screen.getByTestId('upsell-editor-locale-missing-ar')).toBeInTheDocument();
    expect(screen.queryByTestId('upsell-editor-locale-missing-fr')).toBeNull();
  });

  it('insère une variable à la position du curseur du champ actif', async () => {
    const user = userEvent.setup();
    renderEditor();
    await editorReady();
    const box = field('fr', 'assurance');
    await user.click(box);
    box.setSelectionRange(5, 5);
    await user.click(screen.getByTestId('upsell-variable-ville'));
    expect(field('fr', 'assurance').value).toBe('Même {{ville}}colis, même livraison.');
    expect(field('fr', 'assurance').selectionStart).toBe(5 + '{{ville}}'.length);
    expect(document.activeElement).toBe(field('fr', 'assurance'));
    // L'aperçu rend la valeur d'exemple.
    expect(text(previewBody().querySelector('.upsell-sub .upsell-swap-off'))).toBe('Même Casablancacolis, même livraison.');

    expect(insertVariable('abcdef', 2, 4, 'prix')).toEqual({ text: 'ab{{prix}}ef', caret: 10 });
  });

  it('une variable inconnue est une erreur VARIABLES sur son champ', async () => {
    const user = userEvent.setup();
    renderEditor();
    await editorReady();
    await user.click(field('fr', 'titre'));
    await user.paste(' {{remise}}');
    await waitFor(() =>
      expect(within(screen.getByTestId('upsell-field-fr-titre')).getByTestId('upsell-field-message')).toHaveTextContent('La variable {{remise}} n\'existe pas.'),
    );
    expect(screen.getByTestId('upsell-editor-publish')).toBeDisabled();
  });

  it('le compteur compte après remplacement des variables, comme la règle C7', async () => {
    const titre = `${'a'.repeat(50)} {{prix}}`; // 50 + 1 + 7 = 58
    expect(exampleLength(titre, 'fr')).toBe(58);
    expect(exampleLength(titre, 'ar')).toBe(59);
    const long = `${'a'.repeat(54)} {{prix}}`; // 62
    expect(exampleLength(long, 'fr')).toBe(62);
    expect(lintPresentation({ template: 'carte_case', content: { fr: { titre: long } }, style: UPSELL_DEFAULT_STYLE }).some((entry) => entry.id === 'C7-longueur-titre')).toBe(true);

    api.presentations.get.mockImplementation(async () => detail({ content: { ...UPSELL_STARTING_CONTENT.carte_case, fr: { ...UPSELL_STARTING_CONTENT.carte_case.fr, titre: long } } }));
    renderEditor();
    await editorReady();
    expect(within(screen.getByTestId('upsell-field-fr-titre')).getByTestId('upsell-field-count')).toHaveTextContent('62 / 60');
    await waitFor(() => expect(within(screen.getByTestId('upsell-field-fr-titre')).getByTestId('upsell-field-message')).toHaveTextContent('62 caractères ; 60 au plus.'));
  });

  it('langues : onglet arabe en dir="rtl", vue « deux langues » côte à côte, rappel de relecture', async () => {
    const user = userEvent.setup();
    renderEditor();
    await editorReady();
    expect(field('fr', 'titre')).toHaveAttribute('dir', 'ltr');
    await user.click(screen.getByTestId('upsell-editor-locale-ar'));
    expect(field('ar', 'titre')).toHaveAttribute('dir', 'rtl');
    expect(screen.getByText('L\'arabe est à faire relire par une personne native avant la mise en ligne.')).toBeInTheDocument();
    expect(screen.queryByTestId('upsell-field-fr-titre')).toBeNull();

    await user.click(screen.getByTestId('upsell-editor-both'));
    expect(field('fr', 'titre')).toBeInTheDocument();
    expect(field('ar', 'titre')).toBeInTheDocument();

    // Non relu : avertissement, pas un blocage.
    const panel = screen.getByTestId('upsell-compliance');
    expect(within(panel).getByText(/n'a pas été marqué comme relu par une personne native/u).closest('li')).toHaveAttribute('data-level', 'avertissement');
    await user.click(screen.getByTestId('upsell-editor-reviewed'));
    await waitFor(() => expect(within(panel).queryByText(/n'a pas été marqué comme relu/u)).toBeNull());
  });
});

describe('gabarit et style — liste fermée (AR17), rien à précocher (D01)', () => {
  it('quatre gabarits ; changer de gabarit garde les textes et signale les blocs non affichés', async () => {
    const user = userEvent.setup();
    renderEditor();
    await editorReady();
    const group = within(screen.getByTestId('upsell-editor-templates'));
    expect(group.getAllByRole('radio')).toHaveLength(4);
    expect(group.getByRole('radio', { name: /Carte à cocher/u })).toBeChecked();

    await user.click(group.getByRole('radio', { name: /Ligne discrète/u }));
    await waitFor(() => expect(previewBody().querySelector('label.upsell-card--ligne')).not.toBeNull());
    expect(field('fr', 'titre').value).toBe('Un 2e kit pour maman ou ma sœur');
    expect(screen.queryByTestId('upsell-field-fr-assurance')).toBeNull();
    expect(screen.getByTestId('upsell-editor-kept')).toHaveTextContent('Assurance');

    // Retour : le texte conservé est toujours là.
    await user.click(group.getByRole('radio', { name: /Carte à cocher/u }));
    expect(field('fr', 'assurance').value).toBe('Même colis, même livraison.');
  });

  it('style : trois listes fermées, aucun champ de couleur ; un fond autre que l\'ivoire retire la bordure', async () => {
    const user = userEvent.setup();
    api.presentations.get.mockImplementation(async () => detail({ style: { fond: 'ivoire', bordure: 'fine', accent: 'encre' } }));
    renderEditor();
    await editorReady();
    const style = screen.getByTestId('upsell-editor-style');
    expect(style.querySelectorAll('input[type="radio"]')).toHaveLength(4 + 3 + 3);
    expect(style.querySelectorAll('input:not([type="radio"])')).toHaveLength(0);
    expect(document.querySelector('input[type="color"]')).toBeNull();
    expect(previewBody().querySelector('.upsell-card')).toHaveAttribute('data-bordure', 'fine');

    await user.click(within(style).getByRole('radio', { name: 'Sauge pâle' }));
    const card = previewBody().querySelector('.upsell-card');
    expect(card).toHaveAttribute('data-fond', 'sauge_pale');
    expect(card).toHaveAttribute('data-bordure', 'aucune');
    expect(within(style).getByRole('radio', { name: 'Fine' })).toBeDisabled();
    expect(screen.getByTestId('upsell-editor-one-trait')).toHaveTextContent('Fond et bordure ensemble : un seul trait suffit.');
    await waitFor(() => expect(screen.getByTestId('upsell-compliance')).toHaveAttribute('data-blocking', '0'));
  });

  it('aucun réglage ne permet de cocher la case d\'avance (D01)', async () => {
    renderEditor();
    await editorReady();
    for (const file of ['PresentationEditor.tsx', 'PhonePreview.tsx', 'PresentationsList.tsx', 'CompliancePanel.tsx']) {
      const code = readFileSync(resolve(__dirname, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//gu, '')
        .replace(/^\s*\/\/.*$/gmu, '');
      expect(code, file).not.toMatch(/pr[ée]coch|defaultChecked|defaultSelected|preselect|prechecked|checkedByDefault/iu);
    }
    // L'éditeur n'a que deux cases : « deux langues » et « relu » (onglet arabe). Aucune ne touche la carte.
    const content = screen.getByTestId('upsell-editor-content');
    expect(within(content).getAllByRole('checkbox')).toHaveLength(1);
    // La carte de l'aperçu s'ouvre décochée, et ce qui est enregistré ne porte aucun état de case.
    expect(within(previewBody()).getByRole('checkbox')).not.toBeChecked();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Cochée' }));
    await user.type(field('fr', 'titre'), 'x');
    await user.click(screen.getByTestId('upsell-editor-save'));
    await waitFor(() => expect(api.presentations.update).toHaveBeenCalledTimes(1));
    const body = api.presentations.update.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['content', 'expectedUpdatedAt', 'mediaId', 'name', 'style', 'template']);
    // Aucune clé d'état de case : seuls des blocs de texte et les trois choix de style partent.
    const sent = body as { style: Record<string, unknown>; content: Record<string, Record<string, unknown>> };
    expect(Object.keys(sent.style).sort()).toEqual(['accent', 'bordure', 'fond']);
    for (const blocks of Object.values(sent.content)) {
      expect(Object.keys(blocks).every((key) => (UPSELL_BLOCK_KEYS as readonly string[]).includes(key) || key === '_relu')).toBe(true);
    }
  });
});

describe('mesures de l\'éditeur — hauteur A3 et image D9 (CO-15)', () => {
  it('hauteur mesurée sur l\'aperçu réel : quatre cartes à 270 px, signalée au-delà de 76 px', async () => {
    const measureElement = vi.fn(() => 95);
    renderEditor({ measureElement });
    await editorReady();
    const probe = screen.getByTestId('upsell-preview-probe') as HTMLIFrameElement;
    expect(probe.getAttribute('width')).toBe('270');
    expect(probe).toHaveAttribute('aria-hidden', 'true');
    await waitFor(() => expect(frameBody(probe).querySelectorAll('.upsell-card')).toHaveLength(4));
    // La mesure porte sur la racine du vrai gabarit, décoché, en fr et en ar.
    await waitFor(() => expect(measureElement).toHaveBeenCalled());
    const measured = measureElement.mock.calls.map((call) => (call as unknown as [HTMLElement])[0]);
    expect(measured.every((element) => element.classList.contains('upsell-card'))).toBe(true);
    expect(new Set(measured.map((element) => element.closest('[data-locale]')?.getAttribute('data-locale')))).toEqual(new Set(['fr', 'ar']));

    const panel = screen.getByTestId('upsell-compliance');
    const warning = await within(panel).findByText('Hauteur repliée de 95 px ; 76 au plus.');
    expect(warning.closest('li')).toHaveAttribute('data-rule', 'A3-hauteur');
    expect(warning.closest('li')).toHaveAttribute('data-level', 'avertissement');
    expect(screen.getByTestId('upsell-preview-height')).toHaveTextContent('Hauteur repliée : 95 px sur 76');
    expect(screen.getByTestId('upsell-preview-height')).toHaveAttribute('data-over', 'true');
    // Avertissement : la publication reste possible.
    expect(screen.getByTestId('upsell-editor-publish')).toBeEnabled();
  });

  it('dans les limites : 76 px pour carte_case, 88 px pour carte_photo', async () => {
    const view = renderEditor({ measureElement: () => 76 });
    await editorReady();
    await waitFor(() => expect(screen.getByTestId('upsell-preview-height')).toHaveTextContent('Hauteur repliée : 76 px sur 76'));
    expect(screen.getByTestId('upsell-preview-height')).toHaveAttribute('data-over', 'false');
    expect(within(screen.getByTestId('upsell-compliance')).queryByText(/Hauteur repliée de/u)).toBeNull();
    view.unmount();

    api.presentations.get.mockImplementation(async () => detail({ template: 'carte_photo', mediaId: SQUARE.id }));
    renderEditor({ measureElement: () => 88 });
    await editorReady();
    await waitFor(() => expect(screen.getByTestId('upsell-preview-height')).toHaveTextContent('Hauteur repliée : 88 px sur 88'));
    expect(screen.getByTestId('upsell-preview-height')).toHaveAttribute('data-over', 'false');
  });

  it('image : contrôle carrée, 168 px au moins, 40 Ko au plus', () => {
    expect(checkUpsellImage(SQUARE)).toEqual([]);
    expect(checkUpsellImage({ ...SQUARE, width: 168, height: 168, sizeBytes: 40 * 1024 })).toEqual([]);
    expect(checkUpsellImage({ ...SQUARE, width: 300, height: 200 })).toEqual(['Image de 300 × 200 px : elle n\'est pas carrée.']);
    expect(checkUpsellImage({ ...SQUARE, width: 120, height: 120 })).toEqual(['Côté de 120 px ; 168 au moins.']);
    expect(checkUpsellImage({ ...SQUARE, sizeBytes: 40 * 1024 + 1 })).toEqual(['Poids de 41 Ko ; 40 au plus.']);
    expect(checkUpsellImage({ ...SQUARE, width: null, sizeBytes: null })).toHaveLength(2);
  });

  it('carte_photo : image choisie dans la médiathèque existante, servie dans l\'aperçu, contrôlée', async () => {
    const user = userEvent.setup();
    api.presentations.get.mockImplementation(async () => detail({ template: 'carte_photo' }));
    const loadMedia = vi.fn(async (): Promise<UpsellEditorMedia | null> => ({ ...SQUARE, width: 600, height: 400, sizeBytes: 90_000 }));
    renderEditor({ loadMedia });
    await editorReady();
    // Sans image : bloquant, publication refusée.
    const zone = screen.getByTestId('upsell-editor-image');
    expect(within(zone).getByTestId('upsell-editor-image-issue')).toHaveAttribute('data-level', 'bloquant');
    expect(screen.getByTestId('upsell-editor-publish')).toBeDisabled();

    await user.click(screen.getByTestId('upsell-editor-pick-media'));
    expect(screen.getByTestId('media-drawer')).toHaveAttribute('data-kinds', 'image');
    await user.click(screen.getByRole('button', { name: 'Choisir deux-kits' }));
    expect(loadMedia).toHaveBeenCalledWith('med_choisi0001');
    await waitFor(() => expect(previewBody().querySelector('img.upsell-thumb')).toHaveAttribute('src', '/_media/deux-kits.webp'));

    const issue = within(zone).getByTestId('upsell-editor-image-issue');
    expect(issue).toHaveAttribute('data-level', 'avertissement');
    expect(issue).toHaveTextContent('Image de 600 × 400 px : elle n\'est pas carrée.');
    expect(issue).toHaveTextContent('Poids de 88 Ko ; 40 au plus.');
    expect(issue).toHaveTextContent('Image carrée, 168 px au moins, 40 Ko au plus.');
    expect(within(screen.getByTestId('upsell-compliance')).getAllByTestId('upsell-compliance-issue').some((node) => node.getAttribute('data-rule') === 'D9-image')).toBe(true);
    expect(screen.getByTestId('upsell-editor-publish')).toBeEnabled();
  });

  it('image supprimée de la médiathèque : « Image introuvable », erreur bloquante', async () => {
    api.presentations.get.mockImplementation(async () => detail({ template: 'carte_photo', mediaId: 'med_disparu0001' }));
    renderEditor({ loadMedia: async () => null });
    await editorReady();
    const issue = await screen.findByTestId('upsell-editor-image-issue');
    expect(issue).toHaveAttribute('data-level', 'bloquant');
    expect(issue).toHaveTextContent('Image introuvable');
    expect(screen.getByTestId('upsell-editor-publish')).toBeDisabled();
  });

  it('les autres gabarits n\'ont pas de zone image', async () => {
    renderEditor();
    await editorReady();
    expect(screen.queryByTestId('upsell-editor-image')).toBeNull();
  });
});

describe('enregistrement', () => {
  it('automatique après la dernière frappe, avec la version lue', async () => {
    const user = userEvent.setup();
    renderEditor({ autosaveDelayMs: 30 });
    await editorReady();
    await user.type(field('fr', 'assurance'), ' Merci.');
    expect(screen.getByTestId('upsell-editor-save-state')).toHaveTextContent('Modifications non enregistrées');
    await waitFor(() => expect(api.presentations.update).toHaveBeenCalled());
    const [id, body] = api.presentations.update.mock.calls.at(-1) as [string, { content: UpsellContent; expectedUpdatedAt: string; style: UpsellStyle }];
    expect(id).toBe('upr_mamanousoeur0001');
    expect(body.content.fr?.assurance).toBe('Même colis, même livraison. Merci.');
    expect(body.expectedUpdatedAt).toBe('2026-12-10T10:00:00.000Z');
    await waitFor(() => expect(screen.getByTestId('upsell-editor-save-state')).toHaveTextContent(/^Enregistré à \d{2}:\d{2}$/u));
  });

  it('modifiée ailleurs (409) : rien n\'est écrasé, deux choix ; « Garder la mienne » renvoie avec la version fraîche', async () => {
    const user = userEvent.setup();
    api.presentations.update.mockRejectedValueOnce(new UpsellApiError('upsell_stale_version', 409, 'périmé'));
    renderEditor();
    await editorReady();
    await user.type(field('fr', 'assurance'), ' Merci.');
    await user.click(screen.getByTestId('upsell-editor-save'));
    const state = screen.getByTestId('upsell-editor-save-state');
    await waitFor(() => expect(state).toHaveAttribute('data-state', 'stale'));
    expect(state).toHaveTextContent('Cet objet a été modifié ailleurs.');
    // La saisie est gardée à l'écran et en copie locale.
    expect(field('fr', 'assurance').value).toBe('Même colis, même livraison. Merci.');
    expect(window.localStorage.getItem('upsell.presentation.upr_mamanousoeur0001')).toContain('Merci.');

    api.presentations.get.mockImplementation(async () => detail({ updatedAt: '2026-12-10T11:11:11.000Z' }));
    await user.click(screen.getByTestId('upsell-editor-keep-mine'));
    await waitFor(() => expect(api.presentations.update).toHaveBeenCalledTimes(2));
    expect((api.presentations.update.mock.calls[1]?.[1] as { expectedUpdatedAt: string }).expectedUpdatedAt).toBe('2026-12-10T11:11:11.000Z');
    await waitFor(() => expect(state).toHaveAttribute('data-state', 'saved'));
    expect(window.localStorage.getItem('upsell.presentation.upr_mamanousoeur0001')).toBeNull();
  });

  it('échec : « Non enregistré », la saisie reste, bouton « Réessayer »', async () => {
    const user = userEvent.setup();
    api.presentations.update.mockRejectedValueOnce(new UpsellApiError('network_error', 0, 'hors ligne'));
    renderEditor();
    await editorReady();
    await user.type(field('fr', 'assurance'), ' Merci.');
    await user.click(screen.getByTestId('upsell-editor-save'));
    const state = screen.getByTestId('upsell-editor-save-state');
    await waitFor(() => expect(state).toHaveAttribute('data-state', 'failed'));
    expect(state).toHaveTextContent('Non enregistré. Nouvel essai dans 10 s.');
    await user.click(within(state).getByRole('button', { name: 'Réessayer' }));
    await waitFor(() => expect(state).toHaveAttribute('data-state', 'saved'));
  });
});

describe('copie locale et accessibilité', () => {
  it('une copie locale n\'est reprise que si la présentation n\'a pas changé depuis', async () => {
    const mine = { name: 'Maman ou sœur', template: 'carte_case', content: { ...UPSELL_STARTING_CONTENT.carte_case, fr: { ...UPSELL_STARTING_CONTENT.carte_case.fr, titre: 'Ma saisie perdue' } }, style: UPSELL_DEFAULT_STYLE, mediaId: null };
    window.localStorage.setItem('upsell.presentation.upr_mamanousoeur0001', JSON.stringify({ base: '2026-12-10T10:00:00.000Z', draft: mine }));
    const first = renderEditor();
    await editorReady();
    expect(field('fr', 'titre').value).toBe('Ma saisie perdue');
    expect(screen.getByTestId('upsell-editor-save-state')).toHaveTextContent('Modifications non enregistrées');
    first.unmount();

    // Modifiée ailleurs entre-temps : la copie ancienne ne l'écrase pas.
    api.presentations.get.mockImplementation(async () => detail({ updatedAt: '2026-12-10T12:00:00.000Z' }));
    renderEditor();
    await editorReady();
    expect(field('fr', 'titre').value).toBe('Un 2e kit pour maman ou ma sœur');
    expect(api.presentations.update).not.toHaveBeenCalled();
  });

  it('aucune violation axe sur l\'éditeur (hors contenu des cadres)', async () => {
    const { container } = renderEditor();
    await editorReady();
    // jsdom ne sait pas interroger un cadre : son contenu est couvert par les tests des gabarits.
    await expectNoAxeViolations(container, { iframes: false });
  });
});

describe('publication — droit publish, confirmation, le serveur décide', () => {
  it('demande une confirmation qui liste les avertissements, puis publie avec la version lue', async () => {
    const user = userEvent.setup();
    const { onPublished } = renderEditor();
    await editorReady();
    await user.click(screen.getByTestId('upsell-editor-publish'));
    expect(api.presentations.publish).not.toHaveBeenCalled();
    const confirm = screen.getByTestId('upsell-confirm');
    expect(confirm).toHaveTextContent('Publier Maman ou sœur v1 ? Une fois publiée, elle ne se modifie plus.');
    expect(within(confirm).getByTestId('upsell-publish-warnings')).toHaveTextContent('A-UPS-06b');

    await user.click(within(confirm).getByTestId('upsell-confirm-ok'));
    await waitFor(() => expect(api.presentations.publish).toHaveBeenCalledWith('upr_mamanousoeur0001', { expectedUpdatedAt: '2026-12-10T10:00:00.000Z' }));
    await waitFor(() => expect(screen.getByTestId('upsell-editor-status')).toHaveTextContent('Publiée'));
    expect(onPublished).toHaveBeenCalledTimes(1);
    // Publiée : figée.
    expect(field('fr', 'titre')).toHaveAttribute('readonly');
    expect(screen.queryByTestId('upsell-editor-publish')).toBeNull();
    expect(screen.getByTestId('upsell-editor-frozen')).toHaveTextContent('Une présentation publiée ne se modifie pas. Créez une nouvelle version.');
  });

  it('une saisie non enregistrée part avant la publication', async () => {
    const user = userEvent.setup();
    renderEditor();
    await editorReady();
    await user.type(field('fr', 'assurance'), ' Merci.');
    await user.click(screen.getByTestId('upsell-editor-publish'));
    await user.click(screen.getByTestId('upsell-confirm-ok'));
    await waitFor(() => expect(api.presentations.publish).toHaveBeenCalledTimes(1));
    expect(api.presentations.update).toHaveBeenCalledTimes(1);
    expect(api.presentations.update.mock.invocationCallOrder[0]).toBeLessThan(api.presentations.publish.mock.invocationCallOrder[0] ?? 0);
    // La publication porte la version rendue par l'enregistrement.
    expect(api.presentations.publish).toHaveBeenCalledWith('upr_mamanousoeur0001', { expectedUpdatedAt: '2026-12-10T10:05:00.000Z' });
  });

  it('sans le droit publish : bouton désactivé, raison dite, aucun appel', async () => {
    const user = userEvent.setup();
    renderEditor({ rights: EDITOR_ROLE });
    await editorReady();
    const button = screen.getByTestId('upsell-editor-publish');
    expect(button).toBeDisabled();
    expect(screen.getByTestId('upsell-editor-publish-reason')).toHaveTextContent('Votre rôle ne permet pas cette action.');
    await user.click(button);
    fireEvent.keyDown(field('fr', 'titre'), { key: 'Enter', ctrlKey: true });
    expect(screen.queryByTestId('upsell-confirm')).toBeNull();
    expect(api.presentations.publish).not.toHaveBeenCalled();
    // Un editor peut écrire.
    expect(field('fr', 'titre')).not.toHaveAttribute('readonly');
  });

  it('refus du serveur (422) : ses contrôles s\'affichent dans le même panneau, rien n\'est publié', async () => {
    const user = userEvent.setup();
    api.presentations.publish.mockRejectedValueOnce(
      new UpsellApiError('upsell_content_lint_failed', 422, 'refusé', {
        issues: [{ id: 'D1-style', niveau: 'bloquant', bloc: 'style', langue: null, message: 'Style hors de la charte. Fond, bordure et accent sont requis.' }],
        blocking: 1,
      }),
    );
    renderEditor();
    await editorReady();
    await user.click(screen.getByTestId('upsell-editor-publish'));
    await user.click(screen.getByTestId('upsell-confirm-ok'));
    const panel = screen.getByTestId('upsell-compliance');
    await within(panel).findByText('Style hors de la charte. Fond, bordure et accent sont requis.');
    expect(within(panel).getByTestId('upsell-compliance-server')).toBeInTheDocument();
    expect(screen.getByTestId('upsell-editor-status')).toHaveTextContent('Brouillon');
    expect(screen.getByTestId('upsell-editor-publish')).toBeDisabled();
  });

  it('Ctrl+Entrée ouvre la confirmation ; Ctrl+S enregistre', async () => {
    const user = userEvent.setup();
    renderEditor();
    await editorReady();
    await user.type(field('fr', 'assurance'), ' Merci.');
    fireEvent.keyDown(field('fr', 'assurance'), { key: 's', ctrlKey: true });
    await waitFor(() => expect(api.presentations.update).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(field('fr', 'assurance'), { key: 'Enter', metaKey: true });
    expect(screen.getByTestId('upsell-confirm')).toBeInTheDocument();
  });
});

describe('versions — une publiée est figée', () => {
  const published = () => detail({ status: 'published', version: 2, publishedAt: '2026-12-10T10:06:00.000Z' }, { served: true, servedBy: [{ experimentId: 'uex_premiertest00001', key: 'premier-test', name: 'Premier test duo', status: 'running', armKey: 'a' }] });

  it('lecture seule ; « Créer la version 3 » crée un brouillon version + 1 et l\'ouvre', async () => {
    const user = userEvent.setup();
    api.presentations.get.mockImplementation(async () => published());
    const { onNavigate } = renderEditor();
    await editorReady();
    expect(field('fr', 'titre')).toHaveAttribute('readonly');
    await user.type(field('fr', 'titre'), 'x');
    expect(field('fr', 'titre').value).toBe('Un 2e kit pour maman ou ma sœur');
    expect(screen.queryByTestId('upsell-editor-save')).toBeNull();
    expect(screen.getByTestId('upsell-editor-frozen')).toHaveTextContent('L\'expérience en cours continue de servir la v2.');
    expect(screen.getByText('Premier test duo')).toHaveAttribute('href', '/admin/upsell/experiments/uex_premiertest00001');

    await user.click(screen.getByRole('button', { name: 'Créer la version 3' }));
    await waitFor(() => expect(api.presentations.create).toHaveBeenCalledWith({ duplicateFrom: 'upr_mamanousoeur0001', asNewVersion: true }));
    await waitFor(() => expect(onNavigate).toHaveBeenCalledWith('upr_nouvelle00000001'));
    expect(api.presentations.update).not.toHaveBeenCalled();
  });

  it('« Dupliquer en variante » demande un nom et crée une variante', async () => {
    const user = userEvent.setup();
    api.presentations.get.mockImplementation(async () => published());
    const { onNavigate } = renderEditor();
    await editorReady();
    await user.click(screen.getByTestId('upsell-editor-variant'));
    const name = screen.getByTestId('upsell-variant-name') as HTMLInputElement;
    expect(name.value).toBe('Maman ou sœur — variante');
    await user.clear(name);
    await user.type(name, 'Pour vous ou pour offrir');
    await user.click(screen.getByTestId('upsell-confirm-ok'));
    await waitFor(() => expect(api.presentations.create).toHaveBeenCalledWith({ duplicateFrom: 'upr_mamanousoeur0001', name: 'Pour vous ou pour offrir', offerId: undefined }));
    await waitFor(() => expect(onNavigate).toHaveBeenCalledWith('upr_nouvelle00000001'));
  });

  it('variante : bandeau, blocs modifiés marqués, original montré', async () => {
    const user = userEvent.setup();
    const sourceRow = presentation({ id: 'upr_source0000000001', version: 2, status: 'published' });
    api.presentations.get.mockImplementation(async (id: string) =>
      id === sourceRow.id ? { ...detail(), presentation: sourceRow } : detail({ name: 'Variante C', sourcePresentationId: sourceRow.id }),
    );
    renderEditor();
    await editorReady();
    expect(await screen.findByTestId('upsell-editor-variant-banner')).toHaveTextContent('Variante de Maman ou sœur v2. Les blocs modifiés sont marqués.');
    expect(screen.queryByTestId('upsell-field-changed')).toBeNull();
    await user.clear(field('fr', 'titre'));
    await user.type(field('fr', 'titre'), 'Un 2e kit, pour vous ou pour offrir');
    const changed = screen.getByTestId('upsell-field-fr-titre');
    expect(within(changed).getByTestId('upsell-field-changed')).toBeInTheDocument();
    expect(changed).toHaveTextContent('Original : Un 2e kit pour maman ou ma sœur');
  });

  it('sans le droit write : tout est en lecture seule, aucun geste d\'écriture', async () => {
    renderEditor({ rights: { write: false, publish: false, delete: false } });
    await editorReady();
    expect(field('fr', 'titre')).toHaveAttribute('readonly');
    expect(screen.queryByTestId('upsell-editor-variant')).toBeNull();
    expect(screen.queryByTestId('upsell-editor-save')).toBeNull();
    expect(screen.queryByTestId('upsell-editor-delete')).toBeNull();
    expect(screen.getByTestId('upsell-editor-publish')).toBeDisabled();
  });
});

describe('PhonePreview seul', () => {
  it('contenu incomplet : dit pourquoi le site n\'afficherait rien, sans lever', async () => {
    render(
      <PhonePreview
        presentation={{ template: 'carte_case', content: { fr: { titre: 'Seul' } }, style: UPSELL_DEFAULT_STYLE, media: null }}
        offerLine={LINE}
        measureElement={() => 0}
      />,
    );
    await waitFor(() => expect(within(previewBody()).getByTestId('upsell-preview-missing')).toHaveTextContent(/Carte non affichée sur le site : il manque en Français : Prix, Assurance/u));
    expect(screen.getByTestId('upsell-preview-height')).toHaveTextContent('Hauteur repliée : mesure en cours');
  });
});

describe('liste des présentations', () => {
  const v1 = presentation({ id: 'upr_mamanv1000000001', version: 1, status: 'published' });
  const v2 = presentation({ id: 'upr_mamanv2000000001', version: 2, status: 'draft', sourcePresentationId: v1.id });
  const broken = presentation({
    id: 'upr_cassee0000000001',
    name: 'Pour offrir',
    content: { fr: { ...UPSELL_STARTING_CONTENT.carte_case.fr, titre: 'Offrez-le !' } },
  });

  beforeEach(() => {
    window.history.replaceState(null, '', '/admin/upsell/presentations');
    api.presentations.list.mockResolvedValue({ items: [v1, v2, broken], total: 3 });
    api.presentations.get.mockImplementation(async (id: string) =>
      id === v1.id
        ? { ...detail(), presentation: v1, served: true, servedBy: [{ experimentId: 'uex_premiertest00001', key: 'premier-test', name: 'Premier test duo', status: 'running', armKey: 'a' }] }
        : detail({ id }),
    );
  });

  it('regroupe les versions, exécute content-lint à l\'affichage, montre où la présentation sert', async () => {
    const user = userEvent.setup();
    render(<PresentationsList rights={ALL} onOpen={vi.fn()} />);
    const rows = await screen.findAllByTestId('upsell-presentations-row');
    expect(rows.map((row) => row.getAttribute('data-id'))).toEqual([v2.id, broken.id]);
    const [latest, second] = rows as [HTMLElement, HTMLElement];
    expect(within(latest).getByText('Maman ou sœur · v2')).toHaveAttribute('href', `/admin/upsell/presentations/${v2.id}`);
    expect(within(latest).getByText('Duo maman')).toHaveAttribute('href', `/admin/upsell/offers/${OFFER.id}`);
    expect(within(latest).getByTestId('upsell-presentations-lint')).toHaveTextContent('✓ Conforme');
    expect(within(second).getByTestId('upsell-presentations-lint')).toHaveTextContent(/✕ \d+ erreur\(s\)/u);
    expect(within(second).getByTestId('upsell-presentations-locale-ar')).toHaveAttribute('data-missing', 'true');
    expect(within(latest).getByTestId('upsell-presentations-locale-ar')).toHaveAttribute('data-missing', 'false');
    // Vignette : le vrai gabarit, dans son cadre.
    const thumb = within(latest).getByTestId('upsell-preview-thumbnail').querySelector('iframe') as HTMLIFrameElement;
    await waitFor(() => expect(frameBody(thumb).querySelector('label.upsell-card--case')).not.toBeNull());

    await user.click(within(latest).getByTestId('upsell-presentations-versions'));
    const all = screen.getAllByTestId('upsell-presentations-row');
    expect(all.map((row) => row.getAttribute('data-id'))).toEqual([v2.id, v1.id, broken.id]);
    const earlier = all[1] as HTMLElement;
    expect(await within(earlier).findByText(/Premier test duo/u)).toHaveAttribute('href', '/admin/upsell/experiments/uex_premiertest00001');
    expect(within(earlier).getByRole('button', { name: 'Créer la version 2' })).toBeInTheDocument();
    expect(within(earlier).queryByTestId('upsell-presentations-delete')).toBeNull();
  });

  it('filtres dans l\'URL ; filtre sans résultat', async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, '', '/admin/upsell/presentations?status=draft');
    render(<PresentationsList rights={ALL} onOpen={vi.fn()} />);
    await screen.findAllByTestId('upsell-presentations-row');
    expect(api.presentations.list).toHaveBeenLastCalledWith({ offer: undefined, status: 'draft' });
    await user.selectOptions(screen.getByTestId('upsell-presentations-filter-template'), 'bascule_duo');
    expect(window.location.search).toBe('?status=draft&template=bascule_duo');
    expect(screen.getByTestId('upsell-presentations-empty-filter')).toHaveTextContent('Aucune présentation ne correspond.');
  });

  it('aucune présentation : les quatre gabarits ; un clic crée un brouillon conforme et l\'ouvre', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    api.presentations.list.mockResolvedValue({ items: [], total: 0 });
    render(<PresentationsList rights={ALL} onOpen={onOpen} />);
    const empty = await screen.findByTestId('upsell-presentations-empty');
    expect(empty).toHaveTextContent('Aucune présentation. Choisissez un gabarit pour composer la première.');
    await user.click(within(empty).getByTestId('upsell-presentations-create-carte_case'));
    await waitFor(() => expect(api.presentations.create).toHaveBeenCalledTimes(1));
    const body = api.presentations.create.mock.calls[0]?.[0] as { offerId: string; template: UpsellTemplate; content: UpsellContent; style: UpsellStyle };
    expect(body).toMatchObject({ offerId: OFFER.id, template: 'carte_case', style: UPSELL_DEFAULT_STYLE });
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith('upr_nouvelle00000001'));
    // Les textes de départ de chaque gabarit ne portent aucun bloquant.
    for (const template of ['carte_case', 'carte_photo', 'bascule_duo', 'ligne_discrete'] as const) {
      const blocking = lintPresentation({ template, content: UPSELL_STARTING_CONTENT[template], style: UPSELL_DEFAULT_STYLE }).filter((entry) => entry.niveau === 'bloquant');
      expect(blocking, template).toEqual([]);
    }
  });

  it('aucune offre : renvoie vers les offres ; chargement échoué : « Réessayer »', async () => {
    const user = userEvent.setup();
    api.offers.list.mockResolvedValueOnce({ items: [], total: 0 });
    api.presentations.list.mockResolvedValueOnce({ items: [], total: 0 });
    const first = render(<PresentationsList rights={ALL} onOpen={vi.fn()} />);
    expect(await screen.findByTestId('upsell-presentations-empty-offers')).toHaveTextContent('Créez d\'abord une offre : une présentation montre une offre.');
    first.unmount();

    api.presentations.list.mockRejectedValueOnce(new UpsellApiError('network_error', 0, 'hors ligne'));
    render(<PresentationsList rights={ALL} onOpen={vi.fn()} />);
    const error = await screen.findByTestId('upsell-presentations-load-error');
    expect(error).toHaveTextContent('La liste n\'a pas pu être chargée.');
    await user.click(within(error).getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findAllByTestId('upsell-presentations-row')).toHaveLength(2);
  });

  it('supprimer un brouillon et archiver demandent une confirmation ; présentation servie : le refus dit par qui', async () => {
    const user = userEvent.setup();
    render(<PresentationsList rights={ALL} onOpen={vi.fn()} />);
    const rows = await screen.findAllByTestId('upsell-presentations-row');
    const [latest] = rows as [HTMLElement];
    await user.click(within(latest).getByTestId('upsell-presentations-delete'));
    expect(api.presentations.remove).not.toHaveBeenCalled();
    expect(screen.getByTestId('upsell-confirm')).toHaveTextContent('Supprimer le brouillon Maman ou sœur ? Cette action est définitive.');
    await user.click(screen.getByTestId('upsell-confirm-ok'));
    await waitFor(() => expect(api.presentations.remove).toHaveBeenCalledWith(v2.id));

    api.presentations.update.mockRejectedValueOnce(
      new UpsellApiError('upsell_presentation_in_use', 409, 'servie', { servedBy: [{ experimentId: 'uex_1', key: 'k', name: 'Premier test duo', status: 'running', armKey: 'b' }] }),
    );
    const again = (await screen.findAllByTestId('upsell-presentations-row'))[0] as HTMLElement;
    await user.click(within(again).getByTestId('upsell-presentations-archive'));
    expect(screen.getByTestId('upsell-confirm')).toHaveTextContent('Archiver Maman ou sœur v2 ? Elle ne pourra plus être choisie comme bras.');
    await user.click(screen.getByTestId('upsell-confirm-ok'));
    expect(await screen.findByTestId('upsell-presentations-error')).toHaveTextContent(
      'Cette présentation est servie par le bras b de Premier test duo. Arrêtez ou mettez en pause ce bras d\'abord.',
    );
  });

  it('rôle sans écriture : ni création, ni duplication, ni suppression', async () => {
    render(<PresentationsList rights={{ write: false, publish: false, delete: false }} onOpen={vi.fn()} />);
    const rows = await screen.findAllByTestId('upsell-presentations-row');
    expect(screen.queryByTestId('upsell-presentations-new')).toBeNull();
    for (const row of rows) {
      expect(within(row).getByTestId('upsell-presentations-open')).toBeInTheDocument();
      expect(within(row).queryByTestId('upsell-presentations-variant')).toBeNull();
      expect(within(row).queryByTestId('upsell-presentations-archive')).toBeNull();
      expect(within(row).queryByTestId('upsell-presentations-delete')).toBeNull();
    }
  });
});
