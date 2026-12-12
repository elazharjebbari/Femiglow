/**
 * UPS-037 — UpsellSlot, hook simulé, gabarits réels.
 * docs/upsell-duo/04-experience-cliente/{composants,accessibilite,etats-ecran}.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useWizardStore } from '@/lib/checkout/state/wizard-store';
import { getUpsellSession, resetUpsellSession } from '@/lib/upsell/client';
import type { UpsellPresentation, UpsellTemplate, UpsellVariables } from '@/lib/upsell/contracts';
import { expectNoAxeViolations } from '@/test/axe';

import { UpsellSlot } from './UpsellSlot';
import type { UpsellView } from './use-upsell';

const useUpsellMock = vi.fn<(placement: string, options?: { open?: boolean }) => UpsellView>();
vi.mock('./use-upsell', () => ({
  useUpsell: (placement: string, options?: { open?: boolean }) => useUpsellMock(placement, options),
}));

// Un gabarit qui lève à la demande, pour la barrière d'erreur.
const boom = { enabled: false };
vi.mock('./templates/LigneDiscrete', async (original) => {
  const actual = await original<typeof import('./templates/LigneDiscrete')>();
  return {
    LigneDiscrete: (props: Parameters<typeof actual.LigneDiscrete>[0]) => {
      if (boom.enabled) throw new Error('gabarit cassé');
      return actual.LigneDiscrete(props);
    },
  };
});

const LEAD = 'cl_exemple0000000000002';
const ARM = 'uar_brasa000000000000001';

const CONTENT: UpsellPresentation['content'] = {
  fr: {
    titre: 'Un 2e kit pour maman ou ma sœur',
    prix: '+{{prix}}',
    prix_reference: 'au lieu de {{prix_reference}}',
    assurance: 'Même colis, même livraison.',
    titre_coche: '2e kit ajouté · vous économisez {{economie}}',
    detail_coche: '{{nb_kits}} kits · {{total}} + livraison',
    option_legende: 'Nombre de kits',
    option_un: '1 kit',
    option_un_detail: 'Ma commande',
    option_deux: '2 kits',
    option_deux_detail: '{{prix_par_kit}} le kit',
  },
  ar: {
    titre: 'كيت ثانٍ لوالدتكِ أو لأختكِ',
    prix: '+{{prix}}',
    prix_reference: 'بدل {{prix_reference}}',
    assurance: 'في نفس الطلب، بنفس التوصيل.',
    titre_coche: 'أُضيف الكيت الثاني · وفّرتِ {{economie}}',
    detail_coche: 'كيتان · {{total}} + التوصيل',
  },
};

function presentation(template: string = 'carte_case', over: Partial<UpsellPresentation> = {}): UpsellPresentation {
  return {
    presentationId: 'upr_cartecase00000000001',
    offerId: 'uof_duomaman000000000001',
    template: template as UpsellTemplate,
    placement: 'step2_inline',
    content: CONTENT,
    style: { fond: 'ivoire', bordure: 'fine', accent: 'sauge_profond' },
    media: null,
    ...over,
  };
}

/** Cas « avec code » du référentiel. */
const VARIABLES: UpsellVariables = {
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

type Shown = Extract<UpsellView, { status: 'ready' | 'unavailable' }>;
const toggle = vi.fn();
const viewRef = vi.fn();

function view(over: Partial<Shown> = {}): Shown {
  return {
    status: 'ready',
    presentation: presentation(),
    selected: false,
    sync: 'idle',
    variables: VARIABLES,
    priceCase: 'with_code',
    exposed: false,
    announcement: '',
    toggle,
    viewRef,
    meta: {
      experimentId: 'uex_duolancement00000001',
      armId: ARM,
      offerId: 'uof_duomaman000000000001',
      presentationId: 'upr_cartecase00000000001',
    },
    ...over,
  };
}

const text = (node: Element | null) => (node?.textContent ?? '').replace(/\s+/gu, ' ').trim();
const root = () => screen.getByTestId('wizard-upsell');

function setLanguage(language: 'fr' | 'ar' | 'en') {
  const store = useWizardStore.getState();
  store.reset();
  store.setFormContext({ formId: 'wizard_kit', formMode: 'wizard_embed', variantKey: 'A', source: 'wizard_kit', language });
  store.setLeadId(LEAD);
}

beforeEach(() => {
  boom.enabled = false;
  toggle.mockReset();
  viewRef.mockReset();
  useUpsellMock.mockReset();
  useUpsellMock.mockReturnValue(view());
  resetUpsellSession();
  setLanguage('fr');
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('rien à montrer', () => {
  it('status off : rend null — aucun nœud, aucune classe', () => {
    useUpsellMock.mockReturnValue({ status: 'off' });
    const { container } = render(<UpsellSlot placement="step2_inline" open />);
    expect(container.innerHTML).toBe('');
    expect(container.childNodes).toHaveLength(0);
    expect(document.querySelector('[class*="upsell"]')).toBeNull();
    expect(document.querySelector('[aria-live]')).toBeNull();
  });

  it("gabarit inconnu (présentation plus récente que le code) : rien, journal upsell.template_unknown, rien n'est composé", () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    useUpsellMock.mockReturnValue(view({ presentation: presentation('carte_holographique') }));
    const { container } = render(<UpsellSlot placement="step2_inline" open />);
    expect(container.innerHTML).toBe('');
    expect(error.mock.calls.map((call) => call[0])).toContain('upsell.template_unknown');
    expect(getUpsellSession().blocked).toBe('upsell.template_unknown');
  });

  it('bloc obligatoire vide pour la langue : rien, journal upsell.content_missing', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    useUpsellMock.mockReturnValue(view({ presentation: presentation('carte_case', { content: { fr: { titre: 'Un 2e kit' } } }) }));
    const { container } = render(<UpsellSlot placement="step2_inline" open />);
    expect(container.innerHTML).toBe('');
    expect(error.mock.calls.map((call) => call[0])).toContain('upsell.content_missing');
    expect(getUpsellSession().blocked).toBe('upsell.content_missing');
  });
});

describe('carte affichée', () => {
  it('attributs de la racine : testid, état, enregistrement, gabarit, bras, vue, cas de prix', () => {
    useUpsellMock.mockReturnValue(view({ sync: 'pending', exposed: true }));
    render(<UpsellSlot placement="step2_inline" open />);
    const node = root();
    expect(node).toHaveAttribute('data-upsell-state', 'idle');
    expect(node).toHaveAttribute('data-upsell-sync', 'pending');
    expect(node).toHaveAttribute('data-template', 'carte_case');
    expect(node).toHaveAttribute('data-arm', ARM);
    expect(node).toHaveAttribute('data-upsell-viewed', 'true');
    expect(node).toHaveAttribute('data-upsell-price', 'with_code');
    expect(node).not.toHaveAttribute('inert');
    expect(node).not.toHaveAttribute('aria-hidden');
    expect(useUpsellMock).toHaveBeenCalledWith('step2_inline', { open: true });
  });

  it.each(['idle', 'pending', 'ok', 'failed'] as const)('data-upsell-sync = %s', (sync) => {
    useUpsellMock.mockReturnValue(view({ sync }));
    render(<UpsellSlot placement="step2_inline" open />);
    expect(root()).toHaveAttribute('data-upsell-sync', sync);
  });

  it('cochée : data-upsell-state=selected, case cochée ; pas encore vue : data-upsell-viewed=false', () => {
    useUpsellMock.mockReturnValue(view({ selected: true }));
    render(<UpsellSlot placement="step2_inline" open />);
    expect(root()).toHaveAttribute('data-upsell-state', 'selected');
    expect(root()).toHaveAttribute('data-upsell-viewed', 'false');
    expect(screen.getByRole('checkbox')).toBeChecked();
  });

  it('jamais cochée d\'avance : la case suit `selected`, faux au départ (D01)', () => {
    render(<UpsellSlot placement="step2_inline" open />);
    expect(screen.getByRole('checkbox')).not.toBeChecked();
  });

  it('contenu résolu : textes de la présentation, montants par UpsellPrice avec la devise du formulaire', () => {
    render(<UpsellSlot placement="step2_inline" open />);
    const card = root().querySelector('.upsell-card')!;
    expect(text(card.querySelector('.upsell-swap-off'))).toBe('Un 2e kit pour maman ou ma sœur');
    // « + » dans le même <bdi> que le nombre et la devise.
    const offer = card.querySelector('.upsell-offer bdi[dir="ltr"]')!;
    expect(text(offer)).toBe('+59 MAD');
    expect(offer).toHaveAttribute('data-size', 'offer');
    // Prix de référence : barré, ses mots lus seulement.
    const struck = card.querySelector('s')!;
    expect(text(struck.querySelector('.sr-only'))).toBe('au lieu de');
    expect(text(struck.querySelector('bdi'))).toBe('99 MAD');
    expect(text(card)).toContain('2e kit ajouté · vous économisez 40 MAD');
    expect(text(card)).toContain('2 kits · 158 MAD + livraison');
    // Le nombre de kits est une valeur isolée, pas un texte du code.
    expect([...card.querySelectorAll('bdi:not([dir])')].map((node) => node.textContent)).toContain('2');
  });

  it('sans code promo : +99, référence 199 (AR28)', () => {
    useUpsellMock.mockReturnValue(
      view({
        priceCase: 'no_code',
        variables: { ...VARIABLES, prix: 9900, prix_reference: 19900, economie: 10000, total: 29800, prix_par_kit: 14900 },
      }),
    );
    render(<UpsellSlot placement="step2_inline" open />);
    expect(root()).toHaveAttribute('data-upsell-price', 'no_code');
    expect(text(root().querySelector('.upsell-offer'))).toBe('+99 MAD');
    expect(text(root().querySelector('s bdi'))).toBe('199 MAD');
    expect(text(root())).toContain('vous économisez 100 MAD');
    expect(text(root())).toContain('2 kits · 298 MAD + livraison');
  });

  it('pas de prix de référence pour le cas en cours : rien de barré', () => {
    useUpsellMock.mockReturnValue(view({ variables: { ...VARIABLES, prix_reference: null, economie: null } }));
    render(<UpsellSlot placement="step2_inline" open />);
    expect(root().querySelector('s')).toBeNull();
    // La proposition qui portait l'économie tombe, pas la phrase.
    expect(text(root())).toContain('2e kit ajouté');
    expect(text(root())).not.toContain('économisez');
  });

  it('arabe : textes arabes, devise « درهم », montants de gauche à droite', () => {
    setLanguage('ar');
    render(<UpsellSlot placement="step2_inline" open />);
    expect(text(root().querySelector('.upsell-offer bdi[dir="ltr"]'))).toBe('+59 درهم');
    expect(text(root())).toContain('كيت ثانٍ لوالدتكِ أو لأختكِ');
    expect(text(root().querySelector('s .sr-only'))).toBe('بدل');
    expect(text(root())).not.toContain('MAD');
  });

  it('anglais : le contenu français est affiché (périmètre v1)', () => {
    setLanguage('en');
    render(<UpsellSlot placement="step2_inline" open />);
    expect(text(root())).toContain('Un 2e kit pour maman ou ma sœur');
  });

  it.each([
    ['carte_case', '.upsell-card--case'],
    ['carte_photo', '.upsell-card'],
    ['ligne_discrete', '[class*="upsell"]'],
  ] as const)('gabarit %s : rendu par la table, case native', (template, selector) => {
    useUpsellMock.mockReturnValue(view({ presentation: presentation(template) }));
    render(<UpsellSlot placement="step2_inline" open />);
    expect(root()).toHaveAttribute('data-template', template);
    expect(root().querySelector(selector)).not.toBeNull();
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  });

  it('gabarit bascule_duo : deux radios, « 1 kit » au départ', () => {
    useUpsellMock.mockReturnValue(view({ presentation: presentation('bascule_duo') }));
    render(<UpsellSlot placement="step2_inline" open />);
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(2);
    expect(radios[0]).toBeChecked();
    expect(radios[1]).not.toBeChecked();
    expect(text(root())).toContain('79 MAD le kit');
  });

  it('un appui appelle toggle avec le nouvel état ; viewRef est posée sur la carte', async () => {
    const user = userEvent.setup();
    render(<UpsellSlot placement="step2_inline" open />);
    await user.click(screen.getByRole('checkbox'));
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(toggle).toHaveBeenCalledWith(true);
    expect(viewRef).toHaveBeenCalledWith(root().querySelector('.upsell-card'));
  });

  it("pendant l'envoi (disabled) : case désactivée, aucun appui pris", async () => {
    const user = userEvent.setup();
    render(<UpsellSlot placement="step2_inline" open disabled />);
    expect(screen.getByRole('checkbox')).toBeDisabled();
    await user.click(screen.getByRole('checkbox'));
    expect(toggle).not.toHaveBeenCalled();
  });

  it("aucune violation d'accessibilité, au repos et cochée", async () => {
    const { container, rerender } = render(<UpsellSlot placement="step2_inline" open />);
    await expectNoAxeViolations(container);
    useUpsellMock.mockReturnValue(view({ selected: true }));
    rerender(<UpsellSlot placement="step2_inline" open />);
    await expectNoAxeViolations(container);
  });

  it('vignette en échec : journal upsell.media_failed, la carte reste', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    useUpsellMock.mockReturnValue(
      view({ presentation: presentation('carte_photo', { media: { src: '/media/duo.jpg', alt: '' } }) }),
    );
    render(<UpsellSlot placement="step2_inline" open />);
    const image = root().querySelector('img')!;
    fireEvent.error(image);
    expect(warn.mock.calls.map((call) => call[0])).toContain('upsell.media_failed');
    expect(screen.getByRole('checkbox')).toBeInTheDocument();
  });
});

