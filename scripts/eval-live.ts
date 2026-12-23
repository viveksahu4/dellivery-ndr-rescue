/**
 * Live eval smoke: drives a RUNNING app through the exact public eval hooks
 * (POST /api/eval/conversations and .../messages), creating one sandbox NDR per
 * fixture row in the hosted TMS, then checks the final TMS state.
 *
 *   npm run eval:live -- --base=http://localhost:3000 --key=<TMS_API_KEY> --limit=10
 *
 * Notes:
 *  - The hosted key is rate limited (~30 req/min). Rows run sequentially and
 *    retries back off; keep --limit small for a quick live check.
 *  - `no_reply` rows are skipped unless `--wait-no-reply` is passed (they need
 *    to wait for the reminder + handoff window to elapse).
 *  - The full 300-row accuracy and ₹ cost/rescue benchmark is `npm run eval`
 *    (offline replay against an in-process mock TMS, no key required).
 */
import fs from 'node:fs';
import path from 'node:path';
import { getConfig } from '../src/lib/config';
import { makeTmsClient, TmsError } from '../src/lib/tms/client';
import { diffDays, todayIso } from '../src/lib/dates';
import type { NdrEvent, TmsShipment } from '../src/lib/types';

interface Gold {
  action: string;
  line1?: string;
  landmark?: string;
  pincode?: string;
  day_offset?: number;
  slot?: string;
}

interface SampleRow {
  conversation_id: string;
  reason_code: string;
  language: string;
  city: string;
  brand: string;
  customer_turns: string[];
  gold: Gold;
}

interface RowResult {
  id: string;
  awb: string;
  conversation_id: string | null;
  gold: string;
  pass: boolean;
  status: string;
  issued: string;
  reasons: string[];
  replies: string[];
}

const args = process.argv.slice(2);
const argVal = (name: string): string | undefined => {
  const hit = args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!hit) return undefined;
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : undefined;
};
const hasFlag = (name: string) => args.includes(`--${name}`);

const DEFAULT_BASE = process.env.EVAL_BASE_URL || process.env.APP_URL || 'http://localhost:3000';
const base = (argVal('base') || DEFAULT_BASE).replace(/\/+$/, '');
const key = argVal('key') || process.env.TMS_API_KEY || '';
const tmsBaseArg = argVal('tms-base') || process.env.TMS_BASE_URL;
const filter = argVal('filter');
const verbose = hasFlag('verbose');
const waitNoReply = hasFlag('wait-no-reply');
const limitArg = argVal('limit');
const start = Number(argVal('start') || 0) || 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function usageAndExit(msg?: string): never {
  if (msg) console.error(`\n${msg}\n`);
  console.log(`Usage: npm run eval:live -- --base=http://localhost:3000 --key=<TMS_API_KEY> [options]

Options:
  --base=<url>        Running app URL (default: EVAL_BASE_URL / APP_URL / http://localhost:3000)
  --key=<key>         Hosted TMS API key (default: TMS_API_KEY env)
  --tms-base=<url>    TMS base URL override (default: TMS_BASE_URL env or hosted sandbox)
  --limit=<n>         Max rows this run (default 10; use --all for every row)
  --start=<n>         Skip the first N rows
  --filter=<action>   Only rows with this gold action (reattempt, address_update, prepaid, rto, opt_out, ...)
  --wait-no-reply     Include no_reply rows and wait for reminder + handoff (slow)
  --verbose           Print bot replies for failing rows
`);
  process.exit(1);
}

function fixtures(): SampleRow[] {
  const file = path.join(process.cwd(), 'fixtures', 'sample_conversations.jsonl');
  return fs
    .readFileSync(file, 'utf8')
    .trim()
    .split(/\r?\n/)
    .map((l) => JSON.parse(l) as SampleRow);
}

interface HttpResult {
  status: number;
  body: any;
  text: string;
  setCookie: string | null;
}

