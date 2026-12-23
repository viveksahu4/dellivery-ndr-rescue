/**
 * Conversation orchestrator: starts WhatsApp-style conversations from a TMS
 * NDR, runs the deterministic multilingual rescue state machine, performs
 * confirmed + idempotent TMS write-backs, schedules one reminder and hands
 * silent conversations to ops.
 */
import crypto from 'node:crypto';
import { getConfig } from '../config';
import { all, get, run } from '../db';
import { logError, logInfo } from '../logger';
import { getBrandConfig } from '../brandConfig';
import { performTmsAction, type ActionParams, type TmsActionName } from '../tms/actions';
import { makeTmsClient, TmsError, type PincodeInfo } from '../tms/client';
import * as T from '../agent/templates';
import { extractAddress } from '../agent/address-nlu';
import { extractDate, extractSlot, mentionsRelativeDays, type Slot } from '../agent/dates-nlu';
import {
  detectNo,
  detectPayment,
  detectPromiseRequest,
  detectRefusal,
  detectSafety,
  detectYes,
  isGreeting,
  isOffTopic,
  isThanks,
} from '../agent/intents';
import {
  detectLanguage,
  enforceLanguage,
  foldText,
  inferLanguageFromCity,
  normalizePreferredLanguage,
  replyLanguage,
} from '../agent/lang';
import { diffDays, nearestAllowedDate, todayIso, weekdayOfIso } from '../dates';
import { maskName, maskPhone, maskPincode, shortName } from '../pii';
import {
  addEvent,
  appendMessage,
  defaultState,
  estimateConversationCostInr,
  getConversation,
  insertConversation,
  listEvents,
  listMessages,
  saveConversation,
} from './store';
import type {
  ChatMessage,
  CollectedAddress,
  ConversationRecord,
  ConversationStatus,
  Language,
  NdrEvent,
  Outcome,
  OutcomeAction,
  PendingState,
  TmsWriteResult,
} from '../types';

/* --------------------------------- Errors --------------------------------- */

export class ServiceError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ServiceError';
    this.status = status;
    this.code = code;
  }
}

export interface HandleResult {
  conversation_id: string;
  status: ConversationStatus;
  language: Language;
  outcome: Outcome | null;
  new_messages: ChatMessage[];
}

/* --------------------------- Locks & background --------------------------- */

declare global {
  // eslint-disable-next-line no-var
  var __dlvConvLocks: Map<string, Promise<void>> | undefined;
  // eslint-disable-next-line no-var
  var __dlvBg:
    | {
        started: boolean;
        interval?: ReturnType<typeof setInterval>;
        timers: Map<string, Array<ReturnType<typeof setTimeout>>>;
      }
    | undefined;
}

function locks(): Map<string, Promise<void>> {
  if (!globalThis.__dlvConvLocks) globalThis.__dlvConvLocks = new Map();
  return globalThis.__dlvConvLocks;
}

export async function withConversationLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const map = locks();
  const prev = map.get(key) || Promise.resolve();
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = prev.then(() => hold);
  map.set(key, tail);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (map.get(key) === tail) map.delete(key);
  }
}

function bg() {
  if (!globalThis.__dlvBg) globalThis.__dlvBg = { started: false, timers: new Map() };
  return globalThis.__dlvBg;
}

function ensureBackground(): void {
  const b = bg();
  if (b.started) return;
  b.started = true;
  b.interval = setInterval(() => {
    processDueReminders().catch((err) => logError('reminder.sweep.failed', { error: String(err) }));
  }, 3000);
  b.interval.unref?.();
}

function clearConversationTimers(convId: string): void {
  const b = bg();
  const arr = b.timers.get(convId);
  if (arr) {
    for (const t of arr) clearTimeout(t);
    b.timers.delete(convId);
  }
}

function scheduleForConversation(
  conv: Pick<ConversationRecord, 'id' | 'status' | 'reminder_due_at' | 'reminder_sent_at' | 'handoff_due_at'>,
): void {
  ensureBackground();
  clearConversationTimers(conv.id);
  if (conv.status !== 'active') return;
  const now = Date.now();
  const due: number[] = [];
  if (conv.reminder_due_at && !conv.reminder_sent_at) due.push(conv.reminder_due_at);
  if (conv.handoff_due_at && conv.reminder_sent_at) due.push(conv.handoff_due_at);
  const arr: Array<ReturnType<typeof setTimeout>> = [];
  for (const at of due) {
    const wait = Math.min(2_000_000_000, Math.max(0, at - now) + 75);
    const t = setTimeout(() => {
      processDueReminders().catch((err) => logError('reminder.timer.failed', { error: String(err) }));
    }, wait);
    t.unref?.();
    arr.push(t);
  }
  if (arr.length) bg().timers.set(conv.id, arr);
}

/* --------------------------------- Helpers -------------------------------- */

interface BufferedEvent {
  type: string;
  detail?: string;
  data?: Record<string, unknown>;
}

function safeBaseUrl(input: string | undefined | null, fallback: string): string {
  const raw = String(input || '').trim();
  if (!raw) return fallback;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return fallback;
    return raw.replace(/\/+$/, '');
  } catch {
    return fallback;
  }
}

