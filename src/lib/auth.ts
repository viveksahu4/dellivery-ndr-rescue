/** Ops console auth: signed HttpOnly cookie session (no external dependency). */
import crypto from 'node:crypto';
import { getConfig } from './config';

export const OPS_COOKIE = 'dlv_ops_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

function b64url(buf: Buffer | string): string {
  return Buffer.from(buf).toString('base64url');
}

function sign(payload: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

function timingSafeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) {
    // Still compare equal-length dummy buffers to keep timing flat.
    crypto.timingSafeEqual(ba, ba);
    return false;
  }
  return crypto.timingSafeEqual(ba, bb);
}

export function createSession(username: string, now: number = Date.now()): string {
  const cfg = getConfig();
  const exp = now + SESSION_TTL_MS;
  const payload = b64url(JSON.stringify({ u: username, exp }));
  return `${payload}.${sign(payload, cfg.authSecret)}`;
}

export function verifySession(token: string | undefined | null, now: number = Date.now()): { username: string } | null {
  if (!token) return null;
  const cfg = getConfig();
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = sign(payload, cfg.authSecret);
  if (!timingSafeEqual(sig, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { u?: string; exp?: number };
    if (!data.u || !data.exp || data.exp < now) return null;
    return { username: String(data.u) };
  } catch {
    return null;
  }
}

export function checkOpsCredentials(username: string, password: string): boolean {
  const cfg = getConfig();
  // Compare both fields unconditionally.
  const uOk = timingSafeEqual(String(username || ''), cfg.opsUsername);
  const pOk = timingSafeEqual(String(password || ''), cfg.opsPassword);
  return uOk && pOk;
}

export function parseCookies(header: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

export function opsUserFromRequest(req: Request): string | null {
  const cookies = parseCookies(req.headers.get('cookie'));
  const session = verifySession(cookies[OPS_COOKIE]);
  return session?.username || null;
}

export function requireOps(req: Request): string | null {
  return opsUserFromRequest(req);
}

export function sessionCookie(
  token: string,
  opts: { maxAgeSec?: number; secure?: boolean } = {},
): string {
  const parts = [
    `${OPS_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${opts.maxAgeSec ?? Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (opts.secure) parts.push('Secure');
  return parts.join('; ');
}

export function clearSessionCookie(): string {
  return `${OPS_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}
