import { errorResponse, opsGuard, jsonOk } from '@/lib/api';
import { getMetrics } from '@/lib/services/metrics';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const guard = opsGuard(req);
  if ('response' in guard) return guard.response;
  try {
    const metrics = await getMetrics();
    return jsonOk({ metrics });
  } catch (err) {
    return errorResponse(err);
  }
}
