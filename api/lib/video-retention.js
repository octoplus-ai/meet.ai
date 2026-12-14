// cost-v2 (2026-12-13): video retention. Storage is billed every month for as long as a video exists, so a
// video kept forever keeps costing forever. With VIDEO_RETENTION_DAYS set (>= 7), the video file of a finished
// meeting older than that is deleted; the transcript, the report, the cover and every AI artifact stay forever.
// OFF unless the env is set. Runs from the auto-join cron in small, time-boxed batches.
// A company notetaker video is shared by colleagues' copies (stage_info.orgSource): it expires with its primary
// and every copy is marked the same way, so nobody is left with a broken player.
import { sb } from './supa.js';
import { deleteR2Keys } from './media-purge.js';

const enc = encodeURIComponent;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function retentionDays(env = process.env) {
  const n = Math.floor(Number(env.VIDEO_RETENTION_DAYS));
  return Number.isFinite(n) && n >= 7 ? n : 0;
}

export const videoKeys = (owner, meetingId) => [`recordings/${owner}/${meetingId}.mp4`, `recordings/${owner}/${meetingId}.webm`];

export async function expireOldVideos({ database = sb, deleteKeys = deleteR2Keys, env = process.env, now = Date.now, limit = 10, budgetMs = 8000 } = {}) {
  const days = retentionDays(env);
  if (!days) return { enabled: false, expired: 0 };
  const started = now();
  const cutoff = new Date(started - days * 86400000).toISOString();
  const rows = (await database(`meetings?capture_mode=eq.inhouse_bot&status=eq.done&recording_url=not.is.null&start_time=lt.${enc(cutoff)}` +
    `&select=id,user_id,stage_info,recording_url&order=start_time.asc&limit=${Math.max(1, Math.min(limit, 50))}`)) || [];
  let expired = 0;
  for (const row of rows) {
    if (now() - started >= budgetMs) break;
    if (row.stage_info?.videoExpired || row.stage_info?.orgSource) continue; // copies expire with their primary
    if (!UUID.test(row.user_id || '') || !UUID.test(row.id || '')) continue;
    try {
      await deleteKeys(videoKeys(row.user_id, row.id), { env });
      const mark = (stage) => ({ ...(stage || {}), videoExpired: { at: new Date(now()).toISOString(), days } });
      await database(`meetings?id=eq.${enc(row.id)}&user_id=eq.${enc(row.user_id)}`, { method: 'PATCH', body: { recording_url: null, stage_info: mark(row.stage_info) } });
      const copies = (await database(`meetings?stage_info->orgSource->>meetingId=eq.${enc(row.id)}&select=id,user_id,stage_info`)) || [];
      for (const copy of copies) {
        await database(`meetings?id=eq.${enc(copy.id)}&user_id=eq.${enc(copy.user_id)}`, { method: 'PATCH', body: { recording_url: null, stage_info: mark(copy.stage_info) } });
      }
      expired++;
    } catch (e) {
      console.error('[retention] video expiry failed:', e?.message || 'error'); // retried on the next cron run
    }
  }
  return { enabled: true, days, expired };
}
