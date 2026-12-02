// Internal admin (APP_INTERNAL_EMAILS only): create and list company accounts.
// GET  -> { orgs: [...] }
// POST { name, domains, adminEmails } -> creates the org and attaches existing users of those domains.
import { sb } from "../lib/supa.js";
import { currentUser } from "../lib/session.js";
import { isInternalAccount } from "../lib/internal-plan.js";
import { requireZoomMutation } from "../lib/zoom-security.js";
import { cleanText, normalizeDomains, normalizeEmails, roleFor, ORG_LIMITS } from "../lib/org.js";

const enc = encodeURIComponent;

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: "not authenticated" });
    if (!isInternalAccount(user)) return res.status(403).json({ error: "forbidden" });

    if (req.method === "GET") {
      const orgs = await sb("organizations?select=id,name,bot_name,domains,admin_emails,setup_done,logo_version,created_at&order=created_at.desc&limit=200");
      return res.status(200).json({ orgs: orgs || [] });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "GET or POST" });
    requireZoomMutation(req);
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const name = cleanText(body.name, ORG_LIMITS.name);
    const domains = normalizeDomains(body.domains);
    const adminEmails = normalizeEmails(body.adminEmails);
    if (!name || !domains.length || !adminEmails.length) return res.status(400).json({ error: "name, at least one company domain and one admin email are required" });
    // One company per domain.
    for (const d of domains) {
      const taken = await sb(`organizations?domains=cs.${enc("{" + d + "}")}&select=id&limit=1`);
      if (taken?.length) return res.status(409).json({ error: `domain ${d} already belongs to a company` });
    }
    const org = (await sb("organizations?select=id,name,bot_name,domains,admin_emails,setup_done,logo_version,created_at", {
      method: "POST", body: { name, domains, admin_emails: adminEmails, created_by: user.id }, prefer: "return=representation",
    }))?.[0];
    // Attach users who already have an account with one of the domains (or are listed as admins).
    const existing = [];
    for (const d of domains) existing.push(...((await sb(`app_users?email=ilike.${enc("*@" + d)}&org_id=is.null&select=id,email`)) || []));
    for (const e of adminEmails) existing.push(...((await sb(`app_users?email=eq.${enc(e)}&org_id=is.null&select=id,email`)) || []));
    const seen = new Set();
    for (const u of existing) {
      if (seen.has(u.id)) continue; seen.add(u.id);
      await sb(`app_users?id=eq.${enc(u.id)}&org_id=is.null`, { method: "PATCH", body: { org_id: org.id, org_role: roleFor(org, u.email) } });
    }
    return res.status(200).json({ org, attached: seen.size });
  } catch (e) {
    if (e?.code === "invalid_origin") return res.status(403).json({ error: "forbidden" });
    console.error("/api/admin/orgs error:", e?.code || e?.name || "error");
    return res.status(500).json({ error: "admin_unavailable" });
  }
}
