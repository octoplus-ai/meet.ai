// Serverless proxy for the app's CLIENT-SIDE Claude calls (Ask Octo chat, uploaded-report parsing).
// It attaches the API key server-side. HARDENED: this proxy spends real money, so it now REQUIRES a
// valid app session, rate-limits per user, and caps the model + max_tokens. It used to be wide open -
// anyone could POST and burn the account's Claude credits with any model / any output size.
import { sessionUserId } from "./lib/session.js";
import { AI_MODEL, AIError, parseBody, anthropic, rateLimit, sendAIError } from "./lib/ai.js";

// Only the (cheaper) models the app uses client-side. A caller can't proxy a pricey model through us;
// an unknown model is coerced to the default rather than rejected, so a future UI change can't break.
const ALLOWED_MODELS = new Set([AI_MODEL, "claude-sonnet-4-6", "claude-haiku-4-5", "claude-haiku-4-5-20251001"]);
const MAX_TOKENS_CEIL = 8000;

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") { res.status(405).json({ error: "Method not allowed" }); return; }
  try {
    const userId = await sessionUserId(req);
    if (!userId) throw new AIError(401, "not_authenticated", "Iniciá sesión para usar la IA.");
    const body = parseBody(req);
    const messages = (Array.isArray(body.messages) ? body.messages : []).slice(-16);
    if (!messages.length || messages.some((m) => !m || !["user", "assistant"].includes(m.role) || typeof m.content !== "string" || !m.content.trim())) throw new AIError(400, "invalid_messages", "Ingresá un mensaje válido.");
    const system = typeof body.system === "string" ? body.system : "";
    if (system.length + messages.reduce((n, m) => n + m.content.length, 0) > 160000) throw new AIError(413, "context_too_large", "El texto es demasiado largo. Reducí la selección y volvé a intentar.");
    while (messages.length && messages[0].role !== "user") messages.shift();
    if (!messages.length) throw new AIError(400, "invalid_messages", "Ingresá un mensaje válido.");
    await rateLimit(userId, "chat", 30);
    const response = await anthropic({
      model: ALLOWED_MODELS.has(body.model) ? body.model : AI_MODEL,
      max_tokens: Math.max(1, Math.min(Math.floor(Number(body.max_tokens)) || 3000, MAX_TOKENS_CEIL)),
      system, messages: messages.map(({ role, content }) => ({ role, content })),
    });
    return res.status(200).json(await response.json());
  } catch (e) {
    return sendAIError(res, e);
  }
}

export const config = { maxDuration: 60 };
