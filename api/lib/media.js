// Storage references never leave the server. Every browser media request is authorized
// again; short-lived S3 signatures are used only between this server and the provider.
import { createHash, createHmac } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { sb } from "./supa.js";
import { sessionUserId, isAllowedEmail } from "./session.js";
import { authorizedShare } from "./share.js";
import { getBot, videoUrl, thumbnailUrl } from "./recall.js";

const enc = encodeURIComponent;
const ID = /^[A-Za-z0-9_-]{1,120}$/;
const FILES = { recording: ["recording.mp4", "recording.webm"], cover: ["cover.jpg"], pip: ["pip.mp4"], payload: ["payload.json"] };
export class MediaError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}
export function isMediaDeleted(m) { return !m || m.status === "skipped" || !!m.stage_info?.deletion; }
export function privateMediaKey(m, kind, extension) {
  if (!ID.test(m?.id || "") || !ID.test(m?.user_id || "") || !FILES[kind]) throw new MediaError(400, "invalid_media_reference");
  const file = kind === "recording" && extension === "webm" ? "recording.webm" : FILES[kind][0];
  return `private/${m.user_id}/${m.id}/${file}`;
}
export function isOwnedMediaRef(m, kind, ref) {
  if (typeof ref !== "string" || !FILES[kind]) return false;
  try { return FILES[kind].some((file) => ref === `r2:${privateMediaKey(m, kind, file.endsWith(".webm") ? "webm" : undefined)}`); }
  catch { return false; }
}
const firstReport = (m) => Array.isArray(m?.reports) ? m.reports[0] : m?.reports;
export function mediaReference(m, kind) {
  if (kind === "recording") return m.recording_url || null;
  if (kind === "cover") return m.cover_url || null;
  if (kind === "pip") return m.stage_info?.media?.pipUrl || firstReport(m)?.coaching?.pipUrl || null;
  return null;
}

function storageConfig(privateBucket = true) {
  const account = process.env.R2_ACCOUNT_ID || "";
  const bucket = privateBucket ? process.env.R2_PRIVATE_BUCKET : process.env.R2_BUCKET;
  if (!/^[a-f0-9]{32}$/i.test(account) || !/^[a-z0-9][a-z0-9.-]{1,62}$/.test(bucket || "") ||
      !process.env.R2_ACCESS_KEY_ID || !process.env.R2_SECRET_ACCESS_KEY ||
      (privateBucket && bucket === process.env.R2_BUCKET)) throw new MediaError(503, "private_storage_not_configured");
  return { host: `${account}.r2.cloudflarestorage.com`, bucket, accessKey: process.env.R2_ACCESS_KEY_ID, secret: process.env.R2_SECRET_ACCESS_KEY };
}
function legacyKeys(m, kind) {
  if (!ID.test(m.id || "") || !ID.test(m.user_id || "")) return [];
  if (kind === "recording") return [`recordings/${m.user_id}/${m.id}.mp4`, `recordings/${m.user_id}/${m.id}.webm`];
  if (kind === "cover") return [`recordings/${m.user_id}/${m.id}-cover.jpg`];
  if (kind === "pip") return [`${m.id}/pip.mp4`];
  if (kind === "payload") return [`recordings/${m.user_id}/${m.id}-payload.json`];
  return [];
}

// Legacy HTTPS URLs are only parsed into a known tenant-owned key. We NEVER fetch
// a stored arbitrary URL (including redirects, localhost, or a different tenant's key).
export function mediaDescriptor(m, kind, ref = mediaReference(m, kind)) {
  if (!ref || typeof ref !== "string") return null;
  if (isOwnedMediaRef(m, kind, ref)) return { provider: "r2", private: true, key: ref.slice(3), kind };
  let key = ref.startsWith("r2:") ? ref.slice(3) : null;
  if (!key) {
    let url;
    try { url = new URL(ref); } catch { return null; }
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    const legacyBase = process.env.R2_PUBLIC_BASE;
    if (legacyBase) {
      try {
        const base = new URL(legacyBase), prefix = base.pathname.replace(/\/+$/, "") + "/";
        if (url.origin === base.origin && url.pathname.startsWith(prefix)) key = decodeURIComponent(url.pathname.slice(prefix.length));
      } catch { /* invalid deployment config is not a trusted URL */ }
    }
    const account = process.env.R2_ACCOUNT_ID || "", bucket = process.env.R2_BUCKET || "";
    if (account && bucket && url.hostname === `${account}.r2.cloudflarestorage.com` && url.pathname.startsWith(`/${enc(bucket)}/`)) {
      try { key = decodeURIComponent(url.pathname.slice(enc(bucket).length + 2)); } catch { return null; }
    }
    // Historical covers were stored in Supabase's public covers bucket. Read using
    // the service-role endpoint, not the public URL; do not mint any new public cover.
    try {
      const supa = new URL(process.env.SUPABASE_URL || "https://xewahhatxhmfjlujitfa.supabase.co");
      const path = `/storage/v1/object/public/covers/${enc(m.bot_id || "")}.jpg`;
      if (kind === "cover" && ID.test(m.bot_id || "") && url.origin === supa.origin && url.pathname === path) {
        return { provider: "supabase", bucket: "covers", key: `${m.bot_id}.jpg`, kind };
      }
    } catch { /* no trusted Supabase origin */ }
  }
  return legacyKeys(m, kind).includes(key) ? { provider: "r2", private: false, key, kind } : null;
}

