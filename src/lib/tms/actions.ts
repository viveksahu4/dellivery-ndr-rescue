/**
 * TMS write-backs with durable, deterministic idempotency keys.
 *
 * Every logical action has a key derived from (action, shipment, parameters),
 * so retries, timeouts, "lost response after success" and even a second
 * conversation for the same shipment can never double-book a courier slot.
 */
import crypto from 'node:crypto';
import { get, run } from '../db';
import type { TmsShipment, TmsWriteResult } from '../types';
import type { TmsClient, TmsEmitFn } from './client';
import { TmsError } from './client';

export type TmsActionName = 'reattempt' | 'address_update' | 'prepaid' | 'rto' | 'opt_out';

export interface ReattemptParams {
  date: string;
  slot: 'morning' | 'afternoon' | 'evening';
  note?: string;
}
export interface AddressParams {
  line1: string;
  landmark: string;
  city: string;
  pincode: string;
}
export interface RtoParams {
  reason: string;
}

export type ActionParams = ReattemptParams | AddressParams | RtoParams | Record<string, never>;

export function addressKeyPart(params: AddressParams): string {
  const norm = [params.line1, params.landmark, params.city, params.pincode]
    .map((s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase())
    .join('|');
  return crypto.createHash('sha1').update(norm).digest('hex').slice(0, 16);
}

export function idempotencyKeyFor(action: TmsActionName, awb: string, params: ActionParams): string {
  switch (action) {
    case 'reattempt': {
      const p = params as ReattemptParams;
      return `dlv:reattempt:${awb}:${p.date}:${p.slot}`;
    }
    case 'address_update': {
      const p = params as AddressParams;
      return `dlv:address:${awb}:${addressKeyPart(p)}`;
    }
    case 'prepaid':
      return `dlv:prepaid:${awb}`;
    case 'rto':
      return `dlv:rto:${awb}`;
    case 'opt_out':
      return `dlv:optout:${awb}`;
  }
}

function desiredStateReached(action: TmsActionName, params: ActionParams, shipment: TmsShipment): boolean {
  switch (action) {
    case 'reattempt': {
      const p = params as ReattemptParams;
      return (
        shipment?.status === 'REATTEMPT_SCHEDULED' &&
        shipment?.next_attempt?.date === p.date &&
        shipment?.next_attempt?.slot === p.slot
      );
    }
    case 'address_update': {
      const p = params as AddressParams;
      const a = shipment?.address || ({} as TmsShipment['address']);
      return (
        (a?.line1 || '').trim() === p.line1.trim() &&
        (a?.pincode || '').trim() === p.pincode.trim() &&
        (a?.city || '').trim() === p.city.trim() &&
        (p.landmark === undefined || (a?.landmark || '').trim() === p.landmark.trim())
      );
    }
    case 'prepaid':
      return (
        String(shipment?.payment_mode || '').startsWith('PREPAID') && Boolean(shipment?.payment_link)
      );
    case 'rto':
      return shipment?.status === 'RTO_CONFIRMED';
    case 'opt_out':
      return shipment?.opted_out === true;
  }
}

function precheckError(action: TmsActionName, shipment: TmsShipment): { code: string; message: string } | null {
  const status = String(shipment?.status || '');
  if (action === 'opt_out') return null;
  if (shipment?.opted_out && action !== 'rto') {
    return { code: 'OPTED_OUT', message: 'Customer has opted out of messages for this shipment' };
  }
  if (status === 'RTO_CONFIRMED') {
    return { code: 'RTO_CONFIRMED', message: 'Shipment is already marked return-to-origin' };
  }
  if (status === 'DELIVERED') {
    return { code: 'ALREADY_DELIVERED', message: 'Shipment is already delivered' };
  }
  return null;
}

export interface PerformActionContext {
  client: TmsClient;
  awb: string;
  conversationId: string;
  emit?: TmsEmitFn;
}

export async function performTmsAction(
  ctx: PerformActionContext,
  action: TmsActionName,
  params: ActionParams,
): Promise<TmsWriteResult> {
  const { client, awb, conversationId, emit } = ctx;
  const key = idempotencyKeyFor(action, awb, params);
  const now = Date.now();

  // 1. Durable local ledger: if this exact action already succeeded, never call
  //    the TMS again (protects against replays after a restart).
  const existing = await get<{
    status: string;
    response_json: string | null;
    action: string;
  }>(`SELECT status, response_json, action FROM tms_actions WHERE idempotency_key = ?`, [key]);
  if (existing && existing.status === 'succeeded') {
    let response: unknown = null;
    try {
      response = existing.response_json ? JSON.parse(existing.response_json) : null;
    } catch {
      response = null;
    }
    emit?.({
      type: 'tms.write.skipped',
      detail: `${action} already completed for ${awb}; duplicate write skipped`,
      data: { action, awb, idempotency_key: key },
    });
    return { ok: true, action, idempotency_key: key, response, skipped: true };
  }

  await run(
    `INSERT INTO tms_actions (idempotency_key, awb, conversation_id, action, params_json, status, attempts, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'pending', 1, ?, ?)
     ON CONFLICT(idempotency_key) DO UPDATE SET
       status = 'pending', attempts = COALESCE(tms_actions.attempts, 0) + 1, last_error = NULL, updated_at = excluded.updated_at`,
    [key, awb, conversationId, action, JSON.stringify(params), now, now],
  );

  const fail = async (err: { code: string; message: string; status?: number }) => {
    await run(
      `UPDATE tms_actions SET status = 'failed', last_error = ?, updated_at = ? WHERE idempotency_key = ?`,
      [`${err.code}: ${err.message}`, Date.now(), key],
    );
    return {
      ok: false,
      action,
      idempotency_key: key,
      error: err,
    } satisfies TmsWriteResult;
  };

  // 2. Read the shipment first: never write an action whose desired state is
  //    already true, and never write onto a closed (RTO / delivered) shipment.
  let shipment: TmsShipment | null = null;
  try {
    shipment = await client.getShipment(awb);
  } catch {
    shipment = null; // proceed; the write itself is idempotent + reconciling
  }
  if (shipment) {
    if (desiredStateReached(action, params, shipment)) {
      const responseJson = JSON.stringify(shipment);
      await run(
        `UPDATE tms_actions SET status = 'succeeded', response_json = ?, updated_at = ? WHERE idempotency_key = ?`,
        [responseJson, Date.now(), key],
      );
      emit?.({
        type: 'tms.write.skipped',
        detail: `${action}: TMS already shows the requested state for ${awb}; no write sent`,
        data: { action, awb, idempotency_key: key, already_in_state: true },
      });
      return { ok: true, action, idempotency_key: key, response: shipment, skipped: true, reconciled: true };
    }
    const guard = precheckError(action, shipment);
    if (guard) {
      emit?.({
        type: 'tms.write.blocked',
        detail: `${action} blocked for ${awb}: ${guard.code}`,
        data: { action, awb, idempotency_key: key, code: guard.code },
      });
      return await fail(guard);
    }
  }

  // 3. Execute with retries + reconciliation.
  const paths: Record<TmsActionName, { path: string; body: unknown }> = {
    reattempt: {
      path: `/v1/shipments/${encodeURIComponent(awb)}/reattempt`,
      body: {
        date: (params as ReattemptParams).date,
        slot: (params as ReattemptParams).slot,
        note: (params as ReattemptParams).note || 'Scheduled via NDR Rescue chat',
      },
    },
    address_update: {
      path: `/v1/shipments/${encodeURIComponent(awb)}/address`,
      body: params,
    },
    prepaid: {
      path: `/v1/shipments/${encodeURIComponent(awb)}/payment-mode`,
      body: { mode: 'prepaid' },
    },
    rto: {
      path: `/v1/shipments/${encodeURIComponent(awb)}/rto`,
      body: { reason: (params as RtoParams).reason || 'Customer requested return' },
    },
    opt_out: {
      path: `/v1/shipments/${encodeURIComponent(awb)}/opt-out`,
      body: {},
    },
  };
  const { path, body } = paths[action];

  try {
    const out = await client.write(action, awb, path, body, key, (snap) =>
      desiredStateReached(action, params, snap),
    );
    const responseJson = JSON.stringify(out.data ?? {});
    await run(
      `UPDATE tms_actions SET status = 'succeeded', response_json = ?, updated_at = ? WHERE idempotency_key = ?`,
      [responseJson, Date.now(), key],
    );
    return {
      ok: true,
      action,
      idempotency_key: key,
      response: out.data,
      reconciled: out.reconciled,
      skipped: false,
    };
  } catch (err) {
    if (err instanceof TmsError) {
      if (err.code === 'NOT_SERVICEABLE' && (params as AddressParams).pincode) {
        client.invalidatePincode((params as AddressParams).pincode);
      }
      return await fail({ code: err.code, message: err.message, status: err.status });
    }
    const msg = err instanceof Error ? err.message : String(err);
    return await fail({ code: 'WRITE_FAILED', message: msg });
  }
}
