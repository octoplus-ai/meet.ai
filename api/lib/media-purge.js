// Physical deletion of bot recordings in R2: recordings/<owner>/<meeting>.mp4 | .webm | -cover.jpg | -payload.json.
// Deleting a meeting or an account first queues what to purge (media_purges), then deletes the rows, then
// purges right away; anything that fails is retried by the auto-join cron (the orchestrator calls it every few
// minutes). A company notetaker video is shared: colleague copies (stage_info.orgSource) and an adopted primary
// keep playing it, so its files go only once no meeting row points at that recording anymore.
import { randomUUID } from 'node:crypto';
import { sb } from './supa.js';
import { presignLegacyR2 } from './legacy-media.js';

const enc = encodeURIComponent;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUFFIXES = ['.mp4', '.webm', '-cover.jpg', '-payload.json'];
const FILE = /^recordings\/[^/]+\/([0-9a-f-]{36})(?:\.mp4|\.webm|-cover\.jpg|-payload\.json)$/i;
// A queued purge whose meeting row still exists may belong to a delete that is still running.
const GRACE_MS = 10 * 60000;

export const mediaKeys = (owner, meetingId) => SUFFIXES.map((suffix) => `recordings/${owner}/${meetingId}${suffix}`);

// The folder that holds a row's files: a colleague copy or an adopted primary points at the recording bot's.
export function mediaOwner(row) {
  const src = row?.stage_info?.orgSource;
  if (ID.test(src?.userId || '') && ID.test(src?.meetingId || '')) return { owner: src.userId, meetingId: src.meetingId };
  return ID.test(row?.user_id || '') && ID.test(row?.id || '') ? { owner: row.user_id, meetingId: row.id } : null;
}

// Queue the recordings of meeting rows that are about to be deleted (only bot recordings live in R2).
export async function queueMediaPurge(rows, reason, { database = sb } = {}) {
  const seen = new Set(), body = [];
  for (const row of rows || []) {
    const target = row?.capture_mode === 'inhouse_bot' ? mediaOwner(row) : null;
    const id = target && `${target.owner}/${target.meetingId}`;
    if (!target || seen.has(id)) continue;
    seen.add(id);
    body.push({ owner_user_id: target.owner, meeting_id: target.meetingId, reason });
  }
  if (!body.length) return [];
  return (await database('media_purges', { method: 'POST', prefer: 'return=representation', body })) || [];
}

// Account deletion also sweeps the owner's whole folder (files of meetings deleted before purging existed).
export async function queueFolderPurge(owner, { database = sb } = {}) {
  if (!ID.test(owner || '')) throw new Error('invalid_owner');
  return (await database('media_purges', { method: 'POST', prefer: 'return=representation', body: [{ owner_user_id: owner, meeting_id: null, reason: 'account_deleted' }] })) || [];
}

async function r2(method, key, { extra, env, fetcher }) {
  return fetcher(presignLegacyR2({ method, key, extra, env }), { method, redirect: 'error', signal: AbortSignal.timeout(15000) });
}

// 404 counts as done: the file never existed (no cover, webm instead of mp4) or an earlier attempt removed it.
async function deleteObject(key, deps) {
  const res = await r2('DELETE', key, deps);
  await res.body?.cancel?.().catch(() => {});
  if (![200, 204, 404].includes(res.status)) throw new Error(`r2_delete_${res.status}`);
}

const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

async function listKeys(prefix, deps) {
  // Never list more than one user's folder: an empty or loose prefix would cover other people's files.
  if (!/^recordings\/[0-9a-f-]{36}\/$/i.test(prefix)) throw new Error('invalid_prefix');
  const keys = [];
  let token = null;
  for (let page = 0; page < 50; page++) {
    const extra = { 'list-type': '2', prefix, 'max-keys': '1000', ...(token ? { 'continuation-token': token } : {}) };
    const res = await r2('GET', '', { ...deps, extra });
    const xml = await res.text();
    if (res.status !== 200) throw new Error(`r2_list_${res.status}`);
    for (const match of xml.matchAll(/<Key>([^<]*)<\/Key>/g)) {
      const key = unxml(match[1]);
      if (key.startsWith(prefix)) keys.push(key);
    }
    const next = /<IsTruncated>true<\/IsTruncated>/.test(xml) && /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml);
    if (!next) return keys;
    token = unxml(next[1]);
  }
  throw new Error('r2_list_too_long');
}