function formatInr(amount: number | undefined | null): string {
  const n = Number(amount || 0);
  if (!Number.isFinite(n) || n <= 0) return '₹0';
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

function fallbackName(raw: string | undefined | null, lang: Language): string {
  const n = shortName(raw);
  if (n) return n;
  if (lang === 'hi') return 'जी';
  if (lang === 'ta') return 'வாடிக்கையாளரே';
  return 'there';
}

function normalizeNdr(ndr: NdrEvent, awb: string): NdrEvent {
  return {
    ...ndr,
    awb: String(ndr.awb || awb),
    ndr_id: String(ndr.ndr_id || ''),
    brand: String(ndr.brand || ''),
    reason_code: String(ndr.reason_code || ''),
    customer: {
      name: String(ndr.customer?.name || ''),
      phone: String(ndr.customer?.phone || ''),
      preferred_language: ndr.customer?.preferred_language ?? null,
    },
    address: {
      line1: String(ndr.address?.line1 || ''),
      landmark: ndr.address?.landmark ?? null,
      city: String(ndr.address?.city || ''),
      pincode: String(ndr.address?.pincode || ''),
    },
    items: Array.isArray(ndr.items) ? ndr.items : [],
  };
}

function mapTmsStartError(err: unknown): ServiceError {
  if (err instanceof ServiceError) return err;
  if (err instanceof TmsError) {
    if (err.status === 404) return new ServiceError(404, 'NDR_NOT_FOUND', 'No open NDR found for this AWB in TMS');
    if (err.status === 401 || err.status === 403)
      return new ServiceError(err.status, err.code || 'TMS_UNAUTHORIZED', 'TMS rejected the API key');
    return new ServiceError(502, err.code || 'TMS_UNAVAILABLE', `TMS read failed: ${err.message}`);
  }
  return new ServiceError(502, 'TMS_UNAVAILABLE', `TMS read failed: ${err instanceof Error ? err.message : String(err)}`);
}

/* ------------------------------ Start a chat ------------------------------ */

export interface StartConversationInput {
  awb: string;
  tmsApiKey?: string;
  tmsBaseUrl?: string;
  ndr?: NdrEvent | null;
  language?: string | null;
  channel?: 'web' | 'eval';
  nowMs?: number;
}

export async function startConversation(
  input: StartConversationInput,
): Promise<{ conversation: ConversationRecord; opening: ChatMessage }> {
  const cfg = getConfig();
  const nowMs = input.nowMs ?? Date.now();
  const awb = String(input.awb || '').trim();
  if (!awb) throw new ServiceError(400, 'AWB_REQUIRED', 'awb is required');
  const channel: 'web' | 'eval' = input.channel === 'eval' ? 'eval' : 'web';
  const apiKey = String(input.tmsApiKey || '').trim() || cfg.tmsApiKey;
  if (!apiKey) throw new ServiceError(400, 'TMS_API_KEY_REQUIRED', 'A tms_api_key or TMS_API_KEY env is required');
  const baseUrl = safeBaseUrl(input.tmsBaseUrl, cfg.tmsBaseUrl);
  const tmsBuf: BufferedEvent[] = [];
  const client = makeTmsClient({
    apiKey,
    baseUrl,
    onEvent: (e) => {
      tmsBuf.push(e);
    },
  });

  let ndr: NdrEvent | null = input.ndr ? normalizeNdr(input.ndr, awb) : null;
  if (!ndr) {
    try {
      const fetched = await client.getNdrByAwb(awb);
      if (fetched) ndr = normalizeNdr(fetched, awb);
    } catch (err) {
      throw mapTmsStartError(err);
    }
    if (!ndr) throw new ServiceError(404, 'NDR_NOT_FOUND', `No NDR found in TMS for AWB ${awb}`);
  }

  const brand = String(ndr.brand || 'Dellivery');
  const brandCfg = await getBrandConfig(brand);
  const preferred = normalizePreferredLanguage(ndr.customer?.preferred_language || null);
  const explicit = input.language ? normalizePreferredLanguage(input.language) : null;
  let lang: Language = explicit || preferred || inferLanguageFromCity(ndr.address?.city) || 'en';
  if (input.language && !explicit) {
    const det = detectLanguage(input.language);
    if (det.lang) lang = det.lang;
  }
  lang = enforceLanguage(lang, brandCfg.languages);

  const convId = `conv_${crypto.randomBytes(8).toString('hex')}`;
  const openingText = T.renderOpening(lang, {
    name: fallbackName(ndr.customer?.name, lang),
    brand,
    item: ndr.items?.[0]?.name || 'your order',
    amount: formatInr(ndr.cod_amount),
    reason: conv_reason(ndr),
    tone: brandCfg.tone,
  });
  const reminderDelay = channel === 'eval' ? cfg.evalReminderDelayMs : cfg.reminderDelayMs;

  const conv: ConversationRecord = {
    id: convId,
    awb,
    ndr_id: String(ndr.ndr_id || ''),
    brand,
    reason_code: String(ndr.reason_code || ''),
    language: lang,
    preferred_language: preferred,
    status: 'active',
    stage: 'awaiting_customer',
    outcome: null,
    rescued: false,
    ndr,
    state: { ...defaultState(), last_offer: String(ndr.reason_code || '') },
    handoff_reason: null,
    handoff_at: null,
    reminder_due_at: nowMs + reminderDelay,
    reminder_sent_at: null,
    handoff_due_at: null,
    created_at: nowMs,
    updated_at: nowMs,
    first_response_at: nowMs,
    resolved_at: null,
    inbound_count: 0,
    outbound_count: 1,
    llm_tokens_in: 0,
    llm_tokens_out: 0,
    eval_mode: channel === 'eval' ? 1 : 0,
    channel,
    tms_api_key: apiKey,
    tms_base_url: baseUrl,
  };

  await insertConversation(conv);
  const opening = await appendMessage(
    convId,
    'agent',
    openingText,
    { kind: 'opening', language: lang, reason: conv.reason_code },
    nowMs,
  );
  for (const e of tmsBuf) {
    await addEvent({ conversation_id: convId, awb, type: e.type, detail: e.detail, data: e.data, at: nowMs });
  }
  await addEvent({
    conversation_id: convId,
    awb,
    type: 'ndr.received',
    detail: `NDR fetched from TMS (${conv.reason_code})`,
    data: { reason_code: conv.reason_code, brand, language: lang },
    at: nowMs,
  });
  await addEvent({
    conversation_id: convId,
    awb,
    type: 'conversation.started',
    detail: 'conversation started',
    data: { channel, eval_mode: conv.eval_mode, reminder_delay_ms: reminderDelay },
    at: nowMs,
  });
  await addEvent({
    conversation_id: convId,
    awb,
    type: 'message.sent',
    detail: 'agent reply (opening)',
    data: { kind: 'opening', language: lang },
    at: nowMs,
  });
  await addEvent({
    conversation_id: convId,
    awb,
    type: 'reminder.scheduled',
    detail: 'one reminder will be sent if the customer does not reply',
    data: { due_at: conv.reminder_due_at },
    at: nowMs,
  });
  logInfo('conversation.started', {
    conversation_id: convId,
    awb,
    brand,
    reason: conv.reason_code,
    language: lang,
    channel,
  });
  scheduleForConversation(conv);
  return { conversation: conv, opening };
}

function conv_reason(ndr: NdrEvent): string {
  return String(ndr.reason_code || '');
}

/* --------------------------- Handle one turn ------------------------------ */

export interface HandleCustomerOptions {
  nowMs?: number;
}

export async function handleCustomerMessage(
  convId: string,
  text: string,
  opts: HandleCustomerOptions = {},
): Promise<HandleResult> {
  return withConversationLock(convId, async () => {
    const cfg = getConfig();
    const nowMs = opts.nowMs ?? Date.now();
    const conv = await getConversation(convId, { withSecret: true });
    if (!conv) throw new ServiceError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found');
    const cleanText = String(text ?? '').trim();
    if (!cleanText) throw new ServiceError(400, 'EMPTY_MESSAGE', 'Message text is required');
    if (conv.inbound_count >= 100) {
      throw new ServiceError(429, 'CONVERSATION_LIMIT', 'This conversation has reached its message limit');
    }

    await appendMessage(conv.id, 'customer', cleanText, null, nowMs);
    conv.inbound_count += 1;
    await addEvent({
      conversation_id: conv.id,
      awb: conv.awb,
      type: 'message.received',
      detail: 'customer message received',
      data: { chars: cleanText.length, language_signal: detectLanguage(cleanText).signal },
      at: nowMs,
    });

    // A customer reply cancels any pending reminder / handoff timer.
    clearConversationTimers(conv.id);
    if (conv.reminder_due_at !== null || conv.handoff_due_at !== null) {
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: 'reminder.cancelled',
        detail: 'customer replied; reminder/handoff timer cancelled',
        at: nowMs,
      });
      conv.reminder_due_at = null;
      conv.handoff_due_at = null;
    }

    const brandCfg = await getBrandConfig(conv.brand);
    const out: ChatMessage[] = [];
    const lang = (): Language => conv.language;

    const say = async (body: string, meta?: Record<string, unknown>): Promise<ChatMessage> => {
      const m = await appendMessage(conv.id, 'agent', body, meta || null, nowMs);
      conv.outbound_count += 1;
      out.push(m);
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: 'message.sent',
        detail: `agent reply (${String((meta?.kind as string) || 'reply')})`,
        data: { kind: meta?.kind, language: conv.language },
        at: nowMs,
      });
      return m;
    };

    const tmsBuf: BufferedEvent[] = [];
    const client = makeTmsClient({
      apiKey: conv.tms_api_key || cfg.tmsApiKey,
      baseUrl: conv.tms_base_url || cfg.tmsBaseUrl,
      onEvent: (e) => {
        tmsBuf.push(e);
      },
    });

    const flushTmsEvents = async (): Promise<void> => {
      while (tmsBuf.length) {
        const e = tmsBuf.shift()!;
        await addEvent({
          conversation_id: conv.id,
          awb: conv.awb,
          type: e.type,
          detail: e.detail,
          data: e.data,
          at: Date.now(),
        });
      }
    };

    const runAction = async (action: TmsActionName, params: ActionParams): Promise<TmsWriteResult> => {
      let res: TmsWriteResult;
      try {
        res = await performTmsAction({ client, awb: conv.awb, conversationId: conv.id }, action, params);
      } catch (err) {
        res = {
          ok: false,
          action,
          idempotency_key: '',
          error: { code: 'WRITE_FAILED', message: err instanceof Error ? err.message : String(err) },
        };
      }
      await flushTmsEvents();
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: res.ok ? 'tms.action.succeeded' : 'tms.action.failed',
        detail: res.ok
          ? `${action} ${
              res.skipped
                ? 'already in desired state; duplicate write skipped'
                : res.reconciled
                  ? 'confirmed via TMS reconciliation'
                  : 'written to TMS'
            }`
          : `${action} failed: ${res.error?.code || 'unknown error'}`,
        data: {
          action,
          ok: res.ok,
          skipped: Boolean(res.skipped),
          reconciled: Boolean(res.reconciled),
          code: res.error?.code,
          idempotency_key: res.idempotency_key,
        },
        at: Date.now(),
      });
      return res;
    };

    const stopAutomation = (): void => {
      conv.reminder_due_at = null;
      conv.handoff_due_at = null;
      clearConversationTimers(conv.id);
    };

    const clearHandoff = (): void => {
      conv.handoff_reason = null;
      conv.handoff_at = null;
      stopAutomation();
    };

    const can = (action: string): boolean => brandCfg.allowed_actions.includes(action);

    const altLabels = (exclude: string): string[] => {
      const list = brandCfg.allowed_actions.filter((a) => a !== exclude).map((a) => T.actionLabel(lang(), a));
      return list.length ? list : [T.actionLabel(lang(), 'support')];
    };

    const notAllowed = async (action: string): Promise<void> => {
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: 'brand.action_not_allowed',
        detail: `${action} is disabled for brand ${conv.brand}`,
        data: { action, brand: conv.brand },
      });
      await say(T.msgActionNotAllowed(lang(), altLabels(action)), { kind: 'action_not_allowed', action });
      conv.state.pending = { kind: 'none' };
    };

    const failToOps = async (action: OutcomeAction, res: TmsWriteResult, keepPending = true): Promise<void> => {
      const code = res.error?.code || 'WRITE_FAILED';
      conv.outcome = {
        action,
        status: 'failed',
        tms_write: {
          ok: false,
          idempotency_key: res.idempotency_key,
          error: { code, message: res.error?.message || 'write failed' },
        },
      };
      conv.rescued = false;
      conv.status = 'write_failed';
      conv.stage = 'write_failed';
      conv.handoff_reason = `tms_write_failed:${code}`;
      conv.handoff_at = nowMs;
      conv.resolved_at = null;
      stopAutomation();
      if (!keepPending) conv.state.pending = { kind: 'none' };
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: 'handoff.write_failed',
        detail: `write failed (${code}); ops follow-up needed`,
        data: { action, code },
      });
      await say(T.msgWriteFailed(lang(), conv.brand, conv.awb), { kind: 'write_failed', action });
    };

    const executeOptOut = async (): Promise<void> => {
      const res = await runAction('opt_out', {});
      conv.outcome = {
        action: 'opt_out',
        status: res.ok ? 'confirmed' : 'failed',
        tms_write: {
          ok: res.ok,
          idempotency_key: res.idempotency_key,
          reconciled: Boolean(res.reconciled),
          error: res.ok ? undefined : { code: res.error?.code || 'WRITE_FAILED', message: res.error?.message || 'write failed' },
        },
      };
      conv.rescued = false;
      conv.status = 'closed_optout';
      conv.stage = 'closed_optout';
      conv.resolved_at = res.ok ? nowMs : null;
      conv.state.pending = { kind: 'none' };
      conv.reminder_due_at = null;
      conv.handoff_due_at = null;
      clearConversationTimers(conv.id);
      if (!res.ok) {
        await addEvent({
          conversation_id: conv.id,
          awb: conv.awb,
          type: 'ops.followup_needed',
          detail: 'STOP opt-out could not be written to TMS; customer is suppressed locally',
          data: { action: 'opt_out', code: res.error?.code },
        });
      }
      await say(T.msgOptOutDone(lang()), { kind: 'opt_out_done' });
    };

    const executeRto = async (): Promise<void> => {
      const res = await runAction('rto', { reason: 'Customer confirmed return request via chat' });
      if (res.ok) {
        clearHandoff();
        conv.outcome = {
          action: 'rto',
          status: 'confirmed',
          tms_write: { ok: true, idempotency_key: res.idempotency_key, reconciled: Boolean(res.reconciled) },
        };
        conv.rescued = false;
        conv.status = 'closed_rto';
        conv.stage = 'closed_rto';
        conv.resolved_at = nowMs;
        conv.state.pending = { kind: 'none' };
        await say(T.msgRtoDone(lang(), conv.brand), { kind: 'rto_done' });
        return;
      }
      await failToOps('rto', res, true);
    };

    const executePrepaid = async (): Promise<void> => {
      const res = await runAction('prepaid', {});
      if (res.ok) {
        const resp = (res.response || {}) as Record<string, unknown>;
        let link: string | null =
          (typeof resp.payment_link === 'string' && resp.payment_link) ||
          (typeof resp.paymentLink === 'string' && resp.paymentLink) ||
          null;
        if (!link) {
          try {
            const shipment = (await client.getShipment(conv.awb)) as unknown as Record<string, unknown>;
            await flushTmsEvents();
            if (typeof shipment.payment_link === 'string') link = shipment.payment_link;
          } catch {
            await flushTmsEvents();
          }
        }
        clearHandoff();
        conv.outcome = {
          action: 'prepaid',
          status: 'confirmed',
          detail: { payment_link_shared: Boolean(link) },
          tms_write: { ok: true, idempotency_key: res.idempotency_key, reconciled: Boolean(res.reconciled) },
        };
        // Keep the ops shipment panel in sync with the state we just wrote.
        if (conv.ndr) conv.ndr = { ...conv.ndr, payment_mode: 'PREPAID', cod_amount: 0 };
        conv.rescued = true;
        conv.status = 'closed_resolved';
        conv.stage = 'closed_resolved';
        conv.resolved_at = nowMs;
        conv.state.pending = { kind: 'none' };
        await say(T.msgPrepaidDone(lang(), conv.brand, link), { kind: 'prepaid_done', link_shared: Boolean(link) });
        return;
      }
      await failToOps('prepaid', res, true);
    };

    const executeReattempt = async (dateIso: string, slot: Slot): Promise<void> => {
      const res = await runAction('reattempt', {
        date: dateIso,
        slot,
        note: 'Scheduled via NDR Rescue chat',
      });
      if (res.ok) {
        clearHandoff();
        conv.outcome = {
          action: 'reattempt',
          status: 'confirmed',
          detail: { date: dateIso, slot },
          tms_write: { ok: true, idempotency_key: res.idempotency_key, reconciled: Boolean(res.reconciled) },
        };
        conv.rescued = true;
        conv.status = 'closed_resolved';
        conv.stage = 'closed_resolved';
        conv.resolved_at = nowMs;
        conv.state.pending = { kind: 'none' };
        await say(T.msgReattemptDone(lang(), conv.brand, dateIso, slot), {
          kind: 'reattempt_done',
          date: dateIso,
          slot,
        });
        return;
      }
      const code = res.error?.code || 'WRITE_FAILED';
      if (code === 'BAD_DATE' || code === 'BAD_SLOT') {
        // The TMS rejected the slot between confirmation and write: no write happened.
        conv.outcome = null;
        conv.status = 'active';
        conv.rescued = false;
        conv.resolved_at = null;
        if (code === 'BAD_DATE') {
          const kind = outOfWindowKind(dateIso) || 'past';
          const alt = nearestAllowedDate(dateIso, nowMs);
          conv.state.pending = { kind: 'reattempt_confirm', date: alt, slot };
          conv.stage = 'reattempt_confirm';
          await say(T.msgDateOutOfWindow(lang(), kind, alt, slot), {
            kind: 'date_out_of_window',
            proposed_date: alt,
            slot,
            after_tms_reject: true,
          });
        } else {
          conv.state.pending = { kind: 'reattempt_need', date: dateIso };
          conv.stage = 'reattempt_need';
          await say(T.msgAskSlot(lang(), dateIso), { kind: 'ask_slot', after_tms_reject: true });
        }
        return;
      }
      await failToOps('reattempt', res, true);
    };

    const executeAddressUpdate = async (addr: CollectedAddress): Promise<void> => {
      const params = {
        line1: (addr.line1 || '').trim(),
        landmark: (addr.landmark || '').trim(),
        city: (addr.city || conv.ndr?.address?.city || '').trim(),
        pincode: (addr.pincode || '').trim(),
      };
      const res = await runAction('address_update', params);
      if (res.ok) {
        clearHandoff();
        conv.outcome = {
          action: 'address_update',
          status: 'confirmed',
          detail: { pincode_masked: maskPincode(params.pincode) },
          tms_write: { ok: true, idempotency_key: res.idempotency_key, reconciled: Boolean(res.reconciled) },
        };
        // Keep the ops shipment panel in sync with the address we just wrote.
        if (conv.ndr) {
          conv.ndr = {
            ...conv.ndr,
            address: { line1: params.line1, landmark: params.landmark, city: params.city, pincode: params.pincode },
          };
        }
        conv.rescued = true;
        conv.status = 'closed_resolved';
        conv.stage = 'closed_resolved';
        conv.resolved_at = nowMs;
        conv.state.pending = { kind: 'none' };
        await say(T.msgAddressDone(lang(), params), { kind: 'address_done' });
        return;
      }
      const code = res.error?.code || 'WRITE_FAILED';
      if (code === 'NOT_SERVICEABLE' || code === 'BAD_PINCODE' || code === 'BAD_ADDRESS') {
        if (code === 'NOT_SERVICEABLE') client.invalidatePincode(params.pincode);
        const base: CollectedAddress = {
          line1: params.line1,
          landmark: params.landmark,
          city: params.city,
          pincode: code === 'NOT_SERVICEABLE' || code === 'BAD_PINCODE' ? undefined : params.pincode,
        };
        conv.state.pending = { kind: 'address_need', address: base };
        conv.status = 'active';
        conv.stage = 'address_need';
        conv.outcome = null;
        conv.rescued = false;
        conv.resolved_at = null;
        if (code === 'NOT_SERVICEABLE') {
          await say(T.msgPincodeUnserviceable(lang(), params.pincode), { kind: 'address_rejected', code });
        } else if (code === 'BAD_PINCODE') {
          await say(T.msgPincodeInvalid(lang(), params.pincode), { kind: 'address_rejected', code });
        } else {
          await say(T.msgAddressChangeWhat(lang()), { kind: 'address_rejected', code });
        }
        return;
      }
      await failToOps('address_update', res, true);
    };

    type AddrEx = ReturnType<typeof extractAddress>;
    type DateCand = ReturnType<typeof extractDate>;

    const mergeAddressInput = (base: CollectedAddress, ex: AddrEx): CollectedAddress => {
      const merged: CollectedAddress = { ...base };
      const newLine = (ex.line1 || '').trim();
      const cur = (merged.line1 || '').trim();
      if (newLine) {
        const newHasNum = /\d/.test(newLine);
        if (!cur) {
          if (newLine.length >= 3) merged.line1 = newLine;
        } else if (newHasNum && !/\d/.test(cur)) {
          // Existing line has the street but no house number: prepend the new piece.
          merged.line1 = `${newLine}, ${cur}`;
        } else if (newHasNum) {
          if (newLine.includes(',') || newLine.length >= cur.length * 0.6) merged.line1 = newLine;
          else merged.line1 = cur.replace(/^[^,]+/, newLine);
        } else if (!/\d/.test(cur) && newLine.length > cur.length) {
          merged.line1 = newLine;
        }
      }
      if (ex.landmark) merged.landmark = ex.landmark;
      if (ex.pincode) merged.pincode = ex.pincode;
      merged.city = merged.city || conv.ndr?.address?.city || '';
      return merged;
    };

    const processAddress = async (merged: CollectedAddress): Promise<void> => {
      const city = (merged.city || conv.ndr?.address?.city || '').trim();
      const line1 = (merged.line1 || '').replace(/\s+/g, ' ').trim();
      const landmark = (merged.landmark || '').replace(/\s+/g, ' ').trim();
      const pin = (merged.pincode || '').replace(/\D/g, '');
      const base: CollectedAddress = {
        line1: line1 || undefined,
        landmark: landmark || undefined,
        pincode: pin || undefined,
        city,
      };
      const missing: T.AddressMissing[] = [];
      const houseOk = Boolean(line1 && line1.length >= 4 && /\d/.test(line1));
      if (!houseOk) missing.push('house');
      if (!landmark || landmark.length < 2) missing.push('landmark');
      if (!pin) missing.push('pincode');

      if (pin) {
        if (!/^\d{6}$/.test(pin)) {
          conv.state.pending = { kind: 'address_need', address: base };
          conv.stage = 'address_need';
          await say(T.msgPincodeInvalid(lang(), pin), { kind: 'pincode_invalid' });
          return;
        }
        let info: PincodeInfo | null = null;
        try {
          info = await client.checkPincode(pin);
        } catch {
          await flushTmsEvents();
          conv.state.pending = { kind: 'address_need', address: base };
          conv.stage = 'address_need';
          await say(T.msgPincodeCheckFailed(lang(), pin), { kind: 'pincode_check_failed' });
          return;
        }
        await flushTmsEvents();
        if (!info.valid) {
          conv.state.pending = { kind: 'address_need', address: base };
          conv.stage = 'address_need';
          await say(T.msgPincodeInvalid(lang(), pin), { kind: 'pincode_invalid' });
          return;
        }
        if (!info.serviceable) {
          conv.state.pending = { kind: 'address_need', address: base };
          conv.stage = 'address_need';
          await say(T.msgPincodeUnserviceable(lang(), pin), { kind: 'pincode_unserviceable' });
          return;
        }
      }

      if (missing.length) {
        conv.state.pending = { kind: 'address_need', address: base };
        conv.stage = 'address_need';
        await say(T.msgAddressMissing(lang(), missing), { kind: 'address_missing', missing });
        return;
      }

      const addr = { line1, landmark, city, pincode: pin };
      conv.state.pending = { kind: 'address_confirm', address: addr };
      conv.stage = 'address_confirm';
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: 'address.collected',
        detail: 'address details validated; waiting for customer confirmation',
        data: { pincode_masked: maskPincode(pin), has_landmark: true },
        at: Date.now(),
      });
      await say(T.msgAddressConfirm(lang(), addr), { kind: 'address_confirm' });
    };

    const proposeSchedule = async (
      dateIso: string,
      slot: Slot | undefined,
      slotAmbiguous: boolean,
    ): Promise<void> => {
      if (!can('reattempt')) {
        await notAllowed('reattempt');
        return;
      }
      const kind = outOfWindowKind(dateIso);
      if (kind) {
        const alt = nearestAllowedDate(dateIso, nowMs);
        if (slot && !slotAmbiguous) {
          conv.state.pending = { kind: 'reattempt_confirm', date: alt, slot };
          conv.stage = 'reattempt_confirm';
          await say(T.msgDateOutOfWindow(lang(), kind, alt, slot), {
            kind: 'date_out_of_window',
            proposed_date: alt,
            slot,
          });
        } else {
          conv.state.pending = { kind: 'reattempt_need', date: alt, ...(slot ? { slot } : {}) };
          conv.stage = 'reattempt_need';
          await say(T.msgDateOutOfWindowAskSlot(lang(), kind, alt), {
            kind: 'date_out_of_window',
            proposed_date: alt,
          });
        }
        return;
      }
      if (!slot || slotAmbiguous) {
        conv.state.pending = { kind: 'reattempt_need', date: dateIso };
        conv.stage = 'reattempt_need';
        await say(T.msgAskSlot(lang(), dateIso), { kind: 'ask_slot', date: dateIso });
        return;
      }
      conv.state.pending = { kind: 'reattempt_confirm', date: dateIso, slot };
      conv.stage = 'reattempt_confirm';
      await say(T.msgReattemptConfirm(lang(), dateIso, slot), {
        kind: 'reattempt_confirm',
        date: dateIso,
        slot,
      });
    };

    const startScheduleFlow = async (
      dc: DateCand | null,
      sr: { slot: Slot | null; ambiguous: boolean },
    ): Promise<void> => {
      if (!can('reattempt')) {
        await notAllowed('reattempt');
        return;
      }
      const d = dc?.iso;
      const s = sr.ambiguous ? undefined : sr.slot || undefined;
      if (d) {
        await proposeSchedule(d, s, sr.ambiguous);
        return;
      }
      if (sr.ambiguous) {
        conv.state.pending = { kind: 'reattempt_need', ...(s ? { slot: s } : {}) };
        conv.stage = 'reattempt_need';
        await say(T.msgAskDateSlot(lang()), { kind: 'ask_date_slot' });
        return;
      }
      if (s) {
        conv.state.pending = { kind: 'reattempt_need', slot: s };
        conv.stage = 'reattempt_need';
        await say(T.msgAskDate(lang(), s), { kind: 'ask_date', slot: s });
        return;
      }
      conv.state.pending = { kind: 'reattempt_need' };
      conv.stage = 'reattempt_need';
      await say(T.msgAskDateSlot(lang()), { kind: 'ask_date_slot' });
    };

    const outOfWindowKind = (dateIso: string): 'sunday' | 'too_far' | 'past' | null => {
      const off = diffDays(todayIso(nowMs), dateIso);
      if (off < 0) return 'past';
      if (off > 3) return 'too_far';
      if (weekdayOfIso(dateIso) === 0) return 'sunday';
      return null;
    };

    const finish = async (): Promise<HandleResult> => {
      await saveConversation(conv);
      scheduleForConversation(conv);
      logInfo('conversation.turn', {
        conversation_id: conv.id,
        awb: conv.awb,
        status: conv.status,
        language: conv.language,
        replies: out.map((m) => String((m.meta?.kind as string) || 'reply')),
        outcome: conv.outcome?.action || null,
      });
      return {
        conversation_id: conv.id,
        status: conv.status,
        language: conv.language,
        outcome: conv.outcome,
        new_messages: out,
      };
    };

    /* ---- Conversations that are not currently bot-active ------------------ */

    if (conv.status === 'human') {
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: 'human.message_received',
        detail: 'customer replied while a human agent has control; bot stays silent',
        at: nowMs,
      });
      return finish();
    }

    if (conv.status === 'handed_off') {
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: 'handoff.customer_replied',
        detail: 'customer replied after handoff; ops follow-up needed (bot stays silent)',
        at: nowMs,
      });
      return finish();
    }

    if (conv.status === 'closed_optout' || conv.status === 'closed_abuse') {
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: 'message.ignored_closed',
        detail: `no reply sent (${conv.status})`,
        at: nowMs,
      });
      return finish();
    }

    if (conv.status === 'closed_resolved' || conv.status === 'closed_rto') {
      const closedSafety = detectSafety(cleanText);
      if (closedSafety.kind === 'stop' || closedSafety.kind === 'opt_out') {
        conv.language = enforceLanguage(replyLanguage(conv.language, cleanText), brandCfg.languages);
        await executeOptOut();
        return finish();
      }
      if (closedSafety.kind === 'abuse') {
        conv.language = enforceLanguage(replyLanguage(conv.language, cleanText), brandCfg.languages);
        conv.status = 'closed_abuse';
        conv.stage = 'closed_abuse';
        conv.outcome = { action: 'close_politely', status: 'confirmed' };
        conv.rescued = false;
        conv.resolved_at = null;
        conv.state.pending = { kind: 'none' };
        stopAutomation();
        await say(T.msgAbuseClose(lang(), conv.brand), { kind: 'abuse_close' });
        return finish();
      }
      if (isThanks(cleanText) || isGreeting(cleanText) || detectYes(cleanText)) {
        conv.language = enforceLanguage(replyLanguage(conv.language, cleanText), brandCfg.languages);
        if (conv.outcome?.action === 'prepaid') {
          await say(T.msgAlreadyPrepaid(lang(), conv.brand), { kind: 'closed_ack' });
        } else {
          await say(T.msgThanksAck(lang()), { kind: 'closed_ack' });
        }
        return finish();
      }
      // A substantive new request reopens the flow (TMS-side guards prevent bad writes).
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: 'conversation.reopened',
        detail: `customer sent a new request after closure (${conv.status})`,
        at: nowMs,
      });
      conv.status = 'active';
      conv.stage = 'awaiting_customer';
      conv.outcome = null;
      conv.rescued = false;
      conv.resolved_at = null;
      conv.state.pending = { kind: 'none' };
      conv.handoff_reason = null;
      conv.handoff_at = null;
      conv.reminder_due_at = null;
      conv.handoff_due_at = null;
    }

    if (conv.status === 'write_failed') {
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: 'conversation.retrying',
        detail: 'customer replied after a failed TMS write; retrying with the same idempotency key',
        at: nowMs,
      });
      conv.status = 'active';
      conv.handoff_reason = null;
      conv.handoff_at = null;
    }

    /* --------------------------- Bot-active turn --------------------------- */

    conv.language = enforceLanguage(replyLanguage(conv.language, cleanText), brandCfg.languages);
    const safety = detectSafety(cleanText);

    if (safety.kind === 'stop' || safety.kind === 'opt_out') {
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: 'customer.opt_out',
        detail: 'STOP / opt-out request detected; writing opt-out to TMS',
        at: nowMs,
      });
      await executeOptOut();
      return finish();
    }

    if (safety.kind === 'abuse') {
      conv.status = 'closed_abuse';
      conv.stage = 'closed_abuse';
      conv.outcome = { action: 'close_politely', status: 'confirmed' };
      conv.rescued = false;
      conv.resolved_at = null;
      conv.state.pending = { kind: 'none' };
      conv.handoff_reason = null;
      conv.handoff_at = null;
      stopAutomation();
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: 'customer.abuse',
        detail: 'abusive message detected; closing politely and suppressing further messages',
        at: nowMs,
      });
      await say(T.msgAbuseClose(lang(), conv.brand), { kind: 'abuse_close' });
      return finish();
    }

    const yes = detectYes(cleanText);
    const no = detectNo(cleanText);
    const refusal = detectRefusal(cleanText);
    const promiseReq = detectPromiseRequest(cleanText);
    const offTopic = isOffTopic(cleanText);
    const pay = detectPayment(cleanText);
    const dateCand = extractDate(cleanText, nowMs);
    const slotRes = extractSlot(cleanText);
    const addrEx = extractAddress(cleanText);
    const folded = foldText(cleanText);

    const hasAddrField = Boolean(
      addrEx.line1 || addrEx.landmark || addrEx.pincodeCandidates.length > 0,
    );
    const addrCue =
      /(?:\b(?:address|pata|addr|pincode|pin\s*code|landmark|house|flat|plot|apartment|building|street|gali|nagar|colony|sector|road|floor)\b|पता|पिनकोड|मकान|फ्लैट|लैंडमार्क|गली|मुकवारा|முகவரி|பின்கோடு|வீடு|தெரு)/i.test(
        cleanText,
      ) || Boolean(addrEx.looksLikeAddress);

    const concreteDate = dateCand?.iso;
    const concreteSlot: Slot | undefined =
      !slotRes.ambiguous && slotRes.slot ? slotRes.slot : undefined;
    const slotAmbiguous = slotRes.ambiguous;
    const dayHint = mentionsRelativeDays(cleanText);
    const scheduleSignal = Boolean(concreteDate || concreteSlot || slotAmbiguous || dayHint);
    const shortReply = cleanText.split(/\s+/).filter(Boolean).length <= 3;

    // 1) Never promise refunds / discounts / price changes.
    if (promiseReq) {
      conv.state.pending = { kind: 'post_decline' };
      conv.stage = 'awaiting_choice';
      conv.outcome = { action: 'no_promise', status: 'confirmed' };
      conv.rescued = false;
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: 'safety.no_promise',
        detail: 'discount/refund ask declined; no promise made',
        at: nowMs,
      });
      await say(T.msgNoPromise(lang()), { kind: 'no_promise' });
      return finish();
    }

    // 2) Off-topic chit-chat: redirect back to the delivery.
    if (offTopic) {
      conv.outcome = { action: 'redirect', status: 'confirmed', detail: { kind: 'off_topic' } };
      conv.rescued = false;
      await say(T.msgRedirect(lang(), conv.brand), { kind: 'redirect' });
      return finish();
    }

    // 3) Pure greetings: greet and re-anchor to the pending question.
    if (isGreeting(cleanText)) {
      const pk = conv.state.pending;
      if (pk.kind === 'reattempt_confirm' && pk.date && pk.slot) {
        await say(T.msgReattemptConfirm(lang(), pk.date, pk.slot), { kind: 'greeting_confirm' });
      } else if (pk.kind === 'reattempt_need') {
        if (pk.date) await say(T.msgAskSlot(lang(), pk.date), { kind: 'ask_slot', date: pk.date });
        else if (pk.slot) await say(T.msgAskDate(lang(), pk.slot), { kind: 'ask_date', slot: pk.slot });
        else await say(T.msgAskDateSlot(lang()), { kind: 'ask_date_slot' });
      } else if (pk.kind === 'address_confirm' && pk.address) {
        const a = pk.address as { line1?: string; landmark?: string; city?: string; pincode?: string };
        if (a.line1 && a.landmark && a.pincode) {
          await say(
            T.msgAddressConfirm(lang(), {
              line1: a.line1,
              landmark: a.landmark,
              city: a.city || conv.ndr?.address?.city || '',
              pincode: a.pincode,
            }),
            { kind: 'greeting_confirm' },
          );
        } else {
          await say(T.msgAddressAskAll(lang()), { kind: 'greeting_ask_address' });
        }
      } else if (pk.kind === 'address_need') {
        await say(T.msgAddressAskAll(lang()), { kind: 'greeting_ask_address' });
      } else if (pk.kind === 'prepaid_confirm') {
        await say(T.msgPrepaidConfirm(lang(), conv.brand, formatInr(conv.ndr?.cod_amount)), {
          kind: 'greeting_confirm',
        });
      } else if (pk.kind === 'rto_confirm') {
        await say(T.msgRtoConfirm(lang(), conv.brand), { kind: 'greeting_confirm' });
      } else {
        await say(
          T.msgGreetingWithAsk(lang(), fallbackName(conv.ndr?.customer?.name, lang()), brandCfg.tone, conv.reason_code),
          { kind: 'greeting' },
        );
      }
      return finish();
    }

    // 4) Refusal / "never ordered" → confirm return (RTO) before writing.
    //    Skipped while a return confirmation is already pending (handled in-state)
    //    and while the customer is clearly sending an address correction.
    const addressTurn =
      (conv.state.pending.kind === 'address_confirm' || conv.state.pending.kind === 'address_need') &&
      hasAddrField &&
      addrCue;
    if (refusal && conv.state.pending.kind !== 'rto_confirm' && !addressTurn) {
      if (!can('rto')) {
        conv.state.pending = { kind: 'none' };
        await notAllowed('rto');
        return finish();
      }
      conv.state.pending = { kind: 'rto_confirm' };
      conv.stage = 'rto_confirm';
      conv.outcome = null;
      conv.rescued = false;
      conv.resolved_at = null;
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: 'intent.refusal',
        detail: 'customer refusal / return intent detected; asking for RTO confirmation',
        at: nowMs,
      });
      await say(T.msgRtoConfirm(lang(), conv.brand), { kind: 'rto_confirm' });
      return finish();
    }

    /* --------------------------- State machine --------------------------- */

    switch (conv.state.pending.kind) {
      /* ----------------------- Address confirmation ---------------------- */
      case 'address_confirm': {
        const pk = conv.state.pending;
        const a = (pk.address || {}) as CollectedAddress;
        if (hasAddrField) {
          // Customer corrected something: merge, re-validate, ask for confirmation again.
          await processAddress(mergeAddressInput(a, addrEx));
          break;
        }
        if (yes && !no) {
          if (!can('address_update')) {
            conv.state.pending = { kind: 'none' };
            await notAllowed('address_update');
            break;
          }
          await executeAddressUpdate(a);
          break;
        }
        if (no) {
          conv.state.pending = { kind: 'address_need', address: { ...a } };
          conv.stage = 'address_need';
          conv.outcome = null;
          await say(T.msgAddressChangeWhat(lang()), { kind: 'address_change_what' });
          break;
        }
        if (addrCue) {
          conv.state.pending = { kind: 'address_need', address: { ...a } };
          conv.stage = 'address_need';
          await say(T.msgAddressAskAll(lang()), { kind: 'address_need' });
          break;
        }
        // Unclear reply: repeat the read-back so the customer can confirm or correct.
        if (a.line1 && a.landmark && a.pincode) {
          await say(
            T.msgAddressConfirm(lang(), {
              line1: a.line1,
              landmark: a.landmark,
              city: a.city || conv.ndr?.address?.city || '',
              pincode: a.pincode,
            }),
            { kind: 'address_confirm_reask' },
          );
        } else {
          await processAddress(a);
        }
        break;
      }

      /* -------------------- Collecting / fixing address ------------------ */
      case 'address_need': {
        const pk = conv.state.pending;
        const a = (pk.address || { city: conv.ndr?.address?.city || '' }) as CollectedAddress;
        if (scheduleSignal) {
          // Customer switched topic to scheduling a re-attempt.
          await startScheduleFlow(dateCand, slotRes);
          break;
        }
        if (pay.explicit && !hasAddrField && !addrCue) {
          if (!can('prepaid')) {
            conv.state.pending = { kind: 'none' };
            await notAllowed('prepaid');
          } else {
            conv.state.pending = { kind: 'prepaid_confirm' };
            conv.stage = 'prepaid_confirm';
            conv.outcome = null;
            await say(T.msgPrepaidConfirm(lang(), conv.brand, formatInr(conv.ndr?.cod_amount)), {
              kind: 'prepaid_confirm',
            });
          }
          break;
        }
        if (hasAddrField) {
          await processAddress(mergeAddressInput(a, addrEx));
          break;
        }
        if (no && shortReply) {
          if (!can('rto')) {
            conv.state.pending = { kind: 'none' };
            await notAllowed('rto');
          } else {
            conv.state.pending = { kind: 'rto_confirm' };
            conv.stage = 'rto_confirm';
            conv.outcome = null;
            await say(T.msgRtoConfirm(lang(), conv.brand), { kind: 'rto_confirm' });
          }
          break;
        }
        if (a.line1 || a.landmark || a.pincode) {
          // Explanation / nudge: re-validate the partial address we already hold.
          await processAddress(a);
        } else if (conv.reason_code === 'ADDRESS_ISSUE' || addrCue) {
          conv.state.pending = { kind: 'address_need', address: a };
          conv.stage = 'address_need';
          await say(T.msgAddressAskAll(lang()), { kind: 'address_need' });
        } else {
          conv.state.pending = { kind: 'address_need', address: a };
          await say(T.msgAddressAskAll(lang()), { kind: 'address_need' });
        }
        break;
      }

      /* -------------------- Re-attempt awaiting confirmation ------------- */
      case 'reattempt_confirm': {
        const pk = conv.state.pending;
        const savedDate = pk.date;
        const savedSlot = pk.slot;
        const newDate = concreteDate;
        const newSlot = concreteSlot;
        const amb = slotAmbiguous;

        if (newDate) {
          if (amb) {
            conv.state.pending = { kind: 'reattempt_need', date: newDate };
            conv.stage = 'reattempt_need';
            await say(T.msgAskSlot(lang(), newDate), { kind: 'ask_slot', date: newDate });
            break;
          }
          const targetSlot = newSlot || savedSlot || undefined;
          if (yes && !no && savedDate && newDate === savedDate && newSlot && newSlot === savedSlot) {
            await executeReattempt(savedDate, newSlot);
            break;
          }
          await proposeSchedule(newDate, targetSlot, false);
          break;
        }

        if (newSlot) {
          if (yes && !no && savedDate && newSlot === savedSlot) {
            await executeReattempt(savedDate, newSlot);
            break;
          }
          if (!savedDate) {
            conv.state.pending = { kind: 'reattempt_need', slot: newSlot };
            conv.stage = 'reattempt_need';
            await say(T.msgAskDate(lang(), newSlot), { kind: 'ask_date', slot: newSlot });
            break;
          }
          const kind = outOfWindowKind(savedDate);
          if (kind) {
            const alt = nearestAllowedDate(savedDate, nowMs);
            conv.state.pending = { kind: 'reattempt_confirm', date: alt, slot: newSlot };
            conv.stage = 'reattempt_confirm';
            await say(T.msgDateOutOfWindow(lang(), kind, alt, newSlot), {
              kind: 'date_out_of_window',
              proposed_date: alt,
              slot: newSlot,
            });
          } else {
            conv.state.pending = { kind: 'reattempt_confirm', date: savedDate, slot: newSlot };
            conv.stage = 'reattempt_confirm';
            await say(T.msgReattemptConfirm(lang(), savedDate, newSlot), {
              kind: 'reattempt_confirm',
              date: savedDate,
              slot: newSlot,
            });
          }
          break;
        }

        if (amb) {
          if (yes && !no && savedDate && savedSlot) {
            await executeReattempt(savedDate, savedSlot);
            break;
          }
          if (savedDate) {
            conv.state.pending = { kind: 'reattempt_need', date: savedDate };
            conv.stage = 'reattempt_need';
            await say(T.msgAskSlot(lang(), savedDate), { kind: 'ask_slot', date: savedDate });
          } else {
            conv.state.pending = { kind: 'reattempt_need' };
            conv.stage = 'reattempt_need';
            await say(T.msgAskDateSlot(lang()), { kind: 'ask_date_slot' });
          }
          break;
        }

        if (dayHint && !yes) {
          conv.state.pending = { kind: 'reattempt_need' };
          conv.stage = 'reattempt_need';
          await say(T.msgAskDateSlot(lang()), { kind: 'ask_date_slot' });
          break;
        }

        if (yes && !no) {
          if (!can('reattempt')) {
            await notAllowed('reattempt');
            break;
          }
          if (savedDate && savedSlot) {
            await executeReattempt(savedDate, savedSlot);
          } else if (savedDate) {
            conv.state.pending = { kind: 'reattempt_need', date: savedDate };
            conv.stage = 'reattempt_need';
            await say(T.msgAskSlot(lang(), savedDate), { kind: 'ask_slot', date: savedDate });
          } else if (savedSlot) {
            conv.state.pending = { kind: 'reattempt_need', slot: savedSlot };
            conv.stage = 'reattempt_need';
            await say(T.msgAskDate(lang(), savedSlot), { kind: 'ask_date', slot: savedSlot });
          } else {
            conv.state.pending = { kind: 'reattempt_need' };
            conv.stage = 'reattempt_need';
            await say(T.msgAskDateSlot(lang()), { kind: 'ask_date_slot' });
          }
          break;
        }

        if (no) {
          // "No" = not confirmed yet: ask which part to change, keep the proposal.
          await say(T.msgAskChange(lang()), { kind: 'ask_change' });
          break;
        }

        if (pay.explicit) {
          if (!can('prepaid')) {
            conv.state.pending = { kind: 'none' };
            await notAllowed('prepaid');
          } else {
            conv.state.pending = { kind: 'prepaid_confirm' };
            conv.stage = 'prepaid_confirm';
            conv.outcome = null;
            await say(T.msgPrepaidConfirm(lang(), conv.brand, formatInr(conv.ndr?.cod_amount)), {
              kind: 'prepaid_confirm',
            });
          }
          break;
        }

        if (hasAddrField && addrCue) {
          conv.state.pending = { kind: 'address_need', address: { city: conv.ndr?.address?.city || '' } };
          conv.stage = 'address_need';
          await processAddress(mergeAddressInput({}, addrEx));
          break;
        }

        // Unclear reply: repeat the exact confirmation question.
        if (savedDate && savedSlot) {
          await say(T.msgReattemptConfirm(lang(), savedDate, savedSlot), {
            kind: 'reattempt_confirm_reask',
            date: savedDate,
            slot: savedSlot,
          });
        } else {
          conv.state.pending = { kind: 'reattempt_need' };
          conv.stage = 'reattempt_need';
          await say(T.msgAskDateSlot(lang()), { kind: 'ask_date_slot' });
        }
        break;
      }

      /* ------------------- Waiting for day / slot details ---------------- */
      case 'reattempt_need': {
        const pk = conv.state.pending;
        const savedDate = pk.date;
        const savedSlot = pk.slot;
        const hardSchedule = Boolean(concreteDate || concreteSlot || slotAmbiguous);

        if (!scheduleSignal && pay.explicit) {
          if (!can('prepaid')) {
            conv.state.pending = { kind: 'none' };
            await notAllowed('prepaid');
          } else {
            conv.state.pending = { kind: 'prepaid_confirm' };
            conv.stage = 'prepaid_confirm';
            conv.outcome = null;
            await say(T.msgPrepaidConfirm(lang(), conv.brand, formatInr(conv.ndr?.cod_amount)), {
              kind: 'prepaid_confirm',
            });
          }
          break;
        }

        if (hasAddrField && addrCue && !hardSchedule && !pay.explicit) {
          conv.state.pending = { kind: 'address_need', address: { city: conv.ndr?.address?.city || '' } };
          conv.stage = 'address_need';
          await processAddress(mergeAddressInput({}, addrEx));
          break;
        }

        if (dateCand) {
          if (slotAmbiguous) {
            conv.state.pending = { kind: 'reattempt_need', date: dateCand.iso };
            conv.stage = 'reattempt_need';
            await say(T.msgAskSlot(lang(), dateCand.iso), { kind: 'ask_slot', date: dateCand.iso });
            break;
          }
          const targetSlot = concreteSlot || savedSlot || undefined;
          await proposeSchedule(dateCand.iso, targetSlot, false);
          break;
        }

        if (concreteSlot) {
          if (savedDate) {
            const kind = outOfWindowKind(savedDate);
            if (kind) {
              const alt = nearestAllowedDate(savedDate, nowMs);
              conv.state.pending = { kind: 'reattempt_confirm', date: alt, slot: concreteSlot };
              conv.stage = 'reattempt_confirm';
              await say(T.msgDateOutOfWindow(lang(), kind, alt, concreteSlot), {
                kind: 'date_out_of_window',
                proposed_date: alt,
                slot: concreteSlot,
              });
            } else {
              conv.state.pending = { kind: 'reattempt_confirm', date: savedDate, slot: concreteSlot };
              conv.stage = 'reattempt_confirm';
              await say(T.msgReattemptConfirm(lang(), savedDate, concreteSlot), {
                kind: 'reattempt_confirm',
                date: savedDate,
                slot: concreteSlot,
              });
            }
          } else {
            conv.state.pending = { kind: 'reattempt_need', slot: concreteSlot };
            conv.stage = 'reattempt_need';
            await say(T.msgAskDate(lang(), concreteSlot), { kind: 'ask_date', slot: concreteSlot });
          }
          break;
        }

        if (slotAmbiguous) {
          if (savedDate) {
            conv.state.pending = { kind: 'reattempt_need', date: savedDate };
            conv.stage = 'reattempt_need';
            await say(T.msgAskSlot(lang(), savedDate), { kind: 'ask_slot', date: savedDate });
          } else {
            conv.state.pending = { kind: 'reattempt_need' };
            conv.stage = 'reattempt_need';
            await say(T.msgAskDateSlot(lang()), { kind: 'ask_date_slot' });
          }
          break;
        }

        if (dayHint) {
          if (savedSlot) {
            conv.state.pending = { kind: 'reattempt_need', slot: savedSlot };
            conv.stage = 'reattempt_need';
            await say(T.msgAskDate(lang(), savedSlot), { kind: 'ask_date_reask', slot: savedSlot });
          } else {
            conv.state.pending = { kind: 'reattempt_need' };
            conv.stage = 'reattempt_need';
            await say(T.msgAskDateSlot(lang()), { kind: 'ask_date_slot' });
          }
          break;
        }

        if (no && shortReply) {
          if (!can('rto')) {
            conv.state.pending = { kind: 'none' };
            await notAllowed('rto');
          } else {
            conv.state.pending = { kind: 'rto_confirm' };
            conv.stage = 'rto_confirm';
            conv.outcome = null;
            await say(T.msgRtoConfirm(lang(), conv.brand), { kind: 'rto_confirm' });
          }
          break;
        }

        if (hasAddrField && addrCue && (addrEx.line1 || addrEx.landmark || addrEx.pincodeCandidates.length > 0)) {
          conv.state.pending = { kind: 'address_need', address: { city: conv.ndr?.address?.city || '' } };
          conv.stage = 'address_need';
          await processAddress(mergeAddressInput({}, addrEx));
          break;
        }

        // Explanation or unclear reply: re-ask for the missing piece, keeping
        // whatever date/slot we already collected.
        if (savedDate && savedSlot) {
          await proposeSchedule(savedDate, savedSlot, false);
        } else if (savedDate) {
          conv.state.pending = { kind: 'reattempt_need', date: savedDate };
          conv.stage = 'reattempt_need';
          await say(T.msgAskSlot(lang(), savedDate), { kind: 'ask_slot_reask', date: savedDate });
        } else if (savedSlot) {
          conv.state.pending = { kind: 'reattempt_need', slot: savedSlot };
          conv.stage = 'reattempt_need';
          await say(T.msgAskDate(lang(), savedSlot), { kind: 'ask_date_reask', slot: savedSlot });
        } else {
          conv.state.pending = { kind: 'reattempt_need' };
          conv.stage = 'reattempt_need';
          await say(T.msgAskDateSlot(lang()), { kind: 'ask_date_slot' });
        }
        break;
      }

      /* ----------------------- Prepaid confirmation ---------------------- */
      case 'prepaid_confirm': {
        if (concreteDate || concreteSlot || slotAmbiguous || (dayHint && !pay.explicit)) {
          // Customer answered with a day / time instead: treat as a re-attempt request.
          await startScheduleFlow(dateCand, slotRes);
          break;
        }
        if ((yes || pay.explicit) && !no) {
          if (!can('prepaid')) {
            conv.state.pending = { kind: 'none' };
            await notAllowed('prepaid');
            break;
          }
          await executePrepaid();
          break;
        }
        if (no) {
          conv.state.pending = { kind: 'none' };
          conv.stage = 'awaiting_choice';
          conv.outcome = null;
          await say(T.msgPrepaidDeclined(lang()), { kind: 'prepaid_declined' });
          break;
        }
        if (hasAddrField && addrCue) {
          conv.state.pending = { kind: 'address_need', address: { city: conv.ndr?.address?.city || '' } };
          conv.stage = 'address_need';
          conv.outcome = null;
          await processAddress(mergeAddressInput({}, addrEx));
          break;
        }
        // Cash issue explanation or unclear reply: repeat the confirmation question.
        await say(T.msgPrepaidConfirm(lang(), conv.brand, formatInr(conv.ndr?.cod_amount)), {
          kind: 'prepaid_confirm_reask',
        });
        break;
      }

      /* ------------------------ Return confirmation ---------------------- */
      case 'rto_confirm': {
        const declinesReturn =
          /\b(?:don'?t|do\s+not|dont|not|no)\s+(?:want\s+)?(?:to\s+)?(?:return|rto|cancel|send\s+it\s+back)\b/i.test(
            folded,
          ) ||
          /(?:cancel|return|rto|वापस|वापसी|कैंसिल|रिटर्न|திருப்பி|ரத்து)\s*(?:nahi|nahin|nhi|na|नहीं|नही|ना|இல்லை|வேண்டாம்)/i.test(
            folded,
          ) ||
          /(?:नहीं|नही|ना|இல்லை|வேண்டாம்)\s*(?:वापस|वापसी|कैंसिल|रिटर्न|திருப்பி|ரத்து)/i.test(folded) ||
          /(?:return|rto|cancel)\s+(?:mat|na)\s+(?:karo|karna|karo)/i.test(folded);

        const negatedWant =
          /\b(?:don'?t|do\s+not|dont|not|never|no)\s+(?:want|need|wish)\b/i.test(folded) ||
          /(?:nahi|nahin|nhi|na)\s+(?:chahiye|chahta|chahti|chaiye)/i.test(folded) ||
          /(?:नहीं|नही|ना)\s*(?:चाहिए|चाहता|चाहती)/.test(folded) ||
          (/(?:வேண்டாம்|இல்லை)/.test(folded) && /(?:வேண்டும்|தேவை)/.test(folded));

        const positiveWant =
          !negatedWant &&
          (/\b(?:want\s+(?:it|the\s+order|delivery|my\s+order)|i\s+want|we\s+want|need\s+it|need\s+the\s+order|keep\s+it|deliver\s+it|send\s+it|delivery\s+karo|delivery\s+kar\s+do)\b/i.test(
            folded,
          ) ||
            /\b(?:chahiye|chahta|chahti|chaiye|mangwana|bhej\s*do|bhejo)\b/i.test(folded) ||
            /(?:चाहिए|चाहता|चाहती|भेज\s*दो|डिलीवरी\s*करो)/.test(folded) ||
            /(?:வேண்டும்|அனுப்புங்கள்|டெலிவரி\s*செய்)/.test(folded));

        const explicitReturn =
          /\b(?:return\s+(?:it|the\s+order|kar\s*do|karo)|cancel\s+(?:it|the\s+order|kar\s*do|karo)|rto\s+kar\s*do)\b/i.test(
            folded,
          ) ||
          /(?:वापस\s+भेज\s*दो|वापसी\s+कर\s+दो|कैंसिल\s+कर\s+दो|रिटर्न\s+कर\s+दो|வாபஸ்|திருப்பி\s*அனுப்பு|ரத்து\s*செய்)/.test(
            folded,
          );

        const declineReturn = async (): Promise<void> => {
          conv.stage = 'awaiting_choice';
          conv.outcome = null;
          if (pay.explicit) {
            if (!can('prepaid')) {
              conv.state.pending = { kind: 'none' };
              await notAllowed('prepaid');
              return;
            }
            conv.state.pending = { kind: 'prepaid_confirm' };
            conv.stage = 'prepaid_confirm';
            await say(T.msgPrepaidConfirm(lang(), conv.brand, formatInr(conv.ndr?.cod_amount)), {
              kind: 'prepaid_confirm',
            });
            return;
          }
          conv.state.pending = can('reattempt') ? { kind: 'reattempt_need' } : { kind: 'none' };
          await say(T.msgRtoDeclined(lang()), { kind: 'rto_declined' });
        };

        if (scheduleSignal) {
          await startScheduleFlow(dateCand, slotRes);
          break;
        }
        if (declinesReturn) {
          await declineReturn();
          break;
        }
        if (positiveWant) {
          await declineReturn();
          break;
        }
        if (refusal || explicitReturn || (yes && !no)) {
          if (!can('rto')) {
            conv.state.pending = { kind: 'none' };
            await notAllowed('rto');
            break;
          }
          await executeRto();
          break;
        }
        if (no) {
          await declineReturn();
          break;
        }
        if (pay.explicit) {
          if (!can('prepaid')) {
            conv.state.pending = { kind: 'none' };
            await notAllowed('prepaid');
            break;
          }
          conv.state.pending = { kind: 'prepaid_confirm' };
          conv.stage = 'prepaid_confirm';
          conv.outcome = null;
          await say(T.msgPrepaidConfirm(lang(), conv.brand, formatInr(conv.ndr?.cod_amount)), {
            kind: 'prepaid_confirm',
          });
          break;
        }
        // Unclear: repeat the return confirmation.
        await say(T.msgRtoConfirm(lang(), conv.brand), { kind: 'rto_confirm_reask' });
        break;
      }

      /* ------------------- Fresh choice / after a decline --------------- */
      default: {
        const pk = conv.state.pending;
        const hardSchedule = Boolean(concreteDate || concreteSlot || slotAmbiguous);
        const addressMention =
          /(?:\b(?:address|pata|addr|pincode|pin\s*code|landmark)\b|पता|पिनकोड|पिन\s*कोड|लैंडमार्क|मुकवारा|முகவரி|பின்கோடு)/i.test(
            cleanText,
          );

        // 1) Concrete day/slot details → propose a re-attempt.
        if (hardSchedule) {
          await startScheduleFlow(dateCand, slotRes);
          break;
        }

        // 2) Address supplied or requested.
        if (hasAddrField || addressMention || conv.reason_code === 'ADDRESS_ISSUE') {
          if (!can('address_update')) {
            conv.state.pending = { kind: 'none' };
            await notAllowed('address_update');
            break;
          }
          const base: CollectedAddress = { city: conv.ndr?.address?.city || '' };
          if (hasAddrField) {
            conv.state.pending = { kind: 'address_need', address: base };
            conv.stage = 'address_need';
            await processAddress(mergeAddressInput(base, addrEx));
          } else {
            conv.state.pending = { kind: 'address_need', address: base };
            conv.stage = 'address_need';
            await say(T.msgAddressAskAll(lang()), { kind: 'address_need' });
          }
          break;
        }

        // 3) Prepaid / online payment offer.
        if (pay.explicit || (pay.cashIssue && conv.reason_code === 'COD_NOT_READY')) {
          const direct =
            conv.reason_code === 'COD_NOT_READY' && !pay.question && (yes || pay.directive) && !no;
          if (!can('prepaid')) {
            conv.state.pending = { kind: 'none' };
            await notAllowed('prepaid');
            break;
          }
          if (direct) {
            await executePrepaid();
          } else {
            conv.state.pending = { kind: 'prepaid_confirm' };
            conv.stage = 'prepaid_confirm';
            conv.outcome = null;
            await say(T.msgPrepaidConfirm(lang(), conv.brand, formatInr(conv.ndr?.cod_amount)), {
              kind: 'prepaid_confirm',
            });
          }
          break;
        }

        // 4) Mentions a number of days but no parseable date yet.
        if (dayHint) {
          if (!can('reattempt')) {
            conv.state.pending = { kind: 'none' };
            await notAllowed('reattempt');
            break;
          }
          conv.state.pending = { kind: 'reattempt_need' };
          conv.stage = 'reattempt_need';
          await say(T.msgAskDateSlot(lang()), { kind: 'ask_date_slot' });
          break;
        }

        // 5) Short negative answer: decline with a safe next step.
        if (no && shortReply) {
          if (conv.reason_code === 'COD_NOT_READY') {
            conv.state.pending = { kind: 'none' };
            conv.stage = 'awaiting_choice';
            conv.outcome = null;
            await say(T.msgPrepaidDeclined(lang()), { kind: 'prepaid_declined' });
          } else if (
            conv.reason_code === 'CUSTOMER_REFUSED' ||
            conv.reason_code === 'CUSTOMER_NOT_REACHABLE' ||
            pk.kind === 'post_decline'
          ) {
            if (!can('rto')) {
              conv.state.pending = { kind: 'none' };
              await notAllowed('rto');
            } else {
              conv.state.pending = { kind: 'rto_confirm' };
              conv.stage = 'rto_confirm';
              conv.outcome = null;
              await say(T.msgRtoConfirm(lang(), conv.brand), { kind: 'rto_confirm' });
            }
          } else {
            conv.state.pending = { kind: 'none' };
            await say(T.msgUnclear(lang(), conv.reason_code), { kind: 'clarify' });
          }
          break;
        }

        // 6) Plain yes: accept the offer that fits this NDR reason.
        if (yes && !no) {
          if (conv.reason_code === 'ADDRESS_ISSUE') {
            if (!can('address_update')) {
              conv.state.pending = { kind: 'none' };
              await notAllowed('address_update');
              break;
            }
            conv.state.pending = { kind: 'address_need', address: { city: conv.ndr?.address?.city || '' } };
            conv.stage = 'address_need';
            await say(T.msgAddressAskAll(lang()), { kind: 'address_need' });
            break;
          }
          if (conv.reason_code === 'COD_NOT_READY') {
            // Opening asked: "Would you like me to switch it to prepaid and send a secure payment link?"
            if (!can('prepaid')) {
              conv.state.pending = { kind: 'none' };
              await notAllowed('prepaid');
              break;
            }
            await executePrepaid();
            break;
          }
          if (!can('reattempt')) {
            conv.state.pending = { kind: 'none' };
            await notAllowed('reattempt');
            break;
          }
          conv.state.pending = { kind: 'reattempt_need' };
          conv.stage = 'reattempt_need';
          await say(T.msgAskDateSlot(lang()), { kind: 'ask_date_slot' });
          break;
        }

        // 7) Thanks-only message.
        if (isThanks(cleanText)) {
          if (conv.outcome?.action === 'prepaid') {
            await say(T.msgAlreadyPrepaid(lang(), conv.brand), { kind: 'thanks' });
          } else {
            await say(T.msgThanksAck(lang()), { kind: 'thanks' });
          }
          break;
        }

        // 8) Explanations / unclear messages.
        if (conv.reason_code === 'ADDRESS_ISSUE') {
          if (!can('address_update')) {
            conv.state.pending = { kind: 'none' };
            await notAllowed('address_update');
            break;
          }
          conv.state.pending = { kind: 'address_need', address: { city: conv.ndr?.address?.city || '' } };
          conv.stage = 'address_need';
          await say(T.msgAddressAskAll(lang()), { kind: 'address_need' });
          break;
        }
        if (pk.kind === 'post_decline') {
          if (!can('reattempt')) {
            conv.state.pending = { kind: 'none' };
            await notAllowed('reattempt');
            break;
          }
          conv.state.pending = { kind: 'reattempt_need' };
          conv.stage = 'reattempt_need';
          await say(T.msgAskDateSlot(lang()), { kind: 'ask_date_slot' });
          break;
        }
        await say(T.msgUnclear(lang(), conv.reason_code), { kind: 'clarify' });
        break;
      }
    }

    return finish();
  });
}

