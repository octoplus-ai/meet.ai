// Best-quality text-to-speech for the in-video "Audio" (dub) feature. Speaks a translated
// subtitle line in any language. Caches clips briefly per signed-in user in memory. If no
// OPENAI_API_KEY is set, returns 501 and the player falls back to the browser's free voice.
import crypto from "node:crypto";
import { sessionUserId } from "./lib/session.js";
import { AIError, parseBody, rateLimit, sendAIError } from "./lib/ai.js";

const OAI = process.env.OPENAI_API_KEY;
const clips = new Map(); // Short-lived, per-user cache; meeting speech is never uploaded to a public bucket.
const MODEL = process.env.OPENAI_TTS_MODEL || "tts-1"; // tts-1 = cheaper; tts-1-hd = higher quality
// A palette of distinct OpenAI voices; each speaker is mapped to a STABLE one so the dub keeps a
// consistent, recognizable voice per person (closest we can get to matching tone without cloning).
const VOICES = ["onyx", "nova", "echo", "shimmer", "fable", "alloy"];
const voiceFor = (speaker) => {
  const s = String(speaker || "").trim();
  if (!s) return process.env.OPENAI_TTS_VOICE || "nova";
  let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return VOICES[h % VOICES.length];
};

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  try {
    const uid = await sessionUserId(req);
    if (!uid) return res.status(401).json({ error: "not authenticated" });
    if (!OAI) return res.status(501).json({ error: "no_tts_key" });

    const body = parseBody(req);
    const text = String(body.text || "").replace(/\s+/g, " ").trim().slice(0, 800);
    const lang = String(body.lang || "").slice(0, 40);
    const voice = voiceFor(body.speaker);
    if (!text) return res.status(400).json({ error: "no text" });

    const hash = crypto.createHash("sha1").update(MODEL + "|" + lang + "|" + voice + "|" + text).digest("hex");
    const cacheKey = `${uid}:${hash}`;

    // Cache hit -> serve stored clip.
    const cached = clips.get(cacheKey);
    if (cached && cached.expires > Date.now()) {
      res.setHeader("Content-Type", "audio/mpeg");
      return res.end(cached.audio);
    }

    await rateLimit(uid, "tts", 80);
    // Generate with OpenAI (tts-1 by default = cheaper), one voice per speaker.
    const r = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: { Authorization: `Bearer ${OAI}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: MODEL, voice, input: text, response_format: "mp3" }),
      signal: AbortSignal.timeout(25000),
    });
    if (!r.ok) throw new AIError(502, "tts_failed", "No se pudo generar la voz. Volvé a intentar.");
    const audio = Buffer.from(await r.arrayBuffer());

    if (clips.size >= 100) clips.delete(clips.keys().next().value);
    clips.set(cacheKey, { audio, expires: Date.now() + 5 * 60000 });

    res.setHeader("Content-Type", "audio/mpeg");
    res.end(audio);
  } catch (e) {
    return sendAIError(res, e);
  }
}
