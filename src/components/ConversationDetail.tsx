'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { NdrEvent } from '@/lib/types';
import {
  LANG_LABELS,
  REASON_LABELS,
  apiJson,
  fmtDateTime,
  fmtInr,
  fmtTime,
  outcomeMeta,
  prettyType,
  statusMeta,
} from './format';

interface DetailMessage {
  id: number;
  role: 'agent' | 'customer' | 'human' | 'system';
  text: string;
  at: number;
  meta?: Record<string, unknown>;
}

interface DetailEvent {
  id?: number;
  type: string;
  detail?: string;
  data?: Record<string, unknown> | null;
  at: number;
}

interface TmsActionRow {
  idempotency_key: string;
  action: string;
  status: string;
  attempts: number;
  last_error: string | null;
  created_at: number;
  updated_at: number;
}

interface DetailConversation {
  id: string;
  awb: string;
  brand: string;
  reason_code: string;
  language: string;
  status: string;
  stage: string;
  outcome: {
    action?: string;
    status?: string;
    detail?: Record<string, unknown>;
    tms_write?: { ok: boolean; idempotency_key?: string; reconciled?: boolean; error?: { code: string; message: string } };
  } | null;
  rescued: boolean;
  ndr: NdrEvent;
  state: { pending?: { kind?: string; date?: string; slot?: string; address?: Record<string, string> }; notes?: string[] };
  handoff_reason: string | null;
  handoff_at: number | null;
  reminder_due_at: number | null;
  reminder_sent_at: number | null;
  handoff_due_at: number | null;
  created_at: number;
  updated_at: number;
  first_response_at: number | null;
  resolved_at: number | null;
  inbound_count: number;
  outbound_count: number;
  eval_mode: number;
  channel: string;
  cost_inr: number;
  has_tms_key: boolean;
  tms_base_url: string;
}

interface DetailResponse {
  conversation: DetailConversation;
  messages: DetailMessage[];
  events: DetailEvent[];
  tms_actions: TmsActionRow[];
}

const CLOSED_FOR_MSG = ['closed_optout', 'closed_abuse'];
const CLOSED_ALL = ['closed_resolved', 'closed_rto', 'closed_optout', 'closed_abuse'];

function eventClass(type: string): string {
  if (type.startsWith('tms.')) return 'tl-tms';
  if (type.includes('human')) return 'tl-human';
  if (/(fail|error|abuse|opt.?out)/i.test(type)) return 'tl-error';
  return '';
}