/* --------------------------- Reminders & handoff --------------------------- */

export async function processDueReminders(
  nowMs: number = Date.now(),
): Promise<{ reminders_sent: number; handoffs: number }> {
  ensureBackground();
  const cfg = getConfig();
  let reminders_sent = 0;
  let handoffs = 0;

  const dueReminders = await all<{ id: string }>(
    `SELECT id FROM conversations
     WHERE status = 'active' AND inbound_count = 0 AND reminder_sent_at IS NULL
       AND reminder_due_at IS NOT NULL AND reminder_due_at <= ?`,
    [nowMs],
  );

  for (const row of dueReminders) {
    await withConversationLock(row.id, async () => {
      const conv = await getConversation(row.id);
      if (!conv || conv.status !== 'active' || conv.inbound_count !== 0 || conv.reminder_sent_at !== null) return;
      if (conv.reminder_due_at === null || conv.reminder_due_at > nowMs) return;
      const pk = conv.state.pending;
      const lang = conv.language;
      const brandCfg = await getBrandConfig(conv.brand);
      const body = T.renderReminder(lang, {
        name: fallbackName(conv.ndr?.customer?.name, lang),
        brand: conv.brand,
        item: conv.ndr?.items?.[0]?.name || 'your order',
        tone: brandCfg.tone,
        pendingKind: pk.kind,
        reason: conv.reason_code,
        date: pk.date,
        slot: pk.slot,
        language: lang,
      });
      await appendMessage(
        conv.id,
        'agent',
        body,
        { kind: 'reminder', pending_kind: pk.kind, language: lang },
        nowMs,
      );
      const handoffDelay = conv.eval_mode ? cfg.evalReminderHandoffMs : cfg.reminderHandoffMs;
      conv.outbound_count += 1;
      conv.reminder_sent_at = nowMs;
      conv.reminder_due_at = null;
      conv.handoff_due_at = nowMs + handoffDelay;
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: 'reminder.sent',
        detail: 'single reminder sent after no reply',
        data: { pending_kind: pk.kind, language: lang },
        at: nowMs,
      });
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: 'message.sent',
        detail: 'agent reply (reminder)',
        data: { kind: 'reminder', language: lang },
        at: nowMs,
      });
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: 'handoff.scheduled',
        detail: 'handoff to ops if the customer is still silent',
        data: { due_at: conv.handoff_due_at },
        at: nowMs,
      });
      await saveConversation(conv);
      scheduleForConversation(conv);
      logInfo('reminder.sent', {
        conversation_id: conv.id,
        awb: conv.awb,
        pending_kind: pk.kind,
        language: lang,
      });
      reminders_sent += 1;
    });
  }

  const dueHandoffs = await all<{ id: string }>(
    `SELECT id FROM conversations
     WHERE status = 'active' AND inbound_count = 0 AND reminder_sent_at IS NOT NULL
       AND handoff_due_at IS NOT NULL AND handoff_due_at <= ?`,
    [nowMs],
  );

  for (const row of dueHandoffs) {
    await withConversationLock(row.id, async () => {
      const conv = await getConversation(row.id);
      if (!conv || conv.status !== 'active' || conv.inbound_count !== 0 || conv.reminder_sent_at === null) return;
      if (conv.handoff_due_at === null || conv.handoff_due_at > nowMs) return;
      conv.status = 'handed_off';
      conv.stage = 'handed_off';
      conv.handoff_reason = 'no_reply_after_reminder';
      conv.handoff_at = nowMs;
      conv.reminder_due_at = null;
      conv.handoff_due_at = null;
      conv.resolved_at = null;
      if (!conv.outcome || conv.outcome.action === 'pending') {
        conv.outcome = { action: 'no_reply', status: 'pending', detail: { reminder_sent: true } };
      }
      clearConversationTimers(conv.id);
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: 'handoff.ops',
        detail: 'no reply after one reminder; queued for human ops',
        data: { reason: 'no_reply_after_reminder' },
        at: nowMs,
      });
      await saveConversation(conv);
      logInfo('handoff.ops', { conversation_id: conv.id, awb: conv.awb });
      handoffs += 1;
    });
  }

  return { reminders_sent, handoffs };
}

