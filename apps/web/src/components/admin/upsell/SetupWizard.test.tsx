/**
 * UPS-052 — mise en place guidée en cinq étapes (05-back-office/wizard.md).
 *   - l'assistant n'a pas d'état propre : chaque étape enregistre un brouillon, l'URL porte la suite (BO-06) ;
 *   - l'étape 1 est `OfferForm` lui-même, avec les valeurs du brief ;
 *   - la dernière étape propose le premier test de premier-test.yaml (parts fixes, témoin) ;
 *   - lancement : offre active → service → lancement, chaque appel seulement si le précédent a réussi.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { expectNoAxeViolations } from '@/test/axe';

import { UpsellApiError } from './api';
import type { OfferVariantOption } from './OfferForm';
import { UPSELL_DEFAULT_STYLE, UPSELL_STARTING_CONTENT } from './PresentationEditor';
import { buildFirstTestExperiment, SetupWizard, UPSELL_FIRST_TEST, UPSELL_SETUP_OFFER_DEFAULTS, upsellSetupHref } from './SetupWizard';

const api = vi.hoisted(() => ({
  offersList: vi.fn(),
  offersGet: vi.fn(),
  offersCreate: vi.fn(),
  offersUpdate: vi.fn(),
  presentationsList: vi.fn(),
  presentationsGet: vi.fn(),
  presentationsCreate: vi.fn(),
  presentationsUpdate: vi.fn(),
  presentationsPublish: vi.fn(),
  presentationsPreview: vi.fn(),
  experimentsList: vi.fn(),
  experimentsGet: vi.fn(),
  experimentsCreate: vi.fn(),
  experimentsUpdate: vi.fn(),
  experimentsAct: vi.fn(),
  settingsGet: vi.fn(),
  settingsUpdate: vi.fn(),
}));
const router = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock('./api', async (importOriginal) => {
  const original = await importOriginal<typeof import('./api')>();
  return {
    ...original,
    upsellApi: {
      offers: { list: api.offersList, get: api.offersGet, create: api.offersCreate, update: api.offersUpdate, remove: vi.fn() },
      presentations: {
        list: api.presentationsList,
        get: api.presentationsGet,
        create: api.presentationsCreate,
        update: api.presentationsUpdate,
        remove: vi.fn(),
        publish: api.presentationsPublish,
        preview: api.presentationsPreview,
      },
      experiments: { list: api.experimentsList, get: api.experimentsGet, create: api.experimentsCreate, update: api.experimentsUpdate, act: api.experimentsAct },
      stats: vi.fn(),
      settings: { get: api.settingsGet, update: api.settingsUpdate },
    },
  };
});
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/upsell/setup' }));
// L'éditeur a ses propres tests (UPS-050) : ici, on vérifie seulement que l'assistant le monte, lui, avec ses constantes réelles.
const editor = vi.hoisted(() => ({ props: vi.fn() }));
vi.mock('./PresentationEditor', async (importOriginal) => {
  const original = await importOriginal<typeof import('./PresentationEditor')>();
  return {
    ...original,
    PresentationEditor: (props: Parameters<typeof original.PresentationEditor>[0]) => {
      editor.props(props);
      return (
        <div data-testid="editeur-de-presentation" data-presentation={props.presentationId} data-embedded={String(props.embedded)}>
          <button type="button" onClick={() => props.onPublished?.({ id: props.presentationId } as never)}>
            publier dans l&apos;éditeur
          </button>
          <button type="button" onClick={() => props.onNavigate?.('upr_variante1')}>
            ouvrir une variante
          </button>
        </div>
      );
    },
  };
});

const NOW = new Date('2026-12-10T12:00:00.000Z');
const UPDATED_AT = '2026-12-10T11:00:00.000Z';
const OFFER_ID = 'uof_duo00001';
const PRESENTATION_ID = 'upr_a0000001';
const EXPERIMENT_ID = 'uex_premier01';
const KIT: OfferVariantOption = { sku: 'FEMI-KIT-100', label: 'Kit FemiGlow — 100 ml', priceCents: 19900, stock: { available: 500, reserved: 0, sellWhenOut: false }, isKit: true };

const offer = (over: Record<string, unknown> = {}) => ({
  id: OFFER_ID,
  key: 'duo-maman',
  name: 'Duo maman',
  type: 'extra_unit',
  status: 'draft',
  lines: [{ sku: 'FEMI-KIT-100', quantity: 1, unitPriceCents: 9900, unitPriceWithCodeCents: 5900, compareAtUnitPriceCents: 9900, compareAtSource: 'main_net' }],
  eligibility: { locales: [], devices: [], coupon: 'any', cities: { mode: 'all', slugs: [] }, mainSkus: [] },
  crmLabel: 'Kit duo',
  maxPerOrder: 1,
  updatedAt: UPDATED_AT,
  ...over,
});
const presentation = (over: Record<string, unknown> = {}) => ({
  id: PRESENTATION_ID,
  offerId: OFFER_ID,
  name: 'carte-case-maman',
  template: 'carte_case',
  placement: 'step2_inline',
  status: 'draft',
  version: 1,
  content: UPSELL_STARTING_CONTENT.carte_case,
  style: UPSELL_DEFAULT_STYLE,
  updatedAt: UPDATED_AT,
  ...over,
});
const experiment = (over: Record<string, unknown> = {}) => ({
  id: EXPERIMENT_ID,
  key: 'duo-premier-test',
  name: 'Premier test duo',
  status: 'draft',
  placement: 'step2_inline',
  strategy: 'fixed',
  holdoutPct: 10,
  autoSwitch: false,
  minDays: 7,
  minPerArm: 400,
  startedAt: null,
  updatedAt: UPDATED_AT,
  ...over,
});
const arms = [
  { id: 'uar_temoin01', key: 'temoin', label: 'Témoin — sans encadré', isControl: true, presentationId: null, baseWeightBp: 5000, weightBp: 5000, status: 'active' },
  { id: 'uar_a0000001', key: 'a', label: 'Carte « pour maman ou ma sœur »', isControl: false, presentationId: PRESENTATION_ID, baseWeightBp: 5000, weightBp: 5000, status: 'active' },
];
const settings = (enabled: boolean, serverSwitch: 'on' | 'off' = 'on') => ({ settings: { id: 'default', enabled, holdoutDefaultPct: 10, guardrailDropBp: 150, updatedAt: UPDATED_AT, updatedBy: null }, serverSwitch });
const preview = (total: number) => ({
  template: 'carte_case',
  locale: 'fr',
  priceCase: 'with_code',
  variables: { total },
  resolved: {
    ok: true,
    locale: 'fr',
    unknownVariables: [],
    blocks: {
      titre: { segments: [{ type: 'text', text: 'Un 2e kit pour maman ou ma sœur' }], empty: false, missingVariables: [], unknownVariables: [] },
      prix: { segments: [{ type: 'text', text: '+' }, { type: 'amount', variable: 'prix', cents: 5900 }], empty: false, missingVariables: [], unknownVariables: [] },
    },
  },
  lint: [],
  blocking: false,
});

type Props = Parameters<typeof SetupWizard>[0];
const show = (props: Partial<Props> = {}) =>
  render(<SetupWizard step={1} offerId={null} presentationId={null} experimentId={null} rights={{ write: true, publish: true }} variants={[KIT]} now={() => NOW} {...props} />);
const loaded = () => waitFor(() => expect(screen.queryByTestId('assistant-chargement')).toBeNull());
const text = (node: HTMLElement) => (node.textContent ?? '').replace(/ /gu, ' ');

beforeEach(() => {
  api.offersList.mockResolvedValue({ items: [], total: 0 });
  api.presentationsList.mockResolvedValue({ items: [], total: 0 });
  api.experimentsList.mockResolvedValue({ items: [], total: 0 });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('premier test — fidèle à 09-experimentation/premier-test.yaml', () => {
  const yaml = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../../docs/upsell-duo/09-experimentation/premier-test.yaml'), 'utf8');
  const section = (name: string) => yaml.slice(yaml.indexOf(`\n${name}:`));

  it('expérience : parts fixes, décision à la main, témoin, seuils et configuration du fichier', () => {
    const experience = section('experience');
    const config = UPSELL_FIRST_TEST.experiment;
    expect(experience).toContain(`key: ${config.key}`);
    expect(experience).toContain('strategy: fixed');
    expect(config.strategy).toBe('fixed');
    expect(experience).toContain('auto_switch: false');
    expect(config.autoSwitch).toBe(false);
    expect(experience).toContain(`holdout_pct: ${config.holdoutPct}`);
    expect(experience).toContain(`min_days: ${config.minDays}`);
    expect(experience).toContain(`min_per_arm: ${config.minPerArm}`);
    expect(experience).toContain(`placement: ${config.placement}`);
    expect(experience).toContain(`- key: ${config.control.key}`);
    expect(experience).toContain(`label: "${config.control.label}"`);
    expect(experience).toContain(`label: "${config.arm.label}"`);
    expect(experience).toContain(`presentation: ${UPSELL_FIRST_TEST.presentation.name}`);
    // Chaque valeur de strategy_config du fichier est reprise telle quelle.
    for (const [group, values] of Object.entries(config.strategyConfig)) {
      if (typeof values === 'number') expect(experience).toMatch(new RegExp(`${group}: ${values}\\b`, 'u'));
      else for (const [name, value] of Object.entries(values)) expect(experience, `${group}.${name}`).toMatch(new RegExp(`${name}: ${String(value).replace('.', '\\.')}0?\\b`, 'u'));
    }
  });

  it('présentation du bras A et offre : mêmes textes, mêmes prix (9900 sans code, 5900 avec)', () => {
    // Les textes du bras A sont les textes de départ de l'éditeur pour ce gabarit : l'assistant n'en garde aucune copie.
    const content = UPSELL_STARTING_CONTENT[UPSELL_FIRST_TEST.presentation.template];
    for (const locale of ['fr', 'ar'] as const) {
      const blocks = Object.entries(content[locale] ?? {});
      expect(blocks).toHaveLength(6);
      for (const [block, value] of blocks) expect(yaml, `${locale}.${block}`).toContain(`${block}: "${String(value)}"`);
    }
    expect(yaml).toContain(`- key: ${UPSELL_FIRST_TEST.presentation.name}`);
    expect(yaml).toContain(`template: ${UPSELL_FIRST_TEST.presentation.template}`);
    const offre = section('offre');
    expect(offre).toContain(`key: ${UPSELL_FIRST_TEST.offer.key}`);
    expect(offre).toContain(`unitPriceCents: ${UPSELL_FIRST_TEST.offer.unitPriceCents}`);
    expect(offre).toContain(`unitPriceWithCodeCents: ${UPSELL_FIRST_TEST.offer.unitPriceWithCodeCents}`);
    expect(offre).toContain(`compareAtSource: ${UPSELL_FIRST_TEST.offer.compareAtSource}`);
    expect(offre).toContain(`crm_label: "${UPSELL_FIRST_TEST.offer.crmLabel}"`);
    expect(UPSELL_SETUP_OFFER_DEFAULTS).toMatchObject({ price: '99', priceWithCode: '59', compareAt: '99', compareAtSource: 'main_net', key: 'duo-maman' });
  });

  it('corps envoyé : exactement un témoin sans présentation, parts fixes dont la somme fait 100 %, témoin ≥ part témoin, jamais de bascule automatique', () => {
    const body = buildFirstTestExperiment({ key: 'duo-premier-test', name: 'Premier test duo', minDays: 7, minPerArm: 400, presentationId: PRESENTATION_ID });
    const controls = body.arms.filter((arm) => arm.isControl);
    expect(controls).toHaveLength(1);
    expect(controls[0]).toMatchObject({ key: 'temoin', presentationId: null });
    expect(body.arms.reduce((sum, arm) => sum + arm.baseWeightBp, 0)).toBe(10_000);
    expect((controls[0]?.baseWeightBp ?? 0) / 100).toBeGreaterThanOrEqual(body.holdoutPct ?? 0);
    expect(body).toMatchObject({ strategy: 'fixed', autoSwitch: false, holdoutPct: 10, placement: 'step2_inline' });
    expect(body.arms.find((arm) => !arm.isControl)).toMatchObject({ key: 'a', presentationId: PRESENTATION_ID });
    expect(body.strategyConfig).toEqual(UPSELL_FIRST_TEST.experiment.strategyConfig);
  });
});

describe('SetupWizard — pas d\'état propre : un brouillon par étape, la suite dans l\'URL', () => {
  it('adresse d\'une étape : step, offer, presentation, experiment', () => {
    expect(upsellSetupHref({ step: 1 })).toBe('/admin/upsell/setup?step=1');
    expect(upsellSetupHref({ step: 4, offer: OFFER_ID, presentation: PRESENTATION_ID, experiment: null })).toBe(`/admin/upsell/setup?step=4&offer=${OFFER_ID}&presentation=${PRESENTATION_ID}`);
  });

  it('étape 1 : OfferForm avec les valeurs du brief ; « Continuer » crée un BROUILLON d\'offre et passe à l\'étape 2 par l\'URL ; rien n\'est rangé dans le navigateur', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    api.offersCreate.mockResolvedValue({ offer: offer() });
    show();
    expect(screen.getByTestId('assistant-bandeau')).toHaveTextContent('Rien n\'est visible par les clientes avant le lancement.');
    expect(screen.getByTestId('assistant-question')).toHaveTextContent('Qu\'ajoute-t-on à la commande, et à quel prix ?');
    // Le formulaire de l'écran des offres, pas une copie.
    expect(screen.getByTestId('offre-formulaire')).toBeInTheDocument();
    expect(screen.getByLabelText('Nom')).toHaveValue('Duo maman');
    expect(screen.getByLabelText('Prix sans code promo (MAD)')).toHaveValue('99');
    expect(screen.getByLabelText('Prix avec code promo (MAD)')).toHaveValue('59');
    expect(screen.queryByTestId('offre-activer')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Continuer' }));
    await waitFor(() => expect(api.offersCreate).toHaveBeenCalledTimes(1));
    const body = api.offersCreate.mock.calls[0]?.[0];
    expect(body).toMatchObject({ key: 'duo-maman', name: 'Duo maman', type: 'extra_unit', crmLabel: 'Kit duo', maxPerOrder: 1 });
    expect(body.lines).toEqual([{ sku: 'FEMI-KIT-100', quantity: 1, unitPriceCents: 9900, unitPriceWithCodeCents: 5900, compareAtUnitPriceCents: 9900, compareAtSource: 'main_net' }]);
    expect(body).not.toHaveProperty('status');
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/admin/upsell/setup?step=2&offer=${OFFER_ID}`));
    expect(api.offersUpdate).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
  });

  it('étape 1 : variante en rupture — le brouillon est enregistré, l\'assistant ne passe pas à la suite', async () => {
    api.offersCreate.mockResolvedValue({ offer: offer() });
    show({ variants: [{ ...KIT, stock: { available: 1, reserved: 0, sellWhenOut: false } }] });
    fireEvent.click(screen.getByRole('button', { name: 'Continuer' }));
    expect(await screen.findByTestId('assistant-echec')).toHaveTextContent('La variante de l\'offre est en rupture');
    expect(router.push).not.toHaveBeenCalled();
  });

  it('reprise : les brouillons de l\'assistant sont retrouvés en base, « Reprendre à l\'étape n » ou « Recommencer »', async () => {
    api.offersList.mockResolvedValue({ items: [offer()], total: 1 });
    api.presentationsList.mockResolvedValue({ items: [presentation({ status: 'published' })], total: 1 });
    show();
    const banner = await screen.findByTestId('assistant-reprise');
    expect(banner).toHaveTextContent('Un brouillon créé par la mise en place guidée existe déjà : Duo maman.');
    expect(within(banner).getByRole('link', { name: 'Reprendre à l\'étape 4' })).toHaveAttribute('href', `/admin/upsell/setup?step=4&offer=${OFFER_ID}&presentation=${PRESENTATION_ID}`);
    fireEvent.click(within(banner).getByRole('button', { name: 'Recommencer' }));
    expect(screen.queryByTestId('assistant-reprise')).toBeNull();
  });

  it('étape 2 : choix du gabarit (« Carte à cocher » choisie) ; « Continuer » crée un BROUILLON aux textes de départ de l\'éditeur et reste sur l\'étape, brouillon dans l\'URL', async () => {
    api.presentationsCreate.mockResolvedValue({ presentation: presentation() });
    show({ step: 2, offerId: OFFER_ID });
    expect(screen.getAllByRole('radio')).toHaveLength(4);
    expect(screen.getByRole('radio', { name: /Carte à cocher/u })).toBeChecked();
    expect(screen.queryByTestId('editeur-de-presentation')).toBeNull();
    fireEvent.click(screen.getByTestId('assistant-continuer'));
    await waitFor(() => expect(api.presentationsCreate).toHaveBeenCalledTimes(1));
    expect(api.presentationsCreate).toHaveBeenCalledWith({
      offerId: OFFER_ID,
      name: 'carte-case-maman',
      template: 'carte_case',
      placement: 'step2_inline',
      content: UPSELL_STARTING_CONTENT.carte_case,
      style: { fond: 'sable', bordure: 'aucune', accent: 'sauge_profond' },
    });
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/admin/upsell/setup?step=2&offer=${OFFER_ID}&presentation=${PRESENTATION_ID}`));
    expect(api.presentationsPublish).not.toHaveBeenCalled();
  });

  it('étape 2, autre gabarit : ses propres textes de départ', async () => {
    api.presentationsCreate.mockResolvedValue({ presentation: presentation({ template: 'bascule_duo' }) });
    show({ step: 2, offerId: OFFER_ID });
    fireEvent.click(screen.getByRole('radio', { name: /Bascule duo/u }));
    fireEvent.click(screen.getByTestId('assistant-continuer'));
    await waitFor(() => expect(api.presentationsCreate).toHaveBeenCalledTimes(1));
    expect(api.presentationsCreate.mock.calls[0]?.[0]).toMatchObject({ template: 'bascule_duo', content: UPSELL_STARTING_CONTENT.bascule_duo });
  });

  it('étape 2, brouillon créé : c\'est PresentationEditor lui-même, en version reprise (aucune copie) ; l\'assistant n\'écrit rien de son côté', async () => {
    show({ step: 2, offerId: OFFER_ID, presentationId: PRESENTATION_ID, rights: { write: true, publish: false } });
    const mounted = screen.getByTestId('editeur-de-presentation');
    expect(mounted).toHaveAttribute('data-presentation', PRESENTATION_ID);
    expect(mounted).toHaveAttribute('data-embedded', 'true');
    expect(editor.props.mock.calls[0]?.[0]).toMatchObject({ presentationId: PRESENTATION_ID, embedded: true, rights: { write: true, publish: false, delete: false } });
    expect(screen.queryByTestId('assistant-gabarit')).toBeNull();
    expect(screen.getByTestId('assistant-continuer')).toHaveAttribute('href', `/admin/upsell/setup?step=3&offer=${OFFER_ID}&presentation=${PRESENTATION_ID}`);
    expect(api.presentationsCreate).not.toHaveBeenCalled();
    expect(api.presentationsUpdate).not.toHaveBeenCalled();

    // Une variante ouverte dans l'éditeur devient le brouillon de l'assistant ; une publication faite dans l'éditeur mène à l'étape 4.
    fireEvent.click(screen.getByRole('button', { name: 'ouvrir une variante' }));
    expect(router.push).toHaveBeenLastCalledWith(`/admin/upsell/setup?step=2&offer=${OFFER_ID}&presentation=upr_variante1`);
    fireEvent.click(screen.getByRole('button', { name: /publier dans/u }));
    expect(router.push).toHaveBeenLastCalledWith(`/admin/upsell/setup?step=4&offer=${OFFER_ID}&presentation=${PRESENTATION_ID}`);
  });

  it('une étape ouverte sans le brouillon de la précédente renvoie à cette étape ; un brouillon supprimé ailleurs est dit', async () => {
    const first = show({ step: 2 });
    expect(screen.getByTestId('assistant-etape-manquante')).toHaveTextContent('Terminez d\'abord l\'étape 1.');
    first.unmount();
    api.presentationsGet.mockRejectedValue(new UpsellApiError('upsell_not_found', 404, 'inconnue'));
    show({ step: 3, offerId: OFFER_ID, presentationId: PRESENTATION_ID });
    expect(await screen.findByTestId('assistant-brouillon-absent')).toHaveTextContent('Le brouillon de l\'étape 2 n\'existe plus.');
  });
});

describe('SetupWizard — aperçu et publication (étape 3)', () => {
  const serve = () => {
    api.presentationsGet.mockResolvedValue({ presentation: presentation(), served: false, servedBy: [], derived: [], lint: [] });
    api.presentationsPreview.mockImplementation(async (body: { priceCase: string }) => preview(body.priceCase === 'with_code' ? 15_800 : 29_800));
  };

  it('quatre aperçus du serveur (français et arabe, avec et sans code) ; publier attend les quatre cases, puis une confirmation qui dit que c\'est irréversible', async () => {
    serve();
    api.presentationsPublish.mockResolvedValue({ presentation: presentation({ status: 'published' }), lint: [] });
    show({ step: 3, offerId: OFFER_ID, presentationId: PRESENTATION_ID });
    await loaded();
    expect(api.presentationsPreview).toHaveBeenCalledTimes(4);
    expect(api.presentationsPreview).toHaveBeenCalledWith({ presentationId: PRESENTATION_ID, locale: 'ar', priceCase: 'no_code' });
    expect(text(screen.getByTestId('assistant-apercu-fr-with_code'))).toContain('+59 MAD');
    expect(screen.getByTestId('assistant-publier')).toBeDisabled();
    expect(screen.getByTestId('assistant-raison')).toHaveTextContent('Cochez les quatre points de relecture.');
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(4);
    expect(text(boxes[0]?.closest('label') as HTMLElement)).toContain('Le total affiché est juste : 158 / 298 MAD hors livraison');
    boxes.forEach((box) => fireEvent.click(box));
    expect(screen.getByTestId('assistant-publier')).toBeEnabled();

    fireEvent.click(screen.getByTestId('assistant-publier'));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Publier carte-case-maman v1 ? Une fois publiée, elle ne se modifie plus.');
    expect(api.presentationsPublish).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('upsell-confirm-ok'));
    await waitFor(() => expect(api.presentationsPublish).toHaveBeenCalledWith(PRESENTATION_ID, { expectedUpdatedAt: UPDATED_AT }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/admin/upsell/setup?step=4&offer=${OFFER_ID}&presentation=${PRESENTATION_ID}`));
  });

  it('sans le droit publish : l\'assistant s\'arrête ici et le dit ; les brouillons restent', async () => {
    serve();
    show({ step: 3, offerId: OFFER_ID, presentationId: PRESENTATION_ID, rights: { write: true, publish: false } });
    await loaded();
    screen.getAllByRole('checkbox').forEach((box) => fireEvent.click(box));
    expect(screen.getByTestId('assistant-publier')).toBeDisabled();
    expect(screen.getByTestId('assistant-raison')).toHaveTextContent('Demandez à un administrateur de publier cette présentation.');
  });

  it('règle bloquante ou aperçu en erreur : pas de publication', async () => {
    serve();
    api.presentationsPreview.mockResolvedValue({ ...preview(15_800), blocking: true, lint: [{ id: 'C6-exclamation', niveau: 'bloquant', bloc: 'titre', langue: 'fr', message: 'Pas de point d\'exclamation.' }] });
    const first = show({ step: 3, offerId: OFFER_ID, presentationId: PRESENTATION_ID });
    await loaded();
    screen.getAllByRole('checkbox').forEach((box) => fireEvent.click(box));
    expect(screen.getByTestId('assistant-publier')).toBeDisabled();
    expect(screen.getByTestId('assistant-raison')).toHaveTextContent('1 erreur(s) — publication impossible');
    expect(screen.getByTestId('assistant-conformite')).toHaveTextContent('C6-exclamation · Pas de point d\'exclamation.');
    first.unmount();

    api.presentationsPreview.mockRejectedValue(new Error('panne'));
    show({ step: 3, offerId: OFFER_ID, presentationId: PRESENTATION_ID });
    expect(await screen.findByTestId('assistant-echec')).toHaveTextContent('L\'aperçu du serveur n\'a pas répondu.');
    expect(screen.queryByTestId('assistant-publier')).toBeNull();
  });
});

describe('SetupWizard — expérience (étape 4)', () => {
  it('propose le premier test : parts fixes, témoin 50 %, A 50 %, pas de bascule automatique ; « Continuer » crée un brouillon d\'expérience', async () => {
    api.experimentsCreate.mockResolvedValue({ experiment: experiment(), arms, log: [] });
    show({ step: 4, offerId: OFFER_ID, presentationId: PRESENTATION_ID });
    const card = screen.getByTestId('assistant-premier-test');
    expect(card).toHaveTextContent('Parts fixes');
    expect(within(screen.getByTestId('assistant-bras')).getAllByRole('listitem').map((item) => text(item))).toEqual([
      'Témoin — sans encadré · 50 %',
      'A — Carte « pour maman ou ma sœur » · 50 %',
    ]);
    expect(card).toHaveTextContent('Bascule automatique : Non');
    expect(card).toHaveTextContent('Trafic non lu : durée inconnue.');
    expect(screen.getByLabelText('Clé de l\'expérience')).toHaveValue('duo-premier-test');

    fireEvent.click(screen.getByTestId('assistant-continuer'));
    await waitFor(() => expect(api.experimentsCreate).toHaveBeenCalledTimes(1));
    expect(api.experimentsCreate).toHaveBeenCalledWith(buildFirstTestExperiment({ key: 'duo-premier-test', name: 'Premier test duo', minDays: 7, minPerArm: 400, presentationId: PRESENTATION_ID }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/admin/upsell/setup?step=5&offer=${OFFER_ID}&presentation=${PRESENTATION_ID}&experiment=${EXPERIMENT_ID}`));
    expect(api.experimentsAct).not.toHaveBeenCalled();
  });

  it('seuils : moins de 7 jours ou de 400 fiches par bras bloque, la raison est écrite à côté', () => {
    show({ step: 4, offerId: OFFER_ID, presentationId: PRESENTATION_ID });
    fireEvent.change(screen.getByLabelText('Jours minimum'), { target: { value: '6' } });
    expect(screen.getByTestId('assistant-continuer')).toBeDisabled();
    expect(screen.getByTestId('assistant-raison')).toHaveTextContent('7 jours et 400 fiches par bras au moins.');
    fireEvent.change(screen.getByLabelText('Jours minimum'), { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText('Fiches minimum par bras'), { target: { value: '399' } });
    expect(screen.getByTestId('assistant-continuer')).toBeDisabled();
  });

  it('refus du serveur : l\'étape reste affichée, saisie intacte, message de son code', async () => {
    api.experimentsCreate.mockRejectedValue(new UpsellApiError('upsell_key_taken', 409, 'prise'));
    show({ step: 4, offerId: OFFER_ID, presentationId: PRESENTATION_ID });
    fireEvent.change(screen.getByLabelText('Nom de l\'expérience'), { target: { value: 'Mon test' } });
    fireEvent.click(screen.getByTestId('assistant-continuer'));
    expect(await screen.findByTestId('assistant-echec')).toHaveTextContent('Cette clé est déjà prise.');
    expect(screen.getByLabelText('Nom de l\'expérience')).toHaveValue('Mon test');
    expect(router.push).not.toHaveBeenCalled();
  });
});

describe('SetupWizard — lancement (étape 5)', () => {
  const all = { step: 5 as const, offerId: OFFER_ID, presentationId: PRESENTATION_ID, experimentId: EXPERIMENT_ID };
  const serve = (options: { enabled?: boolean; serverSwitch?: 'on' | 'off'; running?: unknown[]; status?: string } = {}) => {
    api.offersGet.mockResolvedValue({ offer: offer(), served: false, servedBy: [], presentations: [] });
    api.experimentsGet.mockResolvedValue({ experiment: experiment(options.status ? { status: options.status, startedAt: NOW.toISOString() } : {}), arms, log: [] });
    api.presentationsGet.mockResolvedValue({ presentation: presentation({ status: 'published' }), served: false, servedBy: [], derived: [], lint: [] });
    api.settingsGet.mockResolvedValue(settings(options.enabled ?? false, options.serverSwitch ?? 'on'));
    api.experimentsList.mockResolvedValue({ items: options.running ?? [], total: 0 });
  };
  const tick = () => screen.getAllByRole('checkbox').forEach((box) => !(box as HTMLInputElement).checked && fireEvent.click(box));

  it('récapitulatif, règle d\'arrêt en clair, contrôles ; le bouton attend les deux confirmations de l\'auteur', async () => {
    serve();
    show(all);
    await loaded();
    const recap = text(screen.getByTestId('assistant-recap'));
    expect(recap).toContain('Duo maman : 59 MAD avec code, 99 MAD sans');
    expect(recap).toContain('Premier test duo · Parts fixes');
    expect(recap).toContain('Témoin — aucun encadré · 50 %');
    expect(recap).toContain('Décision au plus tôt le 17/12/2026, quand chaque bras aura 400 fiches.');
    for (const id of ['serveur', 'unique', 'stock', 'presentations', 'droit']) expect(screen.getByTestId(`assistant-controle-${id}`)).toHaveAttribute('data-ok', 'oui');
    // Arabe non relu : avertissement, ne bloque pas.
    expect(screen.getByTestId('assistant-controle-darija')).toHaveAttribute('data-ok', 'non');
    expect(screen.getByTestId('assistant-lancer')).toBeDisabled();
    expect(screen.getByTestId('assistant-raison')).toHaveTextContent('Commande de test passée au CRM avec 2 kits');
    tick();
    expect(screen.getByTestId('assistant-lancer')).toBeEnabled();
    expect(screen.queryByTestId('assistant-raison')).toBeNull();
  });

  it('lancer : confirmation qui dit ce que verront les visiteuses, puis offre active → service → lancement, dans cet ordre', async () => {
    serve();
    const order: string[] = [];
    api.offersUpdate.mockImplementation(async () => (order.push('offre'), { offer: offer({ status: 'active' }) }));
    api.settingsUpdate.mockImplementation(async () => (order.push('service'), settings(true)));
    api.experimentsAct.mockImplementation(async () => (order.push('lancement'), { experiment: experiment({ status: 'running' }), arms, log: [] }));
    show(all);
    await loaded();
    tick();
    fireEvent.click(screen.getByTestId('assistant-lancer'));
    expect(text(screen.getByRole('alertdialog'))).toContain('Lancer Premier test duo ? Dès maintenant, 50 % des visiteuses de l\'étape 2 verront un encadré, 50 % n\'en verront pas (témoin).');
    expect(order).toEqual([]);

    // Après le lancement, l'état se relit en base : l'expérience est en cours.
    api.experimentsGet.mockResolvedValue({ experiment: experiment({ status: 'running', startedAt: NOW.toISOString() }), arms, log: [] });
    fireEvent.click(screen.getByTestId('upsell-confirm-ok'));
    await waitFor(() => expect(order).toEqual(['offre', 'service', 'lancement']));
    expect(api.offersUpdate).toHaveBeenCalledWith(OFFER_ID, { status: 'active', expectedUpdatedAt: UPDATED_AT });
    expect(api.settingsUpdate).toHaveBeenCalledWith({ enabled: true, expectedUpdatedAt: UPDATED_AT });
    expect(api.experimentsAct).toHaveBeenCalledWith(EXPERIMENT_ID, 'start', { expectedUpdatedAt: UPDATED_AT });
    const end = await screen.findByTestId('assistant-fin');
    expect(end).toHaveTextContent('L\'expérience est lancée. Premiers chiffres demain, décision au plus tôt le 17/12/2026.');
    expect(end).toHaveTextContent('D\'ici là, relevez dans Trello les retraits du 2e kit à l\'appel.');
    expect(within(end).getByRole('link', { name: 'Ouvrir l\'expérience' })).toHaveAttribute('href', `/admin/upsell/experiments/${EXPERIMENT_ID}`);
  });

  it('un appel échoue : les suivants ne partent pas ; l\'écran dit ce qui a été fait et ce qui ne l\'a pas été, et propose de réessayer', async () => {
    serve();
    api.offersUpdate.mockResolvedValue({ offer: offer({ status: 'active' }) });
    api.settingsUpdate.mockRejectedValue(new UpsellApiError('internal_error', 500, 'panne'));
    show(all);
    await loaded();
    tick();
    fireEvent.click(screen.getByTestId('assistant-lancer'));
    fireEvent.click(screen.getByTestId('upsell-confirm-ok'));
    expect(await screen.findByTestId('assistant-echec')).toHaveTextContent('Le lancement n\'a pas abouti. Rien n\'est affiché aux clientes.');
    expect(api.experimentsAct).not.toHaveBeenCalled();
    const progress = within(screen.getByTestId('assistant-suivi')).getAllByRole('listitem').map((item) => item.textContent);
    expect(progress).toEqual(['Offre activée : fait', 'Upsell mis en service : non fait', 'Expérience lancée : non fait']);
    expect(screen.getByTestId('assistant-lancer')).toHaveTextContent('Réessayer le lancement');
  });

  it('service déjà actif ou case décochée : le réglage n\'est pas touché ; autre expérience en cours : le texte du refus la nomme', async () => {
    serve({ enabled: true });
    api.offersUpdate.mockResolvedValue({ offer: offer({ status: 'active' }) });
    api.experimentsAct.mockRejectedValue(new UpsellApiError('upsell_experiment_conflict', 409, 'conflit'));
    show(all);
    await loaded();
    expect(screen.queryByRole('checkbox', { name: 'Mettre l\'upsell en service au lancement' })).toBeNull();
    tick();
    fireEvent.click(screen.getByTestId('assistant-lancer'));
    fireEvent.click(screen.getByTestId('upsell-confirm-ok'));
    expect(await screen.findByTestId('assistant-echec')).toHaveTextContent('Une autre expérience est déjà en cours sur l\'étape 2');
    expect(api.settingsUpdate).not.toHaveBeenCalled();
    expect(within(screen.getByTestId('assistant-suivi')).getAllByRole('listitem')[1]).toHaveTextContent('Upsell mis en service : sans objet');
  });

  it('bloquants : serveur coupé, autre expérience en cours, rupture, pas le droit de publier', async () => {
    serve({ serverSwitch: 'off', running: [{ id: 'uex_autre0001', name: 'Autre test', placement: 'step2_inline' }] });
    show({ ...all, rights: { write: true, publish: false }, variants: [{ ...KIT, stock: { available: 0, reserved: 0, sellWhenOut: false } }] });
    await loaded();
    for (const id of ['serveur', 'unique', 'stock', 'droit']) expect(screen.getByTestId(`assistant-controle-${id}`)).toHaveAttribute('data-ok', 'non');
    expect(screen.getByTestId('assistant-controle-unique')).toHaveTextContent('Autre test');
    tick();
    expect(screen.getByTestId('assistant-lancer')).toBeDisabled();
    expect(screen.getByTestId('assistant-raison')).toHaveTextContent('Coupe-circuit du serveur actif');
  });

  it('expérience déjà lancée : l\'écran de fin se lit sur son état, sans mémoire de l\'assistant', async () => {
    serve({ status: 'running' });
    show(all);
    expect(await screen.findByTestId('assistant-fin')).toBeInTheDocument();
    expect(screen.queryByTestId('assistant-lancer')).toBeNull();
  });
});

describe('SetupWizard — coquille', () => {
  it('barre de cinq étapes : faite, courante, à venir ; retour arrière toujours possible ; « Quitter » garde les brouillons', () => {
    show({ step: 4, offerId: OFFER_ID, presentationId: PRESENTATION_ID });
    const steps = within(screen.getByTestId('assistant-etapes')).getAllByRole('listitem');
    expect(steps.map((item) => item.getAttribute('data-state'))).toEqual(['faite', 'faite', 'faite', 'courante', 'a_venir']);
    expect(steps.map((item) => item.textContent)).toEqual(['✓Offre', '✓Présentation', '✓Aperçu', '4Expérience', '5Lancement']);
    expect(within(steps[0] as HTMLElement).getByRole('link')).toHaveAttribute('href', `/admin/upsell/setup?step=1&offer=${OFFER_ID}&presentation=${PRESENTATION_ID}`);
    expect(within(steps[4] as HTMLElement).queryByRole('link')).toBeNull();
    expect(screen.getByTestId('assistant-retour')).toHaveAttribute('href', `/admin/upsell/setup?step=3&offer=${OFFER_ID}&presentation=${PRESENTATION_ID}`);
    expect(screen.getByTestId('assistant-quitter')).toHaveAttribute('href', '/admin/upsell');
    expect(screen.getByTestId('upsell-breadcrumb')).toHaveTextContent('Upsell›Mise en place guidée›Étape 4 sur 5');
  });

  it('sans le droit write : aucun formulaire', () => {
    show({ rights: { write: false, publish: false } });
    expect(screen.getByTestId('assistant-echec')).toHaveTextContent('Votre rôle ne permet pas cette action.');
    expect(screen.queryByTestId('offre-formulaire')).toBeNull();
  });

  it('style stone, aucune violation axe', async () => {
    const { container } = show({ step: 4, offerId: OFFER_ID, presentationId: PRESENTATION_ID });
    const classes = [...container.querySelectorAll('[class]')].map((node) => node.getAttribute('class') ?? '').join(' ');
    expect(classes).toMatch(/border-stone-200/u);
    expect(classes).not.toMatch(/(?:bg|text|border|ring)-(?:encre|sauge|ivoire|sable|grenat)/u);
    await expectNoAxeViolations(container);
  });
});
