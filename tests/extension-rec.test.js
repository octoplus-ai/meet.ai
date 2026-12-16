// Browser recording in the Chrome extension (DESIGN.md "Fase 1"): the pure logic the offscreen recorder runs
// (part sizing, part keys, segment bookkeeping, ordered upload queue with retries, speaker timeline).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  MIN_PART_BYTES, MAX_URL_BATCH, RESUME_FIRST_SEG, pickMimeType, partContentType, partName, partId, PartBuffer, SegmentLedger,
  MediaClock, backoffMs, SpeakerTimeline, collapseTimeline, cleanName, mergeNames, UploadQueue,
} from "../extension/rec-core.js";

const MB = 1024 * 1024;
const chunk = (size) => ({ size });

test("mime type: H.264 first, then VP9, then VP8 (av); opus for the mic track", () => {
  const only = (...ok) => (t) => ok.includes(t);
  assert.equal(pickMimeType(only("video/webm;codecs=h264,opus", "video/webm;codecs=vp9,opus"), "av"), "video/webm;codecs=h264,opus");
  assert.equal(pickMimeType(only("video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus"), "av"), "video/webm;codecs=vp9,opus");
  assert.equal(pickMimeType(only("video/webm;codecs=vp8,opus"), "av"), "video/webm;codecs=vp8,opus");
  assert.equal(pickMimeType(only("video/webm"), "av"), "video/webm");
  assert.equal(pickMimeType(() => false, "av"), "");
  assert.equal(pickMimeType(() => { throw new Error("x"); }, "av"), "");
  assert.equal(pickMimeType(only("audio/webm;codecs=opus"), "mic"), "audio/webm;codecs=opus");
});

test("part keys follow the R2 contract: <track>-s<2 digits>-p<6 digits>.webm, n from 0", () => {
  assert.equal(partName("av", 0, 0), "av-s00-p000000.webm");
  assert.equal(partName("mic", 3, 1234), "mic-s03-p001234.webm");
  assert.equal(partName("av", 12, 999999), "av-s12-p999999.webm");
  assert.equal(partId("m1", "av", 1, 7), "m1/av-s01-p000007.webm");
  assert.equal(partContentType("av"), "video/webm");
  assert.equal(partContentType("mic"), "audio/webm");
});

test("parts are cut at >= 5 MB, only at chunk boundaries, numbered consecutively", () => {
  const b = new PartBuffer({ startMs: 0 });
  assert.equal(b.add(chunk(2 * MB), 5000), null);
  assert.equal(b.add(chunk(2 * MB), 10000), null);
  const p = b.add(chunk(1.5 * MB), 15000);
  assert.equal(p.n, 0);
  assert.equal(p.bytes, 5.5 * MB);
  assert.equal(p.chunks.length, 3);
  assert.equal(b.bytes, 0);
  assert.equal(b.add(chunk(0), 16000), null, "empty chunks are ignored");
  assert.equal(b.add(chunk(MIN_PART_BYTES), 20000).n, 1, "a single big chunk is its own part");
});

test("parts are cut after 30 s even when small (mic track), counted from the part start", () => {
  const b = new PartBuffer({ startMs: 1000 });
  for (let t = 6000; t < 31000; t += 5000) assert.equal(b.add(chunk(20000), t), null);
  const p = b.add(chunk(20000), 31000);
  assert.equal(p.n, 0);
  assert.equal(p.chunks.length, 6);
  assert.equal(b.add(chunk(20000), 36000), null, "the next part starts at the cut");
  assert.equal(b.add(chunk(20000), 61000).n, 1);
  assert.equal(b.flush(62000), null, "nothing buffered");
  b.add(chunk(10), 63000);
  const last = b.flush(64000);
  assert.equal(last.n, 2);
  assert.equal(last.bytes, 10);
});