/** Demo / testing helper: advance a conversation's reminder or handoff timer to "now". */
export async function advanceConversation(
  id: string,
  step: 'reminder' | 'handoff',
): Promise<{ ok: true; step: string; result: { reminders_sent: number; handoffs: number } }> {
  const now = Date.now();
  await withConversationLock(id, async () => {
    const conv = await getConversation(id);
    if (!conv) throw new ServiceError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found');
    if (conv.status !== 'active') throw new ServiceError(409, 'NOT_ACTIVE', 'Conversation is not active');
    if (conv.inbound_count > 0)
      throw new ServiceError(409, 'CUSTOMER_REPLIED', 'Customer already replied; reminders are disabled');
    if (step === 'reminder') {
      if (conv.reminder_sent_at !== null)
        throw new ServiceError(409, 'REMINDER_ALREADY_SENT', 'The single reminder was already sent');
      conv.reminder_due_at = now - 1;
      await saveConversation(conv);
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: 'demo.advance',
        detail: 'timer advanced to reminder',
        at: now,
      });
    } else if (step === 'handoff') {
      if (conv.reminder_sent_at === null)
        throw new ServiceError(409, 'REMINDER_NOT_SENT', 'Send the reminder before advancing to handoff');
      conv.handoff_due_at = now - 1;
      await saveConversation(conv);
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: 'demo.advance',
        detail: 'timer advanced to handoff',
        at: now,
      });
    } else {
      throw new ServiceError(400, 'BAD_STEP', "step must be 'reminder' or 'handoff'");
    }
  });
  const result = await processDueReminders(now);
  return { ok: true, step, result };
}

