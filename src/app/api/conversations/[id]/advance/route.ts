import { errorResponse, jsonError, jsonOk, opsGuard, readJsonBody } from '@/lib/api';
import { advanceConversation } from '@/lib/services/conversations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Demo/test helper: fire the reminder or handoff timer immediately. */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const guard = opsGuard(req);
  if ('response' in guard) return guard.response;
  const body = await readJsonBody(req);
  const step = body && (body.step === 'handoff' ? 'handoff' : body.step === 'reminder' ? 'reminder' : null);
  if (!step) return jsonError(400, 'BAD_STEP', 'step must be "reminder" or "handoff"');
  try {
    const { id } = await context.params;
    const result = await advanceConversation(id, step);
    return jsonOk(result);
  } catch (err) {
    return errorResponse(err);
  }
}