test("segment ledger: new segment on restart, empty segments reused and never reported", () => {
  const l = new SegmentLedger();
  assert.equal(l.open("av"), 0);
  assert.equal(l.open("mic"), 0);
  l.addPart("av", 0, 0); l.addPart("av", 0, 1); l.addPart("av", 0, 2);
  l.addPart("mic", 0, 0);
  assert.equal(l.open("av"), 1, "recorder restarted -> seg 1");
  assert.equal(l.open("av"), 1, "seg 1 had no parts yet: reused");
  l.addPart("av", 1, 0);
  l.addPart("av", 1, 1);
  l.addPart("av", 1, 0); // late duplicate never lowers the count
  assert.equal(l.open("mic"), 1);
  assert.deepEqual(l.manifest(), { av: [{ seg: 0, parts: 3 }, { seg: 1, parts: 2 }], mic: [{ seg: 0, parts: 1 }] });
  assert.equal(l.partsOf("av"), 5);
  const back = new SegmentLedger(JSON.parse(JSON.stringify(l)));
  assert.deepEqual(back.manifest(), l.manifest());
  assert.equal(back.open("av"), 2, "after a restore the next segment continues the numbering");
  back.addPart("mic", 4, 2); // a part found in IndexedDB whose segment the saved state had not seen yet
  back.addPart("mic", "x", 0); back.addPart("nope", 0, 0);
  assert.deepEqual(back.manifest().mic, [{ seg: 0, parts: 1 }, { seg: 4, parts: 3 }]);
});

test("segment ledger: a meeting resumed by the server without local state never reuses segment numbers", () => {
  const l = new SegmentLedger(null, { firstSeg: RESUME_FIRST_SEG });
  assert.equal(l.open("av"), 50);
  l.addPart("av", 50, 0);
  assert.equal(l.open("av"), 51);
  const back = new SegmentLedger(JSON.parse(JSON.stringify(l)));
  assert.equal(back.firstSeg, 50, "persisted with the session");
  assert.deepEqual(back.manifest(), { av: [{ seg: 50, parts: 1 }], mic: [] }, "manifest() is the finish payload: no firstSeg key");
  assert.equal(new SegmentLedger(JSON.parse(JSON.stringify(new SegmentLedger(null, { firstSeg: 50 })))).open("mic"), 50, "kept even before any part");
});

test("finish manifest = what reached R2: each segment stops at its first part still queued", () => {
  const l = new SegmentLedger();
  l.open("av"); l.open("mic");
  for (let n = 0; n < 6; n++) l.addPart("av", 0, n);
  l.addPart("mic", 0, 0); l.addPart("mic", 0, 1);
  l.open("av"); l.addPart("av", 1, 0);
  assert.deepEqual(l.uploadedManifest([]), l.manifest());
  assert.deepEqual(l.uploadedManifest([{ track: "av", seg: 0, n: 4 }, { track: "av", seg: 0, n: 5 }, { track: "av", seg: 1, n: 0 }, { track: "mic", seg: 0, n: 1 }]),
    { av: [{ seg: 0, parts: 4 }], mic: [{ seg: 0, parts: 1 }] });
});

test("media clock: speaker times follow the concatenated video across segments and gaps", () => {
  const c = new MediaClock();
  c.startSegment(10_000);
  assert.equal(c.sec(25_000), 15);
  c.endSegment(70_000); // 60 s recorded
  assert.equal(c.sec(80_000), 60, "during a restart gap time stays at the segment boundary");
  c.startSegment(90_000);
  assert.equal(c.sec(100_000), 70);
  assert.equal(c.sec(85_000), 60, "an event stamped before the segment opened maps to its start");
  c.endSegment(120_000);
  assert.equal(c.closedSec, 90);
  assert.equal(new MediaClock(12.5).sec(0), 12.5);
});

test("backoff grows exponentially, is capped and only jitters downward by <= 25%", () => {
  const one = () => 1;
  assert.deepEqual([1, 2, 3, 4, 5].map((a) => backoffMs(a, {}, one)), [1000, 2000, 4000, 8000, 16000]);
  assert.equal(backoffMs(20, {}, one), 60000);
  assert.equal(backoffMs(3, { baseMs: 500, maxMs: 1500 }, one), 1500);
  assert.equal(backoffMs(1, {}, () => 0), 750);
  for (let i = 0; i < 50; i++) { const v = backoffMs(4); assert.ok(v >= 6000 && v <= 8000); }
});

