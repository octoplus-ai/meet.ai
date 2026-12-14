// OctoMeet AI - browser recording, pure logic (no Chrome or DOM APIs).
// Loaded as an ES module by the offscreen recorder and by `node --test` (tests/extension-rec.test.js).
// Contract: octomeet-bot/hotfixes/cost-v2-20261213/DESIGN.md, "Fase 1".

export const MIN_PART_BYTES = 5 * 1024 * 1024; // a part is cut at >= 5 MB ...
export const PART_SECONDS = 30;                // ... or after 30 s, whichever comes first
export const MAX_URL_BATCH = 20;               // /api/rec parts: count <= 20
export const URL_TTL_MS = 13 * 60 * 1000;      // presigned PUT URLs live 15 min; refresh 2 min early
export const TRACKS = ["av", "mic"];

// MediaRecorder container/codec preference (H.264 first: the server remuxes it to mp4 without re-encoding).
const MIME = {
  av: ["video/webm;codecs=h264,opus", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"],
  mic: ["audio/webm;codecs=opus", "audio/webm"],
};
export function pickMimeType(isTypeSupported, track) {
  for (const m of MIME[track] || []) { try { if (isTypeSupported(m)) return m; } catch (e) { /* try the next one */ } }
  return "";
}

// Header sent with every PUT (the presigned URL is signed for it).
export const partContentType = (track) => (track === "av" ? "video/webm" : "audio/webm");
const pad = (v, w) => String(Math.max(0, v | 0)).padStart(w, "0");
// Same file name the server uses under rec-parts/<userId>/<meetingId>/.
export const partName = (track, seg, n) => `${track}-s${pad(seg, 2)}-p${pad(n, 6)}.webm`;
export const partId = (meetingId, track, seg, n) => `${meetingId}/${partName(track, seg, n)}`;

// Collects MediaRecorder chunks (Blob-like: .size) and cuts a part at >= maxBytes or maxMs since the part
// started. A part is only ever cut at a chunk boundary, so the parts of one segment, concatenated in order,
// are exactly the webm the recorder produced.
export class PartBuffer {
  constructor({ maxBytes = MIN_PART_BYTES, maxMs = PART_SECONDS * 1000, startMs = null, startN = 0 } = {}) {
    this.maxBytes = maxBytes; this.maxMs = maxMs; this.n = startN;
    this.chunks = []; this.bytes = 0; this.since = startMs;
  }
  add(chunk, nowMs) {
    const size = chunk ? Number(chunk.size ?? chunk.byteLength ?? chunk.length) || 0 : 0;
    if (!size) return null;
    if (this.since == null) this.since = nowMs;
    this.chunks.push(chunk); this.bytes += size;
    return this.bytes >= this.maxBytes || nowMs - this.since >= this.maxMs ? this.cut(nowMs) : null;
  }
  flush(nowMs) { return this.chunks.length ? this.cut(nowMs) : null; }
  cut(nowMs) {
    const part = { n: this.n++, chunks: this.chunks, bytes: this.bytes };
    this.chunks = []; this.bytes = 0; this.since = nowMs ?? null;
    return part;
  }
}

// Segments per track: a new segment (seg + 1) whenever a recorder has to be restarted. Each segment is an
// independent webm; `parts` = how many consecutive parts (n = 0..parts-1) it has. `firstSeg` > 0 when the
// server resumed a meeting this browser has no record of: start far from the numbers another run used, so
// no part in R2 is ever overwritten (the server accepts seg < 100).
export const RESUME_FIRST_SEG = 50;
export class SegmentLedger {
  constructor(data, { firstSeg } = {}) {
    this.tracks = {};
    this.firstSeg = Math.max(0, Number(firstSeg ?? (data && data.firstSeg)) || 0);
    for (const t of TRACKS) this.tracks[t] = ((data && data[t]) || []).map((s) => ({ seg: s.seg | 0, parts: s.parts | 0 }));
  }
  open(track) {
    const list = this.tracks[track];
    const last = list[list.length - 1];
    if (last && last.parts === 0) return last.seg; // reuse an empty segment: keeps the numbering contiguous
    const seg = last ? last.seg + 1 : this.firstSeg;
    list.push({ seg, parts: 0 });
    return seg;
  }
  // Also used to reconcile with parts found in IndexedDB after a crash (their segment may be unknown yet).
  addPart(track, seg, n) {
    const list = this.tracks[track];
    if (!list || !Number.isInteger(seg) || !Number.isInteger(n) || seg < 0 || n < 0) return;
    const s = list.find((x) => x.seg === seg);
    if (s) s.parts = Math.max(s.parts, n + 1);
    else { list.push({ seg, parts: n + 1 }); list.sort((a, b) => a.seg - b.seg); }
  }
  partsOf(track) { return this.tracks[track].reduce((a, s) => a + s.parts, 0); }
  // finish payload: {av:[{seg, parts}], mic:[{seg, parts}]} without empty segments.
  manifest() {
    const out = {};
    for (const t of TRACKS) out[t] = this.tracks[t].filter((s) => s.parts > 0).map((s) => ({ seg: s.seg, parts: s.parts }));
    return out;
  }
  // What really reached R2: each segment up to its first part still waiting in the (FIFO) upload queue.
  uploadedManifest(pending = []) {
    const first = new Map();
    for (const p of pending) { const k = `${p.track}/${p.seg}`; if (!first.has(k) || p.n < first.get(k)) first.set(k, p.n); }
    const out = {};
    for (const t of TRACKS) {
      out[t] = this.tracks[t]
        .map((s) => ({ seg: s.seg, parts: first.has(`${t}/${s.seg}`) ? Math.min(s.parts, first.get(`${t}/${s.seg}`)) : s.parts }))
        .filter((s) => s.parts > 0);
    }
    return out;
  }
  toJSON() { return { ...this.manifest(), firstSeg: this.firstSeg }; }
}

// Media time of the av track across segments: what a player of the concatenated segments shows.
// Events that happen while no segment is open (a restart gap) map to the start of the next segment.
export class MediaClock {
  constructor(closedSec = 0) { this.closedSec = Number(closedSec) || 0; this.segStartMs = null; }
  startSegment(nowMs) { this.segStartMs = nowMs; }
  endSegment(nowMs) {
    if (this.segStartMs == null) return;
    this.closedSec += Math.max(0, nowMs - this.segStartMs) / 1000;
    this.segStartMs = null;
  }
  sec(atMs) { return this.closedSec + (this.segStartMs == null ? 0 : Math.max(0, atMs - this.segStartMs) / 1000); }
}

// Exponential backoff with a little jitter (rand() = 1 gives the exact value).
export function backoffMs(attempt, { baseMs = 1000, maxMs = 60000 } = {}, rand = Math.random) {
  const raw = Math.min(maxMs, baseMs * 2 ** Math.max(0, (attempt | 0) - 1));
  return Math.round(raw * (0.75 + 0.25 * rand()));
}

// Speaker timeline: [{t, name}] (t = seconds of av media time, "" = nobody). Collapsed: no consecutive
// repeats, monotonic t, no leading "", and a speaker held for less than minHoldSec is a flicker that the
// next name replaces (A, B for 0.3 s, A -> A).
export class SpeakerTimeline {
  constructor({ minHoldSec = 1 } = {}, entries = []) {
    this.minHoldSec = minHoldSec; this.list = [];
    for (const e of entries || []) this.push(e && e.name, e && e.t);
  }
  push(rawName, rawT) {
    const name = String(rawName || "").replace(/\s+/g, " ").trim().slice(0, 60);
    let t = Number(rawT);
    if (!Number.isFinite(t)) return;
    t = Math.max(0, Math.round(t * 10) / 10);
    const out = this.list;
    let last = out[out.length - 1];
    if (last && t < last.t) t = last.t;
    if (last && last.name === name) return;
    if (last && this.minHoldSec > 0 && t - last.t < this.minHoldSec) {
      out.pop();
      const prev = out[out.length - 1];
      if (prev && prev.name === name) return;
      t = last.t; last = prev;
    }
    if (!last && !name) return;
    out.push({ t, name });
  }
  toJSON() { return this.list.map((e) => ({ t: e.t, name: e.name })); }
}
export const collapseTimeline = (entries, minHoldSec = 1) => new SpeakerTimeline({ minHoldSec }, entries).toJSON();

// Participant display names as Meet shows them; drops "You", status chips, share tiles and timers.
const NOT_A_PERSON = /^(you|t[uú]|vos|du|presentation|presentaci[oó]n|muted|silenciado|pinned|fijado|host|meeting host|anfitri[oó]n|organizador|contributors|colaboradores|\d[\d:apm.\s]*)$/i;
export function cleanName(raw) {
  const n = String(raw || "").replace(/\s*\((you|t[uú]|vos|du)\)\s*$/i, "").replace(/\s+/g, " ").trim();
  if (!n || n.length > 60 || NOT_A_PERSON.test(n) || /presentation|presentaci[oó]n/i.test(n)) return "";
  return n;
}
export function mergeNames(list, names, max = 200) {
  const out = Array.isArray(list) ? list.slice() : [];
  const seen = new Set(out.map((n) => n.toLowerCase()));
  for (const raw of names || []) {
    const n = cleanName(raw);
    if (!n || seen.has(n.toLowerCase()) || out.length >= max) continue;
    seen.add(n.toLowerCase()); out.push(n);
  }
  return out;
}

// Ordered upload queue: parts are PUT one at a time, in the order they were recorded, to presigned URLs
// fetched in batches. Every failure is retried with backoff (never dropped); a URL rejected with 400/403
// (expired) is fetched again. Only a fatal error (getUrls throws {fatal:true}: the meeting is no longer
// recording / not ours) stops the queue. `store` (optional) persists each part so a crash or a long
// network drop never loses it: save(item) -> bool, load(id) -> blob|null, remove(id).
export class UploadQueue {
  constructor(o) {
    this.getUrls = o.getUrls;
    this.put = o.put;
    this.store = o.store || null;
    this.sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = o.now || Date.now;
    this.rand = o.rand || Math.random;
    this.batch = Math.max(1, Math.min(MAX_URL_BATCH, o.batch || MAX_URL_BATCH));
    this.urlTtlMs = o.urlTtlMs ?? URL_TTL_MS;
    this.backoff = o.backoff || { baseMs: 1000, maxMs: 60000 };
    this.onFatal = o.onFatal || (() => {});
    this.onUploaded = o.onUploaded || (() => {});
    this.onRetry = o.onRetry || (() => {});
    this.items = []; this.urls = new Map(); this.running = null;
    this.fatal = null; this.stopped = false; this.attempt = 0; this.uploaded = 0;
  }
  get pending() { return this.items.length; }
  key(track, seg, n) { return `${track}/${seg}/${n}`; }
  // item: {id, track, seg, n, blob}. Kept in memory until the store confirms it is persisted.
  add(item) {
    const it = { ...item };
    if (this.store && it.blob) {
      it.saving = Promise.resolve().then(() => this.store.save(it)).then((ok) => { if (ok && this.items.includes(it)) it.blob = null; }, () => {});
    }
    this.items.push(it);
    this.kick();
    return it;
  }
  // Parts found in the store after a restart (blob loaded lazily at upload time).
  restore(items) {
    const have = new Set(this.items.map((i) => i.id));
    for (const i of items || []) if (!have.has(i.id)) this.items.push({ id: i.id, track: i.track, seg: i.seg, n: i.n, blob: i.blob || null });
    this.kick();
  }
  kick() {
    if (this.running || this.fatal || this.stopped || !this.items.length) return;
    this.running = this.loop().finally(() => { this.running = null; this.kick(); });
  }
  async loop() {
    while (this.items.length && !this.fatal && !this.stopped) {
      const it = this.items[0];
      const k = this.key(it.track, it.seg, it.n);
      try {
        const blob = it.blob || (this.store ? await this.store.load(it.id) : null);
        if (!blob) { this.items.shift(); this.onRetry({ item: it, lost: true }); continue; } // unrecoverable (storage evicted)
        const url = await this.url(it);
        const r = await this.put(url, blob, partContentType(it.track));
        if (r && r.ok) {
          this.items.shift(); this.urls.delete(k); this.attempt = 0; this.uploaded++;
          if (this.store) { try { await it.saving; await this.store.remove(it.id); } catch (e) { /* stale copy is harmless */ } }
          this.onUploaded(it);
          continue;
        }
        if (r && (r.status === 400 || r.status === 403)) this.urls.delete(k);
        throw Object.assign(new Error(`put_${(r && r.status) || "failed"}`), { status: r && r.status });
      } catch (e) {
        if (e && e.fatal) { this.fatal = e; this.onFatal(e); break; }
        if (this.stopped) break;
        this.attempt++;
        const wait = backoffMs(this.attempt, this.backoff, this.rand);
        this.onRetry({ item: it, error: e, attempt: this.attempt, wait });
        await this.sleep(wait);
      }
    }
  }
  async url(it) {
    const k = this.key(it.track, it.seg, it.n);
    const hit = this.urls.get(k);
    if (hit && hit.exp > this.now()) return hit.url;
    const urls = await this.getUrls(it.track, it.seg, it.n, this.batch);
    const exp = this.now() + this.urlTtlMs;
    for (const u of urls || []) if (u && u.url && Number.isInteger(u.n)) this.urls.set(this.key(it.track, it.seg, u.n), { url: u.url, exp });
    const got = this.urls.get(k);
    if (!got) throw new Error("no_url");
    return got.url;
  }
  // Resolves true once every part is uploaded, false if the queue hit a fatal error or was stopped.
  async drain() {
    for (;;) {
      if (this.fatal || this.stopped) return false;
      if (!this.items.length && !this.running) return true;
      if (this.running) await this.running; else this.kick();
      if (!this.running && this.items.length && !this.fatal && !this.stopped) this.kick();
    }
  }
  stop() { this.stopped = true; }
}
