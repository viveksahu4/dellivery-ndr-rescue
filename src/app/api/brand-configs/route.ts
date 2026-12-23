import { errorResponse, jsonError, jsonOk, opsGuard, readJsonBody } from '@/lib/api';
import { listBrandConfigs, TONES, updateBrandConfig } from '@/lib/brandConfig';
import { ALL_ACTIONS, ALL_LANGUAGES } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const guard = opsGuard(req);
  if ('response' in guard) return guard.response;
  try {
    return jsonOk({
      items: await listBrandConfigs(),
      actions: ALL_ACTIONS,
      languages: ALL_LANGUAGES,
      tones: TONES,
    });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PUT(req: Request) {
  const guard = opsGuard(req);
  if ('response' in guard) return guard.response;
  const body = await readJsonBody(req);
  if (!body) return jsonError(400, 'BAD_REQUEST', 'A JSON body is required');
  const brand = String(body.brand ?? '').trim();
  if (!brand) return jsonError(400, 'BRAND_REQUIRED', '"brand" is required');
  try {
    const updated = await updateBrandConfig(brand, {
      tone: typeof body.tone === 'string' ? body.tone : undefined,
      allowed_actions: Array.isArray(body.allowed_actions)
        ? body.allowed_actions.map(String)
        : undefined,
      languages: Array.isArray(body.languages) ? body.languages.map(String) : undefined,
    });
    return jsonOk({ item: updated });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid brand configuration';
    return jsonError(400, 'CONFIG_INVALID', msg);
  }
}
