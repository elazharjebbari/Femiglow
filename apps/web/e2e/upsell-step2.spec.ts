/**
 * Upsell « 2e kit » — parcours de bout en bout de la cliente (UPS-054).
 * Vrai navigateur (mobile 360 × 640), serveur local, vraie base PostgreSQL de test.
 *
 *   CHECKOUT_UPSELL=on DATABASE_URL=<base de test> I18N_ENABLED=true NEXT_DIST_DIR=.next-upsell-e2e \
 *     PRICE_QUOTE_SECRET=<secret de test> pnpm exec next dev -p 3220
 *   PLAYWRIGHT_BASE_URL=http://127.0.0.1:3220 E2E_DATABASE_URL=<base de test> \
 *     PRICE_QUOTE_SECRET=<le même secret de test> \
 *     pnpm exec playwright test e2e/upsell-step2.spec.ts --project=chromium --no-deps
 *
 * Le bras se choisit par un lien de recette signé (`recipe`, revue I3) : le
 * secret de test (32 caractères au moins, jamais celui d'un `.env*`) est donné
 * en ligne de commande, le même au serveur et à Playwright.
 *
 * Couvre COUPE-08, E2E-01 à E2E-06, RTL-04, A11Y-06 de la matrice
 * (docs/upsell-duo/11-qualite-tests/matrice-tests.csv) et mesure la règle A3.
 * Les captures et les mesures vont dans docs/upsell-duo/12-plans/captures/.
 *
 * Aucune requête ne sort du poste (`blockExternalRequests`) ; les numéros de
 * téléphone sont tirés au hasard ; les données posées sont retirées à la fin.
 * Chromium ne simule pas le clavier virtuel : « clavier fermé » est le seul cas mesuré.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

import {
  blockExternalRequests,
  capture,
  CAPTURES_DIR,
  CARD_ARMS,
  chooseCity,
  confirmOrder,
  E2E_DB_URL,
  E2E_UPSELL,
  fillLead,
  freshKit,
  leadByPhone,
  openTestDb,
  prepareShop,
  PROMO_CODE,
  randomPhone,
  recipeQuery,
  recordRequests,
  resetUpsellData,
  restoreShop,
  seedUpsell,
  setUpsellEnabled,
  type E2eArmKey,
  type Sql,
} from './_helpers/upsell';

test.skip(!E2E_DB_URL, 'E2E_DATABASE_URL requis');
test.use({ viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true });
test.describe.configure({ mode: 'serial' });

/** Livraison à Marrakech dans la base de test, en dirhams. */
const SHIPPING = 35;
const KIT = 199;
const KIT_WITH_CODE = 99;
const DUO = 99;
const DUO_WITH_CODE = 59;

let sql: Sql;
const phones: string[] = [];
const measures: Record<string, unknown>[] = [];

function newPhone(): string {
  const phone = randomPhone();
  phones.push(phone);
  return phone;
}

const slot = (page: Page): Locator => page.getByTestId('wizard-upsell');

/**
 * Lien de recette signé d'un bras (revue I3) : `upsell=<clé>&k=<jeton>`.
 * `?upsell=<clé>` seul ne force plus rien. Jeton calculé par la fonction du
 * serveur (`upsellRecipeQuery`), avec le même `PRICE_QUOTE_SECRET`.
 */
const recipe = (arm: E2eArmKey): string => recipeQuery(E2E_UPSELL.experimentId, arm);
const total = (page: Page): Locator => page.getByTestId('wizard-action-total-amount');

/**
 * Étape 2 d'une fiche neuve.
 *
 * En développement, Next compile les routes à la demande et les oublie après
 * une minute d'inactivité. Une compilation peut alors dépasser les deux délais
 * de l'upsell (lecture à la page : 1 500 ms, journal `upsell.serve.failed` ;
 * tirage du bras : 1 500 ms côté navigateur) : la fiche reste hors expérience,
 * sans carte, comme prévu (R1). Quand un tirage est attendu, on réveille donc
 * la route d'abord, on attend la réponse du tirage, et on recharge au besoin
 * (trois fois au plus).
 */
async function openStep2(
  page: Page,
  options: { query?: string; prefix?: string; firstName?: string; phone?: string; expectCard: boolean; expectAssign?: boolean },
): Promise<string> {
  const expectAssign = options.expectCard || options.expectAssign === true;
  let phone = options.phone ?? newPhone();
  for (let attempt = 1; ; attempt += 1) {
    await freshKit(page, options.query ?? '', options.prefix ?? '');
    if (!expectAssign) {
      await fillLead(page, options.firstName ?? 'Salma', phone);
      return phone;
    }
    // Réveil des deux routes (corps refusés, rien n'est écrit) : hors de la page, donc hors des requêtes relevées.
    await page.request.post('/api/checkout/lead', { data: {}, failOnStatusCode: false });
    await page.request.patch('/api/checkout/lead/cl_reveil000000000000/upsell', { data: {}, failOnStatusCode: false });
    const assigned = page
      .waitForResponse((response) => response.request().method() === 'PATCH' && /\/api\/checkout\/lead\/[^/]+\/upsell$/.test(new URL(response.url()).pathname), { timeout: 15_000 })
      .then(async (response) => ((await response.json()) as { applied?: boolean }).applied === true)
      .catch(() => false);
    await fillLead(page, options.firstName ?? 'Salma', phone);
    const applied = await assigned;
    const attached = !options.expectCard
      ? true
      : await slot(page)
          .waitFor({ state: 'attached', timeout: 5_000 })
          .then(() => true)
          .catch(() => false);
    if (applied && attached) return phone;
    if (attempt >= 3) throw new Error('Le tirage du bras n’a pas répondu après trois chargements');
    test.info().annotations.push({ type: 'rechargement', description: `tirage sans réponse au chargement ${attempt}` });
    if (!options.phone) phone = newPhone();
  }
}

/**
 * axe sur l'étape 2 seulement (le formulaire, carte comprise) : mêmes seuils que
 * `_helpers/axe-e2e.ts` (sérieux et critique). Le reste de la page /kit a ses
 * propres constats, antérieurs à l'upsell, hors du critère de UPS-054.
 */
