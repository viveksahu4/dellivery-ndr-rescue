import { errorResponse, jsonOk, opsGuard } from '@/lib/api';
import { listConversationSummaries } from '@/lib/services/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const guard = opsGuard(req);
  if ('response' in guard) return guard.response;
  try {
    const url = new URL(req.url);
    const g = (k: string) => url.searchParams.get(k) || undefined;
    const sortParam = g('sort');
    const data = await listConversationSummaries({
      status: g('status'),
      reason: g('reason'),
      brand: g('brand'),
      language: g('language'),
      outcome: g('outcome'),
      q: g('q'),
      sort: sortParam === 'oldest' || sortParam === 'created' ? sortParam : 'recent',
      limit: Number(url.searchParams.get('limit') || 100) || 100,
      offset: Number(url.searchParams.get('offset') || 0) || 0,
    });
    return jsonOk(data);
  } catch (err) {
    return errorResponse(err);
  }
}
