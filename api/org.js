// Company branding.
// GET  ?logo=<orgId>&v=<n>  -> the org logo image (public brand asset, cacheable).
// GET                        -> { org } summary for the signed-in user (null if none).
// POST { botName?, logo?: dataUrl|null, complete? } -> org admin updates branding; the bot name is
//      mirrored to every member so their notetaker joins meetings with it.
import { sb } from "./lib/supa.js";
import { currentUser } from "./lib/session.js";
import { requireZoomMutation } from "./lib/zoom-security.js";
import { resolveOrg, orgSummary, sanitizeBotName, parseLogo, syncMembersBotName, UUID_RE, ORG_FIELDS } from "./lib/org.js";
import { ORG_POOL_FIELDS, poolStateForOrg, usageSummary } from "./lib/org-usage.js";

const enc = encodeURIComponent;

export default async function handler(req, res) {
  try {
    if (req.method === "GET" && req.query?.logo) {
      const id = String(req.query.logo);
      if (!UUID_RE.test(id)) return res.status(400).end();
      const row = (await sb(`organizations?id=eq.${enc(id)}&select=logo_data`))?.[0];
      if (!row?.logo_data) return res.status(404).end();
      const { mime, bytes } = parseLogo(row.logo_data);
      res.setHeader("Content-Type", mime);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", req.query.v ? "public, max-age=31536000, immutable" : "public, max-age=300");
      return res.status(200).send(bytes);
    }

    res.setHeader("Cache-Control", "no-store");
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: "not authenticated" });
    const found = await resolveOrg(sb, user);

    if (req.method === "GET") {
      // Company admins also see this month's recording hours against the company pool.
      let usage = null;
      if (found?.role === "admin") {
        try {
          const org = (await sb(`organizations?id=eq.${enc(found.org.id)}&select=${ORG_POOL_FIELDS}`))?.[0];
          usage = org ? usageSummary(await poolStateForOrg(org)) : null;
        } catch { usage = null; }
      }
      return res.status(200).json({ org: found ? orgSummary(found.org, found.role) : null, usage });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "GET or POST" });

    requireZoomMutation(req); // same-origin JSON only
    if (!found || found.role !== "admin") return res.status(403).json({ error: "org admin only" });
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const patch = { updated_at: new Date().toISOString() };
    if (body.botName !== undefined) {
      const name = sanitizeBotName(body.botName);
      if (!name) return res.status(400).json({ error: "invalid_bot_name" });
      patch.bot_name = name;
    }
    if (body.logo === null) { patch.logo_data = null; patch.logo_version = (found.org.logo_version || 0) + 1; }
    else if (body.logo !== undefined) { patch.logo_data = parseLogo(body.logo).dataUrl; patch.logo_version = (found.org.logo_version || 0) + 1; }
    if (body.complete === true) patch.setup_done = true;
    const updated = (await sb(`organizations?id=eq.${enc(found.org.id)}&select=${ORG_FIELDS}`, { method: "PATCH", body: patch, prefer: "return=representation" }))?.[0];
    const org = updated || found.org;
    if (org.setup_done && org.bot_name) await syncMembersBotName(sb, org.id, org.bot_name);
    return res.status(200).json({ org: orgSummary(org, found.role) });
  } catch (e) {
    const status = e?.status === 400 || e?.status === 403 ? e.status : 500;
    if (status === 500) console.error("/api/org error:", e?.code || e?.name || "error");
    return res.status(status).json({ error: status === 500 ? "org_unavailable" : (e.message || "bad request") });
  }
}
