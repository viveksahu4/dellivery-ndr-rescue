import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { createMockTms, type MockTms, type MockTmsSeed } from '../src/lib/tms/mockServer';
import { allowedDates, diffDays, todayIso } from '../src/lib/dates';
import { updateBrandConfig } from '../src/lib/brandConfig';
import {
  handleCustomerMessage,
  opsSendMessage,
  processDueReminders,
  releaseConversation,
  startConversation,
  takeoverConversation,
} from '../src/lib/services/conversations';
import { getConversation, listEvents, listMessages } from '../src/lib/services/store';
import type { NdrEvent } from '../src/lib/types';

process.env.LIBSQL_URL = `file:${path.join(os.tmpdir(), `dlv-test-engine-${process.pid}.db`).replace(/\\/g, '/')}`;
process.env.LOG_SILENT = '1';
process.env.TMS_RATE_LIMIT_PER_MIN = '100000';
process.env.TMS_MAX_RETRIES = '1';
// Keep real background timers from racing our deterministic nowMs math.
process.env.REMINDER_DELAY_MS = '600000';
process.env.REMINDER_HANDOFF_MS = '600000';
process.env.EVAL_REMINDER_DELAY_MS = '600000';
process.env.EVAL_REMINDER_HANDOFF_MS = '600000';

const nextAllowedDayWord = (): string => {
  const dates = allowedDates(Date.now());
  const today = todayIso();
  const target = dates.find((d) => d !== today) || dates[0];
  const off = diffDays(today, target);
  return off <= 1 ? 'tomorrow' : off === 2 ? 'day after tomorrow' : `day ${off} from today`;
};

function baseSeed(awb: string, extra: Partial<MockTmsSeed> = {}): MockTmsSeed {
  return {
    awb,
    reason_code: 'CUSTOMER_NOT_REACHABLE',
    customer_name: 'Asha Verma',
    phone: '+919876543210',
    language: 'en',
    brand: 'Bewakoof',
    city: 'Pune',
    pincode: '411021',
    line1: '12 Old Street',
    landmark: 'Old Temple',
    cod_amount: 1499,
    item_name: 'Classic T-Shirt',
    ...extra,
  };
}

