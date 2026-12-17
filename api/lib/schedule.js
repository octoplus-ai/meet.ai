// Own-bot scheduling shared by manual start and Google Calendar auto-join.
// Historical Recall recordings are still readable; new capture never falls back to Recall.
import { sb } from "./supa.js";
import { recordingGate } from "./plan.js";
import { listUpcomingEvents, annotateEvent } from "./google.js";
import { stopOrchestratorJob } from "./orch.js";
import { applyCalendarTitle, calendarTitleOf } from "./calendar-title.js";
import { parseMeetingUrl, enabledPlatforms, meetingLimitMinutes } from "../../shared/meeting-platform.js";
import { resolveZoomCaptureRoute, scheduleRtmsMeeting, expireRtmsIntents } from './zoom-routing.js';
import { disableRtmsMeeting } from './zoom-rtms.js';
import { httpsServiceOrigin } from './service-url.js';
import { findOrgPrimary, createFollower, convertToFollower, handOffFollowers } from './org-meetings.js';
import { loadCaptureModes, sendsBot } from './capture-mode.js';
import { loadBotGuestContext, ensureBotGuests } from './bot-guest.js';

// Rows disarmed because their owner records from the browser only (capture mode 'extension'). Switching back
// to hybrid or bot re-arms them like a cancelled-then-restored calendar event.
const EXTENSION_ONLY_ERR = "capture mode extension";

// Compatibility entry point for old calendar connections: do not create paid-provider bots.
export async function syncRecallCalendar() {
  return { disabled: "legacy_calendar_disabled", events: 0, scheduled: 0 };
}

async function dispatchOwnBot(payload) {
  const signal = AbortSignal.timeout(10000);
  try {
    const response = await fetch(httpsServiceOrigin(process.env.BOT_ORCHESTRATOR_URL) + "/bots", {
      method: "POST", redirect: "error", signal,
      headers: { "Content-Type": "application/json", "x-orch-secret": process.env.ORCH_SHARED_SECRET || "" },
      body: JSON.stringify(payload),
    });
    let data = null;
    try { data = await response.json(); } catch (error) { if (signal.aborted) throw error; }
    // Never echo upstream messages: they can contain meeting URLs/passcodes.
    if (!response.ok) {
      const status = [400, 409, 422, 429, 502, 503, 504].includes(response.status) ? response.status : 502;
      const safeCodes = ["invalid_meeting_url", "unsupported_platform", "platform_disabled"];
      return { error: safeCodes.includes(data?.error) ? data.error : "bot_dispatch_failed", status };
    }
    // Production returns 201 {id,state}; accept the 202 {jobId,state} variant too.
    const jobId = data?.id || data?.jobId;
    if (!data || data.ok === false || data.error || typeof jobId !== "string" || !jobId || !["queued", "booting", "running"].includes(data.state)) {
      return { error: "bot_dispatch_failed", status: 502 };
    }
    return { ok: true };
  } catch (error) {
    return signal.aborted || ["AbortError", "TimeoutError"].includes(error?.name)
      ? { error: "bot_dispatch_timeout", status: 504 }
      : { error: "bot_backend_unavailable", status: 503 };
  }
}

async function dispatchFailed(meetingId, failure) {
  try {
    // Do not overwrite an in-call/finished recording if a delayed response races a heartbeat.
    await sb(`meetings?id=eq.${encodeURIComponent(meetingId)}&status=in.(scheduled,joining)`, {
      method: "PATCH", body: { status: "error", error: failure.error, status_synced_at: new Date().toISOString() },
    });
  } catch {
    return { ...failure, meeting_id: meetingId, state_update_failed: true };
  }
  return { ...failure, meeting_id: meetingId };
}

