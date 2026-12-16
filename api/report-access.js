// Per-person report access list (Viewer/Editor) persisted in meetings.shares jsonb.
// Each entry: { email, role, name, token }. Token -> the person's role-bearing share link.
// Authorized for the Owner (session) OR an Editor (valid Editor share token).
import { sb } from "./lib/supa.js";
import { parseCookies } from "./lib/session.js";
import { randomToken } from "./lib/session.js";
import { authorizedShare } from "./lib/share.js";
import { ownerSharePolicy } from "./lib/org-access.js";
import { linkLevel } from "./lib/link-access.js";

const arr = (x) => (Array.isArray(x) ? x : []);
// Public projection: NEVER leak a share entry's secret token/magic to a non-owner - otherwise a
// collaborator could steal every other invitee's private link and impersonate them.
const pub = (s) => ({ email: s.email, name: s.name || "", role: s.role || "Viewer", picture: s.picture || "" });

// Returns { shares, ownerId, isOwner, linkAccess } if the caller may manage access for this meeting, else null.
async function authorize(req, meetingId, shareToken) {
  const t = parseCookies(req).om_session;
  if (t) {
    const s = await sb(`sessions?token=eq.${encodeURIComponent(t)}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&select=user_id`);
    if (s.length) {
      const m = await sb(`meetings?id=eq.${encodeURIComponent(meetingId)}&user_id=eq.${s[0].user_id}&select=id,shares,user_id,share_token,link_access`);
      if (m.length) return { shares: arr(m[0].shares), ownerId: m[0].user_id, isOwner: true, linkAccess: linkLevel(m[0]) };
    }
  }
  if (shareToken) {
    const r = await authorizedShare(req, shareToken, { meetingId, minRole: 'Editor' });
    if (r && r.role === "Editor" && r.meeting.id === meetingId) return { shares: arr(r.meeting.shares), ownerId: r.meeting.user_id, isOwner: false, linkAccess: linkLevel(r.meeting) };
  }
  return null;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const url = new URL(req.url, "http://x");
    if (req.method === "GET") {
      const meetingId = url.searchParams.get("meetingId");
      const a = await authorize(req, meetingId, url.searchParams.get("shareToken"));
      if (!a) return res.status(401).json({ error: "not authorized" });
      // linkAccess: the meeting link's level, so the share dialog shows what the server enforces.
      return res.status(200).json({ shares: a.isOwner ? a.shares : a.shares.map(pub), linkAccess: a.linkAccess });
    }
    if (req.method === "POST") {
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const { meetingId } = body;
      // Accept one email OR a batch. The shares column is a whole-array PATCH, so N parallel
      // single-email POSTs race and drop entries - the batch form does one read-modify-write.
      const emails = [...new Set((Array.isArray(body.emails) ? body.emails : [body.email]).map((x) => String(x || "").trim().toLowerCase()).filter(Boolean))];
      if (!meetingId || !emails.length) return res.status(400).json({ error: "bad request" });
      const a = await authorize(req, meetingId, body.shareToken);
      if (!a) return res.status(401).json({ error: "not authorized" });
      if (!body.remove) {
        const blocked = (await ownerSharePolicy(a.ownerId)).outside(emails);
        if (blocked.length) return res.status(403).json({ error: "external_sharing_disabled", emails: blocked });
      }
      let shares = a.shares;
      if (!a.isOwner) {
        // A non-owner (Editor-token caller) may ONLY add brand-new Viewers - never grant Editor,
        // remove, or modify an existing entry, which would let them hijack the owner's share ACL.
        if (body.remove) return res.status(403).json({ error: "owner only" });
        for (const e of emails) {
          if (shares.some((s) => (s.email || "").toLowerCase() === e)) continue;
          shares = shares.concat([{ email: e, role: "Viewer", name: "", picture: "", token: randomToken(), magic: randomToken() }]);
        }
      } else {
        for (const e of emails) {
          const existing = shares.find((s) => (s.email || "").toLowerCase() === e);
          shares = shares.filter((s) => (s.email || "").toLowerCase() !== e);
          if (!body.remove) {
            // body.name only applies when a single address is being upserted.
            shares.push({ email: e, role: body.role === "Editor" ? "Editor" : "Viewer", name: (emails.length === 1 && body.name) || (existing && existing.name) || "", picture: (existing && existing.picture) || "", token: (existing && existing.token) || randomToken(), magic: (existing && existing.magic) || randomToken() });
          }
        }
      }
      await sb(`meetings?id=eq.${encodeURIComponent(meetingId)}`, { method: "PATCH", body: { shares } });
      return res.status(200).json({ ok: true, shares: a.isOwner ? shares : shares.map(pub) });
    }
    res.status(405).json({ error: "method not allowed" });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
}
