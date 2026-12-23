import { errorResponse, jsonError, jsonOk, readJsonBody } from '@/lib/api';
import {
  checkOpsCredentials,
  clearSessionCookie,
  createSession,
  OPS_COOKIE,
  parseCookies,
  sessionCookie,
  verifySession,
} from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const body = await readJsonBody(req);
  if (!body) return jsonError(400, 'BAD_REQUEST', 'A JSON body is required');
  const username = String(body.username ?? '');
  const password = String(body.password ?? '');
  if (!checkOpsCredentials(username, password)) {
    return jsonError(401, 'INVALID_CREDENTIALS', 'Invalid username or password');
  }
  const token = createSession(username);
  const proto = req.headers.get('x-forwarded-proto') || new URL(req.url).protocol.replace(':', '');
  const secure = proto === 'https';
  const res = jsonOk({ ok: true, username });
  res.headers.set('Set-Cookie', sessionCookie(token, { secure }));
  return res;
}

export async function DELETE(req: Request) {
  void req;
  const res = jsonOk({ ok: true });
  res.headers.set('Set-Cookie', clearSessionCookie());
  return res;
}

export async function GET(req: Request) {
  const cookies = parseCookies(req.headers.get('cookie'));
  const session = verifySession(cookies[OPS_COOKIE]);
  if (!session) return jsonError(401, 'UNAUTHORIZED', 'Not logged in');
  return jsonOk({ username: session.username });
}
