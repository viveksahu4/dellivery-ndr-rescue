import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMockTms, type MockTms } from '../src/lib/tms/mockServer';
import { makeTmsClient, RateLimiter, TmsClient, TmsError } from '../src/lib/tms/client';
import { idempotencyKeyFor, performTmsAction } from '../src/lib/tms/actions';
import os from 'node:os';
import path from 'node:path';

process.env.LIBSQL_URL = `file:${path.join(os.tmpdir(), `dlv-test-tms-${process.pid}.db`).replace(/\\/g, '/')}`;
process.env.LOG_SILENT = '1';
process.env.TMS_RATE_LIMIT_PER_MIN = '100000';
process.env.TMS_MAX_RETRIES = '3';

const fastLimiter = () => new RateLimiter({ limit: 100000 });
const noSleep = async () => {};

describe('TMS client resilience', () => {
  let mock: MockTms;

  beforeAll(async () => {
    mock = await createMockTms({ apiKey: 'test_key', latencyMs: 0 });
  });

  afterAll(async () => {
    await mock.close();
  });

  function seed(awb: string, extra: Record<string, unknown> = {}) {
    return mock.seedNdr({
      awb,
      reason_code: 'CUSTOMER_NOT_REACHABLE',
      customer_name: 'Test User',
      city: 'Pune',
      pincode: '411021',
      ...extra,
    });
  }

  it('retries 5xx and eventually succeeds on reads', async () => {
    seed('DLV-READ-1');
    let calls = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      calls += 1;
      if (calls <= 2) {
        return new Response(JSON.stringify({ error: { code: 'TEMPORARY', message: 'try again' } }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return fetch(input, init);
    };
    const client = new TmsClient({
      baseUrl: mock.url,
      apiKey: mock.apiKey,
      fetchImpl,
      sleep: noSleep,
      limiter: fastLimiter(),
      maxRetries: 3,
    });
    const ndr = await client.getNdrByAwb('DLV-READ-1');
    expect(ndr?.awb).toBe('DLV-READ-1');
    expect(calls).toBe(3);
  });

  it('retries after 429 and respects Retry-After', async () => {
    seed('DLV-429-1');
    let calls = 0;
    let slept = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      calls += 1;
      if (calls === 1) {
        return new Response(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '2' },
        });
      }
      return fetch(input, init);
    };
    const client = new TmsClient({
      baseUrl: mock.url,
      apiKey: mock.apiKey,
      fetchImpl,
      sleep: async (ms) => {
        slept = Math.max(slept, ms);
      },
      limiter: new RateLimiter({ limit: 100000, sleep: async () => {} }),
      maxRetries: 2,
    });
    const shipment = await client.getShipment('DLV-429-1');
    expect(shipment.awb).toBe('DLV-429-1');
    expect(calls).toBe(2);
    expect(slept).toBe(2000);
  });

  it('does not retry non-429 4xx errors', async () => {
    seed('DLV-404-1');
    let calls = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      calls += 1;
      return fetch(input, init);
    };
    const client = new TmsClient({
      baseUrl: mock.url,
      apiKey: 'wrong_key',
      fetchImpl,
      sleep: noSleep,
      limiter: fastLimiter(),
      maxRetries: 3,
    });
    await expect(client.getShipment('DLV-404-1')).rejects.toMatchObject({ status: 401 });
    expect(calls).toBe(1);
  });

  it('reconciles when the response is lost after a write was applied', async () => {
    seed('DLV-DROP-1');
    const client = new TmsClient({
      baseUrl: mock.url,
      apiKey: mock.apiKey,
      limiter: fastLimiter(),
      sleep: noSleep,
      maxRetries: 3,
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (init?.method === 'POST' && url.endsWith('/reattempt')) {
          // The TMS applies the write, then the connection drops before the response.
          await fetch(input, init);
          throw new TypeError('socket hang up');
        }
        return fetch(input, init);
      },
    });
    const date = '2026-12-24';
    const out = await client.write(
      'reattempt',
      'DLV-DROP-1',
      `/v1/shipments/DLV-DROP-1/reattempt`,
      { date, slot: 'morning', note: 'test' },
      'test-key-drop-1',
      (s) => s.next_attempt?.date === date && s.status === 'REATTEMPT_SCHEDULED',
    );
    expect(out.ok).toBe(true);
    expect(out.reconciled).toBe(true);
    const shipment = mock.getShipment('DLV-DROP-1');
    expect(shipment?.next_attempt).toEqual({ date, slot: 'morning' });
    const reattempts = mock.timeline('DLV-DROP-1').filter((e) => e.event === 'REATTEMPT_SCHEDULED');
    expect(reattempts.length).toBe(1);
  });

  it('caches pincode lookups and invalidates on demand', async () => {
    const client = makeTmsClient({ apiKey: mock.apiKey, baseUrl: mock.url, limiter: fastLimiter(), sleep: noSleep });
    mock.resetRequests();
    const a = await client.checkPincode('411021');
    expect(a).toEqual({ pincode: '411021', valid: true, serviceable: true });
    const b = await client.checkPincode('411021');
    expect(b.serviceable).toBe(true);
    expect(mock.state.pincodeCalls.filter((p) => p === '411021').length).toBe(1);
    client.invalidatePincode('411021');
    await client.checkPincode('411021');
    expect(mock.state.pincodeCalls.filter((p) => p === '411021').length).toBe(2);
    const un = await client.checkPincode('411001');
    expect(un.valid).toBe(true);
    expect(un.serviceable).toBe(false);
    const short = await client.checkPincode('41102');
    expect(short.valid).toBe(false);
  });

  it('paginates through the NDR feed', async () => {
    const local = await createMockTms({ apiKey: 'page_key' });
    try {
      for (let i = 0; i < 5; i++) {
        local.seedNdr({ awb: `DLV-PAGE-${i}`, reason_code: 'ADDRESS_ISSUE' });
      }
      const client = makeTmsClient({ apiKey: 'page_key', baseUrl: local.url, limiter: fastLimiter(), sleep: noSleep });
      const seen: string[] = [];
      let pages = 0;
      for await (const page of client.iterateNdr({ status: 'open', perPage: 2 })) {
        pages += 1;
        seen.push(...page.items.map((n) => n.awb));
      }
      expect(pages).toBe(3);
      expect(seen.length).toBe(5);
      expect(new Set(seen).size).toBe(5);
    } finally {
      await local.close();
    }
  });

  it('never double-applies a write thanks to idempotency keys + durable ledger', async () => {
    seed('DLV-IDEM-1');
    const client = makeTmsClient({
      apiKey: mock.apiKey,
      baseUrl: mock.url,
      limiter: fastLimiter(),
      sleep: noSleep,
    });
    const params = { date: '2026-12-25', slot: 'evening' as const, note: 'test' };
    const key = idempotencyKeyFor('reattempt', 'DLV-IDEM-1', params);
    expect(key).toBe('dlv:reattempt:DLV-IDEM-1:2026-12-25:evening');
    const ctx = { client, awb: 'DLV-IDEM-1', conversationId: 'conv_test_idem' };
    const first = await performTmsAction(ctx, 'reattempt', params);
    expect(first.ok).toBe(true);
    expect(first.skipped).toBe(false);
    const second = await performTmsAction(ctx, 'reattempt', params);
    expect(second.ok).toBe(true);
    expect(second.skipped).toBe(true);
    const writes = mock.timeline('DLV-IDEM-1').filter((e) => e.event === 'REATTEMPT_SCHEDULED');
    expect(writes.length).toBe(1);
  });

  it('surfaces TMS validation errors as TmsError with code', async () => {
    seed('DLV-ERR-1', { reason_code: 'ADDRESS_ISSUE' });
    const client = makeTmsClient({
      apiKey: mock.apiKey,
      baseUrl: mock.url,
      limiter: fastLimiter(),
      sleep: noSleep,
    });
    // A Sunday inside the window is rejected by the TMS validation layer.
    await expect(
      client.write(
        'reattempt',
        'DLV-ERR-1',
        '/v1/shipments/DLV-ERR-1/reattempt',
        { date: '2026-12-27', slot: 'morning', note: 'sunday' },
        'test-key-bad-date',
      ),
    ).rejects.toBeInstanceOf(TmsError);
    const shipment = mock.getShipment('DLV-ERR-1');
    expect(shipment?.next_attempt).toBeNull();
  });

  it('rate limiter spaces requests under the configured budget', async () => {
    let t = 0;
    const waits: number[] = [];
    const limiter = new RateLimiter({
      limit: 2,
      windowMs: 1000,
      now: () => t,
      sleep: async (ms) => {
        waits.push(ms);
        t += ms;
      },
    });
    await limiter.acquire('k');
    t += 100;
    await limiter.acquire('k');
    t += 100;
    await limiter.acquire('k');
    expect(waits.length).toBe(1);
    expect(waits[0]).toBeGreaterThan(0);
    expect(limiter.snapshot('k').used).toBeLessThanOrEqual(2);
  });
});
