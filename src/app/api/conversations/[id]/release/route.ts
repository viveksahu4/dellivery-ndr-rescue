import { errorResponse, jsonOk, opsGuard } from '@/lib/api';
import { releaseConversation } from '@/lib/services/conversations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const guard = opsGuard(req);
  if ('response' in guard) return guard.response;
  try {
    const { id } = await context.params;
    await releaseConversation(id, { by: guard.user });
    return jsonOk({ ok: true, status: 'active' });
  } catch (err) {
    return errorResponse(err);
  }
}
