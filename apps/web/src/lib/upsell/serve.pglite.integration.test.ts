// @vitest-environment node
/**
 * Ce que la page sert (UPS-031), sur un vrai PostgreSQL en mémoire : coupé,
 * pas d'expérience, expérience servie, rupture connue, offre archivée, recette
 * sur un brouillon (ML-1), erreur et base lente.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { productStock } from '@/lib/db/schema';
import { logger } from '@/lib/logging/logger';
import { loadUpsellExamples } from '@/lib/upsell/__fixtures__';
import { createUpsellTestDb, type UpsellTestDb } from '@/test/upsell/pglite';

const envSwitch = vi.hoisted(() => ({ on: true }));
vi.mock('./config', async (original) => ({
  ...(await original<typeof import('./config')>()),
  isUpsellEnvOn: () => envSwitch.on,
}));

import { UPSELL_LOG, UPSELL_SERVE_LOG, upsellServedSchema } from './contracts';
import { upsellExperimentsRepo } from './db/repos/experiments';
import { signUpsellForceToken } from './force-token';
import { verifyUpsellQuote } from './offer-quote';
import { loadServedUpsell, pickUpsellThumbnailUrl, readForcedArmKey, readUpsellMedia, resolveUpsellImageAlt } from './serve';

let bench: UpsellTestDb;

const examples = loadUpsellExamples();
const OFFER = examples.upsell_offer;
const EXPERIMENT = examples.upsell_experiment.id;
const SKU = 'FEMI-KIT-100';
const VARIANT = 'pvar_0c01jxc1yn4kjp3b';
const NOW = new Date('2026-12-14T10:00:00.000Z');
const SECRET = 'secret-de-test-pour-le-devis-upsell-0123456789';

const exec = (sql: string, params: unknown[] = []) => bench.client.query(sql, params);

async function seed(options: { experimentStatus?: 'running' | 'draft' | 'paused' } = {}): Promise<void> {
  const status = options.experimentStatus ?? 'running';
  await exec(`UPDATE upsell_settings SET enabled = true WHERE id = 'default'`);
  await exec(
    `INSERT INTO upsell_offer (id, key, name, type, status, lines, eligibility, crm_label) VALUES ($1, $2, $3, $4, 'active', $5::jsonb, $6::jsonb, $7)`,
    [OFFER.id, OFFER.key, OFFER.name, OFFER.type, JSON.stringify(OFFER.lines), JSON.stringify(OFFER.eligibility), OFFER.crm_label],
  );
  for (const p of examples.upsell_presentation) {
    await exec(
      `INSERT INTO upsell_presentation (id, offer_id, name, template, status, version, content, style) VALUES ($1, $2, $3, $4, 'published', 1, $5::jsonb, $6::jsonb)`,
      [p.id, p.offer_id, p.name, p.template, JSON.stringify(p.content), JSON.stringify(p.style)],
    );
  }
  await exec(
    `INSERT INTO upsell_experiment (id, key, name, status, started_at) VALUES ($1, 'duo-lancement', 'Lancement', $2, $3)`,
    [EXPERIMENT, status, status === 'draft' ? null : NOW.toISOString()],
  );
  for (const arm of examples.upsell_arm) {
    await exec(
      `INSERT INTO upsell_arm (id, experiment_id, key, label, is_control, presentation_id, base_weight_bp, weight_bp) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [arm.id, arm.experiment_id, arm.key, arm.label, arm.is_control, arm.presentation_id, arm.base_weight_bp, arm.weight_bp],
    );
  }
  await exec(`INSERT INTO product_stock (variant_id, sku, available, reserved, threshold_low, sell_when_out) VALUES ($1, $2, 500, 0, 5, true)`, [
    VARIANT,
    SKU,
  ]);
}

beforeAll(async () => {
  bench = await createUpsellTestDb({ bind: true, extraTables: [productStock] });
});

afterAll(async () => {
  await bench.close();
});

beforeEach(async () => {
  envSwitch.on = true;
  process.env.PRICE_QUOTE_SECRET = SECRET;
  await bench.client.exec(
    `TRUNCATE upsell_decision_log, upsell_assignment, upsell_arm, upsell_experiment, upsell_presentation, upsell_offer, product_stock, media_variants, media CASCADE`,
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.PRICE_QUOTE_SECRET;
});

describe('loadServedUpsell — coupe-circuit', () => {
  it('CHECKOUT_UPSELL coupé : null, aucune requête', async () => {
    await seed();
    envSwitch.on = false;
    const query = vi.spyOn(bench.client, 'query');
    expect(await loadServedUpsell('step2_inline', { now: NOW, forcedArmKey: 'a' })).toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

  it('interrupteur de l\'admin coupé : null après la seule lecture du réglage', async () => {
    await seed();
    await exec(`UPDATE upsell_settings SET enabled = false WHERE id = 'default'`);
    const query = vi.spyOn(bench.client, 'query');
    expect(await loadServedUpsell('step2_inline', { now: NOW, forcedArmKey: 'a' })).toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
    expect(String(query.mock.calls[0]?.[0])).toContain('upsell_settings');
  });
});

describe('loadServedUpsell — expérience servie', () => {
  it('rend l\'expérience, ses bras, les présentations publiées et l\'offre, au prix de la base', async () => {
    await seed();
    const served = await loadServedUpsell('step2_inline', { now: NOW });
    expect(served).not.toBeNull();
    expect(upsellServedSchema.safeParse(served).success).toBe(true);
    expect(served?.experimentId).toBe(EXPERIMENT);
    expect(served?.experimentKey).toBe('duo-lancement');
    expect(served?.forcedArmKey).toBeNull();
    expect(served?.arms.map((arm) => [arm.key, arm.isControl, arm.presentationId])).toEqual([
      ['temoin', true, null],
      ['a', false, 'upr_cartecasea0000000001'],
      ['b', false, 'upr_cartephotob000000001'],
      ['c', false, 'upr_cartecasec0000000001'],
    ]);
    expect(served?.presentations.map((p) => p.presentationId).sort()).toEqual(
      ['upr_cartecasea0000000001', 'upr_cartecasec0000000001', 'upr_cartephotob000000001'].sort(),
    );
    expect(served?.offers).toHaveLength(1);
    const [offer] = served?.offers ?? [];
    expect(offer).toMatchObject({ offerId: OFFER.id, key: 'duo-maman', crmLabel: 'Kit duo', currency: 'MAD', type: 'extra_unit' });
    const [line] = offer?.lines ?? [];
    expect(line).toMatchObject({ sku: SKU, quantity: 1, unitPriceCents: 9900, unitPriceWithCodeCents: 5900 });
  });

  it('le prix servi suit l\'offre en base, et le devis signé porte les deux prix', async () => {
    await seed();
    const lines = [{ ...OFFER.lines[0], unitPriceCents: 10900, unitPriceWithCodeCents: 6900 }];
    await exec(`UPDATE upsell_offer SET lines = $1::jsonb WHERE id = $2`, [JSON.stringify(lines), OFFER.id]);
    const served = await loadServedUpsell('step2_inline', { now: NOW });
    const line = served?.offers[0]?.lines[0];
    expect(line?.unitPriceCents).toBe(10900);
    expect(line?.unitPriceWithCodeCents).toBe(6900);
    const quote = verifyUpsellQuote(line?.priceQuote, { sku: SKU, currency: 'MAD' }, NOW.getTime() + 1000);
    expect(quote).toMatchObject({ off: OFFER.id, unit: 10900, unitc: 6900, qty: 1 });
  });

  it('aucun secret ni donnée interne dans ce qui part au navigateur', async () => {
    await seed();
    const served = await loadServedUpsell('step2_inline', { now: NOW });
    const text = JSON.stringify(served);
    expect(text).not.toContain(SECRET);
    for (const forbidden of ['weightBp', 'weight_bp', 'baseWeightBp', 'holdout', 'strategy', 'createdBy', 'eligibility', '"status"']) {
      expect(text).not.toContain(forbidden);
    }
  });

  it('sans secret de devis : servi quand même, lignes sans priceQuote', async () => {
    await seed();
    delete process.env.PRICE_QUOTE_SECRET;
    const served = await loadServedUpsell('step2_inline', { now: NOW });
    expect(served?.offers[0]?.lines[0]?.priceQuote).toBeUndefined();
    expect(served?.offers[0]?.lines[0]?.unitPriceCents).toBe(9900);
  });

  it('expérience completed encore servie (AR05) : gagnant et témoin', async () => {
    await seed();
    await exec(`UPDATE upsell_experiment SET status = 'completed', ended_at = $1, winner_arm_id = 'uar_brasa000000000000001' WHERE id = $2`, [
      NOW.toISOString(),
      EXPERIMENT,
    ]);
    await exec(`UPDATE upsell_arm SET status = 'winner', weight_bp = 9000 WHERE key = 'a'`);
    await exec(`UPDATE upsell_arm SET weight_bp = 1000 WHERE key = 'temoin'`);
    await exec(`UPDATE upsell_arm SET status = 'stopped', weight_bp = 0 WHERE key IN ('b', 'c')`);
    const served = await loadServedUpsell('step2_inline', { now: NOW });
    expect(served?.presentations.map((p) => p.presentationId)).toEqual(['upr_cartecasea0000000001']);
    expect(served?.arms.find((arm) => arm.key === 'b')?.presentationId).toBeNull();
  });

  it('expérience en pause, ou aucune expérience : null', async () => {
    await seed({ experimentStatus: 'paused' });
    expect(await loadServedUpsell('step2_inline', { now: NOW })).toBeNull();
    await exec(`DELETE FROM upsell_arm`);
    await exec(`DELETE FROM upsell_experiment`);
    expect(await loadServedUpsell('step2_inline', { now: NOW })).toBeNull();
  });

  it('une présentation dont l\'offre est archivée n\'est pas servie', async () => {
    await seed();
    await exec(
      `INSERT INTO upsell_offer (id, key, name, type, status, lines, eligibility, crm_label) VALUES ('uof_archivee000000000001', 'duo-ancienne', 'Ancienne', 'extra_unit', 'archived', $1::jsonb, '{}'::jsonb, 'Kit duo')`,
      [JSON.stringify(OFFER.lines)],
    );
    await exec(`UPDATE upsell_presentation SET offer_id = 'uof_archivee000000000001' WHERE id = 'upr_cartephotob000000001'`);
    const info = vi.spyOn(logger, 'info');
    const served = await loadServedUpsell('step2_inline', { now: NOW });
    expect(served?.presentations.map((p) => p.presentationId).sort()).toEqual(['upr_cartecasea0000000001', 'upr_cartecasec0000000001']);
    expect(served?.arms.find((arm) => arm.key === 'b')?.presentationId).toBeNull();
    expect(served?.offers.map((o) => o.offerId)).toEqual([OFFER.id]);
    expect(info).toHaveBeenCalledWith(UPSELL_SERVE_LOG.presentationSkipped, expect.objectContaining({ reason: 'offer_unavailable' }));
  });
});

describe('loadServedUpsell — rupture connue', () => {
  it('stock épuisé et sell_when_out faux : rien n\'est servi, journal upsell.hidden_stock', async () => {
    await seed();
    await exec(`UPDATE product_stock SET available = 1, sell_when_out = false`);
    const info = vi.spyOn(logger, 'info');
    expect(await loadServedUpsell('step2_inline', { now: NOW })).toBeNull();
    expect(info).toHaveBeenCalledWith(UPSELL_LOG.hiddenStock, expect.objectContaining({ offerId: OFFER.id, experimentId: EXPERIMENT }));
  });

  it('deux unités vendables et sell_when_out faux : servi ; stock à zéro mais sell_when_out vrai : servi', async () => {
    await seed();
    await exec(`UPDATE product_stock SET available = 2, sell_when_out = false`);
    expect(await loadServedUpsell('step2_inline', { now: NOW })).not.toBeNull();
    await exec(`UPDATE product_stock SET available = 0, sell_when_out = true`);
    expect(await loadServedUpsell('step2_inline', { now: NOW })).not.toBeNull();
  });

  it('variante sans compteur de stock : non servie', async () => {
    await seed();
    await exec(`DELETE FROM product_stock`);
    expect(await loadServedUpsell('step2_inline', { now: NOW })).toBeNull();
  });
});

describe('loadServedUpsell — recette par lien signé (AR21, ML-1) [revue I3]', () => {
  /** Jeton du lien de recette d'un bras de l'expérience du banc. */
  const tokenOf = (armKey: string, experimentId: string = EXPERIMENT): string => {
    const token = signUpsellForceToken({ experimentId, armKey });
    if (!token) throw new Error('jeton impossible : secret absent');
    return token;
  };

  it('aucune expérience servie : sans ?upsell, null ; avec le lien signé, le brouillon le plus récent', async () => {
    await seed({ experimentStatus: 'draft' });
    expect(await loadServedUpsell('step2_inline', { now: NOW })).toBeNull();
    const served = await loadServedUpsell('step2_inline', { now: NOW, forcedArmKey: 'a', forcedArmToken: tokenOf('a') });
    expect(served?.experimentId).toBe(EXPERIMENT);
    expect(served?.forcedArmKey).toBe('a');
    // Le jeton vérifié repart avec la page : le formulaire le renverra au tirage.
    expect(served?.forcedArmToken).toBe(tokenOf('a'));
    expect(served?.presentations.length).toBe(3);
  });

  it('brouillon : ?upsell=<clé> SEUL, jeton faux, jeton d\'un autre bras ou d\'une autre expérience → null, et les brouillons ne sont même pas lus sans jeton', async () => {
    await seed({ experimentStatus: 'draft' });
    const list = vi.spyOn(upsellExperimentsRepo, 'list');
    expect(await loadServedUpsell('step2_inline', { now: NOW, forcedArmKey: 'a' })).toBeNull();
    expect(await loadServedUpsell('step2_inline', { now: NOW, forcedArmKey: 'a', forcedArmToken: '   ' })).toBeNull();
    expect(list).not.toHaveBeenCalled();
    expect(await loadServedUpsell('step2_inline', { now: NOW, forcedArmKey: 'a', forcedArmToken: 'A'.repeat(43) })).toBeNull();
    expect(await loadServedUpsell('step2_inline', { now: NOW, forcedArmKey: 'a', forcedArmToken: tokenOf('b') })).toBeNull();
    expect(await loadServedUpsell('step2_inline', { now: NOW, forcedArmKey: 'a', forcedArmToken: tokenOf('a', 'uex_autre000000000000001') })).toBeNull();
  });

  it('sans secret sur le serveur : aucun lien de recette n\'est reconnu', async () => {
    await seed({ experimentStatus: 'draft' });
    const token = tokenOf('a');
    delete process.env.PRICE_QUOTE_SECRET;
    expect(await loadServedUpsell('step2_inline', { now: NOW, forcedArmKey: 'a', forcedArmToken: token })).toBeNull();
  });

  it('clé inconnue du brouillon, ou ?upsell=off : null', async () => {
    await seed({ experimentStatus: 'draft' });
    expect(await loadServedUpsell('step2_inline', { now: NOW, forcedArmKey: 'z', forcedArmToken: tokenOf('z') })).toBeNull();
    expect(await loadServedUpsell('step2_inline', { now: NOW, forcedArmKey: 'off' })).toBeNull();
  });

  it('brouillon dont la présentation du bras n\'est pas publiée : null', async () => {
    await seed({ experimentStatus: 'draft' });
    await exec(`UPDATE upsell_presentation SET status = 'draft' WHERE id = 'upr_cartecasea0000000001'`);
    expect(await loadServedUpsell('step2_inline', { now: NOW, forcedArmKey: 'a', forcedArmToken: tokenOf('a') })).toBeNull();
    expect(await loadServedUpsell('step2_inline', { now: NOW, forcedArmKey: 'c', forcedArmToken: tokenOf('c') })).not.toBeNull();
  });

  it('expérience servie : le lien signé est repris dans forcedArmKey ; la clé seule est ignorée (la page reste celle de tout le monde) ; ?upsell=off ne sert rien', async () => {
    await seed();
    const signed = await loadServedUpsell('step2_inline', { now: NOW, forcedArmKey: ' B ', forcedArmToken: ` ${tokenOf('b')} ` });
    expect(signed?.forcedArmKey).toBe('b');
    expect(signed?.forcedArmToken).toBe(tokenOf('b'));
    const plain = await loadServedUpsell('step2_inline', { now: NOW });
    const keyOnly = await loadServedUpsell('step2_inline', { now: NOW, forcedArmKey: 'b' });
    expect(keyOnly?.forcedArmKey).toBeNull();
    expect(keyOnly).toEqual(plain);
    expect(plain && 'forcedArmToken' in plain).toBe(false);
    expect((await loadServedUpsell('step2_inline', { now: NOW, forcedArmKey: 'b', forcedArmToken: tokenOf('a') }))?.forcedArmKey).toBeNull();
    expect((await loadServedUpsell('step2_inline', { now: NOW, forcedArmKey: 'inconnu', forcedArmToken: tokenOf('inconnu') }))?.forcedArmKey).toBeNull();
    expect(await loadServedUpsell('step2_inline', { now: NOW, forcedArmKey: 'off' })).toBeNull();
  });

  it('readForcedArmKey : off, clé, valeur illisible', () => {
    expect(readForcedArmKey('off')).toEqual({ off: true, key: null });
    expect(readForcedArmKey('Temoin')).toEqual({ off: false, key: 'temoin' });
    expect(readForcedArmKey('a b')).toEqual({ off: false, key: null });
    expect(readForcedArmKey(undefined)).toEqual({ off: false, key: null });
  });
});

