import { errorResponse, jsonError, jsonOk, opsGuard, readJsonBody } from '@/lib/api';
import { getConfig } from '@/lib/config';
import { logWarn } from '@/lib/logger';
import { startConversation } from '@/lib/services/conversations';
import { makeTmsClient } from '@/lib/tms/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const REASONS = [
  'CUSTOMER_NOT_REACHABLE',
  'ADDRESS_ISSUE',
  'FUTURE_DELIVERY_REQUESTED',
  'CUSTOMER_REFUSED',
  'COD_NOT_READY',
];

/** Demo helper: create an NDR in the TMS sandbox and optionally start a chat. */
export async function POST(req: Request) {
  const guard = opsGuard(req);
  if ('response' in guard) return guard.response;
  const cfg = getConfig();
  if (!cfg.tmsApiKey) {
    return jsonError(503, 'TMS_KEY_MISSING', 'Set TMS_API_KEY on the server to create sandbox NDRs');
  }
  const body = await readJsonBody(req);
  if (!body) return jsonError(400, 'BAD_REQUEST', 'A JSON body is required');
  const reason = String(body.reason_code ?? '').trim();
  if (!REASONS.includes(reason)) {
    return jsonError(400, 'BAD_REASON', `reason_code must be one of: ${REASONS.join(', ')}`);
  }
  try {
    const client = makeTmsClient({ apiKey: cfg.tmsApiKey, baseUrl: cfg.tmsBaseUrl });
    const ndr = await client.createSandboxNdr({
      reason_code: reason,
      language: typeof body.language === 'string' && body.language ? body.language : undefined,
      customer_name: typeof body.customer_name === 'string' && body.customer_name ? body.customer_name : undefined,
    });
    if (body.start === false) return jsonOk({ ndr });
    try {
      const started = await startConversation({
        awb: ndr.awb,
        ndr,
        channel: 'web',
        tmsApiKey: cfg.tmsApiKey,
        tmsBaseUrl: cfg.tmsBaseUrl,
      });
      return jsonOk({
        ndr,
        conversation_id: started.conversation.id,
        messages: [{ text: started.opening.text }],
      });
    } catch (err) {
      logWarn('sandbox.start_failed', { awb: ndr.awb, error: err instanceof Error ? err.message : String(err) });
      return jsonOk({
        ndr,
        conversation_id: null,
        warning: err instanceof Error ? err.message : 'Could not start conversation',
      });
    }
  } catch (err) {
    return errorResponse(err);
  }
}
