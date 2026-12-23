/** TMS NDR feed sync + webhook ingestion (with optional auto-start of chats). */
import { all, get, run } from '../db';
import { getConfig } from '../config';
import { logInfo, logWarn } from '../logger';
import { makeTmsClient, TmsError } from '../tms/client';
import { startConversation } from './conversations';
import type { NdrEvent } from '../types';

export interface SyncResult {
  fetched: number;
  upserted: number;
  auto_started: number;
  pages: number;
  status: 'ok';
  finished_at: number;
}

function normalizeFeedStatus(ndr: NdrEvent): { status: string; raw: string } {
  const raw = String(ndr.status || 'open');
  if (raw === 'open' || raw === 'pending' || raw === 'action_required') return { status: 'open', raw };
  if (raw === 'closed' || raw === 'resolved' || raw === 'complete' || raw === 'completed') {
    return { status: 'closed', raw };
  }
  return { status: raw === 'open' ? 'open' : 'closed', raw };
}

async function upsertFeedRow(ndr: NdrEvent, conversationId: string | null = null): Promise<void> {
  const fs = normalizeFeedStatus(ndr);
  const now = Date.now();
  await run(
    `INSERT INTO ndr_feed (awb, ndr_id, brand, reason_code, status, raw_status, payload_json, attempted_at, ingested_at, conversation_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(awb) DO UPDATE SET
       ndr_id = excluded.ndr_id,
       brand = excluded.brand,
       reason_code = excluded.reason_code,
       status = excluded.status,
       raw_status = excluded.raw_status,
       payload_json = excluded.payload_json,
       attempted_at = excluded.attempted_at,
       ingested_at = excluded.ingested_at,
       conversation_id = COALESCE(ndr_feed.conversation_id, excluded.conversation_id)`,
    [
      String(ndr.awb),
      ndr.ndr_id || null,
      ndr.brand || null,
      ndr.reason_code || null,
      fs.status,
      fs.raw,
      JSON.stringify(ndr),
      ndr.attempted_at || null,
      now,
      conversationId,
    ],
  );
}

async function existingConversationForAwb(awb: string): Promise<string | null> {
  const row = await get<{ id: string }>(
    `SELECT id FROM conversations WHERE awb = ? ORDER BY created_at DESC LIMIT 1`,
    [awb],
  );
  return row?.id || null;
}

