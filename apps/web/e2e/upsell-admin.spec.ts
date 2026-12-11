/**
 * Upsell « 2e kit » — parcours de bout en bout de l'atelier (UPS-055).
 * Vrai navigateur, serveur local, vraie base PostgreSQL de test, compte admin de test.
 *
 *   ADMIN_TEST_EMAIL=… ADMIN_TEST_PASSWORD=… PLAYWRIGHT_BASE_URL=http://127.0.0.1:3220 \
 *   E2E_DATABASE_URL=<base de test> pnpm exec playwright test e2e/upsell-admin.spec.ts --project=chromium
 *
 * Le serveur est lancé avec `ADMIN_BOOTSTRAP_*` (les mêmes valeurs), `CHECKOUT_UPSELL=on`,
 * `NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3220` (sans elle, le contrôle de même origine des routes
 * d'admin compare à `http://localhost:3000` et refuse toute écriture : 403, revue I7)
 * et `PRICE_QUOTE_SECRET` — cette dernière variable est aussi donnée à Playwright, avec la
 * même valeur : le bras se choisit par un lien de recette signé (`recipeQuery`, revue I3). Le projet `setup` ouvre la session (`.auth/admin.json`).
 *
 * Couvre E2E-07 et E2E-08 de la matrice : de l'assistant au lancement du premier
 * test sans requête SQL à la main (la base n'est lue que pour CONSTATER), une
 * présentation avec un point d'exclamation ne se publie pas, l'interrupteur
 * coupé dans l'admin retire la carte de /kit. Plus : l'aperçu de l'éditeur
 * (cadre isolé) est-il réellement stylé, sa hauteur mesurée est-elle vraie ;
 * vue d'ensemble, détail de l'expérience, liste et fiche des leads.
 * E2E-09 (compte `editor`) n'est pas couvert : le poste n'a qu'un compte de test.
 */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

import { ADMIN_STORAGE_PATH } from './helpers/auth';
import {
  blockExternalRequests,
  capture,
  chooseCity,
  confirmOrder,
  E2E_DB_URL,
  fillLead,
  freshKit,
  hideDevOverlay,
  recipeQuery,
  openTestDb,
  prepareShop,
  randomPhone,
  resetUpsellData,
  restoreShop,
  type Sql,
} from './_helpers/upsell';

test.skip(!E2E_DB_URL, 'E2E_DATABASE_URL requis');
test.use({ storageState: ADMIN_STORAGE_PATH, viewport: { width: 1280, height: 900 } });
test.describe.configure({ mode: 'serial' });

let sql: Sql;
const phones: string[] = [];
/** Ce que l'assistant a créé, relu dans l'adresse de la page. */
const created = { offer: '', presentation: '', experiment: '' };
let orderedPhone = '';

const LONG = { timeout: 90_000 };

test.beforeAll(async () => {
  sql = openTestDb();
  await resetUpsellData(sql);
  await prepareShop(sql);
});

test.afterAll(async () => {
  await resetUpsellData(sql, phones);
  await restoreShop(sql);
  await sql.end();
});

test.beforeEach(async ({ context, baseURL }) => {
  test.setTimeout(420_000);
  await blockExternalRequests(context, baseURL!);
});

/** Une cliente sur téléphone, sans session d'admin, dans son propre contexte. */
async function clientContext(browser: Browser, baseURL: string): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
    viewport: { width: 360, height: 640 },
    isMobile: true,
    hasTouch: true,
  });
  await blockExternalRequests(context, baseURL);
  return { context, page: await context.newPage() };
}

/** Étape 2 d'une fiche neuve avec le bras demandé ; recharge si le tirage n'a pas répondu (compilation à la demande). */
async function clientStep2(page: Page, query: string, expectCard: boolean): Promise<string> {
  for (let attempt = 1; ; attempt += 1) {
    const phone = randomPhone();
    phones.push(phone);
    await freshKit(page, query);
    await page.request.post('/api/checkout/lead', { data: {}, failOnStatusCode: false });
    await page.request.patch('/api/checkout/lead/cl_reveil000000000000/upsell', { data: {}, failOnStatusCode: false });
    await fillLead(page, 'Salma', phone);
    if (!expectCard) return phone;
    const attached = await page
      .getByTestId('wizard-upsell')
      .waitFor({ state: 'attached', timeout: 12_000 })
      .then(() => true)
      .catch(() => false);
    if (attached) return phone;
    if (attempt >= 3) throw new Error('La carte du 2e kit n’a pas été servie après trois chargements');
  }
}

