/**
 * Données d'upsell des parcours de bout en bout (UPS-054, UPS-055).
 *
 * Tout passe par `E2E_DATABASE_URL`, qui doit être la base de TEST du poste
 * (`…@127.0.0.1:55432/femiglow_test`) : toute autre adresse est refusée, ce
 * fichier efface des lignes.
 *
 *  - `seedUpsell` pose une offre, quatre présentations publiées (une par
 *    gabarit), une expérience en cours (témoin + a, b, c, d) et met le service
 *    en marche. Un bras se choisit par un LIEN DE RECETTE SIGNÉ
 *    `?upsell=<clé>&k=<jeton>` (AR21, revue I3) : `recipeQuery()` le compose.
 *    `?upsell=<clé>` seul ne force plus rien. Le jeton se calcule avec
 *    `PRICE_QUOTE_SECRET` : la même valeur doit être donnée au serveur de
 *    test ET à la commande Playwright.
 *  - `resetUpsellData` retire TOUTES les données d'upsell de la base de test,
 *    les commandes et les fiches qui en portent, et coupe le service : la base
 *    revient à « aucune donnée d'upsell » (décision CO-36).
 *  - `prepareShop` / `restoreShop` : état du magasin dont les parcours ont
 *    besoin (stock, code GLOW99 valide, pas de coupon automatique, AR31), relevé
 *    avant et remis après.
 *
 * Aucun numéro réel : `randomPhone()` tire un numéro au hasard, comme les
 * parcours existants.
 */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { expect, type BrowserContext, type Page } from '@playwright/test';
import postgres from 'postgres';

import { upsellRecipeQuery } from '../../src/lib/upsell/force-token';

export const E2E_DB_URL = process.env.E2E_DATABASE_URL;
const TEST_DB_PATTERN = /@127\.0\.0\.1:55432\/femiglow_test$/;

export type Sql = ReturnType<typeof postgres>;

/** Connexion à la base de test, ou une erreur claire : jamais une autre base. */
export function openTestDb(): Sql {
  if (!E2E_DB_URL) throw new Error('E2E_DATABASE_URL requis');
  if (!TEST_DB_PATTERN.test(E2E_DB_URL)) {
    throw new Error('E2E_DATABASE_URL doit désigner la base de test 127.0.0.1:55432/femiglow_test');
  }
  return postgres(E2E_DB_URL, { max: 1, onnotice: () => undefined });
}

/**
 * Paramètres d'un lien de recette signé pour un bras (revue I3) :
 * `upsell=<clé>&k=<jeton>`. Le jeton est le même que celui que l'atelier
 * affiche (« Copier le lien de recette ») : HMAC de la clé de bras dans son
 * expérience, par `PRICE_QUOTE_SECRET`. Cette variable doit donc valoir, pour
 * Playwright, ce qu'elle vaut pour le serveur de test.
 */
export function recipeQuery(experimentId: string, armKey: string): string {
  const query = upsellRecipeQuery({ experimentId, armKey });
  if (!query) throw new Error('PRICE_QUOTE_SECRET requis (32 caractères au moins), identique à celui du serveur de test : sans lui, aucun lien de recette.');
  return query;
}

export const KIT_SKU = 'FEMI-KIT-100';
export const PROMO_CODE = 'GLOW99';

export const E2E_UPSELL = {
  offerId: 'uof_e2eduo00000000000001',
  offerKey: 'e2e-duo',
  crmLabel: 'Kit duo',
  mediaId: 'me_e2eupsellduo00001',
  experimentId: 'uex_e2eparcours000000001',
  experimentKey: 'e2e-parcours',
  /** Prix du 2e kit, en centimes : sans code, avec code. */
  unitPriceCents: 9900,
  unitPriceWithCodeCents: 5900,
  arms: {
    temoin: { id: 'uar_e2etemoin00000000001', template: null },
    a: { id: 'uar_e2ebrasa000000000001', template: 'carte_case', presentationId: 'upr_e2ecartecase00000001' },
    b: { id: 'uar_e2ebrasb000000000001', template: 'carte_photo', presentationId: 'upr_e2ecartephoto0000001' },
    c: { id: 'uar_e2ebrasc000000000001', template: 'ligne_discrete', presentationId: 'upr_e2elignediscrete0001' },
    d: { id: 'uar_e2ebrasd000000000001', template: 'bascule_duo', presentationId: 'upr_e2ebasculeduo0000001' },
  },
} as const;