// calendarTitle: the event's CURRENT Google Calendar title, passed only by callers that read the
// real event (the calendar sweep, create-meeting). It keeps an existing row's title in step with
// calendar renames (see calendar-title.js); `title` alone is just the initial display title.
export async function scheduleBot(userId, { meetingUrl, title, joinAt, endAt, calendarEventId, botName, manualRetry = false, calendarTitle, captureMode }) {
  let parsed;
  try { parsed = parseMeetingUrl(meetingUrl); }
  catch (error) { return { error: error.code === "unsupported_platform" ? error.code : "invalid_meeting_url", status: 400 }; }
  meetingUrl = parsed.url;
  if (!enabledPlatforms(process.env).has(parsed.platform)) return { error: "platform_disabled", status: 409, platform: parsed.platform };
  const captureRoute = await resolveZoomCaptureRoute(userId, parsed.platform);
  if (captureRoute.mode === 'rtms') return scheduleRtmsMeeting(userId, { meetingUrl, title, joinAt, endAt, calendarEventId, botName, manualRetry }, captureRoute);
  // Official Zoom Meeting SDK bot: same in-house meeting row and lifecycle, another worker image.
  const sdkMode = captureRoute.mode === 'zoom_sdk' ? { captureMode: 'zoom_sdk' } : {};
  const OWN = process.env.BOT_ORCHESTRATOR_URL;
  if (!OWN) return { error: "bot_backend_unavailable", status: 503 };
  // Validate before allocating/rearming a meeting or constructing a callback.
  try { httpsServiceOrigin(OWN); httpsServiceOrigin(process.env.APP_URL || 'https://meet-ai-three-beige.vercel.app'); }
  catch { return { error: 'bot_backend_unavailable', status: 503 }; }
  if (joinAt && !Number.isFinite(new Date(joinAt).getTime())) return { error: "invalid_join_at", status: 400 };
  const now = Date.now();
  const joinDate = joinAt ? new Date(joinAt) : null;
  const endDate = endAt ? new Date(endAt) : null;
  if (endDate && (!Number.isFinite(endDate.getTime()) || endDate.getTime() <= (joinDate?.getTime() ?? now))) return { error: "invalid_end_at", status: 400 };
  // Capture mode 'extension' (the person's or their company's): no notetaker on any platform.
  const mode = captureMode || (await loadCaptureModes(sb, [userId]))[userId];
  if (!sendsBot(mode)) return { error: "capture_mode_extension", status: 409 };
  // Zoom without the official SDK bot (and without ZOOM_WEB_BOT=1): Zoom turns the web bot away every time, so
  // none is sent. A calendar meeting is kept as 'skipped' with the reason, so the list and the calendar explain it.
  if (captureRoute.mode === "unavailable") {
    if (captureRoute.transient) return { error: captureRoute.error, status: 503 };
    const colleague = await findOrgPrimary(userId, meetingUrl, joinDate).catch(() => null);
    if (!colleague) return skipZoomMeeting(userId, { meetingUrl, title, joinDate, endDate, calendarEventId, calendarTitle, manualRetry }, captureRoute.error);
    // a colleague's notetaker covers it: the follower path below joins it without sending a bot
  }
  // The calendar window controls admission retries, never an admitted recording's duration.
  const windowOpen = (start, end) => {
    const startMs = start?.getTime();
    if (!Number.isFinite(startMs)) return false;
    const endMs = end ? new Date(end).getTime() : NaN;
    return now < (endMs > startMs ? endMs : startMs + 120 * 60000) + 5 * 60000;
  };

  if (calendarEventId) {
    // Dedup on the calendar event (one row per event, enforced by a DB unique index). Include ALL
    // statuses so a past errored meeting doesn't trigger a duplicate INSERT (23505) on every sweep.
    const ex = await sb(`meetings?user_id=eq.${userId}&calendar_event_id=eq.${encodeURIComponent(calendarEventId)}&select=id,bot_id,status,start_time,end_time,status_synced_at,meeting_url,error,recording_url,title,calendar_title,org_primary_id`);
    if (ex && ex.length) {
      const m0 = ex[0];
      const evStart = joinDate;
      const lastSync = m0.status_synced_at ? new Date(m0.status_synced_at).getTime() : 0;
      const futureEv = evStart && evStart.getTime() > now + 30000;
      const cooledDown = now - lastSync > 12 * 60000;
      const timeChanged = evStart && m0.start_time && Math.abs(new Date(m0.start_time).getTime() - evStart.getTime()) > 120000;
      const urlChanged = meetingUrl && m0.meeting_url && meetingUrl !== m0.meeting_url;
      // A moved event must not inherit the previous occurrence's end time.
      const eventEnd = endDate?.toISOString() || (!timeChanged ? m0.end_time : null);
      const withinWindow = windowOpen(evStart, eventEnd);
      // Keep the existing completed-report reuse window narrow. Extending admission
      // retries must not detach historical reports from older calendar occurrences.
      const ongoingEv = withinWindow && evStart && evStart.getTime() > now - 60 * 60000;
      const guardedRow = `meetings?id=eq.${encodeURIComponent(m0.id)}&status=eq.${encodeURIComponent(m0.status)}` +
        (m0.status_synced_at ? `&status_synced_at=eq.${encodeURIComponent(m0.status_synced_at)}` : "&status_synced_at=is.null");
      // Calendar polling must not repeatedly knock after a host denial or policy/auth barrier.
      // Only an authenticated manual retry or a changed event may retry these terminal outcomes.
      const ended = /MEETING_ENDED/i.test(m0.error || "");
      const retryBlocked = !manualRetry && (ended
        ? !((timeChanged && futureEv) || urlChanged)
        : /AUTH_REQUIRED|MEETING_DENIED|CAPTCHA_REQUIRED|POLICY_BLOCKED|PASSCODE_REQUIRED|PASSCODE_INVALID/i.test(m0.error || "") && !timeChanged && !urlChanged);
      const rearm = OWN && (
        (m0.status === "error" && !retryBlocked && (manualRetry || (withinWindow && (futureEv || cooledDown || timeChanged || urlChanged)))) ||
        ((m0.status === "scheduled" || m0.status === "joining") && withinWindow && (timeChanged || urlChanged)) ||
        (m0.status === "skipped" && /cancelled or declined|capture mode extension|^zoom_(not_connected|reconnect_required|sdk_unavailable)$/i.test(m0.error || "") && futureEv)
      );
      // REUSED EVENT: the meeting already recorded (done) and the user re-scheduled the SAME
      // calendar event to a new present/future time -> keep the finished report intact, archive
      // the old row's event link (frees the unique index) and fall through to arm a FRESH row.
      const reusedEvent = !rearm && m0.status === "done" && timeChanged && (futureEv || ongoingEv);
      // Same event, same row: follow a calendar rename (a meeting created "(no title)" and named
      // later). Skipped for a re-used event, whose finished report keeps its own title.
      // Best-effort: a title write must never block arming.
      if (!reusedEvent && typeof calendarTitle === "string") {
        try { m0.title = await applyCalendarTitle(m0, calendarTitle); } catch { /* keep arming */ }
      }
      // A colleague's bot covers this meeting: the follower row never arms its own bot. A follower that
      // was skipped (declined) and is wanted again is dropped and re-follows (or arms) below.
      const refollow = !!m0.org_primary_id && !reusedEvent && rearm && m0.status === "skipped";
      if (m0.org_primary_id && !reusedEvent && !refollow) return { already: true, shared: true, meeting: m0 };
      if (refollow) {
        await sb(`meetings?id=eq.${encodeURIComponent(m0.id)}&status=eq.skipped`, { method: "DELETE" });
      } else if (reusedEvent) {
        await sb(`meetings?id=eq.${m0.id}`, { method: "PATCH", body: { calendar_event_id: `${calendarEventId}#${Date.now()}` } });
      } else if (!rearm) {
        // Backfill/update the calendar end for pending rows without resetting their lifecycle.
        // The CAS also protects a recording/ingest that completed after the read above.
        if (endDate && ["scheduled", "joining", "error"].includes(m0.status) && !m0.recording_url && m0.end_time !== endDate.toISOString()) {
          await sb(guardedRow, { method: "PATCH", body: { end_time: endDate.toISOString() } });
        }
        if (["error", "skipped"].includes(m0.status)) return { error: "meeting_not_armed", status: 409, meeting_id: m0.id };
        return { already: true, meeting: m0 };
      }
      if (rearm && !refollow) {
        // A colleague's bot took this meeting over meanwhile: follow it instead of sending a second bot.
        const colleague = await findOrgPrimary(userId, meetingUrl, joinDate, { excludeId: m0.id }).catch(() => null);
        if (colleague) {
          const followed = await convertToFollower(m0, colleague, parsed.platform).catch(() => null);
          if (followed) { await stopOrchestratorJob(m0.id).catch(() => {}); return { already: true, shared: true, meeting: followed }; }
        }
        if (captureRoute.mode === "unavailable") return skipZoomMeeting(userId, { meetingUrl, title, joinDate, endDate, calendarEventId, calendarTitle, manualRetry }, captureRoute.error);
        // Plan limits still apply; every admitted recording is capped at two hours.
        const gate = await recordingGate(userId);
        if (!gate.allow) return { error: "recording_limit", limit: true, plan: gate.plan, usedMin: gate.usedMin, capMin: gate.capMin };
        const schedOwn = futureEv;
        // start_time is ALWAYS the event's real start (never now()): overwriting it to now() made
        // timeChanged permanently true on the next sweep -> infinite re-arm loop for past events.
        const startIso = evStart ? evStart.toISOString() : new Date().toISOString();
        const updated = await sb(guardedRow, { method: "PATCH", prefer: "return=representation", body: {
          status: schedOwn ? "scheduled" : "joining", error: null, meeting_url: meetingUrl,
          start_time: startIso, end_time: eventEnd || null, status_synced_at: new Date().toISOString(),
        } });
        if (!updated?.length) return { error: "meeting_not_armed", status: 409, meeting_id: m0.id };
        const APP0 = httpsServiceOrigin(process.env.APP_URL || 'https://meet-ai-three-beige.vercel.app');
        const dispatched = await dispatchOwnBot({
          meetingId: m0.id, botId: m0.bot_id, userId, meetingUrl, platform: parsed.platform,
          joinAt: schedOwn ? joinAt : null, botName: botName || "OctoMeet AI", maxMeetingMin: meetingLimitMinutes(gate.maxMeetingMin), ...sdkMode,
          callbackUrl: APP0 + "/api/bot/ingest", statusUrl: APP0 + "/api/bot/status", callbackSecret: process.env.BOT_INGEST_SECRET,
        });
        if (!dispatched.ok) return dispatchFailed(m0.id, dispatched);
        return { ok: true, rearmed: true, scheduled: !!schedOwn, bot_id: m0.bot_id, meeting: m0, mode: "inhouse" };
      }
      // (done-reuse falls through: a fresh row is inserted and armed below)
    }
  }
  if (!manualRetry && joinDate && !windowOpen(joinDate, endDate)) return { error: "meeting_not_armed", status: 409 };
  // Cross-path dedup (V1 + V2 + cron): never two bots for the same active meeting URL.
  const exUrl = await sb(`meetings?user_id=eq.${userId}&meeting_url=eq.${encodeURIComponent(meetingUrl)}&status=in.(scheduled,joining,in_call,recording,processing)&select=id,bot_id`);
  if (exUrl && exUrl.length) return { already: true, meeting: exUrl[0] };

  // ===== Own bot only: validated platform, explicitly enabled rollout. =====
  if (OWN) {
    // One bot per meeting per company: when a colleague's bot already covers this meeting, follow it.
    // Lookup failures fall back to the user's own bot (never lose a recording over this).
    const followColleague = async (primary, row) => {
      const meeting = row
        ? await convertToFollower(row, primary, parsed.platform).catch(() => null)
        : await createFollower(userId, primary, {
          title, meetingUrl, platform: parsed.platform, startAt: joinDate, endAt: endDate, calendarEventId,
          calendarTitle: calendarEventId && typeof calendarTitle === "string" ? calendarTitleOf(calendarTitle) : undefined,
        }).catch(() => null);
      if (!meeting) return null;
      if (calendarEventId) annotateEvent(userId, calendarEventId, { kind: "scheduled", botName: botName || "OctoMeet AI" }).catch(() => {});
      return { ok: true, shared: true, scheduled: meeting.status === "scheduled", meeting, mode: "inhouse" };
    };
    const colleague = await findOrgPrimary(userId, meetingUrl, joinDate).catch(() => null);
    if (colleague) { const followed = await followColleague(colleague); if (followed) return followed; }
    if (captureRoute.mode === "unavailable") return skipZoomMeeting(userId, { meetingUrl, title, joinDate, endDate, calendarEventId, calendarTitle, manualRetry }, captureRoute.error);
    // Plan limits still apply; every admitted recording is capped at two hours.
    // Fails open (recordingGate returns allow:true on any lookup error) so a paid user is never blocked.
    const gate = await recordingGate(userId);
    if (!gate.allow) return { error: "recording_limit", limit: true, plan: gate.plan, usedMin: gate.usedMin, capMin: gate.capMin };
    const scheduledOwn = joinDate && joinDate.getTime() > Date.now() + 30 * 1000;
    const botId = "own_" + Math.random().toString(36).slice(2) + Date.now().toString(36);
    const m = await sb("meetings", {
      method: "POST", prefer: "return=representation",
      body: {
        user_id: userId, title: title || "Live meeting", source: "OctoMeet Bot", meeting_url: meetingUrl,
        bot_id: botId, status: scheduledOwn ? "scheduled" : "joining", capture_mode: "inhouse_bot",
        stage_info: { platform: parsed.platform, ...(sdkMode.captureMode ? { capture: 'zoom_sdk' } : {}) },
        start_time: joinDate ? joinDate.toISOString() : new Date().toISOString(), end_time: endDate?.toISOString() || null,
        calendar_event_id: calendarEventId || null,
        ...(calendarEventId && typeof calendarTitle === "string" ? { calendar_title: calendarTitleOf(calendarTitle) } : {}),
      },
    });
    // Two colleagues armed at the same moment (one invite reaches both calendars): the older row keeps the bot.
    const earlier = await findOrgPrimary(userId, meetingUrl, joinDate, { excludeId: m[0].id, olderThan: m[0] }).catch(() => null);
    if (earlier) { const followed = await followColleague(earlier, m[0]); if (followed) return followed; }
    const APP = httpsServiceOrigin(process.env.APP_URL || 'https://meet-ai-three-beige.vercel.app');
    const dispatched = await dispatchOwnBot({
      meetingId: m[0].id, botId, userId, meetingUrl, platform: parsed.platform,
      joinAt: scheduledOwn ? joinAt : null, botName: botName || "OctoMeet AI", maxMeetingMin: meetingLimitMinutes(gate.maxMeetingMin), ...sdkMode,
      callbackUrl: APP + "/api/bot/ingest", statusUrl: APP + "/api/bot/status", callbackSecret: process.env.BOT_INGEST_SECRET,
    });
    if (!dispatched.ok) return dispatchFailed(m[0].id, dispatched);
    if (calendarEventId) annotateEvent(userId, calendarEventId, { kind: "scheduled", botName: botName || "OctoMeet AI" }).catch(() => {});
    return { ok: true, scheduled: !!scheduledOwn, bot_id: botId, meeting: m[0], mode: "inhouse" };
  }

}

