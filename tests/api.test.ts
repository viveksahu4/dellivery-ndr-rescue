import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { createMockTms, type MockTms } from '../src/lib/tms/mockServer';
import { allowedDates, diffDays, todayIso } from '../src/lib/dates';

import * as evalStart from '../src/app/api/eval/conversations/route';
import * as evalMsg from '../src/app/api/eval/conversations/[id]/messages/route';
import * as sessionRoute from '../src/app/api/auth/session/route';
import * as convList from '../src/app/api/conversations/route';
import * as convDetail from '../src/app/api/conversations/[id]/route';
import * as convTakeover from '../src/app/api/conversations/[id]/takeover/route';
import * as convRelease from '../src/app/api/conversations/[id]/release/route';
import * as convMessages from '../src/app/api/conversations/[id]/messages/route';
import * as convAdvance from '../src/app/api/conversations/[id]/advance/route';
import * as metricsRoute from '../src/app/api/metrics/route';
import * as brandRoute from '../src/app/api/brand-configs/route';
import * as chatIdRoute from '../src/app/api/chat/[id]/route';
import * as chatStartRoute from '../src/app/api/chat/start/route';
import * as syncRoute from '../src/app/api/tms/sync/route';
import * as feedRoute from '../src/app/api/tms/feed/route';
import * as webhookRoute from '../src/app/api/tms/webhook/route';
import * as cronRoute from '../src/app/api/cron/reminders/route';

process.env.LIBSQL_URL = `file:${path.join(os.tmpdir(), `dlv-test-api-${process.pid}.db`).replace(/\\/g, '/')}`;
process.env.LOG_SILENT = '1';
process.env.TMS_RATE_LIMIT_PER_MIN = '100000';
process.env.TMS_MAX_RETRIES = '1';
process.env.OPS_USERNAME = 'ops';
process.env.OPS_PASSWORD = 'dellivery-test-pass';
process.env.AUTH_SECRET = 'unit-test-secret-not-for-production-1234567890';
process.env.REMINDER_DELAY_MS = '600000';
process.env.REMINDER_HANDOFF_MS = '600000';
process.env.EVAL_REMINDER_DELAY_MS = '600000';
process.env.EVAL_REMINDER_HANDOFF_MS = '600000';
process.env.AUTO_START_LIMIT = '0';
process.env.CRON_SECRET = '';

const nextAllowedDayWord = (): string => {
  const dates = allowedDates(Date.now());
  const today = todayIso();
  const target = dates.find((d) => d !== today) || dates[0];
  const off = diffDays(today, target);
  return off <= 1 ? 'tomorrow' : off === 2 ? 'day after tomorrow' : `day ${off} from today`;
};

