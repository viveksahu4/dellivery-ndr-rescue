/**
 * In-process mock TMS HTTP server for tests, the offline eval harness and
 * smoke checks. Implements the same endpoints, validation rules, idempotency
 * semantics and pincode serviceability shape as the hosted sandbox.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { allowedDates, todayIso, addDaysIso, diffDays } from '../dates';
import type { NdrEvent, TmsShipment } from '../types';

export interface MockTmsSeed {
  awb: string;
  ndr_id?: string;
  brand?: string;
  reason_code: string;
  language?: string | null;
  customer_name?: string;
  phone?: string;
  city?: string;
  pincode?: string;
  line1?: string;
  landmark?: string;
  cod_amount?: number;
  item_name?: string;
  payment_mode?: string;
  status?: 'open' | 'closed';
}

export interface MockTimelineEntry {
  at: string;
  event: string;
  detail?: string;
}

export interface MockShipment extends TmsShipment {
  awb: string;
  status: string;
  payment_mode: string;
  cod_amount: number;
  address: { line1: string; landmark?: string | null; city: string; pincode: string };
  next_attempt: { date: string; slot: string } | null;
  payment_link: string | null;
  opted_out: boolean;
  timeline: MockTimelineEntry[];
}

export interface MockRequestLog {
  method: string;
  path: string;
  status: number;
  idempotency_key?: string;
  at: number;
}

export interface MockTmsOptions {
  apiKey?: string;
  unserviceable?: string[];
  /** Pincodes that are not even valid 6-digit codes for this mock. */
  invalid?: string[];
  latencyMs?: number;
  /** Fixed port (default 0 = ephemeral). Used by the standalone local mock server. */
  port?: number;
}

export interface MockTms {
  url: string;
  apiKey: string;
  state: {
    ndrs: Map<string, NdrEvent>;
    shipments: Map<string, MockShipment>;
    idempotency: Map<string, { status: number; body: unknown }>;
    requests: MockRequestLog[];
    pincodeCalls: string[];
    webhooks: string[];
    unserviceable: Set<string>;
    validSet: Set<string>;
  };
  seedNdr(seed: MockTmsSeed): NdrEvent;
  getShipment(awb: string): MockShipment | undefined;
  getNdr(awb: string): NdrEvent | undefined;
  timeline(awb: string): MockTimelineEntry[];
  resetRequests(): void;
  close(): Promise<void>;
}

const SLOTS = new Set(['morning', 'afternoon', 'evening']);
const DEFAULT_UNSERVICEABLE = ['411001', '999999', '000000'];
const VALID_PINCODES = [
  '411021', '560038', '110016', '226010', '400021', '600018', '411048', '500032', '800012',
  '641012', '600020', '560001', '400001', '110001', '500001', '600001', '700001', '380001',
  '411001', '302001', '440001', '500081', '560103', '122001', '201301', '201014',
];

function isSixDigitPin(pin: string): boolean {
  return /^\d{6}$/.test(pin);
}

