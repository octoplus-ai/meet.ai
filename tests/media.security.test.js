import test from "node:test";
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { createHash, createHmac } from "node:crypto";
import { issueShareCookie } from "../api/lib/session.js";
import {
  isOwnedMediaRef, mediaDescriptor, serializeMeetingMedia, signedObjectUrl,
  authorizedMediaMeeting, streamMeetingMedia, providerMediaUrl, validRange,
  boundedRange, MAX_MEDIA_CHUNK, putPrivateMedia,
} from "../api/lib/media.js";
import access from "../api/media/access.js";
import finish from "../api/media/finish.js";
import authorizeUpload from "../api/media/authorize-upload.js";
import reportAccess from "../api/report-access.js";
import { authorizedShare } from "../api/lib/share.js";

const TOKEN = "a".repeat(48), INVITEE = "invitee@example.test";
const json = (value) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
const request = (extras = {}) => ({ method: "GET", url: "/api/media/access?meetingId=m1", headers: {}, ...extras });
const ownerRequest = (extras = {}) => request({ headers: { cookie: "om_session=session-fixture" }, ...extras });
const fixture = (extras = {}) => ({
  id: "m1", user_id: "u1", bot_id: "own_m1", status: "done", capture_mode: "inhouse_bot",
  recording_url: "r2:private/u1/m1/recording.mp4", cover_url: "r2:private/u1/m1/cover.jpg",
  stage_info: { media: { version: 1, pipUrl: "r2:private/u1/m1/pip.mp4", pipStatus: "ready", pipIntervals: [[0, 10]], recordingRef: "r2:private/u1/m1/recording.mp4" } },
  reports: [{ coaching: { pipUrl: "r2:private/u1/m1/pip.mp4", score: 80 } }],
  shares: [{ token: TOKEN, email: INVITEE, role: "Viewer" }], link_access: "restricted", ...extras,
});
class ResponseSink extends Writable {
  constructor() { super(); this.statusCode = 200; this.headers = {}; this.chunks = []; }
  _write(chunk, encoding, callback) { this.chunks.push(Buffer.from(chunk)); callback(); }
  setHeader(key, value) { this.headers[key.toLowerCase()] = String(value); }
  status(code) { this.statusCode = code; return this; }
  json(value) { this.body = value; this.end(JSON.stringify(value)); return this; }
  get bytes() { return Buffer.concat(this.chunks); }
}

test.beforeEach(() => {
  process.env.R2_ACCOUNT_ID = "1".repeat(32);
  process.env.R2_ACCESS_KEY_ID = "test-access-key";
  process.env.R2_SECRET_ACCESS_KEY = "test-secret-not-a-real-credential";
  process.env.R2_PRIVATE_BUCKET = "test-private";
  process.env.R2_BUCKET = "test-legacy";
  process.env.R2_PUBLIC_BASE = "https://legacy.example.test";
  process.env.APP_ALLOWED_EMAILS = "owner@example.test";
  process.env.SHARE_SESSION_SECRET = "test-share-secret-not-a-real-credential";
  process.env.BOT_INGEST_SECRET = "test-bot-secret";
  process.env.ORCH_SHARED_SECRET = "test-orch-secret";
});

function mockDb(t, { meeting = fixture(), sessionUid = "u1", ownerEmail = "owner@example.test", storage } = {}) {
  return t.mock.method(globalThis, "fetch", async (input, options = {}) => {
    const url = new URL(input);
    if (url.pathname.includes("/rest/v1/sessions")) return json(sessionUid ? [{ user_id: sessionUid }] : []);
    if (url.pathname.includes("/rest/v1/app_users")) return json([{ id: sessionUid || "u1", email: ownerEmail }]);
    if (url.pathname.includes("/rest/v1/meetings")) {
      const own = url.searchParams.get("user_id");
      if (own && own !== `eq.${meeting.user_id}`) return json([]);
      if (url.searchParams.has("share_token")) return json(meeting.share_token === TOKEN ? [meeting] : []);
      return json([meeting]);
    }
    if (storage) return storage(url, options);
    throw new Error("Unexpected non-database request");
  });
}

