import { afterEach, describe, expect, it, vi } from 'vitest';

import { resetMemoryStore } from '@/lib/db/client';
import type { ChatLeadRow } from '@/lib/chat/db/schema';
import {
  setTrackingSetting,
  TRACKING_SETTING_KEYS,
} from '@/lib/db/queries/tracking/settings';

const chatDbMock = vi.hoisted(() => ({
  chatDb: vi.fn<() => unknown>(() => null),
}));
const dispatchMock = vi.hoisted(() => ({
  dispatchLeadStep1AbandonWebhook: vi.fn(),
}));
const repoMock = vi.hoisted(() => ({
  stampStep1AbandonWebhook: vi.fn(async (_id: string) => {}),
}));

vi.mock('@/lib/chat/db/client', () => ({
  chatDb: chatDbMock.chatDb,
}));
vi.mock('@/lib/checkout/repos/lead-repo', () => ({
  wizardLeadRepo: {
    stampStep1AbandonWebhook: repoMock.stampStep1AbandonWebhook,
  },
}));
vi.mock('@/lib/logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('./sources/from-wizard-step1-abandon', () => ({
  dispatchLeadStep1AbandonWebhook: dispatchMock.dispatchLeadStep1AbandonWebhook,
}));

import {
  isStep1AbandonCoveredByLaterEvent,
  scanAndDispatchLeadStep1Abandon,
} from './lead-step1-abandon-scanner';

function makeLead(id: string): ChatLeadRow {
  const now = new Date('2026-05-14T10:00:00Z');
  return {
    id,
    sessionId: `cs_${id}`,
    triggeringMessageId: null,
    triggerReason: 'purchase-intent',
    firstName: 'Sara',
    phoneE164: '+212612345678',
    phoneRaw: '0612345678',
    note: null,
    consentVersion: '2026-05',
    consentAt: now,
    visitorId: `v_${id}`,
    fingerprintHash: null,
    identityHash: 'e8e9477d9a5050e08b351ae2ebcf823ac585d88d5cf227af2c2a5fcee324eb04',
    page: '/kit',
    referrer: null,
    utm: null,
    language: 'fr',
    intentAtCapture: null,
    snapshotMessages: [],
    webhookStatus: 'pending',
    webhookAttempts: 0,
    webhookLastError: null,
    webhookSentAt: null,
    handledBy: null,
    handledAt: null,
    outcome: 'pending',
    convertedOrderId: null,
    lastName: null,
    email: null,
    emailVerifiedAt: null,
    emailConsent: false,
    shippingCity: null,
    shippingAddressLine1: null,
    shippingAddressLine2: null,
    shippingPostalCode: null,
    shippingCountry: 'MA',
    shippingNotes: null,
    preferredPaymentMethod: null,
    source: 'wizard_kit',
    formId: 'kit',
    formMode: 'wizard_cart',
    variantKey: null,
    gclid: null,
    fbp: null,
    fbc: null,
    cartSnapshot: null,
    cartTotalCents: null,
    cartCurrency: null,
    upsellState: null,
    lastTouchedStep: 'lead',
    leadCapturedAt: now,
    addressCompletedAt: null,
    paymentSelectedAt: null,
    purchasedAt: null,
    abandonWebhookAt: null,
    step2WebhookAt: null,
    step1AbandonWebhookAt: null,
    createdAt: now,
    updatedAt: now,
  } as ChatLeadRow;
}

function mockDbRows(rows: ChatLeadRow[]): void {
  const query = {
    from: vi.fn(() => query),
    where: vi.fn(() => query),
    limit: vi.fn(async (_limit: number) => rows),
  };
  chatDbMock.chatDb.mockReturnValue({
    select: vi.fn(() => query),
  });
}

afterEach(() => {
  resetMemoryStore();
  vi.clearAllMocks();
});

