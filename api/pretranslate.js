// Pre-translate subtitle lines for a report and cache them in reports.subtitles jsonb,
// so subtitles are instant (already there) before the viewer turns them on.
// POST { meetingId, lang, texts:[...], shareToken? }. Owner (session) or any valid share token.
import { sb } from "./lib/supa.js";
import { AIError, parseBody, meetingAccess, requireGeneration, anthropic, rateLimit, sendAIError } from "./lib/ai.js";

export const config = { maxDuration: 180 };

const enc = encodeURIComponent;

// Free/cheap translation: DeepL (free tier = 500k chars/mo) primary, Claude Haiku fallback.
const DEEPL = process.env.DEEPL_API_KEY;
const DEEPL_MAP = { English: "EN-US", "Español (Latinoamérica)": "ES", "Português (Brasil)": "PT-BR", Français: "FR", Deutsch: "DE", Italiano: "IT", "한국어": "KO", "日本語": "JA" };
async function deeplTranslate(texts, lang) {
  const target = DEEPL_MAP[lang];
  if (!DEEPL || !target) return null;
  const host = DEEPL.trim().endsWith(":fx") ? "https://api-free.deepl.com" : "https://api.deepl.com";
  // Check the account allowance before translating; usage checks are not an atomic cost cap.
  // The application's durable daily budget is enforced separately before either provider.
  try {
    const reqChars = texts.reduce((a, t) => a + String(t == null ? "" : t).length, 0);
    const ur = await fetch(host + "/v2/usage", { headers: { Authorization: "DeepL-Auth-Key " + DEEPL }, signal: AbortSignal.timeout(8000) });
    if (!ur.ok) return null;
    if (ur.ok) {
      const u = await ur.json();
      const used = u.character_count || 0, limit = u.character_limit || 0;
      if (limit && used + reqChars > limit) return null; // would exceed free quota -> use Haiku instead
    }
  } catch (e) { return null; }
  const out = [];
  try {
    for (let i = 0; i < texts.length; i += 50) { // DeepL allows up to 50 text params per request
      const chunk = texts.slice(i, i + 50).map((t) => String(t == null ? "" : t));
      const r = await fetch(host + "/v2/translate", { method: "POST", headers: { Authorization: "DeepL-Auth-Key " + DEEPL, "Content-Type": "application/json" }, body: JSON.stringify({ text: chunk, target_lang: target }), signal: AbortSignal.timeout(15000) });
      if (!r.ok) return null;
      const d = await r.json();
      const tr = d && d.translations;
      if (!Array.isArray(tr) || tr.length !== chunk.length) return null;
      out.push(...tr.map((x) => String((x && x.text) || "").replace(/[—–]/g, "-")));
    }
  } catch (e) { return null; }
  return out.length === texts.length ? out : null;
}
async function haikuTranslate(texts, lang) {
  const sys = `You are a professional subtitle (closed-caption) translator. Translate each string in the input JSON array into ${lang}. Keep the SAME number of items and the SAME order. Make it sound NATURAL, like movie subtitles a person reads - concise, spoken-style, well punctuated. NEVER use em dashes or en dashes (— –); use commas or periods instead. Keep each line short. Return ONLY a JSON array of strings, no commentary.`;
  const chunks = [];
  let chunk = [], size = 0;
  for (const text of texts) {
    if (chunk.length && (chunk.length >= 40 || size + text.length > 10000)) { chunks.push(chunk); chunk = []; size = 0; }
    chunk.push(text); size += text.length;
  }
  if (chunk.length) chunks.push(chunk);
  const out = [];
  for (let i = 0; i < chunks.length; i += 4) {
    const group = await Promise.all(chunks.slice(i, i + 4).map(async (part) => {
      const response = await anthropic({ model: "claude-haiku-4-5-20251001", max_tokens: 8000, system: sys, messages: [{ role: "user", content: JSON.stringify(part) }] });
      const data = await response.json();
      const text = data.content?.filter((b) => b.type === "text").map((b) => b.text).join("\n") || "";
      let lines; try { lines = JSON.parse(text.slice(text.indexOf("["), text.lastIndexOf("]") + 1)); } catch { lines = null; }
      if (!Array.isArray(lines) || lines.length !== part.length || lines.some((s) => typeof s !== "string")) throw new AIError(502, "translate_failed", "La traducción quedó incompleta. Volvé a intentar.");
      return lines.map((s) => s.replace(/[—–]/g, "-"));
    }));
    out.push(...group.flat());
  }
  return out;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  try {
    const body = parseBody(req);
    const { meetingId, lang, texts } = body;
    if (!meetingId || !lang || !Array.isArray(texts) || !texts.length) return res.status(400).json({ error: "bad request" });
    if (!Object.hasOwn(DEEPL_MAP, lang) || texts.length > 3000 || texts.some((t) => typeof t !== "string" || t.length > 10000) || texts.reduce((n, t) => n + t.length, 0) > 250000) throw new AIError(400, "invalid_subtitles", "El idioma o el tamaño de los subtítulos no es válido.");
    const access = await meetingAccess(req, body);

    const rep = await sb(`reports?meeting_id=eq.${enc(meetingId)}&select=subtitles`);
    const subs = (rep[0] && rep[0].subtitles && typeof rep[0].subtitles === "object") ? rep[0].subtitles : {};
    if (Array.isArray(subs[lang]) && subs[lang].length === texts.length) return res.status(200).json({ lang, lines: subs[lang], cached: true });
    requireGeneration(access);
    await rateLimit(access.ownerId, "translate", 10);

    // DeepL first (free/near-$0), Claude Haiku as fallback (same quality bar).
    let lines = await deeplTranslate(texts, lang);
    if (!lines) lines = await haikuTranslate(texts, lang);
    if (!Array.isArray(lines) || lines.length !== texts.length) throw new AIError(502, "translate_failed", "La traducción quedó incompleta. Volvé a intentar.");
    await sb(`reports?meeting_id=eq.${enc(meetingId)}`, { method: "PATCH", body: { subtitles: { ...subs, [lang]: lines } } });
    res.status(200).json({ lang, lines });
  } catch (e) {
    return sendAIError(res, e);
  }
}