test("speaker timeline: collapsed, monotonic, no leading silence, flickers removed", () => {
  assert.deepEqual(collapseTimeline([
    { t: 0, name: "" }, { t: 1.04, name: "Ana" }, { t: 3, name: "Ana" }, { t: 5, name: "Bruno" },
    { t: 5.3, name: "Ana" }, { t: 9, name: "" }, { t: 12, name: "Bruno" }, { t: 11, name: "Carla" },
  ]), [{ t: 1, name: "Ana" }, { t: 9, name: "" }, { t: 12, name: "Carla" }], "out-of-order Carla is clamped to 12 and the zero-length Bruno is a flicker");
  // A -> B (0.4 s flicker) -> C: C takes over when A stopped.
  assert.deepEqual(collapseTimeline([{ t: 0, name: "A" }, { t: 5, name: "B" }, { t: 5.4, name: "C" }]), [{ t: 0, name: "A" }, { t: 5, name: "C" }]);
  assert.deepEqual(collapseTimeline([{ t: 2, name: "A" }, { t: 2.5, name: "" }]), [], "a lone flicker that ends in silence leaves nothing");
  assert.deepEqual(collapseTimeline([{ t: 0, name: "A" }, { t: 0.5, name: "B" }], 0), [{ t: 0, name: "A" }, { t: 0.5, name: "B" }], "minHold 0 keeps everything");
  const tl = new SpeakerTimeline();
  tl.push("  Ana   Pérez ", 3.333); tl.push("Ana Pérez", 4); tl.push(null, 8); tl.push("x".repeat(80), "bad");
  assert.deepEqual(tl.toJSON(), [{ t: 3.3, name: "Ana Pérez" }, { t: 8, name: "" }]);
});

test("roster names: Meet labels cleaned, 'You' and share tiles dropped, de-duplicated", () => {
  assert.equal(cleanName("Ana Pérez (You)"), "Ana Pérez");
  assert.equal(cleanName("  Bruno   Díaz "), "Bruno Díaz");
  for (const bad of ["You", "Tú", "Presentation", "Ana's presentation", "presentación de Ana", "12:34", "", "x".repeat(61)]) assert.equal(cleanName(bad), "", bad);
  assert.deepEqual(mergeNames(["Ana"], ["ana", "Bruno", "You", "Bruno", "Carla"]), ["Ana", "Bruno", "Carla"]);
  assert.deepEqual(mergeNames([], ["A", "B", "C"], 2), ["A", "B"]);
  assert.deepEqual(mergeNames(null, null), []);
});

// ---------- upload queue ----------
function harness({ failPuts = {}, urlFail = 0, fatalAt = null, ttlMs } = {}) {
  const log = { urlCalls: [], puts: [], sleeps: [], stored: new Map(), removed: [] };
  let clock = 0, urlFails = urlFail;
  const q = new UploadQueue({
    now: () => clock,
    rand: () => 1,
    sleep: async (ms) => { log.sleeps.push(ms); clock += ms; },
    urlTtlMs: ttlMs,
    getUrls: async (track, seg, from, count) => {
      log.urlCalls.push({ track, seg, from, count });
      if (fatalAt != null && log.urlCalls.length >= fatalAt) throw Object.assign(new Error("not_recording"), { fatal: true });
      if (urlFails > 0) { urlFails--; throw new Error("network"); }
      return Array.from({ length: count }, (_, i) => ({ n: from + i, url: `https://acct.r2.cloudflarestorage.com/b/${track}-${seg}-${from + i}?sig=${log.urlCalls.length}` }));
    },
    put: async (url, blob, type) => {
      log.puts.push({ url, blob, type });
      const k = url.split("?")[0].split("/").pop();
      if (failPuts[k] && failPuts[k].length) return { ok: false, status: failPuts[k].shift() };
      return { ok: true, status: 200 };
    },
    store: {
      save: async (it) => { log.stored.set(it.id, it.blob); return true; },
      load: async (id) => log.stored.get(id) || null,
      remove: async (id) => { log.stored.delete(id); log.removed.push(id); },
    },
  });
  return { q, log, tick: (ms) => { clock += ms; } };
}
const item = (track, seg, n) => ({ id: partId("m1", track, seg, n), track, seg, n, blob: `${track}-${seg}-${n}` });

