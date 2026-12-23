import { errorResponse, jsonError, jsonOk, readJsonBody } from '@/lib/api';
import { startConversation } from '@/lib/services/conversations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Eval hook (unauthenticated, for the grading harness):
 * POST /api/eval/conversations  { awb, tms_api_key }
 * Starts a conversation for that shipment's NDR in the hosted TMS.
 */
export async function POST(req: Request) {
  const body = await readJsonBody(req);
  if (!body) return jsonError(400, 'BAD_REQUEST', 'A JSON body is required');
  const awb = String(body.awb ?? '').trim();
  const tmsApiKey = String(body.tms_api_key ?? body.tmsApiKey ?? '').trim();
  if (!awb) return jsonError(400, 'AWB_REQUIRED', '"awb" is required');
  if (!tmsApiKey) return jsonError(400, 'TMS_API_KEY_REQUIRED', '"tms_api_key" is required');
  const tmsBaseUrl =
    typeof body.tms_base_url === 'string'
      ? body.tms_base_url
      : typeof body.base_url === 'string'
        ? body.base_url
        : undefined;
  try {
    const started = await startConversation({
      awb,
      tmsApiKey,
      tmsBaseUrl,
      language: typeof body.language === 'string' ? body.language : null,
      channel: 'eval',
    });
    return jsonOk({
      conversation_id: started.conversation.id,
      messages: [{ text: started.opening.text }],
    });
  } catch (err) {
    return errorResponse(err);
  }
}
