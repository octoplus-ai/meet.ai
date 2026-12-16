// In-house bot reconciliation feed (secret-auth). Returns every scheduled inhouse-bot meeting
// that should have an armed worker (start within [now-15min, now+7d]). The orchestrator polls
// this on startup + every few minutes so scheduled meetings SURVIVE orchestrator restarts and
// a failed "arm" POST is self-healed. Source of truth = the meetings table.
import { sb } from "../lib/supa.js";
import { effectivePlanForUser } from "../lib/internal-plan.js";
import { limitsForPlan } from "../lib/plan.js";
import { requireEnabledMeeting, meetingLimitMinutes } from "../../shared/meeting-platform.js";
import { zoomSdkRoute } from "../lib/zoom-routing.js";
import { stopOrchestratorJob } from "../lib/orch.js";
import { loadCaptureModes, pendingPlan } from "../lib/capture-mode.js";

export default async function handler(req, res) {
  try {
    const SECRET = process.env.BOT_INGEST_SECRET;
    const given = (req.headers.authorization || "").replace(/^Bearer\s+/i, "") || req.headers["x-bot-ingest-secret"] || "";
    if (!SECRET || given !== SECRET) return res.status(401).json({ error: "unauthorized" });

    // ATTENTIVE FOR THE WHOLE MEETING WINDOW. A bot that arrives before the humans (empty room) is never
    // admitted, times out after the 10-min lobby wait, and marks the meeting "error" - and this feed used to
    // exclude "error" AND stop re-arming 20 min past the start. So if you joined even slightly late, the bot
    // had already given up FOR GOOD and no bot ever came. Now we keep arming a bot across the meeting's real
    // window [start, end] (end_time when known, else a 2h default), so whenever a human shows up - however
    // late - a bot is (or is about to be) waiting in the lobby to be admitted.
    const now = Date.now();
    const DEFAULT_WINDOW_MS = 120 * 60000; // no end_time on the row -> assume a meeting up to 2h long
    const GRACE_MS = 5 * 60000;            // keep attending a few minutes past the scheduled end (meetings run long)
    const from = new Date(now - 4 * 60 * 60000).toISOString(); // 4h back: still catch a long meeting inside its window
    const to = new Date(now + 7 * 86400000).toISOString();
    const staleJoin = now - 11 * 60000;    // a "joining" row not synced in 11 min = the lobby worker died (10-min wait, no heartbeat in the lobby)
    const errCooldown = now - 90 * 1000;   // re-arm a timed-out meeting ~90s after it failed -> near-continuous lobby coverage
    // Retry ONLY admission/inactivity timeouts (empty room, host just late). NOT a denial or a redirect -
    // if the host actively rejected the bot, or the link is wrong, re-knocking every 90s would be spam.
    // Zoom Meeting SDK bot: Zoom only lets it in once the owner is in the meeting, so an owner who arrives late
    // (ZOOM_OWNER_NOT_IN_MEETING after the 10-min wait) gets a fresh bot within the window, like an empty lobby.
    const RETRYABLE_ERR = /NOT_ADMITTED_TIMEOUT|REQUEST_TIMEOUT|HARD_TIMEOUT|ADMISSION_TIMEOUT|ZOOM_OWNER_NOT_IN_MEETING|ZOOM_MEETING_NOT_STARTED|ZOOM_SDK_AUTH_UNAVAILABLE/i;
    const NO_RETRY_ERR = /AUTH_REQUIRED|MEETING_DENIED|CAPTCHA_REQUIRED|POLICY_BLOCKED|PASSCODE_REQUIRED|PASSCODE_INVALID|MEETING_ENDED/i;
    // Google Meet only: since late Oct 2026 Meet intermittently turns automated guests away BEFORE any host sees
    // a request ("You can't join this video call" = POLICY_BLOCKED, a bounce off meet.google.com = REDIRECTED_AWAY,
    // or a knock Meet never registers). A FRESH worker often gets through (VanityPoint 2026-11-27 was admitted on a
    // manual retry; 2026-11-29 22:30 was lost because nothing retried), so on Meet these sole codes retry inside the
    // meeting window like an admission timeout. No host is spammed: the refusal happens before the lobby. Other
    // platforms, and composite codes such as "MEETING_DENIED POLICY_BLOCKED", keep the terminal behaviour above.
    const MEET_REFUSAL_ERR = /^(POLICY_BLOCKED|REDIRECTED_AWAY|JOIN_REQUEST_NOT_REGISTERED)$/i;
    const raw = await sb(
      // org_primary_id set = a colleague's bot covers this meeting (one notetaker per company): never arm it.
      `meetings?capture_mode=eq.inhouse_bot&org_primary_id=is.null&status=in.(scheduled,joining,error)&start_time=gte.${encodeURIComponent(from)}&start_time=lte.${encodeURIComponent(to)}` +
      `&select=id,user_id,meeting_url,start_time,end_time,title,bot_id,status,status_synced_at,error,stage_info&order=start_time.asc&limit=100`
    );
    const inWindow = (r) => {
      const startMs = r.start_time ? new Date(r.start_time).getTime() : now;
      let endMs = r.end_time ? new Date(r.end_time).getTime() : 0;
      if (!(endMs > startMs)) endMs = startMs + DEFAULT_WINDOW_MS; // missing OR stale end (e.g. a reschedule left the old end behind) -> default window
      return now < endMs + GRACE_MS; // future meetings pass (end is ahead); long-past ones are dropped
    };
    // Capture mode (api/lib/capture-mode.js): 'extension' owners never get a notetaker; a hybrid hold keeps
    // the row out until shortly before its countdown ends, then re-arms it to knock right at the end.
    const modes = await loadCaptureModes(sb, (raw || []).map((r) => r.user_id));
    // Zoom: only the official Meeting SDK bot (owner's Zoom connection grants user:read:token). Zoom turns the web
    // bot away every time, so without the SDK nothing is armed (ZOOM_WEB_BOT=1 restores the web bot). A definitive
    // "not connected" also marks the row skipped with the reason and cancels any job already armed; a lookup failure
    // only skips this round.
    const zoomOf = (r) => { try { return requireEnabledMeeting(r.meeting_url, process.env).platform === "zoom"; } catch { return false; } };
    const zoomRoutes = Object.create(null);
    for (const uid of new Set((raw || []).filter(zoomOf).map((r) => r.user_id).filter(Boolean))) zoomRoutes[uid] = await zoomSdkRoute(uid);
    const zoomBlocked = [];
    const plans = new Map();
    const rows = (raw || []).filter((r) => {
      let platform;
      try { platform = requireEnabledMeeting(r.meeting_url, process.env).platform; } catch { return false; }
      if (!inWindow(r)) return false; // the whole meeting window has passed -> stop attending (never loop a bot into a dead room)
      const plan = pendingPlan(r, { mode: modes[r.user_id], platform, now });
      if (!plan.include) return false;
      if (platform === "zoom" && zoomRoutes[r.user_id]?.mode !== "zoom_sdk" && process.env.ZOOM_WEB_BOT !== "1") {
        if (!zoomRoutes[r.user_id]?.transient && r.status !== "error") zoomBlocked.push(r);
        return false;
      }
      plans.set(r.id, plan);
      const syncMs = r.status_synced_at ? new Date(r.status_synced_at).getTime() : 0;
      if (r.status === "scheduled") return true; // future + ongoing scheduled meetings (arms/keeps the boot timer)
      if (r.status === "joining") return !r.status_synced_at || syncMs < staleJoin; // worker died in the lobby -> re-arm (a live, waiting worker stays fresh and is skipped)
      if (r.status === "error") {
        if (!(syncMs < errCooldown)) return false;
        const err = String(r.error || "").trim();
        if (platform === "google_meet" && MEET_REFUSAL_ERR.test(err)) return true; // Meet turned the bot away pre-lobby -> fresh worker
        return !NO_RETRY_ERR.test(err) && RETRYABLE_ERR.test(err); // never admitted (arrived to an empty room) -> keep trying within the window
      }
      return false;
    });

    // SAFETY SWEEP: a meeting stuck "in_call"/"recording" whose worker stopped heartbeating (>15 min;
    // the worker re-posts "recording" every 5 min while healthy) either died mid-recording or missed
    // its one-shot "processing" post. Flip it to "processing" so the UI never shows "recording live"
    // forever. A still-uploading worker then posts "done"; a false flip self-corrects on the next
    // heartbeat (bot/status allows processing->recording). Best-effort; never blocks the pending feed.
    try {
      const staleTs = new Date(Date.now() - 15 * 60000).toISOString();
      await sb(`meetings?capture_mode=eq.inhouse_bot&status=in.(in_call,recording)&status_synced_at=lt.${encodeURIComponent(staleTs)}`,
        { method: "PATCH", body: { status: "processing", status_synced_at: new Date().toISOString() } });
    } catch (e) { /* best-effort */ }

    // Reconciliation must preserve the owner's existing plan cap after a restart.
    // An unavailable owner lookup conservatively retains the Free 60-minute cap.
    const uids = [...new Set(rows.map((r) => r.user_id).filter(Boolean))];
    const names = Object.create(null), caps = Object.create(null);
    if (uids.length) {
      const us = await sb(`app_users?id=in.(${uids.map(encodeURIComponent).join(",")})&select=id,email,plan,notetaker_name`).catch(() => []);
      (us || []).forEach((u) => {
        names[u.id] = u.notetaker_name || "";
        caps[u.id] = meetingLimitMinutes(limitsForPlan(effectivePlanForUser(u)).maxMeetingMin);
      });
    }

    for (const r of zoomBlocked) {
      const reason = zoomRoutes[r.user_id]?.error || "zoom_not_connected";
      const changed = await sb(`meetings?id=eq.${encodeURIComponent(r.id)}&status=eq.${encodeURIComponent(r.status)}`,
        { method: "PATCH", prefer: "return=representation", body: { status: "skipped", error: reason, status_synced_at: new Date().toISOString() } }).catch(() => null);
      if (changed?.length) await stopOrchestratorJob(r.id).catch(() => {});
    }
    // Zoom rows still in the feed are the official Meeting SDK bot's (same decision as scheduleBot).
    const sdkOwners = new Set(Object.keys(zoomRoutes).filter((uid) => zoomRoutes[uid].mode === "zoom_sdk"));

    res.status(200).json({
      pending: rows.map((r) => {
        const parsed = requireEnabledMeeting(r.meeting_url, process.env);
        return {
          meetingId: r.id, botId: r.bot_id, userId: r.user_id, meetingUrl: parsed.url,
          joinAt: plans.get(r.id)?.joinAt || r.start_time, title: r.title || "", botName: names[r.user_id] || "OctoMeet AI",
          maxMeetingMin: caps[r.user_id] || 60,
          ...(parsed.platform === "zoom" && sdkOwners.has(r.user_id) ? { captureMode: "zoom_sdk" } : {}),
        };
      }),
    });
  } catch (e) {
    res.status(500).json({ error: "pending_feed_failed" });
  }
}
