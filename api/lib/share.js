// Mint (or reuse) a per-meeting public share token. The token is an unguessable random
// string; anyone with the link can VIEW that one report read-only (no Google login).
import { sb } from "./supa.js";
import { randomToken, isShareVerified, isSameOriginRequest } from "./session.js";

export async function ensureShareToken(meetingId, userId) {
  const rows = await sb(`meetings?id=eq.${encodeURIComponent(meetingId)}&user_id=eq.${userId}&select=id,share_token`);
  if (!rows.length) return null;
  if (rows[0].share_token) return rows[0].share_token;
  const tok = randomToken();
  await sb(`meetings?id=eq.${encodeURIComponent(meetingId)}&user_id=eq.${userId}`, { method: "PATCH", body: { share_token: tok } });
  return tok;
}

// Resolve a per-person share token -> { meeting (raw row + reports), role, email } or null.
// The token gets you in; the ROLE is always read from the DB (never trusted from the URL).
export async function resolveShareToken(token) {
  if (typeof token !== "string" || !/^[a-f0-9]{48}$/i.test(token)) return null;
  const q = encodeURIComponent(JSON.stringify([{ token }]));
  let rows;
  try { rows = await sb(`meetings?shares=cs.${q}&select=*,reports(*)`); } catch (e) { return null; }
  if (!rows || !rows.length) return null;
  const m = rows[0];
  if (m.status === "skipped" || m.stage_info?.deletion) return null;
  const entry = (m.shares || []).find((s) => s && s.token === token && !s.revoked);
  if (!entry) return null;
  return { meeting: m, role: entry.role === "Editor" ? "Editor" : "Viewer", email: entry.email, magic: entry.magic || null };
}

// All report/media/artifact access must use this helper. Resolving an invitation alone
// does not prove the visitor controls its email address.
export async function authorizedShare(req, token) {
  if (!isSameOriginRequest(req)) return null;
  if (typeof token !== "string" || !/^[a-f0-9]{48}$/i.test(token)) return null;
  const person = await resolveShareToken(token);
  if (person) return person.email && isShareVerified(req, token, person.email) ? person : null;
  const rows = await sb(`meetings?share_token=eq.${encodeURIComponent(token)}&select=*,reports(*)`);
  const meeting = rows[0];
  return meeting && meeting.status !== "skipped" && !meeting.stage_info?.deletion && meeting.link_access !== "restricted" ? { meeting, role: "Viewer", email: null } : null;
}
