'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { REASON_LABELS, apiJson, fmtRelative, outcomeMeta, statusMeta } from './format';

interface ChatItem {
  id: string;
  awb: string;
  brand: string;
  reason_code: string;
  language: string;
  status: string;
  outcome: string;
  customer: string;
  phone: string;
  created_at: number;
}

export function ChatLauncher() {
  const router = useRouter();
  const [items, setItems] = useState<ChatItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [awb, setAwb] = useState('');
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = await apiJson<{ items: ChatItem[] }>('/api/chat/start');
      if (cancelled) return;
      setLoading(false);
      if (res.ok && res.data) setItems(res.data.items || []);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function start(e: React.FormEvent) {
    e.preventDefault();
    const clean = awb.trim();
    if (!clean) return;
    setStarting(true);
    setError('');
    const res = await apiJson<{ conversation_id?: string }>('/api/chat/start', {
      method: 'POST',
      body: JSON.stringify({ awb: clean }),
    });
    setStarting(false);
    if (!res.ok || !res.data?.conversation_id) {
      setError(res.error || 'Could not start a chat for that AWB');
      return;
    }
    router.push(`/chat/${res.data.conversation_id}`);
  }

  return (
    <div className="chat-landing">
      <div className="chat-landing-head">
        <Link href="/" className="logo">
          <span className="logo-mark">DN</span>
          Dellivery NDR Rescue
        </Link>
        <div className="row">
          <Link href="/" className="btn btn-sm btn-ghost">
            Home
          </Link>
          <Link href="/ops" className="btn btn-sm">
            Ops console
          </Link>
        </div>
      </div>

      <div style={{ marginBottom: 22 }}>
        <h1 style={{ fontSize: 30, letterSpacing: '-0.03em', marginBottom: 8 }}>
          Customer chat <span style={{ color: 'var(--primary)' }}>demo</span>
        </h1>
        <p className="muted" style={{ maxWidth: 640 }}>
          Open a WhatsApp-style chat for any shipment that has an NDR. The agent greets the customer in
          their language, confirms the next step, and writes the outcome back to the TMS. Try replying as
          the customer in English, हिन्दी, Hinglish or தமிழ்.
        </p>
      </div>

      <div className="chat-launcher-grid">
        <div className="stack">
          <section className="card card-pad stack">
            <div>
              <h3 style={{ fontSize: 16, marginBottom: 4 }}>Open a chat by AWB</h3>
              <p className="muted small">
                If a conversation already exists for this AWB we reopen the latest one; otherwise we fetch
                its NDR from the TMS and start a fresh chat.
              </p>
            </div>
            <form onSubmit={start} className="row wrap">
              <input
                className="input grow"
                style={{ minWidth: 180 }}
                placeholder="e.g. DLV100000001"
                value={awb}
                onChange={(e) => setAwb(e.target.value)}
                aria-label="AWB number"
              />
              <button type="submit" className="btn btn-primary" disabled={!awb.trim() || starting}>
                {starting ? 'Opening…' : 'Start chat →'}
              </button>
            </form>
            {error && <div className="alert alert-error">{error}</div>}
            <div className="alert alert-info small">
              No AWB handy? Go to <Link href="/ops">Ops console → + New demo NDR</Link> to create a sandbox
              NDR in the hosted TMS, or pick one of the recent conversations on the right.
            </div>
          </section>

          <section className="card card-pad">
            <h3 style={{ fontSize: 15, marginBottom: 8 }}>Things to try</h3>
            <ul className="muted small" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}>
              <li>Address issue: send a house number, landmark and 6-digit pincode; try a 5-digit pincode first to see it rejected.</li>
              <li>Not reachable: ask for &ldquo;tomorrow morning&rdquo; or &ldquo;कल शाम&rdquo; and confirm with yes.</li>
              <li>COD not ready: say yes or ask &ldquo;Can I pay online?&rdquo; to switch to prepaid.</li>
              <li>Say &ldquo;I don&rsquo;t want it anymore&rdquo; to see the RTO confirmation.</li>
              <li>Send STOP to opt out, or ask for a refund to see the no-promise policy.</li>
            </ul>
          </section>
        </div>

        <section className="stack">
          <div className="row-between">
            <h3 style={{ fontSize: 16 }}>Recent conversations</h3>
            <span className="muted small">{loading ? 'Loading…' : `${items.length} shown`}</span>
          </div>
          {!loading && items.length === 0 && (
            <div className="card card-pad empty-state">
              <strong>No conversations yet</strong>
              Create a sandbox NDR from the ops console or start one by AWB.
            </div>
          )}
          {items.map((c) => {
            const sm = statusMeta(c.status);
            const om = outcomeMeta(c.outcome);
            return (
              <Link key={c.id} href={`/chat/${c.id}`} className="conv-pick">
                <div className="row-between">
                  <strong>
                    {c.customer} · {c.brand}
                  </strong>
                  <span className="muted small">{fmtRelative(c.created_at)}</span>
                </div>
                <div className="row-between wrap" style={{ gap: 6 }}>
                  <span className="mono">
                    {c.awb} · {c.phone}
                  </span>
                  <span className="row" style={{ gap: 5 }}>
                    <span className="badge badge-gray no-dot">{LANG_FLAG[c.language] || c.language}</span>
                    <span className={`badge ${sm.cls}`}>{sm.label}</span>
                    <span className={`badge ${om.cls}`}>{om.label}</span>
                  </span>
                </div>
                <span style={{ display: 'block', marginTop: 4 }}>
                  {REASON_LABELS[c.reason_code] || c.reason_code}
                </span>
              </Link>
            );
          })}
        </section>
      </div>
    </div>
  );
}

const LANG_FLAG: Record<string, string> = {
  en: 'EN',
  hi: 'हि',
  hinglish: 'HI-EN',
  ta: 'த',
};
