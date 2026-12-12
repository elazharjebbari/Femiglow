/**
 * CO-33 — pages de l'atelier : la garde d'entrée reste `requireUpsell` (elle
 * journalise le refus), ce que la page affiche ou grise se lit par `canUpsell`
 * (aucun journal). Un rôle en lecture seule qui parcourt l'atelier ne doit plus
 * écrire `upsell.admin.forbidden` à chaque page.
 *
 * La garde est doublée : `requireUpsell` lève hors des droits du rôle et note
 * chaque refus, comme la vraie écrit le journal. Les composants sont doublés :
 * seuls les droits passés en propriétés sont jugés.
 */
import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const guard = vi.hoisted(() => ({
  role: [] as string[],
  /** Refus que la vraie garde aurait journalisés (`upsell.admin.forbidden`). */
  refused: [] as string[],
  required: [] as string[],
  asked: [] as string[],
  props: {} as Record<string, Record<string, unknown>>,
}));
/** Doublure d'un composant : garde ses propriétés, rend ses enfants. */
const stub = vi.hoisted(() => (name: string) => (props: Record<string, unknown>) => {
  guard.props[name] = props;
  return (props.children ?? null) as ReactNode;
});

vi.mock('@/lib/upsell/admin/guard', () => ({
  requireUpsell: async (action: string) => {
    guard.required.push(action);
    if (!guard.role.includes(action)) {
      guard.refused.push(action);
      throw new Error('upsell_forbidden');
    }
    return { email: 'admin@example.test', adminId: 'adm_1' };
  },
  canUpsell: async (action: string) => {
    guard.asked.push(action);
    return guard.role.includes(action);
  },
}));
vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: async () => ({ email: 'admin@example.test', adminId: 'adm_1' }) }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));

vi.mock('@/components/admin/AdminShell', () => ({ AdminShell: stub('AdminShell') }));
vi.mock('@/components/admin/upsell/UpsellTabs', () => ({ UpsellTabs: stub('UpsellTabs'), UpsellBreadcrumb: stub('UpsellBreadcrumb'), UPSELL_ADMIN_ROOT: '/admin/upsell' }));
vi.mock('@/components/admin/upsell/Overview', () => ({ Overview: stub('Overview') }));
vi.mock('@/components/admin/upsell/SettingsForm', () => ({ SettingsForm: stub('SettingsForm') }));
vi.mock('@/components/admin/upsell/OffersList', () => ({ OffersList: stub('OffersList') }));
vi.mock('@/components/admin/upsell/OfferForm', () => ({ OfferForm: stub('OfferForm') }));
vi.mock('@/components/admin/upsell/ExperimentsList', () => ({ ExperimentsList: stub('ExperimentsList'), UPSELL_DEFAULT_STRATEGY: 'test_and_roll' }));
vi.mock('@/components/admin/upsell/SetupWizard', () => ({ SetupWizard: stub('SetupWizard') }));
vi.mock('@/components/admin/upsell/PresentationsList', () => ({ PresentationsList: stub('PresentationsList') }));
vi.mock('@/components/admin/upsell/PresentationEditor', () => ({ PresentationEditor: stub('PresentationEditor') }));
// Lectures en base des pages : en panne ici, chaque page a son repli.
vi.mock('@/lib/upsell/db/repos/experiments', () => ({ upsellExperimentsRepo: { list: async () => [] } }));
vi.mock('@/lib/upsell/db/repos/offers', () => ({ upsellOffersRepo: { list: async () => [], getById: async () => null } }));
vi.mock('@/lib/upsell/db/repos/settings', () => ({
  requireUpsellDb: () => {
    throw new Error('sans base');
  },
}));
vi.mock('@/lib/upsell/serve', () => ({ readUpsellStock: async () => ({}) }));

import AdminUpsellLayout from '../layout';
import AdminUpsellPage from '../page';
import AdminUpsellSettingsPage from '../settings/page';
import AdminUpsellOffersPage from '../offers/page';
import AdminUpsellOfferPage from '../offers/[id]/page';
import AdminUpsellExperimentsPage from '../experiments/page';
import AdminUpsellSetupPage from '../setup/page';
import AdminUpsellPresentationsPage from '../presentations/page';
import AdminUpsellPresentationEditorPage from '../presentations/[id]/page';

