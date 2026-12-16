// cost-v2 (2026-12-13): video retention. Storage is billed every month for as long as a video exists, so a
// video kept forever keeps costing forever. With VIDEO_RETENTION_DAYS set (>= 7), the recording files of a finished
// meeting older than that are deleted; the transcript, the report, the cover and every AI artifact stay forever.
// v3 (2026-12-14): recorders from v3 on also store an audio copy (stage_info.audioArchive, ~0.03 GB/h, about 1/40 of
// the 1080p video). With VIDEO_FULL_HOURS (or VIDEO_FULL_DAYS) set, such a meeting loses its full video that long after
// it ended and keeps playing the audio (stage_info.videoTrimmed) until VIDEO_RETENTION_DAYS removes it too (video-window.js). Meetings without an
// audio copy (recorded before v3) only follow VIDEO_RETENTION_DAYS, as before.
// OFF unless the env is set. Runs from the auto-join cron (every few minutes) in small, time-boxed batches.
// A company notetaker video is shared by colleagues' copies (stage_info.orgSource): it expires with its primary
// and every copy is marked the same way, so nobody is left with a broken player.
import { sb } from './supa.js';
import { deleteR2Keys } from './media-purge.js';
import { fullVideoHours } from './video-window.js';
import { exportEnabled, driveExportMembers, exportHoldsVideo } from './drive-export.js';

export { fullVideoHours };

const enc = encodeURIComponent;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const days = (v) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 7 ? n : 0;
};
export const retentionDays = (env = process.env) => days(env.VIDEO_RETENTION_DAYS);

export const videoKeys = (owner, meetingId) => [`recordings/${owner}/${meetingId}.mp4`, `recordings/${owner}/${meetingId}.webm`];
export const audioKey = (owner, meetingId) => `recordings/${owner}/${meetingId}-audio.m4a`;

const BASE = 'meetings?capture_mode=eq.inhouse_bot&status=eq.done&recording_url=not.is.null';

export async function expireOldVideos({ database = sb, deleteKeys = deleteR2Keys, env = process.env, now = Date.now, limit = 10, budgetMs = 8000, exportMembers = driveExportMembers } = {}) {
  const all = retentionDays(env), full = fullVideoHours(env);
  if (!all && !full) return { enabled: false, expired: 0 };
  const started = now();
  const cap = Math.max(1, Math.min(limit, 50));
  const cutoff = (d) => enc(new Date(started - d * 86400000).toISOString());
  const cutoffHours = (h) => enc(new Date(started - h * 3600000).toISOString());
  const select = `&select=id,user_id,stage_info,recording_url,start_time,end_time&order=start_time.asc&limit=${cap}`;

  // One meeting and its colleague copies get the same patch.
  const apply = async (row, patch) => {
    await database(`meetings?id=eq.${enc(row.id)}&user_id=eq.${enc(row.user_id)}`, { method: 'PATCH', body: patch(row) });
    const copies = (await database(`meetings?stage_info->orgSource->>meetingId=eq.${enc(row.id)}&select=id,user_id,stage_info`)) || [];
    for (const copy of copies) {
      await database(`meetings?id=eq.${enc(copy.id)}&user_id=eq.${enc(copy.user_id)}`, { method: 'PATCH', body: patch(copy) });
    }
  };
  const eligible = (row) => !row.stage_info?.videoExpired && !row.stage_info?.orgSource // copies expire with their primary
    && UUID.test(row.user_id || '') && UUID.test(row.id || '');

  let expired = 0, trimmed = 0;
  // 1) Past the full retention: every recording file goes (video and audio copy).
  if (all) {
    const rows = (await database(`${BASE}&start_time=lt.${cutoff(all)}${select}`)) || [];
    for (const row of rows) {
      if (now() - started >= budgetMs) break;
      if (!eligible(row)) continue;
      try {
        await deleteKeys([...videoKeys(row.user_id, row.id), audioKey(row.user_id, row.id)], { env });
        const at = new Date(now()).toISOString();
        await apply(row, (r) => ({ recording_url: null, stage_info: { ...(r.stage_info || {}), videoExpired: { at, days: all } } }));
        expired++;
      } catch (e) {
        console.error('[retention] video expiry failed:', e?.message || 'error'); // retried on the next cron run
      }
    }
  }
  // 2) Past the full-video period (counted from the end of the meeting), with an audio copy: the video goes, the
  //    meeting plays the audio.
  if (full) {
    // two plain filters (same shape as the ones above) instead of an or=() tree: ended before the cutoff, or no end
    // known and started before it
    const cut = cutoffHours(full), q = `${BASE}&stage_info->>audioArchive=not.is.null&stage_info->videoTrimmed=is.null`;
    const rows = [
      ...((await database(`${q}&end_time=lt.${cut}${select}`)) || []),
      ...((await database(`${q}&end_time=is.null&start_time=lt.${cut}${select}`)) || []),
    ];
    // Companies copying their videos to Google Drive (drive-export.js): a pending copy keeps the video a little longer.
    // If that lookup fails, nothing is trimmed this run (the next cron run retries).
    let members = null, lookupFailed = false;
    if (rows.length && exportEnabled(env)) members = await exportMembers({ database }).catch(() => { lookupFailed = true; return null; });
    for (const row of rows) {
      if (lookupFailed || now() - started >= budgetMs) break;
      const audio = row.stage_info?.audioArchive;
      if (!eligible(row) || row.stage_info?.videoTrimmed || typeof audio !== 'string' || !audio.startsWith('https://')) continue;
      if (exportHoldsVideo(row, members, full, now())) continue;
      try {
        await deleteKeys(videoKeys(row.user_id, row.id), { env });
        const at = new Date(now()).toISOString();
        await apply(row, (r) => ({ recording_url: audio, stage_info: { ...(r.stage_info || {}), videoTrimmed: { at, hours: full } } }));
        trimmed++;
      } catch (e) {
        console.error('[retention] video trim failed:', e?.message || 'error'); // retried on the next cron run
      }
    }
  }
  return { enabled: true, days: all, fullHours: full, expired, trimmed };
}