async function expectStep2Accessible(page: Page, context: string): Promise<void> {
  const results = await new AxeBuilder({ page }).include('[data-testid="wizard-shell"]').analyze();
  const blocking = results.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical');
  const report = blocking
    .map((violation) => `[${violation.impact}] ${violation.id} — ${violation.nodes.map((node) => node.target.join(' ')).join(' ; ')}`)
    .join('\n');
  expect(blocking.map((violation) => violation.id), `axe ${context} :\n${report}`).toEqual([]);
}

/** La carte a fini de s'ouvrir (240 ms) et la page de se recentrer : sa boîte ne bouge plus. */
async function cardSettled(page: Page): Promise<void> {
  const card = slot(page).locator('[data-fond]');
  let last = '';
  await expect
    .poll(
      async () => {
        const box = await card.boundingBox();
        const now = JSON.stringify(box);
        const same = box !== null && box.height > 20 && now === last;
        last = now;
        return same;
      },
      { intervals: [200], timeout: 15_000 },
    )
    .toBe(true);
}

/** Fin du fondu des textes (240 ms) : un seul texte par cellule est visible, l'autre est à zéro. */
async function swapSettled(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        slot(page).evaluate((el) =>
          [...el.querySelectorAll('.upsell-swap')].every((swap) => {
            const [off, on] = [...swap.children].map((child) => Number(getComputedStyle(child).opacity));
            return (off === 0 && on === 1) || (off === 1 && on === 0);
          }),
        ),
      { intervals: [50], timeout: 5_000 },
    )
    .toBe(true);
}

/**
 * Coche la case dans la page et relève, image par image, l'opacité des deux
 * textes du titre pendant `durationMs`. `overlap` : le plus grand « minimum des
 * deux opacités » vu (0 = jamais lisibles ensemble) ; `settledAfterMs` : temps
 * au bout duquel l'ancien texte est à 0 et le nouveau à 1.
 */
async function sampleSwap(page: Page, durationMs = 600): Promise<{ overlap: number; settledAfterMs: number | null; frames: number }> {
  return slot(page).evaluate(
    (el, duration) =>
      new Promise<{ overlap: number; settledAfterMs: number | null; frames: number }>((resolve) => {
        const title = el.querySelector('.upsell-title.upsell-swap')!;
        const [off, on] = [...title.children] as HTMLElement[];
        const input = el.querySelector<HTMLInputElement>('input[type=checkbox]')!;
        let overlap = 0;
        let settledAfterMs: number | null = null;
        let frames = 0;
        const start = performance.now();
        input.click();
        const tick = () => {
          const elapsed = performance.now() - start;
          const offOpacity = Number(getComputedStyle(off!).opacity);
          const onOpacity = Number(getComputedStyle(on!).opacity);
          frames += 1;
          overlap = Math.max(overlap, Math.min(offOpacity, onOpacity));
          if (settledAfterMs === null && offOpacity === 0 && onOpacity === 1) settledAfterMs = Math.round(elapsed);
          if (elapsed < duration) requestAnimationFrame(tick);
          else resolve({ overlap: Math.round(overlap * 100) / 100, settledAfterMs, frames });
        };
        requestAnimationFrame(tick);
      }),
    durationMs,
  );
}

/**
 * Où tombent, à l'image, le signe, le nombre et la devise d'un montant
 * (abscisses en px). Lit les boîtes des caractères, pas le texte du DOM.
 */
async function amountBoxes(amountEl: Locator): Promise<{ sign: { left: number; right: number } | null; number: { left: number; right: number }; currency: { left: number; right: number } | null }> {
  return amountEl.evaluate((el) => {
    const boxes: Record<'sign' | 'number' | 'currency', { left: number; right: number } | null> = { sign: null, number: null, currency: null };
    const add = (kind: 'sign' | 'number' | 'currency', rect: DOMRect) => {
      if (rect.width === 0) return;
      const current = boxes[kind];
      boxes[kind] = current
        ? { left: Math.min(current.left, rect.left), right: Math.max(current.right, rect.right) }
        : { left: rect.left, right: rect.right };
    };
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? '';
      for (let index = 0; index < text.length; index += 1) {
        const char = text[index]!;
        const kind = /[+\u2212-]/u.test(char) ? 'sign' : /[0-9]/u.test(char) ? 'number' : /\s/u.test(char) ? null : 'currency';
        if (!kind) continue;
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        add(kind, range.getBoundingClientRect());
      }
    }
    const round = (box: { left: number; right: number } | null) => (box ? { left: Math.round(box.left * 10) / 10, right: Math.round(box.right * 10) / 10 } : null);
    return { sign: round(boxes.sign), number: round(boxes.number)!, currency: round(boxes.currency) };
  });
}

async function toggle(page: Page, on: boolean): Promise<void> {
  await cardSettled(page);
  // La carte est à l'écran dès la ville choisie, en page comme dans le panneau (A3) ; on la centre quand même
  // avant d'agir : la note ou le code promo, ouverts par un parcours, peuvent l'avoir déplacée.
  await slot(page)
    .locator('[data-fond]')
    .evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const template = await slot(page).getAttribute('data-template');
  if (template === 'bascule_duo') {
    await slot(page)
      .locator('input[type=radio]')
      .nth(on ? 1 : 0)
      .check({ force: true });
  } else {
    await slot(page).locator('input[type=checkbox]').setChecked(on, { force: true });
  }
  await expect(slot(page)).toHaveAttribute('data-upsell-state', on ? 'selected' : 'idle');
  await swapSettled(page);
}

/** Montant tel que le formulaire l'écrit, espaces insécables compris. */
const amount = (value: number, currency = 'MAD'): RegExp => new RegExp(`${value}\\s*${currency}`);

interface OrderRow {
  id: string;
  total_cents: number;
  shipping_cents: number;
  upsell_cents: number;
  upsell_arm_id: string | null;
  coupon_code: string | null;
}
interface ItemRow {
  sku: string;
  quantity: number;
  unit_price_cents: number;
  line_kind: string;
  upsell_offer_id: string | null;
  compare_at_unit_price_cents: number | null;
}
interface AssignmentRow {
  arm_id: string;
  forced: boolean;
  selected_final: boolean;
  order_id: string | null;
  order_net_cents: number | null;
  upsell_cents: number;
}