test("private references require the exact meeting, tenant, kind and filename", () => {
  const m = fixture();
  assert.equal(isOwnedMediaRef(m, "recording", m.recording_url), true);
  for (const ref of ["r2:private/u2/m1/recording.mp4", "r2:private/u1/m2/recording.mp4", "r2:private/u1/m1/pip.mp4", "r2:private/u1/m1/../recording.mp4", "https://localhost/x.mp4"]) {
    assert.equal(isOwnedMediaRef(m, "recording", ref), false);
    assert.equal(mediaDescriptor(m, "recording", ref), null);
  }
  assert.equal(isOwnedMediaRef(m, "recording", "r2:private/u1/m1/recording.webm"), true);
});

test("legacy references are parsed into owned keys, never arbitrary fetch URLs", () => {
  const m = fixture();
  assert.deepEqual(mediaDescriptor(m, "recording", "https://legacy.example.test/recordings/u1/m1.mp4?old-signature=expired"), { provider: "r2", private: false, key: "recordings/u1/m1.mp4", kind: "recording" });
  for (const url of ["http://legacy.example.test/recordings/u1/m1.mp4", "https://legacy.example.test/recordings/u2/m1.mp4", "https://legacy.example.test.evil.test/recordings/u1/m1.mp4", "https://user@legacy.example.test/recordings/u1/m1.mp4", "https://127.0.0.1/recordings/u1/m1.mp4"]) assert.equal(mediaDescriptor(m, "recording", url), null);
});

test("serializers expose only same-origin playback URLs, preserve PiP metadata, and hide deleted media", () => {
  const m = fixture(), out = serializeMeetingMedia(m, { shareToken: TOKEN });
  assert.equal(out.recording_url, `/api/media/access?meetingId=m1&kind=recording&share=${TOKEN}`);
  assert.equal(out.stage_info.media.pipUrl, out.reports[0].coaching.pipUrl);
  assert.deepEqual(out.stage_info.media.pipIntervals, [[0, 10]]);
  assert.equal(out.reports[0].coaching.score, 80);
  assert.equal(JSON.stringify(out).includes("r2:"), false);
  assert.equal(m.recording_url, "r2:private/u1/m1/recording.mp4");
  for (const m of [fixture({ status: "skipped" }), fixture({ stage_info: { deletion: { state: "pending" } } })]) {
    const deleted = serializeMeetingMedia(m);
    assert.equal(deleted.recording_url, null);
    assert.equal(deleted.cover_url, null);
    assert.equal(deleted.reports[0].coaching.pipUrl, null);
  }
  assert.equal(serializeMeetingMedia(fixture({ status: "scheduled", capture_mode: "recall", recording_url: null, cover_url: null })).recording_url, null);
});

test("presigning is short lived and a shared/public bucket configuration fails closed", () => {
  const descriptor = mediaDescriptor(fixture(), "recording");
  const url = new URL(signedObjectUrl(descriptor, { ttlSeconds: 999999 }));
  assert.equal(url.searchParams.get("X-Amz-Expires"), "900");
  assert.equal(url.pathname, "/test-private/private/u1/m1/recording.mp4");
  process.env.R2_PRIVATE_BUCKET = process.env.R2_BUCKET;
  assert.throws(() => signedObjectUrl(descriptor), { status: 503, code: "private_storage_not_configured" });
});