/** État du cadre d'aperçu : feuilles recopiées, carte réellement stylée, hauteur vraie. */
async function previewState(page: Page) {
  return page
    .getByTestId('upsell-preview-frame')
    .first()
    .evaluate((frame) => {
      const iframe = frame as HTMLIFrameElement;
      const doc = iframe.contentDocument!;
      const card = doc.querySelector<HTMLElement>('[data-fond]');
      const style = card ? iframe.contentWindow!.getComputedStyle(card) : null;
      const sheets = [...doc.styleSheets].map((sheet) => {
        try {
          return sheet.cssRules.length;
        } catch {
          return -1;
        }
      });
      return {
        frameWidth: Math.round(iframe.getBoundingClientRect().width),
        sheets: sheets.length,
        rules: sheets.reduce((sum, count) => sum + Math.max(count, 0), 0),
        cardHeight: card ? Math.round(card.getBoundingClientRect().height * 10) / 10 : null,
        cardWidth: card ? Math.round(card.getBoundingClientRect().width * 10) / 10 : null,
        background: style?.backgroundColor ?? null,
        radius: style?.borderRadius ?? null,
        font: style?.fontFamily ?? null,
        fontsLoaded: [...doc.fonts].filter((font) => font.status === 'loaded').length,
      };
    });
}

