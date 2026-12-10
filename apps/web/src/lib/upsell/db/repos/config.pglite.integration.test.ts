// @vitest-environment node
/**
 * Les trois dépôts de configuration de l'upsell sur un vrai PostgreSQL en
 * mémoire (UPS-020) : réglages, offres, présentations.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { UPSELL_ERROR_CODES, type UpsellOfferLine } from '@/lib/upsell/contracts';
import { loadUpsellExamples } from '@/lib/upsell/__fixtures__';
import { createUpsellTestDb, type UpsellTestDb } from '@/test/upsell/pglite';

import { upsellOffersRepo, type UpsellOfferCreateInput } from './offers';
import { upsellPresentationsRepo } from './presentations';
import { isUniqueViolation, upsellSettingsRepo, UpsellDbUnavailableError, requireUpsellDb } from './settings';

let bench: UpsellTestDb;

const T0 = new Date('2026-12-14T08:00:00.000Z');
const later = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
const examples = loadUpsellExamples();

const LINE: UpsellOfferLine = {
  sku: 'FEMI-KIT-100',
  quantity: 1,
  unitPriceCents: 9900,
  unitPriceWithCodeCents: 5900,
  compareAtUnitPriceCents: 9900,
  compareAtSource: 'main_net',
};

const offerInput = (key = 'duo-maman'): UpsellOfferCreateInput => ({
  key,
  name: '2e kit',
  type: 'extra_unit',
  lines: [LINE],
  eligibility: { locales: ['fr', 'ar'] },
  crmLabel: 'Kit duo',
});

const count = async (table: string): Promise<number> => {
  const result = await bench.client.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
  return result.rows[0]?.n ?? -1;
};

/** Une expérience dont le bras A vise la présentation donnée. */
async function seedExperiment(presentationId: string, status: 'draft' | 'running' | 'paused' | 'completed', weightA = 5000) {
  await bench.client.query(
    `INSERT INTO upsell_experiment (id, key, name, status, started_at) VALUES ('uex_test0000000000000001', 'duo-test', 'Test', $1, $2)`,
    [status, status === 'draft' ? null : T0.toISOString()],
  );
  await bench.client.query(
    `INSERT INTO upsell_arm (id, experiment_id, key, label, is_control, presentation_id, base_weight_bp, weight_bp)
       VALUES ('uar_temoin00000000000001', 'uex_test0000000000000001', 'temoin', 'Témoin', true, NULL, 5000, $2),
              ('uar_brasa000000000000001', 'uex_test0000000000000001', 'a', 'A', false, $1, 5000, $3)`,
    [presentationId, 10000 - weightA, weightA],
  );
}

async function publishedPresentation() {
  const offer = await upsellOffersRepo.create(offerInput(), { now: T0 });
  const draft = await upsellPresentationsRepo.createDraft(
    { offerId: offer.id, name: 'A', template: 'carte_case', content: examples.upsell_presentation[0]?.content, style: { fond: 'sable', bordure: 'aucune', accent: 'sauge_profond' } },
    { now: T0 },
  );
  if (!draft.ok) throw new Error('brouillon non créé');
  const published = await upsellPresentationsRepo.publish(draft.value.id, { now: later(1) });
  if (!published.ok) throw new Error('présentation non publiée');
  return { offer, presentation: published.value };
}

beforeAll(async () => {
  bench = await createUpsellTestDb({ bind: true });
});

afterAll(async () => {
  await bench.close();
});

beforeEach(async () => {
  await bench.client.exec(`
    TRUNCATE upsell_decision_log, upsell_assignment, upsell_arm, upsell_experiment, upsell_presentation, upsell_offer, order_items, orders CASCADE;
    UPDATE upsell_settings SET enabled = false, holdout_default_pct = 10, guardrail_drop_bp = 150, updated_by = NULL, updated_at = now();
  `);
});

