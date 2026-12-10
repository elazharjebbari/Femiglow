// @vitest-environment node
/**
 * POST /api/cron/tick (UPS-034) — la tâche d'upsell est appelée après les
 * balayages d'abandon et avant les webhooks ; une exception ou une lenteur de
 * `runUpsellTick` n'empêche ni les balayages, ni les campagnes, ni `processBatch`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  order: [] as string[],
  processBatch: vi.fn(),
  cartAbandon: vi.fn(),
  leadStep1Abandon: vi.fn(),
  campaignSync: vi.fn(),
  logAuditEvent: vi.fn(),
  runUpsellTick: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));

vi.mock('@/lib/env', () => ({ env: { CRON_SECRET: 'secret-cron' } }));
vi.mock('@/lib/webhooks/engine', () => ({ processBatch: mocks.processBatch }));
vi.mock('@/lib/webhooks/outbound/cart-abandon-scanner', () => ({ scanAndDispatchCartAbandon: mocks.cartAbandon }));
vi.mock('@/lib/webhooks/outbound/lead-step1-abandon-scanner', () => ({ scanAndDispatchLeadStep1Abandon: mocks.leadStep1Abandon }));
vi.mock('@/lib/mail/campaigns/listmonk-status-sync', () => ({ syncCampaignStatuses: mocks.campaignSync }));
vi.mock('@/lib/audit/log-event', () => ({ logAuditEvent: mocks.logAuditEvent }));
vi.mock('@/lib/logging/logger', () => ({ logger: { info: mocks.info, warn: mocks.warn, error: mocks.error, debug: vi.fn() } }));
vi.mock('@/lib/upsell/config', () => ({ UPSELL_TICK_BUDGET_MS: 8000 }));
vi.mock('@/lib/upsell/experiment/tick', () => ({ runUpsellTick: mocks.runUpsellTick }));

const { POST } = await import('./route');

const call = (authorization: string | null = 'Bearer secret-cron') =>
  POST(new Request('http://t.local/api/cron/tick', { method: 'POST', headers: authorization ? { authorization } : {} }));

beforeEach(() => {
  mocks.order.length = 0;
  for (const mock of [mocks.processBatch, mocks.cartAbandon, mocks.leadStep1Abandon, mocks.campaignSync, mocks.logAuditEvent, mocks.runUpsellTick, mocks.info, mocks.warn, mocks.error]) {
    mock.mockReset();
  }
  mocks.cartAbandon.mockImplementation(async () => {
    mocks.order.push('cart_abandon');
    return { scanned: 1, dispatched: 1 };
  });
  mocks.leadStep1Abandon.mockImplementation(async () => {
    mocks.order.push('lead_step1_abandon');
    return { scanned: 2, dispatched: 0 };
  });
  mocks.campaignSync.mockImplementation(async () => {
    mocks.order.push('campaign_sync');
    return { checked: 0, updated: 0, errors: 0, durationMs: 1 };
  });
  let batches = 0;
  mocks.processBatch.mockImplementation(async () => {
    mocks.order.push('process_batch');
    batches += 1;
    return batches === 1 ? { processed: 3, succeeded: 2, failed: 1 } : { processed: 0, succeeded: 0, failed: 0 };
  });
  mocks.runUpsellTick.mockImplementation(async () => {
    mocks.order.push('upsell_tick');
    return { experiments: [{ id: 'uex_duolancement00000001', claimed: true, actions: ['weights'], tookMs: 12 }], tookMs: 15 };
  });
  mocks.logAuditEvent.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('POST /api/cron/tick — tâche d\'upsell', () => {
  it('appelle runUpsellTick après les balayages d\'abandon et avant les webhooks, avec un budget de 8 s', async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(mocks.order).toEqual(['cart_abandon', 'lead_step1_abandon', 'upsell_tick', 'campaign_sync', 'process_batch', 'process_batch']);
    expect(mocks.runUpsellTick).toHaveBeenCalledTimes(1);
    const [options] = mocks.runUpsellTick.mock.calls[0] ?? [];
    expect(options.budgetMs).toBe(8000);
    expect(options.now).toBeInstanceOf(Date);
  });

  it('le résumé de l\'upsell part dans le journal, l\'audit et la réponse', async () => {
    const body = await (await call()).json();
    const summary = { experiments: [{ id: 'uex_duolancement00000001', claimed: true, actions: ['weights'], tookMs: 12 }], tookMs: 15 };
    expect(body).toMatchObject({ processed: 3, succeeded: 2, failed: 1, cartAbandon: { scanned: 1 }, leadStep1Abandon: { scanned: 2 }, upsellTick: summary });
    expect(mocks.info).toHaveBeenCalledWith('cron.tick.completed', expect.objectContaining({ upsell: summary, processed: 3 }));
    expect(mocks.logAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'system.cron_tick', meta: expect.objectContaining({ upsell: summary }) }),
    );
  });

  it('une exception de runUpsellTick est attrapée : balayages faits, campagnes et webhooks partent quand même', async () => {
    mocks.runUpsellTick.mockImplementation(async () => {
      mocks.order.push('upsell_tick');
      throw new Error('base injoignable');
    });
    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.upsellTick).toEqual({ error: 'base injoignable' });
    expect(body).toMatchObject({ processed: 3, succeeded: 2, failed: 1 });
    expect(mocks.order).toEqual(['cart_abandon', 'lead_step1_abandon', 'upsell_tick', 'campaign_sync', 'process_batch', 'process_batch']);
    expect(mocks.error).toHaveBeenCalledWith('upsell.tick.failed', expect.objectContaining({ error: expect.stringContaining('base injoignable') }));
    expect(mocks.error).not.toHaveBeenCalledWith('cron.tick.error', expect.anything());
    expect(mocks.logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ meta: expect.objectContaining({ upsell: { error: 'base injoignable' } }) }));
  });

  it('une exception synchrone (levée avant toute promesse) est attrapée aussi', async () => {
    mocks.runUpsellTick.mockImplementation(() => {
      throw new Error('import cassé');
    });
    const res = await call();
    expect(res.status).toBe(200);
    expect((await res.json()).upsellTick).toEqual({ error: 'import cassé' });
    expect(mocks.processBatch).toHaveBeenCalled();
  });

  it('runUpsellTick qui ne répond pas : la route n\'attend pas au-delà du budget et de sa marge', async () => {
    vi.useFakeTimers();
    mocks.runUpsellTick.mockImplementation(() => new Promise(() => undefined));
    const pending = call();
    await vi.advanceTimersByTimeAsync(12_001);
    const res = await pending;
    expect(res.status).toBe(200);
    expect((await res.json()).upsellTick).toEqual({ error: 'timeout' });
    expect(mocks.warn).toHaveBeenCalledWith('upsell.tick.timeout', expect.objectContaining({ step: 'route' }));
    expect(mocks.processBatch).toHaveBeenCalled();
  });

  it('service coupé : le résumé dit skipped, le reste de la route ne change pas', async () => {
    mocks.runUpsellTick.mockResolvedValue({ skipped: 'env_off' });
    const body = await (await call()).json();
    expect(body.upsellTick).toEqual({ skipped: 'env_off' });
    expect(body).toMatchObject({ processed: 3, succeeded: 2, failed: 1 });
  });

  it('sans jeton valide : 401, rien n\'est lancé', async () => {
    expect((await call(null)).status).toBe(401);
    expect((await call('Bearer faux')).status).toBe(401);
    expect(mocks.runUpsellTick).not.toHaveBeenCalled();
    expect(mocks.cartAbandon).not.toHaveBeenCalled();
    expect(mocks.processBatch).not.toHaveBeenCalled();
  });
});
