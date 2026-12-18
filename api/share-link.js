// Mint/return the meeting link (used by "Copy link" + the share email), and persist the owner's Link Access level
// (restricted / org / public, api/lib/link-access.js). The token always exists once copied; shared-report.js
// enforces the level on every open, so changing it changes who the same URL opens for - Google Docs semantics.
import { sb } from "./lib/supa.js";
import { parseCookies } from "./lib/session.js";
import { ensureShareToken } from "./lib/share.js";
import { ownerSharePolicy, loadUser, loadOrg } from "./lib/org-access.js";
import { LINK_LEVELS, linkCompany } from "./lib/link-access.js";

const APP = (process.env.APP_URL || "https://meet.octoplusteam.com").replace(/\/+$/, "") + "/";

export default async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  try {
    const t = parseCookies(req).om_session;
    const s = await sb(`sessions?token=eq.${encodeURIComponent(t || "")}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&select=user_id`);
    if (!s.length) return res.status(401).json({ error: "not authenticated" });
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    if (!body.meetingId) return res.status(400).json({ error: "no meetingId" });

    const level = body.setAccess;
    if (level != null && !LINK_LEVELS.includes(level)) return res.status(400).json({ error: "invalid_link_access" });
    // "Anyone with the link" is sharing outside the company: off when the company turned that off (externalSharing)
    // or specifically disabled anonymous link access (allowPublicLinks). Both policies independently gate PUBLIC.
    if (level === "public") {
      const policy = await ownerSharePolicy(s[0].user_id);
      if (!policy.externalAllowed) return res.status(403).json({ error: "external_sharing_disabled" });
      if (!policy.publicLinksAllowed) return res.status(403).json({ error: "public_links_disabled" });
    }
    // "Anyone at <company>" needs a company: the owner's, else their own work email domain (never a public mail one).
    if (level === "org") {
      const owner = await loadUser(s[0].user_id);
      if (!linkCompany(owner, owner?.org_id ? await loadOrg(owner.org_id) : null)) return res.status(400).json({ error: "no_company_domain" });
    }
    if (level) {
      await sb(`meetings?id=eq.${encodeURIComponent(body.meetingId)}&user_id=eq.${s[0].user_id}`, {
        method: "PATCH", body: { link_access: level },
      });
      if (!body.copy) return res.status(200).json({ ok: true, access: level });
    }

    const tok = await ensureShareToken(body.meetingId, s[0].user_id);
    if (!tok) return res.status(404).json({ error: "not found" });
    res.status(200).json({ token: tok, url: APP + "?share=" + tok });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
}
