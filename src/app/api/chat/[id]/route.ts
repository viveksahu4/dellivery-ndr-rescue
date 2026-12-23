import { errorResponse, jsonError, jsonOk } from '@/lib/api';
import { ServiceError, handleCustomerMessage } from '@/lib/services/conversations';
import { getConversation, listMessages, publicConversationView } from '@/lib/services/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Public customer chat view (no ops auth; PII is masked). */
export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const conv = await getConversation(id);
    if (!conv) throw new ServiceError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found');
    const messages = await listMessages(id);
    return jsonOk(publicConversationView(conv, messages));
  } catch (err) {
    return errorResponse(err);
  }
}

/** Customer sends a WhatsApp-style message through the live web chat. */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  let body: Record<string, unknown> | null = null;
  try {
    const raw = await req.json();
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) body = raw as Record<string, unknown>;
  } catch {
    body = null;
  }
  if (!body || typeof body.text !== 'string' || !body.text.trim()) {
    return jsonError(400, 'TEXT_REQUIRED', '"text" is required');
  }
  if (body.text.length > 4000) return jsonError(400, 'TEXT_TOO_LONG', 'Message is too long');
  try {
    const { id } = await context.params;
    const res = await handleCustomerMessage(id, body.text);
    return jsonOk({
      status: res.status,
      language: res.language,
      outcome: res.outcome?.action ?? null,
      messages: res.new_messages.map((m) => ({ id: m.id, role: 'agent', text: m.text, at: m.at })),
    });
  } catch (err) {
    return errorResponse(err);
  }
}