// Schedule hosted AND invited events, including tentative/unanswered invitations.
// Organizer identity and calendar write permission are not prerequisites to attend.
export async function armUserCalendar(userId, { botName, days = 7 } = {}) {
  // The notetaker's own Google account never arms its own calendar: it is a GUEST of the meetings it records
  // (bot-guest.js), so arming its calendar would send a second notetaker to the same meeting.
  const guest = await loadBotGuestContext(userId);
  if (guest.botAccount) return { armed: 0, already: 0, skipped: 0, disarmed: 0, total: 0, botAccount: true };
  const captureMode = (await loadCaptureModes(sb, [userId]))[userId];
  if (!sendsBot(captureMode)) return { armed: 0, extensionOnly: true, disarmed: await disarmForExtension(userId) };
  const { events, error, truncated, fetchedAt } = await listUpcomingEvents(userId, { days });
  if (error) return { error, armed: 0 };
  if (process.env.ZOOM_RTMS_ROUTING === 'true') await expireRtmsIntents(userId);
  let armed = 0, already = 0, skipped = 0;
  for (const e of events) {
    if (!e.meetingUrl || e.selfDeclined || e.status === "cancelled") { skipped++; continue; }
    const res = await scheduleBot(userId, { meetingUrl: e.meetingUrl, title: e.title, calendarTitle: e.title, joinAt: e.start, endAt: e.end, calendarEventId: e.id, botName, captureMode });
    if (res.ok) armed++;
    // "already" armed: scheduleBot annotated the event when it was first armed - don't PATCH the
    // calendar event again on every sweep (the orchestrator hits this every few minutes now).
    else if (res.already) already++;
    else skipped++;
  }
  // "Modo Read.ai": the notetaker as a guest of the Meet meetings this person organizes, so it enters without
  // knocking. Best effort and independent of the arming above (never throws, never changes a meeting row).
  const guests = await ensureBotGuests(userId, events, guest);

  // DISARM pass: armed rows whose calendar event vanished (cancelled/deleted) or was declined
  // must not send a bot into a dead room. Skipped entirely when the fetch was TRUNCATED (cap
  // hit with pages pending) - an incomplete list must never mass-skip meetings.
  // Google's timeMin filters on event END: absence is safe to act on only for events that
  // have not started. Include the final minute, but never infer cancellation after start.
  // Keep the far edge inside the feed's timeMax, which filters on event START.
  let disarmed = 0;
  if (!truncated) {
    const base = fetchedAt || Date.now();
    const winStart = new Date(Math.max(base, Date.now())).toISOString(); // strictly future, even after a slow fetch
    const winEnd = new Date(base + days * 86400000 - 10 * 60000).toISOString(); // 10 min inside timeMax
    const armedRows = await sb(`meetings?user_id=eq.${userId}&status=in.(scheduled,joining)&calendar_event_id=not.is.null&start_time=gt.${encodeURIComponent(winStart)}&start_time=lte.${encodeURIComponent(winEnd)}&select=id,calendar_event_id,meeting_url,start_time,capture_mode,status`);
    const liveEvents = new Map(events.map((e) => [e.id, e]));
    for (const row of armedRows) {
      // Recheck after the DB request/previous rows: a meeting may have started meanwhile.
      if (!row.meeting_url || !(new Date(row.start_time).getTime() > Date.now())) continue;
      const ev = liveEvents.get(row.calendar_event_id);
      if (ev && !ev.selfDeclined && ev.status !== "cancelled") continue;
      if (row.capture_mode === 'zoom_rtms') await disableRtmsMeeting(userId, row.id);
      else {
        const changed = await sb(`meetings?id=eq.${row.id}&status=in.(scheduled,joining)`, { method: "PATCH", prefer: 'return=representation', body: { status: "skipped", error: "event cancelled or declined", status_synced_at: new Date().toISOString() } });
        if (!changed?.length) continue;
        await stopOrchestratorJob(row.id);
        // Colleagues still attending keep their notetaker: the oldest follower takes the bot over.
        await handOffFollowers(row.id).catch(() => null);
      }
      disarmed++;
    }
  }
  return { armed, already, skipped, disarmed, total: events.length, botGuestInvited: guests.invited };
}

