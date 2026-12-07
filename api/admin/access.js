// Internal admin (APP_INTERNAL_EMAILS only): the pilot access list (who may sign in) and each tester's plan.
// GET -> { entries: [{ entry, plan, note, created_at, user: { name, email, picture, plan } | null }] }
// POST { action: "add", entry, plan?, note? } | { action: "plan", entry, plan } | { action: "remove", entry }
// Changing the plan also updates accounts that already exist. Removing an entry signs out the people it
// covered unless another rule (company, staff, another entry) still lets them in. Their data is kept.
import { sb } from "../lib/supa.js";
import { currentUser } from "../lib/session.js";
import { isInternalAccount } from "../lib/internal-plan.js";
import { requireZoomMutation } from "../lib/zoom-security.js";
import { ACCESS_PLANS, accessForEmail, normalizeAccessEntry, usersFilterForEntry } from "../lib/access.js";

const enc = encodeURIComponent;
const cleanNote = (v) => { const s = String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 120); return s || null; };

// Plan changes never touch staff accounts (they are unlimited) or company members on a company plan.
async function applyPlan(entry, plan, database) {
  const users = (await database(`app_users?${usersFilterForEntry(entry)}&select=id,email,org_id`)) || [];
  const targets = users.filter((u) => !isInternalAccount(u) && !u.org_id);
  if (targets.length) await database(`app_users?id=in.(${targets.map((u) => enc(u.id)).join(",")})`, { method: "PATCH", body: { plan } });
  return targets.length;
}

export function createAccessHandler({ database = sb, getUser = currentUser, checkAccess = accessForEmail } = {}) {
  return async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");
    try {
      const user = await getUser(req);
      if (!user) return res.status(401).json({ error: "not authenticated" });
      if (!isInternalAccount(user)) return res.status(403).json({ error: "forbidden" });

      if (req.method === "GET") {
        const entries = (await database("app_access?select=entry,plan,note,created_at&order=created_at.desc&limit=500")) || [];
        const emails = entries.filter((e) => !e.entry.startsWith("@")).map((e) => e.entry);
        const users = emails.length ? (await database(`app_users?email=in.(${emails.map(enc).join(",")})&select=email,name,picture,plan`)) || [] : [];
        const byEmail = Object.fromEntries(users.map((u) => [u.email, u]));
        return res.status(200).json({ entries: entries.map((e) => ({ ...e, user: byEmail[e.entry] || null })) });
      }
      if (req.method !== "POST") return res.status(405).json({ error: "GET or POST" });
      requireZoomMutation(req);
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const entry = normalizeAccessEntry(body.entry);
      if (!entry) return res.status(400).json({ error: "invalid_entry" });
      const now = new Date().toISOString();

      if (body.action === "add") {
        const plan = body.plan === undefined ? "free" : body.plan;
        if (!ACCESS_PLANS.includes(plan)) return res.status(400).json({ error: "invalid_plan" });
        const rows = await database("app_access?on_conflict=entry", {
          method: "POST", prefer: "resolution=merge-duplicates,return=representation",
          body: { entry, plan, note: cleanNote(body.note), added_by: user.id, updated_at: now },
        });
        const updatedUsers = await applyPlan(entry, plan, database);
        return res.status(200).json({ ok: true, entry: rows?.[0] || { entry, plan }, updatedUsers });
      }
      if (body.action === "plan") {
        if (!ACCESS_PLANS.includes(body.plan)) return res.status(400).json({ error: "invalid_plan" });
        const rows = await database(`app_access?entry=eq.${enc(entry)}`, { method: "PATCH", prefer: "return=representation", body: { plan: body.plan, updated_at: now } });
        if (!rows?.length) return res.status(404).json({ error: "not_found" });
        const updatedUsers = await applyPlan(entry, body.plan, database);
        return res.status(200).json({ ok: true, updatedUsers });
      }
      if (body.action === "remove") {
        const rows = await database(`app_access?entry=eq.${enc(entry)}`, { method: "DELETE", prefer: "return=representation" });
        if (!rows?.length) return res.status(404).json({ error: "not_found" });
        const users = (await database(`app_users?${usersFilterForEntry(entry)}&select=id,email`)) || [];
        let signedOut = 0;
        for (const u of users) {
          const still = await checkAccess(u.email, { database }).catch(() => ({ allowed: false }));
          if (still.allowed) continue;
          await database(`sessions?user_id=eq.${enc(u.id)}`, { method: "DELETE" });
          signedOut++;
        }
        return res.status(200).json({ ok: true, signedOut });
      }
      return res.status(400).json({ error: "invalid_action" });
    } catch (e) {
      if (e?.code === "invalid_origin" || e?.status === 403) return res.status(403).json({ error: "forbidden" });
      console.error("/api/admin/access error:", e?.code || e?.name || "error");
      return res.status(500).json({ error: "access_unavailable" });
    }
  };
}

export default createAccessHandler();
