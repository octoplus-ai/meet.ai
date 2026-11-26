// ElevenLabs video dubbing: dub a meeting recording into another language while PRESERVING each
// participant's own voice/tone (ElevenLabs clones + acts per detected speaker). Async: start ->
// poll status -> stream the dubbed media. Persisted per language in meetings.dubs jsonb.
import { sb } from "./lib/supa.js";
import { sessionUserId } from "./lib/session.js";
import { AIError, parseBody, rateLimit, sendAIError } from "./lib/ai.js";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { providerMediaUrl, isMediaDeleted, validRange, authorizedMediaMeeting, boundedRange, MAX_MEDIA_CHUNK } from "./lib/media.js";
import { getPlan, hasFeature } from "./lib/plan.js";

export const config = { maxDuration: 60 };
const enc = encodeURIComponent;
const EL = "https://api.elevenlabs.io/v1";
const KEY = process.env.ELEVENLABS_API_KEY;
const LANGUAGES = new Set(["es", "en", "pt", "fr", "de", "it", "ja", "ko", "zh", "hi", "ru", "ar"]);

const dubsFilter = (value) => value == null ? "dubs=is.null" : `dubs=eq.${enc(JSON.stringify(value))}`;
async function updateDub(meetingId, lang, value, expectedId) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = (await sb(`meetings?id=eq.${enc(meetingId)}&select=dubs`))?.[0];
    if (!row) throw new AIError(404, "meeting_not_found", "No se encontró la reunión.");
    if (expectedId && row.dubs?.[lang]?.id !== expectedId) return;
    const dubs = { ...(row.dubs || {}), [lang]: value };
    const changed = await sb(`meetings?id=eq.${enc(meetingId)}&${dubsFilter(row.dubs)}&select=id`, { method: "PATCH", body: { dubs }, prefer: "return=representation" });
    if (changed?.length) return;
  }
  throw new AIError(503, "dub_save_failed", "No se pudo guardar el estado del doblaje. Volvé a consultar su estado.");
}

