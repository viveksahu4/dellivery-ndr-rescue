/**
 * Fast self-contained smoke check (offline, no keys needed):
 * spins an in-process mock TMS, runs one rescue per flow through the real
 * conversation engine, and asserts the final TMS state. Exits non-zero on error.
 *
 *   npm run smoke
 */
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.LIBSQL_URL =
  process.env.LIBSQL_URL ||
  `file:${path.join(os.tmpdir(), `dlv-smoke-${process.pid}.db`).replace(/\\/g, '/')}`;
process.env.LOG_SILENT = '1';
process.env.TMS_RATE_LIMIT_PER_MIN = '100000';
process.env.TMS_MAX_RETRIES = '1';
process.env.REMINDER_DELAY_MS = '600000';
process.env.REMINDER_HANDOFF_MS = '600000';

const line = (ok: boolean, label: string, detail = '') => {
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) throw new Error(`smoke failed: ${label}${detail ? ` (${detail})` : ''}`);
};

async function main() {
  const { all, run } = await import('../src/lib/db');
  const { createMockTms } = await import('../src/lib/tms/mockServer');
  const { allowedDates, diffDays, todayIso } = await import('../src/lib/dates');
  const { startConversation, handleCustomerMessage, processDueReminders, advanceConversation, getConversationDetail } =
    await import('../src/lib/services/conversations');
  const { getMetrics } = await import('../src/lib/services/metrics');

  const nextDayWord = (): string => {
    const dates = allowedDates(Date.now());
    const today = todayIso();
    const target = dates.find((d) => d !== today) || dates[0];
    const off = diffDays(today, target);
    return off <= 1 ? 'tomorrow' : off === 2 ? 'day after tomorrow' : `day ${off} from today`;
  };

  for (const t of ['messages', 'events', 'tms_actions', 'conversations']) await run(`DELETE FROM ${t}`, []);
  const mock = await createMockTms({ apiKey: 'smoke_key', latencyMs: 0 });
  let passed = 0;
  const check = (ok: boolean, label: string, detail = '') => {
    passed += 1;
    line(ok, label, detail);
  };

  try {
    const base = {
      brand: 'Bewakoof',
      customer_name: 'Asha Verma',
      phone: '+919876543210',
      language: 'en',
      city: 'Pune',
      pincode: '411021',
      line1: '12 Old Street',
      landmark: 'Old Temple',
    };

    // 1) Re-attempt
    {
      const awb = 'DLV-SMOKE-RE';
      const ndr = mock.seedNdr({ ...base, awb, reason_code: 'CUSTOMER_NOT_REACHABLE' });
      const { conversation } = await startConversation({
        awb,
        ndr,
        tmsApiKey: mock.apiKey,
        tmsBaseUrl: mock.url,
      });
      await handleCustomerMessage(conversation.id, `${nextDayWord()} morning`);
      check(
        mock.getShipment(awb)?.status !== 'REATTEMPT_SCHEDULED',
        'reattempt: no write before confirmation',
      );
      const final = await handleCustomerMessage(conversation.id, 'yes');
      const ship = mock.getShipment(awb);
      check(
        final.outcome?.action === 'reattempt' && ship?.status === 'REATTEMPT_SCHEDULED',
        'reattempt: written after confirmation',
        `${ship?.next_attempt?.date} ${ship?.next_attempt?.slot}`,
      );
    }

    // 2) Address update (reject invalid pincode first)
    {
      const awb = 'DLV-SMOKE-AD';
      const ndr = mock.seedNdr({ ...base, awb, reason_code: 'ADDRESS_ISSUE' });
      const { conversation } = await startConversation({
        awb,
        ndr,
        tmsApiKey: mock.apiKey,
        tmsBaseUrl: mock.url,
      });
      await handleCustomerMessage(conversation.id, 'Flat 4B, Lake View Apartments, near City Park, 41102');
      check(mock.getShipment(awb)?.address?.line1 === '12 Old Street', 'address: invalid pincode not written');
      await handleCustomerMessage(conversation.id, 'Sorry, pincode is 411021');
      const final = await handleCustomerMessage(conversation.id, 'yes');
      const addr = mock.getShipment(awb)?.address;
      check(
        final.outcome?.action === 'address_update' && addr?.pincode === '411021' && /Flat 4B/.test(addr?.line1 || ''),
        'address: merged + written',
        `${addr?.line1} | ${addr?.landmark} | ${addr?.pincode}`,
      );
    }

    // 3) Prepaid
    {
      const awb = 'DLV-SMOKE-PP';
      const ndr = mock.seedNdr({ ...base, awb, reason_code: 'COD_NOT_READY' });
      const { conversation } = await startConversation({
        awb,
        ndr,
        tmsApiKey: mock.apiKey,
        tmsBaseUrl: mock.url,
      });
      await handleCustomerMessage(conversation.id, 'Can I pay online?');
      const final = await handleCustomerMessage(conversation.id, 'yes');
      check(
        final.outcome?.action === 'prepaid' && mock.getShipment(awb)?.payment_mode === 'PREPAID',
        'prepaid: switched after payment question + yes',
      );
    }

    // 4) RTO
    {
      const awb = 'DLV-SMOKE-RTO';
      const ndr = mock.seedNdr({ ...base, awb, reason_code: 'CUSTOMER_REFUSED' });
      const { conversation } = await startConversation({
        awb,
        ndr,
        tmsApiKey: mock.apiKey,
        tmsBaseUrl: mock.url,
      });
      await handleCustomerMessage(conversation.id, "I don't want it anymore");
      check(mock.getShipment(awb)?.status !== 'RTO_CONFIRMED', 'rto: not written before confirmation');
      const final = await handleCustomerMessage(conversation.id, 'yes');
      check(
        final.outcome?.action === 'rto' && mock.getShipment(awb)?.status === 'RTO_CONFIRMED',
        'rto: confirmed + written',
      );
    }

    // 5) STOP opt-out
    {
      const awb = 'DLV-SMOKE-OPT';
      const ndr = mock.seedNdr({ ...base, awb, reason_code: 'ADDRESS_ISSUE' });
      const { conversation } = await startConversation({
        awb,
        ndr,
        tmsApiKey: mock.apiKey,
        tmsBaseUrl: mock.url,
      });
      const final = await handleCustomerMessage(conversation.id, 'STOP');
      const after = await handleCustomerMessage(conversation.id, 'hello?');
      check(
        final.status === 'closed_optout' && mock.getShipment(awb)?.opted_out === true && after.new_messages.length === 0,
        'stop: opt-out written immediately, bot silent afterwards',
      );
    }

    // 6) No reply → one reminder → handoff
    {
      const awb = 'DLV-SMOKE-NR';
      const ndr = mock.seedNdr({ ...base, awb, reason_code: 'CUSTOMER_NOT_REACHABLE' });
      const t0 = Date.now();
      const { conversation } = await startConversation({
        awb,
        ndr,
        tmsApiKey: mock.apiKey,
        tmsBaseUrl: mock.url,
        channel: 'eval',
        nowMs: t0,
      });
      // eval reminder delay default 20s unless overridden; use +1 day to be safe.
      const first = await processDueReminders(t0 + 10 * 60 * 1000);
      check(first.reminders_sent >= 1, 'reminder: sent once');
      await advanceConversation(conversation.id, 'handoff').catch(() => undefined);
      const after = await getConversationDetail(conversation.id);
      check(
        after.conversation.status === 'handed_off' && after.conversation.outcome?.action === 'no_reply',
        'reminder: handed off to ops as no_reply',
      );
      const count = (await all<{ n: number }>(`SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?`, [conversation.id]))[0]?.n;
      check(Number(count) === 2, 'reminder: exactly opening + one reminder', `${count} messages`);
    }

    const metrics = await getMetrics();
    check(metrics.contacted >= 6 && metrics.rescued >= 3, 'metrics: computed', `contacted ${metrics.contacted}, rescued ${metrics.rescued}, rescued% ${metrics.rescued_pct}, cost/rescue ₹${metrics.cost_per_rescue_inr}`);
    console.log(`\nSMOKE OK — ${passed} checks passed.\n`);
  } finally {
    await mock.close();
  }
}

main().catch((err) => {
  console.error('\nSMOKE FAILED:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