const encodePath = (s) => s.split("/").map((x) => enc(x).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)).join("/");
// Same SigV4 algorithm as the existing orchestrator presigner, generalized to
// GET/HEAD/PUT/DELETE. The output is server-only; never serialize or log it.
export function signedObjectUrl(descriptor, { method = "GET", ttlSeconds = 60, now = new Date() } = {}) {
  if (descriptor?.provider !== "r2" || !["GET", "HEAD", "PUT", "DELETE"].includes(method) ||
      !/^[A-Za-z0-9_./-]+$/.test(descriptor.key || "") || descriptor.key.split("/").some((s) => !s || s === "." || s === "..")) throw new MediaError(400, "invalid_media_reference");
  const cfg = storageConfig(descriptor.private);
  const stamp = now.toISOString().replace(/[:-]|\.\d{3}/g, ""), day = stamp.slice(0, 8);
  const scope = `${day}/auto/s3/aws4_request`, path = `/${encodePath(cfg.bucket)}/${encodePath(descriptor.key)}`;
  const params = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256", "X-Amz-Credential": `${cfg.accessKey}/${scope}`,
    "X-Amz-Date": stamp, "X-Amz-Expires": String(Math.max(1, Math.min(900, Math.floor(ttlSeconds) || 60))), "X-Amz-SignedHeaders": "host",
  };
  const query = Object.keys(params).sort().map((k) => `${enc(k)}=${enc(params[k])}`).join("&");
  const canonical = [method, path, query, `host:${cfg.host}\n`, "host", "UNSIGNED-PAYLOAD"].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", stamp, scope, createHash("sha256").update(canonical).digest("hex")].join("\n");
  const hmac = (key, value) => createHmac("sha256", key).update(value).digest();
  const signing = hmac(hmac(hmac(hmac(`AWS4${cfg.secret}`, day), "auto"), "s3"), "aws4_request");
  return `https://${cfg.host}${path}?${query}&X-Amz-Signature=${createHmac("sha256", signing).update(toSign).digest("hex")}`;
}

export function mediaAccessUrl(meetingId, kind, shareToken) {
  return `/api/media/access?meetingId=${enc(meetingId)}&kind=${kind}${shareToken ? `&share=${enc(shareToken)}` : ""}`;
}
function safeMediaManifest(media, pipUrl) {
  if (!media || typeof media !== "object") return null;
  const out = {};
  for (const key of ["version", "pipStatus", "pipReason", "shareIntervals", "pipIntervals", "pipTimeline", "speakerTimeline", "pipCorner", "alignment", "captureMode"]) {
    if (media[key] !== undefined) out[key] = media[key];
  }
  out.pipUrl = pipUrl;
  return out;
}
export function serializeMeetingMedia(meeting, { shareToken } = {}) {
  const m = { ...meeting }, deleted = isMediaDeleted(m);
  const recallReady = m.bot_id && m.capture_mode !== "inhouse_bot" && (m.status === "done" || m.recording_id);
  const url = (kind) => !deleted && (mediaDescriptor(m, kind) || (recallReady && kind !== "pip")) ? mediaAccessUrl(m.id, kind, shareToken) : null;
  const pip = url("pip");
  m.recording_url = url("recording"); m.cover_url = url("cover");
  if (m.stage_info) {
    m.stage_info = { ...m.stage_info, media: safeMediaManifest(m.stage_info.media, pip) };
    delete m.stage_info.upload;
  }
  const cleanReport = (r) => r ? { ...r, coaching: r.coaching ? { ...r.coaching, pipUrl: pip } : r.coaching } : r;
  m.reports = Array.isArray(m.reports) ? m.reports.map(cleanReport) : cleanReport(m.reports);
  // Older experimental schemas may have stored references directly at meeting level.
  delete m.pipUrl; delete m.media_manifest; delete m.recording_key; delete m.cover_key;
  return m;
}