export async function createMockTms(opts: MockTmsOptions = {}): Promise<MockTms> {
  const apiKey = opts.apiKey || 'test_key';
  const unserviceable = new Set(opts.unserviceable || DEFAULT_UNSERVICEABLE);
  const validSet = new Set([...VALID_PINCODES, ...(opts.invalid || [])]);
  let ndrSeq = 0;

  const state: MockTms['state'] = {
    ndrs: new Map(),
    shipments: new Map(),
    idempotency: new Map(),
    requests: [],
    pincodeCalls: [],
    webhooks: [],
    unserviceable,
    validSet,
  };

  const seedNdr = (seed: MockTmsSeed): NdrEvent => {
    ndrSeq += 1;
    const nowIso = new Date().toISOString();
    const ndr: NdrEvent = {
      ndr_id: seed.ndr_id || `NDR-MOCK-${String(ndrSeq).padStart(4, '0')}`,
      awb: seed.awb,
      brand: seed.brand || 'Bewakoof',
      reason_code: seed.reason_code,
      courier_remark: `Mock NDR: ${seed.reason_code}`,
      attempt_no: 1,
      attempted_at: nowIso,
      payment_mode: seed.payment_mode || 'COD',
      cod_amount: seed.cod_amount ?? 1299,
      customer: {
        name: seed.customer_name || 'Test Customer',
        phone: seed.phone || '9876543210',
        preferred_language: seed.language ?? null,
      },
      address: {
        line1: seed.line1 || '12 Test Street',
        landmark: seed.landmark || 'Main Road',
        city: seed.city || 'Bengaluru',
        pincode: seed.pincode || '560038',
      },
      items: [{ sku: 'SKU-1', name: seed.item_name || 'Classic T-Shirt', qty: 1 }],
      status: seed.status || 'open',
    };
    state.ndrs.set(seed.awb, ndr);
    if (!state.shipments.has(seed.awb)) {
      state.shipments.set(seed.awb, {
        awb: seed.awb,
        brand: ndr.brand,
        status: 'NDR_OPEN',
        payment_mode: ndr.payment_mode || 'COD',
        cod_amount: ndr.cod_amount || 0,
        address: { ...ndr.address! },
        next_attempt: null,
        payment_link: null,
        opted_out: false,
        timeline: [{ at: nowIso, event: 'NDR_CREATED', detail: ndr.reason_code }],
      });
    }
    return ndr;
  };

  const pushTimeline = (shipment: MockShipment, event: string, detail: string): void => {
    shipment.timeline.push({ at: new Date().toISOString(), event, detail });
  };

  const server = http.createServer((req, res) => {
    const started = Date.now();
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(Buffer.from(c)));
    req.on('end', async () => {
      if (opts.latencyMs) await new Promise((r) => setTimeout(r, opts.latencyMs));
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const path = url.pathname;
      const method = req.method || 'GET';
      const idemKey = (req.headers['idempotency-key'] as string | undefined) || undefined;
      let body: any = null;
      if (chunks.length) {
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          body = null;
        }
      }

      const finish = (status: number, payload: unknown): void => {
        state.requests.push({ method, path: url.pathname + url.search, status, idempotency_key: idemKey, at: started });
        const text = JSON.stringify(payload);
        res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) });
        res.end(text);
      };
      const err = (status: number, code: string, message: string): void => {
        finish(status, { error: { code, message } });
      };

      // ---- auth ----
      const auth = req.headers.authorization || '';
      if (auth !== `Bearer ${apiKey}`) {
        err(401, 'UNAUTHORIZED', 'Invalid or missing API key');
        return;
      }

      // ---- pincode lookup ----
      const pinMatch = path.match(/^\/v1\/pincodes\/([^/]+)$/);
      if (method === 'GET' && pinMatch) {
        const pin = decodeURIComponent(pinMatch[1]);
        state.pincodeCalls.push(pin);
        const valid = isSixDigitPin(pin) && state.validSet.has(pin) && !unserviceable.has(pin);
        const serviceable = valid && !unserviceable.has(pin);
        finish(200, { pincode: pin, valid: isSixDigitPin(pin), serviceable });
        return;
      }

      // ---- NDR feed ----
      if (method === 'GET' && path === '/v1/ndr') {
        const awbQ = url.searchParams.get('awb');
        const statusQ = url.searchParams.get('status');
        const page = Math.max(1, Number(url.searchParams.get('page') || 1));
        const perPage = Math.min(200, Math.max(1, Number(url.searchParams.get('per_page') || 50)));
        let items = [...state.ndrs.values()];
        if (awbQ) items = items.filter((n) => n.awb === awbQ);
        if (statusQ) items = items.filter((n) => (n.status || 'open') === statusQ);
        items.sort((a, b) => String(b.attempted_at || '').localeCompare(String(a.attempted_at || '')) || a.awb.localeCompare(b.awb));
        const total = items.length;
        const data = items.slice((page - 1) * perPage, page * perPage);
        const next_page = page * perPage < total ? page + 1 : null;
        finish(200, { data, page, per_page: perPage, total, next_page });
        return;
      }

      // ---- sandbox NDR creation ----
      if (method === 'POST' && path === '/v1/sandbox/ndr') {
        const reason = String(body?.reason_code || '').trim();
        if (!reason) {
          err(422, 'BAD_REQUEST', 'reason_code is required');
          return;
        }
        const awb = `MOCK${String(Date.now()).slice(-7)}${String(ndrSeq + 1).padStart(3, '0')}`;
        const ndr = seedNdr({
          awb,
          reason_code: reason,
          language: body?.language ?? null,
          customer_name: body?.customer_name || 'Sandbox Customer',
        });
        finish(201, ndr);
        return;
      }

      // ---- webhooks ----
      if (method === 'POST' && path === '/v1/webhooks') {
        const hookUrl = String(body?.url || '');
        if (!hookUrl) {
          err(422, 'BAD_REQUEST', 'url is required');
          return;
        }
        state.webhooks.push(hookUrl);
        finish(200, { ok: true, url: hookUrl });
        return;
      }

      // ---- shipment + actions ----
      const shipmentMatch = path.match(/^\/v1\/shipments\/([^/]+)(?:\/(reattempt|address|payment-mode|rto|opt-out))?$/);
      if (shipmentMatch) {
        const awb = decodeURIComponent(shipmentMatch[1]);
        const action = shipmentMatch[2] || null;
        const shipment = state.shipments.get(awb);
        const ndr = state.ndrs.get(awb);

        if (method === 'GET' && !action) {
          if (!shipment) {
            err(404, 'NOT_FOUND', `Shipment ${awb} not found`);
            return;
          }
          finish(200, shipment);
          return;
        }

        if (method === 'POST' && action) {
          // Idempotent replay: same key returns the cached response and adds no timeline row.
          if (idemKey && state.idempotency.has(idemKey)) {
            const cached = state.idempotency.get(idemKey)!;
            finish(cached.status, cached.body);
            return;
          }
          if (!shipment) {
            err(404, 'NOT_FOUND', `Shipment ${awb} not found`);
            return;
          }
          const done = (status: number, payload: unknown): void => {
            if (idemKey) state.idempotency.set(idemKey, { status, body: payload });
            finish(status, payload);
          };
          const fail = (status: number, code: string, message: string, cache = false): void => {
            if (cache && idemKey) state.idempotency.set(idemKey, { status, body: { error: { code, message } } });
            err(status, code, message);
          };

          if (action === 'reattempt') {
            if (shipment.opted_out) return fail(422, 'OPTED_OUT', 'Customer opted out');
            if (shipment.status === 'RTO_CONFIRMED') return fail(422, 'RTO_CONFIRMED', 'Shipment is marked RTO');
            if (shipment.status === 'DELIVERED') return fail(422, 'ALREADY_DELIVERED', 'Shipment already delivered');
            const date = String(body?.date || '');
            const slot = String(body?.slot || '');
            const allowed = allowedDates(Date.now());
            if (!allowed.includes(date)) {
              return fail(422, 'BAD_DATE', `date must be between ${allowed[0]} and ${allowed[allowed.length - 1]}`);
            }
            if (!SLOTS.has(slot)) return fail(422, 'BAD_SLOT', 'slot must be morning, afternoon or evening');
            shipment.status = 'REATTEMPT_SCHEDULED';
            shipment.next_attempt = { date, slot };
            pushTimeline(shipment, 'REATTEMPT_SCHEDULED', `${date} ${slot}`);
            if (ndr) ndr.status = 'closed';
            done(200, { awb, status: shipment.status, next_attempt: shipment.next_attempt });
            return;
          }

          if (action === 'address') {
            if (shipment.opted_out) return fail(422, 'OPTED_OUT', 'Customer opted out');
            if (shipment.status === 'RTO_CONFIRMED') return fail(422, 'RTO_CONFIRMED', 'Shipment is marked RTO');
            if (shipment.status === 'DELIVERED') return fail(422, 'ALREADY_DELIVERED', 'Shipment already delivered');
            const line1 = String(body?.line1 || '').trim();
            const landmark = String(body?.landmark || '').trim();
            const city = String(body?.city || '').trim();
            const pincode = String(body?.pincode || '').trim();
            if (line1.length < 4 || !city) {
              return fail(422, 'BAD_ADDRESS', 'line1 must include a house/flat number and street');
            }
            if (!isSixDigitPin(pincode)) {
              return fail(422, 'BAD_PINCODE', 'pincode must be 6 digits');
            }
            const serviceable = !state.unserviceable.has(pincode) && state.validSet.has(pincode);
            if (!serviceable) {
              return fail(422, 'NOT_SERVICEABLE', 'We do not deliver to this pincode');
            }
            shipment.address = { line1, landmark, city, pincode };
            pushTimeline(shipment, 'ADDRESS_UPDATED', `${line1} (${pincode})`);
            done(200, { awb, address: shipment.address });
            return;
          }

          if (action === 'payment-mode') {
            if (shipment.status === 'RTO_CONFIRMED') return fail(422, 'RTO_CONFIRMED', 'Shipment is marked RTO');
            if (shipment.status === 'DELIVERED') return fail(422, 'ALREADY_DELIVERED', 'Shipment already delivered');
            if (body?.mode !== 'prepaid') return fail(422, 'BAD_REQUEST', 'mode must be prepaid');
            shipment.payment_mode = 'PREPAID';
            shipment.payment_link =
              shipment.payment_link || `https://pay.dellivery.example/pay/${encodeURIComponent(awb)}?token=mock`;
            pushTimeline(shipment, 'PAYMENT_MODE_CHANGED', 'prepaid');
            done(200, { awb, payment_mode: shipment.payment_mode, payment_link: shipment.payment_link });
            return;
          }

          if (action === 'rto') {
            if (shipment.status === 'DELIVERED') return fail(422, 'ALREADY_DELIVERED', 'Shipment already delivered');
            shipment.status = 'RTO_CONFIRMED';
            pushTimeline(shipment, 'RTO_CONFIRMED', String(body?.reason || 'Customer requested return'));
            if (ndr) ndr.status = 'closed';
            done(200, { awb, status: shipment.status });
            return;
          }

          if (action === 'opt-out') {
            shipment.opted_out = true;
            pushTimeline(shipment, 'OPT_OUT', 'Customer opted out');
            if (ndr) ndr.status = 'closed';
            done(200, { awb, opted_out: true, status: shipment.status });
            return;
          }
        }
      }

      err(404, 'NOT_FOUND', `No mock route for ${method} ${path}`);
    });
  });

  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;

  return {
    url: `http://127.0.0.1:${port}`,
    apiKey,
    state,
    seedNdr,
    getShipment: (awb: string) => state.shipments.get(awb),
    getNdr: (awb: string) => state.ndrs.get(awb),
    timeline: (awb: string) => state.shipments.get(awb)?.timeline || [],
    resetRequests: () => {
      state.requests.length = 0;
      state.pincodeCalls.length = 0;
    },
    close: () =>
      new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

/** Convenience date helper for tests: ISO date `offset` days from today (IST). */
export function mockIsoDate(offset: number): string {
  return addDaysIso(todayIso(), offset);
}

/** True when the real IST window means offset days is bookable. */
export function isMockBookableOffset(offset: number): boolean {
  const d = addDaysIso(todayIso(), offset);
  return diffDays(todayIso(), d) >= 0 && diffDays(todayIso(), d) <= 3 && new Date(`${d}T00:00:00Z`).getUTCDay() !== 0;
}
