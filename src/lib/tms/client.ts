/**
 * Thin, resilient client for the Dellivery TMS sandbox.
 *
 *  - per-key sliding-window rate limiter (stays under the 30 req/min limit)
 *  - retries with exponential backoff + jitter for 5xx / 429 / transport errors
 *  - honours Retry-After on 429
 *  - every write carries a stable Idempotency-Key and is reconciled against the
 *    shipment after an ambiguous failure ("response lost after the write applied")
 *  - pagination helpers for the NDR feed
 */
import { getConfig } from '../config';
import type { NdrEvent, TmsNextAttempt, TmsShipment } from '../types';

export type TmsEmitFn = (e: { type: string; detail?: string; data?: Record<string, unknown> }) => void | Promise<void>;

export interface RateLimiterOptions {
  limit: number;
  windowMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export class RateLimiter {
  private states = new Map<string, { times: number[]; blockedUntil: number; chain: Promise<void> }>();
  private limit: number;
  private windowMs: number;
  private now: () => number;
  private sleep: (ms: number) => Promise<void>;

  constructor(opts: RateLimiterOptions) {
    this.limit = Math.max(1, opts.limit);
    this.windowMs = opts.windowMs ?? 60_000;
    this.now = opts.now ?? (() => Date.now());
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, Math.max(0, ms))));
  }

  private state(key: string) {
    let s = this.states.get(key);
    if (!s) {
      s = { times: [], blockedUntil: 0, chain: Promise.resolve() };
      this.states.set(key, s);
    }
    return s;
  }

  /** Resolves when the caller may issue one request. Serialised per key. */
  async acquire(key: string): Promise<void> {
    const s = this.state(key);
    const previous = s.chain;
    let release!: () => void;
    s.chain = new Promise<void>((res) => {
      release = res;
    });
    await previous;
    try {
      for (;;) {
        const t = this.now();
        s.times = s.times.filter((x) => t - x < this.windowMs);
        const waitBlock = s.blockedUntil - t;
        if (waitBlock > 0) {
          await this.sleep(waitBlock);
          continue;
        }
        if (s.times.length >= this.limit) {
          const wait = this.windowMs - (t - s.times[0]) + 25;
          await this.sleep(wait);
          continue;
        }
        s.times.push(t);
        return;
      }
    } finally {
      release();
    }
  }

  /** Called after a 429: blocks the key for the server-provided Retry-After. */
  penalize(key: string, retryAfterMs: number): void {
    const s = this.state(key);
    s.blockedUntil = Math.max(s.blockedUntil, this.now() + Math.max(0, retryAfterMs));
  }

  snapshot(key: string): { used: number; blockedForMs: number } {
    const s = this.state(key);
    const t = this.now();
    return {
      used: s.times.filter((x) => t - x < this.windowMs).length,
      blockedForMs: Math.max(0, s.blockedUntil - t),
    };
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __dlvLimiter: RateLimiter | undefined;
}

export function getSharedLimiter(): RateLimiter {
  if (!globalThis.__dlvLimiter) {
    globalThis.__dlvLimiter = new RateLimiter({ limit: getConfig().tmsRateLimitPerMin });
  }
  return globalThis.__dlvLimiter;
}

export class TmsError extends Error {
  status: number;
  code: string;
  ambiguous: boolean;
  retryAfterMs?: number;
  constructor(opts: { status?: number; code: string; message: string; ambiguous?: boolean; retryAfterMs?: number }) {
    super(opts.message);
    this.name = 'TmsError';
    this.status = opts.status ?? 0;
    this.code = opts.code;
    this.ambiguous = Boolean(opts.ambiguous);
    this.retryAfterMs = opts.retryAfterMs;
  }
}

class TmsTransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TmsTransportError';
  }
}

interface HttpResult {
  status: number;
  data: any;
  headers: Headers;
}

