/**
 * UPS-049 — offres : formulaire et liste (05-back-office/ecrans/offre-edition.md, offres-liste.md).
 *   - les prix se saisissent en dirhams et s'enregistrent en centimes ;
 *   - prix de référence fixe strictement supérieur au prix ; prix avec code ≤ prix sans code ;
 *   - prix d'une offre servie verrouillé ; confirmations sur ce qui change l'affichage côté cliente ;
 *   - liste : filtre dans l'URL, états vides et erreurs des fiches d'écran.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { expectNoAxeViolations } from '@/test/axe';

import { UpsellApiError, type OfferDetail, type OfferWire } from './api';
import {
  centsToMadInput,
  computeOfferPricePanel,
  defaultOfferSku,
  isOfferOutOfStock,
  OFFER_FORM_EMPTY,
  OfferForm,
  offerFormToInput,
  offerToFormValues,
  parseMadToCents,
  validateOfferForm,
  type OfferVariantOption,
} from './OfferForm';
import { OffersList, parseUpsellOfferStatus, sortUpsellOffers, summarizeOfferConditions } from './OffersList';

const api = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() }));
const router = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock('./api', async (importOriginal) => {
  const original = await importOriginal<typeof import('./api')>();
  return { ...original, upsellApi: { ...original.upsellApi, offers: { list: api.list, get: api.get, create: api.create, update: api.update, remove: api.remove } } };
});
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/upsell/offers' }));

const UPDATED_AT = '2026-12-09T10:00:00.000Z';
const KIT: OfferVariantOption = { sku: 'FEMI-KIT-100', label: 'Kit FemiGlow — 100 ml', priceCents: 19900, stock: { available: 500, reserved: 0, sellWhenOut: false }, isKit: true };
const VARIANTS = [KIT];

const offer = (over: Record<string, unknown> = {}): OfferWire =>
  ({
    id: 'uof_duo00001',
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
  }) as unknown as OfferWire;

const detail = (over: Record<string, unknown> = {}, extra: Partial<OfferDetail> = {}): OfferDetail => ({ offer: offer(over), served: false, servedBy: [], presentations: [], ...extra });
const SERVING = { served: true, servedBy: [{ experimentId: 'uex_1', key: 'premier-test-duo', name: 'Premier test duo', status: 'running' as const, armKey: 'a' }] };

const field = (label: string | RegExp) => screen.getByLabelText(label);
const type = (label: string | RegExp, value: string) => fireEvent.change(field(label), { target: { value } });
const NAME = 'Nom';
const KEY = /^Clé/u;
const PRICE = 'Prix sans code promo (MAD)';
const PRICE_WITH_CODE = 'Prix avec code promo (MAD)';
const REFERENCE = 'Prix de référence (MAD)';
const CRM = 'Libellé CRM';

function fillBrief() {
  type(NAME, 'Duo maman');
  type(KEY, 'duo-maman');
  type(PRICE, '99');
  type(PRICE_WITH_CODE, '59');
  type(REFERENCE, '99');
  type(CRM, 'Kit duo');
}

const showNew = (props: Partial<Parameters<typeof OfferForm>[0]> = {}) => render(<OfferForm canWrite canPublish canDelete variants={VARIANTS} {...props} />);
const showExisting = (props: Partial<Parameters<typeof OfferForm>[0]> = {}) => render(<OfferForm offerId="uof_duo00001" canWrite canPublish canDelete variants={VARIANTS} {...props} />);
const loaded = () => waitFor(() => expect(screen.queryByTestId('offre-chargement')).toBeNull());
const text = (node: HTMLElement) => (node.textContent ?? '').replace(/ /gu, ' ');

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('OfferForm — dirhams saisis, centimes enregistrés', () => {
  it('parseMadToCents et centsToMadInput', () => {
    expect(parseMadToCents('59')).toBe(5900);
    expect(parseMadToCents('59,5')).toBe(5950);
    expect(parseMadToCents('59.50')).toBe(5950);
    expect(parseMadToCents(' 1 299 ')).toBe(129_900);
    expect(parseMadToCents('0,01')).toBe(1);
    expect(parseMadToCents('')).toBeNull();
    expect(parseMadToCents('-5')).toBeNull();
    expect(parseMadToCents('59,555')).toBeNull();
    expect(parseMadToCents('abc')).toBeNull();
    expect(centsToMadInput(5900)).toBe('59');
    expect(centsToMadInput(5950)).toBe('59,50');
    expect(centsToMadInput(null)).toBe('');
  });

  it('création : la route reçoit des centimes (9900 sans code, 5900 avec), jamais des dirhams', async () => {
    const saved = offer();
    api.create.mockResolvedValue({ offer: saved });
    const onSaved = vi.fn();
    showNew({ onSaved });
    fillBrief();
    fireEvent.click(screen.getByTestId('offre-enregistrer'));
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(api.create).toHaveBeenCalledWith({
      key: 'duo-maman',
      name: 'Duo maman',
      type: 'extra_unit',
      lines: [{ sku: 'FEMI-KIT-100', quantity: 1, unitPriceCents: 9900, unitPriceWithCodeCents: 5900, compareAtUnitPriceCents: 9900, compareAtSource: 'main_net' }],
      eligibility: { locales: [], devices: [], coupon: 'any', cities: { mode: 'all', slugs: [] }, mainSkus: [] },
      crmLabel: 'Kit duo',
      maxPerOrder: 1,
    });
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    expect(await screen.findByTestId('offre-note')).toHaveTextContent('Offre enregistrée.');
  });

  it('décimales et prix avec code vide : 59,50 → 5950 ; vide → nul (même prix)', () => {
    const input = offerFormToInput({ ...OFFER_FORM_EMPTY, name: 'X', key: 'x-1', sku: 'S', price: '59,50', priceWithCode: '', compareAt: '', crmLabel: 'Y' });
    expect(input.lines[0]).toMatchObject({ unitPriceCents: 5950, unitPriceWithCodeCents: null, compareAtUnitPriceCents: null });
  });

  it('aller-retour : une offre rangée en centimes s\'affiche en dirhams et repart identique', () => {
    const source = offer();
    const values = offerToFormValues(source);
    expect(values).toMatchObject({ price: '99', priceWithCode: '59', compareAt: '99', locales: { fr: true, ar: true } });
    expect(offerFormToInput(values, source).lines).toEqual(source.lines);
  });
});

describe('OfferForm — contrôles', () => {
  it('prix de référence fixe : doit être strictement supérieur au prix — message sous le champ, focus, rien n\'est envoyé, le bouton reste actif', async () => {
    showNew();
    fillBrief();
    fireEvent.click(screen.getByRole('radio', { name: 'Montant fixe' }));
    type(REFERENCE, '99');
    fireEvent.click(screen.getByTestId('offre-enregistrer'));
    expect(screen.getByTestId('offre-compareAt-erreur')).toHaveTextContent('Le prix de référence doit être supérieur au prix.');
    expect(field(REFERENCE)).toHaveAttribute('aria-invalid', 'true');
    expect(field(REFERENCE)).toHaveFocus();
    expect(api.create).not.toHaveBeenCalled();
    expect(screen.getByTestId('offre-enregistrer')).toBeEnabled();

    // On corrige et on renvoie.
    api.create.mockResolvedValue({ offer: offer() });
    type(REFERENCE, '199');
    fireEvent.click(screen.getByTestId('offre-enregistrer'));
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(api.create.mock.calls[0]?.[0].lines[0]).toMatchObject({ compareAtSource: 'fixed', compareAtUnitPriceCents: 19900, unitPriceCents: 9900 });
  });

  it('en « prix net du kit payé », le montant est un exemple : il n\'est pas comparé au prix (CO-04)', () => {
    const base = { ...OFFER_FORM_EMPTY, name: 'X', key: 'x-1', sku: 'S', crmLabel: 'Y', price: '99' };
    expect(validateOfferForm({ ...base, compareAtSource: 'main_net', compareAt: '99' }).compareAt).toBeUndefined();
    expect(validateOfferForm({ ...base, compareAtSource: 'fixed', compareAt: '99' }).compareAt).toEqual({ text: 'upsell.offre.erreur.prix' });
    expect(validateOfferForm({ ...base, compareAtSource: 'fixed', compareAt: '99,01' }).compareAt).toBeUndefined();
    expect(validateOfferForm({ ...base, compareAtSource: 'fixed', compareAt: '' }).compareAt).toBeUndefined();
  });

  it('prix : > 0 ; prix avec code : vide ou entre 1 centime et le prix sans code ; clé, quantité, maximum', () => {
    const base = { ...OFFER_FORM_EMPTY, name: 'X', key: 'x-1', sku: 'S', crmLabel: 'Y', price: '99' };
    expect(validateOfferForm(base)).toEqual({});
    expect(validateOfferForm({ ...base, price: '0' }).price).toBeDefined();
    expect(validateOfferForm({ ...base, price: '' }).price).toBeDefined();
    expect(validateOfferForm({ ...base, priceWithCode: '99' }).priceWithCode).toBeUndefined();
    expect(validateOfferForm({ ...base, priceWithCode: '99,01' }).priceWithCode).toBeDefined();
    expect(validateOfferForm({ ...base, priceWithCode: '0' }).priceWithCode).toBeDefined();
    expect(validateOfferForm({ ...base, key: 'Duo Maman' }).key).toBeDefined();
    expect(validateOfferForm({ ...base, quantity: '0' }).quantity).toBeDefined();
    expect(validateOfferForm({ ...base, maxPerOrder: '6' }).maxPerOrder).toBeDefined();
    expect(validateOfferForm({ ...base, name: ' ' }).name).toBeDefined();
  });

  it('premier champ fautif : focus sur le nom quand tout est vide', () => {
    showNew();
    fireEvent.click(screen.getByTestId('offre-enregistrer'));
    expect(field(NAME)).toHaveFocus();
    expect(screen.getByTestId('offre-name-erreur')).toHaveTextContent('Obligatoire.');
    expect(screen.getByTestId('offre-price-erreur')).toBeInTheDocument();
  });

  it('panneau : 99 + 59 = 158 MAD avec code, 199 + 99 = 298 MAD sans ; économie 40 et 100 ; seuils tenus', () => {
    showNew();
    fillBrief();
    const panel = screen.getByTestId('offre-panneau-paiera');
    expect(text(panel)).toContain('Avec code : kit 99 MAD + offre 59 MAD = 158 MAD hors livraison');
    expect(text(panel)).toContain('Sans code : kit 199 MAD + offre 99 MAD = 298 MAD hors livraison');
    expect(text(screen.getByTestId('offre-panneau-economie'))).toContain('Économie affichée : 40 MAD avec code, 100 MAD sans');
    expect(text(screen.getByTestId('offre-panneau-controles'))).toContain('✓Prix cohérent');
    expect(text(screen.getByTestId('offre-panneau-controles'))).toContain('✓Seuil rond non franchi');
    expect(text(screen.getByTestId('offre-panneau-stock'))).toContain('500 unités');
    expect(screen.queryByTestId('offre-rupture')).toBeNull();
  });

  it('B10-seuil : un total qui franchit une centaine de plus que le kit seul est signalé, sans bloquer', () => {
    const values = { ...OFFER_FORM_EMPTY, sku: KIT.sku, price: '120', priceWithCode: '110', compareAt: '99' };
    const panel = computeOfferPricePanel(values, KIT);
    // Sans code : 199 + 120 = 319 ≥ 300. Avec code : 99 + 110 = 209 ≥ 200.
    expect(panel.thresholdCrossed).toEqual([20900, 31900]);
    expect(computeOfferPricePanel({ ...values, price: '99', priceWithCode: '59' }, KIT).thresholdCrossed).toEqual([]);
    expect(computeOfferPricePanel(values, null).withoutCode).toBeNull();
  });

  it('rupture : il faut un kit principal plus la quantité de l\'offre', () => {
    expect(isOfferOutOfStock({ available: 2, reserved: 0, sellWhenOut: false }, 1)).toBe(false);
    expect(isOfferOutOfStock({ available: 1, reserved: 0, sellWhenOut: false }, 1)).toBe(true);
    expect(isOfferOutOfStock({ available: 0, reserved: 0, sellWhenOut: true }, 1)).toBe(false);
    expect(isOfferOutOfStock(null, 1)).toBe(true);
    expect(isOfferOutOfStock(undefined, 1)).toBeNull();
  });
});

describe('OfferForm — offre existante', () => {
  it('chargement, puis valeurs en dirhams ; clé figée après activation', async () => {
    api.get.mockResolvedValue(detail({ status: 'active' }));
    showExisting();
    expect(screen.getByTestId('offre-chargement')).toBeInTheDocument();
    await loaded();
    expect(field(PRICE)).toHaveValue('99');
    expect(field(PRICE_WITH_CODE)).toHaveValue('59');
    expect(field(/^Clé \(figée\)/u)).toBeDisabled();
    expect(screen.getByTestId('offre-etat')).toHaveTextContent('Active');
  });

  it('offre servie : prix verrouillé, dit pourquoi ; l\'enregistrement n\'envoie ni lignes ni clé', async () => {
    api.get.mockResolvedValue(detail({ status: 'active' }, SERVING));
    api.update.mockResolvedValue({ offer: offer({ status: 'active', name: 'Duo maman bis' }) });
    showExisting();
    await loaded();
    expect(screen.getByTestId('offre-prix-verrouille')).toHaveTextContent('Le prix est verrouillé pendant l\'expérience Premier test duo. Dupliquez l\'offre pour tester un autre prix.');
    for (const label of [PRICE, PRICE_WITH_CODE, REFERENCE, 'Quantité']) expect(field(label)).toBeDisabled();
    type(NAME, 'Duo maman bis');
    fireEvent.click(screen.getByTestId('offre-enregistrer'));
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    const [id, body] = api.update.mock.calls[0] ?? [];
    expect(id).toBe('uof_duo00001');
    expect(body).toMatchObject({ name: 'Duo maman bis', expectedUpdatedAt: UPDATED_AT });
    expect(body).not.toHaveProperty('lines');
    expect(body).not.toHaveProperty('key');
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('changer les conditions d\'une offre servie : confirmation qui nomme l\'expérience, puis enregistrement', async () => {
    api.get.mockResolvedValue(detail({ status: 'active' }, SERVING));
    api.update.mockResolvedValue({ offer: offer({ status: 'active' }) });
    showExisting();
    await loaded();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Français' }));
    fireEvent.click(screen.getByTestId('offre-enregistrer'));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('Cette offre est servie par Premier test duo. Le changement s\'applique aux prochaines visiteuses et sera noté au journal.');
    expect(api.update).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByTestId('upsell-confirm-ok'));
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(api.update.mock.calls[0]?.[1].eligibility.locales).toEqual(['ar']);
  });

  it('activer : confirmation, puis PATCH status active', async () => {
    api.get.mockResolvedValue(detail());
    api.update.mockResolvedValue({ offer: offer({ status: 'active' }) });
    showExisting();
    await loaded();
    fireEvent.click(screen.getByTestId('offre-activer'));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('Activer Duo maman ? L\'offre pourra être servie dès qu\'une expérience en cours l\'utilise.');
    expect(api.update).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Activer' }));
    await waitFor(() => expect(api.update).toHaveBeenCalledWith('uof_duo00001', { status: 'active', expectedUpdatedAt: UPDATED_AT }));
    await waitFor(() => expect(screen.getByTestId('offre-etat')).toHaveTextContent('Active'));
  });

  it('archiver une offre servie : refus 409 rendu avec le nom de l\'expérience', async () => {
    api.get.mockResolvedValue(detail({ status: 'active' }, SERVING));
    api.update.mockRejectedValue(new UpsellApiError('upsell_offer_in_use', 409, 'en service', { servedBy: [{ name: 'Premier test duo' }] }));
    showExisting();
    await loaded();
    fireEvent.click(screen.getByTestId('offre-archiver'));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Archiver Duo maman ? Elle ne pourra plus être choisie dans une nouvelle expérience. Ses commandes passées restent lisibles.');
    fireEvent.click(screen.getByTestId('upsell-confirm-ok'));
    expect(await screen.findByTestId('offre-echec')).toHaveTextContent('Cette offre est utilisée par l\'expérience Premier test duo. Arrêtez l\'expérience d\'abord.');
  });

  it('refus du serveur : le texte de son code ; les saisies restent à l\'écran', async () => {
    api.get.mockResolvedValue(detail());
    showExisting();
    await loaded();
    type(NAME, 'Nom en cours de saisie');
    const cases: Array<[UpsellApiError, string]> = [
      [new UpsellApiError('upsell_stale_version', 409, 'périmé'), 'Cet objet a été modifié ailleurs. Rechargez pour voir sa version.'],
      [new UpsellApiError('validation_failed', 422, 'refus', { rules: ['SKU-EXISTE'] }), 'La variante choisie n\'existe plus ou n\'est plus active.'],
      [new UpsellApiError('validation_failed', 422, 'refus', { rules: ['DC4'] }), 'Le libellé CRM ne peut pas être le titre du produit principal'],
      [new UpsellApiError('upsell_key_taken', 409, 'prise'), 'Cette clé est déjà prise.'],
      [new UpsellApiError('upsell_forbidden', 403, 'non'), 'Votre rôle ne permet pas cette action.'],
      [new UpsellApiError('network_error', 0, 'coupure'), 'L\'enregistrement n\'a pas abouti. Rien n\'a changé.'],
    ];
    for (const [error, message] of cases) {
      api.update.mockRejectedValueOnce(error);
      fireEvent.click(screen.getByTestId('offre-enregistrer'));
      await waitFor(() => expect(screen.getByTestId('offre-echec')).toHaveTextContent(message));
      expect(field(NAME)).toHaveValue('Nom en cours de saisie');
      expect(screen.getByTestId('offre-enregistrer')).toBeEnabled();
    }
  });

  it('droits : sans write, lecture seule ; sans publish, pas d\'activation ; sans delete, pas de suppression', async () => {
    api.get.mockResolvedValue(detail());
    const first = showExisting({ canWrite: false, canPublish: false, canDelete: false });
    await loaded();
    expect(field(NAME)).toBeDisabled();
    for (const id of ['offre-enregistrer', 'offre-activer', 'offre-archiver', 'offre-supprimer']) expect(screen.queryByTestId(id)).toBeNull();
    first.unmount();

    showExisting({ canPublish: false, canDelete: false });
    await loaded();
    expect(screen.getByTestId('offre-enregistrer')).toBeInTheDocument();
    expect(screen.queryByTestId('offre-activer')).toBeNull();
    expect(screen.queryByTestId('offre-supprimer')).toBeNull();
    expect(screen.getByTestId('offre-archiver')).toBeInTheDocument();
  });

  it('supprimer un brouillon : confirmation, DELETE, puis retour proposé vers la liste', async () => {
    api.get.mockResolvedValue(detail());
    api.remove.mockResolvedValue({ deleted: { id: 'uof_duo00001' } });
    showExisting();
    await loaded();
    fireEvent.click(screen.getByTestId('offre-supprimer'));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Supprimer définitivement le brouillon Duo maman ?');
    fireEvent.click(screen.getByTestId('upsell-confirm-ok'));
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith('uof_duo00001'));
    expect(within(await screen.findByTestId('offre-supprimee')).getByRole('link', { name: 'Offres' })).toHaveAttribute('href', '/admin/upsell/offers');
  });

  it('lecture en échec : « Réessayer » ; offre introuvable : retour à la liste', async () => {
    api.get.mockRejectedValueOnce(new Error('panne')).mockResolvedValueOnce(detail());
    const first = showExisting();
    const error = await screen.findByTestId('offre-erreur-chargement');
    expect(error).toHaveTextContent('La liste n\'a pas pu être chargée.');
    fireEvent.click(within(error).getByRole('button', { name: 'Réessayer' }));
    await waitFor(() => expect(field(NAME)).toHaveValue('Duo maman'));
    first.unmount();

    api.get.mockRejectedValueOnce(new UpsellApiError('upsell_not_found', 404, 'inconnue'));
    showExisting();
    expect(await screen.findByTestId('offre-erreur-chargement')).toHaveTextContent('Cet objet n\'existe plus.');
  });

  it('blocs vides d\'une offre neuve ; dépendances listées avec leurs liens', async () => {
    api.get.mockResolvedValue(
      detail({ status: 'active' }, { ...SERVING, presentations: [{ id: 'upr_1', name: 'Maman ou sœur', version: 2, status: 'published' }] as unknown as OfferDetail['presentations'] }),
    );
    showExisting();
    await loaded();
    expect(within(screen.getByTestId('offre-panneau-presentations')).getByRole('link', { name: 'Maman ou sœur · v2' })).toHaveAttribute('href', '/admin/upsell/presentations/upr_1');
    expect(screen.getByTestId('offre-panneau-presentations')).toHaveTextContent('Publiée');
    expect(within(screen.getByTestId('offre-panneau-experiences')).getByRole('link', { name: 'Premier test duo' })).toHaveAttribute('href', '/admin/upsell/experiments/uex_1');
    cleanup();
    showNew();
    expect(screen.getByTestId('offre-panneau-presentations')).toHaveTextContent('Aucune pour l\'instant.');
    expect(screen.getByTestId('offre-panneau-experiences')).toHaveTextContent('Aucune pour l\'instant.');
  });

  it('dans l\'assistant (embedded) : seulement l\'enregistrement, valeurs du brief préremplies, libellé du bouton fourni', () => {
    showNew({ embedded: true, saveLabel: 'Continuer', defaults: { name: 'Duo maman', key: 'duo-maman', price: '99', priceWithCode: '59', compareAt: '99', crmLabel: 'Kit duo' } });
    expect(field(NAME)).toHaveValue('Duo maman');
    expect(field(PRICE_WITH_CODE)).toHaveValue('59');
    expect(screen.getByTestId('offre-enregistrer')).toHaveTextContent('Continuer');
    expect(screen.queryByTestId('offre-panneau-presentations')).toBeNull();
    expect(screen.queryByTestId('offre-activer')).toBeNull();
  });

  describe('variante de départ = le kit lu en base (CO-39)', () => {
    const SERUM: OfferVariantOption = { sku: 'SERUM-30', label: 'Sérum — 30 ml', priceCents: 14900 };
    const KIT_GRAND: OfferVariantOption = { sku: 'KIT-EN-BASE-200', label: 'Kit FemiGlow — 200 ml', priceCents: 24900, isKit: true };

    it('le kit est proposé d\'office même s\'il n\'est pas le premier produit de la liste ; c\'est son SKU qui part', async () => {
      api.create.mockResolvedValue({ offer: { id: 'uof_neuve0001' } });
      showNew({ variants: [SERUM, KIT_GRAND], defaults: { name: 'Duo', key: 'duo', price: '99', crmLabel: 'Kit duo' } });
      expect(field(/^Produit et variante/u)).toHaveValue('KIT-EN-BASE-200');
      fireEvent.click(screen.getByTestId('offre-enregistrer'));
      await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
      expect(api.create.mock.calls[0]?.[0].lines[0].sku).toBe('KIT-EN-BASE-200');
    });

    it('kit introuvable en base : aucune variante devinée, le champ est à choisir et rien n\'est envoyé sans lui', () => {
      showNew({ variants: [SERUM], defaults: { name: 'Duo', key: 'duo', price: '99', crmLabel: 'Kit duo' } });
      expect(field(/^Produit et variante/u)).toHaveValue('');
      fireEvent.click(screen.getByTestId('offre-enregistrer'));
      expect(api.create).not.toHaveBeenCalled();
    });

    it('defaultOfferSku : le kit, sinon rien ; aucun SKU écrit en dur dans le formulaire ni dans l\'assistant', async () => {
      expect(defaultOfferSku([SERUM, KIT_GRAND])).toBe('KIT-EN-BASE-200');
      expect(defaultOfferSku([SERUM])).toBe('');
      expect(defaultOfferSku([])).toBe('');
      const { readFileSync } = await import('node:fs');
      const { dirname, join } = await import('node:path');
      const { fileURLToPath } = await import('node:url');
      const here = dirname(fileURLToPath(import.meta.url));
      for (const file of ['OfferForm.tsx', 'SetupWizard.tsx']) {
        expect(readFileSync(join(here, file), 'utf8')).not.toMatch(/FEMI-|variants\[0\]/u);
      }
    });
  });

  it('style stone, aucune violation axe', async () => {
    const { container } = showNew();
    fillBrief();
    const classes = [...container.querySelectorAll('[class]')].map((node) => node.getAttribute('class') ?? '').join(' ');
    expect(classes).toMatch(/border-stone-200/u);
    expect(classes).not.toMatch(/(?:bg|text|border|ring)-(?:encre|sauge|ivoire|sable|grenat)/u);
    await expectNoAxeViolations(container);
  });
});

describe('OffersList — filtre dans l\'URL, états vides et erreurs', () => {
  const active = offer({ id: 'uof_active01', key: 'duo-maman', status: 'active' });
  const draft = offer({ id: 'uof_draft001', key: 'duo-60', name: 'Duo 60', lines: [{ sku: 'FEMI-KIT-100', quantity: 1, unitPriceCents: 6000, unitPriceWithCodeCents: null, compareAtUnitPriceCents: null, compareAtSource: 'main_net' }] });
  const archived = offer({ id: 'uof_archiv01', key: 'ancienne', name: 'Ancienne', status: 'archived' });
  const showList = (props: Partial<Parameters<typeof OffersList>[0]> = {}) => render(<OffersList status={null} canWrite canPublish canDelete {...props} />);
  const serveList = (items: OfferWire[]) => {
    api.list.mockResolvedValue({ items, total: items.length });
    api.get.mockImplementation(async (id: string) => ({ offer: items.find((item) => item.id === id), served: id === active.id, servedBy: id === active.id ? SERVING.servedBy : [], presentations: id === active.id ? [{}, {}, {}] : [] }));
  };
  const ready = () => waitFor(() => expect(screen.queryByTestId('offres-chargement')).toBeNull());

  it('filtre : lu dans l\'URL, passé à la route ; les états sont des liens', async () => {
    expect(parseUpsellOfferStatus('active')).toBe('active');
    expect(parseUpsellOfferStatus('inconnu')).toBeNull();
    expect(parseUpsellOfferStatus(undefined)).toBeNull();
    serveList([draft]);
    showList({ status: 'draft' });
    await ready();
    expect(api.list).toHaveBeenCalledWith({ status: 'draft' });
    const filter = within(screen.getByTestId('offres-filtre'));
    expect(filter.getByRole('link', { name: 'Brouillon' })).toHaveAttribute('aria-current', 'true');
    expect(filter.getByRole('link', { name: 'Active' })).toHaveAttribute('href', '/admin/upsell/offers?status=active');
    expect(filter.getByRole('link', { name: 'Tous' })).toHaveAttribute('href', '/admin/upsell/offers');
  });

  it('tri : actives, brouillons, archivées ; colonnes : prix, conditions, présentations, expérience', async () => {
    expect(sortUpsellOffers([archived, draft, active]).map((item) => item.key)).toEqual(['duo-maman', 'duo-60', 'ancienne']);
    serveList([archived, draft, active]);
    showList({ stock: { 'FEMI-KIT-100': { available: 1, reserved: 0, sellWhenOut: false } } });
    await ready();
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows.map((row) => row.getAttribute('data-testid'))).toEqual(['offre-ligne-duo-maman', 'offre-ligne-duo-60', 'offre-ligne-ancienne']);
    const first = rows[0] as HTMLElement;
    expect(text(first)).toContain('Unité supplémentaire');
    expect(text(first)).toContain('1 × Kit duo');
    expect(text(first)).toContain('59 MAD avec code · 99 MAD sans');
    expect(text(first)).toContain('Toutes');
    expect(within(first).getByRole('link', { name: '3' })).toHaveAttribute('href', '/admin/upsell/presentations?offer=uof_active01');
    expect(within(first).getByRole('link', { name: 'Premier test duo' })).toHaveAttribute('href', '/admin/upsell/experiments/uex_1');
    expect(screen.getByTestId('offre-rupture-duo-maman')).toHaveTextContent('Produit en rupture');
    expect(text(rows[1] as HTMLElement)).toContain('60 MAD');
    expect(summarizeOfferConditions(offer({ eligibility: { locales: ['ar'], devices: ['mobile', 'tablet'], coupon: 'with', cities: { mode: 'all', slugs: [] }, mainSkus: [] } }))).toBe('العربية · Mobile · Avec code');
  });

  it('aucune offre : texte de la fiche, « Nouvelle offre » et « Mise en place guidée »', async () => {
    serveList([]);
    showList();
    await ready();
    const empty = screen.getByTestId('offres-vide');
    expect(empty).toHaveTextContent('Aucune offre. Une offre dit ce qui est ajouté à la commande et à quel prix.');
    expect(within(empty).getByRole('link', { name: 'Nouvelle offre' })).toHaveAttribute('href', '/admin/upsell/offers/new');
    expect(within(empty).getByRole('link', { name: 'Mise en place guidée' })).toHaveAttribute('href', '/admin/upsell/setup');
  });

  it('filtre sans résultat : « Aucune offre dans cet état. » + « Effacer le filtre »', async () => {
    serveList([]);
    showList({ status: 'archived' });
    await ready();
    const empty = screen.getByTestId('offres-vide');
    expect(empty).toHaveTextContent('Aucune offre dans cet état.');
    expect(within(empty).getByRole('link', { name: 'Effacer le filtre' })).toHaveAttribute('href', '/admin/upsell/offers');
  });

  it('chargement échoué : « La liste n\'a pas pu être chargée. » + « Réessayer »', async () => {
    api.list.mockRejectedValueOnce(new Error('panne'));
    showList();
    const error = await screen.findByTestId('offres-erreur');
    expect(error).toHaveTextContent('La liste n\'a pas pu être chargée.');
    serveList([draft]);
    fireEvent.click(within(error).getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByTestId('offre-ligne-duo-60')).toBeInTheDocument();
  });

  it('archiver une offre servie : confirmation, puis refus 409 avec le nom de l\'expérience', async () => {
    serveList([active]);
    api.update.mockRejectedValue(new UpsellApiError('upsell_offer_in_use', 409, 'en service', {}));
    showList();
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'Archiver' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Archiver Duo maman ?');
    expect(api.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('upsell-confirm-ok'));
    expect(await screen.findByTestId('offres-echec')).toHaveTextContent('Cette offre est utilisée par l\'expérience Premier test duo. Arrêtez l\'expérience d\'abord.');
  });

  it('dupliquer : brouillon neuf sous la clé suffixée -copie, puis ouverture', async () => {
    serveList([active]);
    api.create.mockResolvedValue({ offer: offer({ id: 'uof_copie001' }) });
    showList();
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'Dupliquer' }));
    await waitFor(() => expect(api.create).toHaveBeenCalledWith({ duplicateFrom: 'uof_active01', key: 'duo-maman-copie' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/admin/upsell/offers/uof_copie001'));
  });

  it('boutons interdits masqués : sans write ni publish ni delete, seulement « Ouvrir »', async () => {
    serveList([active, draft]);
    showList({ canWrite: false, canPublish: false, canDelete: false });
    await ready();
    expect(screen.queryByTestId('offres-nouvelle')).toBeNull();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getAllByRole('link', { name: 'Ouvrir' })).toHaveLength(2);
  });
});