test('assistant en cinq étapes jusqu’au lancement ; « ! » refusé ; aperçu réellement stylé (E2E-07)', async ({ page }) => {
  const cspErrors: string[] = [];
  page.on('console', (message) => {
    if (/Content Security Policy|Refused to/i.test(message.text())) cspErrors.push(message.text().slice(0, 200));
  });

  // ── Étape 1 — offre préremplie (59 avec code, 99 sans), variante du kit lue en base.
  await page.goto('/admin/upsell/setup');
  await expect(page.getByTestId('assistant-bandeau')).toBeVisible(LONG);
  const offerForm = page.getByTestId('offre-formulaire');
  await expect(offerForm).toBeVisible(LONG);
  await expect(offerForm.locator('#offre-key, [name="offre-key"]').first()).toHaveValue('duo-maman');
  await expect(offerForm.locator('#offre-price, [name="offre-price"]').first()).toHaveValue('99');
  await expect(offerForm.locator('#offre-priceWithCode, [name="offre-priceWithCode"]').first()).toHaveValue('59');
  await expect(offerForm).toContainText('FEMI-KIT-100');
  await expect(page.getByTestId('offre-panneau-paiera')).toContainText('158 MAD');
  await expect(page.getByTestId('offre-panneau-paiera')).toContainText('298 MAD');
  await capture(page, 'atelier-assistant-1-offre');
  await page.getByTestId('offre-enregistrer').click();
  await page.waitForURL(/step=2/, LONG);
  created.offer = new URL(page.url()).searchParams.get('offer') ?? '';
  expect(created.offer).toMatch(/^uof_/);

  // ── Étape 2 — gabarit, puis l'éditeur de l'atelier avec son aperçu.
  await expect(page.getByTestId('assistant-gabarit')).toBeVisible(LONG);
  await page.getByTestId('assistant-continuer').click();
  await page.waitForURL(/presentation=upr_/, LONG);
  created.presentation = new URL(page.url()).searchParams.get('presentation') ?? '';
  await expect(page.getByTestId('upsell-presentation-editor')).toBeVisible(LONG);
  await expect(page.getByTestId('upsell-preview-frame').first()).toBeVisible(LONG);

  // L'aperçu : un cadre isolé de 270 px, les feuilles et les polices de la page dedans, la carte à sa vraie hauteur.
  await expect.poll(async () => (await previewState(page)).cardHeight, LONG).toBe(76);
  const preview = await previewState(page);
  expect(preview.frameWidth).toBe(270);
  expect(preview.cardWidth).toBe(270);
  expect(preview.sheets).toBeGreaterThan(0);
  expect(preview.rules).toBeGreaterThan(100);
  expect(preview.background).toBe('rgb(245, 239, 227)'); // fond sable de la charte
  expect(preview.radius).toBe('12px');
  expect(preview.font ?? '').toMatch(/inter/i);
  expect(preview.fontsLoaded).toBeGreaterThan(0);
  // La hauteur annoncée sous le cadre est celle qu'on mesure dans le cadre.
  await expect(page.getByTestId('upsell-preview-height')).toContainText('76');
  await expect(page.getByTestId('upsell-preview-height')).toHaveAttribute('data-over', 'false');
  // Une feuille ajoutée à la page après coup (découpage du code) : le cadre reste stylé, sans
  // passage par un état sans style — les feuilles déjà recopiées ne sont pas rechargées.
  const afterLateSheet = await page.getByTestId('upsell-preview-frame').first().evaluate(async (frame) => {
    const doc = (frame as HTMLIFrameElement).contentDocument!;
    const before = [...doc.head.querySelectorAll('[data-upsell-preview-style]')];
    const style = document.createElement('style');
    style.textContent = '.e2e-feuille-tardive{color:inherit}';
    document.head.appendChild(style);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const after = [...doc.head.querySelectorAll('[data-upsell-preview-style]')];
    const card = doc.querySelector<HTMLElement>('[data-fond]')!;
    return {
      kept: before.every((node) => after.includes(node)),
      added: after.length - before.length,
      cardHeight: Math.round(card.getBoundingClientRect().height),
      background: (frame as HTMLIFrameElement).contentWindow!.getComputedStyle(card).backgroundColor,
    };
  });
  expect(afterLateSheet).toEqual({ kept: true, added: 1, cardHeight: 76, background: 'rgb(245, 239, 227)' });
  await capture(page, 'atelier-assistant-2-editeur');
  await expect(page.getByTestId('upsell-preview-height')).toContainText('76');
  await expect(page.getByTestId('upsell-preview-height')).toHaveAttribute('data-over', 'false');
  expect((await previewState(page)).cardHeight).toBe(76);
  expect(cspErrors).toEqual([]);

  // Un point d'exclamation : erreur bloquante à l'écran, et le serveur refuse de publier.
  const title = page.getByTestId('upsell-field-fr-titre').locator('input, textarea').first();
  const originalTitle = await title.inputValue();
  await title.fill(`${originalTitle} !`);
  await expect(page.getByTestId('upsell-field-fr-titre')).toHaveAttribute('data-level', 'bloquant');
  await expect(page.getByTestId('upsell-compliance-errors')).toBeVisible();
  await expect(page.getByTestId('upsell-editor-publish')).toBeDisabled();
  await expect(page.getByTestId('upsell-editor-save-state')).toHaveAttribute('data-state', 'saved', LONG);
  await capture(page, 'atelier-editeur-point-exclamation');
  const detail = await page.request.get(`/api/admin/upsell/presentations/${created.presentation}`);
  const body = (await detail.json()) as { presentation: { updatedAt: string; content: { fr?: { titre?: string } } } };
  expect(body.presentation.content.fr?.titre).toContain('!');
  // Depuis la page (même origine, comme l'atelier) : une requête sans origine est refusée avant la garde.
  const refused = await page.evaluate(
    async ({ id, expectedUpdatedAt }) => {
      const response = await fetch(`/api/admin/upsell/presentations/${id}/publish`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expectedUpdatedAt }),
      });
      return { status: response.status, text: await response.text() };
    },
    { id: created.presentation, expectedUpdatedAt: body.presentation.updatedAt },
  );
  expect(refused.status).toBe(422);
  expect(refused.text).toContain('upsell_content_lint_failed');
  const [stillDraft] = await sql<Array<{ status: string }>>`SELECT status FROM upsell_presentation WHERE id = ${created.presentation}`;
  expect(stillDraft!.status).toBe('draft');
  // L'assistant le dit aussi à l'étape 3, puis on remet le texte de départ.
  await page.getByTestId('assistant-continuer').click();
  await expect(page.getByTestId('assistant-apercu')).toBeVisible(LONG);
  await expect(page.getByTestId('assistant-publier')).toBeDisabled();
  await expect(page.getByTestId('assistant-conformite')).toContainText('C6-exclamation');
  await page.getByTestId('assistant-retour').click();
  await expect(page.getByTestId('upsell-presentation-editor')).toBeVisible(LONG);
  await page.getByTestId('upsell-field-fr-titre').locator('input, textarea').first().fill(originalTitle);
  await expect(page.getByTestId('upsell-field-fr-titre')).not.toHaveAttribute('data-level', 'bloquant');
  await expect(page.getByTestId('upsell-editor-save-state')).toHaveAttribute('data-state', 'saved', LONG);

  // ── Étape 3 — relecture en quatre cases, puis publication.
  await page.getByTestId('assistant-continuer').click();
  await expect(page.getByTestId('assistant-apercu')).toBeVisible(LONG);
  await expect(page.getByTestId('assistant-apercu-fr-with_code')).toContainText('59');
  await expect(page.getByTestId('assistant-apercu-ar-with_code')).toHaveCount(1);
  await expect(page.getByTestId('assistant-publier')).toBeDisabled(); // les cases d'abord
  for (const box of await page.getByTestId('assistant-apercu').locator('fieldset input[type=checkbox]').all()) await box.check();
  await capture(page, 'atelier-assistant-3-apercu');
  await page.getByTestId('assistant-publier').click();
  await page.getByTestId('upsell-confirm-ok').click();
  await page.waitForURL(/step=4/, LONG);

  // ── Étape 4 — le premier test du dossier ; sans image pour B, il part avec le témoin, A et C.
  await expect(page.getByTestId('assistant-experience')).toBeVisible(LONG);
  await expect(page.getByTestId('assistant-bras')).toContainText(/Témoin/i);
  await capture(page, 'atelier-assistant-4-experience');
  await page.getByTestId('assistant-continuer').click();
  await expect(page.getByTestId('assistant-experience-reglage')).toBeVisible(LONG);
  created.experiment = new URL(page.url()).searchParams.get('experiment') ?? '';
  expect(created.experiment).toMatch(/^uex_/);
  await page.getByTestId('assistant-continuer').click();

  // ── Étape 5 — contrôles, deux confirmations, mise en service, lancement.
  await expect(page.getByTestId('assistant-lancement')).toBeVisible(LONG);
  for (const id of ['serveur', 'unique', 'stock', 'presentations', 'droit']) {
    await expect(page.getByTestId(`assistant-controle-${id}`)).toHaveAttribute('data-ok', 'oui');
  }
  await expect(page.getByTestId('assistant-lancer')).toBeDisabled(); // CRM et équipe non confirmés
  for (const box of await page.getByTestId('assistant-controles').locator('input[type=checkbox]').all()) await box.check();
  await capture(page, 'atelier-assistant-5-lancement');
  await page.getByTestId('assistant-lancer').click();
  await page.getByTestId('upsell-confirm-ok').click();
  await expect(page.getByTestId('assistant-fin')).toBeVisible(LONG);
  await capture(page, 'atelier-assistant-fin');

  // Constat en base : rien n'a été écrit à la main.
  const [experiment] = await sql<Array<{ status: string; strategy: string; key: string }>>`
    SELECT status, strategy, key FROM upsell_experiment WHERE id = ${created.experiment}`;
  expect(experiment).toMatchObject({ status: 'running', strategy: 'fixed' });
  const [offer] = await sql<Array<{ status: string }>>`SELECT status FROM upsell_offer WHERE id = ${created.offer}`;
  expect(offer!.status).toBe('active');
  const [settings] = await sql<Array<{ enabled: boolean }>>`SELECT enabled FROM upsell_settings WHERE id = 'default'`;
  expect(settings!.enabled).toBe(true);
  const arms = await sql<Array<{ key: string; is_control: boolean; weight_bp: number }>>`
    SELECT key, is_control, weight_bp FROM upsell_arm WHERE experiment_id = ${created.experiment} ORDER BY is_control DESC, key`;
  expect(arms.filter((arm) => arm.is_control)).toHaveLength(1);
  expect(arms.length).toBeGreaterThanOrEqual(2);
  expect(arms.reduce((sum, arm) => sum + arm.weight_bp, 0)).toBe(10_000);
  const audit = await sql<Array<{ action: string }>>`
    SELECT action FROM audit_events WHERE action LIKE 'upsell.%' AND created_at > now() - interval '15 minutes'`;
  expect(audit.length).toBeGreaterThanOrEqual(4); // offre, présentation, publication, expérience, lancement…
});