async function stillUsed(meetingId, database) {
  const own = await database(`meetings?id=eq.${enc(meetingId)}&select=id&limit=1`);
  if (own?.length) return true;
  const copies = await database(`meetings?stage_info->orgSource->>meetingId=eq.${enc(meetingId)}&select=id&limit=1`);
  return Boolean(copies?.length);
}

export async function drainMediaPurges({ ids = null, limit = 5, budgetMs = 20000, database = sb, fetcher = fetch, env = process.env, now = Date.now } = {}) {
  const started = now(), deps = { env, fetcher }, results = [];
  const filter = ids ? (ids.length ? `id=in.(${ids.map(Number).filter(Number.isSafeInteger).join(',')})` : null)
    : `next_attempt_at=lte.${enc(new Date(started).toISOString())}`;
  if (!filter) return results;
  const jobs = (await database(`media_purges?${filter}&select=*&order=created_at.asc&limit=${Math.max(1, Math.min(limit, 50))}`)) || [];
  for (const job of jobs) {
    if (now() - started >= budgetMs) break;
    try {
      if (!ID.test(job.owner_user_id || '') || (job.meeting_id != null && !ID.test(job.meeting_id))) throw new Error('invalid_job');
      let keys;
      if (job.meeting_id) {
        if (await stillUsed(job.meeting_id, database)) {
          // A colleague's copy still plays it, or the row was never deleted: keep the files.
          const created = Date.parse(job.created_at) || started;
          if (started - created >= GRACE_MS) await database(`media_purges?id=eq.${job.id}`, { method: 'DELETE' });
          else await database(`media_purges?id=eq.${job.id}`, { method: 'PATCH', body: { next_attempt_at: new Date(created + GRACE_MS).toISOString() } });
          results.push('kept');
          continue;
        }
        keys = mediaKeys(job.owner_user_id, job.meeting_id);
      } else {
        keys = [];
        for (const key of await listKeys(`recordings/${job.owner_user_id}/`, deps)) {
          const meetingId = FILE.exec(key)?.[1];
          if (meetingId && await stillUsed(meetingId, database)) continue;
          keys.push(key);
        }
      }
      for (const key of keys) {
        if (now() - started >= budgetMs) throw new Error('time_budget');
        await deleteObject(key, deps);
      }
      await database(`media_purges?id=eq.${job.id}`, { method: 'DELETE' });
      results.push('purged');
    } catch (error) {
      const attempts = (Number(job.attempts) || 0) + 1;
      const wait = Math.min(24 * 3600000, 60000 * 2 ** Math.min(attempts, 11));
      await database(`media_purges?id=eq.${job.id}`, { method: 'PATCH', body: {
        attempts, last_error: String(error?.message || 'purge_failed').slice(0, 200), next_attempt_at: new Date(started + wait).toISOString(),
      } }).catch(() => {});
      results.push('retry');
    }
  }
  return results;
}

// Permission check without touching any recording: deleting or listing a random key that never existed.
export async function probeMediaStorage({ env = process.env, fetcher = fetch } = {}) {
  const deps = { env, fetcher };
  const del = await r2('DELETE', `purge-probe/${randomUUID()}.txt`, deps);
  await del.body?.cancel?.().catch(() => {});
  const list = await r2('GET', '', { ...deps, extra: { 'list-type': '2', prefix: `purge-probe/${randomUUID()}/`, 'max-keys': '1' } });
  await list.body?.cancel?.().catch(() => {});
  return { delete: del.status, list: list.status, ok: [200, 204, 404].includes(del.status) && list.status === 200 };
}
