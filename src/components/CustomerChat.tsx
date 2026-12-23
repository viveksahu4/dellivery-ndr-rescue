'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiJson, fmtDateTime, fmtTime } from './format';

interface WaMessage {
  id: number;
  role: 'agent' | 'customer';
  text: string;
  at: number;
  meta?: Record<string, unknown>;
}

interface WaView {
  id: string;
  awb: string;
  brand: string;
  item: string;
  status: string;
  language: string;
  customer_name: string;
  messages: WaMessage[];
}

const LANG_SHORT: Record<string, string> = { en: 'EN', hi: 'हि', hinglish: 'HI', ta: 'த' };
const DISABLED_STATUSES = ['closed_optout', 'closed_abuse'];

export function CustomerChat({ id }: { id: string }) {
  const [view, setView] = useState<WaView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const lastKey = useRef('');
  const tempId = useRef(-1);

  const applyView = useCallback((v: WaView) => {
    const key = `${v.status}|${v.language}|${v.messages.map((m) => m.id).join(',')}`;
    if (key === lastKey.current) return;
    lastKey.current = key;
    setView(v);
  }, []);

  const loadView = useCallback(
    async (silent: boolean) => {
      const res = await apiJson<WaView>(`/api/chat/${id}`);
      if (!res.ok || !res.data) {
        if (!silent) setError(res.error || 'This chat link is invalid or has expired.');
        return;
      }
      applyView(res.data);
      setError('');
    },
    [applyView, id],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await loadView(false);
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [loadView]);

  useEffect(() => {
    if (sending) return;
    const iv = window.setInterval(() => {
      loadView(true);
    }, 3500);
    return () => window.clearInterval(iv);
  }, [loadView, sending]);

  const msgCount = view?.messages.length || 0;
  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
  }, [msgCount, sending]);

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    const clean = text.trim();
    if (!clean || sending || !view) return;
    setSendError('');
    setSending(true);
    setText('');
    const optimistic: WaMessage = {
      id: tempId.current--,
      role: 'customer',
      text: clean,
      at: Date.now(),
    };
    setView((prev) => (prev ? { ...prev, messages: [...prev.messages, optimistic] } : prev));
    const res = await apiJson<{ status: string; language: string }>(`/api/chat/${id}`, {
      method: 'POST',
      body: JSON.stringify({ text: clean }),
    });
    if (!res.ok) {
      setSendError(res.error || 'Message could not be sent. Please try again.');
      setText(clean);
    }
    await loadView(true);
    setSending(false);
  }

  if (loading) {
    return (
      <div className="wa-page">
        <div className="wa-shell" style={{ alignItems: 'center', justifyContent: 'center' }}>
          <span className="muted">Loading chat…</span>
        </div>
      </div>
    );
  }

  if (!view) {
    return (
      <div className="wa-page">
        <div className="card wa-error">
          <h1 style={{ fontSize: 20, marginBottom: 8 }}>Chat not found</h1>
          <p className="muted" style={{ marginBottom: 16 }}>
            {error || 'This conversation link is invalid or has expired.'}
          </p>
          <Link href="/chat" className="btn btn-primary">
            ← Back to chat launcher
          </Link>
        </div>
      </div>
    );
  }

  const disabled = DISABLED_STATUSES.includes(view.status);
  const humanInvolved = view.status === 'human' || view.status === 'handed_off';
  const initial = (view.brand || 'D').trim().charAt(0).toUpperCase();
  const subtitle = disabled
    ? 'Chat closed'
    : view.status === 'human'
      ? 'Support specialist joined'
      : view.status === 'handed_off'
        ? 'Connecting you to a specialist…'
        : 'online · replies right away';

  const statusNote =
    view.status === 'closed_optout'
      ? 'You have opted out of messages. STOP is saved with the courier.'
      : view.status === 'closed_abuse'
        ? 'This chat is closed.'
        : view.status === 'handed_off'
          ? 'No reply yet? A support specialist will pick this up shortly.'
          : view.status === 'human'
            ? 'You are now chatting with a support specialist.'
            : '';

  return (
    <div className="wa-page">
      <div className="wa-shell">
        <header className="wa-header">
          <Link href="/chat" className="wa-back" aria-label="Back to chats">
            ←
          </Link>
          <div className="wa-avatar" aria-hidden="true">
            {initial}
          </div>
          <div className="wa-title">
            <strong>{view.brand}</strong>
            <span>
              {view.item} · {subtitle}
            </span>
          </div>
          <span className="wa-lang">{LANG_SHORT[view.language] || 'EN'}</span>
        </header>

        <div className="wa-body" ref={bodyRef}>
          <div className="wa-day">{fmtDateTime(view.messages[0]?.at || Date.now()).split(',')[0]}</div>
          <div className="wa-note">
            Demo WhatsApp chat for order <strong>{view.awb}</strong> · Hi {view.customer_name}, this is{' '}
            {view.brand}&apos;s delivery assistant.
          </div>

          {view.messages.map((m) => (
            <div key={m.id} className={`wa-bubble ${m.role === 'customer' ? 'wa-customer' : 'wa-agent'}`}>
              {m.text}
              <span className="wa-meta">
                {fmtTime(m.at)}
                {m.role === 'customer' ? ' ✓✓' : ''}
              </span>
            </div>
          ))}

          {sending && (
            <div className="wa-typing" aria-label="Assistant is typing">
              <i />
              <i />
              <i />
            </div>
          )}

          {!sending && statusNote && <div className="wa-note">{statusNote}</div>}

          {!sending && view.status === 'closed_resolved' && (
            <div className="wa-note">This chat is closed, but you can still send a new message if you need help.</div>
          )}
          {!sending && view.status === 'closed_rto' && (
            <div className="wa-note">This chat is closed. Send a new message if you have a question about your order.</div>
          )}
        </div>

        {sendError && (
          <div className="alert alert-error" style={{ margin: '8px 10px 0' }}>
            {sendError}
          </div>
        )}

        {disabled ? (
          <div className="wa-closed">
            {view.status === 'closed_optout'
              ? 'You opted out with STOP. This chat can no longer be messaged.'
              : 'This chat was closed by the support team.'}
          </div>
        ) : (
          <form className="wa-composer" onSubmit={send}>
            <textarea
              rows={1}
              placeholder={humanInvolved ? 'Message support…' : 'Type a message'}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              aria-label="Message"
              maxLength={2000}
            />
            <button type="submit" className="wa-send" disabled={!text.trim() || sending} aria-label="Send message">
              ➤
            </button>
          </form>
        )}
        <div className="wa-foot">
          Automated assistant · never shares refunds or discounts · reply STOP to opt out
        </div>
      </div>
    </div>
  );
}