export async function authorizedMediaMeeting(req, { meetingId, botId, shareToken } = {}) {
  if ((!meetingId && !botId) || (meetingId && !ID.test(meetingId)) || (botId && !ID.test(botId))) return null;
  const uid = await sessionUserId(req);
  let meeting;
  if (uid) {
    const filter = meetingId ? `id=eq.${enc(meetingId)}` : `bot_id=eq.${enc(botId)}`;
    meeting = (await sb(`meetings?${filter}&user_id=eq.${enc(uid)}&select=*,reports(*)`))?.[0];
  }
  if (!meeting && shareToken) {
    const shared = await authorizedShare(req, shareToken);
    if (shared && (!meetingId || shared.meeting.id === meetingId) && (!botId || shared.meeting.bot_id === botId)) {
      const owner = (await sb(`app_users?id=eq.${enc(shared.meeting.user_id)}&select=email`))?.[0];
      if (owner && isAllowedEmail(owner.email)) meeting = shared.meeting;
    }
  }
  return meeting && !isMediaDeleted(meeting) ? meeting : null;
}

function trustedRecallUrl(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  return ["amazonaws.com", "recall.ai", "cloudfront.net"].some((base) => host.endsWith(`.${base}`)) ? url.href : null;
}
async function upstreamFor(m, kind, method, ttlSeconds = 60, signal) {
  const descriptor = mediaDescriptor(m, kind);
  if (descriptor?.provider === "r2") return { url: signedObjectUrl(descriptor, { method, ttlSeconds }), headers: {} };
  if (descriptor?.provider === "supabase") {
    const base = process.env.SUPABASE_URL || "https://xewahhatxhmfjlujitfa.supabase.co";
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!key) throw new MediaError(503, "media_storage_unavailable");
    return { url: `${base}/storage/v1/object/authenticated/${descriptor.bucket}/${encodePath(descriptor.key)}`, headers: { apikey: key, Authorization: `Bearer ${key}` } };
  }
  if (m.bot_id && m.capture_mode !== "inhouse_bot" && kind !== "pip") {
    const bot = await getBot(m.bot_id, { signal });
    const url = trustedRecallUrl(kind === "cover" ? thumbnailUrl(bot) : videoUrl(bot));
    if (url) return { url, headers: {}, headViaGet: true };
  }
  return null;
}
export async function providerMediaUrl(m, kind = "recording", { ttlSeconds = 900 } = {}) {
  if (isMediaDeleted(m)) return null;
  const up = await upstreamFor(m, kind, "GET", ttlSeconds);
  // Supabase service-role headers must never be handed to a third party.
  return up && Object.keys(up.headers).length === 0 ? up.url : null;
}

