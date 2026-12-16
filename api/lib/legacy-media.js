// Historical in-house recordings stored seven-day R2 URLs in the meeting row.
// Keep that row intact, but resolve its owned object and sign on each playback request.
import { createHash, createHmac } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { sb } from './supa.js';
import { parseCookies } from './session.js';
import { authorizedShare, resolveShareToken } from './share.js';
import { MEDIA_CHUNK, rtmsMediaRange } from './rtms-media.js';
import { videoExpiresAt, driveLink } from './video-window.js';
import { loadUser, accessibleMeeting } from './org-access.js';

const enc = encodeURIComponent;
const ID = /^[a-f0-9-]{36}$/i;
const failure = (status, code) => Object.assign(new Error(code), { status, code });
const available = meeting => meeting?.capture_mode === 'inhouse_bot' && meeting.status !== 'skipped' && !meeting.stage_info?.deletion;

export function legacyMediaKey(meeting, kind, { env = process.env } = {}) {
  if (!available(meeting) || !ID.test(meeting.id || '') || !ID.test(meeting.user_id || '') || !['recording', 'cover'].includes(kind)) return null;
  const ref = kind === 'recording' ? meeting.recording_url : meeting.cover_url;
  if (typeof ref !== 'string') return null;
  // A colleague's copy of a shared company notetaker meeting plays the video its bot recorded
  // (stage_info.orgSource is written only by the server when the copy is made).
  const src = meeting.stage_info?.orgSource;
  const owners = [[meeting.user_id, meeting.id], ...(ID.test(src?.userId || '') && ID.test(src?.meetingId || '') ? [[src.userId, src.meetingId]] : [])];
  const expected = owners.flatMap(([user, id]) => kind === 'recording'
    ? [`recordings/${user}/${id}.mp4`, `recordings/${user}/${id}.webm`, `recordings/${user}/${id}-audio.m4a`] // audio copy once the full video expired
    : [`recordings/${user}/${id}-cover.jpg`]);
  let url;
  try { url = new URL(ref); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const account = env.R2_ACCOUNT_ID, bucket = env.R2_BUCKET;
  if (!/^[a-f0-9]{32}$/i.test(account || '') || !/^[a-z0-9][a-z0-9.-]{1,62}$/.test(bucket || '')) return null;
  let key;
  try {
    if (url.hostname === `${bucket}.${account}.r2.cloudflarestorage.com`) key = decodeURIComponent(url.pathname.slice(1));
    else if (url.hostname === `${account}.r2.cloudflarestorage.com` && url.pathname.startsWith(`/${enc(bucket)}/`)) key = decodeURIComponent(url.pathname.slice(enc(bucket).length + 2));
    else if (env.R2_PUBLIC_BASE) {
      const base = new URL(env.R2_PUBLIC_BASE), prefix = base.pathname.replace(/\/+$/, '') + '/';
      if (url.origin === base.origin && url.pathname.startsWith(prefix)) key = decodeURIComponent(url.pathname.slice(prefix.length));
    }
  } catch { return null; }
  return expected.includes(key) ? key : null;
}

export function serializeLegacyMedia(meeting, share, options) {
  if (meeting?.capture_mode !== 'inhouse_bot') return meeting;
  const local = kind => legacyMediaKey(meeting, kind, options)
    ? `/api/media/access?meetingId=${enc(meeting.id)}&kind=${kind}${share ? `&share=${enc(share)}` : ''}`
    : kind === 'recording' ? meeting.recording_url : meeting.cover_url;
  // video_expires_at: when the full video goes and only the audio copy stays (video-window.js), for the player notice.
  // drive_link: the company's Google Drive copy, for the meeting's own user only; share-link viewers (who have no
  // Drive access) get neither the link nor the export details.
  const { driveExport, ...stageRest } = meeting.stage_info || {};
  const stage_info = share && driveExport ? stageRest : meeting.stage_info;
  return { ...meeting, stage_info, recording_url: local('recording'), cover_url: local('cover'), video_expires_at: videoExpiresAt(meeting, options?.env), drive_link: share ? null : driveLink(meeting) };
}

// Who may play this recording: { meeting, access: 'owner' | 'admin' | 'team' | 'share', viewer } or null.
// The owner first (one query); then the company read rule (api/lib/org-access.js: company admins, and team
// members of the meeting's folder in manual folder mode); then the share link.
export async function authorizeLegacyMedia(req, meetingId, share, { database = sb, resolveShare = resolveShareToken } = {}) {
  if (!ID.test(meetingId || '') || (share && !/^[A-Za-z0-9_-]{24,128}$/.test(share))) return null;
  const cookies = parseCookies(req);
  if (cookies.om_session) {
    const sessions = await database(`sessions?token=eq.${enc(cookies.om_session)}&expires_at=gt.${enc(new Date().toISOString())}&select=user_id&limit=1`);
    const uid = sessions?.[0]?.user_id;
    if (uid) {
      const own = (await database(`meetings?id=eq.${enc(meetingId)}&user_id=eq.${enc(uid)}&capture_mode=eq.inhouse_bot&select=*&limit=1`))?.[0];
      if (own) return available(own) ? { meeting: own, access: 'owner', viewer: null } : null;
      const viewer = await loadUser(uid, { database });
      const company = viewer?.org_id ? await accessibleMeeting(viewer, meetingId, { database, filter: '&capture_mode=eq.inhouse_bot' }) : null;
      if (company && available(company.meeting)) return { ...company, viewer };
    }
  }
  if (share) {
    const meeting = (await authorizedShare(req, share, { meetingId, database, resolveShare }))?.meeting;
    if (available(meeting)) return { meeting, access: 'share', viewer: null };
  }
  return null;
}

export async function authorizedLegacyMedia(req, meetingId, share, options = {}) {
  return (await authorizeLegacyMedia(req, meetingId, share, options))?.meeting || null;
}

export function signedLegacyMediaUrl(meeting, kind, { env = process.env, method = 'GET', ttl = 60, now = new Date(), download = false } = {}) {
  const key = legacyMediaKey(meeting, kind, { env });
  if (!key) throw failure(404, 'media_not_found');
  if (!['GET', 'HEAD'].includes(method)) throw failure(400, 'invalid_method');
  const extra = download ? { 'response-content-disposition': downloadDisposition(meeting, key) } : {};
  return presignLegacyR2({ method, key, extra, env, ttl, now });
}

// "Save as" for the recording: R2 answers with this Content-Disposition (signed into the URL, so it cannot be
// changed). ASCII name from the meeting title, extension from the stored file (.mp4 video, .m4a audio copy).
export function downloadDisposition(meeting, key) {
  const ext = /\.(mp4|webm|m4a)$/.exec(key)?.[1] || 'mp4';
  const base = String(meeting?.title || '').normalize('NFKD').replace(/[^\w\s-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'OctoMeet recording';
  return `attachment; filename="${base}.${ext}"`;
}

// SigV4 query-signed URL for the legacy recordings bucket. key '' addresses the bucket itself
// (ListObjectsV2); extra holds additional query parameters. Callers restrict the method.
export function presignLegacyR2({ method, key, extra = {}, env = process.env, ttl = 60, now = new Date() }) {
  // RTMS credentials are intentionally scoped to a different bucket. Never reuse them.
  if (!env.R2_LEGACY_ACCESS_KEY_ID || !env.R2_LEGACY_SECRET_ACCESS_KEY) throw failure(503, 'legacy_storage_not_configured');
  const host = `${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`, path = `/${enc(env.R2_BUCKET)}` + (key ? `/${key.split('/').map(enc).join('/')}` : '');
  const stamp = now.toISOString().replace(/[:-]|\.\d{3}/g, ''), day = stamp.slice(0, 8), scope = `${day}/auto/s3/aws4_request`;
  const params = { ...extra, 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${env.R2_LEGACY_ACCESS_KEY_ID}/${scope}`, 'X-Amz-Date': stamp, 'X-Amz-Expires': String(Math.max(1, Math.min(900, Math.floor(ttl) || 60))), 'X-Amz-SignedHeaders': 'host' };
  const query = Object.keys(params).sort().map(k => `${enc(k)}=${enc(params[k])}`).join('&');
  const canonical = [method, path, query, `host:${host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', stamp, scope, createHash('sha256').update(canonical).digest('hex')].join('\n');
  const hmac = (k, value) => createHmac('sha256', k).update(value).digest();
  const signing = hmac(hmac(hmac(hmac(`AWS4${env.R2_LEGACY_SECRET_ACCESS_KEY}`, day), 'auto'), 's3'), 'aws4_request');
  return `https://${host}${path}?${query}&X-Amz-Signature=${createHmac('sha256', signing).update(toSign).digest('hex')}`;
}

export async function streamLegacyMedia(req, res, meeting, kind, { fetcher = fetch, env = process.env, download = false } = {}) {
  if (!['recording', 'cover'].includes(kind)) throw failure(400, 'invalid_media');
  // A download is a plain redirect to R2: no bytes pass through the function, and R2 egress is free.
  if (download && kind === 'recording' && req.method === 'GET' && !req.headers?.range) {
    res.status(302); res.setHeader('Location', signedLegacyMediaUrl(meeting, kind, { env, download: true, ttl: 300 })); return res.end();
  }
  const range = req.method === 'GET' ? rtmsMediaRange(req.headers.range) : null;
  const url = signedLegacyMediaUrl(meeting, kind, { method: req.method, env });
  if (req.method === 'GET' && !range && kind === 'recording') { res.status(302); res.setHeader('Location', url); return res.end(); }
  const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 55000);
  const close = () => controller.abort(); res.on?.('close', close);
  let upstream;
  try {
    upstream = await fetcher(url, { method: req.method, redirect: 'error', headers: range ? { Range: range } : {}, signal: controller.signal });
    if (upstream.status === 416) { res.status(416); return res.end(); }
    if (![200, 206].includes(upstream.status)) throw failure(upstream.status === 404 ? 404 : 502, 'media_unavailable');
    if (range && upstream.status !== 206) throw failure(502, 'invalid_media_response');
    const rawLength = upstream.headers.get('content-length');
    if (typeof rawLength !== 'string' || !/^(0|[1-9]\d*)$/.test(rawLength)) throw failure(502, 'invalid_media_response');
    const length = Number(rawLength);
    if (!Number.isSafeInteger(length) || length < 0 || (req.method === 'GET' && length > MEDIA_CHUNK)) throw failure(502, 'invalid_media_response');
    const type = upstream.headers.get('content-type') || '';
    if (!(kind === 'recording' ? /^(video\/(mp4|webm)|audio\/(mp4|x-m4a)|application\/octet-stream)(;|$)/i : /^image\/jpeg(;|$)/i).test(type)) throw failure(502, 'invalid_media_response');
    if (upstream.status === 206) {
      const parts = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(upstream.headers.get('content-range') || '');
      if (!range || !parts) throw failure(502, 'invalid_media_response');
      const [a, b, total] = parts.slice(1).map(Number), requested = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (![a,b,total].every(Number.isSafeInteger) || b < a || total <= b || length !== b-a+1 || (requested[1] ? a !== Number(requested[1]) || b !== Math.min(Number(requested[2]), total-1) : b !== total-1 || a !== Math.max(0, total-Number(requested[2])))) throw failure(502, 'invalid_media_response');
      res.setHeader('Content-Range', upstream.headers.get('content-range'));
    }
    res.status(upstream.status); res.setHeader('Content-Type', type); res.setHeader('Content-Length', String(length)); res.setHeader('Accept-Ranges', 'bytes');
    if (req.method === 'HEAD') return res.end();
    if (!upstream.body) throw failure(502, 'media_unavailable');
    let received = 0;
    const bounded = new Transform({
      transform(chunk, encoding, done) { received += chunk.length; done(received > length || received > MEDIA_CHUNK ? failure(502, 'invalid_media_response') : null, chunk); },
      flush(done) { done(received === length ? null : failure(502, 'invalid_media_response')); },
    });
    await pipeline(Readable.fromWeb(upstream.body), bounded, res);
  } finally { clearTimeout(timeout); res.removeListener?.('close', close); await upstream?.body?.cancel().catch(() => {}); }
}