const show = async (element: Promise<ReactElement> | ReactElement): Promise<string> => renderToStaticMarkup(await element);

beforeEach(() => {
  Object.assign(guard, { role: [], refused: [], required: [], asked: [], props: {} });
});

const PAGES: Array<[string, () => Promise<ReactElement> | ReactElement, string, Record<string, unknown>]> = [
  ['coquille', () => AdminUpsellLayout({ children: null }), 'UpsellTabs', { canWrite: false }],
  ['vue d\'ensemble', () => AdminUpsellPage({ searchParams: {} }), 'Overview', { canWrite: false, canPublish: false }],
  ['réglages', () => AdminUpsellSettingsPage(), 'SettingsForm', { canPublish: false }],
  ['offres', () => AdminUpsellOffersPage({ searchParams: {} } as never), 'OffersList', { canWrite: false, canPublish: false, canDelete: false }],
  ['offre', () => AdminUpsellOfferPage({ params: { id: 'uof_abcdefgh' } }), 'OfferForm', { canWrite: false, canPublish: false, canDelete: false }],
  ['expériences', () => AdminUpsellExperimentsPage(), 'ExperimentsList', { canWrite: false }],
];

describe('atelier — rôle en lecture seule (upsell: read)', () => {
  it.each(PAGES)('%s : la page s\'affiche, tout est grisé, aucun refus journalisé', async (_name, page, component, expected) => {
    guard.role = ['read'];
    await show(page());
    expect(guard.props[component]).toMatchObject(expected);
    expect(guard.refused).toEqual([]);
    // La garde d'entrée ne demande que `read` ; le reste passe par la lecture muette.
    expect(guard.required).toEqual(['read']);
    expect(guard.asked.length).toBeGreaterThan(0);
    expect(guard.asked).not.toContain('read');
  });

  it('présentations (liste et éditeur) : droits lus sans journal, la coquille garde l\'entrée', async () => {
    guard.role = ['read'];
    await show(AdminUpsellPresentationsPage());
    await show(AdminUpsellPresentationEditorPage({ params: { id: 'upr_abcdefgh' } }));
    expect(guard.props.PresentationsList).toMatchObject({ rights: { write: false, publish: false, delete: false } });
    expect(guard.props.PresentationEditor).toMatchObject({ rights: { write: false, publish: false, delete: false } });
    expect(guard.required).toEqual([]);
    expect(guard.refused).toEqual([]);
    expect(guard.asked).toEqual(['write', 'publish', 'delete', 'write', 'publish', 'delete']);
  });
});

describe('atelier — gardes d\'entrée conservées', () => {
  it.each(PAGES)('%s : sans upsell:read, renvoi vers /admin et refus journalisé par requireUpsell', async (_name, page) => {
    guard.role = [];
    await expect(show(page())).rejects.toThrow('REDIRECT /admin');
    expect(guard.refused).toEqual(['read']);
    expect(guard.asked).toEqual([]);
  });

  it('mise en place guidée : entrer sans write est un refus d\'entrée (journalisé), publish est lu sans journal', async () => {
    guard.role = ['read'];
    await expect(show(AdminUpsellSetupPage({ searchParams: {} }))).rejects.toThrow('REDIRECT /admin/upsell');
    expect(guard.refused).toEqual(['write']);
    Object.assign(guard, { role: ['read', 'write'], refused: [], required: [], asked: [] });
    await show(AdminUpsellSetupPage({ searchParams: {} }));
    expect(guard.props.SetupWizard).toMatchObject({ rights: { write: true, publish: false } });
    expect(guard.required).toEqual(['read', 'write']);
    expect(guard.asked).toEqual(['publish']);
    expect(guard.refused).toEqual([]);
  });

  it('rôle complet : tous les gestes offerts', async () => {
    guard.role = ['read', 'write', 'publish', 'delete'];
    await show(AdminUpsellOffersPage({ searchParams: {} } as never));
    expect(guard.props.OffersList).toMatchObject({ canWrite: true, canPublish: true, canDelete: true });
    expect(guard.refused).toEqual([]);
  });
});
