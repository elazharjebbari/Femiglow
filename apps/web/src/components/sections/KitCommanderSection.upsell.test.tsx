/**
 * UPS-047 — page /kit : l'expérience servie descend jusqu'au formulaire, et
 * le forçage de recette (`?upsell=<clé de bras>`, `?upsell=off`, AR21).
 * docs/upsell-duo/04-experience-cliente/integration-etape2.md §5 ;
 * 12-plans/mise-en-ligne.md (décision ML-1).
 *
 *  1. `KitCommanderSection` (navigateur) : la prop `upsell` arrive à la
 *     coquille du formulaire ; absente ou nulle, la coquille ne reçoit rien.
 *  2. `KitCommanderSectionBound` (serveur) : `loadServedUpsell` est appelé avec
 *     le panier de la page ; en erreur, la page se rend comme aujourd'hui.
 *  3. Périmètre v1 : rien d'autre que /kit ne fournit l'upsell.
 *
 * La coquille est doublée (elle a ses tests) : on lit les props qu'elle reçoit.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { shellProps, loadServedUpsell, loggerError } = vi.hoisted(() => ({
  shellProps: { last: null as Record<string, unknown> | null, renders: 0 },
  loadServedUpsell: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/lib/checkout/wizard-arrival', () => ({ arriveAtCommander: vi.fn() }));
vi.mock('@/lib/tracking/use-tracking', () => ({
  useTracking: () => ({ emit: vi.fn(), consent: {}, isReady: true }),
}));
vi.mock('@/lib/tracking/identity', () => ({ getAnonymousId: () => 'aid_test' }));
vi.mock('@/components/checkout/wizard/WizardShell', () => ({
  WizardShell: (props: Record<string, unknown>) => {
    shellProps.last = props;
    shellProps.renders += 1;
    return <div data-testid="wizard-shell" />;
  },
}));

// ── Dépendances serveur de `KitCommanderSectionBound` ───────────────────────
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('@/lib/products/public', () => ({
  KIT_PRODUCT_SLUG: 'kit-femiglow',
  // Base vide : la page retombe sur le panier de secours, comme en local.
  getKitProductCached: async () => null,
}));
vi.mock('@/lib/products/kit-display-pricing.server', () => ({
  resolveKitDisplayPricing: async () => {
    throw new Error('non appelé : produit absent');
  },
}));
vi.mock('@/lib/products/kit-hero-gallery', () => ({ getKitHeroGalleryImages: async () => [] }));
vi.mock('@/lib/checkout/kit-checkout-config.server', () => ({
  getKitCheckoutConfig: async () => ({ ctaMode: 'scroll', sheetSharePct: 50, step2V2SharePct: 100, step2AckSharePct: 0 }),
}));
vi.mock('@/lib/coupons/engine', () => ({ resolveCoupon: async () => null }));
vi.mock('@/lib/db/queries/coupon-repo', () => ({ listCoupons: async () => [] }));
vi.mock('@/lib/logging/logger', () => ({
  logger: { error: loggerError, warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/lib/upsell/serve', () => ({ loadServedUpsell }));

import { useCommanderLauncherStore } from '@/lib/checkout/commander-launcher';
import { __resetKitCheckoutExposureForTests } from '@/lib/checkout/kit-checkout-exposure';
import type { CartSnapshot } from '@/lib/checkout/schemas/common';
import { useWizardStore } from '@/lib/checkout/state/wizard-store';
import { UPSELL_FORCE_OFF_VALUE, UPSELL_FORCE_QUERY_PARAM } from '@/lib/upsell/config';
import { UPSELL_FORCE_TOKEN_QUERY_PARAM } from '@/lib/upsell/force-token';
import { upsellServedSchema, type UpsellServed } from '@/lib/upsell/contracts';

import {
  KitCommanderSection,
  UPSELL_QUERY_OFF,
  UPSELL_QUERY_PARAM,
  UPSELL_TOKEN_QUERY_PARAM,
  resolveUpsellForVisit,
  type KitCommanderSectionProps,
} from './KitCommanderSection';
import { KitCommanderSectionBound } from './KitCommanderSectionBound';

// ─────────────────────────────────────────────────────────────────────────────
// Données
// ─────────────────────────────────────────────────────────────────────────────

const EXPERIMENT = 'uex_duolancement00000001';
/** Un jeton de lien de recette a cette forme ; le navigateur ne le vérifie pas, il le transmet. */
const TOKEN = 'Zm9yY2UtdG9rZW4tZGUtdGVzdC0wMTIzNDU2Nzg5YWJjZGVm';
const ARM_A = 'uar_brasa000000000000001';
const ARM_CONTROL = 'uar_temoin00000000000001';
const OFFER = 'uof_duomaman000000000001';
const PRESENTATION = 'upr_cartecase00000000001';