async function setSyncState(key: string, value: unknown): Promise<void> {
  await run(
    `INSERT INTO sync_state (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, JSON.stringify(value)],
  );
}

export async function getSyncState(): Promise<Record<string, unknown>> {
  const rows = await all<{ key: string; value: string | null }>(`SELECT key, value FROM sync_state`, []);
  const out: Record<string, unknown> = {};
  for (const r of rows) {
    try {
      out[r.key] = r.value ? JSON.parse(r.value) : null;
    } catch {
      out[r.key] = r.value;
    }
  }
  return out;
}

export async function listFeed(limit = 100): Promise<
  Array<{
    awb: string;
    ndr_id: string | null;
    brand: string | null;
    reason_code: string | null;
    status: string | null;
    raw_status: string | null;
    attempted_at: string | null;
    ingested_at: number | null;
    conversation_id: string | null;
  }>
> {
  const rows = await all<Record<string, unknown>>(
    `SELECT awb, ndr_id, brand, reason_code, status, raw_status, attempted_at, ingested_at, conversation_id
     FROM ndr_feed ORDER BY ingested_at DESC LIMIT ?`,
    [Math.min(500, Math.max(1, limit))],
  );
  return rows.map((r) => ({
    awb: String(r.awb),
    ndr_id: (r.ndr_id as string | null) ?? null,
    brand: (r.brand as string | null) ?? null,
    reason_code: (r.reason_code as string | null) ?? null,
    status: (r.status as string | null) ?? null,
    raw_status: (r.raw_status as string | null) ?? null,
    attempted_at: (r.attempted_at as string | null) ?? null,
    ingested_at: r.ingested_at === null || r.ingested_at === undefined ? null : Number(r.ingested_at),
    conversation_id: (r.conversation_id as string | null) ?? null,
  }));
}

export interface SyncOptions {
  status?: 'open' | 'closed' | 'all';
  maxPages?: number;
  perPage?: number;
  /** Force auto-start on/off; by default uses AUTO_START_LIMIT from env. */
  autoStart?: boolean;
  autoStartLimit?: number;
  tmsApiKey?: string;
  tmsBaseUrl?: string;
}

export async function syncNdrFeed(opts: SyncOptions = {}): Promise<SyncResult> {
  const cfg = getConfig();
  const apiKey = String(opts.tmsApiKey || cfg.tmsApiKey || '').trim();
  if (!apiKey) {
    throw Object.assign(new Error('TMS_API_KEY is not configured on the server'), {
      status: 503,
      code: 'TMS_KEY_MISSING',
    });
  }
  const maxPages = Math.min(50, Math.max(1, opts.maxPages ?? Number(process.env.SYNC_MAX_PAGES || 2)));
  const perPage = Math.min(100, Math.max(1, opts.perPage ?? Number(process.env.SYNC_PER_PAGE || 20)));
  const limit = opts.autoStartLimit ?? cfg.autoStartLimit;
  const autoStartEnabled = opts.autoStart ?? limit > 0;
  const baseUrl = opts.tmsBaseUrl || cfg.tmsBaseUrl;
  const client = makeTmsClient({ apiKey, baseUrl });

  let fetched = 0;
  let upserted = 0;
  let autoStarted = 0;
  let pages = 0;
  const maxAutoStart = opts.autoStartLimit ?? limit;

  for (let page = 1; page <= maxPages; page++) {
    let res: Awaited<ReturnType<typeof client.listNdrPage>>;
    try {
      res = await client.listNdrPage({
        status: opts.status && opts.status !== 'all' ? opts.status : undefined,
        page,
        perPage,
      });
    } catch (err) {
      const code = err instanceof TmsError ? err.code : 'TMS_SYNC_FAILED';
      const status = err instanceof TmsError ? err.status : 502;
      throw Object.assign(
        new Error(`TMS feed sync failed: ${err instanceof Error ? err.message : String(err)}`),
        { status: status === 401 || status === 403 ? status : 502, code },
      );
    }
    pages = page;
    const items = res.data || [];
    fetched += items.length;
    for (const ndr of items) {
      if (!ndr || !ndr.awb) continue;
      const existingConv = await existingConversationForAwb(ndr.awb);
      await upsertFeedRow(ndr, existingConv);
      upserted += 1;
      if (autoStartEnabled && !existingConv && autoStarted < maxAutoStart) {
        try {
          const started = await startConversation({
            awb: ndr.awb,
            ndr,
            channel: 'web',
            tmsApiKey: apiKey,
            tmsBaseUrl: baseUrl,
          });
          autoStarted += 1;
          await upsertFeedRow(ndr, started.conversation.id);
          await run(`UPDATE ndr_feed SET conversation_id = ? WHERE awb = ?`, [started.conversation.id, ndr.awb]);
        } catch (err) {
          logWarn('sync.auto_start_failed', {
            awb: ndr.awb,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }
    if (!res.next_page || items.length === 0) break;
  }

  const finishedAt = Date.now();
  const result: SyncResult = {
    fetched,
    upserted,
    auto_started: autoStarted,
    pages,
    status: 'ok',
    finished_at: finishedAt,
  };
  await setSyncState('last_sync', result);
  await run(
    `INSERT INTO events (conversation_id, awb, type, detail, data_json, at) VALUES (NULL, NULL, 'sync.completed', ?, ?, ?)`,
    [
      `TMS feed sync: ${fetched} fetched, ${upserted} upserted, ${autoStarted} conversations started`,
      JSON.stringify(result),
      finishedAt,
    ],
  );
  logInfo('sync.completed', { fetched, upserted, auto_started: autoStarted, pages });
  return result;
}

/* --------------------------------- Webhook -------------------------------- */

const AWB_KEYS = ['awb', 'awb_number', 'awb_no', 'waybill', 'waybill_number', 'tracking_number', 'tracking_id'];

export function extractAwbFromWebhook(payload: unknown): string | null {
  const seen = new Set<unknown>();
  let fallback: string | null = null;
  const walk = (node: unknown, depth: number): string | null => {
    if (!node || depth > 5) return null;
    if (typeof node === 'string') {
      // A raw body string like "awb=DLV..." or a bare AWB.
      const m = node.match(/(?:^|[?&])(?:awb|awb_number|waybill)=([A-Za-z0-9_-]{4,})/);
      if (m) return m[1];
      if (/^[A-Z]{2,}[A-Z0-9_-]{4,}$/.test(node.trim())) return node.trim();
      return null;
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        const found = walk(item, depth + 1);
        if (found) return found;
      }
      return null;
    }
    if (typeof node === 'object') {
      if (seen.has(node)) return null;
      seen.add(node);
      const obj = node as Record<string, unknown>;
      for (const key of AWB_KEYS) {
        const v = obj[key];
        if (typeof v === 'number') fallback = fallback || String(v);
        if (typeof v === 'string' && v.trim()) return v.trim();
      }
      for (const key of Object.keys(obj)) {
        if (['awb', ...AWB_KEYS].includes(key)) continue;
        const found = walk(obj[key], depth + 1);
        if (found) return found;
      }
    }
    return null;
  };
  return walk(payload, 0) || fallback;
}

function extractObject(payload: unknown, keys: string[]): Record<string, unknown> | null {
  let current: unknown = payload;
  for (let i = 0; i < 5; i++) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) return null;
    const obj = current as Record<string, unknown>;
    let next: unknown = undefined;
    for (const k of keys) {
      if (obj[k] !== undefined) {
        next = obj[k];
        break;
      }
    }
    if (next === undefined) return obj;
    if (Array.isArray(next)) next = next[0];
    current = next;
  }
  return current && typeof current === 'object' ? (current as Record<string, unknown>) : null;
}

export interface WebhookResult {
  ok: true;
  awb: string | null;
  ndr_id: string | null;
  started: boolean;
  conversation_id: string | null;
  note?: string;
}

export async function handleTmsWebhook(payload: unknown): Promise<WebhookResult> {
  const cfg = getConfig();
  const awb = extractAwbFromWebhook(payload);
  if (!awb) {
    return { ok: true, awb: null, ndr_id: null, started: false, conversation_id: null, note: 'no awb in payload' };
  }
  const flat =
    extractObject(payload, ['data', 'payload', 'body', 'ndr', 'shipment', 'event', 'events']) ||
    (payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {});
  const reasonCode = String(flat.reason_code || flat.reason || flat.ndr_reason || '');
  const ndrId = flat.ndr_id !== undefined ? String(flat.ndr_id) : null;
  const brand = flat.brand !== undefined ? String(flat.brand) : null;
  const rawStatus = String(flat.status || flat.ndr_status || '');
  const eventType = String(
    (payload && typeof payload === 'object' && (payload as Record<string, unknown>).event) ||
      (payload && typeof payload === 'object' && (payload as Record<string, unknown>).type) ||
      'webhook',
  );

  const status = rawStatus
    ? /open|pending|action/i.test(rawStatus)
      ? 'open'
      : 'closed'
    : 'open';
  const now = Date.now();
  await run(
    `INSERT INTO ndr_feed (awb, ndr_id, brand, reason_code, status, raw_status, payload_json, attempted_at, ingested_at, conversation_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
     ON CONFLICT(awb) DO UPDATE SET
       ndr_id = COALESCE(excluded.ndr_id, ndr_feed.ndr_id),
       brand = COALESCE(excluded.brand, ndr_feed.brand),
       reason_code = COALESCE(excluded.reason_code, ndr_feed.reason_code),
       status = excluded.status,
       raw_status = COALESCE(NULLIF(excluded.raw_status, ''), ndr_feed.raw_status),
       payload_json = excluded.payload_json,
       ingested_at = excluded.ingested_at`,
    [
      awb,
      ndrId,
      brand,
      reasonCode || null,
      status,
      rawStatus || 'webhook',
      JSON.stringify(payload),
      null,
      now,
    ],
  );
  await run(
    `INSERT INTO events (conversation_id, awb, type, detail, data_json, at) VALUES (NULL, ?, 'webhook.received', ?, ?, ?)`,
    [awb, `TMS webhook (${eventType}) received for ${awb}`, JSON.stringify({ event: eventType, reason_code: reasonCode || null }), now],
  );

  let conversationId = await existingConversationForAwb(awb);
  let started = false;
  if (!conversationId && cfg.autoStartLimit > 0) {
    const apiKey = cfg.tmsApiKey;
    if (!apiKey) {
      return {
        ok: true,
        awb,
        ndr_id: ndrId,
        started: false,
        conversation_id: null,
        note: 'auto-start skipped: TMS_API_KEY not configured',
      };
    }
    try {
      const client = makeTmsClient({ apiKey, baseUrl: cfg.tmsBaseUrl });
      const ndr =
        reasonCode && ndrId
          ? ({
              ndr_id: ndrId,
              awb,
              brand: brand || 'Dellivery',
              reason_code: reasonCode,
              status: status === 'open' ? 'open' : 'closed',
              customer: undefined,
              address: undefined,
              items: [],
            } as unknown as NdrEvent)
          : await client.getNdrByAwb(awb);
      if (ndr) {
        const res = await startConversation({
          awb,
          ndr: reasonCode && ndrId ? undefined : ndr,
          channel: 'web',
          tmsApiKey: apiKey,
          tmsBaseUrl: cfg.tmsBaseUrl,
        });
        conversationId = res.conversation.id;
        started = true;
        await run(`UPDATE ndr_feed SET conversation_id = ? WHERE awb = ?`, [conversationId, awb]);
        await run(
          `INSERT INTO events (conversation_id, awb, type, detail, data_json, at) VALUES (?, ?, 'sync.auto_started', ?, ?, ?)`,
          [
            conversationId,
            awb,
            'conversation auto-started from TMS webhook',
            JSON.stringify({ source: 'webhook' }),
            Date.now(),
          ],
        );
        logInfo('webhook.auto_started', { awb, conversation_id: conversationId });
      }
    } catch (err) {
      logWarn('webhook.auto_start_failed', {
        awb,
        error: err instanceof Error ? err.message : String(err),
      });
      return {
        ok: true,
        awb,
        ndr_id: ndrId,
        started: false,
        conversation_id: null,
        note: `auto-start failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  return { ok: true, awb, ndr_id: ndrId, started, conversation_id: conversationId };
}