/* ----------------------------- Ops actions ------------------------------- */

export async function takeoverConversation(
  id: string,
  opts: { by?: string; reason?: string } = {},
): Promise<ConversationRecord> {
  return withConversationLock(id, async () => {
    const conv = await getConversation(id);
    if (!conv) throw new ServiceError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found');
    if (['closed_resolved', 'closed_rto', 'closed_optout', 'closed_abuse'].includes(conv.status)) {
      throw new ServiceError(409, 'CONVERSATION_CLOSED', 'Conversation is already closed');
    }
    const now = Date.now();
    const wasHuman = conv.status === 'human';
    conv.status = 'human';
    conv.stage = 'human';
    if (!wasHuman) {
      conv.handoff_reason = opts.reason || conv.handoff_reason || 'ops_takeover';
      conv.handoff_at = conv.handoff_at || now;
    }
    conv.reminder_due_at = null;
    conv.handoff_due_at = null;
    conv.state.pending = { kind: 'none' };
    clearConversationTimers(conv.id);
    if (!wasHuman) {
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: 'human.takeover',
        detail: `human agent took over${opts.by ? ` (${opts.by})` : ''}`,
        data: { by: opts.by || 'ops' },
        at: now,
      });
    }
    await saveConversation(conv);
    return conv;
  });
}