const SERVED: UpsellServed = {
  experimentId: EXPERIMENT,
  experimentKey: 'duo-lancement',
  placement: 'step2_inline',
  forcedArmKey: null,
  arms: [
    { armId: ARM_CONTROL, key: 'temoin', isControl: true, presentationId: null },
    { armId: ARM_A, key: 'a', isControl: false, presentationId: PRESENTATION },
  ],
  presentations: [
    {
      presentationId: PRESENTATION,
      offerId: OFFER,
      template: 'carte_case',
      placement: 'step2_inline',
      content: {
        fr: {
          titre: 'Un 2e kit pour maman ou ma sœur',
          prix: '+{{prix}}',
          assurance: 'Même colis, même livraison.',
          titre_coche: '2e kit ajouté',
          detail_coche: '{{nb_kits}} kits · {{total}} + livraison',
        },
      },
      style: { fond: 'ivoire', bordure: 'fine', accent: 'sauge_profond' },
      media: null,
    },
  ],
  offers: [
    {
      offerId: OFFER,
      key: 'duo-maman',
      type: 'extra_unit',
      crmLabel: 'Kit duo',
      currency: 'MAD',
      maxPerOrder: 1,
      lines: [
        {
          sku: 'FEMI-KIT-100',
          variantId: 'pvar_0c01jxc1yn4kjp3b',
          quantity: 1,
          unitPriceCents: 9900,
          unitPriceWithCodeCents: 5900,
          compareAtUnitPriceCents: null,
          compareAtSource: 'main_net',
          priceQuote: 'eyJ2IjoxLCJrIjoidXBzZWxsIn0.exemple',
        },
      ],
      mainSkus: [],
    },
  ],
};

const CART: CartSnapshot = {
  items: [{ variantId: 'pv', sku: 'FEMI-KIT-100', name: 'Kit', quantity: 1, unitPriceCents: 19900 }],
  totalCents: 19900,
  currency: 'MAD',
};

function setSearch(search: string) {
  window.history.replaceState(null, '', `/kit${search}`);
}

function renderSection(upsell?: UpsellServed | null, extra: Partial<KitCommanderSectionProps> = {}) {
  const props = upsell === undefined ? {} : { upsell };
  return render(<KitCommanderSection initialCart={CART} wizardLanguage="fr" {...props} {...extra} />);
}

const receivedUpsell = () => shellProps.last?.upsell as UpsellServed | null | undefined;
const shellHasUpsellProp = () => shellProps.last !== null && 'upsell' in shellProps.last;

beforeEach(() => {
  setSearch('');
  shellProps.last = null;
  shellProps.renders = 0;
  loadServedUpsell.mockReset();
  loggerError.mockReset();
  __resetKitCheckoutExposureForTests();
  useWizardStore.getState().reset();
  useWizardStore.setState({ hydrated: true });
});

afterEach(async () => {
  cleanup();
  await act(async () => {
    useCommanderLauncherStore.getState().configure(null);
  });
  setSearch('');
});

// ─────────────────────────────────────────────────────────────────────────────
// 1. La section : la prop descend jusqu'au formulaire
// ─────────────────────────────────────────────────────────────────────────────