describe('loadServedUpsell — erreurs', () => {
  it('exception de la base : null et journal upsell.serve.failed', async () => {
    await seed();
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    vi.spyOn(bench.client, 'query').mockRejectedValue(new Error('base en panne'));
    expect(await loadServedUpsell('step2_inline', { now: NOW })).toBeNull();
    expect(error).toHaveBeenCalledWith(UPSELL_SERVE_LOG.failed, expect.objectContaining({ step: 'load' }));
  });

  it('base lente : null après le délai, journal upsell.serve.failed (timeout)', async () => {
    await seed();
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const real = bench.client.query.bind(bench.client);
    vi.spyOn(bench.client, 'query').mockImplementation(async (...args: Parameters<typeof real>) => {
      await new Promise((resolve) => setTimeout(resolve, 80));
      return real(...args);
    });
    expect(await loadServedUpsell('step2_inline', { now: NOW }, { timeoutMs: 20 })).toBeNull();
    expect(warn).toHaveBeenCalledWith(UPSELL_SERVE_LOG.failed, expect.objectContaining({ step: 'timeout' }));
    // Laisse finir la lecture abandonnée avant le test suivant.
    await new Promise((resolve) => setTimeout(resolve, 400));
  });
});

// Décision CO-35 : le bloc `image_alt` de la présentation l'emporte sur le texte de la médiathèque.
describe('loadServedUpsell — texte alternatif de l\'image [CO-35]', () => {
  const PHOTO = 'upr_cartephotob000000001';
  const MEDIA = 'med_exemple_deux_kits';

  async function withImage(imageAlt: { fr?: string; ar?: string } = {}, media: { status?: string; deleted?: boolean; url?: string | null; alt?: string } = {}): Promise<void> {
    await seed();
    await exec(`INSERT INTO media (id, kind, status, original_url, alt, deleted_at) VALUES ($1, 'image', $2, $3, $4, $5)`, [
      MEDIA,
      media.status ?? 'ready',
      media.url === undefined ? '/media/deux-kits.webp' : media.url,
      media.alt ?? 'Texte de la médiathèque',
      media.deleted ? NOW.toISOString() : null,
    ]);
    const photo = examples.upsell_presentation.find((p) => p.id === PHOTO);
    const content = {
      fr: { ...photo?.content.fr, ...(imageAlt.fr === undefined ? {} : { image_alt: imageAlt.fr }) },
      ar: { ...photo?.content.ar, ...(imageAlt.ar === undefined ? {} : { image_alt: imageAlt.ar }) },
    };
    await exec(`UPDATE upsell_presentation SET media_id = $1, content = $2::jsonb WHERE id = $3`, [MEDIA, JSON.stringify(content), PHOTO]);
  }
  const servedMedia = async (locale?: string) =>
    (await loadServedUpsell('step2_inline', { now: NOW, ...(locale === undefined ? {} : { locale }) }))?.presentations.find((p) => p.presentationId === PHOTO)?.media;

  it('sans bloc image_alt : le texte de la médiathèque, comme avant', async () => {
    await withImage();
    expect(await servedMedia()).toEqual({ src: '/media/deux-kits.webp', alt: 'Texte de la médiathèque' });
    expect(await servedMedia('ar')).toEqual({ src: '/media/deux-kits.webp', alt: 'Texte de la médiathèque' });
  });

  it('bloc image_alt : il l\'emporte, dans la langue de la page ; en vaut fr ; sans langue, le français', async () => {
    await withImage({ fr: 'Deux kits posés côte à côte', ar: 'كيتان جنبًا إلى جنب' });
    expect((await servedMedia('fr'))?.alt).toBe('Deux kits posés côte à côte');
    expect((await servedMedia('ar'))?.alt).toBe('كيتان جنبًا إلى جنب');
    expect((await servedMedia('en'))?.alt).toBe('Deux kits posés côte à côte');
    expect((await servedMedia())?.alt).toBe('Deux kits posés côte à côte');
    expect((await servedMedia('ar'))?.src).toBe('/media/deux-kits.webp');
  });

  it('bloc d\'une seule langue : il sert aussi l\'autre, avant la médiathèque', async () => {
    await withImage({ fr: 'Deux kits posés côte à côte' });
    expect((await servedMedia('ar'))?.alt).toBe('Deux kits posés côte à côte');
  });

  it('bloc vide ou porteur d\'une variable : il ne compte pas', async () => {
    await withImage({ fr: '   ', ar: 'كيتان بـ {{prix}}' });
    expect((await servedMedia('fr'))?.alt).toBe('Texte de la médiathèque');
    expect((await servedMedia('ar'))?.alt).toBe('Texte de la médiathèque');
  });

  it('image supprimée ou pas prête : aucune image servie, même avec un bloc image_alt ; la présentation reste servie', async () => {
    await withImage({ fr: 'Deux kits posés côte à côte' }, { deleted: true });
    const served = await loadServedUpsell('step2_inline', { now: NOW, locale: 'fr' });
    expect(served?.presentations.find((p) => p.presentationId === PHOTO)?.media).toBeNull();
    expect(upsellServedSchema.safeParse(served).success).toBe(true);
    expect((await readUpsellMedia([MEDIA])).size).toBe(0);
  });

  it('readUpsellMedia : seules les images prêtes, non supprimées, avec une adresse', async () => {
    await withImage();
    await exec(
      `INSERT INTO media (id, kind, status, original_url, alt, deleted_at) VALUES
         ('med_en_cours', 'image', 'processing', '/media/x.webp', 'x', NULL),
         ('med_sans_adresse', 'image', 'ready', NULL, 'x', NULL)`,
    );
    const found = await readUpsellMedia([MEDIA, 'med_en_cours', 'med_sans_adresse', 'med_absente']);
    expect([...found.keys()]).toEqual([MEDIA]);
    expect((await readUpsellMedia([])).size).toBe(0);
  });

  it('resolveUpsellImageAlt : ordre des langues et replis', () => {
    const content = { fr: { image_alt: ' Français ' }, ar: { image_alt: 'عربي' } };
    expect(resolveUpsellImageAlt(content, 'Médiathèque', 'fr')).toBe('Français');
    expect(resolveUpsellImageAlt(content, 'Médiathèque', 'ar')).toBe('عربي');
    expect(resolveUpsellImageAlt(content, 'Médiathèque', null)).toBe('Français');
    expect(resolveUpsellImageAlt({ ar: { image_alt: 'عربي' } }, 'Médiathèque', 'fr')).toBe('عربي');
    expect(resolveUpsellImageAlt({ fr: { titre: 'Sans bloc' } }, 'Médiathèque', 'fr')).toBe('Médiathèque');
    expect(resolveUpsellImageAlt(null, 'Médiathèque')).toBe('Médiathèque');
    expect(resolveUpsellImageAlt({ fr: { image_alt: 42 } }, '', 'fr')).toBe('');
  });

  it('readUpsellMedia : image sans adresse d’origine mais avec variantes (cas de la médiathèque en production)', async () => {
    await exec(`INSERT INTO media (id, kind, status, original_url, alt, deleted_at) VALUES ('med_variantes', 'image', 'ready', NULL, 'Le kit ouvert', NULL)`);
    await exec(
      `INSERT INTO media_variants (id, media_id, format, breakpoint, width, height, size_bytes, url, checksum) VALUES
         ('v1', 'med_variantes', 'webp', 'xs', 160, 200, 4000, '/m/kit-160.webp', 'a'),
         ('v2', 'med_variantes', 'webp', 'sm', 320, 400, 9000, '/m/kit-320.webp', 'b'),
         ('v3', 'med_variantes', 'webp', 'lg', 1280, 1600, 90000, '/m/kit-1280.webp', 'c'),
         ('v4', 'med_variantes', 'avif', 'sm', 320, 400, 7000, '/m/kit-320.avif', 'd')`,
    );
    const found = await readUpsellMedia(['med_variantes']);
    expect(found.get('med_variantes')).toEqual({ src: '/m/kit-320.webp', alt: 'Le kit ouvert' });
  });
});

describe('pickUpsellThumbnailUrl', () => {
  it('webp d’abord, la plus petite largeur d’au moins 168 px', () => {
    expect(
      pickUpsellThumbnailUrl([
        { url: '/a.avif', format: 'avif', width: 200 },
        { url: '/b.webp', format: 'webp', width: 1280 },
        { url: '/c.webp', format: 'webp', width: 320 },
        { url: '/d.webp', format: 'webp', width: 120 },
      ]),
    ).toBe('/c.webp');
  });
  it('aucune assez large : la plus large', () => {
    expect(pickUpsellThumbnailUrl([{ url: '/s.jpg', format: 'jpeg', width: 100 }, { url: '/m.jpg', format: 'jpeg', width: 150 }])).toBe('/m.jpg');
  });
  it('sans variante d’image : null (les vidéos ne comptent pas)', () => {
    expect(pickUpsellThumbnailUrl([{ url: '/v.mp4', format: 'mp4', width: 640 }])).toBeNull();
    expect(pickUpsellThumbnailUrl([])).toBeNull();
  });
});
