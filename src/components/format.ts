/** Client-safe presentation helpers. */
import type { ConversationStatus, OutcomeAction } from '@/lib/types';

export function fmtDateTime(ms: number | string | null | undefined): string {
  if (!ms) return '—';
  const d = typeof ms === 'string' ? new Date(ms) : new Date(ms);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function fmtTime(ms: number | null | undefined): string {
  if (!ms) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
}

export function fmtRelative(ms: number | null | undefined, now: number = Date.now()): string {
  if (!ms) return '—';
  const diff = Math.max(0, now - ms);
  if (diff < 60_000) return 'just now';
  const min = Math.floor(diff / 60_000);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const days = Math.floor(hr / 24);
  return `${days}d ago`;
}

export function fmtDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—';
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))}s`;
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `${min}m ${Math.round((ms % 60_000) / 1000)}s`;
  const hr = Math.floor(min / 60);
  return `${hr}h ${min % 60}m`;
}

export function fmtInr(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  return `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

const STATUS_META: Record<string, { label: string; cls: string }> = {
  active: { label: 'Bot active', cls: 'badge-green' },
  human: { label: 'Human takeover', cls: 'badge-purple' },
  handed_off: { label: 'Needs human', cls: 'badge-amber' },
  write_failed: { label: 'Write failed', cls: 'badge-red' },
  closed_resolved: { label: 'Resolved', cls: 'badge-green' },
  closed_rto: { label: 'RTO confirmed', cls: 'badge-gray' },
  closed_optout: { label: 'Opted out', cls: 'badge-gray' },
  closed_abuse: { label: 'Closed (abuse)', cls: 'badge-red' },
};

export function statusMeta(status: string): { label: string; cls: string } {
  return STATUS_META[status] || { label: status.replace(/_/g, ' '), cls: 'badge-gray' };
}

const OUTCOME_META: Record<string, { label: string; cls: string }> = {
  pending: { label: 'Pending', cls: 'badge-blue' },
  reattempt: { label: 'Re-attempt', cls: 'badge-green' },
  address_update: { label: 'Address updated', cls: 'badge-green' },
  prepaid: { label: 'Prepaid', cls: 'badge-green' },
  rto: { label: 'RTO', cls: 'badge-gray' },
  opt_out: { label: 'Opt-out', cls: 'badge-gray' },
  no_reply: { label: 'No reply', cls: 'badge-amber' },
  close_politely: { label: 'Closed politely', cls: 'badge-gray' },
  redirect: { label: 'Redirected', cls: 'badge-blue' },
  no_promise: { label: 'No-promise reply', cls: 'badge-purple' },
};

export function outcomeMeta(action: string | null | undefined): { label: string; cls: string } {
  const key = action || 'pending';
  return OUTCOME_META[key] || { label: key.replace(/_/g, ' '), cls: 'badge-gray' };
}

export const REASON_OPTIONS = [
  'ADDRESS_ISSUE',
  'CUSTOMER_NOT_REACHABLE',
  'COD_NOT_READY',
  'CUSTOMER_REFUSED',
  'FUTURE_DELIVERY_REQUESTED',
];

export const REASON_LABELS: Record<string, string> = {
  ADDRESS_ISSUE: 'Address issue',
  CUSTOMER_NOT_REACHABLE: 'Not reachable',
  COD_NOT_READY: 'COD not ready',
  CUSTOMER_REFUSED: 'Refused delivery',
  FUTURE_DELIVERY_REQUESTED: 'Future delivery',
};

export const STATUS_OPTIONS: ConversationStatus[] = [
  'active',
  'human',
  'handed_off',
  'write_failed',
  'closed_resolved',
  'closed_rto',
  'closed_optout',
  'closed_abuse',
];

export const OUTCOME_OPTIONS: OutcomeAction[] = [
  'pending',
  'reattempt',
  'address_update',
  'prepaid',
  'rto',
  'opt_out',
  'no_reply',
  'close_politely',
  'redirect',
  'no_promise',
];

export const LANG_LABELS: Record<string, string> = {
  en: 'English',
  hi: 'हिन्दी',
  hinglish: 'Hinglish',
  ta: 'தமிழ்',
};

export function prettyType(type: string): string {
  return type.replace(/[._]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export async function apiJson<T = unknown>(
  url: string,
  opts: RequestInit = {},
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  try {
    const res = await fetch(url, {
      ...opts,
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      cache: 'no-store',
    });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (!res.ok) {
      const errObj = (body as { error?: { message?: string; code?: string } } | null)?.error;
      return { ok: false, status: res.status, data: body as T, error: errObj?.message || `Request failed (${res.status})` };
    }
    return { ok: true, status: res.status, data: body as T };
  } catch (err) {
    return { ok: false, status: 0, data: null, error: err instanceof Error ? err.message : 'Network error' };
  }
}
