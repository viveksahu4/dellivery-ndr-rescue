import fs from 'node:fs';
import path from 'node:path';
import { createClient, type Client, type InValue } from '@libsql/client';
import { getConfig } from './config';

export type Row = Record<string, unknown>;
export type SqlArg = InValue;

declare global {
  // eslint-disable-next-line no-var
  var __dlvDb: { client: Client; url: string; ready: Promise<void> } | undefined;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    awb TEXT NOT NULL,
    ndr_id TEXT,
    brand TEXT,
    reason_code TEXT,
    language TEXT,
    preferred_language TEXT,
    status TEXT,
    stage TEXT,
    outcome_json TEXT,
    rescued INTEGER DEFAULT 0,
    ndr_json TEXT,
    state_json TEXT,
    handoff_reason TEXT,
    handoff_at INTEGER,
    reminder_due_at INTEGER,
    reminder_sent_at INTEGER,
    handoff_due_at INTEGER,
    created_at INTEGER,
    updated_at INTEGER,
    first_response_at INTEGER,
    resolved_at INTEGER,
    inbound_count INTEGER DEFAULT 0,
    outbound_count INTEGER DEFAULT 0,
    llm_tokens_in INTEGER DEFAULT 0,
    llm_tokens_out INTEGER DEFAULT 0,
    eval_mode INTEGER DEFAULT 0,
    channel TEXT DEFAULT 'web',
    tms_key TEXT,
    tms_base_url TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_conv_awb ON conversations(awb)`,
  `CREATE INDEX IF NOT EXISTS idx_conv_status ON conversations(status)`,
  `CREATE INDEX IF NOT EXISTS idx_conv_updated ON conversations(updated_at)`,
  `CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id TEXT NOT NULL,
    role TEXT NOT NULL,
    text TEXT NOT NULL,
    at INTEGER NOT NULL,
    meta_json TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_msg_conv ON messages(conversation_id, id)`,
  `CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id TEXT,
    awb TEXT,
    type TEXT NOT NULL,
    detail TEXT,
    data_json TEXT,
    at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_events_conv ON events(conversation_id, id)`,
  `CREATE INDEX IF NOT EXISTS idx_events_awb ON events(awb, id)`,
  `CREATE TABLE IF NOT EXISTS tms_actions (
    idempotency_key TEXT PRIMARY KEY,
    awb TEXT NOT NULL,
    conversation_id TEXT,
    action TEXT NOT NULL,
    params_json TEXT,
    status TEXT NOT NULL,
    response_json TEXT,
    attempts INTEGER DEFAULT 0,
    last_error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_actions_awb ON tms_actions(awb)`,
  `CREATE TABLE IF NOT EXISTS ndr_feed (
    awb TEXT PRIMARY KEY,
    ndr_id TEXT,
    brand TEXT,
    reason_code TEXT,
    status TEXT,
    raw_status TEXT,
    payload_json TEXT,
    attempted_at TEXT,
    ingested_at INTEGER,
    conversation_id TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_feed_status ON ndr_feed(status)`,
  `CREATE TABLE IF NOT EXISTS pincode_cache (
    pincode TEXT PRIMARY KEY,
    valid INTEGER,
    serviceable INTEGER,
    checked_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS brand_configs (
    brand TEXT PRIMARY KEY,
    tone TEXT NOT NULL,
    allowed_actions TEXT NOT NULL,
    languages TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS eval_runs (
    id TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    summary_json TEXT NOT NULL,
    report_json TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sync_state (
    key TEXT PRIMARY KEY,
    value TEXT
  )`,
];

const DEFAULT_BRAND_TONES: Array<[string, string]> = [
  ['Wakefit', 'warm'],
  ['Plum', 'friendly'],
  ['boAt', 'playful'],
  ['Sugar Cosmetics', 'friendly'],
  ['Mamaearth', 'warm'],
  ['The Souled Store', 'playful'],
  ['Bombay Shaving Co', 'friendly'],
  ['Lenskart Lite', 'formal'],
  ['Snitch', 'concise'],
  ['Bewakoof', 'friendly'],
];

export const ALL_ACTIONS = ['reattempt', 'address_update', 'prepaid', 'rto'] as const;
export const ALL_LANGUAGES = ['en', 'hi', 'hinglish', 'ta'] as const;

let clientRef: Client | null = null;
let readyRef: Promise<void> | null = null;

function makeClient(): Client {
  const cfg = getConfig();
  if (cfg.dbUrl.startsWith('file:')) {
    const filePath = cfg.dbUrl.slice('file:'.length);
    const dir = path.dirname(filePath);
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {
      /* /tmp always exists; read-only fs falls through to libsql error */
    }
  }
  return createClient({ url: cfg.dbUrl, authToken: cfg.dbAuthToken });
}

export async function initDb(): Promise<Client> {
  if (globalThis.__dlvDb) {
    const g = globalThis.__dlvDb;
    const cfg = getConfig();
    // Re-init if the target DB changed (tests switch DB files in-process).
    if (g.url === cfg.dbUrl) {
      await g.ready;
      clientRef = g.client;
      readyRef = g.ready;
      return g.client;
    }
  }
  const client = makeClient();
  clientRef = client;
  const ready = (async () => {
    for (const stmt of SCHEMA) await client.execute(stmt);
    const now = Date.now();
    for (const [brand, tone] of DEFAULT_BRAND_TONES) {
      await client.execute({
        sql: `INSERT OR IGNORE INTO brand_configs (brand, tone, allowed_actions, languages, updated_at) VALUES (?, ?, ?, ?, ?)`,
        args: [brand, tone, JSON.stringify(ALL_ACTIONS), JSON.stringify(ALL_LANGUAGES), now],
      });
    }
  })();
  readyRef = ready;
  globalThis.__dlvDb = { client, url: getConfig().dbUrl, ready };
  await ready;
  return client;
}

async function db(): Promise<Client> {
  if (clientRef && readyRef) {
    await readyRef;
    return clientRef;
  }
  return initDb();
}

export function rowToObject<T = Row>(row: ArrayLike<unknown> & { length: number }, columns: string[]): T {
  const out: Record<string, unknown> = {};
  for (let i = 0; i < columns.length; i++) out[columns[i]] = row[i];
  return out as T;
}

export async function all<T = Row>(sql: string, args: SqlArg[] = []): Promise<T[]> {
  const c = await db();
  const res = await c.execute({ sql, args });
  return res.rows.map((r) => rowToObject<T>(r, res.columns));
}

export async function get<T = Row>(sql: string, args: SqlArg[] = []): Promise<T | null> {
  const rows = await all<T>(sql, args);
  return rows[0] ?? null;
}

export async function run(sql: string, args: SqlArg[] = []): Promise<{ rowsAffected: number; lastInsertRowid?: number }> {
  const c = await db();
  const res = await c.execute({ sql, args });
  return {
    rowsAffected: res.rowsAffected,
    lastInsertRowid: res.lastInsertRowid !== undefined ? Number(res.lastInsertRowid) : undefined,
  };
}

export async function batchWrite(statements: Array<{ sql: string; args?: SqlArg[] }>): Promise<void> {
  const c = await db();
  if (statements.length === 0) return;
  await c.batch(
    statements.map((s) => ({ sql: s.sql, args: s.args ?? [] })),
    'write',
  );
}
