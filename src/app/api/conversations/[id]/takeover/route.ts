import { errorResponse, jsonOk, opsGuard, readJsonBody } from '@/lib/api';
import { takeoverConversation } from '@/lib/services/conversations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const guard = opsGuard(req);
  if ('response' in guard) return guard.response;
  try {
    const { id } = await context.params;
    const body = (await readJsonBody(req)) || {};
    const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : undefined;
    await takeoverConversation(id, { by: guard.user, reason });
    return jsonOk({ ok: true, status: 'human' });
  } catch (err) {
    return errorResponse(err);
  }
}