export function validRange(range) {
  if (range == null) return true;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(range));
  if (!m || (!m[1] && !m[2])) return false;
  const a = m[1] ? Number(m[1]) : null, b = m[2] ? Number(m[2]) : null;
  return (a === null || Number.isSafeInteger(a)) && (b === null || Number.isSafeInteger(b)) && (a === null ? b > 0 : b === null || b >= a);
}
export const MAX_MEDIA_CHUNK = 4 * 1024 * 1024; // Bound range requests so playback regularly rechecks authorization.
export function boundedRange(range) {
  if (!validRange(range)) throw new MediaError(416, "invalid_range");
  if (range == null) return null; // A plain GET must never masquerade as a successful partial download.
  const [, start, end] = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!start) return `bytes=-${Math.min(Number(end), MAX_MEDIA_CHUNK)}`;
  const first = Number(start), last = Math.min(end ? Number(end) : Number.MAX_SAFE_INTEGER, first + MAX_MEDIA_CHUNK - 1);
  return `bytes=${first}-${last}`;
}
export async function streamMeetingMedia(req, res, meeting, kind) {
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  if (!["GET", "HEAD"].includes(req.method)) return res.status(405).end();
  if (!["recording", "cover", "pip"].includes(kind)) return res.status(400).end();
  if (!validRange(req.headers?.range)) return res.status(416).end();
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 55000);
  const abort = () => controller.abort();
  res.on?.("close", abort);
  let upstream;
  try {
    const up = await upstreamFor(meeting, kind, req.method, 60, controller.signal);
    if (!up) return res.status(404).end();
    controller.signal.throwIfAborted();
    const headProbe = req.method === "HEAD" && up.headViaGet;
    const range = req.method === "GET" ? boundedRange(req.headers?.range) : headProbe ? "bytes=0-0" : null;
    upstream = await fetch(up.url, { method: headProbe ? "GET" : req.method, headers: { ...up.headers, ...(range ? { Range: range } : {}) }, redirect: "manual", signal: controller.signal });
    if (upstream.status === 416) {
      const range = upstream.headers.get("content-range");
      if (range && /^bytes \*\/\d+$/.test(range)) res.setHeader("Content-Range", range);
      return res.status(416).end();
    }
    if (![200, 206].includes(upstream.status)) return res.status(upstream.status === 404 ? 404 : 502).end();
    const contentLength = upstream.headers.get("content-length");
    if (contentLength && (!/^\d+$/.test(contentLength) || !Number.isSafeInteger(Number(contentLength)))) return res.status(502).end();
    // Do not let an upstream partial response masquerade as a complete download.
    if (!range && upstream.status === 206) return res.status(502).end();
    if (upstream.status === 206) {
      const partial = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(upstream.headers.get("content-range") || "");
      if (!partial) return res.status(502).end();
      const [, first, last, total] = partial.map(Number);
      if (![first, last, total].every(Number.isSafeInteger) || last < first || total <= last || (contentLength && Number(contentLength) !== last - first + 1)) return res.status(502).end();
      const requested = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (requested[1] ? first !== Number(requested[1]) || last > Number(requested[2]) : last !== total - 1 || first < Math.max(0, total - Number(requested[2]))) return res.status(502).end();
    }
    if (req.method === "GET" && range && contentLength && Number(contentLength) > MAX_MEDIA_CHUNK) return res.status(502).end();
    const mime = upstream.headers.get("content-type") || (kind === "cover" ? "image/jpeg" : "video/mp4");
    if (!/^(?:video\/(?:mp4|webm)|audio\/(?:mpeg|mp4|webm)|image\/(?:jpeg|png|webp)|application\/octet-stream)(?:;|$)/i.test(mime)) return res.status(502).end();
    res.status(headProbe ? 200 : upstream.status);
    res.setHeader("Content-Type", mime);
    res.setHeader("Accept-Ranges", "bytes");
    for (const header of ["content-range", "content-length"]) {
      if (headProbe) continue;
      const value = upstream.headers.get(header); if (value) res.setHeader(header, value);
    }
    if (headProbe) {
      const total = /\/(\d+)$/.exec(upstream.headers.get("content-range") || "")?.[1] || contentLength;
      if (total) res.setHeader("Content-Length", total);
    }
    if (req.method === "HEAD") { await upstream.body?.cancel(); return res.end(); }
    if (!upstream.body) return res.end();
    if (!range) { await pipeline(Readable.fromWeb(upstream.body), res); return; }
    let bytes = 0;
    const limit = new Transform({ transform(chunk, encoding, callback) {
      bytes += chunk.length;
      callback(bytes <= MAX_MEDIA_CHUNK ? null : new MediaError(502, "media_chunk_too_large"), bytes <= MAX_MEDIA_CHUNK ? chunk : undefined);
    } });
    await pipeline(Readable.fromWeb(upstream.body), limit, res);
  } finally {
    clearTimeout(timer); res.off?.("close", abort);
    // Also cancel rejected/redirected upstream bodies; no orphaned downloads.
    if (upstream?.body && !upstream.body.locked) await upstream.body.cancel().catch(() => {});
  }
}

export async function putPrivateMedia(meeting, kind, bytes, contentType) {
  const key = privateMediaKey(meeting, kind), descriptor = { provider: "r2", private: true, key, kind };
  const result = await fetch(signedObjectUrl(descriptor, { method: "PUT" }), { method: "PUT", body: bytes, headers: { "Content-Type": contentType }, redirect: "manual", signal: AbortSignal.timeout(20000) });
  if (!result.ok) throw new MediaError(502, "media_upload_failed");
  return `r2:${key}`;
}

export function mediaError(res, error) {
  if (res.destroyed) return;
  if (res.headersSent) { res.destroy?.(); return; }
  return res.status(error instanceof MediaError ? error.status : 502).json({ error: error instanceof MediaError ? error.code : "media_unavailable" });
}
