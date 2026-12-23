import { errorResponse, jsonError, jsonOk, readJsonBody } from '@/lib/api';
import { getConfig } from '@/lib/config';
import { startConversation } from '@/lib/services/conversations';
import { all, get } from '@/lib/db';
import { getConversation, listMessages, publicConversationView } from '@/lib/services/store';
import { maskName, maskPhone } from '@/lib/pii';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Public demo-chat starter: opens (or reuses) a web conversation for an AWB
 * that already has an NDR in the configured hosted TMS.
 */
export async function POST(req: Request) {
  const body = await readJsonBody(req);
  if (!body) return jsonError(400, 'BAD_REQUEST', 'A JSON body is required');
  const awb = String(body.awb ?? '').trim();
  if (!awb) return jsonError(400, 'AWB_REQUIRED', '"awb" is required');
  try {
    const existing = await get<{ id: string }>(
      `SELECT id FROM conversations WHERE awb = ? ORDER BY created_at DESC LIMIT 1`,
      [awb],
    );
    if (existing) {
      const conv = await getConversation(existing.id);
      if (conv) {
        const messages = await listMessages(conv.id);
        return jsonOk({
          conversation_id: conv.id,
          reused: true,
          conversation: publicConversationView(conv, messages),
        });
      }
    }
    const cfg = getConfig();
    if (!cfg.tmsApiKey) {
      return jsonError(503, 'TMS_KEY_MISSING', 'Set TMS_API_KEY on the server to start chats from the TMS');
    }
    const started = await startConversation({
      awb,
      channel: 'web',
      tmsApiKey: cfg.tmsApiKey,
      tmsBaseUrl: cfg.tmsBaseUrl,
    });
    const conv = await getConversation(started.conversation.id);
    const messages = await listMessages(started.conversation.id);
    return jsonOk({
      conversation_id: started.conversation.id,
      reused: false,
      conversation: conv ? publicConversationView(conv, messages) : null,
    });
  } catch (err) {
    return errorResponse(err);
  }
}

/** Public list of recent chat-able conversations for the demo launcher. */
export async function GET() {
  const rows = await all<Record<string, unknown>>(
    `SELECT c.id, c.awb, c.brand, c.reason_code, c.language, c.status, c.outcome_json, c.ndr_json, c.created_at
     FROM conversations c ORDER BY c.created_at DESC LIMIT 20`,
  );
  const items = rows.map((r) => {
    let name = 'Customer';
    let phone = '';
    try {
      const ndr = JSON.parse(String(r.ndr_json || '{}')) as { customer?: { name?: string; phone?: string } };
      name = maskName(ndr.customer?.name || 'Customer');
      phone = maskPhone(ndr.customer?.phone || '');
    } catch {
      /* ignore */
    }
    let outcome = 'pending';
    try {
      const o = r.outcome_json ? (JSON.parse(String(r.outcome_json)) as { action?: string }) : null;
      outcome = o?.action || 'pending';
    } catch {
      /* ignore */
    }
    return {
      id: String(r.id),
      awb: String(r.awb),
      brand: String(r.brand || ''),
      reason_code: String(r.reason_code || ''),
      language: String(r.language || 'en'),
      status: String(r.status || ''),
      outcome,
      customer: name,
      phone,
      created_at: Number(r.created_at || 0),
    };
  });
  return jsonOk({ items });
}