describe('scanAndDispatchLeadStep1Abandon', () => {
  it('renvoie disabled sans toucher la DB si le setting est off', async () => {
    await setTrackingSetting(TRACKING_SETTING_KEYS.LEAD_STEP1_ABANDON_ENABLED, false);
    const result = await scanAndDispatchLeadStep1Abandon();
    expect(result).toMatchObject({ scanned: 0, disabled: 1, timeoutMinutes: 5 });
    expect(chatDbMock.chatDb).not.toHaveBeenCalled();
  });

  it('retourne vide proprement quand DATABASE_URL/chatDb est absent', async () => {
    const result = await scanAndDispatchLeadStep1Abandon();
    expect(result).toMatchObject({ scanned: 0, sent: 0, failed: 0, skipped: 0, disabled: 0 });
  });

  it('compte sent/failed/skipped/disabled et stamp sent/skipped/disabled', async () => {
    const rows = [makeLead('cl_sent'), makeLead('cl_failed'), makeLead('cl_skipped'), makeLead('cl_disabled')];
    mockDbRows(rows);
    dispatchMock.dispatchLeadStep1AbandonWebhook
      .mockResolvedValueOnce({ status: 'sent', attempts: 1 })
      .mockResolvedValueOnce({ status: 'failed', attempts: 3, lastError: 'http-500' })
      .mockResolvedValueOnce({ status: 'skipped', attempts: 0, lastError: 'invalid-phone:invalid' })
      .mockResolvedValueOnce({ status: 'disabled', attempts: 0, lastError: 'no-endpoint-configured' });

    const result = await scanAndDispatchLeadStep1Abandon({
      limit: 4,
      now: new Date('2026-05-14T10:10:00Z'),
    });

    expect(result).toMatchObject({
      scanned: 4,
      sent: 1,
      failed: 1,
      skipped: 1,
      disabled: 1,
      timeoutMinutes: 5,
    });
    // Stamp on sent, skipped, AND disabled to prevent rescanning disabled leads.
    expect(repoMock.stampStep1AbandonWebhook).toHaveBeenCalledTimes(3);
    expect(repoMock.stampStep1AbandonWebhook).toHaveBeenNthCalledWith(1, 'cl_sent');
    expect(repoMock.stampStep1AbandonWebhook).toHaveBeenNthCalledWith(2, 'cl_skipped');
    expect(repoMock.stampStep1AbandonWebhook).toHaveBeenNthCalledWith(3, 'cl_disabled');
  });

  it('continue le batch si un dispatch throw et ne stamp pas la ligne en erreur', async () => {
    mockDbRows([makeLead('cl_throw'), makeLead('cl_ok')]);
    dispatchMock.dispatchLeadStep1AbandonWebhook
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce({ status: 'sent', attempts: 1 });

    const result = await scanAndDispatchLeadStep1Abandon({ limit: 2 });

    expect(result).toMatchObject({ scanned: 2, sent: 1, failed: 1 });
    expect(repoMock.stampStep1AbandonWebhook).toHaveBeenCalledTimes(1);
    expect(repoMock.stampStep1AbandonWebhook).toHaveBeenCalledWith('cl_ok');
  });

  it('stamp les leads disabled pour empêcher le rescan', async () => {
    mockDbRows([makeLead('cl_disabled1'), makeLead('cl_disabled2')]);
    dispatchMock.dispatchLeadStep1AbandonWebhook
      .mockResolvedValue({ status: 'disabled', attempts: 0, lastError: 'no-endpoint-configured' });

    const result = await scanAndDispatchLeadStep1Abandon({ limit: 2 });

    expect(result).toMatchObject({ scanned: 2, disabled: 2 });
    expect(repoMock.stampStep1AbandonWebhook).toHaveBeenCalledTimes(2);
    expect(repoMock.stampStep1AbandonWebhook).toHaveBeenCalledWith('cl_disabled1');
    expect(repoMock.stampStep1AbandonWebhook).toHaveBeenCalledWith('cl_disabled2');
  });

  it('traite les leads inline-contact avec leadCapturedAt null en utilisant COALESCE', async () => {
    const now = new Date('2026-05-14T10:00:00Z');
    const inlineLead: ChatLeadRow = {
      ...makeLead('cl_inline'),
      leadCapturedAt: null,
      createdAt: now,
      triggerReason: 'inline-contact',
    };
    mockDbRows([inlineLead]);
    dispatchMock.dispatchLeadStep1AbandonWebhook.mockResolvedValueOnce({
      status: 'sent',
      attempts: 1,
    });

    const result = await scanAndDispatchLeadStep1Abandon({
      limit: 1,
      now: new Date('2026-05-14T10:10:00Z'),
    });

    expect(result).toMatchObject({ scanned: 1, sent: 1 });
    expect(dispatchMock.dispatchLeadStep1AbandonWebhook).toHaveBeenCalledWith(inlineLead);
  });

  it('n\'envoie pas step1 quand un panier existe (cart.abandoned le remplace) et ne tamponne pas', async () => {
    const withCart = {
      ...makeLead('cl_cart'),
      cartSnapshot: { items: [{ quantity: 1 }], currency: 'MAD', totalCents: 29900 },
    } as unknown as ChatLeadRow;
    mockDbRows([withCart, makeLead('cl_nocart')]);
    dispatchMock.dispatchLeadStep1AbandonWebhook.mockResolvedValue({ status: 'sent', attempts: 1 });

    const result = await scanAndDispatchLeadStep1Abandon({ limit: 2 });

    expect(result).toMatchObject({ scanned: 2, sent: 1, skipped: 1 });
    expect(dispatchMock.dispatchLeadStep1AbandonWebhook).toHaveBeenCalledTimes(1);
    expect(dispatchMock.dispatchLeadStep1AbandonWebhook.mock.calls[0]?.[0]?.id).toBe('cl_nocart');
    expect(repoMock.stampStep1AbandonWebhook).toHaveBeenCalledTimes(1);
    expect(repoMock.stampStep1AbandonWebhook).toHaveBeenCalledWith('cl_nocart');
  });

  it('n\'envoie pas step1 pour un lead du chat déjà envoyé (chat_lead.created)', async () => {
    const chatSent: ChatLeadRow = { ...makeLead('cl_chat'), source: 'chat_widget', webhookStatus: 'sent' };
    mockDbRows([chatSent]);

    const result = await scanAndDispatchLeadStep1Abandon({ limit: 1 });

    expect(result).toMatchObject({ scanned: 1, sent: 0, skipped: 1 });
    expect(dispatchMock.dispatchLeadStep1AbandonWebhook).not.toHaveBeenCalled();
    expect(repoMock.stampStep1AbandonWebhook).not.toHaveBeenCalled();
  });
});

describe('isStep1AbandonCoveredByLaterEvent', () => {
  const cart = { items: [], currency: 'MAD', totalCents: 0 } as unknown as ChatLeadRow['cartSnapshot'];
  it.each([
    ['panier présent', { cartSnapshot: cart, webhookStatus: 'pending' as const }, true],
    ['chat envoyé', { cartSnapshot: null, webhookStatus: 'sent' as const }, true],
    ['panier + chat envoyé', { cartSnapshot: cart, webhookStatus: 'sent' as const }, true],
    ['ni panier ni envoi (en attente)', { cartSnapshot: null, webhookStatus: 'pending' as const }, false],
    ['envoi du chat en échec : filet step1', { cartSnapshot: null, webhookStatus: 'failed' as const }, false],
    ['envoi du chat coupé : filet step1', { cartSnapshot: null, webhookStatus: 'disabled' as const }, false],
  ])('%s → couvert = %s', (_label, lead, expected) => {
    expect(isStep1AbandonCoveredByLaterEvent(lead)).toBe(expected);
  });
});