async function ordersOf(phone: string): Promise<OrderRow[]> {
  return sql<OrderRow[]>`
    SELECT o.id, o.total_cents, o.shipping_cents, o.upsell_cents, o.upsell_arm_id, o.coupon_code
    FROM orders o JOIN chat_lead l ON l.id = o.chat_lead_id
    WHERE l.phone_e164 = ${`+212${phone}`} ORDER BY o.created_at`;
}

async function itemsOf(orderId: string): Promise<ItemRow[]> {
  return sql<ItemRow[]>`
    SELECT sku, quantity, unit_price_cents, line_kind, upsell_offer_id, compare_at_unit_price_cents
    FROM order_items WHERE order_id = ${orderId} ORDER BY line_kind, id`;
}

async function assignmentOf(leadId: string): Promise<AssignmentRow | undefined> {
  const [row] = await sql<AssignmentRow[]>`
    SELECT arm_id, forced, selected_final, order_id, order_net_cents, upsell_cents
    FROM upsell_assignment WHERE chat_lead_id = ${leadId}`;
  return row;
}

/** Arbre des rôles de l'étape 2, sans ce qui change d'une fiche à l'autre (numéro relu). */
async function step2Roles(page: Page): Promise<string> {
  const raw = await page.getByTestId('wizard-shell').ariaSnapshot();
  return raw.replace(/0\d(?:[   ]\d{2}){4}/g, '06 00 00 00 00');
}

/**
 * Mesure A3 : hauteur de la carte, et place qu'occupe l'étape 2 (de la ligne
 * d'avancement au bas de la carte) contre la place libre entre l'en-tête du
 * site et la barre d'action. En mode panneau : défilement du corps du panneau.
 */