test("owner access is revalidated for tenant, revoked session, allowlist and deletion", async (t) => {
  const fetchMock = mockDb(t);
  assert.equal((await authorizedMediaMeeting(ownerRequest(), { meetingId: "m1" })).id, "m1");
  fetchMock.mock.restore();
  const cross = mockDb(t, { sessionUid: "u2" });
  assert.equal(await authorizedMediaMeeting(ownerRequest(), { meetingId: "m1" }), null);
  cross.mock.restore();
  const revoked = mockDb(t, { sessionUid: null });
  assert.equal(await authorizedMediaMeeting(ownerRequest(), { meetingId: "m1" }), null);
  revoked.mock.restore();
  const removed = mockDb(t, { ownerEmail: "removed@example.test" });
  assert.equal(await authorizedMediaMeeting(ownerRequest(), { meetingId: "m1" }), null);
  removed.mock.restore();
  mockDb(t, { meeting: fixture({ stage_info: { deletion: { state: "pending" } } }) });
  assert.equal(await authorizedMediaMeeting(ownerRequest(), { meetingId: "m1" }), null);
});

test("restricted shares require signed verification on each request and cannot cross meetings", async (t) => {
  mockDb(t);
  assert.equal(await authorizedMediaMeeting(request(), { meetingId: "m1", shareToken: TOKEN }), null);
  const verified = request({ headers: { cookie: issueShareCookie(TOKEN, INVITEE).split(";")[0] } });
  assert.equal((await authorizedMediaMeeting(verified, { meetingId: "m1", shareToken: TOKEN })).id, "m1");
  assert.equal(await authorizedMediaMeeting(verified, { meetingId: "m2", shareToken: TOKEN }), null);
  process.env.APP_ALLOWED_EMAILS = "";
  assert.equal(await authorizedMediaMeeting(verified, { meetingId: "m1", shareToken: TOKEN }), null);
});

test("revoked share never reaches storage even with previously verified cookie", async (t) => {
  const calls = mockDb(t, { meeting: fixture({ shares: [{ token: TOKEN, email: INVITEE, revoked: true }] }) });
  const res = new ResponseSink();
  await access(request({ url: `/api/media/access?meetingId=m1&share=${TOKEN}`, headers: { cookie: issueShareCookie(TOKEN, INVITEE).split(";")[0] } }), res);
  assert.equal(res.statusCode, 401);
  assert.equal(calls.mock.calls.every((call) => String(call.arguments[0]).includes("/rest/v1/")), true);
});

test("Range validation rejects multi-range, overflow, reverse ranges and caps explicit requests only", () => {
  for (const range of ["bytes=1-0", "bytes=-0", "bytes=-", "bytes=0-1,3-4", "bytes=9007199254740992-", "bytes=abc-def"]) assert.equal(validRange(range), false);
  assert.equal(boundedRange(null), null);
  assert.equal(boundedRange("bytes=0-"), `bytes=0-${MAX_MEDIA_CHUNK - 1}`);
  assert.equal(boundedRange("bytes=200-400"), "bytes=200-400");
  assert.equal(boundedRange("bytes=-99999999"), `bytes=-${MAX_MEDIA_CHUNK}`);
});

test("plain GET delivers the whole >4MiB fixture as 200 with honest Content-Length", async (t) => {
  const bytes = Buffer.alloc(MAX_MEDIA_CHUNK + 257, 83), res = new ResponseSink();
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.headers.Range, undefined);
    assert.equal(options.redirect, "manual");
    return new Response(bytes, { headers: { "Content-Type": "video/mp4", "Content-Length": String(bytes.length) } });
  });
  await streamMeetingMedia(request(), res, fixture(), "recording");
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["content-length"], String(bytes.length));
  assert.equal(res.headers["content-range"], undefined);
  assert.deepEqual(res.bytes, bytes);
  assert.match(res.headers["cache-control"], /private.*no-store/);
  assert.equal(res.headers.location, undefined);
});

