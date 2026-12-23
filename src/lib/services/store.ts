/** Conversation / message / event persistence helpers. */
import { all, get, run } from '../db';
import { getConfig } from '../config';
import { maskPhone, maskPiiInText, shortName } from '../pii';
import type {
  AgentStateData,
  ChatMessage,
  ConversationRecord,
  ConversationStatus,
  ConversationSummary,
  Language,
  NdrEvent,
  Outcome,
  TimelineEvent,
} from '../types';

export function defaultState(): AgentStateData {
  return { pending: { kind: 'none' } };
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function mapConversationRow(r: Record<string, unknown>, withSecret = false): ConversationRecord {
  const ndr = parseJson<NdrEvent>(r.ndr_json, {
    ndr_id: String(r.ndr_id || ''),
    awb: String(r.awb || ''),
    brand: String(r.brand || ''),
    reason_code: String(r.reason_code || ''),
    customer: { name: 'Customer', phone: '', preferred_language: null },
    address: { line1: '', city: '', pincode: '' },
  });
  const state = parseJson<AgentStateData>(r.state_json, defaultState());
  if (!state.pending) state.pending = { kind: 'none' };
  const conv: ConversationRecord = {
    id: String(r.id),
    awb: String(r.awb),
    ndr_id: String(r.ndr_id || ndr.ndr_id || ''),
    brand: String(r.brand || ndr.brand || ''),
    reason_code: String(r.reason_code || ndr.reason_code || ''),
    language: (String(r.language || 'en') as Language) || 'en',
    preferred_language: (r.preferred_language as Language | null) ?? null,
    status: (String(r.status || 'active') as ConversationStatus) || 'active',
    stage: String(r.stage || 'started'),
    outcome: parseJson<Outcome | null>(r.outcome_json, null),
    rescued: Number(r.rescued || 0) === 1,
    ndr,
    state,
    handoff_reason: (r.handoff_reason as string | null) ?? null,
    handoff_at: r.handoff_at === null || r.handoff_at === undefined ? null : Number(r.handoff_at),
    reminder_due_at: r.reminder_due_at === null || r.reminder_due_at === undefined ? null : Number(r.reminder_due_at),
    reminder_sent_at: r.reminder_sent_at === null || r.reminder_sent_at === undefined ? null : Number(r.reminder_sent_at),
    handoff_due_at: r.handoff_due_at === null || r.handoff_due_at === undefined ? null : Number(r.handoff_due_at),
    created_at: Number(r.created_at),
    updated_at: Number(r.updated_at),
    first_response_at:
      r.first_response_at === null || r.first_response_at === undefined ? null : Number(r.first_response_at),
    resolved_at: r.resolved_at === null || r.resolved_at === undefined ? null : Number(r.resolved_at),
    inbound_count: Number(r.inbound_count || 0),
    outbound_count: Number(r.outbound_count || 0),
    llm_tokens_in: Number(r.llm_tokens_in || 0),
    llm_tokens_out: Number(r.llm_tokens_out || 0),
    eval_mode: Number(r.eval_mode || 0),
    channel: (String(r.channel || 'web') as 'web' | 'eval') || 'web',
  };
  if (withSecret) {
    conv.tms_api_key = r.tms_key ? String(r.tms_key) : '';
    conv.tms_base_url = r.tms_base_url ? String(r.tms_base_url) : '';
  }
  return conv;
}

export async function getConversation(
  id: string,
  opts: { withSecret?: boolean } = {},
): Promise<ConversationRecord | null> {
  const row = await get(`SELECT * FROM conversations WHERE id = ?`, [id]);
  return row ? mapConversationRow(row, Boolean(opts.withSecret)) : null;
}

export async function insertConversation(conv: ConversationRecord): Promise<void> {
  const now = Date.now();
  await run(
    `INSERT INTO conversations (
      id, awb, ndr_id, brand, reason_code, language, preferred_language, status, stage,
      outcome_json, rescued, ndr_json, state_json, handoff_reason, handoff_at,
      reminder_due_at, reminder_sent_at, handoff_due_at, created_at, updated_at,
      first_response_at, resolved_at, inbound_count, outbound_count, llm_tokens_in,
      llm_tokens_out, eval_mode, channel, tms_key, tms_base_url
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      conv.id,
      conv.awb,
      conv.ndr_id,
      conv.brand,
      conv.reason_code,
      conv.language,
      conv.preferred_language,
      conv.status,
      conv.stage,
      conv.outcome ? JSON.stringify(conv.outcome) : null,
      conv.rescued ? 1 : 0,
      JSON.stringify(conv.ndr),
      JSON.stringify(conv.state || defaultState()),
      conv.handoff_reason,
      conv.handoff_at,
      conv.reminder_due_at,
      conv.reminder_sent_at,
      conv.handoff_due_at,
      conv.created_at || now,
      conv.updated_at || now,
      conv.first_response_at,
      conv.resolved_at,
      conv.inbound_count || 0,
      conv.outbound_count || 0,
      conv.llm_tokens_in || 0,
      conv.llm_tokens_out || 0,
      conv.eval_mode ? 1 : 0,
      conv.channel || 'web',
      conv.tms_api_key || '',
      conv.tms_base_url || '',
    ],
  );
}

/** Persist mutable state. The TMS key never leaves the database via this helper. */
export async function saveConversation(conv: ConversationRecord): Promise<void> {
  conv.updated_at = Date.now();
  await run(
    `UPDATE conversations SET
      language = ?, status = ?, stage = ?, outcome_json = ?, rescued = ?, state_json = ?,
      handoff_reason = ?, handoff_at = ?, reminder_due_at = ?, reminder_sent_at = ?,
      handoff_due_at = ?, updated_at = ?, first_response_at = ?, resolved_at = ?,
      inbound_count = ?, outbound_count = ?, llm_tokens_in = ?, llm_tokens_out = ?
     WHERE id = ?`,
    [
      conv.language,
      conv.status,
      conv.stage,
      conv.outcome ? JSON.stringify(conv.outcome) : null,
      conv.rescued ? 1 : 0,
      JSON.stringify(conv.state || defaultState()),
      conv.handoff_reason,
      conv.handoff_at,
      conv.reminder_due_at,
      conv.reminder_sent_at,
      conv.handoff_due_at,
      conv.updated_at,
      conv.first_response_at,
      conv.resolved_at,
      conv.inbound_count,
      conv.outbound_count,
      conv.llm_tokens_in,
      conv.llm_tokens_out,
      conv.id,
    ],
  );
}

export async function appendMessage(
  conversationId: string,
  role: ChatMessage['role'],
  text: string,
  meta?: Record<string, unknown> | null,
  at: number = Date.now(),
): Promise<ChatMessage> {
  const res = await run(
    `INSERT INTO messages (conversation_id, role, text, at, meta_json) VALUES (?, ?, ?, ?, ?)`,
    [conversationId, role, text, at, meta ? JSON.stringify(meta) : null],
  );
  return { id: res.lastInsertRowid, role, text, at, meta: meta || undefined };
}

export async function listMessages(conversationId: string): Promise<ChatMessage[]> {
  const rows = await all(
    `SELECT id, role, text, at, meta_json FROM messages WHERE conversation_id = ? ORDER BY id ASC`,
    [conversationId],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    role: r.role as ChatMessage['role'],
    text: String(r.text),
    at: Number(r.at),
    meta: parseJson<Record<string, unknown> | undefined>(r.meta_json, undefined),
  }));
}

export async function addEvent(e: {
  conversation_id?: string | null;
  awb?: string | null;
  type: string;
  detail?: string | null;
  data?: Record<string, unknown> | null;
  at?: number;
}): Promise<void> {
  try {
    await run(
      `INSERT INTO events (conversation_id, awb, type, detail, data_json, at) VALUES (?, ?, ?, ?, ?, ?)`,
      [
        e.conversation_id ?? null,
        e.awb ?? null,
        e.type,
        e.detail ?? null,
        e.data ? JSON.stringify(e.data) : null,
        e.at ?? Date.now(),
      ],
    );
  } catch {
    /* audit trail failures must never break a customer reply */
  }
}

export async function listEvents(opts: {
  conversationId?: string;
  awb?: string;
  limit?: number;
}): Promise<TimelineEvent[]> {
  const where: string[] = [];
  const args: Array<string | number> = [];
  if (opts.conversationId) {
    where.push(`conversation_id = ?`);
    args.push(opts.conversationId);
  }
  if (opts.awb) {
    where.push(`awb = ?`);
    args.push(opts.awb);
  }
  const limit = Math.min(1000, Math.max(1, opts.limit ?? 300));
  const rows = await all(
    `SELECT id, conversation_id, awb, type, detail, data_json, at FROM events
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`,
    [...args, limit],
  );
  return rows
    .map((r) => ({
      id: Number(r.id),
      conversation_id: (r.conversation_id as string | null) ?? null,
      awb: (r.awb as string | null) ?? null,
      type: String(r.type),
      detail: (r.detail as string | null) ?? undefined,
      data: parseJson<Record<string, unknown> | undefined>(r.data_json, undefined),
      at: Number(r.at),
    }))
    .reverse();
}

export interface ListFilters {
  status?: string;
  reason?: string;
  brand?: string;
  language?: string;
  outcome?: string;
  q?: string;
  sort?: 'recent' | 'created' | 'oldest';
  limit?: number;
  offset?: number;
}

function summaryFrom(conv: ConversationRecord, lastMessage?: ChatMessage | null): ConversationSummary {
  const ndr = conv.ndr;
  const maskedName = shortName(ndr?.customer?.name);
  return {
    id: conv.id,
    awb: conv.awb,
    brand: conv.brand,
    reason_code: conv.reason_code,
    language: conv.language,
    status: conv.status,
    outcome: conv.outcome?.action || 'pending',
    rescued: conv.rescued,
    customer: { name: maskedName, phone: maskPhone(ndr?.customer?.phone) },
    city: ndr?.address?.city || '',
    cod_amount: Number(ndr?.cod_amount || 0),
    created_at: conv.created_at,
    updated_at: conv.updated_at,
    resolved_at: conv.resolved_at,
    last_message: lastMessage ? maskPiiInText(lastMessage.text, ndr).slice(0, 120) : undefined,
    handoff_reason: conv.handoff_reason,
    channel: conv.channel,
  };
}

export async function listConversationSummaries(
  filters: ListFilters = {},
): Promise<{ items: ConversationSummary[]; total: number }> {
  const rows = await all(`SELECT * FROM conversations ORDER BY updated_at DESC`);
  let convs = rows.map((r) => mapConversationRow(r, false));
  const f = filters;
  if (f.status) convs = convs.filter((c) => c.status === f.status);
  if (f.reason) convs = convs.filter((c) => c.reason_code === f.reason);
  if (f.brand) convs = convs.filter((c) => c.brand === f.brand);
  if (f.language) convs = convs.filter((c) => c.language === f.language);
  if (f.outcome) {
    convs = convs.filter((c) => (c.outcome?.action || 'pending') === f.outcome);
  }
  if (f.q) {
    const q = f.q.trim().toLowerCase();
    convs = convs.filter((c) => {
      const name = (c.ndr?.customer?.name || '').toLowerCase();
      const city = (c.ndr?.address?.city || '').toLowerCase();
      return (
        c.awb.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q) ||
        c.brand.toLowerCase().includes(q) ||
        c.reason_code.toLowerCase().includes(q) ||
        name.includes(q) ||
        city.includes(q)
      );
    });
  }
  if (f.sort === 'oldest') convs = convs.slice().reverse();
  const total = convs.length;
  const offset = Math.max(0, f.offset || 0);
  const limit = Math.min(500, Math.max(1, f.limit || 100));
  convs = convs.slice(offset, offset + limit);
  const items: ConversationSummary[] = [];
  for (const c of convs) {
    const last = await get(
      `SELECT id, role, text, at, meta_json FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 1`,
      [c.id],
    );
    const lm: ChatMessage | null = last
      ? {
          id: Number(last.id),
          role: last.role as ChatMessage['role'],
          text: String(last.text),
          at: Number(last.at),
        }
      : null;
    items.push(summaryFrom(c, lm));
  }
  return { items, total };
}

export function estimateConversationCostInr(conv: ConversationRecord): number {
  const cfg = getConfig();
  const messaging = conv.outbound_count * cfg.msgCostInr;
  const llm =
    (conv.llm_tokens_in / 1_000_000) * cfg.llm.inputCostPerMTokUsd * cfg.llm.usdToInr +
    (conv.llm_tokens_out / 1_000_000) * cfg.llm.outputCostPerMTokUsd * cfg.llm.usdToInr;
  return Math.round((messaging + llm) * 100) / 100;
}

/** Public-safe customer payload for the WhatsApp-style web chat page. */
export function publicConversationView(conv: ConversationRecord, messages: ChatMessage[]) {
  return {
    id: conv.id,
    awb: conv.awb,
    brand: conv.brand,
    item: conv.ndr?.items?.[0]?.name || 'your order',
    status: conv.status,
    language: conv.language,
    customer_name: shortName(conv.ndr?.customer?.name),
    messages: messages
      .filter((m) => m.role === 'agent' || m.role === 'customer' || m.role === 'human')
      .map((m) => ({
        id: m.id,
        role: m.role === 'human' ? 'agent' : m.role,
        text: m.text,
        at: m.at,
        meta: m.meta || undefined,
      })),
  };
}
