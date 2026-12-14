// Physical deletion of every stored file of a deleted meeting or account:
//  - R2 (bucket R2_BUCKET): whatever the Meet, Teams and Zoom bots, the workers and the recovery tools wrote,
//    recordings/<owner>/<meeting>* (video, cover, salvaged payload, any other derived file),
//    private/<owner>/<meeting>/, recovery/<owner>/<meeting>/ and rec-parts/<owner>/<meeting>/ (the parts a browser
//    recording uploads before it is joined, cost-v2). Listed by prefix, so new derived files are
//    covered without code changes. (Zoom RTMS media lives in its own private bucket: rtms-cleanup.js.)
//  - Supabase Storage: the cover thumbnails of the first bot provider (bucket "covers").
// Deleting a meeting or an account first queues what to purge (media_purges), then deletes the rows, then
// purges right away. A failure is recorded on the job (attempts, last_error, server log) and retried by the
// auto-join cron (the orchestrator calls it every few minutes) at most 6 h apart, so a passing problem never
// leaves files for more than hours and the 30-day deletion promise of the privacy policy holds; a job still
// pending after 7 days is logged as OVERDUE and counted by /api/admin/storage-check.
// A company notetaker video is shared: colleague copies (stage_info.orgSource) and an adopted primary keep
// playing it, so its files go only once no meeting row points at that recording anymore.
import { randomUUID } from 'node:crypto';
import { sb } from './supa.js';
import { presignLegacyR2 } from './legacy-media.js';
import { supabaseOrigin } from './service-url.js';

const enc = encodeURIComponent;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const ID = new RegExp(`^${UUID}$`, 'i');
const SUFFIXES = ['.mp4', '.webm', '-audio.m4a', '-cover.jpg', '-payload.json'];
const ROOTS = ['recordings', 'private', 'recovery', 'rec-parts'];
// Only a user's folder or one meeting's files: an empty or loose prefix would cover other people's files.
const SAFE_PREFIX = new RegExp(`^(?:recordings|private|recovery|rec-parts)\\/${UUID}\\/(?:${UUID}\\/?)?$`, 'i');
const MEETING_OF = new RegExp(`^(?:recordings|private|recovery|rec-parts)\\/${UUID}\\/(${UUID})`, 'i');
const COVER_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
// A queued purge whose meeting row still exists may belong to a delete that is still running.
const GRACE_MS = 10 * 60000;
export const MAX_RETRY_MS = 6 * 3600000;
export const OVERDUE_MS = 7 * 24 * 3600000;

export const mediaKeys = (owner, meetingId) => SUFFIXES.map((suffix) => `recordings/${owner}/${meetingId}${suffix}`);
// In recordings/ a meeting's files start with its id; in the other roots they sit in a folder named after it.
export const meetingPrefixes = (owner, meetingId) => [`recordings/${owner}/${meetingId}`, `private/${owner}/${meetingId}/`, `recovery/${owner}/${meetingId}/`, `rec-parts/${owner}/${meetingId}/`];
export const ownerPrefixes = (owner) => ROOTS.map((root) => `${root}/${owner}/`);

// The folder that holds a row's files: a colleague copy or an adopted primary points at the recording bot's.
export function mediaOwner(row) {
  const src = row?.stage_info?.orgSource;
  if (ID.test(src?.userId || '') && ID.test(src?.meetingId || '')) return { owner: src.userId, meetingId: src.meetingId };
  return ID.test(row?.user_id || '') && ID.test(row?.id || '') ? { owner: row.user_id, meetingId: row.id } : null;
}

// "covers/<name>" for a cover_url api/recall/cover.js stored in our own Supabase Storage, else null.
export function supabaseCoverPath(url, env = process.env) {
  let base;
  try { base = `${supabaseOrigin(env)}/storage/v1/object/public/covers/`; } catch { return null; }
  if (typeof url !== 'string' || !url.startsWith(base)) return null;
  let name;
  try { name = decodeURIComponent(url.slice(base.length)); } catch { return null; }
  return COVER_NAME.test(name) && !name.includes('..') ? `covers/${name}` : null;
}

// Queue the files of meeting rows that are about to be deleted. Every capture mode: a recording that failed
// midway can still have left a salvaged payload, and listing an empty prefix costs one request.
export async function queueMediaPurge(rows, reason, { database = sb, env = process.env } = {}) {
  const jobs = new Map();
  for (const row of rows || []) {
    if (row?.capture_mode === 'zoom_rtms') continue; // own private bucket and pipeline (rtms-cleanup.js)
    const target = mediaOwner(row);
    if (!target) continue;
    const id = `${target.owner}/${target.meetingId}`;
    const job = jobs.get(id) || { owner_user_id: target.owner, meeting_id: target.meetingId, reason, storage_paths: [] };
    // A colleague copy shares the recording, not a cover of its own.
    const cover = target.meetingId === row.id ? supabaseCoverPath(row.cover_url, env) : null;
    if (cover && !job.storage_paths.includes(cover)) job.storage_paths.push(cover);
    jobs.set(id, job);
  }
  if (!jobs.size) return [];
  return (await database('media_purges', { method: 'POST', prefer: 'return=representation', body: [...jobs.values()] })) || [];
}

// Account deletion also sweeps the owner's folders (files of meetings deleted before purging existed).
export async function queueFolderPurge(owner, { database = sb } = {}) {
  if (!ID.test(owner || '')) throw new Error('invalid_owner');
  return (await database('media_purges', { method: 'POST', prefer: 'return=representation', body: [{ owner_user_id: owner, meeting_id: null, reason: 'account_deleted', storage_paths: [] }] })) || [];
}