test("explicit open Range is bounded and returns exact 206 range and bytes", async (t) => {
  const bytes = Buffer.alloc(MAX_MEDIA_CHUNK, 41), res = new ResponseSink();
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.headers.Range, `bytes=0-${MAX_MEDIA_CHUNK - 1}`);
    return new Response(bytes, { status: 206, headers: { "Content-Type": "video/mp4", "Content-Length": String(bytes.length), "Content-Range": `bytes 0-${bytes.length - 1}/${bytes.length * 3}` } });
  });
  await streamMeetingMedia(request({ headers: { range: "bytes=0-" } }), res, fixture(), "recording");
  assert.equal(res.statusCode, 206);
  assert.equal(res.headers["content-range"], `bytes 0-${bytes.length - 1}/${bytes.length * 3}`);
  assert.deepEqual(res.bytes, bytes);
});

test("HEAD uses a matching upstream signature and returns total size without a body", async (t) => {
  const res = new ResponseSink();
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.method, "HEAD");
    assert.equal(options.headers.Range, undefined);
    return new Response(null, { headers: { "Content-Type": "video/mp4", "Content-Length": "999999999" } });
  });
  await streamMeetingMedia(request({ method: "HEAD" }), res, fixture(), "recording");
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["content-length"], "999999999");
  assert.equal(res.bytes.length, 0);
});

test("storage redirects, malformed partials, and oversized ignored ranges are rejected and canceled", async (t) => {
  for (const upstream of [
    new Response("redirect", { status: 302, headers: { Location: "http://127.0.0.1/secrets" } }),
    new Response("bad", { status: 206, headers: { "Content-Type": "video/mp4", "Content-Range": "bytes 10-11/100", "Content-Length": "3" } }),
    new Response("too-big", { headers: { "Content-Type": "video/mp4", "Content-Length": String(MAX_MEDIA_CHUNK + 1) } }),
  ]) {
    const mocked = t.mock.method(globalThis, "fetch", async () => upstream), res = new ResponseSink();
    await streamMeetingMedia(request({ headers: { range: "bytes=0-" } }), res, fixture(), "recording");
    assert.equal(res.statusCode, 502);
    assert.equal(res.bytes.length, 0);
    assert.equal(upstream.bodyUsed, true);
    mocked.mock.restore();
  }
});

test("Recall metadata cannot turn the media proxy into SSRF", async (t) => {
  for (const target of ["http://127.0.0.1/private", "https://evil.example.test/movie", "https://s3.amazonaws.com.evil.test/movie"]) {
    const calls = t.mock.method(globalThis, "fetch", async () => json({ recordings: [{ media_shortcuts: { video_mixed: { data: { download_url: target } } } }] }));
    assert.equal(await providerMediaUrl(fixture({ capture_mode: "recall", recording_url: null })), null);
    assert.equal(calls.mock.callCount(), 1);
    calls.mock.restore();
  }
});

test("closing the client aborts Recall metadata lookup before any provider download", async (t) => {
  const res = new ResponseSink();
  let signal;
  const calls = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.match(String(url), /\/api\/v1\/bot\//);
    assert.equal(options.redirect, "error");
    signal = options.signal;
    return new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      queueMicrotask(() => res.emit("close"));
    });
  });
  await assert.rejects(streamMeetingMedia(request(), res, fixture({ capture_mode: "recall", recording_url: null }), "recording"), { name: "AbortError" });
  assert.equal(signal.aborted, true);
  assert.equal(calls.mock.callCount(), 1);
});

test("closing the client aborts an in-progress storage body instead of completing a truncated success", async (t) => {
  const res = new ResponseSink();
  let signal;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    signal = options.signal;
    return new Response(new ReadableStream({ start(controller) {
      signal.addEventListener("abort", () => controller.error(signal.reason), { once: true });
      setTimeout(() => res.emit("close"), 0);
    } }), { headers: { "Content-Type": "video/mp4", "Content-Length": "10000" } });
  });
  await assert.rejects(streamMeetingMedia(request(), res, fixture(), "recording"));
  assert.equal(signal.aborted, true);
  assert.equal(res.destroyed, true);
  assert.notEqual(res.bytes.length, 10000);
});

