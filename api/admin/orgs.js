// Internal admin (APP_INTERNAL_EMAILS only): create and list company accounts.
// GET  -> { orgs: [...] }
// POST { name, domains, adminEmails } -> creates the org and attaches existing users of those domains.
import { sb } from "../lib/supa.js";
import { currentUser } from "../lib/session.js";
import { isInternalAccount } from "../lib/internal-plan.js";
import { requireZoomMutation } from "../lib/zoom-security.js";
import { cleanText, normalizeDomains, normalizeEmails, roleFor, ORG_LIMITS, UUID_RE } from "../lib/org.js";
import { ORG_POOL_FIELDS, poolStateForOrg, usageSummary, monthKey, prevMonthKey } from "../lib/org-usage.js";
import { driveSettings, parseDriveId } from "../lib/drive-export.js";

const enc = encodeURIComponent;
const MEMBER_PLANS = new Set(["starter", "pro", "business", "enterprise"]);

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: "not authenticated" });
    if (!isInternalAccount(user)) return res.status(403).json({ error: "forbidden" });

    if (req.method === "GET") {
      const orgs = (await sb(`organizations?select=bot_name,domains,setup_done,logo_version,created_at,${ORG_POOL_FIELDS}&order=created_at.desc&limit=200`)) || [];
      // This month's hours against each company's pool (companies without a pool show none).
      for (const o of orgs) {
        try { o.usage = usageSummary(await poolStateForOrg(o)); } catch { o.usage = null; }
        o.drive_export = driveSettings(o);
        delete o.usage_alerts;
      }
      return res.status(200).json({ orgs });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "GET or POST" });
    requireZoomMutation(req);
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});

    // Copy of every recording to the company's Google Shared Drive (drive-export.js). Stored under
    // usage_alerts.driveExport with a compare-and-set, so a usage alert written at the same time is not lost.
    if (body.action === "drive") {
      if (!UUID_RE.test(String(body.orgId || ""))) return res.status(400).json({ error: "invalid_org" });
      const sharedDriveId = body.sharedDriveId ? parseDriveId(body.sharedDriveId) : "";
      if (sharedDriveId === null || (body.enabled && !sharedDriveId)) return res.status(400).json({ error: "invalid_drive" });
      const driveExport = { enabled: !!body.enabled, sharedDriveId, shareAttendees: !!body.shareAttendees };
      for (let attempt = 0; attempt < 3; attempt++) {
        const org = (await sb(`organizations?id=eq.${enc(body.orgId)}&select=id,usage_alerts`))?.[0];
        if (!org) return res.status(404).json({ error: "not_found" });
        const prior = org.usage_alerts && typeof org.usage_alerts === "object" ? org.usage_alerts : {};
        const saved = await sb(`organizations?id=eq.${enc(org.id)}&usage_alerts=eq.${enc(JSON.stringify(prior))}`, { method: "PATCH", prefer: "return=representation", body: { usage_alerts: { ...prior, driveExport }, updated_at: new Date().toISOString() } });
        if (saved?.length) return res.status(200).json({ ok: true, drive_export: driveSettings(saved[0]) });
      }
      return res.status(409).json({ error: "busy_try_again" });
    }
    // Contract terms of an existing company: hour pool, extra hours for this month, what happens past
    // the pool, and the plan every member gets (applied to current members now and to new ones on join).
    if (body.action === "terms") {
      if (!UUID_RE.test(String(body.orgId || ""))) return res.status(400).json({ error: "invalid_org" });
      const int = (v, max) => (v === null || v === "" || v === undefined ? null : Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= max ? Number(v) : NaN);
      const pool = int(body.hoursPool, 100000), extra = int(body.extraHours, 100000);
      if (Number.isNaN(pool) || Number.isNaN(extra) || pool === 0) return res.status(400).json({ error: "invalid_hours" });
      if (body.overagePolicy !== undefined && !["allow", "block"].includes(body.overagePolicy)) return res.status(400).json({ error: "invalid_policy" });
      if (body.memberPlan !== undefined && body.memberPlan !== null && !MEMBER_PLANS.has(body.memberPlan)) return res.status(400).json({ error: "invalid_plan" });
      const patch = { updated_at: new Date().toISOString(), hours_pool: pool, extra_hours: extra || 0, extra_hours_month: extra ? monthKey() : null };
      if (body.overagePolicy !== undefined) patch.overage_policy = body.overagePolicy;
      if (body.memberPlan !== undefined) patch.member_plan = body.memberPlan || null;
      const org = (await sb(`organizations?id=eq.${enc(body.orgId)}&select=id,${ORG_POOL_FIELDS}`, { method: "PATCH", body: patch, prefer: "return=representation" }))?.[0];
      if (!org) return res.status(404).json({ error: "not_found" });
      // The first monthly report covers the first month with a pool, not the months before the contract.
      if (pool) await sb(`organizations?id=eq.${enc(org.id)}&usage_report_month=is.null`, { method: "PATCH", body: { usage_report_month: prevMonthKey() } });
      if (patch.member_plan) await sb(`app_users?org_id=eq.${enc(org.id)}`, { method: "PATCH", body: { plan: patch.member_plan } });
      return res.status(200).json({ ok: true });
    }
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
