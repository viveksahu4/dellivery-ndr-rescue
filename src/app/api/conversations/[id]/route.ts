import { errorResponse, jsonOk, opsGuard } from '@/lib/api';
import { getConversationDetail } from '@/lib/services/conversations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const guard = opsGuard(req);
  if ('response' in guard) return guard.response;
  try {
    const { id } = await context.params;
    const detail = await getConversationDetail(id);
    return jsonOk(detail);
  } catch (err) {
    return errorResponse(err);
  }
}