describe('KitCommanderSection — prop upsell', () => {
  it('la donnée d’exemple a bien la forme servie par la page', () => {
    expect(upsellServedSchema.safeParse(SERVED).success).toBe(true);
  });

  it('absente : la coquille ne reçoit pas de prop upsell', () => {
    renderSection();
    expect(screen.getByTestId('wizard-shell')).toBeInTheDocument();
    expect(shellHasUpsellProp()).toBe(false);
  });

  it('nulle (service coupé) : la coquille ne reçoit pas de prop upsell', () => {
    renderSection(null);
    expect(shellHasUpsellProp()).toBe(false);
  });

  it('servie : la coquille reçoit exactement ce que la page a chargé', () => {
    renderSection(SERVED);
    expect(receivedUpsell()).toBe(SERVED);
  });

  it('les autres props de la coquille sont les mêmes avec et sans upsell', () => {
    renderSection();
    const without = { ...shellProps.last };
    cleanup();
    renderSection(SERVED);
    const { upsell: _upsell, ...withUpsell } = shellProps.last ?? {};
    expect(withUpsell).toEqual(without);
  });

  it('en mode panneau : la même prop, une seule coquille montée', async () => {
    renderSection(SERVED, {
      checkoutConfig: { ctaMode: 'sheet', sheetSharePct: 50, step2V2SharePct: 100, step2AckSharePct: 0 },
    });
    await waitFor(() =>
      expect(screen.getByTestId('kit-commander-section')).toHaveAttribute('data-commander-mode', 'sheet'),
    );
    expect(receivedUpsell()).toBe(SERVED);
    // Ouverture du panneau : la coquille quitte la page pour le panneau.
    shellProps.last = null;
    await act(async () => {
      useCommanderLauncherStore.getState().openCommander({ source: 'inline_placeholder' });
    });
    await waitFor(() => expect(screen.getByTestId('kit-commander-sheet-placeholder')).toBeInTheDocument());
    expect(screen.getAllByTestId('wizard-shell')).toHaveLength(1);
    expect(receivedUpsell()).toBe(SERVED);
  });
});

describe('KitCommanderSection — forçage de recette (AR21)', () => {
  it('?upsell=off : la carte est masquée (rien ne descend)', () => {
    setSearch('?upsell=off');
    renderSection(SERVED);
    expect(shellHasUpsellProp()).toBe(false);
  });

  it('[revue I3] ?upsell=<clé d’un bras servi> SEUL : rien n’est demandé, la page sert l’expérience comme à tout le monde', () => {
    setSearch('?upsell=a');
    renderSection(SERVED);
    expect(receivedUpsell()).toBe(SERVED);
    cleanup();
    setSearch('?upsell=a&k=');
    renderSection(SERVED);
    expect(receivedUpsell()).toBe(SERVED);
  });

  it('[revue I3] lien de recette ?upsell=<clé>&k=<jeton> : le bras et le jeton sont demandés au tirage, le reste est inchangé', () => {
    setSearch(`?upsell=a&k=${TOKEN}`);
    renderSection(SERVED);
    expect(receivedUpsell()).toEqual({ ...SERVED, forcedArmKey: 'a', forcedArmToken: TOKEN });
  });

  it('?upsell=temoin&k=… : le témoin peut être forcé lui aussi', () => {
    setSearch(`?upsell=temoin&k=${TOKEN}`);
    renderSection(SERVED);
    expect(receivedUpsell()).toMatchObject({ forcedArmKey: 'temoin', forcedArmToken: TOKEN });
  });

  it('casse et espaces ignorés', () => {
    setSearch(`?upsell=%20A%20&k=%20${TOKEN}%20`);
    renderSection(SERVED);
    expect(receivedUpsell()).toMatchObject({ forcedArmKey: 'a', forcedArmToken: TOKEN });
  });

  it('jeton démesuré : ignoré sans être transmis', () => {
    setSearch(`?upsell=a&k=${'x'.repeat(65)}`);
    renderSection(SERVED);
    expect(receivedUpsell()).toBe(SERVED);
  });

  it('clé inconnue : ignorée, la page sert l’expérience normalement', () => {
    setSearch(`?upsell=zzz&k=${TOKEN}`);
    renderSection(SERVED);
    expect(receivedUpsell()).toBe(SERVED);
  });

  it('service coupé : ?upsell=<clé> est ignoré, rien ne descend', () => {
    setSearch('?upsell=a');
    renderSection(null);
    expect(shellHasUpsellProp()).toBe(false);
    cleanup();
    renderSection();
    expect(shellHasUpsellProp()).toBe(false);
  });

  it('clé déjà reconnue par le serveur au chargement (brouillon de recette) : gardée telle quelle', () => {
    setSearch('?upsell=a');
    const draft = { ...SERVED, forcedArmKey: 'a' };
    renderSection(draft);
    expect(receivedUpsell()).toBe(draft);
  });

  it('les autres paramètres de l’URL ne comptent pas', () => {
    setSearch('?code=GLOW99&utm_source=meta');
    renderSection(SERVED);
    expect(receivedUpsell()).toBe(SERVED);
  });
});

