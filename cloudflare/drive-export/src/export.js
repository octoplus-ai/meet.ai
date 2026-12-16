// Drive export logic, kept free of Workers-only imports so Node tests can run it with a fake step, fake R2
// and a mocked fetch. index.js wires it to the real Workflow, R2 binding and fetch.
//
// One Workflow instance per meeting (instance id = meeting id):
//   find existing file (appProperties octomeetMeeting) -> R2 size -> person's folder (find or create)
//   -> share the folder with its owner (reader) -> resumable session -> chunks -> extra readers -> callback.
// Every step is idempotent, so retries and restarts never duplicate the file.
import { signBody, SIGNATURE_HEADER, WORKER_TO_APP } from './sign.js';

export const CHUNK = 16 * 1024 * 1024; // multiple of 256 KiB, small enough for the Worker's memory
export const MAX_CHUNKS = 2000; // 32 GB; a stuck session fails instead of looping forever
const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder';
const STEP = { retries: { limit: 8, delay: '30 seconds', backoff: 'exponential' }, timeout: '15 minutes' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^@\s'"\\]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,}$/i;
const KEY = /^recordings\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(mp4|webm)$/i;
const DRIVE_ID = /^[A-Za-z0-9_-]{10,100}$/;
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, max);

// What the app may ask for. Throws on anything else.
export function validateParams(p) {
  const shareWith = Array.isArray(p?.shareWith) ? p.shareWith : [];
  const ok = p && UUID.test(p.meetingId || '') && KEY.test(p.r2Key || '') && DRIVE_ID.test(p.sharedDriveId || '')
    && EMAIL.test(p.ownerEmail || '') && shareWith.length <= 20 && shareWith.every((e) => EMAIL.test(e || ''));
  if (!ok) throw new Error('invalid_params');
  const ext = /\.(mp4|webm)$/i.exec(p.r2Key)[1].toLowerCase();
  return {
    meetingId: p.meetingId.toLowerCase(), r2Key: p.r2Key, sharedDriveId: p.sharedDriveId,
    ownerEmail: p.ownerEmail.toLowerCase(), ownerName: clean(p.ownerName, 100),
    fileName: clean(p.fileName, 200) || `OctoMeet ${p.meetingId}.${ext}`,
    contentType: ext === 'webm' ? 'video/webm' : 'video/mp4',
    shareWith: [...new Set(shareWith.map((e) => e.toLowerCase()))].filter((e) => e !== p.ownerEmail.toLowerCase()),
  };
}

