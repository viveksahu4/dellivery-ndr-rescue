import { errorResponse, jsonError, jsonOk } from '@/lib/api';
import { processDueReminders } from '@/lib/services/conversations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Cron / sweeper endpoint (Vercel Cron or any external scheduler). Processes
 * due reminders, handoffs and pending RTO attempts. If CRON_SECRET is set,
 * callers must send it as a Bearer token or `x-cron-secret` header.
 */
async function run(req: Request) {
  const secret = process.env.CRON_SECRET || '';
  if (secret) {
    const auth = req.headers.get('authorization') || '';
    const provided = auth.startsWith('Bearer ') ? auth.slice(7) : req.headers.get('x-cron-secret') || '';
    if (provided !== secret) return jsonError(401, 'UNAUTHORIZED', 'Invalid cron secret');
  }
  try {
    const result = await processDueReminders(Date.now());
    return jsonOk({ ok: true, ...result });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function GET(req: Request) {
  return run(req);
}

export async function POST(req: Request) {
  return run(req);
}
