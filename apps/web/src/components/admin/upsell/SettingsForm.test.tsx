/**
 * UPS-049 — réglages de l'upsell (05-back-office/ecrans/reglages.md).
 *   - l'interrupteur demande une confirmation qui dit ce que voient les clientes ;
 *   - il n'affiche jamais un état que le serveur n'a pas confirmé ;
 *   - bornes : part témoin de 5 à 50, garde-fou de 0,5 à 5 points (rangé en points de base) ;
 *   - sans le droit publish : lecture seule.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { expectNoAxeViolations } from '@/test/axe';

import { UpsellApiError, type SettingsResult } from './api';
import { guardrailToPoints, parseGuardrailPoints, parseHoldoutPct, SettingsForm } from './SettingsForm';

const api = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn(), experiments: vi.fn() }));

vi.mock('./api', async (importOriginal) => {
  const original = await importOriginal<typeof import('./api')>();
  return {
    ...original,
    upsellApi: {
      ...original.upsellApi,
      settings: { get: api.get, update: api.update },
      experiments: { ...original.upsellApi.experiments, list: api.experiments },
    },
  };
});

const UPDATED_AT = '2026-12-05T08:02:00.000Z';
const result = (over: Record<string, unknown> = {}, serverSwitch: 'on' | 'off' = 'on'): SettingsResult =>
  ({
    settings: { id: 'default', enabled: true, holdoutDefaultPct: 10, guardrailDropBp: 150, updatedAt: UPDATED_AT, updatedBy: 'adm_1', ...over },
    serverSwitch,
  }) as unknown as SettingsResult;

function serve(initial: SettingsResult = result(), running: string | null = 'Premier test duo') {
  api.get.mockResolvedValue(initial);
  api.experiments.mockResolvedValue({ items: running ? [{ id: 'uex_1', name: running }] : [], total: running ? 1 : 0 });
}

const show = (canPublish = true) => render(<SettingsForm canPublish={canPublish} />);
const toggle = () => screen.findByRole('switch', { name: 'Upsell en service' });

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('SettingsForm — interrupteur général', () => {
  it('couper : la confirmation dit ce que verront les clientes ; rien ne part avant « Couper »', async () => {
    serve();
    api.update.mockResolvedValue(result({ enabled: false, updatedAt: '2026-12-10T12:00:00.000Z' }));
    show();
    expect(screen.getByTestId('reglages-chargement')).toBeInTheDocument();
    const control = await toggle();
    expect(control).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(control);
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('Couper l\'upsell ? Plus aucune cliente ne verra d\'encadré, dès maintenant. Les commandes déjà passées ne changent pas.');
    expect(api.update).not.toHaveBeenCalled();
    // Tant que le serveur n'a pas répondu, l'interrupteur garde sa position réelle.
    expect(control).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Couper' }));
    await waitFor(() => expect(api.update).toHaveBeenCalledWith({ enabled: false, expectedUpdatedAt: UPDATED_AT }));
    await waitFor(() => expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false'));
    expect(screen.getByTestId('reglages-interrupteur-etat')).toHaveTextContent('Non');
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('annuler : aucun appel, l\'état ne change pas', async () => {
    serve();
    show();
    fireEvent.click(await toggle());
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(api.update).not.toHaveBeenCalled();
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  });

  it('remettre en service : nomme l\'expérience qui recommencera à recevoir des fiches', async () => {
    serve(result({ enabled: false }));
    api.update.mockResolvedValue(result({ enabled: true }));
    show();
    fireEvent.click(await toggle());
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('Remettre l\'upsell en service ? L\'expérience Premier test duo recommencera à recevoir des fiches.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remettre en service' }));
    await waitFor(() => expect(api.update).toHaveBeenCalledWith({ enabled: true, expectedUpdatedAt: UPDATED_AT }));
    await waitFor(() => expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true'));
  });

  it('remettre en service sans expérience en cours : dit que rien ne sera affiché', async () => {
    serve(result({ enabled: false }), null);
    show();
    fireEvent.click(await toggle());
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Aucune expérience n\'est en cours : rien ne sera affiché tant que vous n\'en lancez pas une.');
  });

  it('écriture refusée : message, l\'interrupteur revient à sa position réelle, « Réessayer » renvoie la même demande', async () => {
    serve();
    api.update.mockRejectedValueOnce(new UpsellApiError('internal_error', 500, 'panne')).mockResolvedValueOnce(result({ enabled: false }));
    show();
    fireEvent.click(await toggle());
    fireEvent.click(screen.getByRole('button', { name: 'Couper' }));
    const failure = await screen.findByTestId('reglages-echec');
    expect(failure).toHaveTextContent('Le réglage n\'a pas été enregistré. L\'état en service n\'a pas changé.');
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('reglages-interrupteur-etat')).toHaveTextContent('Oui');

    fireEvent.click(within(failure).getByRole('button', { name: 'Réessayer' }));
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
    expect(api.update).toHaveBeenLastCalledWith({ enabled: false, expectedUpdatedAt: UPDATED_AT });
    await waitFor(() => expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false'));
    expect(screen.queryByTestId('reglages-echec')).toBeNull();
  });

  it('refus du serveur avec un code connu : son texte (droit, version)', async () => {
    serve();
    api.update.mockRejectedValueOnce(new UpsellApiError('upsell_stale_version', 409, 'périmé'));
    show();
    fireEvent.click(await toggle());
    fireEvent.click(screen.getByRole('button', { name: 'Couper' }));
    expect(await screen.findByTestId('reglages-echec')).toHaveTextContent('Cet objet a été modifié ailleurs. Rechargez pour voir sa version.');
  });

  it('variable du serveur qui ne vaut pas on : bandeau et état en lecture seule', async () => {
    serve(result({}, 'off'));
    show();
    await toggle();
    expect(screen.getByTestId('reglages-serveur-off')).toHaveTextContent('La variable du serveur CHECKOUT_UPSELL ne vaut pas on : le service est coupé. L\'interrupteur ci-dessous n\'a pas d\'effet tant qu\'elle n\'est pas posée à on sur le serveur.');
    expect(screen.getByTestId('reglages-serveur')).toHaveTextContent('Variable du serveur (CHECKOUT_UPSELL) : service coupé par le serveur (la variable ne vaut pas on)');
  });

  it('variable du serveur permise : le libellé dit que le service est autorisé, sans le mot « actif »', async () => {
    serve(result({}, 'on'));
    show();
    await toggle();
    expect(screen.queryByTestId('reglages-serveur-off')).toBeNull();
    const line = screen.getByTestId('reglages-serveur');
    expect(line).toHaveTextContent('Variable du serveur (CHECKOUT_UPSELL) : service autorisé');
    expect(line.textContent).not.toMatch(/actif|coupe-circuit/i);
  });
});

describe('SettingsForm — valeurs par défaut', () => {
  it('hors bornes : message sous le champ, aucun appel', async () => {
    serve();
    show();
    await toggle();
    fireEvent.change(screen.getByLabelText('Part témoin gardée après une bascule'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('Garde-fou : baisse tolérée du taux de commande'), { target: { value: '6' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    const alerts = screen.getAllByRole('alert').map((node) => node.textContent);
    expect(alerts).toEqual(['Entre 5 et 50.', 'Entre 0,5 et 5 points.']);
    expect(screen.getByLabelText('Part témoin gardée après une bascule')).toHaveAttribute('aria-invalid', 'true');
    expect(api.update).not.toHaveBeenCalled();
  });

  it('garde-fou saisi en points, rangé en points de base ; pendant une expérience : confirmation d\'abord', async () => {
    serve();
    api.update.mockResolvedValue(result({ guardrailDropBp: 200, holdoutDefaultPct: 15 }));
    show();
    await toggle();
    fireEvent.change(screen.getByLabelText('Part témoin gardée après une bascule'), { target: { value: '15' } });
    fireEvent.change(screen.getByLabelText('Garde-fou : baisse tolérée du taux de commande'), { target: { value: '2,0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('Le nouveau seuil s\'applique à l\'expérience en cours dès la prochaine heure. Le changement sera noté dans son journal.');
    expect(api.update).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(api.update).toHaveBeenCalledWith({ holdoutDefaultPct: 15, guardrailDropBp: 200, expectedUpdatedAt: UPDATED_AT }));
    expect(await screen.findByTestId('reglages-note')).toHaveTextContent('Réglages enregistrés.');
    expect(screen.getByLabelText('Garde-fou : baisse tolérée du taux de commande')).toHaveValue('2,0');
  });

  it('part témoin seule, ou sans expérience en cours : enregistrement direct ; rien de changé : aucun appel', async () => {
    serve(result(), null);
    api.update.mockResolvedValue(result({ guardrailDropBp: 50 }));
    show();
    await toggle();
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(api.update).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Garde-fou : baisse tolérée du taux de commande'), { target: { value: '0.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(api.update).toHaveBeenCalledWith({ guardrailDropBp: 50, expectedUpdatedAt: UPDATED_AT }));
  });

  it('conversions : points ↔ points de base, bornes', () => {
    expect(parseGuardrailPoints('1,5')).toBe(150);
    expect(parseGuardrailPoints('0.5')).toBe(50);
    expect(parseGuardrailPoints('5')).toBe(500);
    expect(parseGuardrailPoints('0,4')).toBeNull();
    expect(parseGuardrailPoints('5,1')).toBeNull();
    expect(parseGuardrailPoints('1,55')).toBeNull();
    expect(parseGuardrailPoints('')).toBeNull();
    expect(guardrailToPoints(150)).toBe('1,5');
    expect(parseHoldoutPct('5')).toBe(5);
    expect(parseHoldoutPct('50')).toBe(50);
    expect(parseHoldoutPct('51')).toBeNull();
    expect(parseHoldoutPct('10,5')).toBeNull();
  });
});

describe('SettingsForm — états et droits', () => {
  it('sans publish : lecture seule — interrupteur et champs désactivés, pas de bouton', async () => {
    serve();
    show(false);
    const control = await toggle();
    expect(control).toBeDisabled();
    expect(screen.getByLabelText('Part témoin gardée après une bascule')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
    expect(screen.getByTestId('reglages-lecture-seule')).toBeInTheDocument();
    fireEvent.click(control);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('lecture en échec : message et « Réessayer »', async () => {
    serve();
    api.get.mockRejectedValueOnce(new Error('panne'));
    show();
    const error = await screen.findByTestId('reglages-erreur-chargement');
    fireEvent.click(within(error).getByRole('button', { name: 'Réessayer' }));
    expect(await toggle()).toHaveAttribute('aria-checked', 'true');
  });

  it('dernière modification affichée ; style stone ; aucune violation axe', async () => {
    serve();
    const { container } = show();
    await toggle();
    // L'heure est celle du Maroc, d'après la base de fuseaux de la machine : seule la minute est fixée ici.
    expect(screen.getByTestId('reglages-modifie')).toHaveTextContent(/^Modifié le 05\/12\/2026 \d{2}:02 par adm_1$/u);
    const classes = [...container.querySelectorAll('[class]')].map((node) => node.getAttribute('class') ?? '').join(' ');
    expect(classes).toMatch(/border-stone-200/u);
    expect(classes).not.toMatch(/(?:bg|text|border|ring)-(?:encre|sauge|ivoire|sable|grenat)/u);
    await expectNoAxeViolations(container);
  });
});
