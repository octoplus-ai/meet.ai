// Text-to-speech for translated subtitle lines. Audio is returned only to the
// authenticated caller, without a shared storage cache. Preserve the 501 response
// when OpenAI is unavailable so existing clients can choose their own fallback.
import { sb } from "./lib/supa.js";
import { parseCookies } from "./lib/session.js";

const enc = encodeURIComponent;
// A palette of distinct OpenAI voices; each speaker is mapped to a STABLE one so the dub keeps a
// consistent, recognizable voice per person (closest we can get to matching tone without cloning).
const VOICES = ["onyx", "nova", "echo", "shimmer", "fable", "alloy"];
const voiceFor = (speaker, env) => {
  const s = String(speaker || "").trim();
  if (!s) return env.OPENAI_TTS_VOICE || "nova";
  let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return VOICES[h % VOICES.length];
};

export function createTtsHandler({ database = sb, request = fetch, env = process.env } = {}) {
return async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  try {
    const OAI = env.OPENAI_API_KEY;
    const MODEL = env.OPENAI_TTS_MODEL || "tts-1";
    if (!OAI) return res.status(501).json({ error: "no_tts_key" });

    // Logged-in users only: generating speech spends OpenAI credits.
    const t = parseCookies(req).om_session;
    const s = t ? await database(`sessions?token=eq.${enc(t)}&expires_at=gt.${enc(new Date().toISOString())}&select=user_id`) : [];
    if (!s.length) return res.status(401).json({ error: "not authenticated" });

    let body;
    try { body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {}); }
    catch { return res.status(400).json({ error: "invalid_request" }); }
    const text = String(body.text || "").replace(/\s+/g, " ").trim().slice(0, 800);
    const voice = voiceFor(body.speaker, env);
    if (!text) return res.status(400).json({ error: "no text" });

    // Generate with OpenAI (tts-1 by default = cheaper), one voice per speaker.
    const r = await request("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { Authorization: `Bearer ${OAI}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: MODEL, voice, input: text, response_format: "mp3" }),
    });
    if (!r.ok) return res.status(502).json({ error: "tts_failed" });
    const audio = Buffer.from(await r.arrayBuffer());

    res.setHeader("Content-Type", "audio/mpeg");
    res.end(audio);
  } catch {
    res.status(500).json({ error: "tts_failed" });
  }
}
}
export default createTtsHandler();