export interface TmsClientOptions {
  baseUrl: string;
  apiKey: string;
  maxRetries?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  limiter?: RateLimiter;
  onEvent?: TmsEmitFn;
  pincodeTtlMs?: number;
}

export interface TmsActionOutcome {
  ok: true;
  data: any;
  reconciled: boolean;
  attempts: number;
}

export interface PincodeInfo {
  pincode: string;
  valid: boolean;
  serviceable: boolean;
}

interface PincodeCacheEntry {
  info: PincodeInfo;
  at: number;
}

declare global {
  // eslint-disable-next-line no-var
  var __dlvPincodeCache: Map<string, PincodeCacheEntry> | undefined;
}

function pincodeCache(): Map<string, PincodeCacheEntry> {
  if (!globalThis.__dlvPincodeCache) globalThis.__dlvPincodeCache = new Map();
  return globalThis.__dlvPincodeCache;
}

function parseRetryAfter(headers: Headers | undefined): number | undefined {
  if (!headers) return undefined;
  const raw = headers.get('retry-after') || headers.get('Retry-After');
  if (!raw) return undefined;
  const secs = Number(raw);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const dt = Date.parse(raw);
  if (!Number.isNaN(dt)) return Math.max(0, dt - Date.now());
  return undefined;
}

function errorFromPayload(status: number, data: any): { code: string; message: string } {
  if (data && typeof data === 'object') {
    const e = data.error;
    if (e && typeof e === 'object') {
      return {
        code: String(e.code || `HTTP_${status}`),
        message: String(e.message || `TMS returned ${status}`),
      };
    }
    if (typeof data.message === 'string') {
      return { code: `HTTP_${status}`, message: data.message };
    }
  }
  return { code: `HTTP_${status}`, message: `TMS returned ${status}` };
}

export class TmsClient {
  readonly baseUrl: string;
  readonly apiKey: string;
  private maxRetries: number;
  private timeoutMs: number;
  private fetchImpl: typeof fetch;
  private sleep: (ms: number) => Promise<void>;
  private limiter: RateLimiter;
  private onEvent?: TmsEmitFn;
  private pincodeTtlMs: number;
  private rateKey: string;