describe('upsellSettingsRepo', () => {
  it('une seule ligne, enabled faux au départ', async () => {
    expect(await count('upsell_settings')).toBe(1);
    const row = await upsellSettingsRepo.get();
    expect(row).toMatchObject({ id: 'default', enabled: false, holdoutDefaultPct: 10, guardrailDropBp: 150 });
    expect(await upsellSettingsRepo.isEnabled()).toBe(false);
  });

  it('la base refuse une seconde ligne', async () => {
    await expect(bench.client.exec(`INSERT INTO upsell_settings (id) VALUES ('autre')`)).rejects.toThrow(/upsell_settings_singleton_check/u);
    expect(await count('upsell_settings')).toBe(1);
  });

  it('écrit les réglages et garde une seule ligne', async () => {
    const before = await upsellSettingsRepo.get();
    const result = await upsellSettingsRepo.update(
      { enabled: true, holdoutDefaultPct: 20 },
      { now: later(5), expectedUpdatedAt: before?.updatedAt },
    );
    expect(result.ok).toBe(true);
    expect(await upsellSettingsRepo.isEnabled()).toBe(true);
    expect(await upsellSettingsRepo.get()).toMatchObject({ enabled: true, holdoutDefaultPct: 20, guardrailDropBp: 150 });
    expect(await count('upsell_settings')).toBe(1);
  });

  it('écriture avec version périmée : upsell_stale_version, rien n\'est écrit', async () => {
    const read = await upsellSettingsRepo.get();
    const first = await upsellSettingsRepo.update({ guardrailDropBp: 200 }, { now: later(1), expectedUpdatedAt: read?.updatedAt });
    expect(first.ok).toBe(true);
    const second = await upsellSettingsRepo.update({ enabled: true }, { now: later(2), expectedUpdatedAt: read?.updatedAt });
    expect(second).toEqual({ ok: false, code: UPSELL_ERROR_CODES.staleVersion });
    expect(await upsellSettingsRepo.get()).toMatchObject({ enabled: false, guardrailDropBp: 200 });
  });

  it('deux écritures au même instant donnent deux versions distinctes', async () => {
    const a = await upsellSettingsRepo.update({ guardrailDropBp: 100 }, { now: later(1) });
    const b = await upsellSettingsRepo.update({ guardrailDropBp: 120 }, { now: later(1) });
    if (!a.ok || !b.ok) throw new Error('écriture refusée');
    expect(b.value.updatedAt.getTime()).toBeGreaterThan(a.value.updatedAt.getTime());
  });

  it('une valeur hors bornes est refusée par la base', async () => {
    await expect(upsellSettingsRepo.update({ holdoutDefaultPct: 80 }, { now: later(1) })).rejects.toThrow();
    expect(await upsellSettingsRepo.get()).toMatchObject({ holdoutDefaultPct: 10 });
  });
});