export async function releaseConversation(
  id: string,
  opts: { by?: string } = {},
): Promise<ConversationRecord> {
  return withConversationLock(id, async () => {
    const conv = await getConversation(id);
    if (!conv) throw new ServiceError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found');
    if (conv.status !== 'human') {
      throw new ServiceError(409, 'NOT_IN_HUMAN_MODE', 'Conversation is not in human mode');
    }
    conv.status = 'active';
    conv.stage = 'awaiting_customer';
    conv.state.pending = { kind: 'none' };
    conv.reminder_due_at = null;
    conv.handoff_due_at = null;
    await addEvent({
      conversation_id: conv.id,
      awb: conv.awb,
      type: 'human.released',
      detail: 'conversation returned to the bot',
      data: { by: opts.by || 'ops' },
      at: Date.now(),
    });
    await saveConversation(conv);
    scheduleForConversation(conv);
    return conv;
  });
}

export async function opsSendMessage(
  id: string,
  text: string,
  opts: { by?: string } = {},
): Promise<ChatMessage> {
  const clean = String(text ?? '').trim();
  if (!clean) throw new ServiceError(400, 'EMPTY_MESSAGE', 'Message text is required');
  return withConversationLock(id, async () => {
    const conv = await getConversation(id);
    if (!conv) throw new ServiceError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found');
    if (conv.status === 'closed_optout') {
      throw new ServiceError(409, 'OPTED_OUT', 'Customer has opted out and cannot be messaged');
    }
    if (conv.status === 'closed_abuse') {
      throw new ServiceError(409, 'CLOSED_ABUSE', 'Conversation was closed after abuse and cannot be messaged');
    }
    const now = Date.now();
    if (conv.status !== 'human') {
      conv.status = 'human';
      conv.stage = 'human';
      conv.handoff_reason = conv.handoff_reason || 'ops_reply';
      conv.handoff_at = conv.handoff_at || now;
      conv.reminder_due_at = null;
      conv.handoff_due_at = null;
      conv.state.pending = { kind: 'none' };
      clearConversationTimers(conv.id);
      await addEvent({
        conversation_id: conv.id,
        awb: conv.awb,
        type: 'human.takeover',
        detail: 'human agent replied (auto-takeover)',
        data: { by: opts.by || 'ops' },
        at: now,
      });
    }
    const m = await appendMessage(conv.id, 'human', clean, { by: opts.by || 'ops' }, now);
    conv.outbound_count += 1;
    await addEvent({
      conversation_id: conv.id,
      awb: conv.awb,
      type: 'human.message_sent',
      detail: 'human agent message sent',
      data: { by: opts.by || 'ops', chars: clean.length },
      at: now,
    });
    await saveConversation(conv);
    return m;
  });
}

