import { sessionUserId } from "./session.js";
import { authorizedShare } from "./share.js";
import { sb } from "./supa.js";
import { LimitError, takeBudget } from "./ai-budget.js";

export const AI_MODEL = process.env.ANTHROPIC_MODEL || "claude-sonnet-4-6";
const enc = encodeURIComponent;

export class AIError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

export function parseBody(req) {
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return body;
  } catch { throw new AIError(400, "invalid_request", "La solicitud no es válida."); }
}

export const rateLimit = takeBudget;

export async function meetingAccess(req, body) {
  const userId = await sessionUserId(req);
  const ids = Array.isArray(body.meetingIds) ? [...new Set(body.meetingIds)] : body.meetingId ? [body.meetingId] : [];
  if (ids.length > 12 || ids.some((id) => typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(id))) {
    throw new AIError(400, "invalid_meetings", "Seleccioná hasta 12 reuniones válidas.");
  }
  if (userId && ids.length) {
    const meetings = await sb(`meetings?id=in.(${ids.map(enc).join(",")})&user_id=eq.${enc(userId)}&select=*,reports(*)`);
    if (meetings.length === ids.length && meetings.every((m) => m.status !== "skipped" && !m.stage_info?.deletion)) return { meetings, userId, ownerId: userId, isOwner: true };
  }
  if (body.shareToken && ids.length <= 1) {
    const access = await authorizedShare(req, body.shareToken);
    if (access?.meeting && (!ids.length || access.meeting.id === ids[0])) {
      const meetings = await sb(`meetings?id=eq.${enc(access.meeting.id)}&select=*,reports(*)`);
      if (meetings.length && meetings[0].status !== "skipped" && !meetings[0].stage_info?.deletion) return { meetings, userId, ownerId: meetings[0].user_id, isOwner: userId === meetings[0].user_id };
    }
  }
  throw new AIError(userId ? 403 : 401, "not_authorized", "Iniciá sesión con la cuenta que tiene acceso a esta reunión.");
}

export function requireGeneration(access) {
  if (!access.isOwner) throw new AIError(403, "owner_required", "Solo el propietario puede generar contenido nuevo. Podés abrir el contenido que ya guardó.");
  if (access.meetings.some((m) => m.status !== "done")) throw new AIError(409, "report_not_ready", "Esperá a que termine de procesarse el informe.");
}

export async function anthropic(body, { timeout = 50000 } = {}) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new AIError(503, "ai_not_configured", "El servicio de IA no está configurado en este ambiente.");
  let response;
  try {
    response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new AIError(504, "ai_timeout", "La IA tardó demasiado en responder. Volvé a intentar.");
  }
  if (!response.ok) {
    const status = response.status;
    const detail = await response.json().catch(() => ({}));
    if (status === 401) throw new AIError(503, "ai_credentials_invalid", "La clave del proveedor de IA no es válida. El administrador debe actualizar la integración.");
    if (status === 402 || /credit balance|insufficient.*credit|billing/i.test(detail?.error?.message || "")) throw new AIError(503, "ai_credits_exhausted", "El proveedor de IA no tiene créditos disponibles. El administrador debe revisar la facturación del proveedor.");
    if ([403, 404].includes(status)) throw new AIError(503, "ai_unavailable", "La integración o el modelo de IA necesita revisión por el administrador.");
    if (status === 429 || status === 529) throw new AIError(503, "ai_busy", "El proveedor de IA está ocupado o sin capacidad. Intentá de nuevo más tarde.");
    throw new AIError(502, "ai_failed", "No se pudo completar la generación. Volvé a intentar.");
  }
  return response;
}

export function sendAIError(res, error) {
  const known = error instanceof AIError || error instanceof LimitError;
  if (!known) console.error("[ai] request failed", error?.name || "Error");
  return res.status(known ? error.status : 503).json({ error: known ? error.code : "generation_unavailable", message: known ? error.message : "No se pudo completar o guardar la generación. Volvé a intentar." });
}