test("upload queue: parts PUT in recording order with the right content type; URLs fetched in batches of <= 20", async () => {
  const { q, log } = harness();
  q.add(item("av", 0, 0)); q.add(item("mic", 0, 0)); q.add(item("av", 0, 1)); q.add(item("av", 0, 2));
  assert.equal(await q.drain(), true);
  assert.deepEqual(log.puts.map((p) => p.blob), ["av-0-0", "mic-0-0", "av-0-1", "av-0-2"]);
  assert.deepEqual(log.puts.map((p) => p.type), ["video/webm", "audio/webm", "video/webm", "video/webm"]);
  assert.deepEqual(log.urlCalls, [{ track: "av", seg: 0, from: 0, count: MAX_URL_BATCH }, { track: "mic", seg: 0, from: 0, count: MAX_URL_BATCH }], "av parts 1 and 2 reuse the first batch");
  assert.equal(q.uploaded, 4);
  assert.equal(log.stored.size, 0, "every uploaded part is removed from IndexedDB");
  assert.equal(log.removed.length, 4);
});

test("upload queue: a failed PUT is retried with backoff and never dropped; later parts wait their turn", async () => {
  const { q, log } = harness({ failPuts: { "av-0-0": [500, 0, 503] } });
  q.add(item("av", 0, 0)); q.add(item("av", 0, 1));
  assert.equal(await q.drain(), true);
  assert.deepEqual(log.puts.map((p) => p.blob), ["av-0-0", "av-0-0", "av-0-0", "av-0-0", "av-0-1"]);
  assert.deepEqual(log.sleeps, [1000, 2000, 4000]);
  assert.equal(q.attempt, 0, "backoff resets after a success");
});

test("upload queue: an expired/forbidden URL (403) and an expired cache entry fetch fresh URLs", async () => {
  const { q, log, tick } = harness({ failPuts: { "av-0-0": [403] }, ttlMs: 60_000 });
  q.add(item("av", 0, 0));
  assert.equal(await q.drain(), true);
  assert.equal(log.urlCalls.length, 2, "403 -> new presigned URL");
  assert.notEqual(log.puts[0].url, log.puts[1].url);
  tick(61_000);
  q.add(item("av", 0, 1));
  assert.equal(await q.drain(), true);
  assert.equal(log.urlCalls.length, 3, "cached URL for part 1 had expired");
  assert.deepEqual(log.urlCalls[2], { track: "av", seg: 0, from: 1, count: 20 });
});

test("upload queue: network errors fetching URLs are retried; a fatal refusal stops it and drain() is false", async () => {
  const a = harness({ urlFail: 2 });
  a.q.add(item("av", 0, 0));
  assert.equal(await a.q.drain(), true);
  assert.deepEqual(a.log.sleeps, [1000, 2000]);

  let fatal = null;
  const b = harness({ fatalAt: 1 });
  b.q.onFatal = (e) => { fatal = e; };
  b.q.add(item("av", 0, 0)); b.q.add(item("av", 0, 1));
  assert.equal(await b.q.drain(), false);
  assert.equal(fatal.message, "not_recording");
  assert.equal(b.log.puts.length, 0);
  assert.equal(b.q.pending, 2, "nothing is silently dropped");
});

