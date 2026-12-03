// One notetaker per meeting per company (organizations).
// The first member whose bot is armed for a meeting owns the bot: that row is the PRIMARY. Any other
// member of the same company in that meeting gets a FOLLOWER row (meetings.org_primary_id = primary id):
// no second bot is dispatched, the follower mirrors the primary's live status, and when the primary's
// report is ready it is copied to the follower (same video and report; the follower owns its copy).
// If the primary's owner drops the meeting before it starts (declines, disables the bot), the oldest
// follower takes over and the pending feed arms a bot for it. Deleting an unfinished primary hands the
// row itself to a follower, so a running bot keeps recording for the others.
import { sb } from "./supa.js";
import { parseMeetingUrl } from "../../shared/meeting-platform.js";

const enc = encodeURIComponent;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// A primary in any of these states still covers the meeting ("error" is retried inside the window).
const FOLLOWABLE = "scheduled,joining,in_call,recording,processing,error";
const LIVE = new Set(["joining", "in_call", "recording"]);
// Recurring Meet events reuse one URL, so the same meeting = same URL AND a start within 15 minutes.
const MATCH_MS = 15 * 60000;
const MIRROR_KEYS = ["status", "status_synced_at", "error", "recording_url"];
const REPORT_SKIP = new Set(["id", "meeting_id", "user_id", "created_at"]);

const nowIso = () => new Date().toISOString();
export const newBotId = () => "own_" + Math.random().toString(36).slice(2) + Date.now().toString(36);
// Where the follower's video lives (legacy-media resolves the R2 key from it).
const orgSource = (primary) => ({ meetingId: primary.id, userId: primary.user_id });
function stageWithout(stage, ...keys) {
  const out = { ...(stage && typeof stage === "object" ? stage : {}) };
  for (const k of keys) delete out[k];
  return out;
}

// The same meeting can reach two colleagues as different link text: a Zoom vanity host
// (us02web.zoom.us vs zoom.us), Meet's ?authuser=1, a Teams thread id percent-encoded differently.
// The meeting is the platform plus its id; only links without an id (Zoom /my/ personal links)
// fall back to the exact link.
export function meetingKey(url) {
  try { const p = parseMeetingUrl(url); return p.meetingId ? `${p.platform}:${p.meetingId}` : `url:${p.url}`; }
  catch { return `url:${url}`; }
}
// A link fragment safe to search for (letters, digits, - and _ are never percent-encoded), or null.
function keyFragment(key) {
  if (key.startsWith("url:")) return null;
  return key.slice(key.indexOf(":") + 1).match(/[A-Za-z0-9_-]{8,}/)?.[0] || null;
}

// The user's company and every member id, or null when the user has no company.
export async function orgMemberIds(userId) {
  if (!ID.test(userId || "")) return null;
  const me = (await sb(`app_users?id=eq.${enc(userId)}&select=org_id`))?.[0];
  if (!me?.org_id) return null;
  const rows = await sb(`app_users?org_id=eq.${enc(me.org_id)}&select=id`);
  return { orgId: me.org_id, ids: (rows || []).map((r) => r.id).filter((id) => ID.test(id)) };
}

// A colleague's row whose bot already covers this meeting, or null.
// startAt: the event start (calendar) or null for "join the meeting that is live now".
// olderThan: a just-inserted row; only rows created before it count (two colleagues armed at once:
// one calendar invite reaches both calendars, and the older row keeps the bot).
export async function findOrgPrimary(userId, meetingUrl, startAt, { excludeId, olderThan } = {}) {
  if (!meetingUrl) return null;
  const org = await orgMemberIds(userId);
  const others = (org?.ids || []).filter((id) => id !== userId);
  if (!others.length) return null;
  const key = meetingKey(meetingUrl), fragment = keyFragment(key);
  const byLink = fragment ? `meeting_url=ilike.${enc(`*${fragment}*`)}` : `meeting_url=eq.${enc(meetingUrl)}`;
  const rows = await sb(`meetings?user_id=in.(${others.join(",")})&${byLink}&org_primary_id=is.null&capture_mode=eq.inhouse_bot&status=in.(${FOLLOWABLE})&select=id,user_id,status,start_time,end_time,error,created_at,meeting_url&order=created_at.asc&limit=50`);
  const target = startAt ? new Date(startAt).getTime() : Date.now();
  const older = (r) => !olderThan || r.created_at < olderThan.created_at || (r.created_at === olderThan.created_at && r.id < olderThan.id);
  return (rows || []).find((r) => r.id !== excludeId && older(r) && meetingKey(r.meeting_url) === key && (
    Math.abs(new Date(r.start_time || 0).getTime() - target) <= MATCH_MS || (!startAt && LIVE.has(r.status))
  )) || null;
}

