import { errorResponse, jsonError, jsonOk, opsGuard, readJsonBody } from '@/lib/api';
import { getConfig } from '@/lib/config';
import { makeTmsClient } from '@/lib/tms/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Register this deployment's public webhook URL with the hosted TMS. */
export async function POST(req: Request) {
  const guard = opsGuard(req);
  if ('response' in guard) return guard.response;
  const cfg = getConfig();
  if (!cfg.tmsApiKey) return jsonError(503, 'TMS_KEY_MISSING', 'Set TMS_API_KEY on the server');
  const body = (await readJsonBody(req)) || {};
  const url = typeof body.url === 'string' && body.url.trim() ? body.url.trim() : `${cfg.appUrl}/api/tms/webhook`;
  if (!/^https?:\/\//i.test(url)) return jsonError(400, 'BAD_URL', 'url must start with http:// or https://');
  try {
    const client = makeTmsClient({ apiKey: cfg.tmsApiKey, baseUrl: cfg.tmsBaseUrl });
    const result = await client.registerWebhook(url);
    return jsonOk({ ok: true, url, result });
  } catch (err) {
    return errorResponse(err);
  }
}
