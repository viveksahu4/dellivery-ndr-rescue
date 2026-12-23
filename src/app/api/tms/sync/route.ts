import { errorResponse, jsonOk, opsGuard, readJsonBody } from '@/lib/api';
import { syncNdrFeed } from '@/lib/services/sync';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Sync the hosted TMS NDR feed into the local feed cache. Auto-starts chats
 * only when AUTO_START_LIMIT > 0 (default 0: ingest only).
 */
export async function POST(req: Request) {
  const guard = opsGuard(req);
  if ('response' in guard) return guard.response;
  const body = (await readJsonBody(req)) || {};
  try {
    const status = body.status === 'closed' || body.status === 'all' || body.status === 'open' ? body.status : 'open';
    const result = await syncNdrFeed({
      status,
      maxPages: typeof body.max_pages === 'number' ? body.max_pages : undefined,
      perPage: typeof body.per_page === 'number' ? body.per_page : undefined,
      autoStart: typeof body.auto_start === 'boolean' ? body.auto_start : undefined,
      autoStartLimit: typeof body.auto_start_limit === 'number' ? body.auto_start_limit : undefined,
    });
    return jsonOk(result);
  } catch (err) {
    return errorResponse(err);
  }
}