describe('upsellOffersRepo', () => {
  it('crée un brouillon ; en main_net le prix de référence n\'est pas stocké (CO-04)', async () => {
    const offer = await upsellOffersRepo.create(offerInput(), { now: T0 });
    expect(offer.id).toMatch(/^uof_[a-z0-9]{16}$/u);
    expect(offer).toMatchObject({ key: 'duo-maman', status: 'draft', crmLabel: 'Kit duo', maxPerOrder: 1 });
    expect(offer.lines).toEqual([{ ...LINE, compareAtUnitPriceCents: null }]);
    expect(offer.eligibility).toMatchObject({ locales: ['fr', 'ar'], coupon: 'any' });
    expect(await upsellOffersRepo.getByKey('duo-maman')).toMatchObject({ id: offer.id });
  });

  it('garde un prix de référence fixe, et retire le devis signé', async () => {
    const offer = await upsellOffersRepo.create(
      { ...offerInput(), lines: [{ ...LINE, compareAtSource: 'fixed', compareAtUnitPriceCents: 19900, priceQuote: 'devis-signe-exemple' }] },
      { now: T0 },
    );
    expect(offer.lines).toEqual([{ ...LINE, compareAtSource: 'fixed', compareAtUnitPriceCents: 19900 }]);
  });

  it('une clé déjà prise viole l\'index unique', async () => {
    await upsellOffersRepo.create(offerInput(), { now: T0 });
    const error = await upsellOffersRepo.create(offerInput(), { now: T0 }).catch((e: unknown) => e);
    expect(isUniqueViolation(error, 'upsell_offer_key_uniq')).toBe(true);
    expect(isUniqueViolation(error, 'upsell_experiment_key_uniq')).toBe(false);
  });

  it('écriture avec version périmée : upsell_stale_version', async () => {
    const offer = await upsellOffersRepo.create(offerInput(), { now: T0 });
    const first = await upsellOffersRepo.update(offer.id, { name: 'Un' }, { now: later(1), expectedUpdatedAt: offer.updatedAt });
    expect(first.ok).toBe(true);
    const second = await upsellOffersRepo.update(offer.id, { name: 'Deux' }, { now: later(2), expectedUpdatedAt: offer.updatedAt });
    expect(second).toEqual({ ok: false, code: UPSELL_ERROR_CODES.staleVersion });
    expect(await upsellOffersRepo.getById(offer.id)).toMatchObject({ name: 'Un' });
    const status = await upsellOffersRepo.setStatus(offer.id, 'active', { now: later(3), expectedUpdatedAt: offer.updatedAt });
    expect(status).toEqual({ ok: false, code: UPSELL_ERROR_CODES.staleVersion });
  });

  it('identifiant inconnu : upsell_not_found', async () => {
    expect(await upsellOffersRepo.update('uof_inconnu0000000000001', { name: 'x' }, { now: T0 })).toMatchObject({ ok: false, code: 'upsell_not_found' });
    expect(await upsellOffersRepo.delete('uof_inconnu0000000000001')).toMatchObject({ ok: false, code: 'upsell_not_found' });
  });

  it('supprimer une offre visée par une présentation : upsell_offer_in_use', async () => {
    const offer = await upsellOffersRepo.create(offerInput(), { now: T0 });
    const draft = await upsellPresentationsRepo.createDraft({ offerId: offer.id, name: 'A', template: 'carte_case' }, { now: T0 });
    expect(draft.ok).toBe(true);
    expect(await upsellOffersRepo.delete(offer.id)).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.offerInUse });
    expect(await count('upsell_offer')).toBe(1);
  });

  it('supprimer une offre jamais utilisée', async () => {
    const offer = await upsellOffersRepo.create(offerInput(), { now: T0 });
    expect(await upsellOffersRepo.delete(offer.id)).toEqual({ ok: true, value: { id: offer.id } });
    expect(await count('upsell_offer')).toBe(0);
  });

  it('une offre déjà vendue ne se supprime pas et garde sa clé', async () => {
    const offer = await upsellOffersRepo.create(offerInput(), { now: T0 });
    await bench.client.query(`INSERT INTO orders (id) VALUES ('o_test0000000000000001')`);
    await bench.client.query(
      `INSERT INTO order_items (id, order_id, sku, name, quantity, unit_price_cents, line_kind, upsell_offer_id)
         VALUES ('oi_test000000000000001', 'o_test0000000000000001', 'FEMI-KIT-100', 'Kit duo', 1, 5900, 'upsell', $1)`,
      [offer.id],
    );
    expect(await upsellOffersRepo.delete(offer.id)).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.offerInUse, details: { reason: 'sold' } });
    expect(await upsellOffersRepo.update(offer.id, { key: 'autre-cle' }, { now: later(1) })).toMatchObject({
      ok: false,
      code: UPSELL_ERROR_CODES.offerInUse,
    });
    expect(await upsellOffersRepo.update(offer.id, { name: 'Nom corrigé' }, { now: later(1) })).toMatchObject({ ok: true });
  });

  it.each(['running', 'paused', 'completed'] as const)('offre servie (expérience %s) : ni prix changé, ni archivage', async (status) => {
    const { offer, presentation } = await publishedPresentation();
    await upsellOffersRepo.setStatus(offer.id, 'active', { now: later(2) });
    await seedExperiment(presentation.id, status);
    expect(await upsellOffersRepo.isServed(offer.id)).toBe(true);

    const price = await upsellOffersRepo.update(offer.id, { lines: [{ ...LINE, unitPriceWithCodeCents: 4900 }] }, { now: later(3) });
    expect(price).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.offerInUse });
    const archive = await upsellOffersRepo.setStatus(offer.id, 'archived', { now: later(3) });
    expect(archive).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.offerInUse });
    expect(await upsellOffersRepo.getById(offer.id)).toMatchObject({ status: 'active', lines: [{ unitPriceWithCodeCents: 5900 }] });

    // Ce qui ne change pas le prix reste permis.
    expect(await upsellOffersRepo.update(offer.id, { name: 'Renommée', lines: [LINE] }, { now: later(4) })).toMatchObject({ ok: true });
  });

  it('offre d\'une expérience arrêtée (poids à 0) ou en brouillon : prix et archivage permis', async () => {
    const { offer, presentation } = await publishedPresentation();
    await upsellOffersRepo.setStatus(offer.id, 'active', { now: later(2) });
    await seedExperiment(presentation.id, 'completed', 0);
    expect(await upsellOffersRepo.isServed(offer.id)).toBe(false);
    expect(await upsellOffersRepo.update(offer.id, { lines: [{ ...LINE, unitPriceWithCodeCents: 4900 }] }, { now: later(3) })).toMatchObject({ ok: true });
    expect(await upsellOffersRepo.setStatus(offer.id, 'archived', { now: later(4) })).toMatchObject({ ok: true, value: { status: 'archived' } });
    expect(await upsellOffersRepo.list({ status: 'archived' })).toHaveLength(1);
    expect(await upsellOffersRepo.list({ status: 'active' })).toHaveLength(0);
  });
});

