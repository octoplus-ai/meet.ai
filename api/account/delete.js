// Account deletion (GDPR "right to erasure"). Requires a valid session AND an email-confirmation match,
// then permanently deletes ALL of the user's data across every table (children before parents, FK-safe),
// best-effort revokes their Google OAuth token, kills their sessions, and expires the cookie. Irreversible.
// Uses the service-role client (bypasses RLS). Every stored file (R2 recordings/, private/ and recovery/
// folders of the user, legacy Supabase covers) is queued for physical deletion before the rows go and purged
// right away; failures are recorded and retry from the auto-join cron (media-purge.js). A company recording
// that colleagues still have a copy of stays until the last copy goes.
import { sb } from "../lib/supa.js";
import { currentUser } from "../lib/session.js";
import { requestRtmsDeletion } from '../lib/rtms-cleanup.js';
import { requireZoomMutation } from '../lib/zoom-security.js';
import { mediaOwner, supabaseCoverPath, queueMediaPurge, queueFolderPurge, drainMediaPurges } from '../lib/media-purge.js';

export const config = { maxDuration: 60 };

const enc = encodeURIComponent;

export default async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }

  const user = await currentUser(req).catch(() => null);
  if (!user) { res.status(401).json({ error: "not authorized" }); return; }
  const uid = user.id;

  // Guard against accidental / forged deletes: the caller must type their exact email.
  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  if (String(body.confirmEmail || "").trim().toLowerCase() !== String(user.email || "").toLowerCase()) {
    res.status(400).json({ error: "confirm_email_mismatch" }); return;
  }

  try {
    // This existing email-confirmed account action waits for RTMS files to be
    // physically purged. Background cleanup never deletes the account itself;
    // the user retries this confirmed request after receiving a pending result.
    const native = await sb(`meetings?user_id=eq.${enc(uid)}&capture_mode=eq.zoom_rtms&select=id&limit=1`);
    const previousDeletion = native?.length ? [] : await sb(`zoom_rtms_account_deletions?user_id=eq.${enc(uid)}&select=user_id&limit=1`).catch(() => []);
    if (native?.length || previousDeletion?.length) {
      requireZoomMutation(req);
      const result = await requestRtmsDeletion(uid);
      if (result.pending) return res.status(202).json(result);
    }
    // 0) Best-effort: revoke the Google token so access can't linger after erasure.
    try {
      const tok = await sb(`oauth_tokens?user_id=eq.${enc(uid)}&select=access_token,refresh_token`);
      const t = tok && tok[0] && (tok[0].refresh_token || tok[0].access_token);
      if (t) await fetch(`https://oauth2.googleapis.com/revoke?token=${enc(t)}`, { method: "POST" }).catch(() => {});
    } catch (e) {}

    // 1) share_otps has no user_id - delete the ones tied to this user's meeting share tokens.
    try {
      const mtgs = await sb(`meetings?user_id=eq.${enc(uid)}&select=share_token`);
      const tokens = [...new Set((mtgs || []).map((m) => m.share_token).filter(Boolean))];
      if (tokens.length) await sb(`share_otps?token=in.(${tokens.map(enc).join(",")})`, { method: "DELETE" });
    } catch (e) {}

    // 2) Queue the files first, so a failure below cannot strand them; then delete every user-owned row,
    //    children before parents (FK-safe). The folder sweep covers the user's own R2 files; colleague copies
    //    point at another folder and legacy covers live in Supabase Storage, so those go per meeting.
    const rows = await sb(`meetings?user_id=eq.${enc(uid)}&select=id,user_id,capture_mode,stage_info,cover_url`);
    const perMeeting = (rows || []).filter((row) => mediaOwner(row)?.owner !== uid || supabaseCoverPath(row.cover_url));
    const purges = [...await queueMediaPurge(perMeeting, 'account_deleted'), ...await queueFolderPurge(uid)];
    await sb(`reports?user_id=eq.${enc(uid)}`, { method: "DELETE" });
    await sb(`meetings?user_id=eq.${enc(uid)}`, { method: "DELETE" });
    await sb(`artifacts?user_id=eq.${enc(uid)}`, { method: "DELETE" });
    await sb(`bot_jobs?user_id=eq.${enc(uid)}`, { method: "DELETE" });
    await sb(`oauth_tokens?user_id=eq.${enc(uid)}`, { method: "DELETE" });
    await sb(`sessions?user_id=eq.${enc(uid)}`, { method: "DELETE" });
    await sb(`app_users?id=eq.${enc(uid)}`, { method: "DELETE" });
    await drainMediaPurges({ ids: purges.map((p) => p.id), limit: 50, budgetMs: 25000 }).catch(() => {});

    res.setHeader("Set-Cookie", "om_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
    res.status(200).json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
}
