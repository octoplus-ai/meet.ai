// Vercel Cron (daily): send each company with an hour pool its usage report for last month, once.
// Daily rather than monthly so a failed run on the 1st is retried the next day; the per-company claim
// (organizations.usage_report_month) keeps it to one email per month.
import { sb } from "../lib/supa.js";
import { ORG_POOL_FIELDS, sendMonthlyReport, prevMonthKey } from "../lib/org-usage.js";

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  const bearer = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const isCron = req.headers["x-vercel-cron"] || (process.env.CRON_SECRET && bearer === process.env.CRON_SECRET);
  if (!isCron) return res.status(401).json({ error: "unauthorized" });
  try {
    const key = prevMonthKey();
    const orgs = (await sb(`organizations?hours_pool=not.is.null&or=(usage_report_month.is.null,usage_report_month.neq.${key})&select=${ORG_POOL_FIELDS}&limit=200`)) || [];
    const results = [];
    for (const org of orgs) {
      try { const r = await sendMonthlyReport(org, key); if (r) results.push(r); }
      catch (e) { results.push({ org: org.id, error: e?.code || e?.name || "error" }); }
    }
    return res.status(200).json({ ok: true, month: key, reports: results });
  } catch (e) {
    return res.status(500).json({ error: "org_usage_unavailable" });
  }
}
