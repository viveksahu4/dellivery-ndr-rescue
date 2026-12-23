import { errorResponse, jsonOk, opsGuard } from '@/lib/api';
import { getSyncState, listFeed } from '@/lib/services/sync';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const guard = opsGuard(req);
  if ('response' in guard) return guard.response;
  try {
    const url = new URL(req.url);
    const limit = Number(url.searchParams.get('limit') || 100) || 100;
    return jsonOk({ items: await listFeed(limit), state: await getSyncState() });
  } catch (err) {
    return errorResponse(err);
  }
}