  constructor(opts: TmsClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.apiKey = opts.apiKey;
    this.maxRetries = opts.maxRetries ?? getConfig().tmsMaxRetries;
    this.timeoutMs = opts.timeoutMs ?? 15_000;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, Math.max(0, ms))));
    this.limiter = opts.limiter ?? getSharedLimiter();
    this.onEvent = opts.onEvent;
    this.pincodeTtlMs = opts.pincodeTtlMs ?? 10 * 60 * 1000;
    this.rateKey = `${this.baseUrl}|${this.apiKey}`;
  }

  private emit(type: string, detail?: string, data?: Record<string, unknown>): void {
    try {
      const res = this.onEvent?.({ type, detail, data });
      if (res && typeof (res as Promise<void>).catch === 'function') {
        (res as Promise<void>).catch(() => undefined);
      }
    } catch {
      /* timeline logging must never break a TMS call */
    }
  }

  private backoffMs(attempt: number): number {
    const base = Math.min(4000, 250 * 2 ** attempt);
    return base + Math.floor(Math.random() * 150);
  }

  private async fetchOnce(
    method: string,
    path: string,
    body?: unknown,
    idempotencyKey?: string,
  ): Promise<HttpResult> {
    await this.limiter.acquire(this.rateKey);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
      Accept: 'application/json',
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new TmsTransportError(msg);
    }
    let text = '';
    try {
      text = await res.text();
    } catch (err) {
      throw new TmsTransportError(err instanceof Error ? err.message : 'response body lost');
    }
    let data: any = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    return { status: res.status, data, headers: res.headers };
  }

  /** GET with retries. 4xx (except 429) is terminal. */
  private async read(path: string): Promise<any> {
    let lastErr: TmsError | null = null;
    const total = this.maxRetries + 1;
    for (let attempt = 0; attempt < total; attempt++) {
      try {
        const r = await this.fetchOnce('GET', path);
        if (r.status >= 200 && r.status < 300) return r.data;
        if (r.status === 429) {
          const wait = parseRetryAfter(r.headers) ?? Math.min(5000, 1000 * (attempt + 1));
          this.limiter.penalize(this.rateKey, wait);
          this.emit('tms.rate_limited', `GET ${path.split('?')[0]} got 429; waiting ${Math.round(wait)}ms`);
          lastErr = new TmsError({
            status: 429,
            code: 'RATE_LIMITED',
            message: 'TMS rate limit reached',
            ambiguous: false,
            retryAfterMs: wait,
          });
          if (attempt < total - 1) await this.sleep(wait);
          continue;
        }
        if (r.status >= 500) {
          const e = errorFromPayload(r.status, r.data);
          lastErr = new TmsError({ status: r.status, code: e.code, message: e.message, ambiguous: true });
          this.emit('tms.read.retry', `GET ${path.split('?')[0]} -> ${r.status} (attempt ${attempt + 1}/${total})`);
          if (attempt < total - 1) await this.sleep(this.backoffMs(attempt));
          continue;
        }
        const e = errorFromPayload(r.status, r.data);
        throw new TmsError({ status: r.status, code: e.code, message: e.message });
      } catch (err) {
        if (err instanceof TmsError) {
          if (!err.ambiguous) throw err;
          lastErr = err;
          if (attempt >= total - 1) throw err;
          continue;
        }
        const msg = err instanceof Error ? err.message : String(err);
        lastErr = new TmsError({ code: 'TMS_UNREACHABLE', message: `TMS request failed: ${msg}`, ambiguous: true });
        this.emit('tms.read.retry', `GET ${path.split('?')[0]} transport error (attempt ${attempt + 1}/${total})`);
        if (attempt < total - 1) await this.sleep(this.backoffMs(attempt));
      }
    }
    throw lastErr ?? new TmsError({ code: 'UPSTREAM_UNAVAILABLE', message: 'TMS read failed', ambiguous: true });
  }

  /**
   * POST a write with a caller-supplied stable Idempotency-Key.
   * After any ambiguous failure (timeout / dropped connection / 5xx) we first
   * ask the TMS whether the write already landed; if not we retry the SAME key.
   */
  async write(
    action: string,
    awb: string,
    path: string,
    body: unknown,
    idempotencyKey: string,
    reconcile?: (shipment: TmsShipment) => boolean,
  ): Promise<TmsActionOutcome> {
    const total = this.maxRetries + 1;
    let lastErr: TmsError | null = null;
    let ambiguous = false;
    this.emit('tms.write.requested', `${action} requested for ${awb}`, {
      action,
      awb,
      idempotency_key: idempotencyKey,
    });

    const tryReconcile = async (): Promise<TmsActionOutcome | null> => {
      if (!reconcile) return null;
      try {
        const shipment = await this.getShipment(awb);
        if (reconcile(shipment)) {
          this.emit('tms.write.reconciled', `${action} confirmed on ${awb} by reading the shipment back`, {
            action,
            awb,
            idempotency_key: idempotencyKey,
          });
          return { ok: true, data: shipment, reconciled: true, attempts: 0 };
        }
      } catch {
        /* reconciliation is best-effort; the retry below still carries the key */
      }
      return null;
    };

    for (let attempt = 0; attempt < total; attempt++) {
      try {
        const r = await this.fetchOnce('POST', path, body, idempotencyKey);
        if (r.status >= 200 && r.status < 300) {
          this.emit('tms.write.succeeded', `${action} succeeded for ${awb}`, {
            action,
            awb,
            idempotency_key: idempotencyKey,
            attempt: attempt + 1,
          });
          return { ok: true, data: r.data, reconciled: false, attempts: attempt + 1 };
        }
        if (r.status === 429) {
          const wait = parseRetryAfter(r.headers) ?? Math.min(5000, 1000 * (attempt + 1));
          this.limiter.penalize(this.rateKey, wait);
          this.emit('tms.rate_limited', `${action} on ${awb} got 429; waiting ${Math.round(wait)}ms`);
          lastErr = new TmsError({
            status: 429,
            code: 'RATE_LIMITED',
            message: 'TMS rate limit reached',
            ambiguous: false,
            retryAfterMs: wait,
          });
          if (attempt < total - 1) await this.sleep(wait);
          continue;
        }
        if (r.status >= 500) {
          const e = errorFromPayload(r.status, r.data);
          ambiguous = true;
          lastErr = new TmsError({ status: r.status, code: e.code, message: e.message, ambiguous: true });
        } else {
          const e = errorFromPayload(r.status, r.data);
          const err = new TmsError({ status: r.status, code: e.code, message: e.message });
          this.emit('tms.write.rejected', `${action} on ${awb} rejected: ${e.code}`, {
            action,
            awb,
            idempotency_key: idempotencyKey,
            status: r.status,
            code: e.code,
          });
          throw err;
        }
      } catch (err) {
        if (err instanceof TmsError && !err.ambiguous) throw err;
        const msg = err instanceof Error ? err.message : String(err);
        ambiguous = true;
        lastErr =
          err instanceof TmsError
            ? err
            : new TmsError({
                code: 'TMS_UNREACHABLE',
                message: `TMS write failed: ${msg}`,
                ambiguous: true,
              });
      }

      // Ambiguous failure. The write may have succeeded even though we never
      // saw the response: reconcile before retrying.
      this.emit(
        'tms.write.ambiguous',
        `${action} on ${awb} had an ambiguous failure (${lastErr?.code ?? 'UNKNOWN'}); reconciling`,
        { action, awb, idempotency_key: idempotencyKey },
      );
      await this.sleep(200 + attempt * 150);
      const rec = await tryReconcile();
      if (rec) return rec;

      if (attempt < total - 1) {
        this.emit('tms.write.retry', `${action} on ${awb}: retrying with the same Idempotency-Key`, {
          action,
          awb,
          idempotency_key: idempotencyKey,
          attempt: attempt + 2,
        });
        await this.sleep(this.backoffMs(attempt));
      }
    }

    // Retries exhausted: one last look at the shipment before declaring failure.
    const rec = await tryReconcile();
    if (rec) return rec;
    const finalErr =
      lastErr ?? new TmsError({ code: 'UPSTREAM_UNAVAILABLE', message: 'TMS write failed', ambiguous: true });
    this.emit('tms.write.failed', `${action} on ${awb} failed: ${finalErr.code}`, {
      action,
      awb,
      idempotency_key: idempotencyKey,
      code: finalErr.code,
    });
    throw new TmsError({
      status: finalErr.status,
      code: finalErr.code,
      message: finalErr.message,
      ambiguous,
    });
  }

  async getShipment(awb: string): Promise<TmsShipment> {
    return (await this.read(`/v1/shipments/${encodeURIComponent(awb)}`)) as TmsShipment;
  }

  async getNdrByAwb(awb: string): Promise<NdrEvent | null> {
    const data = await this.read(`/v1/ndr?awb=${encodeURIComponent(awb)}&per_page=5`);
    const items: NdrEvent[] = Array.isArray(data?.data) ? data.data : [];
    if (items.length === 0) return null;
    const open = items.find((i) => i.status === 'open' || i.status === undefined);
    if (open) return open;
    return items
      .slice()
      .sort((a, b) => String(b.attempted_at || '').localeCompare(String(a.attempted_at || '')))[0];
  }

  async listNdrPage(
    opts: { status?: 'open' | 'closed'; page?: number; perPage?: number } = {},
  ): Promise<{ data: NdrEvent[]; page: number; per_page: number; total: number; next_page: number | null }> {
    const q = new URLSearchParams();
    if (opts.status) q.set('status', opts.status);
    q.set('page', String(opts.page ?? 1));
    q.set('per_page', String(opts.perPage ?? 50));
    return this.read(`/v1/ndr?${q.toString()}`);
  }

  /** Iterate the paginated NDR feed until next_page is null. */
  async *iterateNdr(
    opts: { status?: 'open' | 'closed'; perPage?: number; maxPages?: number } = {},
  ): AsyncGenerator<{ items: NdrEvent[]; page: number; total: number }> {
    let page: number | null = 1;
    let pages = 0;
    const maxPages = opts.maxPages ?? 200;
    while (page !== null && pages < maxPages) {
      const res = await this.listNdrPage({ status: opts.status, page, perPage: opts.perPage ?? 50 });
      yield { items: res.data, page: res.page, total: res.total };
      page = res.next_page ?? null;
      pages++;
    }
  }

  async checkPincode(pin: string): Promise<PincodeInfo> {
    const clean = String(pin || '').replace(/\D/g, '');
    const cacheKey = `${this.baseUrl}|${clean}`;
    const hit = pincodeCache().get(cacheKey);
    const now = Date.now();
    if (hit && now - hit.at < this.pincodeTtlMs) return hit.info;
    const data = await this.read(`/v1/pincodes/${encodeURIComponent(clean)}`);
    const info: PincodeInfo = {
      pincode: clean,
      valid: Boolean(data?.valid),
      serviceable: Boolean(data?.serviceable),
    };
    pincodeCache().set(cacheKey, { info, at: now });
    this.emit('tms.pincode_checked', `pincode serviceability checked: valid=${info.valid} serviceable=${info.serviceable}`, {
      valid: info.valid,
      serviceable: info.serviceable,
    });
    return info;
  }

  invalidatePincode(pin: string): void {
    pincodeCache().delete(`${this.baseUrl}|${String(pin || '').replace(/\D/g, '')}`);
  }

  async createSandboxNdr(input: { reason_code: string; language?: string; customer_name?: string }): Promise<NdrEvent> {
    return (await this.writeRaw('/v1/sandbox/ndr', input)) as NdrEvent;
  }

  private async writeRaw(path: string, body: unknown): Promise<any> {
    let lastErr: unknown;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const r = await this.fetchOnce('POST', path, body);
        if (r.status >= 200 && r.status < 300) return r.data;
        if (r.status === 429) {
          const wait = parseRetryAfter(r.headers) ?? 1000;
          this.limiter.penalize(this.rateKey, wait);
          await this.sleep(wait);
          continue;
        }
        const e = errorFromPayload(r.status, r.data);
        const err = new TmsError({ status: r.status, code: e.code, message: e.message });
        if (r.status >= 500) {
          lastErr = err;
          await this.sleep(this.backoffMs(attempt));
          continue;
        }
        throw err;
      } catch (err) {
        if (err instanceof TmsError && !err.ambiguous) throw err;
        lastErr = err;
        await this.sleep(this.backoffMs(attempt));
      }
    }
    throw lastErr instanceof TmsError
      ? lastErr
      : new TmsError({ code: 'UPSTREAM_UNAVAILABLE', message: 'TMS request failed', ambiguous: true });
  }

  async registerWebhook(url: string): Promise<any> {
    return this.writeRaw('/v1/webhooks', { url });
  }
}

export function makeTmsClient(opts: Partial<TmsClientOptions> & { apiKey: string }): TmsClient {
  const cfg = getConfig();
  return new TmsClient({
    baseUrl: opts.baseUrl || cfg.tmsBaseUrl,
    apiKey: opts.apiKey,
    maxRetries: opts.maxRetries,
    timeoutMs: opts.timeoutMs,
    fetchImpl: opts.fetchImpl,
    sleep: opts.sleep,
    limiter: opts.limiter,
    onEvent: opts.onEvent,
    pincodeTtlMs: opts.pincodeTtlMs,
  });
}

export type { TmsNextAttempt };
