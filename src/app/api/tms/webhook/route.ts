import { errorResponse, jsonError, jsonOk } from '@/lib/api';
import { handleTmsWebhook } from '@/lib/services/sync';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Public webhook receiver for hosted-TMS NDR events. */
export async function POST(req: Request) {
  const raw = await req.text();
  if (!raw.trim()) return jsonError(400, 'EMPTY_BODY', 'Webhook body is required');
  let payload: unknown = raw;
  try {
    payload = JSON.parse(raw);
  } catch {
    /* keep raw string; extractAwbFromWebhook understands query-ish strings */
  }
  try {
    const result = await handleTmsWebhook(payload);
    return jsonOk(result);
  } catch (err) {
    return errorResponse(err);
  }
}