async function ownerMeeting(req, meetingId) {
  const uid = await sessionUserId(req);
  if (!uid || !meetingId) return null;
  const m = await sb(`meetings?id=eq.${enc(meetingId)}&user_id=eq.${enc(uid)}&select=id,user_id,status,stage_info,bot_id,dubs,duration_min,recording_url,capture_mode,reports(coaching)`);
  return m.length ? { meeting: m[0], ownerId: uid } : null;
}
// For media playback: owner session OR a valid share token.
async function anyMeeting(req, meetingId, share) {
  return authorizedMediaMeeting(req,{meetingId,shareToken:share});
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  try {
    const url = new URL(req.url, "http://x");

    // GET media: stream the dubbed file for a language.
    if (["GET", "HEAD"].includes(req.method)) {
      const meetingId = url.searchParams.get("meetingId");
      const lang = url.searchParams.get("lang");
      const m = await anyMeeting(req, meetingId, url.searchParams.get("share"));
      if (!m) return res.status(401).end();
      if (isMediaDeleted(m)) return res.status(404).end();
      if (!LANGUAGES.has(lang)) return res.status(400).end();
      if (!KEY) return res.status(501).end();
      const dub = (m.dubs && m.dubs[lang]) || null;
      if (!dub || !dub.id) return res.status(404).end();
      // Pass through the browser's Range header so the dubbed video seeks smoothly (a plain full
      // download would re-fetch the whole file on every scrub).
      if (!validRange(req.headers.range)) return res.status(416).end();
      const range = req.method === "HEAD" ? "bytes=0-0" : boundedRange(req.headers.range);
      const controller = new AbortController(), timer = setTimeout(()=>controller.abort(),55000), abort = ()=>controller.abort();
      res.on?.("close",abort);
      let up;
      try {
        up = await fetch(`${EL}/dubbing/${enc(dub.id)}/audio/${enc(lang)}`, { headers: { "xi-api-key": KEY, ...(range ? { Range: range } : {}) }, signal: controller.signal, redirect: "error" });
        if (up.status === 416) { const cr = up.headers.get("content-range"); if (/^bytes \*\/\d+$/.test(cr || "")) res.setHeader("Content-Range", cr); return res.status(416).end(); }
        if (![200,206].includes(up.status)) return res.status(502).end();
        const contentLength = up.headers.get("content-length"), contentRange = up.headers.get("content-range");
        if (contentLength && (!/^\d+$/.test(contentLength) || !Number.isSafeInteger(Number(contentLength)))) return res.status(502).end();
        if (!range && up.status===206) return res.status(502).end();
        if (up.status===206) {
          const partial=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(contentRange||"");
          if (!partial) return res.status(502).end();
          const [,first,last,total]=partial.map(Number);
          if (![first,last,total].every(Number.isSafeInteger)||last<first||total<=last||(contentLength&&Number(contentLength)!==last-first+1)) return res.status(502).end();
          const requested=/^bytes=(\d*)-(\d*)$/.exec(range);
          if (requested[1] ? first!==Number(requested[1])||last>Number(requested[2]) : last!==total-1||first<Math.max(0,total-Number(requested[2]))) return res.status(502).end();
        }
        if (req.method!=="HEAD"&&range&&contentLength&&Number(contentLength)>MAX_MEDIA_CHUNK) return res.status(502).end();
        const mime=up.headers.get("content-type")||"video/mp4";
        if (!/^(?:video\/(?:mp4|webm)|audio\/(?:mpeg|mp4|webm)|application\/octet-stream)(?:;|$)/i.test(mime)) return res.status(502).end();
        res.status(req.method === "HEAD" ? 200 : up.status);
        res.setHeader("Content-Type", mime);
        res.setHeader("Accept-Ranges", "bytes");
        if (contentRange&&req.method!=="HEAD") res.setHeader("Content-Range", contentRange);
        const length = req.method === "HEAD" ? /\/(\d+)$/.exec(contentRange||"")?.[1]||contentLength : contentLength;
        if (length) res.setHeader("Content-Length", length);
        if (req.method === "HEAD") { await up.body?.cancel(); return res.end(); }
        if (!up.body) return res.status(502).end();
        if (range) {
          let bytes=0;
          const bound=new Transform({ transform(chunk,_encoding,callback){bytes+=chunk.length;callback(bytes>MAX_MEDIA_CHUNK?new Error("media_chunk_limit"):null,chunk);} });
          await pipeline(Readable.fromWeb(up.body),bound,res);
        } else await pipeline(Readable.fromWeb(up.body), res);
      } finally { clearTimeout(timer);res.off?.("close",abort);controller.abort();if(up?.body&&!up.body.locked)await up.body.cancel().catch(()=>{}); }
      return;
    }

    if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
    const body = parseBody(req);
    const a = await ownerMeeting(req, body.meetingId);
    if (!a) return res.status(401).json({ error: "not authorized" });
    if (!KEY) return res.status(501).json({ error: "no_elevenlabs_key" });
    const m = a.meeting;
    if (isMediaDeleted(m)) return res.status(404).json({ error: "meeting_not_found" });
    const lang = String(body.lang || "").slice(0, 8);
    if (!LANGUAGES.has(lang) || !["start", "status", "account"].includes(body.action)) return res.status(400).json({ error: "invalid_request" });
    const dubs = (m.dubs && typeof m.dubs === "object") ? m.dubs : {};

    // Diagnostic: report the ElevenLabs plan + remaining credits so the UI can tell the user
    // exactly why a dub can't run (e.g. out of credits) instead of a vague failure.
    if (body.action === "account") {
      await rateLimit(a.ownerId, "dub-account", 20);
      const r = await fetch(`${EL}/user/subscription`, { headers: { "xi-api-key": KEY }, signal: AbortSignal.timeout(12000) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new AIError(502, "dub_account_failed", "No se pudo verificar la cuenta de doblaje. Revisá la integración y sus créditos.");
      const remaining = Math.max(0, (d.character_limit || 0) - (d.character_count || 0));
      return res.status(200).json({ ok: true, tier: d.tier || "free", used: d.character_count || 0, limit: d.character_limit || 0, remaining, canDub: remaining > 0 });
    }

    if (body.action === "status") {
      await rateLimit(a.ownerId, "dub-status", 60);
      const dub = dubs[lang];
      if (!dub || !dub.id) return res.status(200).json({ status: "none" });
      const r = await fetch(`${EL}/dubbing/${enc(dub.id)}`, { headers: { "xi-api-key": KEY }, signal: AbortSignal.timeout(15000) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new AIError(502, "dub_status_failed", "No se pudo consultar el estado del doblaje.");
      const status = d.status || dub.status || "dubbing"; // "dubbing" | "dubbed" | "failed"
      await updateDub(m.id, lang, { ...dub, status }, dub.id);
      return res.status(200).json({ status, ready: status === "dubbed" });
    }

    // action: start. If this language was already dubbed, just hand it back - never re-dub (that
    // would spend ElevenLabs credits again). The client switches to it instantly (free, no gate).
    if (dubs[lang] && dubs[lang].id && dubs[lang].status === "dubbed") {
      return res.status(200).json({ id: dubs[lang].id, status: "dubbed", ready: true, cached: true });
    }
    if (dubs[lang]?.id && ["dubbing", "in_progress", "queued"].includes(dubs[lang].status)) return res.status(200).json({ id: dubs[lang].id, status: dubs[lang].status, ready: false, cached: true });
    if (["starting", "unknown"].includes(dubs[lang]?.status)) throw new AIError(409, "dub_start_pending", "Ya se solicitó este doblaje. Si no aparece su estado, el administrador debe verificarlo antes de volver a generar.");
    // Starting a new dub requires a verified plan, a private source and a durable budget.
    if (m.status !== "done") throw new AIError(409, "meeting_not_ready", "La reunión todavía no está lista para doblarse.");
    const plan = await getPlan(a.ownerId);
    if (!plan) throw new AIError(503, "plan_unavailable", "No se pudo verificar tu plan. Intentá de nuevo más tarde.");
    if (plan && !hasFeature(plan, "dubbing")) return res.status(403).json({ error: "upgrade_required", feature: "dubbing", plan });
    const src = await providerMediaUrl(m, "recording", { ttlSeconds: 900 });
    if (!src) return res.status(400).json({ error: "no_recording", detail: "This meeting has no downloadable recording to dub." });
    await rateLimit(a.ownerId, "dub-start", 3);

    // Reserve this language atomically before spending credits; simultaneous clicks cannot start two jobs.
    const startedAt = new Date().toISOString();
    const claim = { ...dubs, [lang]: { status: "starting", startedAt } };
    const claimed = await sb(`meetings?id=eq.${enc(m.id)}&${dubsFilter(m.dubs)}&select=id`, { method: "PATCH", body: { dubs: claim }, prefer: "return=representation" });
    if (!claimed?.length) throw new AIError(409, "dub_start_pending", "Ya se está actualizando el doblaje. Volvé a consultar su estado.");

    const form = new FormData();
    form.append("source_url", src);
    form.append("target_lang", lang);
    form.append("num_speakers", "0"); // auto-detect speakers -> one cloned voice per participant
    form.append("mode", "automatic");
    let r;
    try { r = await fetch(`${EL}/dubbing`, { method: "POST", headers: { "xi-api-key": KEY }, body: form, signal: AbortSignal.timeout(40000) }); }
    catch {
      await updateDub(m.id, lang, { status: "unknown", startedAt });
      throw new AIError(504, "dub_start_pending", "El proveedor no confirmó el doblaje. El administrador debe verificarlo antes de volver a generar para evitar un cobro duplicado.");
    }
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.dubbing_id) {
      await updateDub(m.id, lang, { status: r.ok || r.status >= 500 ? "unknown" : "failed", startedAt });
      throw new AIError(502, "dub_failed", "El proveedor no pudo iniciar el doblaje. Revisá la integración y sus créditos.");
    }
    await updateDub(m.id, lang, { id: d.dubbing_id, status: "dubbing", startedAt });
    return res.status(200).json({ id: d.dubbing_id, status: "dubbing" });
  } catch (e) {
    if (!res.headersSent) return sendAIError(res, e);
    res.end();
  }
}