// "bytes=0-42" -> 43 (next byte to send); no header -> 0.
export function nextOffset(range) {
  const m = /^bytes=0-(\d+)$/.exec(String(range || '').trim());
  return m ? Number(m[1]) + 1 : 0;
}
export function chunkRange(offset, size, chunk = CHUNK) {
  const end = Math.min(offset + chunk, size);
  return { start: offset, end, header: `bytes ${offset}-${end - 1}/${size}` };
}
// Drive query string literal.
export const qs = (v) => `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

// Drive answers 403 both for "no access" (configuration: retrying will not fix it) and for its rate limits
// (rateLimitExceeded, userRateLimitExceeded, sharingRateLimitExceeded: transient, the step must retry).
const RATE_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'sharingRateLimitExceeded']);
export async function isPermanent(r) {
  if (r.status === 404 || r.status === 400) return true;
  if (r.status !== 403) return false;
  let reasons = [];
  try { const b = await r.json(); reasons = (b?.error?.errors || []).map((e) => e?.reason).concat(b?.error?.status === 'RESOURCE_EXHAUSTED' ? ['rateLimitExceeded'] : []); } catch { /* no JSON body */ }
  return !reasons.some((x) => RATE_REASONS.has(x));
}

async function driveJson(ctx, url, init = {}) {
  const token = await ctx.token();
  const r = await ctx.fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.body ? { 'content-type': 'application/json; charset=UTF-8' } : {}), ...init.headers } });
  if (!r.ok) {
    // 404 on the shared drive / 403 without access are configuration problems: retrying will not fix them.
    const err = new Error(`drive_${r.status}`);
    throw (await isPermanent(r)) ? ctx.fail(err.message) : err;
  }
  return r.json();
}

export async function findOne(ctx, driveId, q) {
  const params = new URLSearchParams({ q, corpora: 'drive', driveId, includeItemsFromAllDrives: 'true', supportsAllDrives: 'true', orderBy: 'createdTime', pageSize: '1', fields: 'files(id,webViewLink)' });
  const d = await driveJson(ctx, `${DRIVE}/files?${params}`);
  return d.files?.[0] ? { id: d.files[0].id, link: d.files[0].webViewLink || null } : null;
}

export const findExport = (ctx, p) => findOne(ctx, p.sharedDriveId, `appProperties has { key='octomeetMeeting' and value=${qs(p.meetingId)} } and trashed = false`);

export async function ensureFolder(ctx, p) {
  const found = await findOne(ctx, p.sharedDriveId, `mimeType = '${FOLDER}' and appProperties has { key='octomeetOwner' and value=${qs(p.ownerEmail)} } and ${qs(p.sharedDriveId)} in parents and trashed = false`);
  if (found) return found.id;
  const made = await driveJson(ctx, `${DRIVE}/files?supportsAllDrives=true&fields=id`, {
    method: 'POST', body: JSON.stringify({ name: p.ownerName || p.ownerEmail, mimeType: FOLDER, parents: [p.sharedDriveId], appProperties: { octomeetOwner: p.ownerEmail } }),
  });
  return made.id;
}

// Reader access, no Google email. Never fails the export: a refusal (e.g. the shared drive does not let
// content managers share folders) is reported back to the app instead.
export async function shareReader(ctx, fileId, email) {
  const token = await ctx.token();
  const r = await ctx.fetch(`${DRIVE}/files/${encodeURIComponent(fileId)}/permissions?supportsAllDrives=true&sendNotificationEmail=false&fields=id`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ type: 'user', role: 'reader', emailAddress: email }),
  });
  if (r.ok) return { ok: true };
  if (r.status === 429 || r.status >= 500 || (r.status === 403 && !(await isPermanent(r)))) throw new Error(`share_${r.status}`); // transient: retry the step
  return { ok: false, status: r.status };
}

export async function createSession(ctx, p, folderId, size) {
  const token = await ctx.token();
  const r = await ctx.fetch(`${UPLOAD}/files?uploadType=resumable&supportsAllDrives=true&fields=id,webViewLink`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': p.contentType, 'x-upload-content-length': String(size) },
    body: JSON.stringify({ name: p.fileName, parents: [folderId], appProperties: { octomeetMeeting: p.meetingId } }),
  });
  if (!r.ok) throw (await isPermanent(r)) ? ctx.fail(`session_${r.status}`) : new Error(`session_${r.status}`);
  const location = r.headers.get('location');
  if (!location || !location.startsWith('https://')) throw new Error('session_no_location');
  return location;
}

const done = async (r) => { const f = await r.json(); return { id: f.id, link: f.webViewLink || null }; };

// One chunk. Always asks Drive where the upload stands first (it may have kept fewer bytes than were
// sent), so a retried step resumes from the right byte. The session URI authorizes the PUTs by itself.
export async function uploadChunk(ctx, session, r2Key, size) {
  const status = await ctx.fetch(session, { method: 'PUT', redirect: 'manual', headers: { 'content-range': `bytes */${size}` } });
  if (status.status === 200 || status.status === 201) return { offset: size, file: await done(status) };
  if (status.status === 404 || status.status === 410) throw ctx.fail('upload_session_expired');
  if (status.status !== 308) throw new Error(`upload_status_${status.status}`);
  const { start, end, header } = chunkRange(nextOffset(status.headers.get('range')), size, ctx.chunk || CHUNK);
  const obj = await ctx.r2.get(r2Key, { range: { offset: start, length: end - start } });
  if (!obj) throw ctx.fail('recording_missing');
  const body = await obj.arrayBuffer();
  if (body.byteLength !== end - start) throw new Error('r2_short_read');
  const r = await ctx.fetch(session, { method: 'PUT', redirect: 'manual', headers: { 'content-length': String(body.byteLength), 'content-range': header }, body });
  if (r.status === 308) return { offset: nextOffset(r.headers.get('range')) };
  if (r.ok) return { offset: size, file: await done(r) };
  throw new Error(`upload_chunk_${r.status}`);
}

export async function sendCallback(ctx, payload) {
  const body = JSON.stringify(payload);
  const r = await ctx.fetch(ctx.env.APP_CALLBACK_URL, {
    method: 'POST', headers: { 'content-type': 'application/json', [SIGNATURE_HEADER]: await signBody(ctx.env.EXPORT_HMAC_SECRET, WORKER_TO_APP, body, ctx.now()) }, body,
  });
  if (!r.ok) throw new Error(`callback_${r.status}`);
  return true;
}

// The Workflow body. step = { do(name, config, fn) }.
export async function runExport(params, step, ctx) {
  const p = validateParams(params);
  let file = await step.do('find existing file', STEP, () => findExport(ctx, p));
  const shareFailed = [];
  if (!file) {
    const size = await step.do('recording size', STEP, async () => {
      const head = await ctx.r2.head(p.r2Key);
      if (!head || !(head.size > 0)) throw ctx.fail('recording_missing');
      return head.size;
    });
    const folderId = await step.do('person folder', STEP, () => ensureFolder(ctx, p));
    const shared = await step.do('share folder with owner', STEP, () => shareReader(ctx, folderId, p.ownerEmail));
    if (!shared.ok) shareFailed.push(p.ownerEmail);
    const session = await step.do('upload session', STEP, () => createSession(ctx, p, folderId, size));
    for (let i = 0; !file; i++) {
      if (i >= MAX_CHUNKS) throw ctx.fail('too_many_chunks');
      const r = await step.do(`upload chunk ${i}`, STEP, () => uploadChunk(ctx, session, p.r2Key, size));
      file = r.file || null;
    }
  }
  for (const email of p.shareWith) {
    const r = await step.do(`share with ${email}`, STEP, () => shareReader(ctx, file.id, email));
    if (!r.ok) shareFailed.push(email);
  }
  const result = { meetingId: p.meetingId, fileId: file.id, link: file.link, shareFailed };
  await step.do('tell the app', STEP, () => sendCallback(ctx, result));
  return result;
}

// POST /export: start the meeting's instance, or report the one that exists (complete -> its result,
// errored/terminated -> restarted from the beginning; the first step finds a finished upload).
export async function startOrStatus(binding, params) {
  const p = validateParams(params);
  let instance = null;
  try { instance = await binding.get(p.meetingId); } catch { instance = null; } // get() throws when the id is unknown
  if (!instance) {
    await binding.create({ id: p.meetingId, params: p });
    return { state: 'queued' };
  }
  const s = await instance.status();
  if (s.status === 'complete') return { state: 'complete', fileId: s.output?.fileId || null, link: s.output?.link || null, shareFailed: s.output?.shareFailed || [] };
  if (s.status === 'errored' || s.status === 'terminated') {
    await instance.restart();
    return { state: 'restarted', error: String(s.error?.message || '').slice(0, 200) };
  }
  return { state: s.status || 'unknown' };
}