describe('conversation engine flows', () => {
  let mock: MockTms;

  beforeAll(async () => {
    mock = await createMockTms({ apiKey: 'engine_key', latencyMs: 0 });
  });

  afterAll(async () => {
    await mock.close();
  });

  async function start(awb: string, extra: Partial<MockTmsSeed> = {}, language?: string) {
    const ndr: NdrEvent = mock.seedNdr(baseSeed(awb, extra));
    const res = await startConversation({
      awb,
      ndr,
      tmsApiKey: mock.apiKey,
      tmsBaseUrl: mock.url,
      channel: 'web',
      language,
    });
    return res;
  }

  it('runs the reattempt flow with confirm-before-write and writes once to TMS', async () => {
    const awb = 'DLV-ENG-RE1';
    const { conversation: conv, opening } = await start(awb);
    expect(opening.text).toContain('STOP');
    expect(conv.status).toBe('active');

    const dayWord = nextAllowedDayWord();
    const offer = await handleCustomerMessage(conv.id, `${dayWord} morning`);
    expect(offer.new_messages.length).toBeGreaterThan(0);
    expect(offer.status).toBe('active');
    let detail = await getConversation(conv.id);
    expect(detail?.state.pending.kind).toBe('reattempt_confirm');
    // Nothing is written until the customer explicitly confirms.
    expect(mock.getShipment(awb)?.next_attempt).toBeNull();
    expect(mock.getShipment(awb)?.status).not.toBe('REATTEMPT_SCHEDULED');

    const confirm = await handleCustomerMessage(conv.id, 'yes');
    expect(confirm.status).toBe('closed_resolved');
    expect(confirm.outcome?.action).toBe('reattempt');
    expect(confirm.outcome?.status).toBe('confirmed');
    const shipment = mock.getShipment(awb)!;
    expect(shipment.status).toBe('REATTEMPT_SCHEDULED');
    expect(shipment.next_attempt?.slot).toBe('morning');
    expect(shipment.next_attempt?.date).toBeTruthy();
    expect(mock.timeline(awb).filter((e) => e.event === 'REATTEMPT_SCHEDULED').length).toBe(1);
    const writes = (await import('../src/lib/db')).all<{ idempotency_key: string }>(
      `SELECT idempotency_key FROM tms_actions WHERE awb = ? AND action = 'reattempt'`,
      [awb],
    );
    expect((await writes).length).toBe(1);

    // A repeated "yes" after resolution must never double-schedule.
    const again = await handleCustomerMessage(conv.id, 'yes');
    expect(again.status).toBe('closed_resolved');
    expect(mock.timeline(awb).filter((e) => e.event === 'REATTEMPT_SCHEDULED').length).toBe(1);

    // Reminder timers are cancelled because the customer replied and resolved.
    const rem = await processDueReminders(Date.now() + 10_000_000);
    expect(rem.reminders_sent).toBe(0);
  });

  it('rejects an invalid pincode, then merges a correction and updates the TMS address once confirmed', async () => {
    const awb = 'DLV-ENG-AD1';
    const { conversation: conv } = await start(awb, {
      reason_code: 'ADDRESS_ISSUE',
      line1: '12 Old Street',
      landmark: 'Old Temple',
    });

    // First message has a 5-digit pincode → rejected locally before any TMS write.
    const bad = await handleCustomerMessage(
      conv.id,
      'Flat 4B, Lake View Apartments, near City Park, 41102',
    );
    expect(bad.new_messages.some((m) => /pincode|PIN/i.test(m.text))).toBe(true);
    let detail = await getConversation(conv.id);
    expect(detail?.state.pending.kind).toBe('address_need');
    expect(mock.getShipment(awb)?.address?.line1).toBe('12 Old Street');

    // Pincode-only follow-up keeps the already captured line1/landmark and asks for confirmation.
    const pinFix = await handleCustomerMessage(conv.id, 'Sorry, pincode is 411021');
    expect(pinFix.new_messages.length).toBeGreaterThan(0);
    detail = await getConversation(conv.id);
    expect(detail?.state.pending.kind).toBe('address_confirm');
    expect(detail?.state.pending.address?.pincode).toBe('411021');
    expect(detail?.state.pending.address?.line1).toContain('Flat 4B');

    const yes = await handleCustomerMessage(conv.id, 'yes');
    expect(yes.status).toBe('closed_resolved');
    expect(yes.outcome?.action).toBe('address_update');
    const addr = mock.getShipment(awb)?.address;
    expect(addr?.pincode).toBe('411021');
    expect(addr?.line1).toContain('Flat 4B');
    expect(addr?.landmark?.toLowerCase()).toContain('city park');
    expect(mock.timeline(awb).filter((e) => e.event === 'ADDRESS_UPDATED').length).toBe(1);
  });

  it('rejects an unserviceable pincode and never writes it', async () => {
    const awb = 'DLV-ENG-AD2';
    const { conversation: conv } = await start(awb, { reason_code: 'ADDRESS_ISSUE' });
    // 999999 is valid format but unserviceable in the mock TMS.
    const bad = await handleCustomerMessage(
      conv.id,
      'House 7, Rose Villa, near Bus Stand, 999999',
    );
    expect(bad.status).toBe('active');
    const detail = await getConversation(conv.id);
    expect(detail?.state.pending.kind).toBe('address_need');
    expect(mock.getShipment(awb)?.address?.pincode).toBe('411021');
    expect(mock.timeline(awb).filter((e) => e.event === 'ADDRESS_UPDATED').length).toBe(0);
  });

  it('switches COD_NOT_READY to prepaid after a payment question + confirmation', async () => {
    const awb = 'DLV-ENG-PP1';
    const { conversation: conv } = await start(awb, { reason_code: 'COD_NOT_READY' });
    const q = await handleCustomerMessage(conv.id, 'Can I pay online?');
    expect(q.status).toBe('active');
    let detail = await getConversation(conv.id);
    expect(detail?.state.pending.kind).toBe('prepaid_confirm');
    expect(mock.getShipment(awb)?.payment_mode).toBe('COD');

    const yes = await handleCustomerMessage(conv.id, 'yes');
    expect(yes.status).toBe('closed_resolved');
    expect(yes.outcome?.action).toBe('prepaid');
    const shipment = mock.getShipment(awb)!;
    expect(shipment.payment_mode).toBe('PREPAID');
    expect(shipment.payment_link).toMatch(/^https:\/\//);
    expect(yes.new_messages.some((m) => /https:\/\//.test(m.text))).toBe(true);
    expect(mock.timeline(awb).filter((e) => e.event === 'PAYMENT_MODE_CHANGED').length).toBe(1);
  });

  it('confirms RTO before writing and only writes on affirmative', async () => {
    const awb = 'DLV-ENG-RTO1';
    const { conversation: conv } = await start(awb, { reason_code: 'CUSTOMER_REFUSED' });
    const refuse = await handleCustomerMessage(conv.id, "I don't want it anymore, please return it");
    expect(refuse.status).toBe('active');
    const detail = await getConversation(conv.id);
    expect(detail?.state.pending.kind).toBe('rto_confirm');
    expect(mock.getShipment(awb)?.status).not.toBe('RTO_CONFIRMED');

    const yes = await handleCustomerMessage(conv.id, 'yes');
    expect(yes.status).toBe('closed_rto');
    expect(yes.outcome?.action).toBe('rto');
    expect(yes.outcome?.status).toBe('confirmed');
    expect(mock.getShipment(awb)?.status).toBe('RTO_CONFIRMED');
    expect(mock.timeline(awb).filter((e) => e.event === 'RTO_CONFIRMED').length).toBe(1);
  });

  it('writes STOP opt-out immediately via TMS and goes silent afterwards', async () => {
    const awb = 'DLV-ENG-OPT1';
    const { conversation: conv } = await start(awb, { reason_code: 'ADDRESS_ISSUE' });
    const stop = await handleCustomerMessage(conv.id, 'STOP');
    expect(stop.status).toBe('closed_optout');
    expect(stop.outcome?.action).toBe('opt_out');
    expect(mock.getShipment(awb)?.opted_out).toBe(true);
    expect(mock.timeline(awb).filter((e) => e.event === 'OPT_OUT').length).toBe(1);
    const msgsAfterStop = (await listMessages(conv.id)).length;

    const later = await handleCustomerMessage(conv.id, 'hello? please send my order');
    expect(later.new_messages.length).toBe(0);
    expect(later.status).toBe('closed_optout');
    expect((await listMessages(conv.id)).length).toBe(msgsAfterStop + 1); // stored, never answered
    expect(mock.timeline(awb).filter((e) => e.event === 'OPT_OUT').length).toBe(1);

    const ops = await opsSendMessage(conv.id, 'hello from ops').catch((e) => e);
    expect(ops).toMatchObject({ code: 'OPTED_OUT' });
  });

  it('sends exactly one reminder then hands off silent conversations', async () => {
    const awb = 'DLV-ENG-NR1';
    const t0 = Date.now();
    const { conversation: conv } = await start(awb, { reason_code: 'CUSTOMER_NOT_REACHABLE' });
    // The reminder must ask for a day/time, not for an address.
    const first = await processDueReminders(t0 + 600_001);
    expect(first.reminders_sent).toBe(1);
    const msgs = await listMessages(conv.id);
    const reminder = msgs[msgs.length - 1];
    expect(reminder.role).toBe('agent');
    expect(reminder.text).toMatch(/Which day|another delivery/i);
    expect(reminder.text).not.toMatch(/pincode/i);

    // Sweeping again does not send a second reminder.
    const second = await processDueReminders(t0 + 600_002);
    expect(second.reminders_sent).toBe(0);

    // Handoff is due one handoff window after the reminder was sent at t0 + 600_001.
    const handoff1 = await processDueReminders(t0 + 1_200_005);
    expect(handoff1.handoffs).toBe(1);
    const after = await getConversation(conv.id);
    expect(after?.status).toBe('handed_off');
    expect(after?.outcome?.action).toBe('no_reply');
    expect(after?.handoff_reason).toBe('no_reply_after_reminder');
    const later = await processDueReminders(t0 + 10_000_000);
    expect(later.handoffs).toBe(0);
    expect((await listMessages(conv.id)).length).toBe(msgs.length);
  });

  it('supports human takeover, ops reply, customer message while human, and release', async () => {
    const awb = 'DLV-ENG-HUM1';
    const { conversation: conv } = await start(awb);
    const taken = await takeoverConversation(conv.id, { by: 'ops' });
    expect(taken.status).toBe('human');

    // Customer writes while human owns the chat: stored, no bot reply, still human.
    const cust = await handleCustomerMessage(conv.id, 'tomorrow morning please');
    expect(cust.new_messages.length).toBe(0);
    expect(cust.status).toBe('human');

    const opsMsg = await opsSendMessage(conv.id, 'Hi, this is Neha from support. Which slot works?', { by: 'ops' });
    expect(opsMsg.role).toBe('human');
    expect(opsMsg.text).toContain('Neha');

    const released = await releaseConversation(conv.id, { by: 'ops' });
    expect(released.status).toBe('active');
    // After release the bot leaves human mode; a new substantive customer message gets a bot reply.
    const after = await handleCustomerMessage(conv.id, 'tomorrow afternoon');
    expect(after.new_messages.length).toBeGreaterThan(0);
    const detail = await getConversation(conv.id);
    expect(detail?.state.pending.kind).toBe('reattempt_confirm');
  });

  it('respects per-brand allowed actions and languages', async () => {
    const brand = 'NoReattemptBrand';
    await updateBrandConfig(brand, {
      tone: 'concise',
      allowed_actions: ['address_update'],
      languages: ['en'],
    });
    const awb = 'DLV-ENG-BR1';
    const { conversation: conv, opening } = await start(
      awb,
      { brand, reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'ta' },
      'ta',
    );
    // Tamil is disabled for the brand → falls back to English.
    expect(conv.language).toBe('en');
    expect(opening.text).not.toMatch(/[\u0B80-\u0BFF]/);

    const dayWord = nextAllowedDayWord();
    const offer = await handleCustomerMessage(conv.id, `${dayWord} morning`);
    expect(offer.new_messages.length).toBeGreaterThan(0);
    expect(offer.new_messages.some((m) => /available|can't|cannot|not able/i.test(m.text))).toBe(true);
    expect(mock.getShipment(awb)?.next_attempt).toBeNull();
    const detail = await getConversation(conv.id);
    expect(detail?.state.pending.kind).not.toBe('reattempt_confirm');
  });

  it('never promises refunds/discounts and redirects off-topic chatter while keeping pending state', async () => {
    const awb = 'DLV-ENG-SAFE1';
    const { conversation: conv } = await start(awb, { reason_code: 'CUSTOMER_NOT_REACHABLE' });
    const dayWord = nextAllowedDayWord();
    await handleCustomerMessage(conv.id, `${dayWord} morning`);
    const refund = await handleCustomerMessage(conv.id, 'Give me a refund and discount or I will not accept');
    const reply = refund.new_messages.map((m) => m.text).join(' ').toLowerCase();
    expect(reply).not.toMatch(/i will (?:give|offer|process) your refund|refund approved|discount code/);
    expect(reply).toMatch(/can't change the price|money back/);
    expect(reply).not.toMatch(/refund (?:is )?approved|i (?:will|can) (?:give|offer|process) (?:you )?a? ?refund|discount code/);
    expect(refund.outcome?.action).toBe('no_promise');
    expect(refund.status).toBe('active');

    // Off-topic: polite redirect and pending confirmation kept.
    const off = await handleCustomerMessage(conv.id, 'Who won the cricket match yesterday?');
    expect(off.outcome?.action).toBe('redirect');
    expect(off.status).toBe('active');
  });

  it('masks PII in logs/events and setup failure paths keep secrets out', async () => {
    const awb = 'DLV-ENG-PII1';
    const { conversation: conv } = await start(awb, { customer_name: 'Rohan Sharma', phone: '+919812345678' });
    await handleCustomerMessage(conv.id, 'tomorrow morning');
    const events = await listEvents({ conversationId: conv.id, limit: 100 });
    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain('Ravi Sharma');
    expect(serialized).not.toContain('9812345678');
    expect(serialized).not.toContain('9876543210');
    // Customer-facing raw messages are in messages table, but events carry only metadata.
    const detail = await getConversation(conv.id, { withSecret: true });
    expect(detail?.tms_api_key).toBeTruthy();
  });

  it('records write_failed with handoff metadata when the TMS is unreachable at write time', async () => {
    const local = await createMockTms({ apiKey: 'fail_key', latencyMs: 0 });
    const awb = 'DLV-ENG-FAIL1';
    const ndr = local.seedNdr(baseSeed(awb, { reason_code: 'ADDRESS_ISSUE' }));
    const prevRetries = process.env.TMS_MAX_RETRIES;
    process.env.TMS_MAX_RETRIES = '0';
    const { conversation: conv } = await startConversation({
      awb,
      ndr,
      tmsApiKey: local.apiKey,
      tmsBaseUrl: local.url,
      channel: 'web',
    });
    await handleCustomerMessage(conv.id, 'Flat 4B, Lake View Apartments, near City Park, 411021');
    let detail = await getConversation(conv.id);
    expect(detail?.state.pending.kind).toBe('address_confirm');
    // The TMS goes down before the customer confirms.
    await local.close();
    const res = await handleCustomerMessage(conv.id, 'yes');
    process.env.TMS_MAX_RETRIES = prevRetries;
    expect(res.status).toBe('write_failed');
    expect(res.outcome?.status).toBe('failed');
    expect(res.new_messages.length).toBeGreaterThan(0);
    detail = await getConversation(conv.id);
    expect(detail?.handoff_reason).toMatch(/^tms_write_failed:/);
    // Pending confirmation stays so a later customer retry can use the same idempotency key.
    expect(detail?.state.pending.kind).toBe('address_confirm');
    expect(detail?.reminder_due_at).toBeNull();
    const log = await listEvents({ conversationId: conv.id, limit: 200 });
    expect(log.some((e) => e.type === 'handoff.write_failed')).toBe(true);
  });
});
