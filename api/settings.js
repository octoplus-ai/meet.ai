// GET/POST user settings (auto_join, notetaker_name) on app_users.
import { sb, withoutColumn } from "./lib/supa.js";
import { parseCookies } from "./lib/session.js";
import { defaultBotName } from "./lib/org.js";
import { SHARE_LEVELS, prefsForLevel, effectiveShareLevel } from "./lib/recap-prefs.js";
import { externalSharingAllowed } from "./lib/org-settings.js";
import { effectiveCaptureMode, captureModeSource, hybridWaitMin, normalizeCaptureMode } from "./lib/capture-mode.js";
import { botGuestEmail, grantsEventWrite, botGuestEnabled } from "./lib/calendar-guests.js";

// Retired recording options are ignored for older clients, without changing
// unrelated sharing preferences or deleting any existing meeting media.
function activeSharingPrefs(value) {
  const prefs = value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {};
  delete prefs.pipDuringShare;
  delete prefs.pipCorner;
  return prefs;
}

async function userId(req) {
  const t = parseCookies(req).om_session;
  const s = await sb(`sessions?token=eq.${encodeURIComponent(t || "")}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&select=user_id`);
  return s.length ? s[0].user_id : null;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const uid = await userId(req);
    if (!uid) return res.status(401).json({ error: "not authenticated" });

    // Report Sharing defaults. Who gets the recap is one level (api/lib/recap-prefs.js): "me" until the user
    // chooses; defaults are shown, never written, so "never chose" stays distinguishable.
    const prefDefaults = { oneClick: true, internalRole: "Editor", updateCalendar: true };
    const companyOf = async (orgId) => {
      if (!orgId) return null;
      const q = `organizations?id=eq.${encodeURIComponent(orgId)}&select=id,name,bot_name`;
      return (await withoutColumn(() => sb(`${q},settings`), () => sb(q)))?.[0] || null; // before the settings migration: no company policy
    };
    if (req.method === "GET") {
      const u = await sb(`app_users?id=eq.${uid}&select=id,email,plan,auto_join,notetaker_name,recall_calendar_id,recall_calendar_status,sharing_prefs,policy,org_id`);
      const row = u[0] || {};
      const org = await companyOf(row.org_id);
      if (org) row.notetaker_name = org.bot_name || defaultBotName(org.name); // company accounts: the bot name is set by the company
      const externalAllowed = externalSharingAllowed(org);
      const level = effectiveShareLevel(row, { externalAllowed });
      const prefs = { ...prefDefaults, ...activeSharingPrefs(row.sharing_prefs), ...prefsForLevel(level) };
      const policy = (row.policy && typeof row.policy === "object") ? { ...row.policy } : {};
      if (org) policy.notetakerName = row.notetaker_name;
      // Who records (api/lib/capture-mode.js): the company's policy when there is one, else the person's own.
      const capture = { capture_mode: effectiveCaptureMode(row, org), capture_mode_source: captureModeSource(row, org), hybrid_wait_min: hybridWaitMin(row, org, process.env) };
      // "Modo Read.ai" (api/lib/bot-guest.js): may OctoMeet add the notetaker as a guest to the meetings this person
      // organizes? granted = the calendar.events consent (?perm=invite); enabled = policy.botGuest !== false.
      const tok = (await sb(`oauth_tokens?user_id=eq.${uid}&provider=eq.google&select=scope`).catch(() => []))?.[0];
      const botGuest = { granted: grantsEventWrite(tok?.scope), enabled: botGuestEnabled(row.policy), email: botGuestEmail(process.env) };
      return res.status(200).json({ bot_guest: botGuest, share_level: level, external_sharing_allowed: externalAllowed, org_locked: !!org, org_name: org ? org.name : null, auto_join: row.auto_join !== false, notetaker_name: row.notetaker_name || "OctoMeet AI", recall_connected: !!row.recall_calendar_id, recall_status: row.recall_calendar_status || null, sharing_prefs: prefs, policy, ...capture });
    }
    if (req.method === "POST") {
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const patch = {};
      if (typeof body.auto_join === "boolean") patch.auto_join = body.auto_join;
      if (typeof body.notetaker_name === "string") patch.notetaker_name = body.notetaker_name.slice(0, 80);
      if (body.sharing_prefs && typeof body.sharing_prefs === "object" && !Array.isArray(body.sharing_prefs)) {
        const cur = (await sb(`app_users?id=eq.${uid}&select=id,email,plan,sharing_prefs,org_id`))[0] || {};
        const incoming = activeSharingPrefs(body.sharing_prefs);
        const next = { ...activeSharingPrefs(cur.sharing_prefs), ...incoming };
        if ("shareLevel" in incoming) {
          if (!SHARE_LEVELS.includes(incoming.shareLevel)) return res.status(400).json({ error: "invalid_share_level" });
          // A company that turned off sharing outside the company keeps its members at "org".
          const externalAllowed = externalSharingAllowed(await companyOf(cur.org_id));
          Object.assign(next, prefsForLevel(effectiveShareLevel({ sharing_prefs: { shareLevel: incoming.shareLevel } }, { externalAllowed })));
        } else if (["autoRecap", "internalAccess", "externalAccess"].some((k) => k in incoming)) {
          delete next.shareLevel; // an older client sent the three switches: they decide (shareLevel() maps them)
        }
        patch.sharing_prefs = next;
      }
      // Meeting Policy: store the whole object AND sync the auto_join + notetaker_name columns
      // the cron/calendar arming already reads, so policy actually drives the bot.
      if (body.policy && typeof body.policy === "object") {
        if ("botGuest" in body.policy && typeof body.policy.botGuest !== "boolean") return res.status(400).json({ error: "invalid_bot_guest" });
        if ("captureMode" in body.policy) {
          const me = (await sb(`app_users?id=eq.${uid}&select=org_id`))[0] || {};
          // Company members follow the company's policy: their own value is dropped (an older copy of the whole
          // policy object may still carry it), never stored and never an error for the other fields.
          if (me.org_id) { body.policy = { ...body.policy }; delete body.policy.captureMode; }
          else if (!normalizeCaptureMode(body.policy.captureMode)) return res.status(400).json({ error: "invalid_capture_mode" });
        }
        const cur = (await sb(`app_users?id=eq.${uid}&select=policy`))[0] || {};
        patch.policy = { ...((cur.policy && typeof cur.policy === "object") ? cur.policy : {}), ...body.policy };
        if (typeof patch.policy.autoJoin === "boolean") patch.auto_join = patch.policy.autoJoin;
        if (typeof patch.policy.notetakerName === "string") patch.notetaker_name = patch.policy.notetakerName.slice(0, 80);
      }
      // Company accounts: members cannot rename the bot (the company admin sets it in /api/org).
      if ("notetaker_name" in patch) {
        const me = (await sb(`app_users?id=eq.${uid}&select=org_id`))[0] || {};
        if (me.org_id) delete patch.notetaker_name;
      }
      if (Object.keys(patch).length) await sb(`app_users?id=eq.${uid}`, { method: "PATCH", body: patch });
      return res.status(200).json({ ok: true, ...patch });
    }
    res.status(405).json({ error: "method not allowed" });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
}