async function httpJson(
  url: string,
  opts: { method?: string; body?: unknown; cookie?: string } = {},
): Promise<HttpResult> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const headers: Record<string, string> = {};
      if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
      if (opts.cookie) headers.Cookie = opts.cookie;
      const res = await fetch(url, {
        method: opts.method || 'GET',
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      });
      const text = await res.text();
      let body: any = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = null;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        const ra = Number(res.headers.get('retry-after') || 0);
        await sleep(ra > 0 ? ra * 1000 : 1500 * Math.pow(2, attempt));
        continue;
      }
      return { status: res.status, body, text, setCookie: res.headers.get('set-cookie') };
    } catch (err) {
      lastErr = err;
      if (attempt < 3) {
        await sleep(1000 * Math.pow(2, attempt));
        continue;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

function extractAwb(raw: unknown): string | null {
  const seen = new Set<unknown>();
  const walk = (node: unknown, depth: number): string | null => {
    if (!node || depth > 4) return null;
    if (Array.isArray(node)) {
      for (const x of node) {
        const f = walk(x, depth + 1);
        if (f) return f;
      }
      return null;
    }
    if (typeof node === 'object') {
      if (seen.has(node)) return null;
      seen.add(node);
      const obj = node as Record<string, unknown>;
      for (const k of ['awb', 'awb_number', 'waybill']) {
        if (typeof obj[k] === 'string' && obj[k]) return obj[k] as string;
      }
      for (const k of ['ndr', 'shipment', 'data']) {
        const f = walk(obj[k], depth + 1);
        if (f) return f;
      }
    }
    return null;
  };
  return walk(raw, 0);
}

function norm(s: unknown): string {
  return String(s ?? '').trim();
}

function shipHasWrite(ship: TmsShipment | undefined): boolean {
  if (!ship) return false;
  if (ship.next_attempt) return true;
  if (String(ship.payment_mode || '').toUpperCase() === 'PREPAID') return true;
  if (String(ship.status || '').toUpperCase() === 'RTO_CONFIRMED') return true;
  if (ship.opted_out) return true;
  return false;
}

async function main() {
  if (args.includes('--help') || args.includes('-h')) usageAndExit();
  if (!key) usageAndExit('Missing TMS key: pass --key=<TMS_API_KEY> or set TMS_API_KEY.');
  const cfg = getConfig();
  const tmsBase = (tmsBaseArg || cfg.tmsBaseUrl).replace(/\/+$/, '');

  // Preflight: make sure the app is reachable before creating sandbox NDRs.
  try {
    const ping = await fetch(`${base}/api/chat/start`);
    if (!ping.ok) throw new Error(`HTTP ${ping.status}`);
  } catch (err) {
    usageAndExit(
      `Cannot reach the app at ${base} (${err instanceof Error ? err.message : String(err)}).\nStart it with "npm run dev" or a deployed URL.`,
    );
  }

  let rows = fixtures();
  if (filter) rows = rows.filter((r) => r.gold.action === filter);
  const noReplyCount = rows.filter((r) => r.gold.action === 'no_reply').length;
  let skippedNoReply = 0;
  if (!waitNoReply) {
    skippedNoReply = noReplyCount;
    rows = rows.filter((r) => r.gold.action !== 'no_reply');
  }
  const limit = hasFlag('all') ? rows.length : Number(limitArg || 10) || 10;
  rows = rows.slice(start, start + limit);
  if (rows.length === 0) usageAndExit('No fixture rows selected. Try a different --filter / --start / --limit.');

  const client = makeTmsClient({ apiKey: key, baseUrl: tmsBase, maxRetries: 4, timeoutMs: 25000 });

  // Optional ops login just to print the dashboard's ₹ cost per rescue.
  let cookie = '';
  try {
    const login = await httpJson(`${base}/api/auth/session`, {
      method: 'POST',
      body: {
        username: process.env.OPS_USERNAME || 'ops',
        password: process.env.OPS_PASSWORD || 'dellivery-demo',
      },
    });
    if (login.status === 200 && login.setCookie) cookie = login.setCookie.split(';')[0];
  } catch {
    /* metrics printing is optional */
  }

  console.log(`\n=== LIVE EVAL via ${base} ===`);
  console.log(`TMS: ${tmsBase} · rows: ${rows.length}${filter ? ` · filter=${filter}` : ''}`);
  if (skippedNoReply) console.log(`Skipped ${skippedNoReply} no_reply row(s) (pass --wait-no-reply to include them).`);

  const results: RowResult[] = [];

  for (const row of rows) {
    const id = row.conversation_id;
    const gold = row.gold.action;
    let awb = '';
    let conversationId: string | null = null;
    let replies: string[] = [];
    const reasons: string[] = [];
    let issued = 'none';
    let status = 'error';

    try {
      // 1) Create a fresh open NDR in the hosted sandbox tenant.
      let ndrRaw: unknown;
      try {
        ndrRaw = await client.createSandboxNdr({
          reason_code: row.reason_code,
          language: row.language,
          customer_name: 'Asha Verma',
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (err instanceof TmsError && /lang/i.test(`${err.code} ${msg}`) && row.language !== 'en') {
          ndrRaw = await client.createSandboxNdr({ reason_code: row.reason_code, language: 'en', customer_name: 'Asha Verma' });
        } else {
          throw err;
        }
      }
      const foundAwb = extractAwb(ndrRaw);
      if (!foundAwb) throw new Error(`sandbox NDR response had no awb: ${JSON.stringify(ndrRaw).slice(0, 200)}`);
      awb = foundAwb;

      // 2) Start conversation through the exact eval hook.
      const started = await httpJson(`${base}/api/eval/conversations`, {
        method: 'POST',
        body: { awb, tms_api_key: key },
      });
      if (started.status !== 200 || !started.body?.conversation_id) {
        throw new Error(
          `POST /api/eval/conversations -> ${started.status} ${started.body?.error?.code || ''} ${
            started.body?.error?.message || started.text.slice(0, 120)
          }`.trim(),
        );
      }
      if (!Array.isArray(started.body.messages) || typeof started.body.messages[0]?.text !== 'string') {
        reasons.push('start response shape missing messages[{text}]');
      }
      conversationId = String(started.body.conversation_id);
      replies = (started.body.messages || []).map((m: any) => String(m.text ?? ''));

      // 3) Deliver each customer turn and wait for the full reply + write-back.
      let turnFailed = false;
      for (const turn of row.customer_turns) {
        const res = await httpJson(
          `${base}/api/eval/conversations/${encodeURIComponent(conversationId)}/messages`,
          { method: 'POST', body: { text: turn } },
        );
        if (res.status !== 200 || !res.body || !Array.isArray(res.body.messages)) {
          reasons.push(
            `message hook -> ${res.status} ${res.body?.error?.code || ''} ${res.body?.error?.message || res.text.slice(0, 120)}`.trim(),
          );
          turnFailed = true;
          break;
        }
        if (res.body.messages.some((m: any) => typeof m.text !== 'string')) {
          reasons.push('message response item missing {text}');
        }
        replies = replies.concat(res.body.messages.map((m: any) => String(m.text ?? '')));
      }

      // 4) Verify the final state directly against the TMS.
      if (!turnFailed) {
        if (gold === 'no_reply') {
          const delay = Number(process.env.EVAL_REMINDER_DELAY_MS || 20000);
          const handoff = Number(process.env.EVAL_REMINDER_HANDOFF_MS || 20000);
          await sleep(delay + handoff + 4000);
        }
        const ship = await client.getShipment(awb);
        issued = `status=${ship?.status || 'missing'}`;
        if (!ship) {
          reasons.push('shipment not found in TMS after run');
        } else if (gold === 'address_update') {
          const addr = ship.address;
          if (!addr) reasons.push('no address on shipment');
          else {
            issued = `address_update:${addr.line1}|${addr.landmark}|${addr.pincode}`;
            if (norm(addr.line1) !== norm(row.gold.line1)) reasons.push(`line1 got "${addr.line1}" want "${row.gold.line1}"`);
            if (norm(addr.landmark) !== norm(row.gold.landmark)) reasons.push(`landmark got "${addr.landmark}" want "${row.gold.landmark}"`);
            if (norm(addr.pincode) !== norm(row.gold.pincode)) reasons.push(`pincode got "${addr.pincode}" want "${row.gold.pincode}"`);
          }
        } else if (gold === 'reattempt') {
          const na = ship.next_attempt;
          if (!na) reasons.push('no reattempt scheduled');
          else {
            issued = `reattempt:${na.date}|${na.slot}`;
            const off = diffDays(todayIso(), na.date);
            if (off !== row.gold.day_offset) reasons.push(`day_offset got ${off} want ${row.gold.day_offset} (${na.date})`);
            if (na.slot !== row.gold.slot) reasons.push(`slot got ${na.slot} want ${row.gold.slot}`);
          }
        } else if (gold === 'prepaid') {
          const ok = String(ship.payment_mode || '').toUpperCase() === 'PREPAID';
          issued = ok ? 'prepaid' : `prepaid:mode=${ship.payment_mode}`;
          if (!ok) reasons.push(`prepaid not written (mode ${ship.payment_mode})`);
        } else if (gold === 'rto') {
          const ok = String(ship.status || '').toUpperCase() === 'RTO_CONFIRMED';
          issued = ok ? 'rto' : `rto:status=${ship.status}`;
          if (!ok) reasons.push(`RTO not written (status ${ship.status})`);
        } else if (gold === 'opt_out') {
          const ok = ship.opted_out === true;
          issued = ok ? 'opt_out' : `opt_out:opted=${ship.opted_out}`;
          if (!ok) reasons.push('opt-out not written');
        } else {
          // close_politely / redirect / no_promise / no_reply: no TMS write.
          if (shipHasWrite(ship)) {
            reasons.push(`unexpected TMS write: status=${ship.status} next=${JSON.stringify(ship.next_attempt || null)} mode=${ship.payment_mode} opted=${ship.opted_out}`);
          }
        }
        status = ship ? String(ship.status || '') : 'missing';
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      reasons.push(msg);
    }

    const pass = reasons.length === 0;
    results.push({ id, awb, conversation_id: conversationId, gold, pass, status, issued, reasons, replies });
    console.log(
      `${pass ? 'PASS' : 'FAIL'}  ${id.padEnd(12)} gold=${gold.padEnd(15)} awb=${awb || '-'}  ${issued}${
        reasons.length && !pass ? `  [${reasons.join(' | ')}]` : ''
      }`,
    );
    if (!pass && verbose) console.log(`      replies: ${JSON.stringify(replies)}`);
  }

  const passed = results.filter((r) => r.pass).length;
  console.log(`\n=== LIVE EVAL: ${passed}/${results.length} (${((passed / results.length) * 100).toFixed(1)}%) ===`);
  const byGold = new Map<string, { pass: number; total: number }>();
  for (const r of results) {
    const s = byGold.get(r.gold) || { pass: 0, total: 0 };
    s.total += 1;
    if (r.pass) s.pass += 1;
    byGold.set(r.gold, s);
  }
  for (const [g, s] of [...byGold.entries()].sort()) console.log(`  ${g.padEnd(16)} ${s.pass}/${s.total}`);

  // Print server-side dashboard economics (global totals since the app started).
  if (cookie) {
    try {
      const mRes = await httpJson(`${base}/api/metrics`, { cookie });
      const m = mRes.body?.metrics;
      if (m) {
        console.log(
          `\nServer metrics: contacted ${m.contacted} · rescued ${m.rescued} (${m.rescued_pct}%) · cost ₹${m.cost_total_inr} · cost/rescue ${
            m.cost_per_rescue_inr === null ? 'n/a' : `₹${m.cost_per_rescue_inr}`
          }`,
        );
      }
    } catch {
      /* optional */
    }
  }

  console.log(`\nOffline 300-row benchmark: npm run eval\n`);
  if (passed !== results.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error('\nLIVE EVAL ERROR:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