test("upload queue: parts restored from IndexedDB after a restart upload lazily, new parts queue behind them", async () => {
  const { q, log } = harness();
  log.stored.set(partId("m1", "av", 0, 5), "saved-5");
  log.stored.set(partId("m1", "av", 0, 6), "saved-6");
  q.restore([{ id: partId("m1", "av", 0, 5), track: "av", seg: 0, n: 5 }, { id: partId("m1", "av", 0, 6), track: "av", seg: 0, n: 6 }]);
  q.restore([{ id: partId("m1", "av", 0, 5), track: "av", seg: 0, n: 5 }]); // duplicates ignored
  q.add(item("av", 1, 0));
  assert.equal(await q.drain(), true);
  assert.deepEqual(log.puts.map((p) => p.blob), ["saved-5", "saved-6", "av-1-0"]);
  assert.deepEqual(log.urlCalls.map((c) => [c.seg, c.from]), [[0, 5], [1, 0]]);
});

test("upload queue: drain() waits for parts added while uploading; a part missing from storage is skipped", async () => {
  const { q, log } = harness();
  q.add(item("av", 0, 0));
  const done = q.drain();
  q.add(item("av", 0, 1));
  q.restore([{ id: "gone", track: "av", seg: 0, n: 2 }]);
  q.add(item("av", 0, 3));
  assert.equal(await done, true);
  assert.deepEqual(log.puts.map((p) => p.blob), ["av-0-0", "av-0-1", "av-0-3"]);
  assert.equal(q.pending, 0);
});

test("upload queue: stop() ends the loop and drain() reports it", async () => {
  const { q } = harness({ failPuts: { "av-0-0": [500, 500, 500] } });
  q.add(item("av", 0, 0));
  q.stop();
  assert.equal(await q.drain(), false);
});

// ---------- extension package ----------
const ext = (f) => fs.readFileSync(new URL(`../extension/${f}`, import.meta.url), "utf8");

test("manifest 3.1.0 (hybrid): tabCapture + offscreen, R2 host, an action without popup (so the click reaches the service worker)", () => {
  const m = JSON.parse(ext("manifest.json"));
  assert.equal(m.version, "3.1.0");
  assert.equal(m.manifest_version, 3);
  for (const p of ["storage", "tabCapture", "offscreen"]) assert.ok(m.permissions.includes(p), p);
  assert.ok(m.host_permissions.includes("https://*.r2.cloudflarestorage.com/*"));
  assert.ok(m.host_permissions.includes("https://meet.octoplusteam.com/*"));
  assert.equal(m.action.default_title, "OctoMeet AI - record this meeting");
  assert.equal(m.action.default_popup, undefined);
  assert.ok(m.description.length <= 132, "Chrome Web Store description limit");
  assert.deepEqual(m.content_scripts.map((c) => c.js[0]), ["calendar.js", "meet.js"], "existing content scripts kept");
  for (const f of ["offscreen.html", "offscreen.js", "rec-core.js", "rec-store.js", "rec-setup.html", "rec-setup.js", "bg.js"]) assert.ok(ext(f).length > 0, f);
});

test("extension UI text never uses em or en dashes", () => {
  for (const f of ["meet.js", "bg.js", "rec-setup.js", "rec-setup.html", "offscreen.js", "rec-core.js", "manifest.json"]) {
    const src = ext(f).replace(/\[-:–\]/g, ""); // the one en dash is inside a regex that strips Meet's title prefix
    assert.ok(!/[–—]/.test(src), f);
  }
});

test("the recorder only starts from the toolbar icon, and the offscreen document never prompts for the mic", () => {
  const bg = ext("bg.js");
  assert.match(bg, /chrome\.action\.onClicked\.addListener/);
  assert.match(bg, /getMediaStreamId\(\{ targetTabId: tabId \}\)/);
  assert.match(bg, /reasons: \["USER_MEDIA"\]/);
  const meet = ext("meet.js");
  assert.ok(!/getMediaStreamId|tabCapture/.test(meet), "a page button can't start tab capture");
  assert.match(ext("rec-setup.js"), /getUserMedia\(\{ audio: true \}\)/);
});