test('la cliente voit la carte du test lancé par l’assistant et commande 2 kits', async ({ browser, baseURL }) => {
  const [arm] = await sql<Array<{ key: string }>>`
    SELECT key FROM upsell_arm WHERE experiment_id = ${created.experiment} AND NOT is_control ORDER BY key LIMIT 1`;
  const { context, page } = await clientContext(browser, baseURL!);
  orderedPhone = await clientStep2(page, recipeQuery(created.experiment, arm!.key), true);
  await chooseCity(page);
  const slot = page.getByTestId('wizard-upsell');
  await expect(slot).toHaveAttribute('data-upsell-state', 'idle');
  await expect(slot.locator('.upsell-offer')).toHaveText(/99\s*MAD/);
  await page.waitForTimeout(800);
  await slot.locator('input[type=checkbox]').setChecked(true, { force: true });
  await expect(slot).toHaveAttribute('data-upsell-state', 'selected');
  await expect(page.getByTestId('wizard-action-total-amount')).toHaveText(/333\s*MAD/);
  await capture(page, 'atelier-test-lance-carte-cliente');
  await confirmOrder(page);
  await expect(page.getByTestId('wizard-thankyou-upsell')).toContainText('2 kits');
  await context.close();
});

test('vue d’ensemble, expérience, leads : le test lancé et la commande à 2 kits s’y lisent', async ({ page }) => {
  await page.goto('/admin/upsell');
  await expect(page.getByTestId('upsell-current-experiment')).toBeVisible(LONG);
  await expect(page.getByTestId('upsell-service')).toBeVisible();
  await expect(page.getByTestId('upsell-current-experiment')).toContainText(/premier test/i);
  await expect(page.getByTestId('upsell-overview-error')).toHaveCount(0);
  await expect(page.getByTestId('upsell-figures-error')).toHaveCount(0);
  await hideDevOverlay(page);
  await capture(page, 'atelier-vue-ensemble');

  await page.goto(`/admin/upsell/experiments/${created.experiment}`);
  await expect(page.getByTestId('experiment-detail')).toBeVisible(LONG);
  await expect(page.getByTestId('experiment-status')).toBeVisible();
  await expect(page.getByTestId('experiment-arms')).toBeVisible(LONG);
  await expect(page.getByTestId('experiment-stats-error')).toHaveCount(0);
  await expect(page.getByTestId('experiment-error')).toHaveCount(0);
  await capture(page, 'atelier-experience-detail');

  // Leads : colonne « Panier » et pastille « Duo » (une commande avec upsell existe).
  await page.goto('/admin/leads');
  await expect(page.getByRole('columnheader', { name: 'Panier' })).toBeVisible(LONG);
  await expect(page.getByText('Duo', { exact: true }).first()).toBeVisible();
  await capture(page, 'atelier-leads-liste');

  const [lead] = await sql<Array<{ id: string }>>`
    SELECT id FROM chat_lead WHERE phone_e164 = ${`+212${orderedPhone}`} ORDER BY created_at DESC LIMIT 1`;
  await page.goto(`/admin/leads/${lead!.id}`);
  await expect(page.getByText(/dont 2e kit/)).toBeVisible(LONG);
  await expect(page.getByText(/Unités\s*:\s*2/)).toBeVisible();
  await expect(page.getByText(/Annoncer 2 kits/)).toBeVisible();
  await capture(page, 'atelier-lead-fiche');
});