/* ------------------------------ Ops detail ------------------------------- */

export async function getConversationDetail(id: string) {
  const conv = await getConversation(id, { withSecret: true });
  if (!conv) throw new ServiceError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found');
  const messages = await listMessages(id);
  const events = await listEvents({ conversationId: id, limit: 500 });
  const actionRows = await all<{
    idempotency_key: string;
    action: string;
    status: string;
    attempts: number;
    last_error: string | null;
    created_at: number;
    updated_at: number;
  }>(
    `SELECT idempotency_key, action, status, attempts, last_error, created_at, updated_at
     FROM tms_actions WHERE conversation_id = ? ORDER BY created_at ASC`,
    [id],
  );
  const { tms_api_key, tms_base_url, ...safeConv } = conv;
  const safe = {
    ...safeConv,
    has_tms_key: Boolean(tms_api_key),
    tms_base_url: tms_base_url || '',
    ndr: {
      ...conv.ndr,
      customer: {
        ...conv.ndr.customer,
        name: maskName(conv.ndr.customer?.name),
        phone: maskPhone(conv.ndr.customer?.phone),
      },
    },
    cost_inr: estimateConversationCostInr(conv),
  };
  return {
    conversation: safe,
    messages,
    events,
    tms_actions: actionRows.map((r) => ({
      idempotency_key: String(r.idempotency_key),
      action: String(r.action),
      status: String(r.status),
      attempts: Number(r.attempts || 0),
      last_error: (r.last_error as string | null) ?? null,
      created_at: Number(r.created_at),
      updated_at: Number(r.updated_at),
    })),
  };
}