export type E2eArmKey = keyof typeof E2E_UPSELL.arms;
export const CARD_ARMS = ['a', 'b', 'c', 'd'] as const;

/** Textes de départ du dossier (`04-experience-cliente/textes.csv`). */
const CARTE = {
  fr: {
    titre: 'Un 2e kit pour maman ou ma sœur',
    prix: '+{{prix}}',
    prix_reference: 'au lieu de {{prix_reference}}',
    assurance: 'Même colis, même livraison.',
    titre_coche: '2e kit ajouté · vous économisez {{economie}}',
    detail_coche: '{{nb_kits}} kits · {{total}} + livraison',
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
const CONTENT: Record<string, unknown> = {
  carte_case: CARTE,
  carte_photo: {
    fr: { ...CARTE.fr, image_alt: 'Deux kits FemiGlow côte à côte' },
    ar: { ...CARTE.ar, image_alt: 'كيتان من FemiGlow جنبًا إلى جنب' },
  },
  ligne_discrete: {
    fr: {
      titre: "J'ajoute un 2e kit",
      prix: '+{{prix}}',
      prix_reference: 'au lieu de {{prix_reference}}',
      titre_coche: '2e kit ajouté · {{total}} + livraison',
    },
    ar: {
      titre: 'أضيف كيتًا ثانيًا',
      prix: '+{{prix}}',
      prix_reference: 'بدل {{prix_reference}}',
      titre_coche: 'أُضيف الكيت الثاني · {{total}} + التوصيل',
    },
  },
  bascule_duo: {
    fr: {
      option_legende: 'Nombre de kits',
      option_un: '1 kit',
      option_un_detail: 'Ma commande',
      option_deux: '2 kits',
      option_deux_detail: '{{prix_par_kit}} le kit',
      prix: '+{{prix}}',
      prix_reference: 'au lieu de {{prix_reference}}',
    },
    ar: {
      option_legende: 'عدد الكيتات',
      option_un: 'كيت واحد',
      option_un_detail: 'طلبي',
      option_deux: 'كيتان',
      option_deux_detail: '{{prix_par_kit}} للكيت الواحد',
      prix: '+{{prix}}',
      prix_reference: 'بدل {{prix_reference}}',
    },
  },
};

const SNAPSHOT_FILE = path.join(os.tmpdir(), 'femiglow-upsell-e2e-shop.json');

interface ShopSnapshot {
  stock: Array<{ sku: string; available: number; reserved: number; sell_when_out: boolean }>;
  coupons: Array<{ id: string; status: string; ends_at: string | null; usage_count: number }>;
}

/**
 * Magasin prêt pour les parcours : stock vendable, GLOW99 valide, aucun coupon
 * automatique (comme en production, AR31). L'état d'avant est rangé dans un
 * fichier temporaire, une seule fois, pour survivre au redémarrage d'un worker.
 */
export async function prepareShop(sql: Sql): Promise<void> {
  const existing = await fs.readFile(SNAPSHOT_FILE, 'utf8').catch(() => null);
  if (existing === null) {
    const stock = await sql<ShopSnapshot['stock']>`
      SELECT sku, available, reserved, sell_when_out FROM product_stock WHERE sku = ${KIT_SKU}`;
    const coupons = await sql<ShopSnapshot['coupons']>`
      SELECT id, status::text AS status, ends_at::text AS ends_at, usage_count FROM coupons
      WHERE code = ${PROMO_CODE} OR type::text = 'welcome_auto'`;
    const snapshot: ShopSnapshot = { stock: [...stock], coupons: [...coupons] };
    await fs.writeFile(SNAPSHOT_FILE, JSON.stringify(snapshot), 'utf8');
  }
  await sql`UPDATE product_stock SET available = 500, reserved = 0, sell_when_out = true WHERE sku = ${KIT_SKU}`;
  await sql`UPDATE coupons SET ends_at = NULL, status = 'active' WHERE code = ${PROMO_CODE}`;
  await sql`UPDATE coupons SET status = 'paused' WHERE type::text = 'welcome_auto' AND status::text = 'active'`;
}

export async function restoreShop(sql: Sql): Promise<void> {
  const raw = await fs.readFile(SNAPSHOT_FILE, 'utf8').catch(() => null);
  if (raw === null) return;
  const snapshot = JSON.parse(raw) as ShopSnapshot;
  for (const row of snapshot.stock) {
    await sql`UPDATE product_stock SET available = ${row.available}, reserved = ${row.reserved},
      sell_when_out = ${row.sell_when_out} WHERE sku = ${row.sku}`;
  }
  for (const row of snapshot.coupons) {
    await sql`UPDATE coupons SET status = ${row.status}::coupon_status, ends_at = ${row.ends_at}::timestamptz,
      usage_count = ${row.usage_count} WHERE id = ${row.id}`;
  }
  await fs.rm(SNAPSHOT_FILE, { force: true });
}

/** Interrupteur de l'admin (`upsell_settings.enabled`). */
export async function setUpsellEnabled(sql: Sql, enabled: boolean): Promise<void> {
  await sql`
    INSERT INTO upsell_settings (id, enabled) VALUES ('default', ${enabled})
    ON CONFLICT (id) DO UPDATE SET enabled = ${enabled}, updated_at = now()`;
}

/**
 * Retire toutes les données d'upsell de la base de test, avec les commandes et
 * les fiches qui en portent, plus les fiches des numéros donnés. Service coupé.
 */
export async function resetUpsellData(sql: Sql, phones: readonly string[] = []): Promise<void> {
  const e164 = phones.map((phone) => `+212${phone}`);
  const leads = await sql<Array<{ id: string }>>`
    SELECT id FROM chat_lead
    WHERE upsell_state IS NOT NULL
       OR id IN (SELECT chat_lead_id FROM upsell_assignment)
       OR phone_e164 = ANY(${e164})`;
  const leadIds = leads.map((row) => row.id);
  const orders = await sql<Array<{ id: string }>>`
    SELECT id FROM orders
    WHERE upsell_cents > 0 OR upsell_arm_id IS NOT NULL OR chat_lead_id = ANY(${leadIds})
       OR id IN (SELECT order_id FROM order_items WHERE line_kind = 'upsell' OR upsell_offer_id IS NOT NULL)`;
  const orderIds = orders.map((row) => row.id);
  await sql`DELETE FROM coupon_events WHERE order_id = ANY(${orderIds})`;
  // Crédit de fidélité émis à la commande (code FG-…) : il part avec la commande de test.
  await sql`DELETE FROM coupon_grants WHERE source_order_id = ANY(${orderIds}) OR lead_id = ANY(${leadIds}) OR phone_e164 = ANY(${e164})`;
  await sql`DELETE FROM upsell_assignment`;
  await sql`DELETE FROM orders WHERE id = ANY(${orderIds})`;
  await sql`DELETE FROM upsell_decision_log`;
  await sql`UPDATE upsell_experiment SET winner_arm_id = NULL`;
  await sql`DELETE FROM upsell_arm`;
  await sql`DELETE FROM upsell_experiment`;
  await sql`DELETE FROM upsell_presentation`;
  await sql`DELETE FROM upsell_offer`;
  await sql`DELETE FROM media WHERE id = ${E2E_UPSELL.mediaId}`;
  await sql`DELETE FROM lead_event_outbox WHERE lead_id = ANY(${leadIds})`;
  // La session du formulaire emporte sa fiche (clé étrangère en cascade).
  await sql`DELETE FROM chat_session WHERE kind = 'wizard_pivot' AND id IN (SELECT session_id FROM chat_lead WHERE id = ANY(${leadIds}))`;
  await sql`DELETE FROM chat_lead WHERE id = ANY(${leadIds})`;
  await sql`UPDATE upsell_settings SET enabled = false, holdout_default_pct = 10, guardrail_drop_bp = 150,
    updated_at = now(), updated_by = NULL WHERE id = 'default'`;
}

/** Offre, présentations (une par gabarit), expérience en cours ; service en marche. */
export async function seedUpsell(sql: Sql): Promise<void> {
  const [variant] = await sql<Array<{ id: string }>>`SELECT id FROM product_variants WHERE sku = ${KIT_SKU} LIMIT 1`;
  if (!variant) throw new Error(`Variante ${KIT_SKU} absente de la base de test`);
  const lines = [
    {
      sku: KIT_SKU,
      variantId: variant.id,
      quantity: 1,
      unitPriceCents: E2E_UPSELL.unitPriceCents,
      unitPriceWithCodeCents: E2E_UPSELL.unitPriceWithCodeCents,
      compareAtUnitPriceCents: null,
      compareAtSource: 'main_net',
    },
  ];
  const eligibility = { locales: ['fr', 'ar'], devices: [], coupon: 'any', cities: { mode: 'all', slugs: [] }, mainSkus: [] };
  await sql`
    INSERT INTO upsell_offer (id, key, name, type, status, lines, eligibility, crm_label, max_per_order)
    VALUES (${E2E_UPSELL.offerId}, ${E2E_UPSELL.offerKey}, 'e2e — 2e kit : 59 avec code, 99 sans', 'extra_unit', 'active',
            ${sql.json(lines)}, ${sql.json(eligibility)}, ${E2E_UPSELL.crmLabel}, 1)`;
  // Vignette de `carte_photo` : un fichier du dossier public, servi par le site lui-même.
  await sql`
    INSERT INTO media (id, kind, source, slug, original_url, alt, status)
    VALUES (${E2E_UPSELL.mediaId}, 'image', 'upload', 'e2e-upsell-deux-kits', '/products/kit-principale.png', 'Deux kits', 'ready')`;
  const styles: Record<string, { fond: string; bordure: string; accent: string }> = {
    carte_case: { fond: 'sable', bordure: 'aucune', accent: 'sauge_profond' },
    carte_photo: { fond: 'ivoire', bordure: 'fine', accent: 'sauge_profond' },
    ligne_discrete: { fond: 'ivoire', bordure: 'aucune', accent: 'sauge_profond' },
    bascule_duo: { fond: 'ivoire', bordure: 'fine', accent: 'sauge_profond' },
  };
  await sql`
    INSERT INTO upsell_experiment (id, key, name, status, placement, strategy, strategy_config, holdout_pct, started_at)
    VALUES (${E2E_UPSELL.experimentId}, ${E2E_UPSELL.experimentKey}, 'e2e — parcours', 'running', 'step2_inline', 'fixed',
            '{}'::jsonb, 20, now())`;
  await sql`
    INSERT INTO upsell_arm (id, experiment_id, key, label, is_control, presentation_id, base_weight_bp, weight_bp)
    VALUES (${E2E_UPSELL.arms.temoin.id}, ${E2E_UPSELL.experimentId}, 'temoin', 'Témoin', true, NULL, 2000, 2000)`;
  for (const key of CARD_ARMS) {
    const arm = E2E_UPSELL.arms[key];
    await sql`
      INSERT INTO upsell_presentation (id, offer_id, name, template, placement, content, style, media_id, status, published_at)
      VALUES (${arm.presentationId}, ${E2E_UPSELL.offerId}, ${`e2e — ${arm.template}`}, ${arm.template}, 'step2_inline',
              ${sql.json(CONTENT[arm.template] as never)}, ${sql.json(styles[arm.template]!)},
              ${arm.template === 'carte_photo' ? E2E_UPSELL.mediaId : null}, 'published', now())`;
    await sql`
      INSERT INTO upsell_arm (id, experiment_id, key, label, is_control, presentation_id, base_weight_bp, weight_bp)
      VALUES (${arm.id}, ${E2E_UPSELL.experimentId}, ${key}, ${`e2e ${key}`}, false, ${arm.presentationId}, 2000, 2000)`;
  }
  await setUpsellEnabled(sql, true);
}

// ───────────────────────────── navigateur ─────────────────────────────

export function randomPhone(): string {
  return `6${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
}

/**
 * Aucune requête ne sort du poste : tout ce qui ne va pas au serveur local est
 * coupé (balises, pixels, polices tierces). Rend la liste des adresses coupées.
 */
export async function blockExternalRequests(context: BrowserContext, baseURL: string): Promise<string[]> {
  const origin = new URL(baseURL).origin;
  const blocked: string[] = [];
  await context.route(
    (url) => url.origin !== origin && url.protocol !== 'data:' && url.protocol !== 'blob:',
    (route) => {
      blocked.push(route.request().url());
      return route.abort();
    },
  );
  return blocked;
}

/** Requêtes de la page vers le serveur, chemin et méthode. */
export function recordRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    seen.push(`${request.method()} ${url.pathname}${url.search}`);
  });
  return seen;
}

/**
 * Page du kit, stockage vidé, bandeau de cookies refusé. `query` : sans le `?`.
 * Le stockage se vide depuis une adresse du site qui ne monte pas le formulaire :
 * en quittant /kit, le formulaire réécrit son état, et la fiche reprendrait.
 */
export async function freshKit(page: Page, query = '', prefix = ''): Promise<void> {
  const url = `${prefix}/kit?cta=scroll${query ? `&${query}` : ''}`;
  await page.goto('/robots.txt');
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.goto(url);
  await page
    .getByRole('button', { name: /tout refuser|رفض/i })
    .first()
    .click({ timeout: 3_000 })
    .catch(() => undefined);
}

export async function fillLead(page: Page, firstName: string, phone: string): Promise<void> {
  const lead = page.getByTestId('wizard-step-lead');
  // Délais larges : en développement, la première requête d'une route la compile.
  await expect(lead).toBeVisible({ timeout: 60_000 });
  await lead.locator('input[autocomplete="given-name"], input[name=firstName]').first().fill(firstName);
  await lead.locator('input[type=tel], input[name=phone]').first().fill(phone);
  const box = lead.locator('input[type=checkbox]').first();
  if (!(await box.isChecked())) await box.check({ force: true });
  await page.getByTestId('wizard-lead-submit').evaluate((el) => (el as HTMLElement).click());
  await expect(page.getByTestId('wizard-step-address')).toBeVisible({ timeout: 60_000 });
}

/** Choisit la ville dans la liste ; la carte du 2e kit s'ouvre alors (si la fiche en a une). */
export async function chooseCity(page: Page, typed = 'Marrak', slug = 'marrakech'): Promise<void> {
  const city = page.getByTestId('wizard-address-city');
  const option = page.getByTestId(`wizard-address-city-option-${slug}`);
  // La liste peut se refermer si la page se redessine pendant la saisie : on resaisit.
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    await city.fill('');
    await city.fill(typed);
    const shown = await option
      .waitFor({ state: 'visible', timeout: 6_000 })
      .then(() => true)
      .catch(() => false);
    if (shown) break;
  }
  await option.click();
  await expect(page.getByTestId('wizard-shipping-notice')).toBeVisible({ timeout: 30_000 });
}

export async function confirmOrder(page: Page, street = 'Hay Salam, rue 4, n 12'): Promise<void> {
  await page.getByTestId('wizard-address-line1').fill(street);
  await page.getByTestId('wizard-inline-confirm').evaluate((el) => (el as HTMLElement).click());
  await expect(page.getByTestId('wizard-step-thankyou')).toBeVisible({ timeout: 90_000 });
}

/** La bulle d'erreurs de Next en développement n'a rien à faire dans une capture. */
export async function hideDevOverlay(page: Page): Promise<void> {
  await page.addStyleTag({ content: 'nextjs-portal{display:none !important}' }).catch(() => undefined);
}

/** Dossier des captures du dossier de conception. */
export const CAPTURES_DIR = path.resolve(process.cwd(), '../../docs/upsell-duo/12-plans/captures');

export async function capture(page: Page, name: string): Promise<void> {
  await fs.mkdir(CAPTURES_DIR, { recursive: true });
  await hideDevOverlay(page);
  await page.screenshot({ path: path.join(CAPTURES_DIR, `${name}.png`) });
}

/** Fiche d'un numéro de test, attendue jusqu'à 15 s. */
export async function leadByPhone(sql: Sql, phone: string): Promise<{ id: string; upsell_state: unknown; purchased_at: unknown }> {
  let row: { id: string; upsell_state: unknown; purchased_at: unknown } | undefined;
  await expect
    .poll(
      async () => {
        [row] = await sql<Array<{ id: string; upsell_state: unknown; purchased_at: unknown }>>`
          SELECT id, upsell_state, purchased_at FROM chat_lead
          WHERE phone_e164 = ${`+212${phone}`} ORDER BY created_at DESC LIMIT 1`;
        return Boolean(row);
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  return row!;
}