test("new uploads write only the owned private key and return an internal reference", async (t) => {
  const calls = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(new URL(url).pathname, "/test-private/private/u1/m1/cover.jpg");
    assert.equal(options.method, "PUT");
    assert.equal(options.redirect, "manual");
    return new Response(null, { status: 200 });
  });
  assert.equal(await putPrivateMedia(fixture(), "cover", Buffer.from("fake-jpeg"), "image/jpeg"), "r2:private/u1/m1/cover.jpg");
  assert.equal(calls.mock.callCount(), 1);
});

test("upload preparation rejects arbitrary URLs and invalid duration before creating or relaying media", async (t) => {
  const calls = mockDb(t);
  for (const body of [{ audioUrl: "http://127.0.0.1/private" }, { durationMin: -1 }, { durationMin: Infinity }, { durationMin: 121 }, { durationMin: {} }, { meetingCode: "../../../private" }]) {
    const res = new ResponseSink();
    await finish(ownerRequest({ method: "POST", body }), res);
    assert.equal(res.statusCode, 400);
  }
  assert.equal(calls.mock.calls.every((call) => !call.arguments[1]?.method || call.arguments[1].method === "GET"), true);
});

test("internal upload recheck is fail-closed and revocable by row, owner or ticket hash", async (t) => {
  const expires = Math.floor(Date.now() / 1000) + 900;
  const pass = `${expires}.${createHmac("sha256", process.env.ORCH_SHARED_SECRET).update(`m1:${expires}`).digest("hex")}`;
  const meeting = fixture({ capture_mode: "media_api", status: "processing", stage_info: { upload: { passHash: createHash("sha256").update(pass).digest("hex"), expiresAt: expires * 1000 } } });
  const req = () => request({ method: "POST", headers: { "x-bot-ingest-secret": process.env.BOT_INGEST_SECRET }, body: { meetingId: "m1", uploadPass: pass } });
  let mock = mockDb(t, { meeting });
  let res = new ResponseSink(); await authorizeUpload(req(), res); assert.equal(res.statusCode, 200);
  res = new ResponseSink(); await authorizeUpload({ ...req(), headers: {} }, res); assert.equal(res.statusCode, 401);
  res = new ResponseSink(); await authorizeUpload({ ...req(), body: { meetingId: "m2", uploadPass: pass } }, res); assert.equal(res.statusCode, 403);
  mock.mock.restore();
  for (const changed of [
    { ...meeting, status: "skipped" }, { ...meeting, status: "done" },
    { ...meeting, stage_info: { ...meeting.stage_info, deletion: { state: "pending" } } },
    { ...meeting, stage_info: { upload: { ...meeting.stage_info.upload, passHash: "revoked" } } },
  ]) {
    mock = mockDb(t, { meeting: changed });
    res = new ResponseSink(); await authorizeUpload(req(), res); assert.equal(res.statusCode, 403); mock.mock.restore();
  }
  mockDb(t, { meeting, ownerEmail: "removed@example.test" });
  res = new ResponseSink(); await authorizeUpload(req(), res); assert.equal(res.statusCode, 403);
});

test("canceled/deleting meetings reject shared reads and owner access-management", async (t) => {
  for (const meeting of [fixture({ status: "skipped", share_token: TOKEN, link_access: "public" }), fixture({ stage_info: { deletion: { state: "pending" } }, share_token: TOKEN, link_access: "public" })]) {
    const mock = mockDb(t, { meeting });
    const req = request({ headers: { cookie: issueShareCookie(TOKEN, INVITEE).split(";")[0] } });
    assert.equal(await authorizedShare(req, TOKEN), null);
    const res = new ResponseSink();
    await reportAccess(ownerRequest({ url: "/api/report-access?meetingId=m1" }), res);
    assert.equal(res.statusCode, 401);
    mock.mock.restore();
  }
});
