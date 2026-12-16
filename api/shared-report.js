// Read-only report by share token. Returns ONLY the one meeting it points to. A per-person token needs that
// person's sign-in; the meeting link follows its link level (api/lib/link-access.js): restricted and company
// links answer 403 needSignIn until a person with access signs in; public links need no login.
import { authorizedShare, isRtmsDeleting, resolveShareToken, meetingLinkGrant } from "./lib/share.js";
import { serializeRtmsMedia } from './lib/rtms-media.js';
import { serializeLegacyMedia } from './lib/legacy-media.js';
import { ownerSharePolicy, downloadAllowed } from './lib/org-access.js';

const maskEmail = (e) => { const [u, d] = String(e || "").split("@"); return (u ? u[0] + "•••" : "•••") + "@" + (d || ""); };

// NEVER hand tokens to a share viewer: the raw row carries every per-person token (and the
// meeting-level share_token) inside shares[] - returning them lets any Viewer replay an
// Editor's token. Keep only the display fields the shared UI needs.
function sanitizeShared(m) {
  if (!m || typeof m !== "object") return m;
  const out = { ...m };
  delete out.share_token;
  out.shares = (Array.isArray(m.shares) ? m.shares : []).map((s) => ({
    email: s && s.email, name: (s && s.name) || "", role: (s && s.role) || "Viewer", picture: (s && s.picture) || "",
  }));
  return out;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const token = new URL(req.url, "http://x").searchParams.get("token");
    if (!token) return res.status(400).json({ error: "no token" });
    // 1) Per-person token -> carries a role (Viewer/Editor). Restricted: require an email-OTP
    //    (verified cookie) before returning the report, unless this browser already verified.
    const r = await resolveShareToken(token);
    if (r) {
      if (isRtmsDeleting(r.meeting)) return res.status(404).json({ error: "not found" });
      // The owner's company turned off sharing outside it: no code would help, so say so instead of asking for one.
      if ((await ownerSharePolicy(r.meeting.user_id)).outside([r.email]).length) return res.status(404).json({ error: "not found" });
      if (!(await authorizedShare(req, token, { resolveShare: async () => r, allowPublic: false }))) {
        return res.status(403).json({ needOtp: true, emailHint: maskEmail(r.email) });
      }
      const canDownload = await downloadAllowed({ access: "share", meeting: r.meeting }, null);
      return res.status(200).json({ meeting: serializeLegacyMedia(serializeRtmsMedia(sanitizeShared(r.meeting), token), token), role: r.role, email: r.email, can_download: canDownload });
    }
    // 2) The meeting link -> Viewer only, at the owner's Link Access level. Restricted / company: sign in with
    //    Google first (the gate), then only people with access / from the company. Public: anyone.
    const link = await meetingLinkGrant(req, token);
    if (link?.grant) {
      const canDownload = await downloadAllowed({ access: "share", meeting: link.meeting }, null);
      return res.status(200).json({ meeting: serializeLegacyMedia(serializeRtmsMedia(sanitizeShared(link.meeting), token), token), role: "Viewer", can_download: canDownload });
    }
    if (link) return res.status(403).json({ needSignIn: true, linkLevel: link.level, company: link.company || "", account: link.signedInAs ? maskEmail(link.signedInAs) : "" });
    return res.status(404).json({ error: "not found" });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
}