function req(
  method: string,
  url: string,
  opts: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {},
): Request {
  const headers: Record<string, string> = { ...(opts.headers || {}) };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.cookie) headers.Cookie = opts.cookie;
  return new Request(`http://localhost${url}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}

async function call<T = any>(res: Response | Promise<Response>): Promise<{ status: number; body: T; setCookie: string | null }> {
  const r = await res;
  let body: any = null;
  try {
    body = await r.json();
  } catch {
    body = null;
  }
  return { status: r.status, body, setCookie: r.headers.get('set-cookie') };
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

describe('HTTP API routes', () => {
  let mock: MockTms;
  let cookie = '';
  const awbs: Record<string, string> = {};

  beforeAll(async () => {
    mock = await createMockTms({ apiKey: 'api_key_123', latencyMs: 0 });
    process.env.TMS_BASE_URL = mock.url;
    process.env.TMS_API_KEY = mock.apiKey;

    awbs.re = 'DLV-API-RE1';
    mock.seedNdr({
      awb: awbs.re,
      reason_code: 'CUSTOMER_NOT_REACHABLE',
      language: 'en',
      brand: 'Bewakoof',
      customer_name: 'Asha Verma',
      phone: '+919876543210',
      city: 'Pune',
      pincode: '411021',
    });
    awbs.nr = 'DLV-API-NR1';
    mock.seedNdr({
      awb: awbs.nr,
      reason_code: 'CUSTOMER_NOT_REACHABLE',
      language: 'en',
      brand: 'Bewakoof',
      customer_name: 'Vikram Rao',
      phone: '+919812345678',
      city: 'Pune',
      pincode: '411021',
    });
    awbs.opt = 'DLV-API-OPT1';
    mock.seedNdr({
      awb: awbs.opt,
      reason_code: 'ADDRESS_ISSUE',
      language: 'en',
      brand: 'Bewakoof',
      customer_name: 'Neha Shah',
      phone: '+919800011122',
      city: 'Pune',
      pincode: '411021',
    });
    awbs.brand = 'DLV-API-BR1';
    mock.seedNdr({
      awb: awbs.brand,
      reason_code: 'COD_NOT_READY',
      language: 'ta',
      brand: 'TestBrand',
      customer_name: 'Kavin Raj',
      phone: '+919800011133',
      city: 'Coimbatore',
      pincode: '641012',
    });
  });

  afterAll(async () => {
    await mock.close();
  });

  it('requires ops auth for ops endpoints and issues a signed HttpOnly cookie', async () => {
    const unauthList = await call(convList.GET(req('GET', '/api/conversations')));
    expect(unauthList.status).toBe(401);
    expect(unauthList.body.error.code).toBeTruthy();
    expect((await call(metricsRoute.GET(req('GET', '/api/metrics')))).status).toBe(401);
    expect((await call(brandRoute.GET(req('GET', '/api/brand-configs')))).status).toBe(401);
    expect((await call(sessionRoute.GET(req('GET', '/api/auth/session')))).status).toBe(401);

    const bad = await call(sessionRoute.POST(req('POST', '/api/auth/session', { body: { username: 'ops', password: 'nope' } })));
    expect(bad.status).toBe(401);
    expect(bad.body.error.code).toBe('INVALID_CREDENTIALS');

    const good = await call(sessionRoute.POST(req('POST', '/api/auth/session', { body: { username: 'ops', password: 'dellivery-test-pass' } })));
    expect(good.status).toBe(200);
    expect(good.body.ok).toBe(true);
    expect(good.setCookie).toContain('dlv_ops_session=');
    expect(good.setCookie).toMatch(/HttpOnly/i);
    expect(good.setCookie).toMatch(/SameSite=Lax/i);
    expect(good.setCookie).not.toMatch(/Secure/i);
    cookie = good.setCookie!.split(';')[0];

    const secureLogin = await call(
      sessionRoute.POST(
        req('POST', '/api/auth/session', {
          body: { username: 'ops', password: 'dellivery-test-pass' },
          headers: { 'x-forwarded-proto': 'https' },
        }),
      ),
    );
    expect(secureLogin.setCookie).toMatch(/Secure/i);

    const who = await call(sessionRoute.GET(req('GET', '/api/auth/session', { cookie })));
    expect(who.status).toBe(200);
    expect(who.body.username).toBe('ops');

    // Tampered session token is rejected.
    const tampered = cookie.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a'));
    expect((await call(convList.GET(req('GET', '/api/conversations', { cookie: tampered })))).status).toBe(401);
  });

  it('serves the eval hook contract with exact response fields', async () => {
    const started = await call(
      evalStart.POST(req('POST', '/api/eval/conversations', { body: { awb: awbs.re, tms_api_key: mock.apiKey } })),
    );
    expect(started.status).toBe(200);
    expect(Object.keys(started.body).sort()).toEqual(['conversation_id', 'messages']);
    expect(typeof started.body.conversation_id).toBe('string');
    expect(Array.isArray(started.body.messages)).toBe(true);
    expect(started.body.messages.length).toBeGreaterThan(0);
    expect(Object.keys(started.body.messages[0])).toEqual(['text']);
    expect(started.body.messages[0].text).toContain('STOP');
    const id = started.body.conversation_id as string;

    // Start is unauthenticated and no TMS write happened merely from opening.
    expect(mock.getShipment(awbs.re)?.next_attempt).toBeNull();

    const dayWord = nextAllowedDayWord();
    const offered = await call(
      evalMsg.POST(req('POST', `/api/eval/conversations/${id}/messages`, { body: { text: `${dayWord} morning` } }), ctx(id)),
    );
    expect(offered.status).toBe(200);
    expect(Object.keys(offered.body)).toEqual(['messages']);
    expect(offered.body.messages.length).toBeGreaterThan(0);
    expect(Object.keys(offered.body.messages[0])).toEqual(['text']);
    expect(mock.getShipment(awbs.re)?.status).not.toBe('REATTEMPT_SCHEDULED');

    const confirmed = await call(
      evalMsg.POST(req('POST', `/api/eval/conversations/${id}/messages`, { body: { text: 'yes' } }), ctx(id)),
    );
    expect(confirmed.status).toBe(200);
    expect(Object.keys(confirmed.body)).toEqual(['messages']);
    expect(mock.getShipment(awbs.re)?.status).toBe('REATTEMPT_SCHEDULED');
    expect(mock.getShipment(awbs.re)?.next_attempt?.slot).toBe('morning');
    expect(mock.timeline(awbs.re).filter((e) => e.event === 'REATTEMPT_SCHEDULED').length).toBe(1);

    // Validation and missing-key errors are clean JSON errors.
    const missingKey = await call(evalStart.POST(req('POST', '/api/eval/conversations', { body: { awb: awbs.re } })));
    expect(missingKey.status).toBe(400);
    expect(missingKey.body.error.code).toBe('TMS_API_KEY_REQUIRED');

    const missingAwb = await call(evalStart.POST(req('POST', '/api/eval/conversations', { body: { tms_api_key: mock.apiKey } })));
    expect(missingAwb.status).toBe(400);
    expect(missingAwb.body.error.code).toBe('AWB_REQUIRED');

    const badKey = await call(
      evalStart.POST(req('POST', '/api/eval/conversations', { body: { awb: awbs.re, tms_api_key: 'wrong-key' } })),
    );
    expect(badKey.status).toBeGreaterThanOrEqual(400);
    expect(badKey.body.error.code).toBeTruthy();

    const badConv = await call(
      evalMsg.POST(req('POST', '/api/eval/conversations/does-not-exist/messages', { body: { text: 'hi' } }), ctx('does-not-exist')),
    );
    expect(badConv.status).toBe(404);
    expect(badConv.body.error.code).toBe('CONVERSATION_NOT_FOUND');

    const empty = await call(evalMsg.POST(req('POST', `/api/eval/conversations/${id}/messages`, { body: { text: '   ' } }), ctx(id)));
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('TEXT_REQUIRED');
  });

  it('lists, filters and shows masked conversation detail with timeline and TMS writes', async () => {
    const list = await call(
      convList.GET(req('GET', '/api/conversations?status=closed_resolved&q=DLV-API-RE1', { cookie })),
    );
    expect(list.status).toBe(200);
    expect(list.body.items.length).toBeGreaterThanOrEqual(1);
    const row = list.body.items.find((i: any) => i.awb === awbs.re);
    expect(row).toBeTruthy();
    expect(row.outcome).toBe('reattempt');
    expect(row.rescued).toBe(true);
    expect(row.customer.phone).not.toContain('9876543210');
    expect(row.customer.phone).toMatch(/•/);
    expect(row.last_message).toBeTruthy();

    const id = row.id as string;
    const detail = await call(convDetail.GET(req('GET', `/api/conversations/${id}`, { cookie }), ctx(id)));
    expect(detail.status).toBe(200);
    expect(detail.body.conversation.id).toBe(id);
    expect(detail.body.conversation.tms_api_key).toBeUndefined();
    expect(detail.body.conversation.has_tms_key).toBe(true);
    expect(detail.body.conversation.ndr.customer.phone).not.toContain('9876543210');
    expect(detail.body.conversation.ndr.customer.phone).toMatch(/•/);
    expect(detail.body.messages.length).toBeGreaterThan(2);
    expect(detail.body.tms_actions.length).toBe(1);
    expect(detail.body.tms_actions[0].action).toBe('reattempt');
    expect(detail.body.tms_actions[0].status).toBe('succeeded');
    expect(detail.body.tms_actions[0].idempotency_key).toMatch(/^dlv:reattempt:DLV-API-RE1:/);
    const types = detail.body.events.map((e: any) => e.type);
    expect(types).toContain('conversation.started');
    expect(types).toContain('tms.write.succeeded');
    expect(types).toContain('tms.action.succeeded');

    const denied = await call(convDetail.GET(req('GET', `/api/conversations/${id}`), ctx(id)));
    expect(denied.status).toBe(401);
  });

  it('drives reminders, handoff, takeover, human reply, release and public chat view', async () => {
    const started = await call(
      evalStart.POST(req('POST', '/api/eval/conversations', { body: { awb: awbs.nr, tms_api_key: mock.apiKey } })),
    );
    const id = started.body.conversation_id as string;

    const rem = await call(convAdvance.POST(req('POST', `/api/conversations/${id}/advance`, { body: { step: 'reminder' }, cookie }), ctx(id)));
    expect(rem.status).toBe(200);
    expect(rem.body.result.reminders_sent).toBe(1);
    let detail = await call(convDetail.GET(req('GET', `/api/conversations/${id}`, { cookie }), ctx(id)));
    const reminderMsg = detail.body.messages[detail.body.messages.length - 1];
    expect(reminderMsg.role).toBe('agent');
    expect(reminderMsg.meta.kind).toBe('reminder');
    expect(reminderMsg.text).toMatch(/Which day|another delivery/i);

    const remAgain = await call(convAdvance.POST(req('POST', `/api/conversations/${id}/advance`, { body: { step: 'reminder' }, cookie }), ctx(id)));
    expect(remAgain.status).toBe(409);

    const handoff = await call(convAdvance.POST(req('POST', `/api/conversations/${id}/advance`, { body: { step: 'handoff' }, cookie }), ctx(id)));
    expect(handoff.status).toBe(200);
    expect(handoff.body.result.handoffs).toBe(1);
    detail = await call(convDetail.GET(req('GET', `/api/conversations/${id}`, { cookie }), ctx(id)));
    expect(detail.body.conversation.status).toBe('handed_off');
    expect(detail.body.conversation.outcome.action).toBe('no_reply');
    expect(detail.body.conversation.handoff_reason).toBe('no_reply_after_reminder');

    const takeover = await call(convTakeover.POST(req('POST', `/api/conversations/${id}/takeover`, { body: {}, cookie }), ctx(id)));
    expect(takeover.status).toBe(200);
    expect((await call(convTakeover.POST(req('POST', `/api/conversations/${id}/takeover`, { body: {}, cookie }), ctx(id)))).status).toBe(200);

    const opsReply = await call(
      convMessages.POST(req('POST', `/api/conversations/${id}/messages`, { body: { text: 'Hi Vikram, this is Meera from support.' }, cookie }), ctx(id)),
    );
    expect(opsReply.status).toBe(200);
    expect(opsReply.body.message.role).toBe('human');
    expect(opsReply.body.message.meta.by).toBe('ops');

    detail = await call(convDetail.GET(req('GET', `/api/conversations/${id}`, { cookie }), ctx(id)));
    expect(detail.body.conversation.status).toBe('human');
    expect(detail.body.messages.some((m: any) => m.role === 'human' && /Meera/.test(m.text))).toBe(true);

    const released = await call(convRelease.POST(req('POST', `/api/conversations/${id}/release`, { cookie }), ctx(id)));
    expect(released.status).toBe(200);
    expect(released.body.status).toBe('active');
    expect((await call(convRelease.POST(req('POST', `/api/conversations/${id}/release`, { cookie }), ctx(id)))).status).toBe(409);

    // Public customer chat GET returns a masked view; POST continues the bot conversation.
    const pub = await call(chatIdRoute.GET(req('GET', `/api/chat/${id}`), ctx(id)));
    expect(pub.status).toBe(200);
    expect(pub.body.id).toBe(id);
    expect(pub.body.messages.every((m: any) => m.role === 'agent' || m.role === 'customer')).toBe(true);
    expect(JSON.stringify(pub.body)).not.toContain('9812345678');

    const dayWord = nextAllowedDayWord();
    const sent = await call(chatIdRoute.POST(req('POST', `/api/chat/${id}`, { body: { text: `${dayWord} morning` } }), ctx(id)));
    expect(sent.status).toBe(200);
    expect(sent.body.messages.length).toBeGreaterThan(0);
    detail = await call(convDetail.GET(req('GET', `/api/conversations/${id}`, { cookie }), ctx(id)));
    expect(detail.body.conversation.status).toBe('active');
    expect(detail.body.conversation.state.pending.kind).toBe('reattempt_confirm');
  });

  it('STOP writes opt-out via TMS and blocks human ops messages', async () => {
    const started = await call(
      evalStart.POST(req('POST', '/api/eval/conversations', { body: { awb: awbs.opt, tms_api_key: mock.apiKey } })),
    );
    const id = started.body.conversation_id as string;
    const stop = await call(evalMsg.POST(req('POST', `/api/eval/conversations/${id}/messages`, { body: { text: 'STOP' } }), ctx(id)));
    expect(stop.status).toBe(200);
    expect(Object.keys(stop.body)).toEqual(['messages']);
    expect(mock.getShipment(awbs.opt)?.opted_out).toBe(true);
    const stopped = await call(convDetail.GET(req('GET', `/api/conversations/${id}`, { cookie }), ctx(id)));
    expect(stopped.body.conversation.status).toBe('closed_optout');
    expect(stopped.body.conversation.outcome.action).toBe('opt_out');

    const blocked = await call(
      convMessages.POST(req('POST', `/api/conversations/${id}/messages`, { body: { text: 'Hello?' }, cookie }), ctx(id)),
    );
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('OPTED_OUT');
    const takeover = await call(convTakeover.POST(req('POST', `/api/conversations/${id}/takeover`, { body: {}, cookie }), ctx(id)));
    expect(takeover.status).toBe(409);
    expect(takeover.body.error.code).toBe('CONVERSATION_CLOSED');
  });

  it('returns accurate live metrics including rescued %, time to resolve and ₹ cost per rescue', async () => {
    const res = await call(metricsRoute.GET(req('GET', '/api/metrics', { cookie })));
    expect(res.status).toBe(200);
    const m = res.body.metrics;
    expect(m.contacted).toBeGreaterThanOrEqual(3);
    expect(m.rescued).toBeGreaterThanOrEqual(1);
    expect(m.rescued_pct).toBeGreaterThan(0);
    expect(m.rescued_pct).toBeLessThanOrEqual(100);
    expect(m.median_time_to_resolve_ms === null || m.median_time_to_resolve_ms >= 0).toBe(true);
    expect(typeof m.cost_total_inr).toBe('number');
    expect(typeof m.cost_per_rescue_inr).toBe('number');
    expect(m.cost_per_rescue_inr).toBeGreaterThan(0);
    expect(m.by_outcome.reattempt).toBeGreaterThanOrEqual(1);
    expect(m.by_outcome.no_reply).toBeGreaterThanOrEqual(1);
    expect(m.by_outcome.opt_out).toBeGreaterThanOrEqual(1);
    expect(m.reminder_sent).toBeGreaterThanOrEqual(1);
    expect(m.human_queue).toBeGreaterThanOrEqual(0);
    expect(m.eval_accuracy).toBeDefined();
  });

  it('updates per-brand config and enforces allowed actions end-to-end', async () => {
    const get1 = await call(brandRoute.GET(req('GET', '/api/brand-configs', { cookie })));
    expect(get1.status).toBe(200);
    expect(Array.isArray(get1.body.items)).toBe(true);
    expect(get1.body.items.length).toBeGreaterThanOrEqual(10);
    expect(get1.body.actions).toEqual(['reattempt', 'address_update', 'prepaid', 'rto']);
    expect(get1.body.languages).toEqual(['en', 'hi', 'hinglish', 'ta']);
    expect(get1.body.tones.length).toBeGreaterThanOrEqual(4);

    const put = await call(
      brandRoute.PUT(
        req('PUT', '/api/brand-configs', {
          cookie,
          body: {
            brand: 'TestBrand',
            tone: 'playful',
            allowed_actions: ['prepaid'],
            languages: ['en', 'hi'],
          },
        }),
      ),
    );
    expect(put.status).toBe(200);
    expect(put.body.item).toMatchObject({
      brand: 'TestBrand',
      tone: 'playful',
      allowed_actions: ['prepaid'],
      languages: ['en', 'hi'],
    });

    const started = await call(
      evalStart.POST(req('POST', '/api/eval/conversations', { body: { awb: awbs.brand, tms_api_key: mock.apiKey } })),
    );
    expect(started.status).toBe(200);
    expect(Object.keys(started.body).sort()).toEqual(['conversation_id', 'messages']);
    expect(started.body.conversation_id).toBeTruthy();
    // Brand only allows en + hi; TMS customer language is Tamil, so the opening falls back.
    const brandConv = await call(
      convDetail.GET(req('GET', `/api/conversations/${started.body.conversation_id}`, { cookie }), ctx(started.body.conversation_id)),
    );
    expect(['en', 'hi']).toContain(brandConv.body.conversation.language);
    const openingText = started.body.messages[0].text as string;
    expect(openingText).not.toMatch(/[\u0B80-\u0BFF]/);

    const invalid = await call(
      brandRoute.PUT(
        req('PUT', '/api/brand-configs', {
          cookie,
          body: { brand: 'TestBrand', allowed_actions: [] },
        }),
      ),
    );
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBeTruthy();
  });

  it('syncs the paginated TMS feed, serves the cached feed, and ingests webhooks', async () => {
    for (let i = 0; i < 4; i++) {
      mock.seedNdr({ awb: `DLV-API-SYNC-${i}`, reason_code: 'ADDRESS_ISSUE', brand: 'Bewakoof' });
    }
    const sync = await call(
      syncRoute.POST(
        req('POST', '/api/tms/sync', {
          cookie,
          body: { status: 'open', max_pages: 1, per_page: 2, auto_start_limit: 0 },
        }),
      ),
    );
    expect(sync.status).toBe(200);
    expect(sync.body.status).toBe('ok');
    expect(sync.body.pages).toBe(1);
    expect(sync.body.fetched).toBe(2);
    expect(sync.body.upserted).toBe(2);
    expect(sync.body.auto_started).toBe(0);

    const feedResp = await call(feedRoute.GET(req('GET', '/api/tms/feed?limit=10', { cookie })));
    expect(feedResp.status).toBe(200);
    expect(feedResp.body.items.length).toBeGreaterThanOrEqual(2);
    expect(feedResp.body.state.last_sync.fetched).toBe(2);

    // Full pagination when max_pages is high enough: auto-start off means no new chats.
    const before = mock.state.ndrs.size;
    const syncAll = await call(
      syncRoute.POST(
        req('POST', '/api/tms/sync', {
          cookie,
          body: { status: 'open', max_pages: 50, per_page: 3, auto_start_limit: 0 },
        }),
      ),
    );
    expect(syncAll.status).toBe(200);
    expect(syncAll.body.pages).toBeGreaterThanOrEqual(2);
    expect(syncAll.body.auto_started).toBe(0);
    expect(mock.state.ndrs.size).toBe(before);

    const hook = await call(
      webhookRoute.POST(
        req('POST', '/api/tms/webhook', {
          body: { event: 'ndr.created', data: { awb: 'DLV-HOOK-1', reason_code: 'COD_NOT_READY', brand: 'Bewakoof', status: 'open' } },
        }),
      ),
    );
    expect(hook.status).toBe(200);
    expect(hook.body.ok).toBe(true);
    expect(hook.body.awb).toBe('DLV-HOOK-1');
    expect(hook.body.started).toBe(false);

    const hookEmpty = await call(webhookRoute.POST(req('POST', '/api/tms/webhook', { body: { hello: 'world' } })));
    expect(hookEmpty.status).toBe(200);
    expect(hookEmpty.body.awb).toBeNull();

    const emptyBody = await call(
      webhookRoute.POST(new Request('http://localhost/api/tms/webhook', { method: 'POST', body: '' })),
    );
    expect(emptyBody.status).toBe(400);
    expect(emptyBody.body.error.code).toBe('EMPTY_BODY');
  });

  it('exposes public chat launcher list/start and cron endpoint honoring CRON_SECRET', async () => {
    const list = await call(chatStartRoute.GET());
    expect(list.status).toBe(200);
    expect(Array.isArray(list.body.items)).toBe(true);
    expect(list.body.items.length).toBeGreaterThanOrEqual(1);
    // Public launcher never exposes full phone numbers.
    expect(JSON.stringify(list.body)).not.toContain('9876543210');

    const chat = await call(chatStartRoute.POST(req('POST', '/api/chat/start', { body: { awb: awbs.re } })));
    expect(chat.status).toBe(200);
    expect(chat.body.conversation_id).toBeTruthy();
    expect(chat.body.reused).toBe(true);

    const missing = await call(chatStartRoute.POST(req('POST', '/api/chat/start', { body: { awb: '' } })));
    expect(missing.status).toBe(400);

    // Cron without secret configured works; with CRON_SECRET it must be presented.
    process.env.CRON_SECRET = 'cron-secret-xyz';
    const noAuth = await call(cronRoute.GET(req('GET', '/api/cron/reminders')));
    expect(noAuth.status).toBe(401);
    const withAuth = await call(
      cronRoute.GET(req('GET', '/api/cron/reminders', { headers: { Authorization: 'Bearer cron-secret-xyz' } })),
    );
    expect(withAuth.status).toBe(200);
    expect(withAuth.body.ok).toBe(true);
    process.env.CRON_SECRET = '';
  });
});