// Turn the user's own not-yet-recording row into a follower of a colleague's primary.
export async function convertToFollower(row, primary, platform) {
  if (!ID.test(row?.id || "") || !primary?.id) return null;
  const rows = await sb(`meetings?id=eq.${enc(row.id)}&status=in.(scheduled,joining,error,skipped)`, {
    method: "PATCH", prefer: "return=representation",
    body: { org_primary_id: primary.id, bot_id: null, status: primary.status, error: primary.status === "error" ? (primary.error || null) : null,
      status_synced_at: nowIso(), stage_info: { platform, orgSource: orgSource(primary) } },
  });
  return rows?.[0] || null;
}

// The follower row for this user: same meeting, no bot of its own.
export async function createFollower(userId, primary, { title, meetingUrl, platform, startAt, endAt, calendarEventId, calendarTitle }) {
  const rows = await sb("meetings", {
    method: "POST", prefer: "return=representation",
    body: {
      user_id: userId, title: title || "Live meeting", source: "OctoMeet Bot", meeting_url: meetingUrl,
      bot_id: null, status: primary.status, error: primary.status === "error" ? (primary.error || null) : null,
      capture_mode: "inhouse_bot", org_primary_id: primary.id,
      stage_info: { platform, orgSource: orgSource(primary) },
      start_time: startAt ? new Date(startAt).toISOString() : (primary.start_time || nowIso()),
      end_time: endAt ? new Date(endAt).toISOString() : (primary.end_time || null),
      calendar_event_id: calendarEventId || null,
      ...(calendarTitle !== undefined ? { calendar_title: calendarTitle } : {}),
      status_synced_at: nowIso(),
    },
  });
  return rows?.[0] || null;
}

// Copy the primary's live state (status, error, recording link) to its unfinished followers.
export async function mirrorFollowers(primaryId, patch) {
  if (!ID.test(primaryId || "") || !patch) return 0;
  const body = Object.fromEntries(MIRROR_KEYS.filter((k) => k in patch).map((k) => [k, patch[k]]));
  if (!Object.keys(body).length) return 0;
  const rows = await sb(`meetings?org_primary_id=eq.${enc(primaryId)}&status=not.in.(done,skipped)`, { method: "PATCH", prefer: "return=representation", body });
  return rows?.length || 0;
}

// The primary is done: give every unfinished follower its own copy of the report and the video link.
// Idempotent (only unfinished followers), so a retried delivery fills in whoever was missed.
// annotate(meeting, report): optional calendar note for the follower's own event.
export async function deliverToFollowers(primaryId, { annotate } = {}) {
  if (!ID.test(primaryId || "")) return 0;
  const followers = await sb(`meetings?org_primary_id=eq.${enc(primaryId)}&status=not.in.(done,skipped)&select=id,user_id,title,calendar_event_id`);
  if (!followers?.length) return 0;
  const primary = (await sb(`meetings?id=eq.${enc(primaryId)}&select=id,user_id,status,participants,duration_min,recording_url,cover_url,end_time,stage_info`))?.[0];
  if (primary?.status !== "done") return 0;
  const report = (await sb(`reports?meeting_id=eq.${enc(primaryId)}&select=*`))?.[0];
  if (!report) return 0;
  const copy = Object.fromEntries(Object.entries(report).filter(([k]) => !REPORT_SKIP.has(k)));
  let delivered = 0;
  for (const f of followers) {
    try {
      await sb(`reports?meeting_id=eq.${enc(f.id)}`, { method: "DELETE" });
      try { await sb("reports", { method: "POST", body: { ...copy, meeting_id: f.id, user_id: f.user_id } }); }
      catch (e) { if (!/23505|duplicate/i.test(String(e?.message || ""))) throw e; }
      const patch = {
        status: "done", error: null, status_synced_at: nowIso(),
        participants: primary.participants, duration_min: primary.duration_min, end_time: primary.end_time,
        recording_url: primary.recording_url, cover_url: primary.cover_url,
        stage_info: { ...stageWithout(primary.stage_info, "reportAnalysis", "deletion", "orgSource"), orgSource: orgSource(primary) },
      };
      const done = await sb(`meetings?id=eq.${enc(f.id)}&status=not.in.(done,skipped)`, { method: "PATCH", prefer: "return=representation", body: patch });
      if (done?.length) {
        delivered++;
        if (annotate) { try { await annotate({ ...f, ...patch }, copy); } catch { /* calendar note is best-effort */ } }
      }
    } catch (e) {
      console.error("[org] follower delivery failed:", e?.code || e?.name || "error");
    }
  }
  return delivered;
}

