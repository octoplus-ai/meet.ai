// Copy of each recording in the client's Google Shared Drive (cloudflare/drive-export does the copy).
// OFF unless DRIVE_EXPORT_URL and EXPORT_HMAC_SECRET are set, and only for companies whose internal admin turned
// it on (Administración > Políticas, or Configuración > Empresas for internal admins). The company setting lives in
// organizations.settings.driveExport ({ enabled, sharedDriveId, shareAttendees }; migrations/20261216_org_settings.sql). Per meeting, stage_info.driveExport keeps { requestedAt, attempts,
// state } while pending, { fileId, link, at } once the MP4 is in Drive, and { skipped, at } when there is nothing to
// copy (audio only, no recording key): skipped rows never come back to the queue, so they cannot stall it.
// While a company export is pending, video retention keeps the full video DRIVE_GRACE_HOURS longer, so a failed
// export never loses it (video-retention.js); after that grace it is trimmed anyway.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { sb, withoutColumn, chunks } from './supa.js';
import { legacyMediaKey } from './legacy-media.js';
import { driveLink } from './video-window.js';

export { driveLink };

const enc = encodeURIComponent;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^@\s'"\\]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,}$/i;
export const SIGNATURE_HEADER = 'x-octomeet-signature';
export const DRIVE_GRACE_HOURS = 72;
export const REQUEUE_HOURS = 6;
const DRIVE_ID = /^[A-Za-z0-9_-]{10,100}$/;

export const exportEnabled = (env = process.env) => !!(env.DRIVE_EXPORT_URL && env.EXPORT_HMAC_SECRET);

// Same format as cloudflare/drive-export/src/sign.js: t=<unix s>,v1=hex(HMAC-SHA256(secret, `${direction}.${t}.${body}`)).
// The direction tag ('app->worker' for /export, 'worker->app' for the callback) means a signature captured on one
// leg is never accepted on the other.
export const APP_TO_WORKER = 'app->worker', WORKER_TO_APP = 'worker->app';
const DIRECTIONS = [APP_TO_WORKER, WORKER_TO_APP];
export function signBody(secret, direction, body, now = Date.now()) {
  if (!DIRECTIONS.includes(direction)) throw new Error('invalid_direction');
  const t = Math.floor(now / 1000);
  return `t=${t},v1=${createHmac('sha256', secret).update(`${direction}.${t}.${body}`).digest('hex')}`;
}
export function verifyBody(secret, direction, body, header, now = Date.now(), windowSec = 300) {
  if (!secret || !DIRECTIONS.includes(direction) || typeof header !== 'string' || typeof body !== 'string') return false;
  const m = /^t=(\d{9,11}),v1=([0-9a-f]{64})$/.exec(header.trim());
  if (!m || Math.abs(now / 1000 - Number(m[1])) > windowSec) return false;
  const expected = createHmac('sha256', secret).update(`${direction}.${m[1]}.${body}`).digest('hex');
  return timingSafeEqual(Buffer.from(expected), Buffer.from(m[2]));
}

// A Shared Drive id, or the id inside a pasted Drive link (".../drive/folders/<id>").
export function parseDriveId(v) {
  const s = String(v ?? '').trim();
  const id = /\/folders\/([A-Za-z0-9_-]+)/.exec(s)?.[1] || s;
  return DRIVE_ID.test(id) ? id : null;
}

export function driveSettings(org) {
  const s = org?.settings?.driveExport;
  const sharedDriveId = parseDriveId(s?.sharedDriveId);
  return { enabled: !!(s?.enabled && sharedDriveId), sharedDriveId: sharedDriveId || '', shareAttendees: !!s?.shareAttendees };
}


