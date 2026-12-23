'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { ConversationSummary, Metrics } from '@/lib/types';
import {
  LANG_LABELS,
  OUTCOME_OPTIONS,
  REASON_LABELS,
  REASON_OPTIONS,
  STATUS_OPTIONS,
  apiJson,
  fmtDuration,
  fmtInr,
  fmtRelative,
  outcomeMeta,
  statusMeta,
} from './format';

interface ListResponse {
  items: ConversationSummary[];
  total: number;
}

interface BrandConfigsResponse {
  items: Array<{ brand: string }>;
}

const SANDBOX_REASONS = REASON_OPTIONS;

export function OpsDashboard() {
  const router = useRouter();
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [items, setItems] = useState<ConversationSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [brands, setBrands] = useState<string[]>([]);
  const [firstLoad, setFirstLoad] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [live, setLive] = useState(true);
  const [tick, setTick] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  // Filters
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [reason, setReason] = useState('');
  const [brand, setBrand] = useState('');
  const [language, setLanguage] = useState('');
  const [outcome, setOutcome] = useState('');
  const [sort, setSort] = useState('recent');

  // New demo NDR panel
  const [showNew, setShowNew] = useState(false);
  const [newReason, setNewReason] = useState('ADDRESS_ISSUE');
  const [newLang, setNewLang] = useState('en');
  const [newName, setNewName] = useState('');

  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load(silent: boolean) {
      if (!silent) setFirstLoad(true);
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (status) params.set('status', status);
      if (reason) params.set('reason', reason);
      if (brand) params.set('brand', brand);
      if (language) params.set('language', language);
      if (outcome) params.set('outcome', outcome);
      if (sort) params.set('sort', sort);
      params.set('limit', '200');
      const [listRes, metricsRes, brandsRes] = await Promise.all([
        apiJson<ListResponse>(`/api/conversations?${params.toString()}`),
        apiJson<{ metrics: Metrics }>('/api/metrics'),
        apiJson<BrandConfigsResponse>('/api/brand-configs'),
      ]);
      if (cancelled) return;
      if (listRes.ok && listRes.data) {
        setItems(listRes.data.items || []);
        setTotal(listRes.data.total ?? (listRes.data.items || []).length);
        setError('');
      } else {
        if (listRes.status === 401) {
          router.push('/login');
          return;
        }
        setError(listRes.error || 'Could not load conversations');
      }
      if (metricsRes.ok && metricsRes.data) setMetrics(metricsRes.data.metrics);
      if (brandsRes.ok && brandsRes.data) {
        setBrands((brandsRes.data.items || []).map((b) => b.brand));
      }
      setFirstLoad(false);
      setNow(Date.now());
    }
    load(!firstLoad);
    if (live) {
      timerRef.current = window.setInterval(() => load(true), 6000);
    }
    return () => {
      cancelled = true;
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, status, reason, brand, language, outcome, sort, live, tick]);

  const activeFilters = [q, status, reason, brand, language, outcome].filter(Boolean).length;
  const brandOptions = Array.from(new Set([...brands, ...items.map((i) => i.brand)].filter(Boolean))).sort();

  function clearFilters() {
    setQ('');
    setStatus('');
    setReason('');
    setBrand('');
    setLanguage('');
    setOutcome('');
    setSort('recent');
  }

  async function syncFeed() {
    setBusy('sync');
    setNotice('');
    setError('');
    const res = await apiJson<{ fetched: number; upserted: number; auto_started: number; pages: number }>(
      '/api/tms/sync',
      { method: 'POST', body: JSON.stringify({ status: 'open', max_pages: 1, per_page: 10, auto_start_limit: 0 }) },
    );
    setBusy(null);
    if (!res.ok) {
      setError(res.error || 'TMS sync failed');
      return;
    }
    setNotice(
      `TMS feed synced: ${res.data?.fetched ?? 0} NDRs fetched, ${res.data?.upserted ?? 0} cached, ${
        res.data?.auto_started ?? 0
      } chats started (auto-start is off by default).`,
    );
    setTick((t) => t + 1);
  }

  async function createSandboxNdr(e: React.FormEvent) {
    e.preventDefault();
    setBusy('new');
    setNotice('');
    setError('');
    const res = await apiJson<{
      ndr?: { awb?: string };
      conversation_id?: string | null;
      warning?: string;
    }>('/api/tms/sandbox-ndr', {
      method: 'POST',
      body: JSON.stringify({
        reason_code: newReason,
        language: newLang,
        customer_name: newName.trim() || undefined,
      }),
    });
    setBusy(null);
    if (!res.ok) {
      setError(res.error || 'Could not create a sandbox NDR');
      return;
    }
    if (res.data?.conversation_id) {
      router.push(`/ops/conversations/${res.data.conversation_id}`);
      return;
    }
    setNotice(
      res.data?.warning ||
        `Created sandbox NDR ${res.data?.ndr?.awb || ''} in TMS, but could not open a chat for it.`,
    );
    setTick((t) => t + 1);
  }

  const m = metrics;

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>Rescue desk</h1>
          <p>Live view of every failed-delivery conversation and the outcomes written back to the TMS.</p>
        </div>
        <div className="row wrap">
          <button type="button" className="btn btn-sm" onClick={() => setLive((v) => !v)}>
            <span className={`live-dot${live ? '' : ' paused'}`} />
            {live ? 'Live · 6s' : 'Paused'}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setTick((t) => t + 1)}>
            Refresh
          </button>
          <button type="button" className="btn btn-sm" onClick={syncFeed} disabled={busy === 'sync'}>
            {busy === 'sync' ? 'Syncing…' : 'Sync TMS feed'}
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setShowNew((v) => !v)}>
            {showNew ? 'Close' : '+ New demo NDR'}
          </button>
        </div>
      </div>

      {showNew && (
        <form
          className="card card-pad"
          style={{ marginBottom: 16 }}
          onSubmit={createSandboxNdr}
        >
          <div className="row-between wrap" style={{ marginBottom: 10 }}>
            <strong>Create a sandbox NDR in the hosted TMS and open its chat</strong>
            <span className="muted small">
              Uses the server&apos;s configured TMS key. Requires <span className="mono">TMS_API_KEY</span>.
            </span>
          </div>
          <div className="row wrap" style={{ alignItems: 'flex-end' }}>
            <div className="field" style={{ minWidth: 190 }}>
              <label htmlFor="new-reason">Failure reason</label>
              <select
                id="new-reason"
                className="select"
                value={newReason}
                onChange={(e) => setNewReason(e.target.value)}
              >
                {SANDBOX_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {REASON_LABELS[r] || r}
                  </option>
                ))}
              </select>
            </div>
            <div className="field" style={{ minWidth: 140 }}>
              <label htmlFor="new-lang">Customer language</label>
              <select id="new-lang" className="select" value={newLang} onChange={(e) => setNewLang(e.target.value)}>
                {Object.entries(LANG_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div className="field" style={{ minWidth: 190, flex: 1 }}>
              <label htmlFor="new-name">Customer name (optional)</label>
              <input
                id="new-name"
                className="input"
                placeholder="e.g. Asha"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                maxLength={40}
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy === 'new'}>
              {busy === 'new' ? 'Creating…' : 'Create & open'}
            </button>
          </div>
        </form>
      )}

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

      <section className="metrics-grid" aria-label="Rescue metrics">
        <div className="metric-card highlight">
          <div className="label">Rescued %</div>
          <div className="value">{m ? `${m.rescued_pct}%` : '—'}</div>
          <div className="sub">{m ? `${m.rescued} of ${m.contacted} contacted` : 'loading…'}</div>
        </div>
        <div className="metric-card">
          <div className="label">Resolved</div>
          <div className="value">{m ? m.resolved : '—'}</div>
          <div className="sub">{m ? `${m.rto_confirmed} RTO · ${m.opted_out} opt-out` : ' '}</div>
        </div>
        <div className="metric-card">
          <div className="label">Contacted</div>
          <div className="value">{m ? m.contacted : '—'}</div>
          <div className="sub">{m ? `${m.active} active · ${m.reminder_sent} reminded` : ' '}</div>
        </div>
        <div className="metric-card">
          <div className="label">Time to resolve</div>
          <div className="value">{m ? (m.median_time_to_resolve_ms === null ? '—' : fmtDuration(m.median_time_to_resolve_ms)) : '—'}</div>
          <div className="sub">median, start → resolved</div>
        </div>
        <div className="metric-card">
          <div className="label">₹ / rescued order</div>
          <div className="value">{m ? (m.cost_per_rescue_inr === null ? '—' : fmtInr(m.cost_per_rescue_inr)) : '—'}</div>
          <div className="sub">{m ? `total spend ${fmtInr(m.cost_total_inr)}` : ' '}</div>
        </div>
        <div className={`metric-card${(m?.human_queue || 0) > 0 ? ' warn' : ''}`}>
          <div className="label">Human queue</div>
          <div className="value">{m ? m.human_queue : '—'}</div>
          <div className="sub">needs an ops reply</div>
        </div>
      </section>

      {m && (
        <div className="secondary-stats">
          <span>
            Avg outbound <b>{m.avg_outbound_messages}</b>/chat
          </span>
          <span>
            Total messages <b>{m.total_messages}</b>
          </span>
          <span>
            RTO confirmed <b>{m.rto_confirmed}</b>
          </span>
          <span>
            Opted out <b>{m.opted_out}</b>
          </span>
          <span>
            Closed politely <b>{m.by_outcome.close_politely || 0}</b>
          </span>
          <span>
            Offline eval <b>{m.eval_accuracy === null || m.eval_accuracy === undefined ? 'not run' : `${Math.round(m.eval_accuracy * 1000) / 10}%`}</b>
          </span>
        </div>
      )}

      <div className="toolbar">
        <input
          className="input"
          placeholder="Search AWB, customer, brand, city…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search conversations"
        />
        <select className="select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
          <option value="">All statuses</option>
          {STATUS_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {statusMeta(s).label}
            </option>
          ))}
        </select>
        <select className="select" value={outcome} onChange={(e) => setOutcome(e.target.value)} aria-label="Filter by outcome">
          <option value="">All outcomes</option>
          {OUTCOME_OPTIONS.map((o) => (
            <option key={o} value={o}>
              {outcomeMeta(o).label}
            </option>
          ))}
        </select>
        <select className="select" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Filter by failure reason">
          <option value="">All reasons</option>
          {REASON_OPTIONS.map((r) => (
            <option key={r} value={r}>
              {REASON_LABELS[r] || r}
            </option>
          ))}
        </select>
        <select className="select" value={brand} onChange={(e) => setBrand(e.target.value)} aria-label="Filter by brand">
          <option value="">All brands</option>
          {brandOptions.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
        <select className="select" value={language} onChange={(e) => setLanguage(e.target.value)} aria-label="Filter by language">
          <option value="">All languages</option>
          {Object.entries(LANG_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select className="select" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort conversations">
          <option value="recent">Recently updated</option>
          <option value="created">Newest first</option>
          <option value="oldest">Oldest first</option>
        </select>
        {activeFilters > 0 && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={clearFilters}>
            Clear {activeFilters} filter{activeFilters > 1 ? 's' : ''}
          </button>
        )}
        <span className="muted small" style={{ marginLeft: 'auto' }}>
          {total} conversation{total === 1 ? '' : 's'}
        </span>
      </div>

      <div className="table-wrap">
        {firstLoad ? (
          <div className="loading">Loading conversations…</div>
        ) : items.length === 0 ? (
          <div className="empty-state">
            <strong>No conversations match</strong>
            {activeFilters > 0 ? (
              <span>
                Try clearing filters, or{' '}
                <button type="button" className="btn btn-sm" onClick={clearFilters}>
                  show all
                </button>
              </span>
            ) : (
              <span>
                Start a customer chat from the <a href="/chat">chat launcher</a>, sync the TMS feed, or create a
                demo NDR above.
              </span>
            )}
          </div>
        ) : (
          <table className="conv-table">
            <thead>
              <tr>
                <th>Customer / AWB</th>
                <th>Brand</th>
                <th>Failure reason</th>
                <th>Lang</th>
                <th>Status</th>
                <th>Outcome</th>
                <th>Last message</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {items.map((c) => {
                const sm = statusMeta(c.status);
                const om = outcomeMeta(c.outcome);
                return (
                  <tr
                    key={c.id}
                    tabIndex={0}
                    onClick={() => router.push(`/ops/conversations/${c.id}`)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') router.push(`/ops/conversations/${c.id}`);
                    }}
                  >
                    <td className="awb-cell">
                      <strong>{c.customer.name}</strong>
                      <span className="mono">
                        {c.awb} · {c.customer.phone}
                      </span>
                    </td>
                    <td>{c.brand}</td>
                    <td>
                      <span className="small">{REASON_LABELS[c.reason_code] || c.reason_code}</span>
                      {c.city && <div className="muted small">{c.city}</div>}
                    </td>
                    <td>
                      <span className="badge badge-gray no-dot">{c.language}</span>
                    </td>
                    <td>
                      <span className={`badge ${sm.cls}`}>{sm.label}</span>
                      {c.handoff_reason && c.status === 'handed_off' && (
                        <div className="muted small" style={{ marginTop: 3 }}>
                          {c.handoff_reason === 'no_reply_after_reminder' ? 'no reply' : c.handoff_reason}
                        </div>
                      )}
                    </td>
                    <td>
                      <span className={`badge ${om.cls}`}>{om.label}</span>
                      {c.rescued && (
                        <div className="small" style={{ color: '#0b6b4f', fontWeight: 700, marginTop: 3 }}>
                          ★ rescued
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="last-msg small">{c.last_message || <span className="muted">No messages yet</span>}</div>
                    </td>
                    <td className="small muted" style={{ whiteSpace: 'nowrap' }}>
                      {fmtRelative(c.updated_at, now)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </main>
  );
}