describe('upsellPresentationsRepo', () => {
  it('crée un brouillon version 1 ; offre inconnue : upsell_not_found', async () => {
    const offer = await upsellOffersRepo.create(offerInput(), { now: T0 });
    const draft = await upsellPresentationsRepo.createDraft({ offerId: offer.id, name: 'A', template: 'carte_case' }, { now: T0 });
    if (!draft.ok) throw new Error('brouillon non créé');
    expect(draft.value.id).toMatch(/^upr_[a-z0-9]{16}$/u);
    expect(draft.value).toMatchObject({ status: 'draft', version: 1, sourcePresentationId: null, placement: 'step2_inline', content: {}, style: {}, publishedAt: null });
    const missing = await upsellPresentationsRepo.createDraft({ offerId: 'uof_inconnu0000000000001', name: 'A', template: 'carte_case' }, { now: T0 });
    expect(missing).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.notFound });
  });

  it('un brouillon se modifie ; version périmée : upsell_stale_version', async () => {
    const offer = await upsellOffersRepo.create(offerInput(), { now: T0 });
    const draft = await upsellPresentationsRepo.createDraft({ offerId: offer.id, name: 'A', template: 'carte_case' }, { now: T0 });
    if (!draft.ok) throw new Error('brouillon non créé');
    const first = await upsellPresentationsRepo.updateDraft(
      draft.value.id,
      { content: { fr: { titre: 'Un 2e kit pour maman ou ma sœur' } }, style: { fond: 'sable' } },
      { now: later(1), expectedUpdatedAt: draft.value.updatedAt },
    );
    expect(first).toMatchObject({ ok: true, value: { content: { fr: { titre: 'Un 2e kit pour maman ou ma sœur' } }, style: { fond: 'sable' } } });
    const second = await upsellPresentationsRepo.updateDraft(draft.value.id, { name: 'B' }, { now: later(2), expectedUpdatedAt: draft.value.updatedAt });
    expect(second).toEqual({ ok: false, code: UPSELL_ERROR_CODES.staleVersion });
    const publish = await upsellPresentationsRepo.publish(draft.value.id, { now: later(3), expectedUpdatedAt: draft.value.updatedAt });
    expect(publish).toEqual({ ok: false, code: UPSELL_ERROR_CODES.staleVersion });
    expect(await upsellPresentationsRepo.getById(draft.value.id)).toMatchObject({ name: 'A', status: 'draft' });
  });

  it('modifier une présentation publiée : upsell_presentation_frozen, rien n\'est écrit', async () => {
    const { presentation } = await publishedPresentation();
    expect(presentation).toMatchObject({ status: 'published', version: 1 });
    expect(presentation.publishedAt?.toISOString()).toBe(later(1).toISOString());

    const frozen = await upsellPresentationsRepo.updateDraft(presentation.id, { name: 'Autre nom' }, { now: later(5) });
    expect(frozen).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.presentationFrozen });
    const again = await upsellPresentationsRepo.publish(presentation.id, { now: later(5) });
    expect(again).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.presentationFrozen });
    expect(await upsellPresentationsRepo.getById(presentation.id)).toEqual(presentation);
  });

  it('« modifier » une publiée crée une ligne version + 1 liée par source_presentation_id', async () => {
    const { presentation } = await publishedPresentation();
    const next = await upsellPresentationsRepo.createNextVersion(presentation.id, { now: later(10) });
    if (!next.ok) throw new Error('version non créée');
    expect(next.value.id).not.toBe(presentation.id);
    expect(next.value).toMatchObject({
      status: 'draft',
      version: presentation.version + 1,
      sourcePresentationId: presentation.id,
      offerId: presentation.offerId,
      name: presentation.name,
      template: presentation.template,
      content: presentation.content,
      style: presentation.style,
      publishedAt: null,
    });
    // L'ancienne reste publiée, inchangée ; la nouvelle se modifie et se publie.
    expect(await upsellPresentationsRepo.getById(presentation.id)).toEqual(presentation);
    expect(await upsellPresentationsRepo.updateDraft(next.value.id, { name: 'A corrigée' }, { now: later(11) })).toMatchObject({ ok: true });
    expect(await upsellPresentationsRepo.publish(next.value.id, { now: later(12) })).toMatchObject({ ok: true, value: { status: 'published', version: 2 } });
    expect(await upsellPresentationsRepo.listDerived(presentation.id)).toHaveLength(1);
    expect(await upsellPresentationsRepo.list({ status: 'published' })).toHaveLength(2);
  });

  it('un brouillon n\'a pas de version suivante : upsell_bad_transition', async () => {
    const offer = await upsellOffersRepo.create(offerInput(), { now: T0 });
    const draft = await upsellPresentationsRepo.createDraft({ offerId: offer.id, name: 'A', template: 'carte_case' }, { now: T0 });
    if (!draft.ok) throw new Error('brouillon non créé');
    expect(await upsellPresentationsRepo.createNextVersion(draft.value.id, { now: later(1) })).toMatchObject({
      ok: false,
      code: UPSELL_ERROR_CODES.badTransition,
    });
  });

  it('dupliquer en variante : brouillon version 1 qui garde sa source', async () => {
    const { presentation } = await publishedPresentation();
    const copy = await upsellPresentationsRepo.duplicate(presentation.id, { name: 'A — variante' }, { now: later(10) });
    expect(copy).toMatchObject({
      ok: true,
      value: { status: 'draft', version: 1, name: 'A — variante', sourcePresentationId: presentation.id, content: presentation.content },
    });
  });

  it('présentation visée par un bras : ni suppression, ni archivage tant qu\'elle est servie', async () => {
    const { presentation } = await publishedPresentation();
    await seedExperiment(presentation.id, 'running');
    expect(await upsellPresentationsRepo.isServed(presentation.id)).toBe(true);
    expect(await upsellPresentationsRepo.delete(presentation.id)).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.presentationInUse });
    expect(await upsellPresentationsRepo.archive(presentation.id, { now: later(5) })).toMatchObject({
      ok: false,
      code: UPSELL_ERROR_CODES.presentationInUse,
    });
    expect(await upsellPresentationsRepo.getById(presentation.id)).toMatchObject({ status: 'published' });
  });

  it('présentation d\'une expérience arrêtée : archivage permis, suppression refusée (un bras la vise)', async () => {
    const { presentation } = await publishedPresentation();
    await seedExperiment(presentation.id, 'completed', 0);
    expect(await upsellPresentationsRepo.archive(presentation.id, { now: later(5) })).toMatchObject({ ok: true, value: { status: 'archived' } });
    expect(await upsellPresentationsRepo.publish(presentation.id, { now: later(6) })).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.badTransition });
    expect(await upsellPresentationsRepo.updateDraft(presentation.id, { name: 'x' }, { now: later(6) })).toMatchObject({
      ok: false,
      code: UPSELL_ERROR_CODES.presentationFrozen,
    });
    expect(await upsellPresentationsRepo.delete(presentation.id)).toMatchObject({ ok: false, code: UPSELL_ERROR_CODES.presentationInUse });
  });

  it('un brouillon jamais utilisé se supprime', async () => {
    const offer = await upsellOffersRepo.create(offerInput(), { now: T0 });
    const draft = await upsellPresentationsRepo.createDraft({ offerId: offer.id, name: 'A', template: 'carte_case' }, { now: T0 });
    if (!draft.ok) throw new Error('brouillon non créé');
    expect(await upsellPresentationsRepo.delete(draft.value.id)).toEqual({ ok: true, value: { id: draft.value.id } });
    expect(await count('upsell_presentation')).toBe(0);
  });
});

describe('base absente', () => {
  it('requireUpsellDb lève UpsellDbUnavailableError', async () => {
    const { __setTestDb } = await import('@/lib/db/client');
    __setTestDb(null);
    try {
      expect(() => requireUpsellDb()).toThrow(UpsellDbUnavailableError);
    } finally {
      __setTestDb(bench.db as unknown as Parameters<typeof __setTestDb>[0]);
    }
  });
});