test('interrupteur coupé depuis l’admin : /kit n’affiche plus la carte au rechargement (E2E-08)', async ({ page, browser, baseURL }) => {
  const [arm] = await sql<Array<{ key: string }>>`
    SELECT key FROM upsell_arm WHERE experiment_id = ${created.experiment} AND NOT is_control ORDER BY key LIMIT 1`;
  await page.goto('/admin/upsell/settings');
  const toggle = page.getByTestId('reglages-interrupteur');
  await expect(toggle).toBeVisible(LONG);
  await expect(page.getByTestId('reglages-interrupteur-etat')).toHaveText(/oui/i);
  await toggle.click();
  const confirm = page.getByTestId('upsell-confirm-ok');
  if (await confirm.isVisible({ timeout: 3_000 }).catch(() => false)) await confirm.click();
  else {
    await page.getByTestId('reglages-enregistrer').click();
    await confirm.click({ timeout: 10_000 }).catch(() => undefined);
  }
  await expect(page.getByTestId('reglages-interrupteur-etat')).toHaveText(/non/i, LONG);
  await capture(page, 'atelier-reglages-coupe');
  await expect
    .poll(async () => (await sql<Array<{ enabled: boolean }>>`SELECT enabled FROM upsell_settings WHERE id = 'default'`)[0]!.enabled, LONG)
    .toBe(false);

  const { context, page: client } = await clientContext(browser, baseURL!);
  const requests: string[] = [];
  client.on('request', (request) => requests.push(new URL(request.url()).pathname));
  await clientStep2(client, recipeQuery(created.experiment, arm!.key), false);
  await chooseCity(client);
  await client.waitForTimeout(1_500);
  await expect(client.getByTestId('wizard-upsell')).toHaveCount(0);
  expect(requests.filter((pathname) => pathname.endsWith('/upsell'))).toEqual([]);
  await capture(client, 'atelier-coupe-kit-sans-carte');
  await context.close();
});