export function ConversationDetail({ id }: { id: string }) {
  const router = useRouter();
  const [data, setData] = useState<DetailResponse | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [tick, setTick] = useState(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastMsgCount = useRef(0);

  const load = useCallback(
    async (silent: boolean) => {
      const res = await apiJson<DetailResponse>(`/api/conversations/${id}`);
      if (!res.ok || !res.data) {
        if (res.status === 401) {
          router.push('/login');
          return;
        }
        if (!silent) setError(res.error || 'Could not load conversation');
        if (res.status === 404) setData(null);
        return;
      }
      setData(res.data);
      setError('');
    },
    [id, router],
  );

  useEffect(() => {
    load(false);
    const iv = window.setInterval(() => load(true), 4000);
    return () => window.clearInterval(iv);
  }, [load, tick]);

  const msgCount = data?.messages.length || 0;
  useEffect(() => {
    if (msgCount !== lastMsgCount.current && scrollRef.current) {
      lastMsgCount.current = msgCount;
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [msgCount]);

  async function act(kind: string, url: string, method: string, body?: unknown) {
    setBusy(kind);
    setNotice('');
    setError('');
    const res = await apiJson(url, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    setBusy(null);
    if (!res.ok) {
      setError(res.error || 'Action failed');
      return false;
    }
    await load(true);
    return true;
  }

  async function takeover() {
    const ok = await act('takeover', `/api/conversations/${id}/takeover`, 'POST', {});
    if (ok) setNotice('You now own this chat. The bot is silent until you release it.');
  }
  async function release() {
    const ok = await act('release', `/api/conversations/${id}/release`, 'POST');
    if (ok) setNotice('Released back to the bot. It will reply to the next customer message.');
  }
  async function advance(step: 'reminder' | 'handoff') {
    const ok = await act(step, `/api/conversations/${id}/advance`, 'POST', { step });
    if (ok) setNotice(step === 'reminder' ? 'Reminder sent now.' : 'Handed off to ops now.');
  }

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    const clean = text.trim();
    if (!clean || busy === 'send') return;
    setBusy('send');
    setNotice('');
    setError('');
    const res = await apiJson(`/api/conversations/${id}/messages`, {
      method: 'POST',
      body: JSON.stringify({ text: clean }),
    });
    setBusy(null);
    if (!res.ok) {
      setError(res.error || 'Could not send message');
      return;
    }
    setText('');
    await load(true);
  }

  if (!data) {
    return (
      <main className="page">
        <Link href="/ops" className="small">
          ← Back to rescue desk
        </Link>
        <div className="card card-pad" style={{ marginTop: 16 }}>
          {error ? (
            <div className="alert alert-error">{error}</div>
          ) : (
            <div className="loading">Loading conversation…</div>
          )}
        </div>
      </main>
    );
  }

  const { conversation: c, messages, events, tms_actions } = data;
  const sm = statusMeta(c.status);
  const om = outcomeMeta(c.outcome?.action || 'pending');
  const closedForMsg = CLOSED_FOR_MSG.includes(c.status);
  const isClosed = CLOSED_ALL.includes(c.status);
  const canAdvanceReminder =
    c.status === 'active' && c.inbound_count === 0 && c.reminder_sent_at === null;
  const canAdvanceHandoff =
    c.status === 'active' && c.reminder_sent_at !== null && c.handoff_due_at !== null;
  const ndr = c.ndr;
  const item = ndr?.items?.[0];
  const addr = ndr?.address;
  const pending = c.state?.pending;

  return (
    <main className="page">
      <div style={{ marginBottom: 10 }}>
        <Link href="/ops" className="small">
          ← Back to rescue desk
        </Link>
      </div>

      <div className="detail-head">
        <div>
          <h1>
            {ndr?.customer?.name || 'Customer'}{' '}
            <span className="muted" style={{ fontWeight: 500, fontSize: 15 }}>
              · {c.awb}
            </span>
          </h1>
          <div className="row wrap" style={{ marginTop: 7 }}>
            <span className={`badge ${sm.cls}`}>{sm.label}</span>
            <span className={`badge ${om.cls}`}>{om.label}</span>
            {c.rescued && <span className="badge badge-green no-dot">★ Rescued</span>}
            <span className="muted small">
              {c.brand} · {REASON_LABELS[c.reason_code] || c.reason_code} · {LANG_LABELS[c.language] || c.language}
            </span>
          </div>
        </div>
        <div className="detail-actions">
          <a className="btn btn-sm" href={`/chat/${c.id}`} target="_blank" rel="noreferrer">
            Open customer chat ↗
          </a>
          {canAdvanceReminder && (
            <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => advance('reminder')}>
              {busy === 'reminder' ? 'Sending…' : 'Send reminder now'}
            </button>
          )}
          {canAdvanceHandoff && (
            <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => advance('handoff')}>
              {busy === 'handoff' ? 'Handing off…' : 'Hand off now'}
            </button>
          )}
          {!isClosed && c.status !== 'human' && (
            <button type="button" className="btn btn-sm btn-primary" disabled={busy !== null} onClick={takeover}>
              {busy === 'takeover' ? 'Taking over…' : 'Take over chat'}
            </button>
          )}
          {c.status === 'human' && (
            <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={release}>
              {busy === 'release' ? 'Releasing…' : 'Release to bot'}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="alert alert-error" style={{ marginBottom: 12 }} role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="alert alert-ok" style={{ marginBottom: 12 }}>
          {notice}
        </div>
      )}

      <div className="summary-strip">
        <div>
          <div className="k">Customer</div>
          <div className="v">
            {ndr?.customer?.phone || '—'}{' '}
            <span className="muted small" style={{ fontWeight: 500 }}>
              ({c.channel})
            </span>
          </div>
        </div>
        <div>
          <div className="k">Outcome</div>
          <div className="v">
            {om.label}
            {c.outcome?.status ? (
              <span className="muted small" style={{ fontWeight: 500 }}>
                {' '}
                · {c.outcome.status}
              </span>
            ) : null}
          </div>
        </div>
        <div>
          <div className="k">Reminder</div>
          <div className="v">{c.reminder_sent_at ? `sent ${fmtTime(c.reminder_sent_at)}` : c.status === 'active' ? 'scheduled' : '—'}</div>
        </div>
        <div>
          <div className="k">Resolved</div>
          <div className="v">{c.resolved_at ? fmtDateTime(c.resolved_at) : '—'}</div>
        </div>
        <div>
          <div className="k">Cost</div>
          <div className="v">{fmtInr(c.cost_inr)}</div>
        </div>
      </div>

      <div className="detail-grid">
        <section className="chat-panel">
          <div className="chat-panel-head">
            <div>
              <strong>Conversation</strong>{' '}
              <span className="muted small">
                · {messages.length} message{messages.length === 1 ? '' : 's'} · {c.outbound_count} outbound
              </span>
            </div>
            <span className="muted small">
              {c.status === 'human'
                ? 'You own this chat · bot is silent'
                : c.status === 'handed_off'
                  ? 'Waiting for a human agent'
                  : c.status === 'write_failed'
                    ? 'Last TMS write failed'
                    : `Stage: ${c.stage}`}
            </span>
          </div>
          <div className="chat-scroll" ref={scrollRef}>
            {messages.length === 0 && <div className="muted small">No messages yet.</div>}
            {messages.map((m) => {
              const kind = typeof m.meta?.kind === 'string' ? m.meta.kind : '';
              const by = typeof m.meta?.by === 'string' ? m.meta.by : '';
              if (m.role === 'system') {
                return (
                  <div key={m.id} className="bubble bubble-system">
                    {m.text} <span className="muted">· {fmtTime(m.at)}</span>
                  </div>
                );
              }
              const cls =
                m.role === 'customer' ? 'bubble-customer' : m.role === 'human' ? 'bubble-human' : 'bubble-agent';
              return (
                <div key={m.id} className={`bubble ${cls}`}>
                  <div className="bubble-role">
                    {m.role === 'customer' ? 'Customer' : m.role === 'human' ? `Human agent${by ? ` · ${by}` : ''}` : 'AI assistant'}
                  </div>
                  {m.text}
                  <div className="bubble-meta">
                    {kind && <span className="msg-kind">{kind.replace(/_/g, ' ')}</span>}
                    <span>{fmtTime(m.at)}</span>
                  </div>
                </div>
              );
            })}
          </div>
          {closedForMsg ? (
            <div className="composer">
              <span className="muted small">
                {c.status === 'closed_optout'
                  ? 'Customer sent STOP — this chat is opted out and cannot be messaged.'
                  : 'Chat was closed after abusive messages and cannot be messaged.'}
              </span>
            </div>
          ) : (
            <form className="composer" onSubmit={send}>
              <textarea
                className="textarea"
                placeholder={
                  c.status === 'human'
                    ? 'Reply as a human agent…'
                    : 'Type a reply to take over from the bot…'
                }
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  }
                }}
                aria-label="Message to customer"
              />
              <button type="submit" className="btn btn-primary" disabled={!text.trim() || busy === 'send'}>
                {busy === 'send' ? 'Sending…' : 'Send'}
              </button>
            </form>
          )}
        </section>

        <div className="side-stack">
          <section className="side-card">
            <div className="side-card-head">
              Shipment &amp; NDR
              <span className="muted small" style={{ fontWeight: 500 }}>
                {c.has_tms_key ? 'TMS key on file' : 'no key stored'}
              </span>
            </div>
            <div className="side-card-body">
              <dl className="kv">
                <dt>AWB</dt>
                <dd className="mono">{c.awb}</dd>
                <dt>Brand</dt>
                <dd>{c.brand}</dd>
                <dt>Item</dt>
                <dd>
                  {item ? `${item.name}${item.qty ? ` × ${item.qty}` : ''}` : '—'}
                  {item?.sku ? <span className="muted small"> · {item.sku}</span> : null}
                </dd>
                <dt>Payment</dt>
                <dd>
                  {ndr?.payment_mode || 'COD'}
                  {ndr?.cod_amount ? ` · ${fmtInr(ndr.cod_amount)}` : ''}
                </dd>
                <dt>Attempt</dt>
                <dd>{ndr?.attempt_no ?? '—'}</dd>
                <dt>Courier remark</dt>
                <dd>{ndr?.courier_remark || '—'}</dd>
                <dt>Address</dt>
                <dd>
                  {addr ? (
                    <>
                      {addr.line1}
                      {addr.landmark ? `, near ${addr.landmark}` : ''}
                      <br />
                      {addr.city} — <span className="mono">{addr.pincode}</span>
                    </>
                  ) : (
                    '—'
                  )}
                </dd>
                {pending && pending.kind && pending.kind !== 'none' && (
                  <>
                    <dt>Pending step</dt>
                    <dd>
                      <span className="badge badge-blue">{String(pending.kind).replace(/_/g, ' ')}</span>
                      {pending.date ? (
                        <span className="muted small">
                          {' '}
                          {pending.date} {pending.slot || ''}
                        </span>
                      ) : null}
                    </dd>
                  </>
                )}
                {c.handoff_reason && (
                  <>
                    <dt>Handoff</dt>
                    <dd>
                      {c.handoff_reason}
                      {c.handoff_at ? <span className="muted small"> · {fmtTime(c.handoff_at)}</span> : null}
                    </dd>
                  </>
                )}
                <dt>Created</dt>
                <dd>{fmtDateTime(c.created_at)}</dd>
                <dt>Updated</dt>
                <dd>{fmtDateTime(c.updated_at)}</dd>
              </dl>
            </div>
          </section>

          {c.outcome && (
            <section className="side-card">
              <div className="side-card-head">
                Outcome &amp; write-back
                <span className={`badge ${c.outcome.status === 'failed' ? 'badge-red' : c.outcome.status === 'confirmed' ? 'badge-green' : 'badge-blue'}`}>
                  {c.outcome.status || 'recorded'}
                </span>
              </div>
              <div className="side-card-body">
                {c.outcome.tms_write?.idempotency_key && (
                  <div className="small" style={{ marginBottom: 8 }}>
                    <span className="muted">Idempotency key</span>
                    <br />
                    <code className="mono" style={{ wordBreak: 'break-all' }}>
                      {c.outcome.tms_write.idempotency_key}
                    </code>
                    {c.outcome.tms_write.reconciled && (
                      <span className="badge badge-amber" style={{ marginLeft: 6 }}>
                        reconciled
                      </span>
                    )}
                  </div>
                )}
                {c.outcome.tms_write?.error && (
                  <div className="alert alert-error" style={{ marginBottom: 8 }}>
                    {c.outcome.tms_write.error.code}: {c.outcome.tms_write.error.message}
                  </div>
                )}
                {c.outcome.detail && Object.keys(c.outcome.detail).length > 0 && (
                  <pre
                    className="mono"
                    style={{
                      margin: 0,
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                      background: '#f6f8fa',
                      padding: 10,
                      borderRadius: 9,
                      border: '1px solid var(--line)',
                    }}
                  >
                    {JSON.stringify(c.outcome.detail, null, 2)}
                  </pre>
                )}
                {!c.outcome.detail && !c.outcome.tms_write?.idempotency_key && (
                  <span className="muted small">Outcome recorded ({om.label}).</span>
                )}
              </div>
            </section>
          )}

          <section className="side-card">
            <div className="side-card-head">
              TMS write-backs
              <span className="muted small">{tms_actions.length}</span>
            </div>
            <div className="side-card-body">
              {tms_actions.length === 0 ? (
                <span className="muted small">Nothing written to the TMS yet.</span>
              ) : (
                tms_actions.map((a) => {
                  const cls =
                    a.status === 'confirmed' || a.status === 'succeeded' || a.status === 'ok'
                      ? 'badge-green'
                      : a.status === 'failed' || a.status === 'error'
                        ? 'badge-red'
                        : 'badge-amber';
                  return (
                    <div key={a.idempotency_key} className="action-row">
                      <div className="grow">
                        <strong>{prettyType(a.action)}</strong>{' '}
                        <span className="muted small">· {a.attempts} attempt{a.attempts === 1 ? '' : 's'}</span>
                        <br />
                        <code>{a.idempotency_key}</code>
                        {a.last_error && (
                          <>
                            <br />
                            <span className="small" style={{ color: 'var(--danger)' }}>
                              {a.last_error}
                            </span>
                          </>
                        )}
                      </div>
                      <span className={`badge ${cls}`}>{a.status}</span>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          <section className="side-card">
            <div className="side-card-head">
              Timeline
              <span className="muted small">{events.length} event{events.length === 1 ? '' : 's'}</span>
            </div>
            <div className="side-card-body">
              {events.length === 0 ? (
                <span className="muted small">No events yet.</span>
              ) : (
                <ul className="timeline">
                  {events.map((ev, idx) => (
                    <li key={ev.id ?? idx} className={eventClass(ev.type)}>
                      <div className="tl-type">
                        <span>{prettyType(ev.type)}</span>
                        <span className="tl-time">{fmtDateTime(ev.at)}</span>
                      </div>
                      {ev.detail && <div className="tl-detail">{ev.detail}</div>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