// Capture mode 'extension': the owner's notetakers that have not started yet are cancelled (their colleagues share
// the same company policy, so no follower takes the bot over). Already started meetings are left alone.
export async function disarmForExtension(userId, { database = sb, stopJob = stopOrchestratorJob, now = Date.now() } = {}) {
  const from = new Date(now).toISOString();
  const rows = await database(`meetings?user_id=eq.${encodeURIComponent(userId)}&capture_mode=eq.inhouse_bot&org_primary_id=is.null&status=eq.scheduled&start_time=gt.${encodeURIComponent(from)}&select=id`).catch(() => []);
  let n = 0;
  for (const r of rows || []) {
    const changed = await database(`meetings?id=eq.${encodeURIComponent(r.id)}&status=eq.scheduled`, { method: "PATCH", prefer: "return=representation", body: { status: "skipped", error: EXTENSION_ONLY_ERR, status_synced_at: new Date(now).toISOString() } }).catch(() => null);
    if (!changed?.length) continue;
    await stopJob(r.id).catch(() => {});
    n++;
  }
  return n;
}

// A Zoom meeting nothing can record (no SDK-ready Zoom connection): never send the web bot. Calendar meetings get a
// 'skipped' row with the reason (an armed one is disarmed); connecting Zoom later re-arms future ones.
async function skipZoomMeeting(userId, { meetingUrl, title, joinDate, endDate, calendarEventId, calendarTitle, manualRetry }, reason) {
  const out = { error: reason, status: 409, skipped: true };
  if (!calendarEventId) return out; // a manual request: the message is enough, no row
  const enc = encodeURIComponent, nowIso = new Date().toISOString();
  const windowEnd = (endDate?.getTime() > joinDate?.getTime() ? endDate.getTime() : (joinDate?.getTime() ?? Date.now()) + 120 * 60000) + 5 * 60000;
  if (!manualRetry && joinDate && Date.now() >= windowEnd) return { error: "meeting_not_armed", status: 409 };
  const ex = (await sb(`meetings?user_id=eq.${enc(userId)}&calendar_event_id=eq.${enc(calendarEventId)}&select=id,status,error,org_primary_id,recording_url,status_synced_at&limit=1`))?.[0];
  if (ex) {
    if (ex.org_primary_id) return { already: true, shared: true, meeting: ex };
    // Already recorded or recording (e.g. before the Zoom connection was lost): keep it, it is not a skip.
    if (ex.recording_url || ["in_call", "recording", "processing", "done"].includes(ex.status)) return { already: true, meeting: ex };
    if (["scheduled", "joining", "error"].includes(ex.status) && !ex.recording_url) {
      const changed = await sb(`meetings?id=eq.${enc(ex.id)}&status=eq.${enc(ex.status)}`, { method: "PATCH", prefer: "return=representation", body: { status: "skipped", error: reason, status_synced_at: nowIso } });
      if (changed?.length && ex.status !== "error") await stopOrchestratorJob(ex.id).catch(() => {});
      return { ...out, meeting: changed?.[0] || ex };
    }
    if (ex.status === "skipped" && /^zoom_/.test(ex.error || "") && ex.error !== reason) {
      await sb(`meetings?id=eq.${enc(ex.id)}&status=eq.skipped`, { method: "PATCH", body: { error: reason } });
    }
    return { ...out, meeting: ex };
  }
  const m = await sb("meetings", { method: "POST", prefer: "return=representation", body: {
    user_id: userId, title: title || "Zoom meeting", source: "OctoMeet Bot", meeting_url: meetingUrl,
    bot_id: "own_" + Math.random().toString(36).slice(2) + Date.now().toString(36), status: "skipped", error: reason,
    capture_mode: "inhouse_bot", stage_info: { platform: "zoom" }, status_synced_at: nowIso,
    start_time: joinDate ? joinDate.toISOString() : nowIso, end_time: endDate?.toISOString() || null, calendar_event_id: calendarEventId,
    ...(typeof calendarTitle === "string" ? { calendar_title: calendarTitleOf(calendarTitle) } : {}),
  } });
  return { ...out, meeting: m?.[0] || null };
}