describe('replié et annonce', () => {
  it('ville non choisie : conteneur monté, replié, inert et aria-hidden, data-upsell-state=hidden', () => {
    render(<UpsellSlot placement="step2_inline" open={false} />);
    const node = root();
    expect(node).toHaveAttribute('data-upsell-state', 'hidden');
    expect(node).toHaveAttribute('inert');
    expect(node).toHaveAttribute('aria-hidden', 'true');
    expect(node.firstElementChild?.className).toContain('grid-rows-[0fr]');
    expect(useUpsellMock).toHaveBeenLastCalledWith('step2_inline', { open: false });
    // Hors de l'arbre d'accessibilité : aucune case atteignable.
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it("ouverture quand la ville est connue ; la ville effacée ensuite ne referme pas la carte", () => {
    const { rerender } = render(<UpsellSlot placement="step2_inline" open={false} />);
    rerender(<UpsellSlot placement="step2_inline" open />);
    expect(root()).toHaveAttribute('data-upsell-state', 'idle');
    expect(root()).not.toHaveAttribute('inert');
    expect(root().firstElementChild?.className).toContain('grid-rows-[1fr]');

    rerender(<UpsellSlot placement="step2_inline" open={false} />);
    expect(root()).toHaveAttribute('data-upsell-state', 'idle');
    expect(root()).not.toHaveAttribute('inert');
    expect(useUpsellMock).toHaveBeenLastCalledWith('step2_inline', { open: true });
  });

  it('une seule zone aria-live, polie et atomique, vide au repos, qui porte l\'annonce du hook', () => {
    const { rerender } = render(<UpsellSlot placement="step2_inline" open />);
    const zones = document.querySelectorAll('[aria-live]');
    expect(zones).toHaveLength(1);
    const zone = zones[0]!;
    expect(zone).toHaveAttribute('aria-live', 'polite');
    expect(zone).toHaveAttribute('aria-atomic', 'true');
    expect(zone).toHaveClass('sr-only');
    expect(zone.textContent).toBe('');
    expect(root()).toContainElement(zone as HTMLElement);
    // Le texte de la carte qui change n'est pas dans la zone vivante.
    expect(zone.querySelector('.upsell-card')).toBeNull();
    expect(document.querySelectorAll('[role="status"], [role="alert"]')).toHaveLength(0);

    useUpsellMock.mockReturnValue(
      view({ selected: true, announcement: '2e kit ajouté. Total à la réception : 178 MAD.' }),
    );
    rerender(<UpsellSlot placement="step2_inline" open />);
    expect(document.querySelectorAll('[aria-live]')).toHaveLength(1);
    expect(document.querySelector('[aria-live]')!.textContent).toBe('2e kit ajouté. Total à la réception : 178 MAD.');
  });

  it('ligne refusée (unavailable) : la carte se replie, inerte, décochée, sans bandeau', () => {
    const { rerender } = render(<UpsellSlot placement="step2_inline" open />);
    useUpsellMock.mockReturnValue(view({ status: 'unavailable', selected: false }));
    rerender(<UpsellSlot placement="step2_inline" open />);
    const node = root();
    expect(node).toHaveAttribute('data-upsell-state', 'unavailable');
    expect(node).toHaveAttribute('inert');
    expect(node).toHaveAttribute('aria-hidden', 'true');
    expect(node.firstElementChild?.className).toContain('grid-rows-[0fr]');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(node.querySelector('input')).toBeDisabled();
  });
});

describe("barrière d'erreur", () => {
  it("un gabarit qui lève : rien d'affiché, journal upsell.render_failed, le formulaire continue, rien n'est composé", () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    boom.enabled = true;
    useUpsellMock.mockReturnValue(view({ presentation: presentation('ligne_discrete'), selected: true }));

    render(
      <form aria-label="Adresse">
        <input aria-label="Ville" defaultValue="Casablanca" />
        <UpsellSlot placement="step2_inline" open />
        <button type="submit">Confirmer ma commande</button>
      </form>,
    );

    // Le formulaire est entier, la carte n'y est pas.
    const form = screen.getByRole('form', { name: 'Adresse' });
    expect(within(form).getByRole('textbox', { name: 'Ville' })).toHaveValue('Casablanca');
    expect(within(form).getByRole('button', { name: 'Confirmer ma commande' })).toBeEnabled();
    expect(form.querySelector('[class*="upsell-card"], [class*="upsell-line"], input[type="checkbox"]')).toBeNull();

    const logged = error.mock.calls.filter((call) => call[0] === 'upsell.render_failed');
    expect(logged).toHaveLength(1);
    expect(logged[0]![1]).toMatchObject({ leadId: LEAD, template: 'ligne_discrete', error: 'Error' });
    // La visite est bloquée : le hook rendra « off », le panier ne sera pas composé.
    expect(getUpsellSession().blocked).toBe('upsell.render_failed');
  });

  it('le même gabarit, sain : rendu normal', () => {
    useUpsellMock.mockReturnValue(view({ presentation: presentation('ligne_discrete') }));
    render(<UpsellSlot placement="step2_inline" open />);
    expect(screen.getByRole('checkbox')).toBeInTheDocument();
  });
});
