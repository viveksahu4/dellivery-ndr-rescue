import { errorResponse, jsonError, jsonOk, readJsonBody } from '@/lib/api';
import { handleCustomerMessage } from '@/lib/services/conversations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Eval hook (unauthenticated, for the grading harness):
 * POST /api/eval/conversations/{id}/messages  { text }
 * Delivers one customer message and resolves only after all TMS write-back is done.
 */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const body = await readJsonBody(req);
  if (!body) return jsonError(400, 'BAD_REQUEST', 'A JSON body is required');
  if (typeof body.text !== 'string' || !body.text.trim()) {
    return jsonError(400, 'TEXT_REQUIRED', '"text" is required');
  }
  try {
    const res = await handleCustomerMessage(id, body.text);
    return jsonOk({
      messages: res.new_messages.map((m) => ({ text: m.text })),
    });
  } catch (err) {
    return errorResponse(err);
  }
}