describe('resolveUpsellForVisit', () => {
  it('mêmes noms que le module du serveur', () => {
    expect(UPSELL_QUERY_PARAM).toBe(UPSELL_FORCE_QUERY_PARAM);
    expect(UPSELL_QUERY_OFF).toBe(UPSELL_FORCE_OFF_VALUE);
  });

  it.each([
    [null, 'a', null],
    [undefined, 'off', null],
    [SERVED, null, SERVED],
    [SERVED, '', SERVED],
    [SERVED, '   ', SERVED],
    [SERVED, 'off', null],
    [SERVED, 'OFF', null],
    [SERVED, 'b', SERVED],
    // Revue I3 : la clé d'un bras servi, sans jeton, ne change rien.
    [SERVED, 'a', SERVED],
    [SERVED, 'temoin', SERVED],
    [SERVED, '<script>', SERVED],
  ] as Array<[UpsellServed | null | undefined, string | null, UpsellServed | null]>)(
    '%#',
    (served, raw, expected) => {
      expect(resolveUpsellForVisit(served, raw)).toBe(expected);
    },
  );

  it('ne modifie jamais l’objet servi', () => {
    const frozen = Object.freeze({ ...SERVED });
    const forced = resolveUpsellForVisit(frozen, 'a', TOKEN);
    expect(forced).not.toBe(frozen);
    expect(frozen.forcedArmKey).toBeNull();
    expect('forcedArmToken' in frozen).toBe(false);
    expect(forced?.forcedArmKey).toBe('a');
    expect(forced?.forcedArmToken).toBe(TOKEN);
  });

  it.each([null, undefined, '', '   '])('[revue I3] jeton absent (%j) : aucun forçage, même objet', (token) => {
    expect(resolveUpsellForVisit(SERVED, 'a', token)).toBe(SERVED);
  });

  it('le nom du paramètre du jeton est celui du module du serveur', () => {
    expect(UPSELL_TOKEN_QUERY_PARAM).toBe(UPSELL_FORCE_TOKEN_QUERY_PARAM);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. Le composant serveur : chargement, et jamais d'erreur qui casse la page
// ─────────────────────────────────────────────────────────────────────────────

type SectionElement = ReactElement<KitCommanderSectionProps>;

async function renderBound(props: Parameters<typeof KitCommanderSectionBound>[0] = {}): Promise<SectionElement> {
  return (await KitCommanderSectionBound({ locale: 'fr', ...props })) as SectionElement;
}

describe('KitCommanderSectionBound — loadServedUpsell', () => {
  it('appelé une fois, pour l’emplacement de l’étape 2, avec les lignes et la devise du panier de la page', async () => {
    loadServedUpsell.mockResolvedValue(SERVED);
    const element = await renderBound();
    expect(loadServedUpsell).toHaveBeenCalledTimes(1);
    const cart = element.props.initialCart;
    expect(loadServedUpsell).toHaveBeenCalledWith('step2_inline', {
      forcedArmKey: null,
      forcedArmToken: null,
      // CO-35 — la langue de la page accompagne désormais l'appel (défaut : fr).
      locale: 'fr',
      cartItems: cart.items.map((item) => ({ sku: item.sku, quantity: item.quantity })),
      currency: cart.currency,
    });
    expect(element.props.upsell).toBe(SERVED);
  });

  it('CO-35 — la langue de la page est passée au serveur : une page arabe demande le texte alternatif arabe', async () => {
    loadServedUpsell.mockResolvedValue(SERVED);
    await renderBound({ locale: 'ar' });
    expect(loadServedUpsell.mock.calls[0]?.[1]).toMatchObject({ locale: 'ar' });
    await renderBound({ locale: 'en' });
    expect(loadServedUpsell.mock.calls[1]?.[1]).toMatchObject({ locale: 'en' });
    await renderBound();
    expect(loadServedUpsell.mock.calls[2]?.[1]).toMatchObject({ locale: 'fr' });
  });

  it('la valeur de ?upsell= reçue de la page est passée telle quelle (le serveur la juge)', async () => {
    loadServedUpsell.mockResolvedValue(null);
    await renderBound({ upsellQuery: 'a' });
    expect(loadServedUpsell.mock.calls[0]?.[1]).toMatchObject({ forcedArmKey: 'a' });
    await renderBound({ upsellQuery: 'off' });
    expect(loadServedUpsell.mock.calls[1]?.[1]).toMatchObject({ forcedArmKey: 'off' });
  });

  it('[revue I3] le jeton ?k= du lien de recette est passé tel quel, à côté de la clé (le serveur le vérifie)', async () => {
    loadServedUpsell.mockResolvedValue(null);
    await renderBound({ upsellQuery: 'a', upsellToken: TOKEN });
    expect(loadServedUpsell.mock.calls[0]?.[1]).toMatchObject({ forcedArmKey: 'a', forcedArmToken: TOKEN });
    await renderBound({ upsellQuery: 'a' });
    expect(loadServedUpsell.mock.calls[1]?.[1]).toMatchObject({ forcedArmKey: 'a', forcedArmToken: null });
  });

  it('service coupé ou rien à servir (null) : la section reçoit null, tout le reste est identique', async () => {
    loadServedUpsell.mockResolvedValue(SERVED);
    const { upsell: _served, ...withUpsell } = (await renderBound()).props;
    loadServedUpsell.mockResolvedValue(null);
    const { upsell, ...withoutUpsell } = (await renderBound()).props;
    expect(upsell).toBeNull();
    expect(withoutUpsell).toEqual(withUpsell);
  });

  it('en erreur : la page se rend comme aujourd’hui, un journal nommé est écrit', async () => {
    loadServedUpsell.mockResolvedValue(null);
    const reference = (await renderBound()).props;
    loadServedUpsell.mockRejectedValue(new Error('base injoignable'));
    const element = await renderBound();
    expect(element.props).toEqual(reference);
    expect(element.props.upsell).toBeNull();
    expect(loggerError).toHaveBeenCalledWith(
      'upsell.serve.failed',
      expect.objectContaining({ placement: 'step2_inline', step: 'page', error: 'base injoignable' }),
    );
  });

  it('une erreur levée de façon synchrone ne casse pas la page non plus', async () => {
    loadServedUpsell.mockImplementation(() => {
      throw new Error('module en erreur');
    });
    const element = await renderBound();
    expect(element.props.upsell).toBeNull();
    expect(element.props.initialCart.items).toHaveLength(1);
  });

  it('lent : la page n’attend que la réponse de loadServedUpsell, qui porte son propre délai', async () => {
    let release: (value: UpsellServed | null) => void = () => undefined;
    loadServedUpsell.mockImplementation(
      () =>
        new Promise<UpsellServed | null>((resolveLoad) => {
          release = resolveLoad;
        }),
    );
    const pending = renderBound();
    // Le délai dépassé, `loadServedUpsell` rend `null` : la page suit.
    await vi.waitFor(() => expect(loadServedUpsell).toHaveBeenCalled());
    release(null);
    expect((await pending).props.upsell).toBeNull();
  });

  it('le panier servi par la page n’est pas touché par l’upsell', async () => {
    loadServedUpsell.mockResolvedValue(SERVED);
    const cart = (await renderBound()).props.initialCart;
    expect(cart.items).toHaveLength(1);
    expect(cart.items.every((item) => item.kind === undefined)).toBe(true);
  });
});

describe('page /kit — `?upsell=` arrive au composant serveur (recette sur brouillon, ML-1)', () => {
  const SRC = resolve(__dirname, '../..');
  const read = (path: string) => readFileSync(join(SRC, path), 'utf8');

  it.each(['app/(marketing)/kit/page.tsx', 'app/[locale]/kit/page.tsx'])(
    '%s : la page, déjà rendue à la demande, passe la valeur brute (une seule valeur, sinon rien)',
    (path) => {
      const text = read(path);
      // Rendu à la demande AVANT ce travail : la page lisait déjà l'URL et les cookies.
      expect(text).toContain('resolveUrlCouponSeed(searchParams)');
      expect(text).toContain('cookies()');
      expect(text).toContain(
        "upsellQuery: typeof searchParams?.upsell === 'string' ? searchParams.upsell : null,",
      );
      // Revue I3 : le jeton du lien de recette suit le même chemin.
      expect(text).toContain("upsellToken: typeof searchParams?.k === 'string' ? searchParams.k : null,");
    },
  );

  it.each([
    'components/marketing/kit-layout/KitPageLayoutV1.tsx',
    'components/marketing/kit-layout/KitPageLayoutV2.tsx',
  ])('%s : le gabarit la passe à la section de commande', (path) => {
    expect(read(path)).toContain('<KitCommanderSectionBound locale={locale} upsellQuery={upsellQuery} upsellToken={upsellToken} />');
  });

  it('de la page au chargement : la clé d’un brouillon arrive à loadServedUpsell', async () => {
    const draft = { ...SERVED, forcedArmKey: 'a', forcedArmToken: TOKEN };
    loadServedUpsell.mockResolvedValue(draft);
    const element = await renderBound({ upsellQuery: 'a', upsellToken: TOKEN });
    expect(loadServedUpsell.mock.calls[0]?.[1]).toMatchObject({ forcedArmKey: 'a', forcedArmToken: TOKEN });
    expect(element.props.upsell).toBe(draft);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. Périmètre v1 : seul /kit fournit l'upsell
// ─────────────────────────────────────────────────────────────────────────────

describe('périmètre v1 — /commander et l’ancienne étape 2 ne reçoivent jamais la prop', () => {
  const SRC = resolve(__dirname, '../..');

  function sources(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) sources(path, out);
      else if (/\.tsx$/u.test(name) && !/\.test\.tsx$/u.test(name)) out.push(path);
    }
    return out;
  }

  const files = sources(SRC).map((path) => ({ path: relative(SRC, path), text: readFileSync(path, 'utf8') }));

  it('un seul composant passe une prop upsell à la coquille : KitCommanderSection', () => {
    const mounting = files.filter(({ text }) => /<WizardShell\b/u.test(text)).map(({ path }) => path);
    expect(mounting).toContain('components/sections/KitCommanderSection.tsx');
    for (const path of mounting) {
      if (path === 'components/sections/KitCommanderSection.tsx') continue;
      const text = files.find((file) => file.path === path)!.text;
      expect(text, path).not.toMatch(/upsell/iu);
    }
  });

  it('un seul fournisseur de ce que la page sert : la coquille', () => {
    const providers = files
      .filter(({ text }) => text.includes('UpsellServedContext.Provider'))
      .map(({ path }) => path);
    expect(providers).toEqual(['components/checkout/wizard/WizardShell.tsx']);
  });

  it('la page /commander et son formulaire ne connaissent pas l’upsell', () => {
    for (const path of ['app/commander/page.tsx', 'components/commerce/CheckoutPage.tsx']) {
      const file = files.find((candidate) => candidate.path === path);
      expect(file, path).toBeDefined();
      expect(file!.text, path).not.toMatch(/upsell/iu);
    }
  });

  it('l’ancienne étape 2 ne monte pas la carte', () => {
    const file = files.find((candidate) => candidate.path === 'components/checkout/wizard/steps/AddressStep.tsx');
    expect(file!.text).not.toMatch(/upsell/iu);
  });
});