async function measureStep2(page: Page, label: string): Promise<Record<string, unknown>> {
  await cardSettled(page);
  const result = await page.evaluate(() => {
    const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    const round = (value: number) => Math.round(value * 10) / 10;
    const slotEl = byId('wizard-upsell');
    const card = slotEl?.querySelector<HTMLElement>('[data-fond]') ?? null;
    const bar = byId('wizard-action-bar');
    const progress = byId('wizard-progress-line');
    const dialog = slotEl?.closest<HTMLElement>('[role="dialog"]') ?? null;
    const header = document.querySelector<HTMLElement>('header');
    if (!card || !bar || !progress) return null;
    // Conteneur qui défile : le corps du panneau, sinon la fenêtre.
    let scroller: HTMLElement | null = null;
    for (let el = card.parentElement; el && el !== document.body; el = el.parentElement) {
      const overflowY = getComputedStyle(el).overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll') {
        scroller = el;
        break;
      }
    }
    const cardRect = card.getBoundingClientRect();
    const barRect = bar.getBoundingClientRect();
    const progressRect = progress.getBoundingClientRect();
    const topLimit = dialog ? dialog.getBoundingClientRect().top : header ? header.getBoundingClientRect().bottom : 0;
    const needed = cardRect.bottom - progressRect.top;
    const available = barRect.top - topLimit;
    return {
      mode: dialog ? 'panneau' : 'page',
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      cardHeight: round(cardRect.height),
      cardWidth: round(cardRect.width),
      barHeight: round(barRect.height),
      topLimit: round(topLimit),
      neededFromProgressToCard: round(needed),
      availableAboveBar: round(available),
      fitsWithoutScroll: needed <= available + 0.5,
      cardFullyVisibleNow: cardRect.top >= topLimit - 0.5 && cardRect.bottom <= barRect.top + 0.5,
      panelScrollablePx: scroller && dialog ? scroller.scrollHeight - scroller.clientHeight : null,
      horizontalOverflowPx: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
  expect(result, `mesure impossible : ${label}`).not.toBeNull();
  const row = { cas: label, ...result! };
  measures.push(row);
  return row;
}

test.beforeAll(async () => {
  sql = openTestDb();
  await resetUpsellData(sql);
  await prepareShop(sql);
  await seedUpsell(sql);
});

test.afterAll(async () => {
  if (measures.length > 0) {
    await fs.mkdir(CAPTURES_DIR, { recursive: true });
    // Un passage partiel (-g) ne perd pas les mesures des autres cas : on remplace par « cas ».
    const file = path.join(CAPTURES_DIR, 'mesures-a3.json');
    const previous = await fs
      .readFile(file, 'utf8')
      .then((raw) => JSON.parse(raw) as Record<string, unknown>[])
      .catch(() => [] as Record<string, unknown>[]);
    const fresh = new Set(measures.map((row) => row.cas));
    const merged = [...previous.filter((row) => !fresh.has(row.cas)), ...measures];
    await fs.writeFile(file, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');
  }
  await resetUpsellData(sql, phones);
  await restoreShop(sql);
  await sql.end();
});

test.beforeEach(async ({ context, baseURL }) => {
  test.setTimeout(240_000);
  await blockExternalRequests(context, baseURL!);
});

test.describe('service coupé (COUPE-08)', () => {
  test.beforeAll(async () => setUpsellEnabled(sql, false));
  test.afterAll(async () => setUpsellEnabled(sql, true));

  test('/kit : pas de carte, aucune requête …/upsell, commande d’un kit comme aujourd’hui', async ({ page }) => {
    const requests = recordRequests(page);
    const phone = await openStep2(page, { expectCard: false });
    await capture(page, 'coupe-fr-etape2-arrivee');
    await chooseCity(page);
    await page.waitForTimeout(1_000);
    await expect(slot(page)).toHaveCount(0);
    await expect(page.locator('.upsell-card, .upsell-duo')).toHaveCount(0);
    await expect(total(page)).toHaveText(amount(KIT + SHIPPING));
    await capture(page, 'coupe-fr-etape2-ville');
    await fs.writeFile(path.join(CAPTURES_DIR, 'coupe-fr-etape2-roles.txt'), `${await step2Roles(page)}\n`, 'utf8');

    await confirmOrder(page);
    await expect(page.getByTestId('wizard-thankyou-upsell')).toHaveCount(0);
    await capture(page, 'coupe-fr-remerciement');
    expect(requests.filter((request) => request.includes('/upsell'))).toEqual([]);

    const lead = await leadByPhone(sql, phone);
    expect(lead.upsell_state).toBeNull();
    const orders = await ordersOf(phone);
    expect(orders).toHaveLength(1);
    expect(orders[0]!.upsell_cents).toBe(0);
    expect(orders[0]!.upsell_arm_id).toBeNull();
    expect(orders[0]!.total_cents).toBe((KIT + SHIPPING) * 100);
    const items = await itemsOf(orders[0]!.id);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ line_kind: 'main', quantity: 1, upsell_offer_id: null });
    expect(await assignmentOf(lead.id)).toBeUndefined();
  });

  test('/ar/kit : pas de carte, aucune requête …/upsell', async ({ page }) => {
    const requests = recordRequests(page);
    await openStep2(page, { prefix: '/ar', firstName: 'سلمى', expectCard: false });
    await chooseCity(page);
    await page.waitForTimeout(1_000);
    await expect(slot(page)).toHaveCount(0);
    expect(requests.filter((request) => request.includes('/upsell'))).toEqual([]);
    await capture(page, 'coupe-ar-etape2-ville');
  });

  test('un lien de recette signé n’a aucun effet quand le service est coupé', async ({ page }) => {
    const requests = recordRequests(page);
    await openStep2(page, { query: recipe('a'), expectCard: false });
    await chooseCity(page);
    await page.waitForTimeout(1_000);
    await expect(slot(page)).toHaveCount(0);
    expect(requests.filter((request) => request.includes('/upsell'))).toEqual([]);
  });
});

test.describe('service en marche, expérience de test', () => {
  test('fiche du témoin (E2E-06) : pas de carte, même arbre des rôles que service coupé, commande d’un kit mesurée', async ({ page }) => {
    const phone = await openStep2(page, { query: recipe('temoin'), expectCard: false, expectAssign: true });
    await chooseCity(page);
    await page.waitForTimeout(1_000);
    await expect(slot(page)).toHaveCount(0);
    const off = await fs.readFile(path.join(CAPTURES_DIR, 'coupe-fr-etape2-roles.txt'), 'utf8');
    expect(`${await step2Roles(page)}\n`).toBe(off);
    await capture(page, 'temoin-fr-etape2');

    await confirmOrder(page);
    await expect(page.getByTestId('wizard-thankyou-upsell')).toHaveCount(0);
    const lead = await leadByPhone(sql, phone);
    const orders = await ordersOf(phone);
    expect(orders).toHaveLength(1);
    expect(orders[0]!.upsell_cents).toBe(0);
    expect(orders[0]!.upsell_arm_id).toBe(E2E_UPSELL.arms.temoin.id);
    expect(await itemsOf(orders[0]!.id)).toHaveLength(1);
    expect(await assignmentOf(lead.id)).toMatchObject({
      arm_id: E2E_UPSELL.arms.temoin.id,
      forced: true,
      selected_final: false,
      order_id: orders[0]!.id,
      order_net_cents: KIT * 100,
      upsell_cents: 0,
    });
  });

  test('sans code (E2E-01, E2E-03, E2E-04) : carte à la ville, +99 / 199 barré, 298 + livraison, décoche, commande à 2 kits, puis doublon D15', async ({ page }) => {
    const phone = await openStep2(page, { query: recipe('a'), expectCard: true });
    // Avant la ville : conteneur replié, hors de l'arbre d'accessibilité.
    await expect(slot(page)).toHaveAttribute('data-upsell-state', 'hidden');
    await expect(slot(page)).toHaveAttribute('aria-hidden', 'true');
    await capture(page, 'sans-code-fr-avant-ville');

    await chooseCity(page);
    await expect(slot(page)).toHaveAttribute('data-upsell-state', 'idle');
    await expect(slot(page)).toHaveAttribute('data-upsell-price', 'no_code');
    await expect(slot(page).locator('input[type=checkbox]')).not.toBeChecked(); // D01 : jamais cochée d'avance
    await expect(slot(page).locator('.upsell-offer')).toHaveText(amount(DUO));
    await expect(slot(page).locator('s.upsell-ref')).toContainText(amount(KIT));
    await expect(total(page)).toHaveText(amount(KIT + SHIPPING));
    await capture(page, 'sans-code-fr-carte');

    await toggle(page, true);
    await expect(total(page)).toHaveText(amount(KIT + DUO + SHIPPING));
    await expect(slot(page).locator('.upsell-swap-on').last()).toContainText(amount(KIT + DUO));
    await expect(slot(page).locator('[aria-live]')).toContainText(amount(KIT + DUO + SHIPPING));
    await capture(page, 'sans-code-fr-cochee');

    await toggle(page, false);
    await expect(total(page)).toHaveText(amount(KIT + SHIPPING));
    await toggle(page, true);
    await expect(total(page)).toHaveText(amount(KIT + DUO + SHIPPING));
    await expect(slot(page)).toHaveAttribute('data-upsell-sync', 'ok');

    await confirmOrder(page);
    const line = page.getByTestId('wizard-thankyou-upsell');
    await expect(line).toContainText('2 kits');
    await expect(line).toContainText(amount(KIT + DUO));
    await capture(page, 'sans-code-fr-remerciement');

    const lead = await leadByPhone(sql, phone);
    const orders = await ordersOf(phone);
    expect(orders).toHaveLength(1);
    const order = orders[0]!;
    expect(order.upsell_cents).toBe(DUO * 100);
    expect(order.upsell_arm_id).toBe(E2E_UPSELL.arms.a.id);
    expect(order.total_cents).toBe((KIT + DUO + SHIPPING) * 100);
    const items = await itemsOf(order.id);
    expect(items).toHaveLength(2);
    expect(items.filter((item) => item.line_kind === 'upsell')).toHaveLength(1);
    expect(items.find((item) => item.line_kind === 'upsell')).toMatchObject({
      sku: 'FEMI-KIT-100',
      quantity: 1,
      unit_price_cents: DUO * 100,
      upsell_offer_id: E2E_UPSELL.offerId,
      compare_at_unit_price_cents: KIT * 100, // AR19 : prix net du kit payé
    });
    expect(await assignmentOf(lead.id)).toMatchObject({
      arm_id: E2E_UPSELL.arms.a.id,
      selected_final: true,
      order_id: order.id,
      order_net_cents: (KIT + DUO) * 100,
      upsell_cents: DUO * 100,
    });

    // D15 — même téléphone, même kit, dans la demi-heure, case non cochée : la même commande.
    await openStep2(page, { query: recipe('a'), phone, expectCard: false });
    await chooseCity(page);
    await confirmOrder(page);
    await capture(page, 'doublon-fr-remerciement');
    const after = await ordersOf(phone);
    expect(after).toHaveLength(1);
    expect(after[0]!.id).toBe(order.id);
    expect(await itemsOf(order.id)).toHaveLength(2);
  });

  test('avec code (?code=GLOW99) : +59 / 99 barré, 158 + livraison ; base : upsell_cents 5900, deux lignes, affectation liée', async ({ page }) => {
    const phone = await openStep2(page, { query: `${recipe('a')}&code=${PROMO_CODE}`, expectCard: true });
    await chooseCity(page);
    await expect(slot(page)).toHaveAttribute('data-upsell-price', 'with_code');
    await expect(slot(page).locator('.upsell-offer')).toHaveText(amount(DUO_WITH_CODE));
    await expect(slot(page).locator('s.upsell-ref')).toContainText(amount(KIT_WITH_CODE));
    await expect(total(page)).toHaveText(amount(KIT_WITH_CODE + SHIPPING));
    await capture(page, 'avec-code-fr-carte');

    await toggle(page, true);
    await expect(total(page)).toHaveText(amount(KIT_WITH_CODE + DUO_WITH_CODE + SHIPPING));
    await expect(slot(page).locator('.upsell-swap-on').last()).toContainText(amount(KIT_WITH_CODE + DUO_WITH_CODE));
    await capture(page, 'avec-code-fr-cochee');
    await expectStep2Accessible(page, 'étape 2, carte cochée (fr)');

    await confirmOrder(page);
    await expect(page.getByTestId('wizard-thankyou-upsell')).toContainText(amount(KIT_WITH_CODE + DUO_WITH_CODE));
    await capture(page, 'avec-code-fr-remerciement');

    const lead = await leadByPhone(sql, phone);
    const orders = await ordersOf(phone);
    expect(orders).toHaveLength(1);
    const order = orders[0]!;
    expect(order.upsell_cents).toBe(DUO_WITH_CODE * 100);
    expect(order.coupon_code).toBe(PROMO_CODE);
    expect(order.total_cents).toBe((KIT_WITH_CODE + DUO_WITH_CODE + SHIPPING) * 100);
    const items = await itemsOf(order.id);
    expect(items).toHaveLength(2);
    expect(items.find((item) => item.line_kind === 'upsell')).toMatchObject({
      unit_price_cents: DUO_WITH_CODE * 100,
      upsell_offer_id: E2E_UPSELL.offerId,
      compare_at_unit_price_cents: KIT_WITH_CODE * 100,
    });
    expect(await assignmentOf(lead.id)).toMatchObject({
      selected_final: true,
      order_id: order.id,
      order_net_cents: (KIT_WITH_CODE + DUO_WITH_CODE) * 100,
      upsell_cents: DUO_WITH_CODE * 100,
    });
  });

  test('code saisi à l’étape 2, case déjà cochée : prix et total suivent, la case reste cochée', async ({ page }) => {
    await openStep2(page, { query: recipe('a'), expectCard: true });
    await chooseCity(page);
    await toggle(page, true);
    await expect(total(page)).toHaveText(amount(KIT + DUO + SHIPPING));

    await page.getByTestId('wizard-coupon-summary').click();
    const field = page.getByTestId('invitation-code-field');
    await field.locator('input').fill(PROMO_CODE);
    await field.getByRole('button').click();
    await expect(slot(page)).toHaveAttribute('data-upsell-price', 'with_code');
    await expect(slot(page)).toHaveAttribute('data-upsell-state', 'selected');
    await expect(slot(page).locator('input[type=checkbox]')).toBeChecked();
    await expect(slot(page).locator('.upsell-offer')).toHaveText(amount(DUO_WITH_CODE));
    await expect(slot(page).locator('s.upsell-ref')).toContainText(amount(KIT_WITH_CODE));
    await expect(total(page)).toHaveText(amount(KIT_WITH_CODE + DUO_WITH_CODE + SHIPPING));
    await expect(page.getByTestId('wizard-action-bar')).toContainText(PROMO_CODE);
    // Une fois le code promo appliqué, le formulaire n'offre plus de champ pour le retirer :
    // le retrait à l'étape 2 n'a pas de chemin dans l'interface (couvert sous jsdom, lot 3).
    await expect(page.getByTestId('wizard-coupon-field')).toHaveCount(0);
    await capture(page, 'code-saisi-fr-cochee');
  });

  test('route de la coche en panne (E2E-05) : la commande passe quand même, avec le 2e kit', async ({ page }) => {
    const phone = await openStep2(page, { query: recipe('a'), expectCard: true });
    await chooseCity(page);
    await expect(slot(page)).toHaveAttribute('data-upsell-state', 'idle');
    await page.route('**/api/checkout/lead/*/upsell', (route) => route.abort());
    await cardSettled(page);
    await slot(page).locator('input[type=checkbox]').setChecked(true, { force: true });
    await expect(slot(page)).toHaveAttribute('data-upsell-state', 'selected');
    await expect(total(page)).toHaveText(amount(KIT + DUO + SHIPPING));
    await confirmOrder(page);
    const orders = await ordersOf(phone);
    expect(orders).toHaveLength(1);
    expect(orders[0]!.upsell_cents).toBe(DUO * 100);
    expect(await itemsOf(orders[0]!.id)).toHaveLength(2);
  });

  test('coche : fondu simple, jamais deux textes lisibles ensemble, fini en moins de 400 ms ; mouvement réduit : immédiat', async ({ page }) => {
    await openStep2(page, { query: recipe('a'), expectCard: true });
    await chooseCity(page);
    await cardSettled(page);
    const coche = await sampleSwap(page);
    expect(coche.frames).toBeGreaterThan(10);
    expect(coche.overlap, 'opacité commune des deux titres pendant la coche').toBeLessThanOrEqual(0.05);
    expect(coche.settledAfterMs).not.toBeNull();
    expect(coche.settledAfterMs!).toBeLessThanOrEqual(400);
    await expect(slot(page)).toHaveAttribute('data-upsell-state', 'selected');
    const decoche = await sampleSwap(page);
    expect(decoche.overlap, 'opacité commune des deux titres pendant la décoche').toBeLessThanOrEqual(0.05);
    await expect(slot(page)).toHaveAttribute('data-upsell-state', 'idle');
    measures.push({ cas: 'fondu des textes · carte_case · fr', coche, decoche });

    await page.emulateMedia({ reducedMotion: 'reduce' });
    const reduit = await sampleSwap(page, 200);
    // Sans mouvement : dès la première image après la coche, l'ancien texte est à 0 et le nouveau à 1.
    expect(reduit.overlap).toBe(0);
    expect(reduit.settledAfterMs!).toBeLessThanOrEqual(50);
    measures.push({ cas: 'fondu des textes · mouvement réduit', reduit });
    await page.emulateMedia({ reducedMotion: null });
  });

  test('A3 — les quatre gabarits à 360 × 640, mode page, avec et sans code : hauteur de la carte, place, défilement', async ({ page }) => {
    test.setTimeout(900_000);
    for (const arm of CARD_ARMS) {
      const template = E2E_UPSELL.arms[arm as E2eArmKey].template!;
      for (const withCode of [false, true]) {
        await openStep2(page, { query: `${recipe(arm)}${withCode ? `&code=${PROMO_CODE}` : ''}`, expectCard: true });
        await chooseCity(page);
        await expect(slot(page)).toHaveAttribute('data-template', template);
        await expect(slot(page)).toHaveAttribute('data-upsell-price', withCode ? 'with_code' : 'no_code');
        const label = `${template} · fr · ${withCode ? 'avec' : 'sans'} code · page`;
        const idle = await measureStep2(page, `${label} · décochée`);
        // La carte entière est au-dessus de la barre d'action, sans geste de la cliente.
        expect(idle.cardFullyVisibleNow, `${label} : carte visible en entier`).toBe(true);
        expect(idle.horizontalOverflowPx as number).toBeLessThanOrEqual(0);
        if (!withCode) await capture(page, `gabarit-${template}-fr-decochee`);
        await toggle(page, true);
        const checked = await measureStep2(page, `${label} · cochée`);
        // La coche ne change pas la hauteur de la carte (pas de mise en page qui rebondit).
        expect(checked.cardHeight).toBe(idle.cardHeight);
        if (!withCode) await capture(page, `gabarit-${template}-fr-cochee`);
      }
    }
  });

  test('/ar/kit (RTL-04, A11Y-06) : carte de droite à gauche, montants de gauche à droite, « +59 درهم », pas de débordement à 360 px', async ({ page }) => {
    test.setTimeout(600_000);
    await openStep2(page, { prefix: '/ar', query: `${recipe('a')}&code=${PROMO_CODE}`, firstName: 'سلمى', expectCard: true });
    await chooseCity(page);
    await expect(slot(page)).toHaveAttribute('data-upsell-price', 'with_code');
    expect(await slot(page).evaluate((el) => getComputedStyle(el).direction)).toBe('rtl');
    const offer = slot(page).locator('.upsell-offer bdi');
    await expect(offer).toHaveAttribute('dir', 'ltr');
    await expect(offer).toHaveText(/^\+59\s*درهم$/);
    await expect(slot(page).locator('s.upsell-ref bdi')).toHaveText(/^99\s*درهم$/);
    await expect(slot(page).locator('.upsell-title')).toContainText('كيت ثانٍ');
    // À l'image : « + » à gauche du 59, « درهم » à droite du nombre (bloc de gauche à droite).
    const offerBoxes = await amountBoxes(offer);
    expect(offerBoxes.sign, 'signe + du supplément').not.toBeNull();
    expect(offerBoxes.sign!.right).toBeLessThanOrEqual(offerBoxes.number.left + 0.5);
    expect(offerBoxes.currency!.left).toBeGreaterThanOrEqual(offerBoxes.number.right - 0.5);
    const refBoxes = await amountBoxes(slot(page).locator('s.upsell-ref bdi'));
    expect(refBoxes.sign).toBeNull();
    expect(refBoxes.currency!.left).toBeGreaterThanOrEqual(refBoxes.number.right - 0.5);
    // La case est à droite du titre : la lecture commence à droite.
    const geometry = await slot(page).evaluate((el) => {
      const box = el.querySelector('.upsell-box')!.getBoundingClientRect();
      const title = el.querySelector('.upsell-title')!.getBoundingClientRect();
      return { boxLeft: box.left, titleRight: title.right };
    });
    expect(geometry.boxLeft).toBeGreaterThanOrEqual(geometry.titleRight - 1);
    const idle = await measureStep2(page, 'carte_case · ar · avec code · page · décochée');
    expect(idle.horizontalOverflowPx as number).toBeLessThanOrEqual(0);
    expect(idle.cardFullyVisibleNow).toBe(true);
    await capture(page, 'avec-code-ar-carte');

    await toggle(page, true);
    await expect(total(page)).toHaveText(amount(KIT_WITH_CODE + DUO_WITH_CODE + SHIPPING, 'درهم'));
    await expect(slot(page).locator('.upsell-swap-on').last()).toContainText(/158\s*درهم/);
    // Total de l'état coché, dans la carte : même ordre à l'image.
    const cardTotal = slot(page).locator('.upsell-swap-on').last().locator('bdi.upsell-amount');
    await expect(cardTotal).toHaveAttribute('dir', 'ltr');
    const cardTotalBoxes = await amountBoxes(cardTotal);
    expect(cardTotalBoxes.currency!.left).toBeGreaterThanOrEqual(cardTotalBoxes.number.right - 0.5);
    // Relevé, sans jugement : le total de la barre et la ligne du code promo, qui datent d'avant l'upsell.
    const promoLine = page.getByTestId('wizard-action-bar').getByText(PROMO_CODE).first();
    measures.push({
      cas: 'arabe · ordre à l’image (abscisses en px)',
      supplement: offerBoxes,
      reference: refBoxes,
      totalCarte: cardTotalBoxes,
      totalBarre: await amountBoxes(total(page)),
      // Ligne « الرمز GLOW99: −100 درهم » : où tombe le signe moins par rapport au 100 qui le suit.
      ligneCodePromo: await promoLine.evaluate((el) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const text = node.textContent ?? '';
          const match = /([\u2212-])\s*(\d+)/u.exec(text);
          if (!match) continue;
          const rectOf = (start: number, length: number) => {
            const range = document.createRange();
            range.setStart(node!, start);
            range.setEnd(node!, start + length);
            const rect = range.getBoundingClientRect();
            return { left: Math.round(rect.left * 10) / 10, right: Math.round(rect.right * 10) / 10 };
          };
          const sign = rectOf(match.index, 1);
          const digits = rectOf(match.index + match[0].length - match[2]!.length, match[2]!.length);
          return { texte: el.textContent, signe: sign, nombre: digits, signeAGaucheDuNombre: sign.right <= digits.left + 0.5 };
        }
        return { texte: el.textContent, signe: null, nombre: null, signeAGaucheDuNombre: null };
      }),
    });
    await measureStep2(page, 'carte_case · ar · avec code · page · cochée');
    await capture(page, 'avec-code-ar-cochee');
    await expectStep2Accessible(page, 'étape 2, carte cochée (ar)');

    // Sans code, en arabe : +99 / 199 barré.
    await openStep2(page, { prefix: '/ar', query: recipe('a'), firstName: 'سلمى', expectCard: true });
    await chooseCity(page);
    await expect(slot(page).locator('.upsell-offer bdi')).toHaveText(/^\+99\s*درهم$/);
    await expect(slot(page).locator('s.upsell-ref bdi')).toHaveText(/^199\s*درهم$/);
    await measureStep2(page, 'carte_case · ar · sans code · page · décochée');
    await capture(page, 'sans-code-ar-carte');
    // Les trois autres gabarits, en arabe, pour la mesure et l'œil.
    for (const arm of ['b', 'c', 'd'] as const) {
      const template = E2E_UPSELL.arms[arm].template;
      await openStep2(page, { prefix: '/ar', query: recipe(arm), firstName: 'سلمى', expectCard: true });
      await chooseCity(page);
      const row = await measureStep2(page, `${template} · ar · sans code · page · décochée`);
      expect(row.horizontalOverflowPx as number).toBeLessThanOrEqual(0);
      await capture(page, `gabarit-${template}-ar-decochee`);
    }
  });

  test('panneau (E2E-02, ?cta=sheet) : carte dans le panneau, total à jour, sélection gardée après fermeture et réouverture', async ({ page }) => {
    const phone = newPhone();
    const dialog = page.getByRole('dialog');
    const open = async () => {
      // Clic direct : le bouton du haut de page est animé, Playwright ne le juge jamais « stable ».
      await page
        .locator('[data-testid="kit-commander-anchor-button"]:not([data-cta-source])')
        .first()
        .evaluate((el) => (el as HTMLElement).click());
      await expect(dialog).toBeVisible();
    };
    let ready = false;
    for (let attempt = 1; attempt <= 3 && !ready; attempt += 1) {
      await page.goto('/robots.txt');
      await page.evaluate(() => {
        localStorage.clear();
        sessionStorage.clear();
      });
      await page.request.post('/api/checkout/lead', { data: {}, failOnStatusCode: false });
      await page.request.patch('/api/checkout/lead/cl_reveil000000000000/upsell', { data: {}, failOnStatusCode: false });
      await page.goto(`/kit?cta=sheet&${recipe('a')}`);
      await page
        .getByRole('button', { name: /tout refuser/i })
        .first()
        .click({ timeout: 3_000 })
        .catch(() => undefined);
      await expect(page.getByTestId('kit-commander-section')).toHaveAttribute('data-commander-mode', 'sheet');
      await open();
      await fillLead(page, 'Salma', phone);
      ready = await slot(page)
        .waitFor({ state: 'attached', timeout: 10_000 })
        .then(() => true)
        .catch(() => false);
    }
    expect(ready, 'carte servie dans le panneau').toBe(true);
    await chooseCity(page);
    await expect(dialog.getByTestId('wizard-upsell')).toHaveAttribute('data-upsell-state', 'idle');
    const idle = await measureStep2(page, 'carte_case · fr · sans code · panneau · décochée');
    expect(idle.mode).toBe('panneau');
    expect(idle.horizontalOverflowPx as number).toBeLessThanOrEqual(0);
    // Ville choisie : la carte entière est au-dessus de la barre, sans défilement (A3, panneau).
    expect(idle.cardFullyVisibleNow, JSON.stringify(idle)).toBe(true);
    await capture(page, 'panneau-fr-carte');

    await toggle(page, true);
    await expect(dialog.getByTestId('wizard-action-total-amount')).toHaveText(amount(KIT + DUO + SHIPPING));
    await measureStep2(page, 'carte_case · fr · sans code · panneau · cochée');
    await capture(page, 'panneau-fr-cochee');

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    const reopen = page.getByTestId('kit-commander-sheet-reopen');
    if (await reopen.isVisible().catch(() => false)) await reopen.evaluate((el) => (el as HTMLElement).click());
    else await open();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId('wizard-upsell')).toHaveAttribute('data-upsell-state', 'selected');
    await expect(dialog.getByTestId('wizard-action-total-amount')).toHaveText(amount(KIT + DUO + SHIPPING));

    await confirmOrder(page);
    await expect(page.getByTestId('wizard-thankyou-upsell')).toContainText('2 kits');
    await capture(page, 'panneau-fr-remerciement');
    const orders = await ordersOf(phone);
    expect(orders).toHaveLength(1);
    expect(orders[0]!.upsell_cents).toBe(DUO * 100);
  });

  test('A3 — panneau à 360 × 640 : les quatre gabarits, français et arabe, carte entière au-dessus de la barre dès la ville choisie, sans défilement ; témoin : panneau d’aujourd’hui', async ({ page }) => {
    // Neuf fiches neuves dans le panneau : en développement, chaque ouverture peut attendre une compilation.
    test.setTimeout(900_000);
    const dialog = page.getByRole('dialog');
    /** Ouvre le panneau sur une fiche neuve et va à l'étape 2. Aucune commande n'est passée dans ce test. */
    const openPanel = async (arm: E2eArmKey, prefix: string, firstName: string, expectCard: boolean): Promise<void> => {
      for (let attempt = 1; ; attempt += 1) {
        await page.goto('/robots.txt');
        await page.evaluate(() => {
          localStorage.clear();
          sessionStorage.clear();
        });
        await page.request.post('/api/checkout/lead', { data: {}, failOnStatusCode: false });
        await page.request.patch('/api/checkout/lead/cl_reveil000000000000/upsell', { data: {}, failOnStatusCode: false });
        await page.goto(`${prefix}/kit?cta=sheet&${recipe(arm)}`);
        await page
          .getByRole('button', { name: /tout refuser|رفض/i })
          .first()
          .click({ timeout: 3_000 })
          .catch(() => undefined);
        await expect(page.getByTestId('kit-commander-section')).toHaveAttribute('data-commander-mode', 'sheet');
        await page
          .locator('[data-testid="kit-commander-anchor-button"]:not([data-cta-source])')
          .first()
          .evaluate((el) => (el as HTMLElement).click());
        await expect(dialog).toBeVisible();
        const assigned = page
          .waitForResponse((response) => response.request().method() === 'PATCH' && /\/api\/checkout\/lead\/[^/]+\/upsell$/.test(new URL(response.url()).pathname), { timeout: 15_000 })
          .then(async (response) => ((await response.json()) as { applied?: boolean }).applied === true)
          .catch(() => false);
        await fillLead(page, firstName, newPhone());
        const applied = await assigned;
        const attached = !expectCard
          ? true
          : await slot(page)
              .waitFor({ state: 'attached', timeout: 5_000 })
              .then(() => true)
              .catch(() => false);
        if (applied && attached) return;
        if (attempt >= 3) throw new Error('Le tirage du bras n’a pas répondu après trois chargements (panneau)');
      }
    };
    /** Géométrie du panneau : marges du corps, bas de la barre, défilement. */
    const panelGeometry = () =>
      page.evaluate(() => {
        const body = document.querySelector<HTMLElement>('[data-bottom-sheet-body]')!;
        const bar = document.querySelector<HTMLElement>('[data-testid="wizard-action-bar"]')!;
        const progress = document.querySelector<HTMLElement>('[data-testid="wizard-progress-line"]')!;
        const style = getComputedStyle(body);
        const round = (value: number) => Math.round(value * 10) / 10;
        return {
          paddingTop: style.paddingTop,
          paddingBottom: style.paddingBottom,
          scrollTop: body.scrollTop,
          belowBar: round(body.getBoundingClientRect().bottom - bar.getBoundingClientRect().bottom),
          aboveProgress: round(progress.getBoundingClientRect().top - body.getBoundingClientRect().top),
          reassuranceShown: [...bar.querySelectorAll('p')].some((p) => !p.classList.contains('sr-only') && getComputedStyle(p).display !== 'none'),
        };
      });

    /** Le panneau d'aujourd'hui, relevé sur une fiche sans carte. */
    const TODAY = { paddingTop: '24px', paddingBottom: '40px', scrollTop: 0, belowBar: 40, aboveProgress: 48, reassuranceShown: true };

    // Témoin : pas de carte, et le panneau garde exactement ses marges d'aujourd'hui, avant et après la ville.
    await openPanel('temoin', '', 'Salma', false);
    expect(await panelGeometry()).toEqual(TODAY);
    await chooseCity(page);
    await page.waitForTimeout(1_000);
    await expect(slot(page)).toHaveCount(0);
    expect(await panelGeometry()).toEqual(TODAY);

    for (const { prefix, language, firstName } of [
      { prefix: '', language: 'fr', firstName: 'Salma' },
      { prefix: '/ar', language: 'ar', firstName: 'سلمى' },
    ]) {
      for (const arm of CARD_ARMS) {
        const template = E2E_UPSELL.arms[arm].template;
        const label = `${template} · ${language} · sans code · panneau · décochée`;
        await openPanel(arm, prefix, firstName, true);
        // Avant la ville, carte repliée : rien n'a bougé, le panneau est celui d'aujourd'hui.
        await expect(dialog.getByTestId('wizard-upsell')).toHaveAttribute('data-upsell-state', 'hidden');
        expect(await panelGeometry(), `${label} : avant la ville`).toEqual(TODAY);
        await chooseCity(page);
        await expect(dialog.getByTestId('wizard-upsell')).toHaveAttribute('data-upsell-state', 'idle');
        const row = await measureStep2(page, label);
        expect(row.mode).toBe('panneau');
        expect(row.cardFullyVisibleNow, JSON.stringify(row)).toBe(true);
        expect(row.horizontalOverflowPx as number).toBeLessThanOrEqual(0);
        const geometry = await panelGeometry();
        // Personne n'a été déplacé : le panneau n'a pas défilé, la barre touche le bas.
        expect(geometry.scrollTop, label).toBe(0);
        expect(geometry.belowBar, label).toBe(0);
        // Le formulaire est entier : ville, livraison, adresse, et le bouton de la barre.
        for (const id of ['wizard-address-city', 'wizard-shipping-notice', 'wizard-address-line1', 'wizard-address-submit', 'wizard-action-total-amount']) {
          await expect(dialog.getByTestId(id), `${label} : ${id}`).toBeInViewport({ ratio: 1 });
        }
        if (arm === 'b') await capture(page, `panneau-${language}-carte-photo`);
      }
    }
  });
});