// "2026-12-15 Weekly Plan.mp4": date first so the person's folder sorts by date.
export function exportFileName(meeting, ext = 'mp4') {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(String(meeting?.start_time || ''))?.[0] || '';
  const title = String(meeting?.title || '').replace(/[\u0000-\u001F\u007F\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150) || 'OctoMeet recording';
  return `${day ? day + ' ' : ''}${title}.${ext}`;
}

// userId -> { user, org, settings } for every member of a company with the export on.
// Before the settings migration there is no company setting: nobody exports.
export async function driveExportMembers({ database = sb } = {}) {
  const found = await withoutColumn(() => database('organizations?settings->driveExport->>enabled=eq.true&select=id,name,domains,settings'), () => []);
  const orgs = (found || []).map((org) => ({ org, settings: driveSettings(org) })).filter((o) => o.settings.enabled && UUID.test(o.org.id || ''));
  const members = new Map();
  if (!orgs.length) return members;
  const byOrg = new Map(orgs.map((o) => [o.org.id, o]));
  const users = [];
  for (const part of chunks(orgs.map((o) => o.org.id))) users.push(...((await database(`app_users?org_id=in.(${part.join(',')})&select=id,email,name,org_id`)) || []));
  for (const user of users) {
    const o = byOrg.get(user.org_id);
    if (o && UUID.test(user.id || '') && EMAIL.test(user.email || '')) members.set(user.id, { user, org: o.org, settings: o.settings });
  }
  return members;
}

// Readers besides the owner: colleagues holding a copy of this company meeting, and (if the company chose it)
// invitees with a company email.
async function readersFor(row, member, database) {
  const out = new Set();
  const copies = (await database(`meetings?stage_info->orgSource->>meetingId=eq.${enc(row.id)}&select=user_id`)) || [];
  const ids = copies.map((c) => c.user_id).filter((id) => UUID.test(id || ''));
  for (const part of chunks(ids)) for (const u of (await database(`app_users?id=in.(${part.join(',')})&select=email`)) || []) if (EMAIL.test(u.email || '')) out.add(u.email.toLowerCase());
  if (member.settings.shareAttendees) {
    const domains = new Set((member.org.domains || []).map((d) => String(d).toLowerCase()));
    for (const a of Array.isArray(row.attendees) ? row.attendees : []) {
      const email = String(a?.email || '').toLowerCase();
      if (EMAIL.test(email) && domains.has(email.split('@')[1])) out.add(email);
    }
  }
  out.delete(member.user.email.toLowerCase());
  return [...out].slice(0, 20);
}

const SELECT = 'id,user_id,title,start_time,end_time,attendees,recording_url,stage_info,capture_mode,status';

// From the auto-join cron: ask the Worker to copy finished meetings that still have their video.
export async function queueDriveExports({ database = sb, env = process.env, now = Date.now, fetchImpl = fetch, members, limit = 5, budgetMs = 8000 } = {}) {
  if (!exportEnabled(env)) return { enabled: false, queued: 0 };
  const started = now();
  const map = members || await driveExportMembers({ database });
  if (!map.size) return { enabled: true, queued: 0 };
  const cap = Math.max(1, Math.min(limit, 20));
  const tail = `&select=${SELECT}&order=start_time.asc&limit=${cap}`;
  const stale = enc(new Date(started - REQUEUE_HOURS * 3600000).toISOString());
  const rows = [];
  for (const part of chunks([...map.keys()])) {
    if (rows.length >= cap) break;
    const base = `meetings?capture_mode=eq.inhouse_bot&status=eq.done&recording_url=not.is.null&user_id=in.(${part.join(',')})`
      + '&stage_info->videoTrimmed=is.null&stage_info->videoExpired=is.null&stage_info->orgSource=is.null';
    rows.push(
      ...((await database(`${base}&stage_info->driveExport=is.null${tail}`)) || []),
      // Pending ones asked more than REQUEUE_HOURS ago (skipped rows have no requestedAt, so they never return).
      ...((await database(`${base}&stage_info->driveExport->fileId=is.null&stage_info->driveExport->skipped=is.null&stage_info->driveExport->>requestedAt=lt.${stale}${tail}`)) || []),
    );
  }
  let queued = 0;
  for (const row of rows.slice(0, cap)) {
    if (now() - started >= budgetMs) break;
    const member = map.get(row.user_id);
    if (!member || row.stage_info?.driveExport?.fileId) continue;
    const key = legacyMediaKey(row, 'recording', { env });
    if (!key && !(env.R2_ACCOUNT_ID && env.R2_BUCKET)) continue; // storage not configured: nothing is final, mark nothing
    if (!key || !/\.(mp4|webm)$/.test(key)) {
      // Nothing to copy (audio copy only, or no usable recording key): marked, so the queue moves on to the next ones.
      const skipped = !key ? 'no_recording' : 'audio_only';
      await database(`meetings?id=eq.${enc(row.id)}&user_id=eq.${enc(row.user_id)}`, { method: 'PATCH', body: { stage_info: { ...(row.stage_info || {}), driveExport: { skipped, at: new Date(now()).toISOString() } } } })
        .catch(() => console.error('[drive-export] skip mark failed'));
      continue;
    }
    const prev = row.stage_info?.driveExport || {};
    let state = 'unreachable', result = null;
    try {
      const payload = {
        meetingId: row.id, r2Key: key, fileName: exportFileName(row, key.split('.').pop()), sharedDriveId: member.settings.sharedDriveId,
        ownerEmail: member.user.email, ownerName: member.user.name || '', shareWith: await readersFor(row, member, database),
      };
      const body = JSON.stringify(payload);
      const r = await fetchImpl(`${env.DRIVE_EXPORT_URL.replace(/\/+$/, '')}/export`, {
        method: 'POST', headers: { 'content-type': 'application/json', [SIGNATURE_HEADER]: signBody(env.EXPORT_HMAC_SECRET, APP_TO_WORKER, body, now()) }, body,
        signal: AbortSignal.timeout(Math.max(1000, Math.min(8000, budgetMs - (now() - started)))),
      });
      result = await r.json().catch(() => null);
      state = r.ok ? String(result?.state || 'unknown').slice(0, 20) : `http_${r.status}`;
    } catch (e) {
      console.error('[drive-export] request failed:', e?.name || 'error');
    }
    try {
      if (state === 'complete' && result?.fileId) await recordDriveExport({ meetingId: row.id, fileId: result.fileId, link: result.link, shareFailed: result.shareFailed }, { database, now });
      else await database(`meetings?id=eq.${enc(row.id)}&user_id=eq.${enc(row.user_id)}`, { method: 'PATCH', body: { stage_info: { ...(row.stage_info || {}), driveExport: { ...prev, requestedAt: new Date(now()).toISOString(), attempts: (Number(prev.attempts) || 0) + 1, state } } } });
      if (state !== 'unreachable' && !state.startsWith('http_')) queued++;
    } catch (e) {
      console.error('[drive-export] state update failed:', e?.message || 'error');
    }
  }
  return { enabled: true, queued };
}

// The MP4 is in Drive: the meeting and every colleague copy get its link.
export async function recordDriveExport({ meetingId, fileId, link, shareFailed }, { database = sb, now = Date.now } = {}) {
  if (!UUID.test(meetingId || '') || !/^[A-Za-z0-9_-]{10,200}$/.test(fileId || '')) throw Object.assign(new Error('invalid_export'), { status: 400 });
  const safeLink = typeof link === 'string' && link.startsWith('https://drive.google.com/') ? link.slice(0, 500) : `https://drive.google.com/file/d/${fileId}/view`;
  const failed = (Array.isArray(shareFailed) ? shareFailed : []).filter((e) => EMAIL.test(e || '')).slice(0, 21);
  const rows = [
    ...((await database(`meetings?id=eq.${enc(meetingId)}&capture_mode=eq.inhouse_bot&select=id,user_id,stage_info`)) || []),
    ...((await database(`meetings?stage_info->orgSource->>meetingId=eq.${enc(meetingId)}&select=id,user_id,stage_info`)) || []),
  ];
  const at = new Date(now()).toISOString();
  for (const row of rows) {
    const driveExport = { fileId, link: safeLink, at, ...(failed.length ? { shareFailed: failed } : {}) };
    await database(`meetings?id=eq.${enc(row.id)}&user_id=eq.${enc(row.user_id)}`, { method: 'PATCH', body: { stage_info: { ...(row.stage_info || {}), driveExport } } });
  }
  return rows.length;
}

// Retention: keep the full video while the company's export of this meeting is still pending, up to the grace.
export function exportHoldsVideo(row, members, fullHours, now = Date.now()) {
  if (!members?.has(row?.user_id) || row?.stage_info?.driveExport?.fileId || row?.stage_info?.driveExport?.skipped) return false;
  const start = Date.parse(row?.end_time || row?.start_time || '');
  return Number.isFinite(start) && now < start + (fullHours + DRIVE_GRACE_HOURS) * 3600000;
}
