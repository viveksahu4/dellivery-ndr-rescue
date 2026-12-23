/**
 * PII helpers. Everything that leaves the process to an LLM or a log line goes
 * through these. Full values stay in the local database for authenticated ops.
 */
import type { NdrEvent } from './types';

export function digitsOnly(s: string | undefined | null): string {
  return (s || '').replace(/\D/g, '');
}

export function maskPhone(phone: string | undefined | null): string {
  const d = digitsOnly(phone);
  if (!d) return '••••';
  const last = d.slice(-4);
  return `${'•'.repeat(Math.max(2, d.length - 4))}${last}`;
}

export function maskName(name: string | undefined | null): string {
  const n = (name || '').trim();
  if (!n) return 'Customer';
  const parts = n.split(/\s+/);
  const first = parts[0];
  return `${first.slice(0, 1)}${'•'.repeat(Math.max(2, first.length - 1))}${
    parts.length > 1 ? ` ${parts.slice(1).map((p) => `${p.slice(0, 1)}.`).join(' ')}` : ''
  }`;
}

/** For UI/log display: keep the first name only. */
export function shortName(name: string | undefined | null): string {
  const n = (name || '').trim();
  if (!n) return '';
  return n.split(/\s+/)[0];
}

export function maskPincode(pin: string | undefined | null): string {
  const d = digitsOnly(pin);
  if (!d) return '••••••';
  if (d.length <= 2) return '•'.repeat(d.length);
  return `${'•'.repeat(d.length - 2)}${d.slice(-2)}`;
}

export function maskAddressLine(line1: string | undefined | null): string {
  const s = (line1 || '').trim();
  if (!s) return '••••';
  const house = s.match(/^[A-Za-z0-9\-/]+/);
  return house ? `${house[0]} ••••••` : '••••••';
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Mask PII in free text before it is sent to a third-party LLM or written to a
 * log. Uses the known NDR values plus generic patterns for phone numbers,
 * pincodes, e-mails and address-like spans in English / Hindi / Tamil.
 */
export function maskPiiInText(text: string, ndr?: Partial<NdrEvent> | null): string {
  let out = text || '';
  if (ndr) {
    const name = ndr.customer?.name || '';
    const phone = digitsOnly(ndr.customer?.phone);
    const addr = ndr.address;
    if (name) {
      for (const part of name.split(/\s+/).filter((p) => p.length >= 2)) {
        out = out.replace(new RegExp(`\\b${escapeRegExp(part)}\\b`, 'gi'), '[NAME]');
      }
    }
    if (phone) {
      out = out.replace(new RegExp(escapeRegExp(phone), 'g'), '[PHONE]');
      const last10 = phone.slice(-10);
      if (last10.length === 10) out = out.replace(new RegExp(escapeRegExp(last10), 'g'), '[PHONE]');
    }
    if (addr?.line1) {
      out = out.replace(new RegExp(escapeRegExp(addr.line1), 'gi'), '[ADDRESS]');
    }
    // Also mask distinctive pieces of the existing address / landmark.
    for (const chunk of (addr?.line1 || '').split(/[,\n]/).map((s) => s.trim())) {
      if (chunk.length >= 5 && !/^\d+$/.test(chunk)) {
        out = out.replace(new RegExp(escapeRegExp(chunk), 'gi'), '[ADDRESS]');
      }
    }
    if (addr?.pincode) out = out.replace(new RegExp(escapeRegExp(addr.pincode), 'g'), '[PIN]');
  }
  // E-mails
  out = out.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL]');
  // Long digit runs (phone numbers, UPI IDs with numbers, etc.)
  out = out.replace(/(?:\+?91[\s-]?)?\b\d{10}\b/g, '[PHONE]');
  // 6-digit pincodes
  out = out.replace(/\b\d{6}\b/g, '[PIN]');
  // Address-like spans: from a house/street cue to the end of the clause.
  out = out.replace(
    /\b(?:flat|house|plot|apartment|apt|building|floor|door\s*no\.?|h\.?\s*no\.?|road|street|nagar|colony|lane|sector|cross|block)\b[^.!?\n]{2,90}/gi,
    '[ADDRESS]',
  );
  out = out.replace(
    /(?:पता|मकान|फ्लैट|गली|नगर|कॉलोनी|सेक्टर)[^।.!\n]{1,80}/g,
    '[ADDRESS]',
  );
  out = out.replace(/(?:முகவரி|வீடு|தெரு|நகர்|குடியிருப்பு)[^.!?\n]{1,80}/g, '[ADDRESS]');
  return out;
}

/** Structured log sanitizer: never prints known secret keys or full PII fields. */
export function sanitizeForLog(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[deep]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return maskPiiInText(value);
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => sanitizeForLog(v, depth + 1));
  const obj = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (/key|token|secret|password|authorization/i.test(k)) {
      out[k] = '[REDACTED]';
    } else if (/^(text|message)$/i.test(k) && typeof v === 'string') {
      out[k] = maskPiiInText(v).slice(0, 500);
    } else {
      out[k] = sanitizeForLog(v, depth + 1);
    }
  }
  return out;
}
