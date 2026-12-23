import { errorResponse, jsonError, jsonOk, opsGuard, readJsonBody } from '@/lib/api';
import { opsSendMessage } from '@/lib/services/conversations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const guard = opsGuard(req);
  if ('response' in guard) return guard.response;
  const body = await readJsonBody(req);
  if (!body || typeof body.text !== 'string' || !body.text.trim()) {
    return jsonError(400, 'TEXT_REQUIRED', '"text" is required');
  }
  try {
    const { id } = await context.params;
    const msg = await opsSendMessage(id, body.text, { by: guard.user });
    return jsonOk({ ok: true, message: msg, messages: [{ ...msg, role: 'human' }] });
  } catch (err) {
    return errorResponse(err);
  }
}