async function r2(method, key, { extra, env, fetcher }) {
  return fetcher(presignLegacyR2({ method, key, extra, env }), { method, redirect: 'error', signal: AbortSignal.timeout(15000) });
}

// Delete exact keys (video retention, cost-v2). Each key must be a single meeting video or its audio copy under recordings/.
const VIDEO_KEY = new RegExp(`^recordings\\/${UUID}\\/${UUID}(?:\\.mp4|\\.webm|-audio\\.m4a)$`, 'i');
export async function deleteR2Keys(keys, { env = process.env, fetcher = fetch } = {}) {
  for (const key of keys) {
    if (!VIDEO_KEY.test(key)) throw new Error('invalid_key');
    await deleteObject(key, { env, fetcher });
  }
}

// 404 counts as done: the file never existed (no cover, webm instead of mp4) or an earlier attempt removed it.
async function deleteObject(key, deps) {
  const res = await r2('DELETE', key, deps);
  await res.body?.cancel?.().catch(() => {});
  if (![200, 204, 404].includes(res.status)) throw new Error(`r2_delete_${res.status}`);
}

const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

async function listKeys(prefix, deps) {
  if (!SAFE_PREFIX.test(prefix)) throw new Error('invalid_prefix');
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

// Checked before anything is deleted, so a malformed job never reaches any storage.
function coverNames(paths) {
  return (paths || []).map((path) => {
    const name = /^covers\/(.+)$/.exec(path)?.[1];
    if (!name || !COVER_NAME.test(name) || name.includes('..')) throw new Error('invalid_storage_path');
    return name;
  });
}

// Supabase Storage bulk delete (DELETE /storage/v1/object/<bucket> {prefixes}): idempotent, a missing file is
// simply not in the answer.
async function removeCovers(names, { env, fetcher }) {
  if (!names.length) return;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('storage_not_configured');
  const res = await fetcher(`${supabaseOrigin(env)}/storage/v1/object/covers`, {
    method: 'DELETE', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ prefixes: names }),
  });
  await res.body?.cancel?.().catch(() => {});
  if (res.status < 200 || res.status > 299) throw new Error(`storage_delete_${res.status}`);
}

async function stillUsed(meetingId, database) {
  const own = await database(`meetings?id=eq.${enc(meetingId)}&select=id&limit=1`);
  if (own?.length) return true;
  const copies = await database(`meetings?stage_info->orgSource->>meetingId=eq.${enc(meetingId)}&select=id&limit=1`);
  return Boolean(copies?.length);
}

export async function drainMediaPurges({ ids = null, limit = 5, budgetMs = 20000, database = sb, fetcher = fetch, env = process.env, now = Date.now, log = console.error } = {}) {
  const started = now(), deps = { env, fetcher }, results = [];
  const filter = ids ? (ids.length ? `id=in.(${ids.map(Number).filter(Number.isSafeInteger).join(',')})` : null)
    : `next_attempt_at=lte.${enc(new Date(started).toISOString())}`;
  if (!filter) return results;
  const jobs = (await database(`media_purges?${filter}&select=*&order=created_at.asc&limit=${Math.max(1, Math.min(limit, 50))}`)) || [];
  for (const job of jobs) {
    if (now() - started >= budgetMs) break;
    const created = Date.parse(job.created_at) || started;
    try {
      if (!ID.test(job.owner_user_id || '') || (job.meeting_id != null && !ID.test(job.meeting_id))) throw new Error('invalid_job');
      const covers = coverNames(job.storage_paths);
      const keys = new Set();
      if (job.meeting_id) {
        if (await stillUsed(job.meeting_id, database)) {
          // A colleague's copy still plays it, or the row was never deleted: keep the files.
          if (started - created >= GRACE_MS) await database(`media_purges?id=eq.${job.id}`, { method: 'DELETE' });
          else await database(`media_purges?id=eq.${job.id}`, { method: 'PATCH', body: { next_attempt_at: new Date(created + GRACE_MS).toISOString() } });
          results.push('kept');
          continue;
        }
        mediaKeys(job.owner_user_id, job.meeting_id).forEach((key) => keys.add(key));
        for (const prefix of meetingPrefixes(job.owner_user_id, job.meeting_id)) (await listKeys(prefix, deps)).forEach((key) => keys.add(key));
      } else {
        const used = new Map();
        for (const prefix of ownerPrefixes(job.owner_user_id)) {
          for (const key of await listKeys(prefix, deps)) {
            const meetingId = MEETING_OF.exec(key)?.[1];
            if (meetingId && !used.has(meetingId)) used.set(meetingId, await stillUsed(meetingId, database));
            if (meetingId && used.get(meetingId)) continue;
            keys.add(key);
          }
        }
      }
      for (const key of keys) {
        if (now() - started >= budgetMs) throw new Error('time_budget');
        await deleteObject(key, deps);
      }
      await removeCovers(covers, deps);
      await database(`media_purges?id=eq.${job.id}`, { method: 'DELETE' });
      results.push('purged');
    } catch (error) {
      const attempts = (Number(job.attempts) || 0) + 1;
      const code = String(error?.message || 'purge_failed').slice(0, 200);
      const wait = Math.min(MAX_RETRY_MS, 60000 * 2 ** Math.min(attempts, 12));
      const overdue = started - created >= OVERDUE_MS;
      log(`[media-purge] job ${job.id} (${job.reason || 'purge'}) attempt ${attempts} failed: ${code}${overdue ? ' - OVERDUE, pending for more than 7 days' : ''}`);
      await database(`media_purges?id=eq.${job.id}`, { method: 'PATCH', body: {
        attempts, last_error: code, next_attempt_at: new Date(started + wait).toISOString(),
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
