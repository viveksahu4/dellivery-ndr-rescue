/** Shared helpers for Next.js route handlers. */
import { NextResponse } from 'next/server';
import { ServiceError } from './services/conversations';
import { TmsError } from './tms/client';
import { requireOps } from './auth';
import { logError } from './logger';

export function jsonOk<T>(data: T, init?: ResponseInit): NextResponse {
  return NextResponse.json(data as object, init);
}

export function jsonError(
  status: number,
  code: string,
  message: string,
  extra?: Record<string, unknown>,
): NextResponse {
  return NextResponse.json({ error: { code, message, ...(extra || {}) } }, { status });
}

export async function readJsonBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const data = await req.json();
    if (data && typeof data === 'object' && !Array.isArray(data)) return data as Record<string, unknown>;
    return null;
  } catch {
    return null;
  }
}

export function errorResponse(err: unknown): NextResponse {
  if (err instanceof ServiceError) {
    return jsonError(err.status, err.code, err.message);
  }
  if (err instanceof TmsError) {
    const status = err.status === 401 || err.status === 403 ? 401 : err.status === 429 ? 429 : 502;
    return jsonError(status, err.code || 'TMS_ERROR', err.message || 'TMS request failed');
  }
  const anyErr = err as { status?: number; code?: string; message?: string };
  if (anyErr && typeof anyErr.status === 'number' && anyErr.code) {
    return jsonError(anyErr.status, anyErr.code, anyErr.message || 'Request failed');
  }
  logError('api.unhandled_error', { error: err instanceof Error ? err.message : String(err) });
  return jsonError(500, 'INTERNAL_ERROR', 'Something went wrong on our side');
}

/** Returns the ops username, or a 401 NextResponse to return directly. */
export function opsGuard(req: Request): { user: string } | { response: NextResponse } {
  const user = requireOps(req);
  if (!user) return { response: jsonError(401, 'UNAUTHORIZED', 'Ops login required') };
  return { user };
}

export function clientIp(req: Request): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    'local'
  );
}