// The primary's owner dropped the meeting before it started (declined, disabled the bot): the oldest
// waiting follower becomes the primary with a fresh bot id. The pending feed arms it within seconds.
export async function handOffFollowers(primaryId) {
  if (!ID.test(primaryId || "")) return null;
  const followers = await sb(`meetings?org_primary_id=eq.${enc(primaryId)}&status=in.(scheduled,joining,error)&select=id,start_time,stage_info&order=created_at.asc`);
  if (!followers?.length) return null;
  const next = followers[0];
  const future = new Date(next.start_time || 0).getTime() > Date.now() + 30000;
  const promoted = await sb(`meetings?id=eq.${enc(next.id)}&org_primary_id=eq.${enc(primaryId)}`, {
    method: "PATCH", prefer: "return=representation",
    body: { org_primary_id: null, bot_id: newBotId(), status: future ? "scheduled" : "joining", error: null, status_synced_at: null, stage_info: stageWithout(next.stage_info, "orgSource") },
  });
  if (!promoted?.length) return null;
  await sb(`meetings?org_primary_id=eq.${enc(primaryId)}&status=not.in.(done,skipped)`, { method: "PATCH", body: { org_primary_id: next.id, status: promoted[0].status } });
  return promoted[0];
}

// The primary's owner deletes an unfinished primary that colleagues still follow: the row (and the bot
// already working for it) moves to the oldest follower, whose own follower row is removed. Returns true
// when the row was handed over, so the caller must NOT delete it.
export async function adoptPrimary(primary) {
  if (!ID.test(primary?.id || "") || primary.status === "done") return false;
  const followers = await sb(`meetings?org_primary_id=eq.${enc(primary.id)}&status=not.in.(done,skipped)&select=id,user_id,title,calendar_event_id,calendar_title&order=created_at.asc&limit=1`);
  const heir = followers?.[0];
  if (!heir) return false;
  // calendar_event_id is unique per user: move the row without it first, then remove the heir's row.
  const moved = await sb(`meetings?id=eq.${enc(primary.id)}&user_id=eq.${enc(primary.user_id)}`, {
    method: "PATCH", prefer: "return=representation",
    // The leaver's share links and folders are personal: they do not travel with the row.
    body: { user_id: heir.user_id, title: heir.title, calendar_event_id: null, calendar_title: heir.calendar_title ?? null,
      share_token: null, shares: null, link_access: null, folder: null, folders: null,
      stage_info: { ...stageWithout(primary.stage_info, "orgSource"), orgSource: orgSource(primary) } },
  });
  if (!moved?.length) return false;
  await sb(`reports?meeting_id=eq.${enc(heir.id)}`, { method: "DELETE" });
  await sb(`meetings?id=eq.${enc(heir.id)}`, { method: "DELETE" });
  if (heir.calendar_event_id) {
    try { await sb(`meetings?id=eq.${enc(primary.id)}`, { method: "PATCH", body: { calendar_event_id: heir.calendar_event_id } }); }
    catch { /* the meeting still works; the next calendar sweep relinks it */ }
  }
  return true;
}

// Anyone in the company stops the notetaker: it is one bot, so it leaves for everyone.
export async function stopSharedBot(row, stopJob) {
  const primaryId = row?.org_primary_id || row?.id;
  if (!ID.test(primaryId || "")) return;
  if (row.org_primary_id) {
    const stopped = await sb(`meetings?id=eq.${enc(primaryId)}&status=in.(scheduled,joining,in_call,recording,error)`, { method: "PATCH", prefer: "return=representation", body: { status: "skipped", status_synced_at: nowIso() } });
    if (stopped?.length) await stopJob(primaryId);
  }
  await sb(`meetings?org_primary_id=eq.${enc(primaryId)}&status=in.(scheduled,joining,in_call,recording,error)`, { method: "PATCH", body: { status: "skipped", status_synced_at: nowIso() } });
}
