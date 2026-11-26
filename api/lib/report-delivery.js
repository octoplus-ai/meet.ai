import { limitRpc, LimitError } from "./ai-budget.js";
import { sb } from "./supa.js";
import { isAllowedEmail } from "./session.js";

// Source, final report and metadata-only deliveries use the same deletion-aware transaction.
// Partial report writes preserve unspecified columns; no DELETE/INSERT window exists.
export async function saveMediaReport(userId, meetingId, report = null, patch = {}) {
  const owner = (await sb(`app_users?id=eq.${encodeURIComponent(userId)}&select=email`))?.[0];
  if (!owner || !isAllowedEmail(owner.email)) throw new LimitError(403,"owner_not_allowed","La cuenta propietaria ya no tiene acceso a este ambiente.");
  const result = await limitRpc("ai_save_media_report", { p_user_id: userId, p_meeting_id: meetingId, p_report: report, p_patch: patch });
  if (!result.ok) throw new LimitError(409, "meeting_deleted", "La reunión ya no está disponible para guardar este informe.");
  return result;
}
